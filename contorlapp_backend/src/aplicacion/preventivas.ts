// src/aplicacion/preventivas.ts
//
// Preventivas (moldes del cronograma) en lote para conjuntos existentes. Cada
// fila se crea con DefinicionTareaPreventivaService, igual que el formulario
// de la app; la previsualizacion corre el lote y lo deshace (src/aplicacion/
// lotes.ts). Una semanal con varios dias crea una definicion por dia, como la
// carga masiva por Excel.
import {
  DiaProgramado,
  DiaSemana,
  Frecuencia,
  UnidadCalculo,
  type Prisma,
  type PrismaClient,
} from "@prisma/client";
import { z } from "zod";

import { AccionAuditoria, EntidadAuditoria, ModuloAuditoria } from "../model/Auditoria";
import { AuditoriaService } from "../services/AuditoriaService";
import { DefinicionTareaPreventivaService } from "../services/DefinicionTareaPreventivaService";
import { elementoParentChainInclude } from "../utils/elementoHierarchy";
import { actorAuditoria, errorAplicacion, type ContextoAccion } from "./contexto";
import {
  clienteDeLote,
  ejecutarEnTransaccion,
  errorDeLote,
  esErrorDeBase,
  listaCorta,
  motivoDeError,
  normalizarTexto,
  simularEnTransaccion,
  type ErrorFila,
} from "./lotes";
import { LugarMcpDTO, MapaLugares } from "./lugares";
import { asegurarPermiso, conjuntoAccesible } from "./politicas";

/** Mismo permiso que las rutas de preventivas de la app (src/routes/DefinicionPreventiva.ts). */
export const PERMISO_PREVENTIVAS = "cronograma.publicar";

/**
 * Preventivas de UN conjunto en un lote por encima de las cuales se pide la
 * aprobación del gerente en ControlApp. Un conjunto grande se monta con más
 * de cien rutinas: el umbral es por conjunto, no por lote.
 */
export const PREVENTIVAS_POR_CONJUNTO_SIN_APROBACION = 150;

export function preventivasRequierenAprobacion(filas: ReadonlyArray<{ conjuntoId: string }>): boolean {
  const porConjunto = new Map<string, number>();
  for (const f of filas) porConjunto.set(f.conjuntoId, (porConjunto.get(f.conjuntoId) ?? 0) + 1);
  return [...porConjunto.values()].some((n) => n > PREVENTIVAS_POR_CONJUNTO_SIN_APROBACION);
}
const FECHAS_EXPLICITAS = new Set<Frecuencia>([
  Frecuencia.BIMESTRAL,
  Frecuencia.TRIMESTRAL,
  Frecuencia.SEMESTRAL,
  Frecuencia.ANUAL,
]);

const fechaYmd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato AAAA-MM-DD");

/** Programacion y duracion de una preventiva: comun a esta herramienta y a la carga de conjuntos. */
export const CamposProgramacionMcp = {
  descripcion: z.string().trim().min(3).max(300),
  frecuencia: z.nativeEnum(Frecuencia),
  diasSemana: z
    .array(z.nativeEnum(DiaProgramado))
    .max(8)
    .optional()
    .describe(
      "SEMANAL: uno o más días (FESTIVO también); se crea una preventiva por día. QUINCENAL: exactamente uno. DIARIA: opcional, para limitarla a esos días.",
    ),
  diaMes: z.number().int().min(1).max(31).optional().describe("Solo MENSUAL: día del mes."),
  fechasProgramadas: z
    .array(fechaYmd)
    .max(3)
    .optional()
    .describe("BIMESTRAL 2, TRIMESTRAL 3, SEMESTRAL 2 y ANUAL 1 fecha(s) AAAA-MM-DD."),
  prioridad: z.number().int().min(1).max(3).default(2).describe("1 alta, 2 media, 3 baja."),
  duracionMinutos: z.number().int().min(1).max(10_000).optional().describe("Duración fija. Usa esto o rendimiento."),
  rendimiento: z
    .object({
      unidad: z.nativeEnum(UnidadCalculo),
      cantidad: z.number().positive().max(10_000_000).describe("Cantidad a trabajar (p. ej. 500 m2)."),
      porTiempo: z.number().positive().max(1_000_000).describe("Unidades que se hacen por minuto u hora."),
      base: z.enum(["POR_MINUTO", "POR_HORA"]).default("POR_MINUTO"),
    })
    .strict()
    .optional()
    .describe("Duración calculada por rendimiento. Usa esto o duracionMinutos."),
  diasParaCompletar: z.number().int().min(1).max(31).optional(),
  activa: z.boolean().default(true),
};

