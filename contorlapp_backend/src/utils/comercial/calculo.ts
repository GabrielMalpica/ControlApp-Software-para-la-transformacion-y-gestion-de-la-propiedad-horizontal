// src/utils/comercial/calculo.ts
//
// Motor de cálculo de cotizaciones (docs/comercial.md). Puro y con Decimal.
//
//   1. Por línea: bruto = cantidad × precio unitario (al peso); neto = bruto − descuento.
//   2. Las líneas se agrupan por tratamiento tributario y por grupo se calcula:
//      - AIU ADICIONADO: A, I y U sobre el neto (cada uno al peso) y se SUMAN.
//      - AIU INCLUIDO: el precio ya trae el AIU; se desglosa (costo directo =
//        neto / (1 + %AIU)) sin sumarlo otra vez.
//      - NO_APLICA: sin AIU.
//      - Base del IVA según el tratamiento (AIU, utilidad, subtotal, subtotal
//        + AIU o ninguna) e IVA = base × tarifa, al peso.
//   3. AIU e IVA del grupo se reparten entre sus líneas en proporción al neto
//      (resto al peso más grande), así la suma de líneas cuadra exacta.
// Caso de control del prototipo: 125.878 con A=10 %, IVA 19 % sobre AIU → 140.858.
// Las tarifas y bases las define contabilidad: aquí solo se aplican.
import { Prisma } from "@prisma/client";

import { aDecimal, porcentajeEnPesos, redondearPeso, totalLinea } from "../dineroCop";

export type ModoAiu = "NO_APLICA" | "ADICIONADO" | "INCLUIDO";
export type BaseIva = "NINGUNA" | "AIU" | "UTILIDAD" | "SUBTOTAL" | "SUBTOTAL_AIU";

type Num = Prisma.Decimal | number | string;

export type TratamientoCalculo = {
  id?: number | null;
  codigo: string;
  nombre: string;
  modoAiu: ModoAiu;
  administracionPct: Num;
  imprevistosPct: Num;
  utilidadPct: Num;
  baseIva: BaseIva;
  tarifaIvaPct: Num;
};

export type ItemCalculo = {
  descripcion: string;
  cantidad: Num;
  precioUnitario: Num;
  descuento?: Num;
  tratamiento: TratamientoCalculo;
};

export type LineaCalculada = {
  bruto: Prisma.Decimal;
  descuento: Prisma.Decimal;
  base: Prisma.Decimal;
  aiu: Prisma.Decimal;
  baseGravable: Prisma.Decimal;
  iva: Prisma.Decimal;
  total: Prisma.Decimal;
};

export type GrupoCalculado = {
  tratamiento: TratamientoCalculo;
  neto: Prisma.Decimal;
  costoDirecto: Prisma.Decimal;
  administracion: Prisma.Decimal;
  imprevistos: Prisma.Decimal;
  utilidad: Prisma.Decimal;
  aiu: Prisma.Decimal;
  aiuSumado: boolean;
  precioAntesImpuestos: Prisma.Decimal;
  baseGravable: Prisma.Decimal;
  iva: Prisma.Decimal;
  total: Prisma.Decimal;
};

export type ResultadoCalculo = {
  lineas: LineaCalculada[];
  grupos: GrupoCalculado[];
  subtotal: Prisma.Decimal;
  descuentos: Prisma.Decimal;
  neto: Prisma.Decimal;
  aiu: Prisma.Decimal;
  precioAntesImpuestos: Prisma.Decimal;
  baseGravable: Prisma.Decimal;
  iva: Prisma.Decimal;
  total: Prisma.Decimal;
};

export class ErrorCalculo extends Error {
  status = 400;
  code = "CALCULO_INVALIDO";
}

const CERO = new Prisma.Decimal(0);
const CIEN = new Prisma.Decimal(100);

function pct(valor: Num, campo: string): Prisma.Decimal {
  const d = aDecimal(valor);
  if (d.isNegative() || d.greaterThan(100)) throw new ErrorCalculo(`${campo} debe estar entre 0 y 100.`);
  return d;
}

