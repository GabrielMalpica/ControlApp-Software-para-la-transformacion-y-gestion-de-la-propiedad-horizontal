// src/utils/piscinas/dosificacion.ts
//
// Motor de dosificación (docs/piscinas.md). Solo calcula con:
//   - volumen CONFIRMADO de la piscina,
//   - una fórmula en estado VALIDADA (de la ficha técnica real),
//   - un valor objetivo en el rango vigente,
//   - las condiciones previas de la fórmula cumplidas (ej. alcalinidad en
//     rango antes de corregir pH, porque su respuesta depende de ella).
// Si falta cualquiera, devuelve "revisión técnica" con el motivo: nunca una
// dosis inventada. El modelo lineal de referencia solo se usa cuando la
// fórmula lo declara (no es universal):
//   cantidad = dosisReferencia × (volumen / volumenReferencia) × (cambio / cambioReferencia)
import { Prisma } from "@prisma/client";

type Num = Prisma.Decimal | number | string | null | undefined;

export const MENSAJE_REVISION_TECNICA = "Se requiere revisión técnica antes de determinar la dosificación";

export type CondicionFormula = {
  parametroCodigo: string;
  minimo?: number | string | null;
  maximo?: number | string | null;
};

export type FormulaCalculable = {
  id: number;
  version: number;
  estado: string;
  direccion: string;
  dosisReferencia: Num;
  unidadDosis: string;
  volumenReferenciaM3: Num;
  cambioReferencia: Num;
  dosisMaximaPorM3?: Num;
  condicionesJson?: unknown;
  requiereAprobacion?: boolean;
  tiempoEsperaHoras?: number | null;
  fuente: string;
};

export type LecturaVigente = { estadoDato: string; valor?: Num };

export type ResultadoDosis =
  | {
      ok: true;
      cantidadRecomendada: Prisma.Decimal;
      cantidadAAplicar: Prisma.Decimal;
      unidad: string;
      escalonado: boolean;
      requiereAprobacion: boolean;
      formulaTexto: string;
      traza: Record<string, unknown>;
    }
  | { ok: false; motivo: string; traza: Record<string, unknown> };

function dec(valor: Num): Prisma.Decimal | null {
  if (valor === null || valor === undefined || valor === "") return null;
  const d = new Prisma.Decimal(valor);
  return d.isFinite() ? d : null;
}

export function leerCondiciones(valor: unknown): CondicionFormula[] {
  if (!Array.isArray(valor)) return [];
  return valor
    .filter((c): c is Record<string, unknown> => !!c && typeof c === "object")
    .map((c) => ({
      parametroCodigo: String(c.parametroCodigo ?? "").trim().toUpperCase(),
      minimo: (c.minimo as number | string | null | undefined) ?? null,
      maximo: (c.maximo as number | string | null | undefined) ?? null,
    }))
    .filter((c) => c.parametroCodigo.length > 0);
}

/** Dirección que necesita la corrección: si el valor está bajo, hay que SUBIR. */
export function direccionNecesaria(valorActual: Num, objetivo: Num): "SUBIR" | "BAJAR" | null {
  const valor = dec(valorActual);
  const meta = dec(objetivo);
  if (!valor || !meta || valor.equals(meta)) return null;
  return valor.lessThan(meta) ? "SUBIR" : "BAJAR";
}

