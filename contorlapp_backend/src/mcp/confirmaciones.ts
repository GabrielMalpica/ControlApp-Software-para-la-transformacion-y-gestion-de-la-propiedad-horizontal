// src/mcp/confirmaciones.ts
//
// Operaciones que cambian datos en dos pasos: previsualizar (no escribe nada
// y devuelve un `confirmacionId`) y confirmar_operacion. Garantias:
// - el id lo emite y guarda el servidor: la IA no puede fabricarlo;
// - es de un solo uso, vence y solo sirve en la misma conexion;
// - al confirmar se ejecutan los parametros GUARDADOS, no unos reenviados;
// - antes de ejecutar se vuelve a previsualizar: si el impacto cambio (otra
//   persona movio algo entretanto) se aborta y hay que previsualizar de nuevo;
// - las de alto riesgo esperan la aprobacion del gerente DENTRO de ControlApp
//   (fuera del alcance de la IA, aunque un texto inyectado la convenza) y se
//   ejecutan en el momento en que el gerente la aprueba: no dependen de que
//   la IA vuelva a llamar (antes la aprobacion solo habilitaba
//   confirmar_operacion por 15 minutos y, si la IA no volvia, no pasaba nada).
import { createHash } from "crypto";
import type { Prisma, PrismaClient } from "@prisma/client";

import type { ContextoAccion } from "../aplicacion/contexto";
import { NotificacionService } from "../services/NotificacionService";
import { ejecutarConOrigenAuditoria } from "../utils/contextoAuditoria";

import { evaluarGerente, flagsMcp } from "./estado";
import { expandirScopes } from "./scopes";

export const ESTADOS_CONFIRMACION = {
  PENDIENTE: "PENDIENTE",
  PENDIENTE_APROBACION: "PENDIENTE_APROBACION",
  APROBADA: "APROBADA",
  RECHAZADA: "RECHAZADA",
  EJECUTANDO: "EJECUTANDO",
  EJECUTADA: "EJECUTADA",
  FALLIDA: "FALLIDA",
  INVALIDADA: "INVALIDADA",
  EXPIRADA: "EXPIRADA",
  /** El gerente la descarto (desde el chat o la app) antes de ejecutarse. */
  CANCELADA: "CANCELADA",
} as const;

/**
 * Enlace de un solo uso para subir el plano de un conjunto (planoPublico.ts):
 * se guarda como confirmacion para seguirlo y cancelarlo, pero no se
 * confirma por el chat, se usa en el navegador.
 */
export const OPERACION_ENLACE_PLANO = "subir_plano_conjunto";

/** Estados en los que una confirmacion todavia puede ejecutarse. */
export const ESTADOS_VIGENTES: readonly string[] = [
  ESTADOS_CONFIRMACION.PENDIENTE,
  ESTADOS_CONFIRMACION.PENDIENTE_APROBACION,
  ESTADOS_CONFIRMACION.APROBADA,
];

/**
 * Una hora para confirmar en el chat (montar un conjunto con el gerente lleva
 * tiempo) y un dia para aprobar en ControlApp: al ejecutar se vuelve a
 * previsualizar y, si algo cambio, no se ejecuta.
 */
export const VIGENCIA_CONFIRMAR_MS = 60 * 60_000;
export const VIGENCIA_APROBACION_MS = 24 * 60 * 60_000;

export type Previsualizacion = { resumen: string; impacto: Record<string, unknown> };

export type OperacionConfirmable<P = any> = {
  nombre: string;
  titulo: string;
  scope: string;
  requiereAprobacionHumana: (params: P) => boolean;
  previsualizar: (prisma: PrismaClient, ctx: ContextoAccion, params: P) => Promise<Previsualizacion>;
  ejecutar: (prisma: PrismaClient, ctx: ContextoAccion, params: P) => Promise<unknown>;
  /** Entidades afectadas, para la bitacora. */
  entidades?: (params: P, resultado: unknown) => Array<{ tipo: string; id: string | number }>;
};

