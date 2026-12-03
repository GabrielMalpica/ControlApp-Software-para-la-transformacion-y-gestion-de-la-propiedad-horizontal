// src/utils/dineroCop.ts
//
// Dinero en pesos colombianos para los módulos comerciales. Todo con
// Prisma.Decimal (sin coma flotante). Política de redondeo (docs/comercial.md):
// cada componente que se calcula (AIU, IVA...) se redondea al peso, con la
// mitad hacia arriba, ANTES de usarse como base del siguiente. Así el caso de
// control del prototipo (subtotal 125.878, AIU 10 %, IVA 19 % sobre AIU) da
// AIU 12.588 + IVA 2.392 = total 140.858.
import { Prisma } from "@prisma/client";

export type MontoEntrada = Prisma.Decimal | number | string;

const CERO = new Prisma.Decimal(0);
const CIEN = new Prisma.Decimal(100);

/** Convierte a Decimal y rechaza NaN o infinitos (no se aceptan montos inválidos). */
export function aDecimal(valor: MontoEntrada): Prisma.Decimal {
  const decimal = valor instanceof Prisma.Decimal ? valor : new Prisma.Decimal(valor);
  if (!decimal.isFinite()) {
    throw new RangeError("Monto no válido");
  }
  return decimal;
}

/** Redondea al peso entero, mitad hacia arriba (0,5 → 1; -0,5 → -1). */
export function redondearPeso(valor: MontoEntrada): Prisma.Decimal {
  return aDecimal(valor).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP);
}

/** `base × porcentaje / 100`, redondeado al peso. `porcentaje` 19 = 19 %. */
export function porcentajeEnPesos(base: MontoEntrada, porcentaje: MontoEntrada): Prisma.Decimal {
  return redondearPeso(aDecimal(base).mul(aDecimal(porcentaje)).div(CIEN));
}

/** Suma exacta de montos (sin redondear). */
export function sumarMontos(valores: Iterable<MontoEntrada>): Prisma.Decimal {
  let total = CERO;
  for (const valor of valores) total = total.add(aDecimal(valor));
  return total;
}

/** Cantidad × precio unitario redondeado al peso (la cantidad puede tener decimales). */
export function totalLinea(cantidad: MontoEntrada, precioUnitario: MontoEntrada): Prisma.Decimal {
  return redondearPeso(aDecimal(cantidad).mul(aDecimal(precioUnitario)));
}

/** Formato para documentos y pantallas: `$140.858` (sin decimales). */
export function formatearPesos(valor: MontoEntrada): string {
  const entero = redondearPeso(valor);
  const negativo = entero.isNegative() && !entero.isZero();
  const digitos = entero.abs().toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${negativo ? "-" : ""}$${digitos}`;
}
