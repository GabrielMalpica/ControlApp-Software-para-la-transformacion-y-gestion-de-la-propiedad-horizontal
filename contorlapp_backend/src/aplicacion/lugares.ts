// src/aplicacion/lugares.ts
//
// Lugares de un conjunto por nombre: ubicacion -> zona (elemento raiz) ->
// area (elemento hijo), la misma jerarquia de la plantilla de carga masiva.
// Asi la IA indica "Piscina / Cuarto de maquinas / Bomba" en vez de ids.
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

import { normalizedLocationKey } from "../utils/excelParsing";
import type { ContextoAccion } from "./contexto";
import { asegurarPermiso, conjuntoAccesible } from "./politicas";

type Cliente = PrismaClient | Prisma.TransactionClient;

export const LugarMcpDTO = {
  ubicacion: z.string().trim().min(2).max(80).describe("Nombre de la ubicación (consultar_estructura_conjunto)."),
  zona: z.string().trim().min(1).max(80).describe("Nombre de la zona dentro de la ubicación."),
  area: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .optional()
    .describe("Nombre del área dentro de la zona. Sin área, la actividad queda sobre la zona."),
};

export type LugarPorNombre = { ubicacion: string; zona: string; area?: string };
export type LugarResuelto = { ubicacionId: number; elementoId: number; etiqueta: string };

export type EstructuraConjunto = Array<{
  ubicacion: string;
  zonas: Array<{ zona: string; areas: string[] }>;
}>;

export class MapaLugares {
  private constructor(
    private readonly porClave: Map<string, LugarResuelto | "AMBIGUO">,
    readonly estructura: EstructuraConjunto,
  ) {}

  static async cargar(cliente: Cliente, conjuntoId: string): Promise<MapaLugares> {
    const ubicaciones = await cliente.ubicacion.findMany({
      where: { conjuntoId },
      select: {
        id: true,
        nombre: true,
        elementos: { select: { id: true, nombre: true, padreId: true }, orderBy: { id: "asc" } },
      },
      orderBy: { id: "asc" },
    });
    const porClave = new Map<string, LugarResuelto | "AMBIGUO">();
    const poner = (clave: string, lugar: LugarResuelto) => {
      porClave.set(clave, porClave.has(clave) ? "AMBIGUO" : lugar);
    };
    const estructura: EstructuraConjunto = [];
    for (const u of ubicaciones) {
      const zonas = u.elementos.filter((e) => e.padreId == null);
      const nodo = { ubicacion: u.nombre, zonas: [] as Array<{ zona: string; areas: string[] }> };
      for (const z of zonas) {
        poner(normalizedLocationKey(u.nombre, z.nombre), {
          ubicacionId: u.id,
          elementoId: z.id,
          etiqueta: `${u.nombre} / ${z.nombre}`,
        });
        const areas = u.elementos.filter((e) => e.padreId === z.id);
        for (const a of areas) {
          poner(normalizedLocationKey(u.nombre, z.nombre, a.nombre), {
            ubicacionId: u.id,
            elementoId: a.id,
            etiqueta: `${u.nombre} / ${z.nombre} / ${a.nombre}`,
          });
        }
        nodo.zonas.push({ zona: z.nombre, areas: areas.map((a) => a.nombre) });
      }
      estructura.push(nodo);
    }
    return new MapaLugares(porClave, estructura);
  }

  /** El lugar o el motivo por el que no se encontro (para el error de la fila). */
  resolver(lugar: LugarPorNombre): LugarResuelto | { motivo: string } {
    const partes = [lugar.ubicacion, lugar.zona, ...(lugar.area ? [lugar.area] : [])];
    const encontrado = this.porClave.get(normalizedLocationKey(...partes));
    const ruta = partes.join(" / ");
    if (encontrado === "AMBIGUO") {
      return { motivo: `Hay más de un lugar llamado "${ruta}"; renómbralo en ControlApp para distinguirlos.` };
    }
    if (!encontrado) {
      return {
        motivo: `No existe el lugar "${ruta}" en el conjunto. Revisa los nombres con consultar_estructura_conjunto.`,
      };
    }
    return encontrado;
  }
}

/** Ubicaciones, zonas y areas de un conjunto por nombre (para lotes de tareas). */
export async function estructuraConjunto(prisma: PrismaClient, ctx: ContextoAccion, nit: string) {
  await asegurarPermiso(prisma, ctx, "conjuntos.ver", "conjuntos.gestionar", "tareas.crear", "cronograma.publicar");
  const conjunto = await conjuntoAccesible(prisma, ctx, nit);
  const mapa = await MapaLugares.cargar(prisma, conjunto.nit);
  return { conjunto: { conjuntoId: conjunto.nit, nombre: conjunto.nombre }, ubicaciones: mapa.estructura };
}