type HttpError = Error & { status: number; code: string };

function error(status: number, code: string, message: string): HttpError {
  return Object.assign(new Error(message), { status, code });
}

/** JSON canonico (llaves ordenadas): mismo contenido => mismo hash. */
export function jsonCanonico(valor: unknown): string {
  if (valor === null || typeof valor !== "object") return JSON.stringify(valor ?? null);
  if (valor instanceof Date) return JSON.stringify(valor.toISOString());
  if (Array.isArray(valor)) return `[${valor.map(jsonCanonico).join(",")}]`;
  const entradas = Object.entries(valor as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entradas.map(([k, v]) => `${JSON.stringify(k)}:${jsonCanonico(v)}`).join(",")}}`;
}

export function hashCanonico(valor: unknown): string {
  return createHash("sha256").update(jsonCanonico(valor)).digest("hex");
}

export type ContextoConfirmacion = {
  accion: ContextoAccion;
  conexionId: string;
  clienteNombre: string;
  scopes: Set<string>;
};

export async function crearConfirmacion<P>(
  prisma: PrismaClient,
  ctx: ContextoConfirmacion,
  operacion: OperacionConfirmable<P>,
  params: P,
) {
  const vista = await operacion.previsualizar(prisma, ctx.accion, params);
  const requiereAprobacion = operacion.requiereAprobacionHumana(params);
  const ahora = Date.now();
  const confirmacion = await prisma.mcpConfirmacion.create({
    data: {
      conexionId: ctx.conexionId,
      usuarioId: ctx.accion.actor.id,
      empresaId: ctx.accion.empresaId,
      operacion: operacion.nombre,
      parametros: JSON.parse(JSON.stringify(params)) as Prisma.InputJsonValue,
      parametrosHash: hashCanonico(params),
      resumen: vista.resumen,
      impacto: JSON.parse(JSON.stringify(vista.impacto)) as Prisma.InputJsonValue,
      impactoHash: hashCanonico(vista.impacto),
      requiereAprobacionHumana: requiereAprobacion,
      estado: requiereAprobacion ? ESTADOS_CONFIRMACION.PENDIENTE_APROBACION : ESTADOS_CONFIRMACION.PENDIENTE,
      expiraEn: new Date(ahora + (requiereAprobacion ? VIGENCIA_APROBACION_MS : VIGENCIA_CONFIRMAR_MS)),
    },
    select: { id: true, expiraEn: true },
  });

  if (requiereAprobacion) {
    // Aviso en la campanita de ControlApp: el gerente aprueba desde la app.
    await new NotificacionService(prisma)
      .crearParaUsuarios({
        usuarioIds: [ctx.accion.actor.id],
        tipo: "mcp_aprobacion",
        titulo: "Una IA pide tu aprobación",
        mensaje: `${ctx.clienteNombre}: ${vista.resumen}`.slice(0, 480),
        referenciaTipo: "McpConfirmacion",
        data: { confirmacionId: confirmacion.id },
      })
      .catch(() => undefined);
  }

  return {
    confirmacionId: confirmacion.id,
    operacion: operacion.nombre,
    resumen: vista.resumen,
    impacto: vista.impacto,
    requiereAprobacionEnControlApp: requiereAprobacion,
    venceEn: confirmacion.expiraEn.toISOString(),
    siguientePaso: requiereAprobacion
      ? "Muestra el resumen al gerente. Esta operación necesita su aprobación en ControlApp (Integraciones IA → Aprobaciones o el aviso de la campanita), en las próximas 24 horas. Al aprobarla se ejecuta de inmediato: no hace falta volver al chat. Para saber cómo terminó usa estado_confirmacion (o confirmar_operacion, que devuelve el resultado si ya se ejecutó). Si vas a rehacer el lote, primero cancela este con cancelar_operacion."
      : "Muestra el resumen al gerente y pídele confirmación explícita. Solo si la confirma, llama confirmar_operacion con este confirmacionId.",
  };
}

type FilaConfirmacion = {
  id: string;
  operacion: string;
  parametros: unknown;
  impactoHash: string;
  resumen: string;
};

/**
 * Ejecuta una confirmacion ya tomada (estado EJECUTANDO): vuelve a
 * previsualizar, compara el impacto y ejecuta. Deja el estado final
 * (EJECUTADA, INVALIDADA o FALLIDA) y el resultado guardados.
 */
async function ejecutarTomada(
  prisma: PrismaClient,
  conf: FilaConfirmacion,
  operacion: OperacionConfirmable,
  accion: ContextoAccion,
) {
  const params = conf.parametros as unknown;
  try {
    // El mundo pudo cambiar desde la previsualizacion: se vuelve a calcular.
    const vista = await operacion.previsualizar(prisma, accion, params);
    if (hashCanonico(vista.impacto) !== conf.impactoHash) {
      await prisma.mcpConfirmacion.update({
        where: { id: conf.id },
        data: { estado: ESTADOS_CONFIRMACION.INVALIDADA, resultado: { impactoNuevo: vista.impacto } as any },
      });
      throw error(
        409,
        "ESTADO_CAMBIO",
        `Los datos cambiaron desde la previsualización. Nuevo resumen: ${vista.resumen} Vuelve a previsualizar si quieres continuar.`,
      );
    }
    const resultado = await operacion.ejecutar(prisma, accion, params);
    await prisma.mcpConfirmacion.update({
      where: { id: conf.id },
      data: {
        estado: ESTADOS_CONFIRMACION.EJECUTADA,
        ejecutadaEn: new Date(),
        resultado: JSON.parse(JSON.stringify(resultado ?? null)) as Prisma.InputJsonValue,
      },
    });
    return { resultado, entidades: operacion.entidades?.(params, resultado) ?? [] };
  } catch (err) {
    const codigo = (err as { code?: string }).code;
    if (codigo !== "ESTADO_CAMBIO") {
      await prisma.mcpConfirmacion
        .update({
          where: { id: conf.id },
          data: {
            estado: ESTADOS_CONFIRMACION.FALLIDA,
            resultado: { error: err instanceof Error ? err.message.slice(0, 500) : "error" } as any,
          },
        })
        .catch(() => undefined);
    }
    throw err;
  }
}

export async function confirmarOperacion(
  prisma: PrismaClient,
  ctx: ContextoConfirmacion,
  operaciones: ReadonlyMap<string, OperacionConfirmable>,
  confirmacionId: string,
) {
  const conf = await prisma.mcpConfirmacion.findFirst({
    where: { id: confirmacionId, conexionId: ctx.conexionId, usuarioId: ctx.accion.actor.id },
  });
  if (!conf) throw error(404, "CONFIRMACION_NO_ENCONTRADA", "No existe esa confirmación en esta conexión.");

  const operacion = operaciones.get(conf.operacion);
  if (!operacion) {
    if (conf.operacion === OPERACION_ENLACE_PLANO) {
      throw error(
        400,
        "ENLACE_NO_SE_CONFIRMA",
        "Es un enlace para subir el plano: el gerente lo abre en su navegador y escoge la imagen. Para saber si ya lo subió usa estado_confirmacion.",
      );
    }
    throw error(400, "OPERACION_DESCONOCIDA", "La operación ya no está disponible.");
  }
  if (!ctx.scopes.has(operacion.scope)) {
    throw error(403, "SCOPE_INSUFICIENTE", `La conexión no tiene el permiso ${operacion.scope}.`);
  }

  switch (conf.estado) {
    case ESTADOS_CONFIRMACION.EJECUTADA:
      // Ya se ejecuto (al aprobarla en ControlApp o en una llamada anterior):
      // se devuelve lo que paso, sin volver a ejecutar.
      return {
        operacion: conf.operacion,
        resumen: conf.resumen,
        resultado: conf.resultado as unknown,
        entidades: operacion.entidades?.(conf.parametros as unknown, conf.resultado) ?? [],
        yaEjecutada: true,
        ejecutadaEn: conf.ejecutadaEn?.toISOString() ?? null,
      };
    case ESTADOS_CONFIRMACION.EJECUTANDO:
      throw error(409, "CONFIRMACION_EN_CURSO", "Esa operación se está ejecutando; consulta estado_confirmacion en un momento.");
    case ESTADOS_CONFIRMACION.RECHAZADA:
      throw error(409, "CONFIRMACION_RECHAZADA", "El gerente rechazó esta operación en ControlApp.");
    case ESTADOS_CONFIRMACION.CANCELADA:
      throw error(409, "CONFIRMACION_CANCELADA", "Esta operación se canceló; vuelve a previsualizar si la necesitas.");
    case ESTADOS_CONFIRMACION.FALLIDA:
      throw error(
        409,
        "CONFIRMACION_FALLIDA",
        `No se pudo ejecutar: ${String((conf.resultado as { error?: string } | null)?.error ?? "error")}. Corrige y vuelve a previsualizar.`,
      );
    case ESTADOS_CONFIRMACION.PENDIENTE_APROBACION:
      throw error(
        409,
        "PENDIENTE_APROBACION",
        "Aún no está aprobada. El gerente debe aprobarla en ControlApp (Integraciones IA → Aprobaciones); al aprobarla se ejecuta sola.",
      );
    case ESTADOS_CONFIRMACION.PENDIENTE:
    case ESTADOS_CONFIRMACION.APROBADA:
      break;
    default:
      throw error(409, "CONFIRMACION_NO_VIGENTE", "Esa confirmación ya no es válida; vuelve a previsualizar.");
  }
  if (conf.expiraEn.getTime() <= Date.now()) {
    await prisma.mcpConfirmacion.updateMany({
      where: { id: conf.id, estado: conf.estado },
      data: { estado: ESTADOS_CONFIRMACION.EXPIRADA },
    });
    throw error(409, "CONFIRMACION_EXPIRADA", "La confirmación venció; vuelve a previsualizar.");
  }

  // Un solo uso, incluso con dos llamadas simultaneas: gana la que cambia el estado.
  const tomada = await prisma.mcpConfirmacion.updateMany({
    where: { id: conf.id, estado: conf.estado },
    data: { estado: ESTADOS_CONFIRMACION.EJECUTANDO },
  });
  if (tomada.count !== 1) throw error(409, "CONFIRMACION_USADA", "Esa confirmación ya se usó.");

  const hecho = await ejecutarTomada(prisma, conf, operacion, ctx.accion);
  return { operacion: conf.operacion, resumen: conf.resumen, ...hecho, yaEjecutada: false, ejecutadaEn: null };
}

/**
 * El gerente aprueba en ControlApp: se ejecuta en ese momento, con su
 * contexto, siempre que la conexion siga activa y con el permiso de la
 * operacion y que el acceso por IA no este apagado.
 */
export async function aprobarYEjecutar(
  prisma: PrismaClient,
  operaciones: ReadonlyMap<string, OperacionConfirmable>,
  actor: { id: string; empresaId: string },
  confirmacionId: string,
) {
  const conf = await prisma.mcpConfirmacion.findFirst({
    where: { id: confirmacionId, empresaId: actor.empresaId, usuarioId: actor.id },
    include: { conexion: { select: { estado: true, scopes: true } } },
  });
  if (!conf) throw error(404, "CONFIRMACION_NO_ENCONTRADA", "Aprobación no encontrada.");
  if (conf.estado !== ESTADOS_CONFIRMACION.PENDIENTE_APROBACION || conf.expiraEn.getTime() <= Date.now()) {
    throw error(409, "CONFIRMACION_NO_VIGENTE", "Esta solicitud ya no está pendiente.");
  }
  const operacion = operaciones.get(conf.operacion);
  if (!operacion) throw error(409, "OPERACION_DESCONOCIDA", "Esa operación ya no está disponible; pídele al asistente que la vuelva a preparar.");
  if (!(await flagsMcp(prisma)).habilitado) {
    throw error(409, "MCP_APAGADO", "El acceso por IA está apagado en este momento; no se ejecutó nada.");
  }
  const gerente = await evaluarGerente(prisma, actor.id);
  if (!gerente.ok) throw error(403, "GERENTE_NO_HABILITADO", gerente.motivo);
  if (conf.conexion.estado !== "ACTIVA") {
    throw error(409, "CONEXION_INACTIVA", "La integración que la pidió ya no está activa; no se ejecutó nada.");
  }
  const scopes = expandirScopes(conf.conexion.scopes ?? []);
  if (!scopes.has(operacion.scope)) {
    throw error(403, "SCOPE_INSUFICIENTE", `La integración ya no tiene el permiso ${operacion.scope}; no se ejecutó nada.`);
  }

  const tomada = await prisma.mcpConfirmacion.updateMany({
    where: { id: conf.id, estado: ESTADOS_CONFIRMACION.PENDIENTE_APROBACION },
    data: { estado: ESTADOS_CONFIRMACION.EJECUTANDO, decididaPorId: actor.id, decididaEn: new Date() },
  });
  if (tomada.count !== 1) throw error(409, "CONFIRMACION_NO_VIGENTE", "Esta solicitud ya no está pendiente.");

  const accion: ContextoAccion = {
    actor: { id: gerente.usuarioId, rol: "gerente", nombre: gerente.nombre },
    empresaId: gerente.empresaId,
    canal: "MCP",
  };
  // Lo que auditen los services queda marcado como MCP, igual que al confirmar en el chat.
  const hecho = await ejecutarConOrigenAuditoria(
    { origen: "MCP", metadata: { conexionId: conf.conexionId, herramienta: conf.operacion, aprobadaEnControlApp: true } },
    () => ejecutarTomada(prisma, conf, operacion, accion),
  );
  return { operacion: conf.operacion, resumen: conf.resumen, conexionId: conf.conexionId, ...hecho };
}

/** Rechazar en ControlApp: no se ejecuta nada. */
export async function rechazarConfirmacion(prisma: PrismaClient, actor: { id: string; empresaId: string }, confirmacionId: string) {
  const conf = await prisma.mcpConfirmacion.findFirst({
    where: { id: confirmacionId, empresaId: actor.empresaId, usuarioId: actor.id },
    select: { id: true, estado: true, expiraEn: true, resumen: true, conexionId: true },
  });
  if (!conf) throw error(404, "CONFIRMACION_NO_ENCONTRADA", "Aprobación no encontrada.");
  const cambio = await prisma.mcpConfirmacion.updateMany({
    where: { id: conf.id, estado: ESTADOS_CONFIRMACION.PENDIENTE_APROBACION, expiraEn: { gt: new Date() } },
    data: { estado: ESTADOS_CONFIRMACION.RECHAZADA, decididaPorId: actor.id, decididaEn: new Date() },
  });
  if (cambio.count !== 1) throw error(409, "CONFIRMACION_NO_VIGENTE", "Esta solicitud ya no está pendiente.");
  return { resumen: conf.resumen, conexionId: conf.conexionId };
}

function resultadoVisible(conf: { estado: string; resultado: unknown }) {
  if (conf.estado === ESTADOS_CONFIRMACION.EJECUTADA) return { resultado: conf.resultado ?? null };
  const r = conf.resultado as { error?: string } | null;
  if (conf.estado === ESTADOS_CONFIRMACION.FALLIDA && r?.error) return { error: r.error };
  if (conf.estado === ESTADOS_CONFIRMACION.INVALIDADA) {
    return { error: "Los datos cambiaron desde la previsualización; vuelve a previsualizar." };
  }
  return {};
}

export async function estadoConfirmacion(prisma: PrismaClient, ctx: ContextoConfirmacion, confirmacionId: string) {
  // Del mismo gerente, aunque la haya pedido otra conexion (una sesion
  // vencida se reconecta y debe poder saber como termino lo que aprobo).
  const conf = await prisma.mcpConfirmacion.findFirst({
    where: { id: confirmacionId, usuarioId: ctx.accion.actor.id, empresaId: ctx.accion.empresaId },
    select: {
      id: true,
      operacion: true,
      estado: true,
      resumen: true,
      expiraEn: true,
      ejecutadaEn: true,
      decididaEn: true,
      resultado: true,
      conexionId: true,
    },
  });
  if (!conf) throw error(404, "CONFIRMACION_NO_ENCONTRADA", "No existe esa confirmación.");
  const vencida = conf.expiraEn.getTime() <= Date.now() && ESTADOS_VIGENTES.includes(conf.estado);
  return {
    confirmacionId: conf.id,
    operacion: conf.operacion,
    estado: vencida ? ESTADOS_CONFIRMACION.EXPIRADA : conf.estado,
    resumen: conf.resumen,
    venceEn: conf.expiraEn.toISOString(),
    aprobadaEnControlAppEn: conf.decididaEn?.toISOString() ?? null,
    ejecutadaEn: conf.ejecutadaEn?.toISOString() ?? null,
    deEstaConexion: conf.conexionId === ctx.conexionId,
    ...resultadoVisible(conf),
  };
}

/** Las operaciones del gerente que siguen sin ejecutarse (de cualquier conexion suya). */
export async function listarPendientes(prisma: PrismaClient, ctx: ContextoConfirmacion) {
  const filas = await prisma.mcpConfirmacion.findMany({
    where: {
      usuarioId: ctx.accion.actor.id,
      empresaId: ctx.accion.empresaId,
      estado: { in: [...ESTADOS_VIGENTES] },
      expiraEn: { gt: new Date() },
    },
    select: { id: true, operacion: true, estado: true, resumen: true, creadaEn: true, expiraEn: true, conexionId: true },
    orderBy: { creadaEn: "desc" },
    take: 50,
  });
  return filas.map((f) => ({
    confirmacionId: f.id,
    operacion: f.operacion,
    estado: f.estado,
    resumen: f.resumen,
    creadaEn: f.creadaEn.toISOString(),
    venceEn: f.expiraEn.toISOString(),
    // Solo las de esta conexion se confirman en este chat; las que esperan
    // aprobacion se ejecutan al aprobarlas en ControlApp, vengan de donde vengan.
    deEstaConexion: f.conexionId === ctx.conexionId,
  }));
}

/** Descarta una operacion pendiente del gerente (no ejecutada). */
export async function cancelarConfirmacion(prisma: PrismaClient, ctx: ContextoConfirmacion, confirmacionId: string) {
  const conf = await prisma.mcpConfirmacion.findFirst({
    where: { id: confirmacionId, usuarioId: ctx.accion.actor.id, empresaId: ctx.accion.empresaId },
    select: { id: true, estado: true, resumen: true, operacion: true },
  });
  if (!conf) throw error(404, "CONFIRMACION_NO_ENCONTRADA", "No existe esa confirmación.");
  const cambio = await prisma.mcpConfirmacion.updateMany({
    where: { id: conf.id, estado: { in: [...ESTADOS_VIGENTES] } },
    data: { estado: ESTADOS_CONFIRMACION.CANCELADA, decididaEn: new Date() },
  });
  if (cambio.count !== 1) {
    throw error(409, "CONFIRMACION_NO_VIGENTE", `No se puede cancelar: está ${conf.estado.toLowerCase().replace(/_/g, " ")}.`);
  }
  return { confirmacionId: conf.id, operacion: conf.operacion, resumen: conf.resumen, estado: ESTADOS_CONFIRMACION.CANCELADA };
}
