// src/utils/piscinas/evaluacion.ts
//
// Evaluación determinista de un resultado contra el rango vigente
// (RangoParametroVersion). Sin rango configurado no se adivina: queda gris.
//   VERDE    dentro de [minimo, maximo]
//   AMARILLO fuera del rango pero dentro de [criticoMinimo, criticoMaximo]
//            (o fuera del rango cuando no hay límites críticos configurados)
//   ROJO     más allá de un límite crítico
//   GRIS     no medido, inválido o sin rango
import { Prisma } from "@prisma/client";

type Num = Prisma.Decimal | number | string | null | undefined;

export type RangoEvaluable = {
  id: number;
  version: number;
  tipoEstanque?: string | null;
  minimo?: Num;
  maximo?: Num;
  objetivo?: Num;
  criticoMinimo?: Num;
  criticoMaximo?: Num;
  fuente: string;
  causasPosibles?: string | null;
  accionesRecomendadas?: string | null;
  restriccionesUso?: string | null;
  requiereRevisionTecnica?: boolean;
  vigenteDesde: Date;
  vigenteHasta?: Date | null;
};

export type Semaforo = "VERDE" | "AMARILLO" | "ROJO" | "GRIS";
export type DireccionDesviacion = "BAJO" | "ALTO";

export type Evaluacion = {
  semaforo: Semaforo;
  /** Distancia al límite más cercano del rango (0 si está dentro). */
  desviacion: Prisma.Decimal | null;
  direccion: DireccionDesviacion | null;
  mensaje: string;
  requiereRevisionTecnica: boolean;
  /** Copia de lo usado, para guardar con el resultado. */
  snapshot: Record<string, unknown>;
};

function dec(valor: Num): Prisma.Decimal | null {
  if (valor === null || valor === undefined || valor === "") return null;
  const d = new Prisma.Decimal(valor);
  return d.isFinite() ? d : null;
}

function texto(valor: Prisma.Decimal | null): string | null {
  return valor ? valor.toString() : null;
}

/** Versión vigente en `fecha`; la del tipo de estanque gana a la general. */
export function seleccionarRango<T extends RangoEvaluable>(
  rangos: T[],
  tipoEstanque: string,
  fecha: Date,
): T | null {
  const vigentes = rangos.filter(
    (r) => r.vigenteDesde.getTime() <= fecha.getTime() && (!r.vigenteHasta || r.vigenteHasta.getTime() > fecha.getTime()),
  );
  const ordenar = (lista: T[]) => [...lista].sort((a, b) => b.version - a.version);
  const especificos = ordenar(vigentes.filter((r) => r.tipoEstanque === tipoEstanque));
  if (especificos.length) return especificos[0];
  const generales = ordenar(vigentes.filter((r) => !r.tipoEstanque));
  return generales[0] ?? null;
}

export function evaluarResultado(input: {
  estadoDato: "MEDIDO" | "NO_MEDIDO" | "INVALIDO";
  valor?: Num;
  rango: RangoEvaluable | null;
  unidad?: string;
}): Evaluacion {
  const rango = input.rango;
  const base = {
    rangoVersionId: rango?.id ?? null,
    rangoVersion: rango?.version ?? null,
    minimo: texto(dec(rango?.minimo)),
    maximo: texto(dec(rango?.maximo)),
    objetivo: texto(dec(rango?.objetivo)),
    criticoMinimo: texto(dec(rango?.criticoMinimo)),
    criticoMaximo: texto(dec(rango?.criticoMaximo)),
    fuente: rango?.fuente ?? null,
    unidad: input.unidad ?? null,
  };

  if (input.estadoDato === "NO_MEDIDO") {
    return gris("Parámetro no medido.", base);
  }
  if (input.estadoDato === "INVALIDO") {
    return gris("Resultado inválido: hay que repetir la medición.", base);
  }
  const valor = dec(input.valor);
  if (!valor) return gris("Falta el valor medido.", base);

  const minimo = dec(rango?.minimo);
  const maximo = dec(rango?.maximo);
  if (!rango || (!minimo && !maximo)) {
    return gris("Sin rango configurado para este parámetro: no se puede evaluar.", { ...base, valor: valor.toString() });
  }

  const criticoMinimo = dec(rango.criticoMinimo);
  const criticoMaximo = dec(rango.criticoMaximo);
  const extra = {
    causasPosibles: rango.causasPosibles ?? null,
    accionesRecomendadas: rango.accionesRecomendadas ?? null,
    restriccionesUso: rango.restriccionesUso ?? null,
  };
  const snapshot = { ...base, ...extra, valor: valor.toString() };

  if (minimo && valor.lessThan(minimo)) {
    const critico = !!criticoMinimo && valor.lessThan(criticoMinimo);
    return {
      semaforo: critico ? "ROJO" : "AMARILLO",
      desviacion: minimo.sub(valor),
      direccion: "BAJO",
      mensaje: critico
        ? `Por debajo del límite crítico (${cifra(criticoMinimo!)}).`
        : `Por debajo del mínimo (${cifra(minimo)}).`,
      requiereRevisionTecnica: !!rango.requiereRevisionTecnica,
      snapshot,
    };
  }
  if (maximo && valor.greaterThan(maximo)) {
    const critico = !!criticoMaximo && valor.greaterThan(criticoMaximo);
    return {
      semaforo: critico ? "ROJO" : "AMARILLO",
      desviacion: valor.sub(maximo),
      direccion: "ALTO",
      mensaje: critico
        ? `Por encima del límite crítico (${cifra(criticoMaximo!)}).`
        : `Por encima del máximo (${cifra(maximo)}).`,
      requiereRevisionTecnica: !!rango.requiereRevisionTecnica,
      snapshot,
    };
  }
  return {
    semaforo: "VERDE",
    desviacion: new Prisma.Decimal(0),
    direccion: null,
    mensaje: "Dentro del rango.",
    requiereRevisionTecnica: false,
    snapshot,
  };
}

/** Límite como se lee en Colombia: "7,8". */
function cifra(v: Prisma.Decimal): string {
  return v.toString().replace(".", ",");
}

function gris(mensaje: string, snapshot: Record<string, unknown>): Evaluacion {
  return { semaforo: "GRIS", desviacion: null, direccion: null, mensaje, requiereRevisionTecnica: false, snapshot };
}

const PESO_SEMAFORO: Record<Semaforo, number> = { GRIS: 0, VERDE: 1, AMARILLO: 2, ROJO: 3 };

/** true si `nuevo` es peor que `anterior` (para escalar una alerta). */
export function empeora(anterior: Semaforo, nuevo: Semaforo): boolean {
  return PESO_SEMAFORO[nuevo] > PESO_SEMAFORO[anterior];
}