/** Errores de configuración que harían cobrar mal (doble AIU, IVA sin base...). */
export function validarTratamiento(t: TratamientoCalculo): void {
  const a = pct(t.administracionPct, "Administración");
  const i = pct(t.imprevistosPct, "Imprevistos");
  const u = pct(t.utilidadPct, "Utilidad");
  const tarifa = pct(t.tarifaIvaPct, "La tarifa de IVA");
  const totalAiu = a.add(i).add(u);
  if (t.modoAiu === "NO_APLICA" && !totalAiu.isZero()) {
    throw new ErrorCalculo(`"${t.nombre}": sin AIU no puede tener porcentajes de AIU.`);
  }
  if (t.modoAiu !== "NO_APLICA" && totalAiu.isZero()) {
    throw new ErrorCalculo(`"${t.nombre}": con AIU indique al menos un porcentaje.`);
  }
  if ((t.baseIva === "AIU" || t.baseIva === "SUBTOTAL_AIU") && t.modoAiu === "NO_APLICA") {
    throw new ErrorCalculo(`"${t.nombre}": el IVA sobre AIU requiere un tratamiento con AIU.`);
  }
  if (t.baseIva === "UTILIDAD" && u.isZero()) {
    throw new ErrorCalculo(`"${t.nombre}": el IVA sobre la utilidad requiere un porcentaje de utilidad.`);
  }
  if (t.baseIva === "NINGUNA" && !tarifa.isZero()) {
    throw new ErrorCalculo(`"${t.nombre}": sin base de IVA la tarifa debe ser 0.`);
  }
  if (t.baseIva !== "NINGUNA" && tarifa.isZero()) {
    throw new ErrorCalculo(`"${t.nombre}": indique la tarifa de IVA o use "ninguna" como base.`);
  }
}

/** Reparte `total` en proporción a `pesos`, al peso, con suma exacta (método del mayor resto). */
export function prorratear(total: Prisma.Decimal, pesos: Prisma.Decimal[]): Prisma.Decimal[] {
  const sumaPesos = pesos.reduce((a, p) => a.add(p), CERO);
  if (total.isZero() || sumaPesos.isZero()) return pesos.map(() => CERO);
  const exactos = pesos.map((p) => total.mul(p).div(sumaPesos));
  const enteros = exactos.map((x) => x.floor());
  let resto = total.sub(enteros.reduce((a, x) => a.add(x), CERO)).toNumber();
  const orden = exactos.map((x, i) => ({ i, fraccion: x.sub(x.floor()).toNumber() })).sort((a, b) => b.fraccion - a.fraccion);
  for (const { i } of orden) {
    if (resto <= 0) break;
    enteros[i] = enteros[i].add(1);
    resto -= 1;
  }
  return enteros;
}

function claveTratamiento(t: TratamientoCalculo): string {
  return JSON.stringify([
    t.codigo,
    t.modoAiu,
    aDecimal(t.administracionPct).toString(),
    aDecimal(t.imprevistosPct).toString(),
    aDecimal(t.utilidadPct).toString(),
    t.baseIva,
    aDecimal(t.tarifaIvaPct).toString(),
  ]);
}