const programacionSchema = z.object(CamposProgramacionMcp).strict();
export type ProgramacionMcp = z.infer<typeof programacionSchema>;

/** Lo que llega de la herramienta, ya con referencias resueltas a ids internos. */
export type PreventivaLote = ProgramacionMcp & {
  /** Al cerrar sus tareas se pide la toma de parámetros (solo en un lugar con piscina). */
  requiereTomaParametros?: boolean;
  conjuntoId: string;
  ubicacion: string;
  zona: string;
  area?: string;
  operariosIds: string[];
  plazaIds: number[];
  supervisorId?: string | null;
};

/** Entrada de la herramienta (las referencias se resuelven en src/mcp). */
export const NuevaPreventivaMcpDTO = z
  .object({
    conjuntoId: z.string().trim().min(1).max(40).describe("NIT del conjunto."),
    ...LugarMcpDTO,
    ...CamposProgramacionMcp,
    // No va en CamposProgramacionMcp: en la carga de un conjunto nuevo aún no hay piscinas.
    requiereTomaParametros: z
      .boolean()
      .optional()
      .describe("Pide la toma de parámetros de la piscina al cerrar sus tareas (\"Toma de parámetros\"). Solo en un lugar que ya es piscina."),
    operarioRefs: z.array(z.string().max(200)).max(10).optional().describe("Operarios (op_...) del conjunto."),
    plazaIds: z
      .array(z.number().int().positive())
      .max(10)
      .optional()
      .describe("Plazas del conjunto (consultar_plazas). Si se indican, el cronograma asigna a quien ocupe la plaza."),
    supervisorRef: z.string().max(200).optional().describe("Supervisor (sup_...)."),
  })
  .strict();

/** Las mismas reglas de programacion que la carga masiva por Excel. */
export function motivoProgramacion(p: ProgramacionMcp): string | null {
  const dias = p.diasSemana ?? [];
  const fechas = p.fechasProgramadas ?? [];
  if (p.duracionMinutos == null && !p.rendimiento) return "Indica duracionMinutos o rendimiento.";
  if (p.duracionMinutos != null && p.rendimiento) return "Usa duracionMinutos o rendimiento, no ambos.";
  if (p.frecuencia === Frecuencia.SEMANAL && dias.length < 1) return "La frecuencia semanal requiere al menos un día.";
  if (p.frecuencia === Frecuencia.QUINCENAL && dias.length !== 1) return "La frecuencia quincenal requiere exactamente un día.";
  if (dias.includes(DiaProgramado.FESTIVO) && p.frecuencia !== Frecuencia.SEMANAL) {
    return "FESTIVO solo se puede usar en preventivas semanales.";
  }
  if (
    dias.length &&
    p.frecuencia !== Frecuencia.SEMANAL &&
    p.frecuencia !== Frecuencia.QUINCENAL &&
    p.frecuencia !== Frecuencia.DIARIA
  ) {
    return "Los días de la semana no aplican para esta frecuencia.";
  }
  if (p.frecuencia !== Frecuencia.MENSUAL && p.diaMes != null) return "El día del mes solo aplica para la frecuencia mensual.";
  if (p.frecuencia === Frecuencia.MENSUAL && p.diaMes == null) return "La frecuencia mensual requiere el día del mes.";
  if (!FECHAS_EXPLICITAS.has(p.frecuencia) && fechas.length) return "Las fechas programadas no aplican para esta frecuencia.";
  if (new Set(dias).size !== dias.length) return "Hay días repetidos.";
  return null;
}