export function calcularDosis(input: {
  volumenConfirmadoM3: Num;
  valorActual: Num;
  objetivo: Num;
  formula: FormulaCalculable | null;
  /** Últimas lecturas de otros parámetros, por código (PH, ALCALINIDAD...). */
  lecturas: Map<string, LecturaVigente>;
  /** La alerta es crítica (roja): siempre requiere aprobación. */
  critica?: boolean;
}): ResultadoDosis {
  const traza: Record<string, unknown> = {
    volumenConfirmadoM3: dec(input.volumenConfirmadoM3)?.toString() ?? null,
    valorActual: dec(input.valorActual)?.toString() ?? null,
    objetivo: dec(input.objetivo)?.toString() ?? null,
    formulaId: input.formula?.id ?? null,
    formulaVersion: input.formula?.version ?? null,
    fuente: input.formula?.fuente ?? null,
  };
  const revision = (motivo: string): ResultadoDosis => ({ ok: false, motivo, traza: { ...traza, motivo } });

  const volumen = dec(input.volumenConfirmadoM3);
  if (!volumen || volumen.lessThanOrEqualTo(0)) {
    return revision("La piscina no tiene volumen confirmado.");
  }
  const formula = input.formula;
  if (!formula) return revision("No hay un producto con fórmula validada para esta corrección.");
  if (formula.estado !== "VALIDADA") return revision("La fórmula del producto no está validada.");

  const valor = dec(input.valorActual);
  const objetivo = dec(input.objetivo);
  if (!valor) return revision("No hay un valor medido válido.");
  if (!objetivo) return revision("El rango vigente no tiene valor objetivo.");

  const necesaria = direccionNecesaria(valor, objetivo);
  if (!necesaria) return revision("El valor ya está en el objetivo: no hay corrección que calcular.");
  if (formula.direccion !== necesaria) {
    return revision(`La fórmula sirve para ${formula.direccion.toLowerCase()} el parámetro, no para ${necesaria.toLowerCase()}lo.`);
  }

  const dosisRef = dec(formula.dosisReferencia);
  const volumenRef = dec(formula.volumenReferenciaM3);
  const cambioRef = dec(formula.cambioReferencia);
  if (!dosisRef || !volumenRef || !cambioRef || dosisRef.lessThanOrEqualTo(0) || volumenRef.lessThanOrEqualTo(0) || cambioRef.lessThanOrEqualTo(0)) {
    return revision("La fórmula tiene datos de referencia incompletos o en cero.");
  }

  for (const condicion of leerCondiciones(formula.condicionesJson)) {
    const lectura = input.lecturas.get(condicion.parametroCodigo);
    const leido = lectura?.estadoDato === "MEDIDO" ? dec(lectura.valor) : null;
    const minimo = dec(condicion.minimo);
    const maximo = dec(condicion.maximo);
    const rangoTexto = [minimo?.toString() ?? "—", maximo?.toString() ?? "—"].join(" a ");
    if (!leido) {
      return revision(`Antes de dosificar se necesita ${condicion.parametroCodigo} medido (rango ${rangoTexto}).`);
    }
    if ((minimo && leido.lessThan(minimo)) || (maximo && leido.greaterThan(maximo))) {
      return revision(
        `${condicion.parametroCodigo} está en ${leido.toString()}, fuera de ${rangoTexto}: corregirlo primero o revisar técnicamente.`,
      );
    }
  }

  const cambio = objetivo.sub(valor).abs();
  const recomendada = dosisRef.mul(volumen.div(volumenRef)).mul(cambio.div(cambioRef)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

  let aAplicar = recomendada;
  let escalonado = false;
  const maximoPorM3 = dec(formula.dosisMaximaPorM3);
  let maximoAplicacion: Prisma.Decimal | null = null;
  if (maximoPorM3 && maximoPorM3.greaterThan(0)) {
    maximoAplicacion = maximoPorM3.mul(volumen).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    if (recomendada.greaterThan(maximoAplicacion)) {
      aAplicar = maximoAplicacion;
      escalonado = true;
    }
  }

  const formulaTexto =
    `${dosisRef.toString()} ${formula.unidadDosis} × (${volumen.toString()} m³ / ${volumenRef.toString()} m³) × ` +
    `(${cambio.toString()} / ${cambioRef.toString()}) = ${recomendada.toString()} ${formula.unidadDosis}`;

  return {
    ok: true,
    cantidadRecomendada: recomendada,
    cantidadAAplicar: aAplicar,
    unidad: formula.unidadDosis,
    escalonado,
    requiereAprobacion: !!formula.requiereAprobacion || !!input.critica || escalonado,
    formulaTexto,
    traza: {
      ...traza,
      cambio: cambio.toString(),
      dosisReferencia: dosisRef.toString(),
      volumenReferenciaM3: volumenRef.toString(),
      cambioReferencia: cambioRef.toString(),
      maximoAplicacion: maximoAplicacion?.toString() ?? null,
      escalonado,
      formulaTexto,
      tiempoEsperaHoras: formula.tiempoEsperaHoras ?? null,
    },
  };
}

const FACTORES_UNIDAD: Record<string, { base: string; factor: number }> = {
  g: { base: "g", factor: 1 },
  gr: { base: "g", factor: 1 },
  kg: { base: "g", factor: 1000 },
  ml: { base: "ml", factor: 1 },
  l: { base: "ml", factor: 1000 },
  lt: { base: "ml", factor: 1000 },
  litro: { base: "ml", factor: 1000 },
  litros: { base: "ml", factor: 1000 },
};

/** Convierte entre g/kg y ml/L. Devuelve null si las unidades no son compatibles. */
export function convertirUnidad(cantidad: Num, desde: string, hasta: string): Prisma.Decimal | null {
  const valor = dec(cantidad);
  if (!valor) return null;
  const a = FACTORES_UNIDAD[desde.trim().toLowerCase()];
  const b = FACTORES_UNIDAD[hasta.trim().toLowerCase()];
  if (desde.trim().toLowerCase() === hasta.trim().toLowerCase()) return valor;
  if (!a || !b || a.base !== b.base) return null;
  return valor.mul(a.factor).div(b.factor);
}
