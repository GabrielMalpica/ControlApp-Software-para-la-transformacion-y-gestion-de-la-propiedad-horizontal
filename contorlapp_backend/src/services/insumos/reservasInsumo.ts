// src/services/insumos/reservasInsumo.ts
//
// Reservas de inventario CALCULADAS (no se guardan, igual que "pendiente" en
// piscinas): lo que ya está comprometido y aún no se consume.
//   - Tratamientos de piscina AUTORIZADOS cuya tarea correctiva no se ha
//     aplicado: la cantidad autorizada del producto, en la unidad del insumo.
//   - Recursos de órdenes de servicio con insumo en estado RESERVADO, de
//     órdenes no cerradas ni canceladas.
// Al cerrarse la tarea (se descuenta en el kardex), al consumir o liberar el
// recurso, o al cancelarse la orden, la reserva deja de contar sola.
// Disponible = existencias del inventario del conjunto − reservado.
import { Prisma, type PrismaClient } from "@prisma/client";

import type { DbClient } from "../../db/types";
import { convertirUnidad } from "../../utils/piscinas/dosificacion";
import { tareaAplicada } from "../piscinas/lecturas";

export type OrigenReserva = "TRATAMIENTO_PISCINA" | "ORDEN_SERVICIO";

export type ReservaInsumo = {
  conjuntoId: string;
  insumoId: number;
  cantidad: Prisma.Decimal;
  origen: OrigenReserva;
  origenId: number;
  descripcion: string;
};

export type Disponibilidad = {
  existencias: Prisma.Decimal;
  reservado: Prisma.Decimal;
  disponible: Prisma.Decimal;
  reservas: ReservaInsumo[];
};

export const claveReserva = (conjuntoId: string, insumoId: number) => `${conjuntoId}:${insumoId}`;

export async function reservasActivas(
  db: DbClient | PrismaClient,
  empresaId: string,
  filtro: { conjuntoIds?: string[]; insumoIds?: number[]; excluirRecursoId?: number } = {},
): Promise<{ reservas: ReservaInsumo[]; sinConvertir: number }> {
  const enConjuntos = filtro.conjuntoIds ? { in: filtro.conjuntoIds } : undefined;
  const enInsumos = filtro.insumoIds ? { in: filtro.insumoIds } : undefined;
  const [tratamientos, recursos] = await Promise.all([
    db.tratamientoPiscina.findMany({
      where: {
        estado: "AUTORIZADO",
        piscina: { empresaId },
        conjuntoId: enConjuntos,
        producto: { insumoId: enInsumos },
      },
      select: {
        id: true,
        conjuntoId: true,
        cantidadAutorizada: true,
        unidad: true,
        tarea: { select: { estado: true } },
        piscina: { select: { nombre: true } },
        producto: { select: { insumoId: true, insumo: { select: { nombre: true, unidad: true } } } },
      },
    }),
    db.ordenServicioRecurso.findMany({
      where: {
        estado: "RESERVADO",
        insumoId: enInsumos ?? { not: null },
        ...(filtro.excluirRecursoId ? { id: { not: filtro.excluirRecursoId } } : {}),
        orden: { empresaId, estado: { notIn: ["CERRADA", "CANCELADA"] }, conjuntoId: enConjuntos },
      },
      select: {
        id: true,
        cantidad: true,
        unidad: true,
        insumoId: true,
        descripcion: true,
        orden: { select: { codigo: true, conjuntoId: true } },
      },
    }),
  ]);
  // El recurso guarda el id del insumo sin relación: la unidad se busca aparte.
  const idsRecursos = [...new Set(recursos.map((r) => r.insumoId).filter((x): x is number => x !== null))];
  const unidades = new Map(
    (idsRecursos.length
      ? await db.insumo.findMany({ where: { id: { in: idsRecursos } }, select: { id: true, unidad: true } })
      : []
    ).map((i) => [i.id, i.unidad]),
  );

  const reservas: ReservaInsumo[] = [];
  let sinConvertir = 0;
  for (const t of tratamientos) {
    if (!t.producto || !t.cantidadAutorizada || tareaAplicada(t.tarea?.estado)) continue;
    const cantidad = convertirUnidad(t.cantidadAutorizada, t.unidad ?? t.producto.insumo.unidad, t.producto.insumo.unidad);
    if (!cantidad) {
      sinConvertir += 1;
      continue;
    }
    reservas.push({
      conjuntoId: t.conjuntoId,
      insumoId: t.producto.insumoId,
      cantidad,
      origen: "TRATAMIENTO_PISCINA",
      origenId: t.id,
      descripcion: `Tratamiento autorizado en ${t.piscina.nombre}`,
    });
  }
  for (const r of recursos) {
    const unidadInsumo = r.insumoId ? unidades.get(r.insumoId) : undefined;
    if (!r.insumoId || !unidadInsumo) continue;
    const cantidad = convertirUnidad(r.cantidad, r.unidad, unidadInsumo);
    if (!cantidad) {
      sinConvertir += 1;
      continue;
    }
    reservas.push({
      conjuntoId: r.orden.conjuntoId,
      insumoId: r.insumoId,
      cantidad,
      origen: "ORDEN_SERVICIO",
      origenId: r.id,
      descripcion: `${r.orden.codigo}: ${r.descripcion}`,
    });
  }
  return { reservas, sinConvertir };
}

/** Existencias, reservado y disponible por conjunto e insumo. */
export async function disponibilidad(
  db: DbClient | PrismaClient,
  empresaId: string,
  pares: Array<{ conjuntoId: string; insumoId: number }>,
  opciones: { excluirRecursoId?: number } = {},
): Promise<Map<string, Disponibilidad>> {
  const resultado = new Map<string, Disponibilidad>();
  if (!pares.length) return resultado;
  const conjuntoIds = [...new Set(pares.map((p) => p.conjuntoId))];
  const insumoIds = [...new Set(pares.map((p) => p.insumoId))];
  const [{ reservas }, existencias] = await Promise.all([
    reservasActivas(db, empresaId, { conjuntoIds, insumoIds, excluirRecursoId: opciones.excluirRecursoId }),
    db.inventarioInsumo.findMany({
      where: { insumoId: { in: insumoIds }, inventario: { conjuntoId: { in: conjuntoIds } } },
      select: { insumoId: true, cantidad: true, inventario: { select: { conjuntoId: true } } },
    }),
  ]);
  for (const p of pares) {
    const clave = claveReserva(p.conjuntoId, p.insumoId);
    if (resultado.has(clave)) continue;
    const propias = reservas.filter((r) => r.conjuntoId === p.conjuntoId && r.insumoId === p.insumoId);
    const stock = existencias
      .filter((e) => e.insumoId === p.insumoId && e.inventario.conjuntoId === p.conjuntoId)
      .reduce((a, e) => a.add(e.cantidad), new Prisma.Decimal(0));
    const reservado = propias.reduce((a, r) => a.add(r.cantidad), new Prisma.Decimal(0));
    resultado.set(clave, { existencias: stock, reservado, disponible: stock.sub(reservado), reservas: propias });
  }
  return resultado;
}
