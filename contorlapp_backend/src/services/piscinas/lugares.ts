// src/services/piscinas/lugares.ts
//
// Cada piscina es un lugar del conjunto (docs/piscinas.md, "Lugar en el
// conjunto"): una zona o un área del árbol ubicación → zona → área que ya
// usan las tareas. Aquí se arma ese árbol con sugerencias ("parece piscina"),
// se resuelve el lugar al crear o mover una piscina y se averigua qué
// piscinas cubre una tarea (la de su lugar o todas las de su zona).
import { errorAplicacion } from "../../aplicacion/contexto";
import type { DbClient } from "../../db/types";
import { normalizeHeader } from "../../utils/excelParsing";
import { EstructuraConjuntoService } from "../EstructuraConjuntoService";

/** Lugar por nombres (como la carga masiva y el MCP): se crea lo que falte. */
export type LugarPorNombres = { ubicacion: string; zona: string; area?: string | null };

/** Ubicación que creaba la versión anterior cuando no se indicaba el lugar. */
export const NOMBRE_UBICACION_AUTOMATICA = "Zona húmeda";

const PALABRAS_ESTANQUE = [
  "piscina",
  "piscinas",
  "psicina",
  "jacuzzi",
  "jacuzzis",
  "yacuzzi",
  "chapoteadero",
  "estanque",
  "spa",
  "hidromasaje",
  "pileta",
];

