// src/services/NovedadOperativaService.ts
//
// Novedades de campo compartidas por Piscinas y Comercial
// (docs/modulos/piscinas-comercial.md, flujo de integración):
//   reporte (operario/supervisor, con fotos) → clasificación del supervisor:
//     ORDINARIA → se atiende con tareas normales del contrato.
//     ADICIONAL → solicitud de cotización (nunca un cargo automático).
//     SEGURIDAD → protocolo de seguridad ya: si es una piscina, se restringe
//                 sin esperar ninguna cotización.
//   La orden de servicio que nace de su cotización la resuelve al cerrarse.
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

import { errorAplicacion } from "../aplicacion/contexto";
import { actorAuditoriaDe, type ActorModulo } from "../controller/actorModulo";
import { EntidadAuditoria, ModuloAuditoria } from "../model/Auditoria";
import { subirArchivosModulo } from "../utils/archivosModulo";
import { AuditoriaService } from "./AuditoriaService";
import { ClienteComercialService } from "./comercial/ClienteComercialService";
import { NotificacionService } from "./NotificacionService";

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const ReportarNovedadDTO = z
  .object({
    conjuntoId: z.string().trim().min(1),
    ubicacionId: z.coerce.number().int().positive().optional().nullable(),
    elementoId: z.coerce.number().int().positive().optional().nullable(),
    piscinaId: z.coerce.number().int().positive().optional().nullable(),
    tareaId: z.coerce.number().int().positive().optional().nullable(),
    titulo: z.string().trim().min(3).max(200),
    descripcion: z.string().trim().min(5).max(5000),
  })
  .strict();

export const ClasificarNovedadDTO = z
  .object({
    clasificacion: z.enum(["ORDINARIA", "ADICIONAL", "SEGURIDAD"]),
    observacion: textoOpcional(2000),
  })
  .strict();

export const SolicitarCotizacionNovedadDTO = z
  .object({
    lineaCodigo: z.string().trim().toUpperCase().regex(/^[A-Z]{2,6}$/).optional(),
    descripcion: textoOpcional(5000),
    prioridad: z.coerce.number().int().min(1).max(3).default(2),
  })
  .strict();

export const ResolverNovedadDTO = z
  .object({
    resolucion: z.string().trim().min(5).max(5000),
    descartar: z.coerce.boolean().default(false),
  })
  .strict();

const ESTADOS_ABIERTOS = ["ABIERTA", "EN_GESTION"] as const;

export class NovedadOperativaService {
  private auditoria: AuditoriaService;

  constructor(private prisma: PrismaClient) {
    this.auditoria = new AuditoriaService(prisma);
  }

  async reportar(actor: ActorModulo, dto: z.infer<typeof ReportarNovedadDTO>, fotos: Express.Multer.File[] = []) {
    const conjunto = await this.prisma.conjunto.findFirst({
      where: {
        nit: dto.conjuntoId,
        empresaId: actor.empresaId,
        ...(actor.rol === "operario" ? { operarios: { some: { id: actor.id } } } : {}),
        ...(actor.rol === "administrador" ? { administradorId: actor.id } : {}),
      },
      select: { nit: true, nombre: true },
    });
    if (!conjunto) throw errorAplicacion(404, "Conjunto no encontrado", "NO_ENCONTRADO");

    let elementoId = dto.elementoId ?? null;
    let ubicacionId = dto.ubicacionId ?? null;
    let origen: { origenTipo: string | null; origenId: number | null } = { origenTipo: null, origenId: null };
    if (dto.piscinaId) {
      const piscina = await this.prisma.piscina.findFirst({
        where: { id: dto.piscinaId, conjuntoId: conjunto.nit },
        select: { elementoId: true, elemento: { select: { ubicacionId: true } } },
      });
      if (!piscina) throw errorAplicacion(404, "Piscina no encontrada en el conjunto", "NO_ENCONTRADO");
      elementoId = piscina.elementoId;
      ubicacionId = piscina.elemento.ubicacionId;
      origen = { origenTipo: "PISCINA", origenId: dto.piscinaId };
    }
    if (elementoId) {
      const elemento = await this.prisma.elemento.findFirst({ where: { id: elementoId, ubicacion: { conjuntoId: conjunto.nit } }, select: { ubicacionId: true } });
      if (!elemento) throw errorAplicacion(400, "El elemento no es del conjunto.", "ELEMENTO_INVALIDO");
      ubicacionId = elemento.ubicacionId;
    } else if (ubicacionId) {
      const ubicacion = await this.prisma.ubicacion.count({ where: { id: ubicacionId, conjuntoId: conjunto.nit } });
      if (!ubicacion) throw errorAplicacion(400, "La ubicación no es del conjunto.", "UBICACION_INVALIDA");
    }
    if (dto.tareaId) {
      const tarea = await this.prisma.tarea.findFirst({
        where: { id: dto.tareaId, conjuntoId: conjunto.nit, ...(actor.rol === "operario" ? { operarios: { some: { id: actor.id } } } : {}) },
        select: { id: true, origenTipo: true, origenId: true },
      });
      if (!tarea) throw errorAplicacion(404, "Tarea no encontrada", "NO_ENCONTRADO");
      if (!origen.origenTipo) origen = { origenTipo: tarea.origenTipo ?? "TAREA", origenId: tarea.origenTipo ? tarea.origenId : tarea.id };
    }
    const evidencias = fotos.length
      ? await subirArchivosModulo({ archivos: fotos, conjuntoNit: conjunto.nit, conjuntoNombre: conjunto.nombre, actor, subcarpeta: "Novedades" })
      : [];

    const novedad = await this.prisma.novedadOperativa.create({
      data: {
        empresaId: actor.empresaId,
        conjuntoId: conjunto.nit,
        ubicacionId,
        elementoId,
        tareaId: dto.tareaId ?? null,
        ...origen,
        titulo: dto.titulo,
        descripcion: dto.descripcion,
        evidencias,
        reportadaPorId: actor.id,
      },
    });
    await this.auditar(actor, novedad.id, "REPORTAR", `Novedad en ${conjunto.nombre}: ${dto.titulo}`, conjunto.nit);
    await this.avisarSupervision(actor, novedad.id, `Novedad en ${conjunto.nombre}`, dto.titulo, false);
    return novedad;
  }

