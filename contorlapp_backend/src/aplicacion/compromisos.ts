// src/aplicacion/compromisos.ts
//
// Compromisos (PQRS) en lote para el MCP, sobre CompromisoConjuntoService:
// - crear: muchos compromisos en varios conjuntos, todo o nada;
// - seguimiento: registrar un avance o cerrar muchos compromisos. Cada avance
//   queda en el historial inmutable del compromiso y avisa al administrador,
//   igual que desde la app (sin evidencias: las fotos se suben en la app).
//   Se valida todo antes; al ejecutar cada compromiso es su propio registro:
//   si otra persona cierra uno entretanto, ese se informa y los demas siguen.
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

import { CompromisoConjuntoService, ESTADOS_PQRS, type EstadoPqrs } from "../services/CompromisoConjuntoService";
import { conjuntoEnAlcance } from "./alcanceConjuntos";
import type { ContextoAccion } from "./contexto";
import {
  clienteDeLote,
  ejecutarEnTransaccion,
  errorDeLote,
  listaCorta,
  motivoDeError,
  normalizarTexto,
  repetidosEnLote,
  type ErrorFila,
} from "./lotes";
import { alcanceDe, asegurarPermiso } from "./politicas";

const ETIQUETA_ESTADO: Record<EstadoPqrs, string> = {
  RECIBIDO: "Recibido",
  EN_REVISION: "En revisión",
  EN_PROCESO: "En proceso",
  EN_ESPERA: "En espera",
  CERRADO: "Cerrado",
};

/* ---------------------------------- crear ---------------------------------- */

export const NuevoCompromisoMcpDTO = z
  .object({
    conjuntoId: z.string().trim().min(1).max(40).describe("NIT del conjunto."),
    titulo: z.string().trim().min(3).max(300),
  })
  .strict();
export type NuevoCompromisoMcp = z.infer<typeof NuevoCompromisoMcpDTO>;

async function validarNuevos(prisma: PrismaClient, ctx: ContextoAccion, filas: NuevoCompromisoMcp[]) {
  await asegurarPermiso(prisma, ctx, "compromisos.gestionar");
  const alcance = await alcanceDe(prisma, ctx);
  const nits = [...new Set(filas.map((f) => f.conjuntoId))];
  const conjuntos = new Map(
    (
      await prisma.conjunto.findMany({
        where: { empresaId: ctx.empresaId, nit: { in: nits } },
        select: { nit: true, nombre: true },
      })
    )
      .filter((c) => conjuntoEnAlcance(alcance, c.nit))
      .map((c) => [c.nit, c.nombre]),
  );
  const abiertos = new Set(
    (
      await prisma.compromisoConjunto.findMany({
        where: { conjuntoId: { in: [...conjuntos.keys()] }, completado: false },
        select: { conjuntoId: true, titulo: true },
      })
    ).map((c) => `${c.conjuntoId}|${normalizarTexto(c.titulo)}`),
  );
  const repetidos = repetidosEnLote(filas, (f) => `${f.conjuntoId}|${normalizarTexto(f.titulo)}`);
  const errores: ErrorFila[] = [];
  filas.forEach((fila, indice) => {
    const etiqueta = fila.titulo.slice(0, 60);
    const falla = (motivo: string) => errores.push({ fila: indice + 1, etiqueta, motivo });
    if (!conjuntos.has(fila.conjuntoId)) return falla(`El conjunto ${fila.conjuntoId} no existe o no está a tu cargo.`);
    const primera = repetidos.get(indice);
    if (primera != null) return falla(`Repite la fila ${primera + 1}.`);
    if (abiertos.has(`${fila.conjuntoId}|${normalizarTexto(fila.titulo)}`)) {
      return falla("Ese conjunto ya tiene un compromiso abierto con el mismo título.");
    }
  });
  if (errores.length) throw errorDeLote(errores, "los compromisos");
  return conjuntos;
}

export async function previsualizarCrearCompromisos(
  prisma: PrismaClient,
  ctx: ContextoAccion,
  filas: NuevoCompromisoMcp[],
) {
  const conjuntos = await validarNuevos(prisma, ctx, filas);
  const porConjunto = new Map<string, number>();
  for (const f of filas) {
    const nombre = conjuntos.get(f.conjuntoId)!;
    porConjunto.set(nombre, (porConjunto.get(nombre) ?? 0) + 1);
  }
  return {
    resumen: `Se crearán ${filas.length} compromiso(s) en ${porConjunto.size} conjunto(s) (${listaCorta([
      ...porConjunto.keys(),
    ])}), en estado Recibido.`,
    impacto: {
      compromisos: filas.length,
      porConjunto: Object.fromEntries(porConjunto),
      titulos: filas.slice(0, 200).map((f) => ({ conjunto: conjuntos.get(f.conjuntoId), titulo: f.titulo })),
    },
  };
}

export async function crearCompromisos(prisma: PrismaClient, ctx: ContextoAccion, filas: NuevoCompromisoMcp[]) {
  await validarNuevos(prisma, ctx, filas);
  const ids = await ejecutarEnTransaccion(prisma, async (tx) => {
    const servicio = new CompromisoConjuntoService(clienteDeLote(tx));
    const creados: number[] = [];
    for (const fila of filas) {
      const out: any = await servicio.crear({ conjuntoId: fila.conjuntoId, titulo: fila.titulo, creadoPorId: ctx.actor.id });
      creados.push(out.id);
    }
    return creados;
  });
  return { compromisos: ids.length, compromisoIds: ids };
}