/** Una definicion por dia en las semanales; las demas, una sola. */
function payloadsDefinicion(
  fila: PreventivaLote,
  lugar: { ubicacionId: number; elementoId: number },
): Array<Record<string, unknown>> {
  const dias = fila.diasSemana ?? [];
  const base = {
    conjuntoId: fila.conjuntoId,
    ubicacionId: lugar.ubicacionId,
    elementoId: lugar.elementoId,
    descripcion: fila.descripcion,
    frecuencia: fila.frecuencia,
    prioridad: fila.prioridad,
    diaMesProgramado: fila.diaMes ?? null,
    fechasProgramadasJson: fila.fechasProgramadas?.length ? fila.fechasProgramadas : undefined,
    ...(fila.rendimiento
      ? {
          unidadCalculo: fila.rendimiento.unidad,
          areaNumerica: fila.rendimiento.cantidad,
          rendimientoBase: fila.rendimiento.porTiempo,
          rendimientoTiempoBase: fila.rendimiento.base,
        }
      : { duracionMinutosFija: fila.duracionMinutos }),
    diasParaCompletar: fila.diasParaCompletar ?? null,
    ...(fila.requiereTomaParametros ? { requiereTomaParametros: true } : {}),
    operariosIds: fila.operariosIds.length ? fila.operariosIds : undefined,
    necesidadesIds: fila.plazaIds.length ? fila.plazaIds : undefined,
    supervisorId: fila.supervisorId ?? undefined,
    activo: fila.activa,
  };
  if (fila.frecuencia === Frecuencia.SEMANAL) {
    return dias.map((dia) => ({ ...base, diaSemanaProgramado: dia }));
  }
  if (fila.frecuencia === Frecuencia.QUINCENAL) return [{ ...base, diaSemanaProgramado: dias[0] }];
  if (fila.frecuencia === Frecuencia.DIARIA && dias.length) {
    return [{ ...base, diasSemanaProgramados: dias.filter((d) => d !== DiaProgramado.FESTIVO) as DiaSemana[] }];
  }
  return [base];
}

type ContextoConjunto = {
  nombre: string;
  lugares: MapaLugares;
  operarios: Map<string, string>;
  plazas: Map<number, string>;
  existentes: Set<string>;
};

function clavePreventiva(elementoId: number, descripcion: string, frecuencia: string, dia: string | null) {
  return `${elementoId}|${normalizarTexto(descripcion)}|${frecuencia}|${dia ?? ""}`;
}

async function cargarConjunto(tx: Prisma.TransactionClient, empresaId: string, nit: string, nombre: string) {
  const [lugares, operarios, plazas, definiciones] = await Promise.all([
    MapaLugares.cargar(tx, nit),
    tx.operario.findMany({
      where: { empresaId, conjuntos: { some: { nit } } },
      select: { id: true, usuario: { select: { nombre: true } } },
    }),
    tx.conjuntoNecesidadOperario.findMany({
      where: { conjuntoId: nit, activo: true },
      select: { id: true, etiqueta: true },
    }),
    tx.definicionTareaPreventiva.findMany({
      where: { conjuntoId: nit },
      select: { elementoId: true, descripcion: true, frecuencia: true, diaSemanaProgramado: true },
    }),
  ]);
  return {
    nombre,
    lugares,
    operarios: new Map(operarios.map((o) => [o.id, o.usuario.nombre])),
    plazas: new Map(plazas.map((p) => [p.id, p.etiqueta])),
    existentes: new Set(
      definiciones.map((d) => clavePreventiva(d.elementoId, d.descripcion, d.frecuencia, d.diaSemanaProgramado)),
    ),
  } satisfies ContextoConjunto;
}

type FilaHecha = {
  conjunto: string;
  lugar: string;
  descripcion: string;
  frecuencia: string;
  definiciones: number;
  responsables: string[];
};