  async listar(actor: ActorModulo, filtros: { conjuntoId?: string; estado?: string; clasificacion?: string; abiertas?: boolean }) {
    const novedades = await this.prisma.novedadOperativa.findMany({
      where: {
        empresaId: actor.empresaId,
        ...(actor.rol === "operario" ? { reportadaPorId: actor.id } : {}),
        ...(actor.rol === "administrador" ? { conjunto: { administradorId: actor.id } } : {}),
        ...(filtros.conjuntoId ? { conjuntoId: filtros.conjuntoId } : {}),
        ...(filtros.estado ? { estado: filtros.estado as never } : {}),
        ...(filtros.abiertas ? { estado: { in: [...ESTADOS_ABIERTOS] } } : {}),
        ...(filtros.clasificacion ? { clasificacion: filtros.clasificacion as never } : {}),
      },
      include: {
        conjunto: { select: { nombre: true } },
        ubicacion: { select: { nombre: true } },
        elemento: { select: { nombre: true, piscina: { select: { id: true, nombre: true } } } },
        solicitudesCotizacion: { select: { id: true, estado: true, cotizaciones: { select: { id: true, codigo: true, estado: true, orden: { select: { id: true, codigo: true, estado: true } } } } } },
      },
      orderBy: [{ estado: "asc" }, { creadaEn: "desc" }],
      take: 500,
    });
    return novedades;
  }

  async clasificar(actor: ActorModulo, id: number, dto: z.infer<typeof ClasificarNovedadDTO>) {
    const novedad = await this.exigirAbierta(actor, id);
    const piscina = novedad.elementoId
      ? await this.prisma.piscina.findUnique({ where: { elementoId: novedad.elementoId }, select: { id: true, nombre: true, estadoOperativo: true } })
      : null;

    await this.prisma.$transaction(async (tx) => {
      await tx.novedadOperativa.update({
        where: { id },
        data: { clasificacion: dto.clasificacion, clasificadaPorId: actor.id, clasificadaEn: new Date(), estado: "EN_GESTION" },
      });
      // Protocolo de seguridad: una piscina con condición insegura se restringe
      // de inmediato (con historial), sin depender de ninguna cotización.
      if (dto.clasificacion === "SEGURIDAD" && piscina && !["RESTRINGIDA", "CERRADA_TEMPORALMENTE", "INACTIVA"].includes(piscina.estadoOperativo)) {
        await tx.piscina.update({ where: { id: piscina.id }, data: { estadoOperativo: "RESTRINGIDA", version: { increment: 1 } } });
        await tx.piscinaEstadoHistorial.create({
          data: {
            piscinaId: piscina.id,
            estadoAnterior: piscina.estadoOperativo,
            estadoNuevo: "RESTRINGIDA",
            motivo: `Novedad de seguridad #${id}: ${novedad.titulo}`,
            actorId: actor.id,
            actorRol: actor.rol,
          },
        });
      }
    });
    await this.auditar(actor, id, "CLASIFICAR", `Clasificada como ${dto.clasificacion}${dto.observacion ? `: ${dto.observacion}` : ""}`, novedad.conjuntoId);
    if (dto.clasificacion === "SEGURIDAD") {
      await this.avisarSupervision(
        actor,
        id,
        piscina ? `Piscina ${piscina.nombre} restringida por seguridad` : "Novedad de seguridad",
        novedad.titulo,
        true,
      );
    }
    return this.prisma.novedadOperativa.findUniqueOrThrow({ where: { id } });
  }

