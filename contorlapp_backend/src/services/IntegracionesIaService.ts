// src/services/IntegracionesIaService.ts
//
// Panel "Configuración → Integraciones IA" (solo gerentes): conexiones de
// clientes de IA por MCP, su actividad, revocacion, reduccion de permisos y
// aprobacion de operaciones de alto riesgo. Ver docs/mcp/arquitectura.md.
import type { PrismaClient } from "@prisma/client";

import { aprobarYEjecutar, ESTADOS_CONFIRMACION, rechazarConfirmacion } from "../mcp/confirmaciones";
import { invalidarEstadoMcp } from "../mcp/estado";
import { OPERACIONES_CONFIRMABLES } from "../mcp/operaciones";
import { CATALOGO_SCOPES, parsearScopes } from "../mcp/scopes";
import { AuditoriaService } from "./AuditoriaService";

type HttpError = Error & { status: number };

function httpError(status: number, mensaje: string): HttpError {
  return Object.assign(new Error(mensaje), { status });
}

export type ActorPanel = { id: string; nombre: string | null; empresaId: string };

export class IntegracionesIaService {
  constructor(private readonly prisma: PrismaClient) {}

  private auditoria(actor: ActorPanel, accion: string, entidadId: string, descripcion: string, metadata?: unknown) {
    return new AuditoriaService(this.prisma).registrar({
      modulo: "SEGURIDAD",
      entidad: "McpConexion",
      entidadId,
      accion,
      empresaId: actor.empresaId,
      actor: { id: actor.id, rol: "gerente", nombre: actor.nombre },
      descripcion,
      metadataJson: metadata,
    });
  }

  async configuracion(actor: ActorPanel) {
    const gerente = await this.prisma.gerente.findUnique({
      where: { id: actor.id },
      select: { mcpHabilitado: true },
    });
    return {
      urlServidor: String(process.env.MCP_PUBLIC_URL ?? "").trim() || null,
      habilitadoParaMi: Boolean(gerente?.mcpHabilitado),
      permisos: CATALOGO_SCOPES.map((s) => ({ scope: s.scope, titulo: s.titulo, descripcion: s.descripcion, nivel: s.nivel })),
    };
  }

  async listar(actor: ActorPanel) {
    const conexiones = await this.prisma.mcpConexion.findMany({
      where: { empresaId: actor.empresaId },
      select: {
        id: true,
        usuarioId: true,
        clienteNombre: true,
        clienteId: true,
        scopes: true,
        estado: true,
        creadaEn: true,
        autorizadaEn: true,
        ultimoUsoEn: true,
        revocadaEn: true,
        motivoRevocacion: true,
        usuario: { select: { nombre: true } },
      },
      orderBy: [{ estado: "asc" }, { ultimoUsoEn: "desc" }],
      take: 200,
    });
    return conexiones.map((c) => ({
      id: c.id,
      propia: c.usuarioId === actor.id,
      gerente: c.usuario.nombre,
      cliente: c.clienteNombre,
      clienteHost: (() => {
        try {
          return new URL(c.clienteId).host;
        } catch {
          return c.clienteId;
        }
      })(),
      permisos: c.scopes,
      estado: c.estado,
      creadaEn: c.creadaEn,
      autorizadaEn: c.autorizadaEn,
      ultimoUsoEn: c.ultimoUsoEn,
      revocadaEn: c.revocadaEn,
      motivoRevocacion: c.motivoRevocacion,
    }));
  }

  private async conexionDeEmpresa(actor: ActorPanel, conexionId: string) {
    const conexion = await this.prisma.mcpConexion.findFirst({
      where: { id: conexionId, empresaId: actor.empresaId },
    });
    if (!conexion) throw httpError(404, "Integración no encontrada.");
    return conexion;
  }

