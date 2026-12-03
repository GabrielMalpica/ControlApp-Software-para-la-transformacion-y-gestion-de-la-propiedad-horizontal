// src/services/piscinas/alcance.ts
//
// Qué piscinas ve cada rol (docs/piscinas.md):
//   gerente, jefe de operaciones, supervisor → las de su empresa
//   administrador (cliente)                  → las de sus conjuntos
//   operario                                 → las que tiene asignadas o las
//                                              de los conjuntos donde trabaja
// Fuera de alcance responde 404 (no revela que existe).
import type { Prisma, PrismaClient } from "@prisma/client";

import { errorAplicacion } from "../../aplicacion/contexto";
import type { ActorModulo } from "../../controller/actorModulo";
import type { DbClient } from "../../db/types";

export function filtroPiscinasVisibles(actor: ActorModulo): Prisma.PiscinaWhereInput {
  const base: Prisma.PiscinaWhereInput = { empresaId: actor.empresaId };
  switch (actor.rol) {
    case "gerente":
    case "jefe_operaciones":
    case "supervisor":
      return base;
    case "administrador":
      return { ...base, conjunto: { administradorId: actor.id } };
    case "operario":
      return {
        ...base,
        OR: [{ operarios: { some: { id: actor.id } } }, { conjunto: { operarios: { some: { id: actor.id } } } }],
      };
    default:
      // Cualquier otro rol (residente...) no ve piscinas.
      return { ...base, id: -1 };
  }
}

export function noEncontrada(mensaje = "Piscina no encontrada"): Error {
  return errorAplicacion(404, mensaje, "NO_ENCONTRADO");
}

export async function exigirPiscinaVisible(
  db: DbClient | PrismaClient,
  actor: ActorModulo,
  piscinaId: number,
): Promise<{ id: number; conjuntoId: string; empresaId: string; activo: boolean }> {
  const piscina = await db.piscina.findFirst({
    where: { AND: [{ id: piscinaId }, filtroPiscinasVisibles(actor)] },
    select: { id: true, conjuntoId: true, empresaId: true, activo: true },
  });
  if (!piscina) throw noEncontrada();
  return piscina;
}

/** Conjunto de la empresa del actor y, para el administrador, uno suyo. */
export async function exigirConjuntoDeEmpresa(
  db: DbClient | PrismaClient,
  actor: ActorModulo,
  conjuntoId: string,
): Promise<{ nit: string; nombre: string; esSedeTecnica: boolean }> {
  const conjunto = await db.conjunto.findFirst({
    where: {
      nit: conjuntoId,
      empresaId: actor.empresaId,
      ...(actor.rol === "administrador" ? { administradorId: actor.id } : {}),
    },
    select: { nit: true, nombre: true, esSedeTecnica: true },
  });
  if (!conjunto) throw errorAplicacion(404, "Conjunto no encontrado", "NO_ENCONTRADO");
  return conjunto;
}
