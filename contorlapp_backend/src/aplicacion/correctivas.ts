// src/aplicacion/correctivas.ts
//
// Correctivas (actividades puntuales) en lote. Cada fila pasa por
// GerenteService.asignarTarea, el mismo camino de POST /tarea-correctiva:
// alcance, lugar del conjunto, festivos, disponibilidad, limite semanal y
// solape con otras tareas. Todo el lote corre en una transaccion, asi las
// filas anteriores del lote cuentan para el solape y el limite de las
// siguientes. No reemplaza tareas existentes: si choca, la fila falla (los
// reemplazos se deciden en la app).
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

import { GerenteService } from "../services/GerenteServices";
import { actorAuditoria, type ContextoAccion } from "./contexto";
import {
  clienteDeLote,
  ejecutarEnTransaccion,
  errorDeLote,
  esErrorDeBase,
  listaCorta,
  motivoDeError,
  simularEnTransaccion,
  sinCedulas,
  type ErrorFila,
} from "./lotes";
import { LugarMcpDTO, MapaLugares } from "./lugares";
import { asegurarPermiso, conjuntoAccesible } from "./politicas";

const PERMISOS_CORRECTIVAS = ["tareas.crear", "cronograma.correctivas_programar"];
const fechaYmd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato AAAA-MM-DD");
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Formato HH:mm (24 horas)");

const camposCorrectiva = {
  conjuntoId: z.string().trim().min(1).max(40).describe("NIT del conjunto."),
  ...LugarMcpDTO,
  descripcion: z.string().trim().min(3).max(300),
  fecha: fechaYmd.describe("Día de la actividad (hora de Colombia)."),
  horaInicio: hora,
  duracionMinutos: z.number().int().min(5).max(16 * 60),
  prioridad: z.number().int().min(1).max(3).default(2).describe("1 alta, 2 media, 3 baja."),
  observaciones: z.string().trim().max(500).optional(),
};

/** Entrada de la herramienta (las referencias se resuelven en src/mcp). */
export const NuevaCorrectivaMcpDTO = z
  .object({
    ...camposCorrectiva,
    operarioRefs: z
      .array(z.string().max(200))
      .max(10)
      .default([])
      .describe("Operarios (op_...) asignados al conjunto. Sin operarios la actividad queda sin asignar."),
    supervisorRef: z.string().max(200).optional().describe("Supervisor (sup_...)."),
  })
  .strict();

const correctivaInterna = z.object(camposCorrectiva).strict();
export type CorrectivaLote = z.infer<typeof correctivaInterna> & {
  operariosIds: string[];
  supervisorId?: string | null;
};

/** Hora de Colombia (sin horario de verano) sin depender de la zona del servidor. */
export function inicioEnColombia(fecha: string, horaInicio: string): Date {
  return new Date(`${fecha}T${horaInicio}:00-05:00`);
}

