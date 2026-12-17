// src/services/piscinas/quimicosBajos.ts
import type { PrismaClient } from "@prisma/client";

import type { ActorModulo } from "../../controller/actorModulo";
import { umbralBajoEfectivo } from "../InventarioServices";

/** Quienes ven el inventario de todos los conjuntos (igual que las existencias del catálogo). */
const ROLES_INVENTARIO = ["gerente", "jefe_operaciones", "supervisor"];

export type QuimicoBajo = { insumoId: number; nombre: string; unidad: string; cantidad: number; minimo: number };

/**
 * Químicos de piscina con existencias bajas por conjunto, con la misma regla
 * de la pantalla de Inventario. Solo para quien ve el inventario.
 */
export async function quimicosBajosDe(prisma: Pick<PrismaClient, "inventarioInsumo">, actor: ActorModulo, conjuntoIds: string[]) {
  const porConjunto = new Map<string, QuimicoBajo[]>();
  if (!ROLES_INVENTARIO.includes(actor.rol) || conjuntoIds.length === 0) return porConjunto;
  const filas = await prisma.inventarioInsumo.findMany({
    where: {
      inventario: { conjuntoId: { in: conjuntoIds } },
      insumo: { productoQuimico: { is: { empresaId: actor.empresaId, activo: true } } },
    },
    select: {
      insumoId: true,
      cantidad: true,
      umbralMinimo: true,
      inventario: { select: { conjuntoId: true } },
      insumo: { select: { nombre: true, unidad: true, umbralBajo: true } },
    },
    orderBy: { insumo: { nombre: "asc" } },
  });
  for (const f of filas) {
    const cantidad = Number(f.cantidad);
    const minimo = umbralBajoEfectivo(f.umbralMinimo, f.insumo.umbralBajo);
    if (cantidad > minimo) continue;
    const { conjuntoId } = f.inventario;
    const lista = porConjunto.get(conjuntoId) ?? [];
    lista.push({ insumoId: f.insumoId, nombre: f.insumo.nombre, unidad: f.insumo.unidad, cantidad, minimo });
    porConjunto.set(conjuntoId, lista);
  }
  return porConjunto;
}