export function calcularCotizacion(items: ItemCalculo[]): ResultadoCalculo {
  if (!items.length) throw new ErrorCalculo("La cotización necesita al menos un concepto.");

  const brutos = items.map((item, i) => {
    const cantidad = aDecimal(item.cantidad);
    const precio = aDecimal(item.precioUnitario);
    const descuento = redondearPeso(item.descuento ?? 0);
    if (!item.descripcion?.trim()) throw new ErrorCalculo(`El concepto ${i + 1} necesita descripción.`);
    if (cantidad.lessThanOrEqualTo(0)) throw new ErrorCalculo(`La cantidad del concepto ${i + 1} debe ser mayor que cero.`);
    if (precio.isNegative()) throw new ErrorCalculo(`El precio del concepto ${i + 1} no puede ser negativo.`);
    if (descuento.isNegative()) throw new ErrorCalculo(`El descuento del concepto ${i + 1} no puede ser negativo.`);
    validarTratamiento(item.tratamiento);
    const bruto = totalLinea(cantidad, precio);
    if (descuento.greaterThan(bruto)) throw new ErrorCalculo(`El descuento del concepto ${i + 1} supera su valor.`);
    return { bruto, descuento, neto: bruto.sub(descuento) };
  });

  const grupos = new Map<string, { tratamiento: TratamientoCalculo; indices: number[] }>();
  items.forEach((item, i) => {
    const clave = claveTratamiento(item.tratamiento);
    const grupo = grupos.get(clave) ?? { tratamiento: item.tratamiento, indices: [] };
    grupo.indices.push(i);
    grupos.set(clave, grupo);
  });

  const lineas: LineaCalculada[] = brutos.map((b) => ({
    bruto: b.bruto,
    descuento: b.descuento,
    base: b.neto,
    aiu: CERO,
    baseGravable: CERO,
    iva: CERO,
    total: b.neto,
  }));
  const calculados: GrupoCalculado[] = [];

  for (const { tratamiento: t, indices } of grupos.values()) {
    const neto = indices.reduce((a, i) => a.add(brutos[i].neto), CERO);
    const pa = aDecimal(t.administracionPct);
    const pi = aDecimal(t.imprevistosPct);
    const pu = aDecimal(t.utilidadPct);
    let costoDirecto = neto;
    let administracion = CERO;
    let imprevistos = CERO;
    let utilidad = CERO;
    let aiuSumado = false;

    if (t.modoAiu === "ADICIONADO") {
      administracion = porcentajeEnPesos(neto, pa);
      imprevistos = porcentajeEnPesos(neto, pi);
      utilidad = porcentajeEnPesos(neto, pu);
      aiuSumado = true;
    } else if (t.modoAiu === "INCLUIDO") {
      const factor = CIEN.add(pa).add(pi).add(pu).div(CIEN);
      costoDirecto = redondearPeso(neto.div(factor));
      administracion = porcentajeEnPesos(costoDirecto, pa);
      imprevistos = porcentajeEnPesos(costoDirecto, pi);
      // La utilidad cierra la diferencia para que costo + AIU = precio exacto.
      utilidad = neto.sub(costoDirecto).sub(administracion).sub(imprevistos);
    }
    const aiu = administracion.add(imprevistos).add(utilidad);
    const precioAntesImpuestos = aiuSumado ? neto.add(aiu) : neto;
    const baseGravable = {
      NINGUNA: CERO,
      AIU: aiu,
      UTILIDAD: utilidad,
      SUBTOTAL: costoDirecto,
      SUBTOTAL_AIU: costoDirecto.add(aiu),
    }[t.baseIva];
    const iva = porcentajeEnPesos(baseGravable, t.tarifaIvaPct);
    const total = precioAntesImpuestos.add(iva);

    calculados.push({
      tratamiento: t,
      neto,
      costoDirecto,
      administracion,
      imprevistos,
      utilidad,
      aiu,
      aiuSumado,
      precioAntesImpuestos,
      baseGravable,
      iva,
      total,
    });

    const pesos = indices.map((i) => brutos[i].neto);
    const aiuLineas = prorratear(aiu, pesos);
    const baseLineas = prorratear(baseGravable, pesos);
    const ivaLineas = prorratear(iva, pesos);
    indices.forEach((i, k) => {
      lineas[i] = {
        ...lineas[i],
        aiu: aiuLineas[k],
        baseGravable: baseLineas[k],
        iva: ivaLineas[k],
        total: brutos[i].neto.add(aiuSumado ? aiuLineas[k] : CERO).add(ivaLineas[k]),
      };
    });
  }

  const sumar = (f: (g: GrupoCalculado) => Prisma.Decimal) => calculados.reduce((a, g) => a.add(f(g)), CERO);
  return {
    lineas,
    grupos: calculados,
    subtotal: brutos.reduce((a, b) => a.add(b.bruto), CERO),
    descuentos: brutos.reduce((a, b) => a.add(b.descuento), CERO),
    neto: sumar((g) => g.neto),
    aiu: sumar((g) => g.aiu),
    precioAntesImpuestos: sumar((g) => g.precioAntesImpuestos),
    baseGravable: sumar((g) => g.baseGravable),
    iva: sumar((g) => g.iva),
    total: sumar((g) => g.total),
  };
}

/** Versión serializable (texto) de los totales, para guardar y mostrar. */
export function totalesComoTexto(r: ResultadoCalculo) {
  const s = (d: Prisma.Decimal) => d.toString();
  return {
    subtotal: s(r.subtotal),
    descuentos: s(r.descuentos),
    neto: s(r.neto),
    aiu: s(r.aiu),
    precioAntesImpuestos: s(r.precioAntesImpuestos),
    baseGravable: s(r.baseGravable),
    iva: s(r.iva),
    total: s(r.total),
    grupos: r.grupos.map((g) => ({
      tratamiento: { codigo: g.tratamiento.codigo, nombre: g.tratamiento.nombre },
      modoAiu: g.tratamiento.modoAiu,
      baseIva: g.tratamiento.baseIva,
      tarifaIvaPct: aDecimal(g.tratamiento.tarifaIvaPct).toString(),
      neto: s(g.neto),
      costoDirecto: s(g.costoDirecto),
      administracion: s(g.administracion),
      imprevistos: s(g.imprevistos),
      utilidad: s(g.utilidad),
      aiu: s(g.aiu),
      aiuSumado: g.aiuSumado,
      precioAntesImpuestos: s(g.precioAntesImpuestos),
      baseGravable: s(g.baseGravable),
      iva: s(g.iva),
      total: s(g.total),
    })),
  };
}
