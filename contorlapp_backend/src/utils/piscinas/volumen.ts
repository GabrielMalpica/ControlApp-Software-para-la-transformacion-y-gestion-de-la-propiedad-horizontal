// src/utils/piscinas/volumen.ts
//
// Volumen de un estanque (docs/piscinas.md). Funciones puras con Decimal.
//   Rectangular: largo × ancho × profundidad promedio
//   Circular:    π × radio² × profundidad promedio
//   Zonas:       Σ superficie de la zona × profundidad promedio de la zona
// Si faltan superficies de zonas, se reparte en partes iguales la superficie
// que falta y el resultado queda marcado como aproximado. Un estanque
// irregular sin zonas necesita una medición técnica: no se inventa un volumen.
import { Prisma } from "@prisma/client";

type Num = Prisma.Decimal | number | string | null | undefined;

export type DatosVolumen = {
  forma: "RECTANGULAR" | "CIRCULAR" | "IRREGULAR";
  largoM?: Num;
  anchoM?: Num;
  diametroM?: Num;
  profundidadPromedioM?: Num;
  profundidadMinM?: Num;
  profundidadMaxM?: Num;
  zonas?: Array<{ nombre?: string; areaM2?: Num; profundidadPromedioM: Num }>;
};

export type MetodoVolumenCalculado = "RECTANGULAR" | "CIRCULAR" | "ZONAS" | "ZONAS_IGUALES_ESTIMADO";

export type ResultadoVolumen =
  | {
      ok: true;
      metodo: MetodoVolumenCalculado;
      volumenM3: Prisma.Decimal;
      litros: Prisma.Decimal;
      aproximado: boolean;
      detalle: string;
    }
  | { ok: false; motivo: string };

const PI = new Prisma.Decimal("3.14159265358979");
const MIL = new Prisma.Decimal(1000);

function dec(valor: Num): Prisma.Decimal | null {
  if (valor === null || valor === undefined || valor === "") return null;
  const d = new Prisma.Decimal(valor);
  if (!d.isFinite()) return null;
  return d;
}

function positivo(valor: Num): Prisma.Decimal | null {
  const d = dec(valor);
  return d && d.greaterThan(0) ? d : null;
}

function redondear3(valor: Prisma.Decimal): Prisma.Decimal {
  return valor.toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
}

/** Profundidad promedio: la dada, o el promedio de mínima y máxima (aproximado). */
export function profundidadPromedio(
  datos: Pick<DatosVolumen, "profundidadPromedioM" | "profundidadMinM" | "profundidadMaxM">,
): { valor: Prisma.Decimal; aproximado: boolean } | null {
  const dada = positivo(datos.profundidadPromedioM);
  if (dada) return { valor: dada, aproximado: false };
  const minima = positivo(datos.profundidadMinM);
  const maxima = positivo(datos.profundidadMaxM);
  if (minima && maxima) return { valor: minima.add(maxima).div(2), aproximado: true };
  return null;
}

/** Superficie total por la forma (para repartir zonas sin superficie). */
function superficiePorForma(datos: DatosVolumen): Prisma.Decimal | null {
  if (datos.forma === "RECTANGULAR") {
    const largo = positivo(datos.largoM);
    const ancho = positivo(datos.anchoM);
    return largo && ancho ? largo.mul(ancho) : null;
  }
  if (datos.forma === "CIRCULAR") {
    const diametro = positivo(datos.diametroM);
    return diametro ? PI.mul(diametro.div(2).pow(2)) : null;
  }
  return null;
}

function resultado(
  metodo: MetodoVolumenCalculado,
  volumen: Prisma.Decimal,
  aproximado: boolean,
  detalle: string,
): ResultadoVolumen {
  const volumenM3 = redondear3(volumen);
  return { ok: true, metodo, volumenM3, litros: volumenM3.mul(MIL), aproximado, detalle };
}

export function calcularVolumen(datos: DatosVolumen): ResultadoVolumen {
  const zonas = datos.zonas ?? [];

  if (zonas.length > 0) {
    const profundidades = zonas.map((z) => positivo(z.profundidadPromedioM));
    if (profundidades.some((p) => !p)) {
      return { ok: false, motivo: "Cada zona necesita una profundidad promedio mayor que cero." };
    }
    const areas = zonas.map((z) => positivo(z.areaM2));
    const conArea = areas.filter((a): a is Prisma.Decimal => !!a);

    if (conArea.length === zonas.length) {
      const volumen = zonas.reduce((acc, _z, i) => acc.add(areas[i]!.mul(profundidades[i]!)), new Prisma.Decimal(0));
      return resultado("ZONAS", volumen, false, `Suma de ${zonas.length} zonas (superficie × profundidad).`);
    }

    const total = superficiePorForma(datos);
    if (!total) {
      return {
        ok: false,
        motivo:
          "Faltan superficies de zonas y no se puede repartir: indique largo y ancho (o diámetro) o la superficie de cada zona.",
      };
    }
    const conocida = conArea.reduce((acc, a) => acc.add(a), new Prisma.Decimal(0));
    const restante = total.sub(conocida);
    if (restante.lessThanOrEqualTo(0)) {
      return { ok: false, motivo: "Las superficies de zonas suman más que la superficie del estanque." };
    }
    const sinArea = zonas.length - conArea.length;
    const areaIgual = restante.div(sinArea);
    const volumen = zonas.reduce(
      (acc, _z, i) => acc.add((areas[i] ?? areaIgual).mul(profundidades[i]!)),
      new Prisma.Decimal(0),
    );
    return resultado(
      "ZONAS_IGUALES_ESTIMADO",
      volumen,
      true,
      `Estimado: ${sinArea} zona(s) sin superficie se asumieron de igual superficie.`,
    );
  }

  const profundidad = profundidadPromedio(datos);
  if (datos.forma === "IRREGULAR") {
    return {
      ok: false,
      motivo: "Estanque irregular: divídalo en zonas o registre el volumen de una medición técnica.",
    };
  }
  if (!profundidad) {
    return { ok: false, motivo: "Falta la profundidad promedio (o la mínima y la máxima)." };
  }

  if (datos.forma === "RECTANGULAR") {
    const largo = positivo(datos.largoM);
    const ancho = positivo(datos.anchoM);
    if (!largo || !ancho) return { ok: false, motivo: "Faltan el largo y el ancho." };
    return resultado(
      "RECTANGULAR",
      largo.mul(ancho).mul(profundidad.valor),
      profundidad.aproximado,
      profundidad.aproximado
        ? "Largo × ancho × promedio de profundidad mínima y máxima (aproximado)."
        : "Largo × ancho × profundidad promedio.",
    );
  }

  const diametro = positivo(datos.diametroM);
  if (!diametro) return { ok: false, motivo: "Falta el diámetro." };
  return resultado(
    "CIRCULAR",
    PI.mul(diametro.div(2).pow(2)).mul(profundidad.valor),
    profundidad.aproximado,
    profundidad.aproximado
      ? "π × radio² × promedio de profundidad mínima y máxima (aproximado)."
      : "π × radio² × profundidad promedio.",
  );
}

/**
 * Volumen que puede usar la dosificación: SOLO el confirmado. Un estimado,
 * aunque sea exacto por fórmula, no está validado en sitio.
 */
export function volumenParaDosificar(piscina: { volumenConfirmadoM3?: Num }): Prisma.Decimal | null {
  return positivo(piscina.volumenConfirmadoM3);
}