/** Valida y crea cada fila en `tx`. No lanza por filas: devuelve sus errores. */
export async function procesarPreventivas(
  prisma: PrismaClient,
  tx: Prisma.TransactionClient,
  ctx: ContextoAccion,
  filas: PreventivaLote[],
) {
  const errores: ErrorFila[] = [];
  const hechas: FilaHecha[] = [];
  const conjuntos = new Map<string, ContextoConjunto | null>();
  for (const nit of new Set(filas.map((f) => f.conjuntoId))) {
    try {
      const c = await conjuntoAccesible(prisma, ctx, nit);
      conjuntos.set(nit, await cargarConjunto(tx, ctx.empresaId, c.nit, c.nombre));
    } catch {
      conjuntos.set(nit, null);
    }
  }
  const supervisores = new Set(
    (await tx.supervisor.findMany({ where: { empresaId: ctx.empresaId }, select: { id: true } })).map((s) => s.id),
  );
  const servicio = new DefinicionTareaPreventivaService(clienteDeLote(tx), actorAuditoria(ctx));
  const enLote = new Set<string>();
  const eventos: Parameters<AuditoriaService["registrarLote"]>[0] = [];

  for (const [indice, fila] of filas.entries()) {
    const numero = indice + 1;
    const etiqueta = fila.descripcion.slice(0, 60);
    const falla = (motivo: string) => errores.push({ fila: numero, etiqueta, motivo });
    const conjunto = conjuntos.get(fila.conjuntoId);
    if (!conjunto) {
      falla(`El conjunto ${fila.conjuntoId} no existe o no está a tu cargo.`);
      continue;
    }
    const motivo = motivoProgramacion(fila);
    if (motivo) {
      falla(motivo);
      continue;
    }
    const lugar = conjunto.lugares.resolver(fila);
    if ("motivo" in lugar) {
      falla(lugar.motivo);
      continue;
    }
    if (!fila.operariosIds.length && !fila.plazaIds.length) {
      falla("Indica al menos un operario (operarioRefs) o una plaza (plazaIds).");
      continue;
    }
    const ajenos = fila.operariosIds.filter((id) => !conjunto.operarios.has(id));
    if (ajenos.length) {
      falla(`${ajenos.length} operario(s) no están asignados a "${conjunto.nombre}"; vincúlalos al conjunto primero.`);
      continue;
    }
    const plazasAjenas = fila.plazaIds.filter((id) => !conjunto.plazas.has(id));
    if (plazasAjenas.length) {
      falla(`Las plazas ${plazasAjenas.join(", ")} no existen o no están activas en "${conjunto.nombre}".`);
      continue;
    }
    if (fila.supervisorId && !supervisores.has(fila.supervisorId)) {
      falla("El supervisor indicado no es de la empresa.");
      continue;
    }
    const payloads = payloadsDefinicion(fila, lugar);
    const claves = payloads.map((p) =>
      clavePreventiva(lugar.elementoId, fila.descripcion, fila.frecuencia, (p.diaSemanaProgramado as string) ?? null),
    );
    if (claves.some((k) => conjunto.existentes.has(k))) {
      falla(`Ya existe esa preventiva en ${lugar.etiqueta}.`);
      continue;
    }
    if (claves.some((k) => enLote.has(`${fila.conjuntoId}|${k}`))) {
      falla("Está repetida en el lote.");
      continue;
    }
    claves.forEach((k) => enLote.add(`${fila.conjuntoId}|${k}`));

    try {
      for (const payload of payloads) {
        const creada = await servicio.crearEnTransaccion(tx, payload);
        eventos.push({
          modulo: ModuloAuditoria.PREVENTIVA,
          entidad: EntidadAuditoria.DEFINICION_PREVENTIVA,
          entidadId: creada.id,
          accion: AccionAuditoria.CREAR,
          conjuntoId: fila.conjuntoId,
          empresaId: ctx.empresaId,
          actor: actorAuditoria(ctx),
          descripcion: `Se creó la preventiva '${fila.descripcion}' (${fila.frecuencia}) en ${lugar.etiqueta}.`,
          datosDespues: payload,
        });
      }
    } catch (error) {
      falla(motivoDeError(error));
      if (esErrorDeBase(error)) break;
      continue;
    }
    hechas.push({
      conjunto: conjunto.nombre,
      lugar: lugar.etiqueta,
      descripcion: fila.requiereTomaParametros ? `${fila.descripcion} (pide toma de parámetros)` : fila.descripcion,
      frecuencia: fila.frecuencia,
      definiciones: payloads.length,
      responsables: [
        ...fila.operariosIds.map((id) => conjunto.operarios.get(id) ?? ""),
        ...fila.plazaIds.map((id) => `plaza ${conjunto.plazas.get(id) ?? id}`),
      ],
    });
  }
  if (!errores.length) await new AuditoriaService(clienteDeLote(tx)).registrarLote(eventos);
  return { errores, hechas };
}

function resumenPreventivas(hechas: FilaHecha[]) {
  const definiciones = hechas.reduce((n, h) => n + h.definiciones, 0);
  const porConjunto = new Map<string, number>();
  hechas.forEach((h) => porConjunto.set(h.conjunto, (porConjunto.get(h.conjunto) ?? 0) + 1));
  return {
    resumen: `Se crearán ${hechas.length} preventiva(s) (${definiciones} definición(es) del cronograma) en ${
      porConjunto.size
    } conjunto(s): ${listaCorta([...porConjunto].map(([c, n]) => `${c} (${n})`))}. Entran desde el próximo borrador que se genere; el cronograma ya publicado no cambia.`,
    impacto: {
      preventivas: hechas.length,
      definiciones,
      porConjunto: Object.fromEntries(porConjunto),
      detalle: hechas.slice(0, 200).map((h) => ({
        conjunto: h.conjunto,
        lugar: h.lugar,
        descripcion: h.descripcion,
        frecuencia: h.frecuencia,
        definiciones: h.definiciones,
        responsables: h.responsables,
      })),
    },
  };
}