  /**
   * Cualquier gerente de la empresa puede revocar cualquier conexion (respuesta
   * a incidentes); el efecto es inmediato para los refresh y <=30 s para los
   * access tokens vigentes.
   */
  async revocar(actor: ActorPanel, conexionId: string) {
    const conexion = await this.conexionDeEmpresa(actor, conexionId);
    if (conexion.estado === "REVOCADA") return { ok: true };
    await this.prisma.$transaction([
      this.prisma.mcpRefreshToken.updateMany({
        where: { conexionId: conexion.id, revocadoEn: null },
        data: { revocadoEn: new Date() },
      }),
      this.prisma.mcpConexion.update({
        where: { id: conexion.id },
        data: { estado: "REVOCADA", revocadaEn: new Date(), revocadaPorId: actor.id, motivoRevocacion: "REVOCADA_EN_PANEL" },
      }),
      this.prisma.mcpConfirmacion.updateMany({
        where: {
          conexionId: conexion.id,
          estado: { in: [ESTADOS_CONFIRMACION.PENDIENTE, ESTADOS_CONFIRMACION.PENDIENTE_APROBACION, ESTADOS_CONFIRMACION.APROBADA] },
        },
        data: { estado: ESTADOS_CONFIRMACION.RECHAZADA, decididaPorId: actor.id, decididaEn: new Date() },
      }),
    ]);
    await invalidarEstadoMcp({ conexionIds: [conexion.id] });
    await this.auditoria(actor, "MCP_REVOCAR", conexion.id, `${actor.nombre ?? actor.id} revocó la integración ${conexion.clienteNombre}.`);
    return { ok: true };
  }

  async revocarTodasLasMias(actor: ActorPanel) {
    const activas = await this.prisma.mcpConexion.findMany({
      where: { usuarioId: actor.id, empresaId: actor.empresaId, estado: { in: ["ACTIVA", "SUSPENDIDA"] } },
      select: { id: true },
    });
    for (const conexion of activas) await this.revocar(actor, conexion.id);
    return { revocadas: activas.length };
  }

  /** Solo se pueden reducir permisos; ampliarlos exige volver a autorizar desde el cliente. */
  async reducirPermisos(actor: ActorPanel, conexionId: string, scopes: unknown) {
    const conexion = await this.conexionDeEmpresa(actor, conexionId);
    if (conexion.usuarioId !== actor.id) throw httpError(403, "Solo quien autorizó la integración puede cambiar sus permisos.");
    const nuevos = parsearScopes(Array.isArray(scopes) ? scopes.join(" ") : scopes);
    if (!nuevos.length) throw httpError(400, "Deja al menos un permiso o revoca la integración.");
    if (nuevos.some((s) => !conexion.scopes.includes(s))) {
      throw httpError(400, "Aquí solo puedes quitar permisos; para agregar, vuelve a conectar desde tu asistente de IA.");
    }
    await this.prisma.mcpConexion.update({ where: { id: conexion.id }, data: { scopes: nuevos } });
    await invalidarEstadoMcp({ conexionIds: [conexion.id] });
    await this.auditoria(actor, "MCP_REDUCIR_PERMISOS", conexion.id, `Permisos de ${conexion.clienteNombre}: ${nuevos.join(", ")}.`, {
      antes: conexion.scopes,
      despues: nuevos,
    });
    return { ok: true, permisos: nuevos };
  }

  async actividad(actor: ActorPanel, conexionId: string, limite = 100) {
    await this.conexionDeEmpresa(actor, conexionId);
    const filas = await this.prisma.mcpInvocacion.findMany({
      where: { conexionId, empresaId: actor.empresaId },
      select: {
        id: true,
        herramienta: true,
        nivelRiesgo: true,
        resultado: true,
        codigo: true,
        mensaje: true,
        entidadesAfectadas: true,
        latenciaMs: true,
        creadoEn: true,
      },
      orderBy: { creadoEn: "desc" },
      take: Math.min(Math.max(limite, 1), 200),
    });
    return filas.map((f) => ({ ...f, id: f.id.toString() }));
  }

