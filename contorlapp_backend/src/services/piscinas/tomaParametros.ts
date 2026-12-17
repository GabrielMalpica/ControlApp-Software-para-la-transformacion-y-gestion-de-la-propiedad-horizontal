// src/services/piscinas/tomaParametros.ts
//
// Tareas con "Requiere toma de parámetros" (docs/piscinas.md, "Toma de
// parámetros en las tareas"). Una tarea la pide si se marcó a mano
// (`Tarea.requiereTomaParametros`) o si viene de una preventiva marcada: se
// resuelve al leer por `definicionId`, así cualquier camino del generador
// (dividir, rescatar excluidas, publicar, reprogramar) la conserva sin
// copiar el campo en cada uno. Las piscinas que cubre salen de su lugar
// (lugares.ts): la del área o todas las de la zona.
import type { Prisma } from "@prisma/client";

import type { DbClient } from "../../db/types";
import { errorLugarSinPiscina, lugarTienePiscina, piscinasPorElemento, type PiscinaDeTarea } from "./lugares";

type TareaBase = {
  definicionId?: number | null;
  elementoId?: number | null;
  requiereTomaParametros?: boolean | null;
};

/** Definiciones (de esa lista) que tienen el check marcado. */
export async function definicionesConToma(db: DbClient, definicionIds: Array<number | null | undefined>): Promise<Set<number>> {
  const ids = [...new Set(definicionIds.filter((id): id is number => typeof id === "number" && id > 0))];
  if (ids.length === 0) return new Set();
  const filas = await db.definicionTareaPreventiva.findMany({
    where: { id: { in: ids }, requiereTomaParametros: true },
    select: { id: true },
  });
  return new Set(filas.map((f) => f.id));
}

/**
 * Agrega a cada tarea `requiereTomaParametros` (efectivo), `piscinasToma`
 * (vacío si no la pide) y `tomasRegistradas` (piscinas que ya tienen la toma
 * de esa tarea). No cambia el resto de campos.
 */
export async function anotarTomaParametros<T extends TareaBase & { id?: number }>(
  db: DbClient,
  tareas: T[],
): Promise<Array<T & { requiereTomaParametros: boolean; piscinasToma: PiscinaDeTarea[]; tomasRegistradas: number[] }>> {
  if (tareas.length === 0) return [];
  const conToma = await definicionesConToma(
    db,
    tareas.map((t) => t.definicionId),
  );
  const requiere = (t: T) => t.requiereTomaParametros === true || (t.definicionId != null && conToma.has(t.definicionId));
  const marcadas = tareas.filter(requiere);
  const elementos = marcadas.map((t) => t.elementoId).filter((id): id is number => typeof id === "number");
  const piscinas = await piscinasPorElemento(db, elementos);
  const ids = marcadas.map((t) => t.id).filter((id): id is number => typeof id === "number");
  const registradas = new Map<number, number[]>();
  if (ids.length) {
    const filas = await db.medicionPiscina.findMany({
      where: { tareaId: { in: ids }, anulada: false },
      select: { tareaId: true, piscinaId: true },
    });
    for (const f of filas) {
      if (f.tareaId == null) continue;
      const lista = registradas.get(f.tareaId) ?? [];
      if (!lista.includes(f.piscinaId)) lista.push(f.piscinaId);
      registradas.set(f.tareaId, lista);
    }
  }
  return tareas.map((t) => {
    const marca = requiere(t);
    return {
      ...t,
      requiereTomaParametros: marca,
      piscinasToma: marca && t.elementoId != null ? (piscinas.get(t.elementoId) ?? []) : [],
      tomasRegistradas: marca && typeof t.id === "number" ? (registradas.get(t.id) ?? []) : [],
    };
  });
}

/**
 * Filtro Prisma de las tareas que piden toma de parámetros dentro de un
 * conjunto de definiciones ya resueltas (`definicionesConTomaDe`).
 */
export function filtroTareasConToma(definicionIds: number[]): Prisma.TareaWhereInput {
  return {
    OR: [{ requiereTomaParametros: true }, ...(definicionIds.length ? [{ definicionId: { in: definicionIds } }] : [])],
  };
}

/** Ids de las preventivas marcadas en esos conjuntos (para `filtroTareasConToma`). */
export async function definicionesConTomaDe(db: DbClient, conjuntoIds: string[]): Promise<number[]> {
  if (conjuntoIds.length === 0) return [];
  const filas = await db.definicionTareaPreventiva.findMany({
    where: { conjuntoId: { in: conjuntoIds }, requiereTomaParametros: true },
    select: { id: true },
  });
  return filas.map((f) => f.id);
}

/** Rechaza el check "toma de parámetros" en un lugar sin piscina. */
export async function exigirLugarParaToma(db: DbClient, elementoId: number): Promise<void> {
  if (!(await lugarTienePiscina(db, elementoId))) throw errorLugarSinPiscina();
}