export async function previsualizarCrearPreventivas(prisma: PrismaClient, ctx: ContextoAccion, filas: PreventivaLote[]) {
  await asegurarPermiso(prisma, ctx, PERMISO_PREVENTIVAS);
  const { errores, hechas } = await simularEnTransaccion(prisma, (tx) => procesarPreventivas(prisma, tx, ctx, filas));
  if (errores.length) throw errorDeLote(errores, "las preventivas");
  return resumenPreventivas(hechas);
}

export async function crearPreventivas(prisma: PrismaClient, ctx: ContextoAccion, filas: PreventivaLote[]) {
  await asegurarPermiso(prisma, ctx, PERMISO_PREVENTIVAS);
  const hechas = await ejecutarEnTransaccion(prisma, async (tx) => {
    const out = await procesarPreventivas(prisma, tx, ctx, filas);
    if (out.errores.length) throw errorDeLote(out.errores, "las preventivas");
    return out.hechas;
  });
  return { preventivas: hechas.length, definiciones: hechas.reduce((n, h) => n + h.definiciones, 0) };
}

/* --------------------------------- lectura --------------------------------- */

function rutaElemento(elemento: any): string[] {
  const partes: string[] = [];
  let actual = elemento;
  while (actual) {
    partes.unshift(actual.nombre);
    actual = actual.padre;
  }
  return partes;
}

export async function listarPreventivas(
  prisma: PrismaClient,
  ctx: ContextoAccion,
  params: { conjuntoId: string; texto?: string },
) {
  await asegurarPermiso(prisma, ctx, "cronograma.ver", PERMISO_PREVENTIVAS);
  const conjunto = await conjuntoAccesible(prisma, ctx, params.conjuntoId);
  const texto = params.texto ? normalizarTexto(params.texto) : null;
  const definiciones = await prisma.definicionTareaPreventiva.findMany({
    where: { conjuntoId: conjunto.nit },
    select: {
      id: true,
      descripcion: true,
      frecuencia: true,
      prioridad: true,
      diaSemanaProgramado: true,
      diasSemanaProgramados: true,
      diaMesProgramado: true,
      fechasProgramadasJson: true,
      duracionMinutosFija: true,
      activo: true,
      requiereTomaParametros: true,
      ubicacion: { select: { nombre: true } },
      elemento: { select: { nombre: true, ...elementoParentChainInclude } },
      operarios: { select: { id: true } },
      necesidades: { select: { id: true, etiqueta: true } },
      supervisorId: true,
    },
    orderBy: [{ prioridad: "asc" }, { id: "asc" }],
  });
  const filtradas = texto ? definiciones.filter((d) => normalizarTexto(d.descripcion).includes(texto)) : definiciones;
  if (filtradas.length > 500) {
    throw errorAplicacion(400, "Demasiadas preventivas; filtra por texto.", "VALIDACION");
  }
  return {
    conjunto: { conjuntoId: conjunto.nit, nombre: conjunto.nombre },
    total: filtradas.length,
    preventivas: filtradas.map((d) => ({
      preventivaId: d.id,
      descripcion: d.descripcion,
      frecuencia: d.frecuencia,
      prioridad: d.prioridad,
      dia: d.diaSemanaProgramado ?? null,
      dias: Array.isArray(d.diasSemanaProgramados) ? d.diasSemanaProgramados : null,
      diaMes: d.diaMesProgramado ?? null,
      fechas: Array.isArray(d.fechasProgramadasJson) ? d.fechasProgramadasJson : null,
      duracionMinutos: d.duracionMinutosFija ?? null,
      activa: d.activo,
      requiereTomaParametros: d.requiereTomaParametros,
      lugar: [d.ubicacion?.nombre, ...rutaElemento(d.elemento)].filter(Boolean).join(" / "),
      operariosIds: d.operarios.map((o) => o.id),
      plazas: d.necesidades.map((n) => ({ plazaId: n.id, etiqueta: n.etiqueta })),
      supervisorId: d.supervisorId ?? null,
    })),
  };
}