  async aprobacionesPendientes(actor: ActorPanel) {
    const filas = await this.prisma.mcpConfirmacion.findMany({
      where: {
        usuarioId: actor.id,
        empresaId: actor.empresaId,
        estado: ESTADOS_CONFIRMACION.PENDIENTE_APROBACION,
        expiraEn: { gt: new Date() },
      },
      select: {
        id: true,
        operacion: true,
        resumen: true,
        impacto: true,
        creadaEn: true,
        expiraEn: true,
        conexion: { select: { clienteNombre: true } },
      },
      orderBy: { creadaEn: "desc" },
      take: 50,
    });
    return filas.map((f) => ({
      id: f.id,
      operacion: f.operacion,
      cliente: f.conexion.clienteNombre,
      resumen: f.resumen,
      impacto: f.impacto,
      creadaEn: f.creadaEn,
      expiraEn: f.expiraEn,
    }));
  }

  /**
   * Aprobar EJECUTA la operacion en ese momento (vuelve a previsualizar y, si
   * los datos cambiaron, no hace nada): la IA no tiene que volver a llamar.
   * Rechazar la descarta. Solo el gerente dueno de la conexion decide.
   */
  async decidir(actor: ActorPanel, confirmacionId: string, decision: "aprobar" | "rechazar") {
    if (decision === "rechazar") {
      const conf = await rechazarConfirmacion(this.prisma, actor, confirmacionId).catch(traducirError);
      await this.auditoria(actor, "MCP_RECHAZAR_OPERACION", conf.conexionId, `Rechazó: ${conf.resumen}`.slice(0, 500), {
        confirmacionId,
      });
      return { ok: true, estado: ESTADOS_CONFIRMACION.RECHAZADA, mensaje: "Operación rechazada: no se hizo nada." };
    }
    try {
      const hecho = await aprobarYEjecutar(this.prisma, OPERACIONES_CONFIRMABLES, actor, confirmacionId);
      await this.auditoria(actor, "MCP_APROBAR_OPERACION", hecho.conexionId, `Aprobó y se ejecutó: ${hecho.resumen}`.slice(0, 500), {
        confirmacionId,
      });
      return { ok: true, estado: ESTADOS_CONFIRMACION.EJECUTADA, mensaje: `Listo: ${hecho.resumen}`.slice(0, 600) };
    } catch (err) {
      const conf = await this.prisma.mcpConfirmacion.findFirst({
        where: { id: confirmacionId, empresaId: actor.empresaId, usuarioId: actor.id },
        select: { conexionId: true, resumen: true, decididaPorId: true },
      });
      // Si llego a intentarse (la tomo esta aprobacion), queda en la auditoria aunque fallara.
      if (conf?.decididaPorId === actor.id) {
        await this.auditoria(
          actor,
          "MCP_APROBAR_OPERACION",
          conf.conexionId,
          `Aprobó, pero no se ejecutó: ${conf.resumen}`.slice(0, 500),
          { confirmacionId, error: err instanceof Error ? err.message.slice(0, 300) : "error" },
        ).catch(() => undefined);
      }
      return traducirError(err);
    }
  }
}

/**
 * Los errores de la operacion llegan con su mensaje (reglas de la app, datos
 * que cambiaron): se muestran al gerente tal cual, con estado HTTP.
 */
function traducirError(err: unknown): never {
  const e = err as { status?: number; code?: string; message?: string };
  if (typeof e?.status === "number") {
    const mensaje =
      e.code === "ESTADO_CAMBIO"
        ? "No se ejecutó: los datos cambiaron desde que el asistente la preparó. Pídele que la vuelva a previsualizar."
        : `No se ejecutó: ${e.message ?? "error"}`;
    throw httpError(e.status >= 500 ? 409 : e.status, mensaje);
  }
  throw err;
}