/* ------------------------------- seguimiento ------------------------------- */

export const SeguimientoCompromisoMcpDTO = z
  .object({
    compromisoId: z.number().int().positive().describe("De listar_compromisos."),
    estado: z
      .enum(ESTADOS_PQRS)
      .default("CERRADO")
      .describe("Nuevo estado. CERRADO lo cierra y ya no admite más avances."),
    observacion: z
      .string()
      .trim()
      .max(2000)
      .optional()
      .describe("Qué se hizo o por qué cambia de estado. La ve el administrador del conjunto."),
  })
  .strict();
export type SeguimientoCompromisoMcp = z.infer<typeof SeguimientoCompromisoMcpDTO>;

type CompromisoValidado = { id: number; conjunto: string; titulo: string; estadoActual: string };

async function validarSeguimientos(prisma: PrismaClient, ctx: ContextoAccion, filas: SeguimientoCompromisoMcp[]) {
  await asegurarPermiso(prisma, ctx, "compromisos.seguimiento.gestionar");
  const alcance = await alcanceDe(prisma, ctx);
  const encontrados = new Map(
    (
      await prisma.compromisoConjunto.findMany({
        where: { id: { in: [...new Set(filas.map((f) => f.compromisoId))] }, conjunto: { empresaId: ctx.empresaId } },
        select: {
          id: true,
          titulo: true,
          estado: true,
          completado: true,
          conjuntoId: true,
          conjunto: { select: { nombre: true } },
        },
      })
    )
      .filter((c) => conjuntoEnAlcance(alcance, c.conjuntoId))
      .map((c) => [c.id, c]),
  );
  const repetidos = repetidosEnLote(filas, (f) => String(f.compromisoId));
  const errores: ErrorFila[] = [];
  const validos: CompromisoValidado[] = [];
  filas.forEach((fila, indice) => {
    const falla = (motivo: string, etiqueta?: string) => errores.push({ fila: indice + 1, etiqueta, motivo });
    const c = encontrados.get(fila.compromisoId);
    if (!c) return falla(`El compromiso ${fila.compromisoId} no existe o no está a tu cargo.`);
    const etiqueta = `${c.conjunto.nombre}: ${c.titulo.slice(0, 50)}`;
    const primera = repetidos.get(indice);
    if (primera != null) return falla(`Repite la fila ${primera + 1}: un avance por compromiso en cada lote.`, etiqueta);
    if (c.completado || c.estado === "CERRADO") return falla("Ya está cerrado y no admite más avances.", etiqueta);
    if (fila.estado === "CERRADO" && !fila.observacion) {
      return falla("Para cerrarlo escribe en la observación qué se hizo.", etiqueta);
    }
    validos.push({ id: c.id, conjunto: c.conjunto.nombre, titulo: c.titulo, estadoActual: c.estado });
  });
  if (errores.length) throw errorDeLote(errores, "los avances de compromisos");
  return validos;
}

export async function previsualizarSeguimientoCompromisos(
  prisma: PrismaClient,
  ctx: ContextoAccion,
  filas: SeguimientoCompromisoMcp[],
) {
  const validos = await validarSeguimientos(prisma, ctx, filas);
  const cierres = filas.filter((f) => f.estado === "CERRADO").length;
  const conjuntos = [...new Set(validos.map((v) => v.conjunto))];
  return {
    resumen: `Se registrará el avance de ${filas.length} compromiso(s) en ${conjuntos.length} conjunto(s) (${listaCorta(
      conjuntos,
    )})${cierres ? `; ${cierres} quedarán cerrados (un compromiso cerrado no se reabre)` : ""}. Cada administrador recibe el aviso.`,
    impacto: {
      avances: filas.length,
      cierres,
      detalle: validos.slice(0, 200).map((v, i) => ({
        compromisoId: v.id,
        conjunto: v.conjunto,
        titulo: v.titulo,
        de: ETIQUETA_ESTADO[v.estadoActual as EstadoPqrs] ?? v.estadoActual,
        a: ETIQUETA_ESTADO[filas[i].estado],
      })),
    },
  };
}

export async function registrarSeguimientoCompromisos(
  prisma: PrismaClient,
  ctx: ContextoAccion,
  filas: SeguimientoCompromisoMcp[],
) {
  await validarSeguimientos(prisma, ctx, filas);
  const servicio = new CompromisoConjuntoService(prisma);
  const hechos: number[] = [];
  const fallidos: Array<{ compromisoId: number; motivo: string }> = [];
  for (const fila of filas) {
    try {
      await servicio.agregarSeguimiento({
        id: fila.compromisoId,
        estado: fila.estado,
        observacion: fila.observacion,
        actorId: ctx.actor.id,
        files: [],
      });
      hechos.push(fila.compromisoId);
    } catch (error) {
      fallidos.push({ compromisoId: fila.compromisoId, motivo: motivoDeError(error) });
    }
  }
  return { actualizados: hechos.length, fallidos };
}
