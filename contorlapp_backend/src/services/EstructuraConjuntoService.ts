// src/services/EstructuraConjuntoService.ts
//
// Lugares de un conjunto ya creado: ubicación → zona (elemento raíz) → área
// (elemento hijo), la jerarquía de la carga masiva. Solo agrega lo que falta y
// renombra; nunca borra ni mueve (las tareas, preventivas y diagnósticos
// guardan el id del lugar, y moverlo los dejaría apuntando a otra ubicación).
// Los nombres se comparan como en la carga masiva (sin tildes ni mayúsculas):
// "Baño" y "bano" son el mismo lugar.
import type { Prisma, PrismaClient } from "@prisma/client";

import { normalizedLocationKey } from "../utils/excelParsing";

type Cliente = PrismaClient | Prisma.TransactionClient;

export type ArbolLugares = Array<{ nombre: string; zonas: Array<{ nombre: string; areas: string[] }> }>;
export type LugarPorNombre = { ubicacion: string; zona?: string; area?: string };

type HttpError = Error & { status: number; code?: string };

function error(status: number, mensaje: string, code?: string): HttpError {
  return Object.assign(new Error(mensaje), { status, ...(code ? { code } : {}) });
}

const clave = (nombre: string) => normalizedLocationKey(nombre);

function nombreValido(nombre: string): string {
  const limpio = String(nombre ?? "").replace(/\s+/g, " ").trim();
  if (limpio.length < 1 || limpio.length > 80) throw error(400, "Cada nombre de lugar debe tener entre 1 y 80 caracteres.", "VALIDACION");
  return limpio;
}

export class EstructuraConjuntoService {
  constructor(
    private readonly prisma: Cliente,
    private readonly conjuntoId: string,
  ) {}

  private async arbolActual() {
    return this.prisma.ubicacion.findMany({
      where: { conjuntoId: this.conjuntoId },
      select: {
        id: true,
        nombre: true,
        elementos: { select: { id: true, nombre: true, padreId: true }, orderBy: { id: "asc" } },
      },
      orderBy: { id: "asc" },
    });
  }

  /**
   * Agrega las ubicaciones, zonas y áreas que no existan (por nombre). Lo que
   * ya existe se reutiliza. Devuelve solo lo que se creó, como rutas legibles.
   */
  async completar(arbol: ArbolLugares) {
    const creados = { ubicaciones: [] as string[], zonas: [] as string[], areas: [] as string[] };
    const actuales = await this.arbolActual();
    const ubicaciones = new Map(actuales.map((u) => [clave(u.nombre), u]));

    for (const u of arbol) {
      const nombreU = nombreValido(u.nombre);
      let ubicacion = ubicaciones.get(clave(nombreU));
      if (!ubicacion) {
        const nueva = await this.prisma.ubicacion.create({
          data: { nombre: nombreU, conjuntoId: this.conjuntoId },
          select: { id: true, nombre: true },
        });
        ubicacion = { ...nueva, elementos: [] };
        ubicaciones.set(clave(nombreU), ubicacion);
        creados.ubicaciones.push(nombreU);
      }
      const zonas = new Map(
        ubicacion.elementos.filter((e) => e.padreId == null).map((e) => [clave(e.nombre), e]),
      );
      for (const z of u.zonas) {
        const nombreZ = nombreValido(z.nombre);
        let zona = zonas.get(clave(nombreZ));
        if (!zona) {
          zona = await this.prisma.elemento.create({
            data: { nombre: nombreZ, ubicacionId: ubicacion.id, padreId: null },
            select: { id: true, nombre: true, padreId: true },
          });
          zonas.set(clave(nombreZ), zona);
          ubicacion.elementos.push(zona);
          creados.zonas.push(`${ubicacion.nombre} / ${nombreZ}`);
        }
        const areas = new Set(
          ubicacion.elementos.filter((e) => e.padreId === zona!.id).map((e) => clave(e.nombre)),
        );
        for (const a of z.areas) {
          const nombreA = nombreValido(a);
          if (areas.has(clave(nombreA))) continue;
          const area = await this.prisma.elemento.create({
            data: { nombre: nombreA, ubicacionId: ubicacion.id, padreId: zona.id },
            select: { id: true, nombre: true, padreId: true },
          });
          areas.add(clave(nombreA));
          ubicacion.elementos.push(area);
          creados.areas.push(`${ubicacion.nombre} / ${zona.nombre} / ${nombreA}`);
        }
      }
    }
    return creados;
  }

  /**
   * Cambia el nombre de una ubicación, zona o área (la más específica que se
   * indique). El nombre nuevo no puede repetir el de un lugar hermano.
   */
  async renombrar(lugar: LugarPorNombre, nuevoNombre: string) {
    const nombre = nombreValido(nuevoNombre);
    const actuales = await this.arbolActual();
    const ubicacion = actuales.find((u) => clave(u.nombre) === clave(lugar.ubicacion));
    if (!ubicacion) throw error(404, `El conjunto no tiene la ubicación "${lugar.ubicacion}".`, "LUGAR_NO_ENCONTRADO");

    if (!lugar.zona) {
      if (lugar.area) throw error(400, "Para renombrar un área indica también su zona.", "VALIDACION");
      const choca = actuales.some((u) => u.id !== ubicacion.id && clave(u.nombre) === clave(nombre));
      if (choca) throw error(409, `Ya existe la ubicación "${nombre}".`, "LUGAR_REPETIDO");
      const antes = ubicacion.nombre;
      await this.prisma.ubicacion.update({ where: { id: ubicacion.id }, data: { nombre } });
      return { antes, despues: nombre };
    }

    const zonas = ubicacion.elementos.filter((e) => e.padreId == null);
    const zona = zonas.find((z) => clave(z.nombre) === clave(lugar.zona!));
    if (!zona) throw error(404, `La ubicación "${ubicacion.nombre}" no tiene la zona "${lugar.zona}".`, "LUGAR_NO_ENCONTRADO");

    if (!lugar.area) {
      const choca = zonas.some((z) => z.id !== zona.id && clave(z.nombre) === clave(nombre));
      if (choca) throw error(409, `La ubicación "${ubicacion.nombre}" ya tiene la zona "${nombre}".`, "LUGAR_REPETIDO");
      const antes = `${ubicacion.nombre} / ${zona.nombre}`;
      await this.prisma.elemento.update({ where: { id: zona.id }, data: { nombre } });
      return { antes, despues: `${ubicacion.nombre} / ${nombre}` };
    }

    const areas = ubicacion.elementos.filter((e) => e.padreId === zona.id);
    const area = areas.find((a) => clave(a.nombre) === clave(lugar.area!));
    if (!area) throw error(404, `La zona "${zona.nombre}" no tiene el área "${lugar.area}".`, "LUGAR_NO_ENCONTRADO");
    const choca = areas.some((a) => a.id !== area.id && clave(a.nombre) === clave(nombre));
    if (choca) throw error(409, `La zona "${zona.nombre}" ya tiene el área "${nombre}".`, "LUGAR_REPETIDO");
    const antes = `${ubicacion.nombre} / ${zona.nombre} / ${area.nombre}`;
    await this.prisma.elemento.update({ where: { id: area.id }, data: { nombre } });
    return { antes, despues: `${ubicacion.nombre} / ${zona.nombre} / ${nombre}` };
  }
}