function horaColombia(fecha: Date): string {
  return new Intl.DateTimeFormat("es-CO", {
    timeZone: "America/Bogota",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(fecha);
}

/** Rechazos de asignarTarea en palabras del gerente (sin cédulas). */
export function motivoRechazo(out: {
  reason?: string;
  message?: string;
  suggestedInicio?: Date | string;
  suggestedFin?: Date | string;
}): string {
  switch (out.reason) {
    case "FECHA_NO_LABORABLE":
      return "Es festivo y los operarios indicados no trabajan festivos.";
    case "FALTA_DURACION":
      return "Falta la duración.";
    case "OPERARIO_NO_DISPONIBLE":
      return "Algún operario no tiene disponibilidad ese día (vacaciones, retiro o fuera de su periodo de trabajo).";
    case "HAY_SOLAPE_CON_TAREAS_EXISTENTES": {
      const sugerido =
        out.suggestedInicio && out.suggestedFin
          ? ` Hueco libre ese día: ${horaColombia(new Date(out.suggestedInicio))}–${horaColombia(new Date(out.suggestedFin))}.`
          : " No hay otro hueco libre ese día.";
      return `Choca con otra tarea de los mismos operarios.${sugerido}`;
    }
    default:
      return sinCedulas(motivoDeError(new Error(out.message ?? "La tarea no se pudo programar.")));
  }
}

type FilaHecha = { conjunto: string; lugar: string; descripcion: string; inicio: string; operarios: string[] };

async function procesarCorrectivas(
  prisma: PrismaClient,
  tx: Prisma.TransactionClient,
  ctx: ContextoAccion,
  filas: CorrectivaLote[],
) {
  const errores: ErrorFila[] = [];
  const hechas: FilaHecha[] = [];
  const conjuntos = new Map<
    string,
    { nombre: string; lugares: MapaLugares; operarios: Map<string, string> } | null
  >();
  for (const nit of new Set(filas.map((f) => f.conjuntoId))) {
    try {
      const c = await conjuntoAccesible(prisma, ctx, nit);
      const [lugares, operarios] = await Promise.all([
        MapaLugares.cargar(tx, c.nit),
        tx.operario.findMany({
          where: { empresaId: ctx.empresaId, conjuntos: { some: { nit: c.nit } } },
          select: { id: true, usuario: { select: { nombre: true } } },
        }),
      ]);
      conjuntos.set(nit, {
        nombre: c.nombre,
        lugares,
        operarios: new Map(operarios.map((o) => [o.id, o.usuario.nombre])),
      });
    } catch {
      conjuntos.set(nit, null);
    }
  }
  const supervisores = new Set(
    (await tx.supervisor.findMany({ where: { empresaId: ctx.empresaId }, select: { id: true } })).map((s) => s.id),
  );
  const servicio = new GerenteService(clienteDeLote(tx), ctx.empresaId, actorAuditoria(ctx));
  const ahora = Date.now();

  for (const [indice, fila] of filas.entries()) {
    const numero = indice + 1;
    const etiqueta = `${fila.descripcion.slice(0, 50)} ${fila.fecha} ${fila.horaInicio}`;
    const falla = (motivo: string) => errores.push({ fila: numero, etiqueta, motivo });
    const conjunto = conjuntos.get(fila.conjuntoId);
    if (!conjunto) {
      falla(`El conjunto ${fila.conjuntoId} no existe o no está a tu cargo.`);
      continue;
    }
    const lugar = conjunto.lugares.resolver(fila);
    if ("motivo" in lugar) {
      falla(lugar.motivo);
      continue;
    }
    const inicio = inicioEnColombia(fila.fecha, fila.horaInicio);
    if (Number.isNaN(inicio.getTime())) {
      falla("La fecha no es válida.");
      continue;
    }
    if (inicio.getTime() < ahora) {
      falla("La fecha y hora ya pasaron.");
      continue;
    }
    const ajenos = fila.operariosIds.filter((id) => !conjunto.operarios.has(id));
    if (ajenos.length) {
      falla(`${ajenos.length} operario(s) no están asignados a "${conjunto.nombre}".`);
      continue;
    }
    if (fila.supervisorId && !supervisores.has(fila.supervisorId)) {
      falla("El supervisor indicado no es de la empresa.");
      continue;
    }
    try {
      const out: any = await servicio.asignarTarea({
        descripcion: fila.descripcion,
        fechaInicio: inicio,
        duracionMinutos: fila.duracionMinutos,
        prioridad: fila.prioridad,
        tipo: "CORRECTIVA",
        ubicacionId: lugar.ubicacionId,
        elementoId: lugar.elementoId,
        conjuntoId: fila.conjuntoId,
        supervisorId: fila.supervisorId ?? null,
        operariosIds: fila.operariosIds,
        observaciones: fila.observaciones,
        asignadorId: ctx.actor.id,
      });
      if (!out?.ok) {
        falla(motivoRechazo(out ?? {}));
        continue;
      }
    } catch (error) {
      falla(sinCedulas(motivoDeError(error)));
      if (esErrorDeBase(error)) break;
      continue;
    }
    hechas.push({
      conjunto: conjunto.nombre,
      lugar: lugar.etiqueta,
      descripcion: fila.descripcion,
      inicio: `${fila.fecha} ${fila.horaInicio} (${fila.duracionMinutos} min)`,
      operarios: fila.operariosIds.map((id) => conjunto.operarios.get(id) ?? ""),
    });
  }
  return { errores, hechas };
}

function resumenCorrectivas(hechas: FilaHecha[]) {
  const operarios = new Set(hechas.flatMap((h) => h.operarios));
  const conjuntos = [...new Set(hechas.map((h) => h.conjunto))];
  return {
    resumen: `Se programarán ${hechas.length} actividad(es) correctiva(s) en ${conjuntos.length} conjunto(s) (${listaCorta(
      conjuntos,
    )}), asignadas a ${operarios.size} operario(s). Quedan en el cronograma publicado y cada operario recibe el aviso.`,
    impacto: {
      correctivas: hechas.length,
      conjuntos,
      operarios: operarios.size,
      detalle: hechas.slice(0, 200),
    },
  };
}

export async function previsualizarCrearCorrectivas(prisma: PrismaClient, ctx: ContextoAccion, filas: CorrectivaLote[]) {
  await asegurarPermiso(prisma, ctx, ...PERMISOS_CORRECTIVAS);
  const { errores, hechas } = await simularEnTransaccion(prisma, (tx) => procesarCorrectivas(prisma, tx, ctx, filas));
  if (errores.length) throw errorDeLote(errores, "las correctivas");
  return resumenCorrectivas(hechas);
}

export async function crearCorrectivas(prisma: PrismaClient, ctx: ContextoAccion, filas: CorrectivaLote[]) {
  await asegurarPermiso(prisma, ctx, ...PERMISOS_CORRECTIVAS);
  const hechas = await ejecutarEnTransaccion(prisma, async (tx) => {
    const out = await procesarCorrectivas(prisma, tx, ctx, filas);
    if (out.errores.length) throw errorDeLote(out.errores, "las correctivas");
    return out.hechas;
  });
  return { correctivas: hechas.length };
}