  /** Solo para lo ADICIONAL: crea la solicitud de cotización enlazada (no genera cargos). */
  async solicitarCotizacion(actor: ActorModulo, id: number, dto: z.infer<typeof SolicitarCotizacionNovedadDTO>) {
    const novedad = await this.exigirAbierta(actor, id);
    if (novedad.clasificacion !== "ADICIONAL") {
      throw errorAplicacion(409, "Solo una novedad clasificada como trabajo adicional genera cotización.", "NO_ADICIONAL");
    }
    const yaTiene = await this.prisma.solicitudCotizacion.findFirst({
      where: { novedadId: id, estado: { not: "DESCARTADA" } },
      select: { id: true },
    });
    if (yaTiene) throw errorAplicacion(409, "Esta novedad ya tiene una solicitud de cotización.", "SOLICITUD_DUPLICADA");
    const cliente = await new ClienteComercialService(this.prisma).fichaDeConjunto(actor, novedad.conjuntoId);
    const reporto = novedad.reportadaPorId
      ? await this.prisma.usuario.findUnique({ where: { id: novedad.reportadaPorId }, select: { nombre: true } })
      : null;
    const solicitud = await this.prisma.solicitudCotizacion.create({
      data: {
        empresaId: actor.empresaId,
        clienteId: cliente.id!,
        lineaCodigo: dto.lineaCodigo ?? null,
        origen: novedad.origenTipo === "PISCINA" ? "PISCINA" : "NOVEDAD",
        origenId: novedad.origenTipo === "PISCINA" ? novedad.origenId : null,
        novedadId: id,
        solicitante: reporto?.nombre ?? "Equipo de operación",
        descripcion: dto.descripcion ?? `${novedad.titulo}\n\n${novedad.descripcion}`,
        evidencias: novedad.evidencias,
        prioridad: dto.prioridad,
        creadoPorId: actor.id,
      },
    });
    await this.auditar(actor, id, "SOLICITAR_COTIZACION", `Solicitud de cotización #${solicitud.id}`, novedad.conjuntoId);
    return solicitud;
  }

  async resolver(actor: ActorModulo, id: number, dto: z.infer<typeof ResolverNovedadDTO>) {
    const novedad = await this.exigirAbierta(actor, id);
    const actualizada = await this.prisma.novedadOperativa.update({
      where: { id },
      data: { estado: dto.descartar ? "DESCARTADA" : "RESUELTA", resolucion: dto.resolucion, resueltaPorId: actor.id, resueltaEn: new Date() },
    });
    await this.auditar(actor, id, dto.descartar ? "DESCARTAR" : "RESOLVER", dto.resolucion, novedad.conjuntoId);
    return actualizada;
  }

  /** Lo llama el cierre de una orden de servicio: resuelve la novedad que la originó. */
  static async resolverPorOrdenCerrada(db: Pick<PrismaClient, "novedadOperativa">, novedadId: number, ordenCodigo: string, actorId: string) {
    await db.novedadOperativa.updateMany({
      where: { id: novedadId, estado: { in: [...ESTADOS_ABIERTOS] } },
      data: { estado: "RESUELTA", resolucion: `Atendida con la orden de servicio ${ordenCodigo}.`, resueltaPorId: actorId, resueltaEn: new Date() },
    });
  }

  private async exigirAbierta(actor: ActorModulo, id: number) {
    const novedad = await this.prisma.novedadOperativa.findFirst({ where: { id, empresaId: actor.empresaId } });
    if (!novedad) throw errorAplicacion(404, "Novedad no encontrada", "NO_ENCONTRADO");
    if (!(ESTADOS_ABIERTOS as readonly string[]).includes(novedad.estado)) throw errorAplicacion(409, "La novedad ya está cerrada.", "ESTADO_INVALIDO");
    return novedad;
  }

  private async avisarSupervision(actor: ActorModulo, novedadId: number, titulo: string, mensaje: string, urgente: boolean) {
    try {
      const [supervisores, jefes] = await Promise.all([
        this.prisma.supervisor.findMany({ where: { empresaId: actor.empresaId }, select: { id: true } }),
        this.prisma.jefeOperaciones.findMany({ where: { empresaId: actor.empresaId }, select: { id: true } }),
      ]);
      await new NotificacionService(this.prisma).crearParaUsuarios({
        usuarioIds: [...supervisores, ...jefes].map((u) => u.id).filter((uid) => uid !== actor.id),
        tipo: urgente ? "NOVEDAD_SEGURIDAD" : "NOVEDAD_REPORTADA",
        titulo,
        mensaje: mensaje.slice(0, 480),
        referenciaTipo: "NovedadOperativa",
        referenciaId: novedadId,
      });
    } catch (error) {
      console.error("[novedades] No se pudo notificar:", (error as Error)?.message);
    }
  }

  private auditar(actor: ActorModulo, id: number, accion: string, descripcion: string, conjuntoId: string) {
    return this.auditoria.registrar({
      modulo: ModuloAuditoria.OPERACION,
      entidad: EntidadAuditoria.NOVEDAD_OPERATIVA,
      entidadId: id,
      accion,
      empresaId: actor.empresaId,
      conjuntoId,
      actor: actorAuditoriaDe(actor),
      descripcion,
    });
  }
}