/** ¿El nombre del lugar sugiere un estanque? (sin tildes, palabra completa). */
export function pareceEstanque(nombre: string): boolean {
  const palabras = String(nombre ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return palabras.some((p) => PALABRAS_ESTANQUE.includes(p));
}

type PiscinaEnLugar = { id: number; nombre: string; tipo: string; activo: boolean };

export type AreaLugar = {
  id: number;
  nombre: string;
  piscina: PiscinaEnLugar | null;
  pareceEstanque: boolean;
  preventivas: number;
};
export type ZonaLugar = AreaLugar & { areas: AreaLugar[] };
export type UbicacionLugar = { id: number; nombre: string; zonas: ZonaLugar[] };

/** Árbol de lugares del conjunto con la piscina de cada uno y sugerencias. */
export async function arbolLugares(db: DbClient, conjuntoId: string): Promise<UbicacionLugar[]> {
  const ubicaciones = await db.ubicacion.findMany({
    where: { conjuntoId },
    select: {
      id: true,
      nombre: true,
      elementos: {
        select: {
          id: true,
          nombre: true,
          padreId: true,
          piscina: { select: { id: true, nombre: true, tipo: true, activo: true } },
        },
        orderBy: { id: "asc" },
      },
    },
    orderBy: { id: "asc" },
  });
  const elementoIds = ubicaciones.flatMap((u) => u.elementos.map((e) => e.id));
  const conteo = elementoIds.length
    ? await db.definicionTareaPreventiva.groupBy({
        by: ["elementoId"],
        where: { elementoId: { in: elementoIds }, activo: true },
        _count: { _all: true },
      })
    : [];
  const preventivas = new Map(conteo.map((c) => [c.elementoId, c._count._all]));

  const nodo = (e: { id: number; nombre: string; piscina: PiscinaEnLugar | null }): AreaLugar => ({
    id: e.id,
    nombre: e.nombre,
    piscina: e.piscina,
    pareceEstanque: pareceEstanque(e.nombre),
    preventivas: preventivas.get(e.id) ?? 0,
  });

  return ubicaciones.map((u) => ({
    id: u.id,
    nombre: u.nombre,
    zonas: u.elementos
      .filter((e) => e.padreId == null)
      .map((zona) => ({
        ...nodo(zona),
        areas: u.elementos.filter((e) => e.padreId === zona.id).map(nodo),
      })),
  }));
}

/**
 * Elemento (zona o área) del conjunto donde queda la piscina: uno existente
 * (`elementoId`) o uno por nombres que se crea si falta (`lugar`). Nunca uno
 * que ya sea otra piscina: cada estanque es un lugar aparte.
 */
export async function resolverLugarPiscina(
  db: DbClient,
  conjuntoId: string,
  entrada: { elementoId?: number | null; lugar?: LugarPorNombres | null },
  piscinaActualId?: number,
): Promise<{ elementoId: number; ubicacionId: number; nombre: string }> {
  if (!entrada.elementoId === !entrada.lugar) {
    throw errorAplicacion(
      400,
      "Elige el lugar del conjunto donde está la piscina: un área que ya existe o una nueva.",
      "LUGAR_REQUERIDO",
    );
  }

  let elementoId = entrada.elementoId ?? null;
  if (entrada.lugar) {
    const { ubicacion, zona, area } = entrada.lugar;
    await new EstructuraConjuntoService(db, conjuntoId).completar([
      { nombre: ubicacion, zonas: [{ nombre: zona, areas: area ? [area] : [] }] },
    ]);
    elementoId = await buscarPorNombres(db, conjuntoId, entrada.lugar);
  }

  const elemento = await db.elemento.findFirst({
    where: { id: elementoId!, ubicacion: { conjuntoId } },
    select: { id: true, nombre: true, ubicacionId: true, piscina: { select: { id: true, nombre: true } } },
  });
  if (!elemento) throw errorAplicacion(404, "Ese lugar no existe en el conjunto.", "NO_ENCONTRADO");
  if (elemento.piscina && elemento.piscina.id !== piscinaActualId) {
    throw errorAplicacion(
      409,
      `Ese lugar ya es la piscina "${elemento.piscina.nombre}". Cada piscina o jacuzzi va en su propia área: crea un área nueva para este estanque.`,
      "ELEMENTO_OCUPADO",
    );
  }
  return { elementoId: elemento.id, ubicacionId: elemento.ubicacionId, nombre: elemento.nombre };
}

async function buscarPorNombres(db: DbClient, conjuntoId: string, lugar: LugarPorNombres): Promise<number> {
  const clave = (s: string) => normalizeHeader(String(s ?? "").replace(/\s+/g, " ").trim());
  const ubicaciones = await db.ubicacion.findMany({
    where: { conjuntoId },
    select: { elementos: { select: { id: true, nombre: true, padreId: true } }, nombre: true },
  });
  const ubicacion = ubicaciones.find((u) => clave(u.nombre) === clave(lugar.ubicacion));
  const zona = ubicacion?.elementos.find((e) => e.padreId == null && clave(e.nombre) === clave(lugar.zona));
  if (!ubicacion || !zona) throw errorAplicacion(404, "No se encontró el lugar indicado.", "NO_ENCONTRADO");
  if (!lugar.area) return zona.id;
  const area = ubicacion.elementos.find((e) => e.padreId === zona.id && clave(e.nombre) === clave(lugar.area!));
  if (!area) throw errorAplicacion(404, "No se encontró el área indicada.", "NO_ENCONTRADO");
  return area.id;
}

export type PiscinaDeTarea = { id: number; nombre: string; tipo: string; elementoId: number };

/**
 * Piscinas (activas) que cubre cada lugar: la del propio lugar y, si es una
 * zona, las de sus áreas. Así una "Toma de parámetros" en la zona "Piscinas"
 * pide los datos de la piscina de adultos, la de niños y el jacuzzi.
 */
export async function piscinasPorElemento(
  db: DbClient,
  elementoIds: number[],
): Promise<Map<number, PiscinaDeTarea[]>> {
  const resultado = new Map<number, PiscinaDeTarea[]>();
  const ids = [...new Set(elementoIds)].filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) return resultado;
  const piscinas = await db.piscina.findMany({
    where: { activo: true, OR: [{ elementoId: { in: ids } }, { elemento: { padreId: { in: ids } } }] },
    select: { id: true, nombre: true, tipo: true, elementoId: true, elemento: { select: { padreId: true } } },
    orderBy: [{ nombre: "asc" }, { id: "asc" }],
  });
  for (const p of piscinas) {
    const fila: PiscinaDeTarea = { id: p.id, nombre: p.nombre, tipo: p.tipo, elementoId: p.elementoId };
    for (const destino of [p.elementoId, p.elemento.padreId]) {
      if (destino == null || !ids.includes(destino)) continue;
      const lista = resultado.get(destino) ?? [];
      if (!lista.some((x) => x.id === p.id)) lista.push(fila);
      resultado.set(destino, lista);
    }
  }
  return resultado;
}

/** ¿El lugar es una piscina o una zona con piscinas? (para aceptar el check). */
export async function lugarTienePiscina(db: DbClient, elementoId: number): Promise<boolean> {
  const mapa = await piscinasPorElemento(db, [elementoId]);
  return (mapa.get(elementoId)?.length ?? 0) > 0;
}

/** Error uniforme cuando se marca "toma de parámetros" fuera de una piscina. */
export function errorLugarSinPiscina(): Error {
  return errorAplicacion(
    400,
    "La toma de parámetros solo se puede pedir en un lugar que sea piscina (o en una zona con piscinas). Registra primero la piscina en el módulo Piscinas.",
    "LUGAR_SIN_PISCINA",
  );
}

/** Tareas abiertas: las que todavía pueden cambiar de lugar al mover una piscina. */
export const ESTADOS_TAREA_ABIERTA = ["ASIGNADA", "EN_PROCESO", "PENDIENTE_REPROGRAMACION"] as const;
