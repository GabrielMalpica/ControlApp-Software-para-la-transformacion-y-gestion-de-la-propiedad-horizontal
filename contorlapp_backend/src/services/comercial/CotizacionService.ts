// src/services/comercial/CotizacionService.ts
//
// Ciclo de la cotización (docs/comercial.md):
//   borrador → (revisión interna → autorizada) → emitida (versión congelada +
//   PDF archivado) → enviada → aprobada / rechazada / modificación solicitada.
// Reglas:
//  - Consecutivo atómico al crear (no cambia la línea después).
//  - Solo la versión en BORRADOR se edita. Cambiar una emitida = versión nueva;
//    la anterior queda REEMPLAZADA y su enlace se revoca.
//  - Una decisión por versión (único en la base): no hay aprobaciones dobles.
//  - Vencida (calculado) no se aprueba: hay que reemitir.
//  - Los impuestos salen de tratamientos validados por contabilidad.
import crypto from "crypto";

import { Prisma, type PrismaClient } from "@prisma/client";
import type { z } from "zod";

import { errorAplicacion } from "../../aplicacion/contexto";
import { actorAuditoriaDe, type ActorModulo } from "../../controller/actorModulo";
import { AccionAuditoria, ModuloAuditoria } from "../../model/Auditoria";
import type {
  CrearCotizacionDTO,
  DecisionClienteDTO,
  DuplicarCotizacionDTO,
  EditarCotizacionDTO,
  EnvioCotizacionDTO,
  FiltroComercialDTO,
  SolicitudCotizacionDTO,
} from "../../model/Comercial";
import { subirArchivosModulo } from "../../utils/archivosModulo";
import { calcularCotizacion, totalesComoTexto, type TratamientoCalculo } from "../../utils/comercial/calculo";
import { anioEmisionColombia, siguienteConsecutivo } from "../../utils/consecutivos";
import { aDecimal, totalLinea } from "../../utils/dineroCop";
import { AuditoriaService } from "../AuditoriaService";
import { NotificacionService } from "../NotificacionService";
import { ClienteComercialService, type ClienteVista } from "./ClienteComercialService";
import { documentoCotizacion } from "./DocumentosComercialesPdf";

type Tx = Prisma.TransactionClient;
type ContenidoVersion = z.infer<typeof EditarCotizacionDTO>;

const ESTADOS_EDITABLES = ["BORRADOR", "EN_REVISION", "AUTORIZADA", "REQUIERE_MODIFICACION"] as const;
const ESTADOS_RESPUESTA = ["AUTORIZADA", "ENVIADA"] as const;

/** Fin del día en Colombia (UTC−5) del día `fecha + dias`. */
export function finDelDiaColombia(fecha: Date, dias: number): Date {
  const bogota = new Date(fecha.getTime() - 5 * 3600_000);
  const fin = Date.UTC(bogota.getUTCFullYear(), bogota.getUTCMonth(), bogota.getUTCDate() + dias, 23, 59, 59, 999);
  return new Date(fin + 5 * 3600_000);
}

export function estadoVisibleCotizacion(
  estado: string,
  version: { estado: string; fechaVencimiento: Date | null } | null,
  ahora = new Date(),
): string {
  const vencida = !!version?.fechaVencimiento && version.fechaVencimiento.getTime() < ahora.getTime();
  if (estado === "AUTORIZADA" && version?.estado === "EMITIDA") return vencida ? "VENCIDA" : "EMITIDA";
  if (estado === "ENVIADA") return vencida ? "VENCIDA" : "PENDIENTE_RESPUESTA";
  return estado;
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export class CotizacionService {
  private auditoria: AuditoriaService;
  private clientes: ClienteComercialService;
  private notificaciones: NotificacionService;

  constructor(private prisma: PrismaClient) {
    this.auditoria = new AuditoriaService(prisma);
    this.clientes = new ClienteComercialService(prisma);
    this.notificaciones = new NotificacionService(prisma);
  }

  // ------------------------------------------------------------- solicitudes

  async crearSolicitud(actor: ActorModulo, dto: z.infer<typeof SolicitudCotizacionDTO>, archivos: Express.Multer.File[] = []) {
    const cliente = await this.clientes.obtener(actor, dto.clienteId);
    if (dto.novedadId) {
      const novedad = await this.prisma.novedadOperativa.findFirst({ where: { id: dto.novedadId, empresaId: actor.empresaId }, select: { id: true } });
      if (!novedad) throw errorAplicacion(404, "Novedad no encontrada", "NO_ENCONTRADO");
    }
    const evidencias = archivos.length
      ? await subirArchivosModulo({
          archivos,
          conjuntoNit: cliente.conjuntoId ?? `COMERCIAL-${actor.empresaId}`,
          conjuntoNombre: cliente.conjuntoId ? cliente.nombre : "Comercial",
          actor,
          subcarpeta: "Comercial - solicitudes",
        })
      : [];
    const solicitud = await this.prisma.solicitudCotizacion.create({
      data: { ...dto, empresaId: actor.empresaId, evidencias, creadoPorId: actor.id },
    });
    await this.auditar(actor, "SolicitudCotizacion", solicitud.id, AccionAuditoria.CREAR, `Solicitud de cotización de ${cliente.nombre}`, null, dto);
    return solicitud;
  }

  async listarSolicitudes(actor: ActorModulo, filtros: { estado?: string }) {
    const solicitudes = await this.prisma.solicitudCotizacion.findMany({
      where: { empresaId: actor.empresaId, ...(filtros.estado ? { estado: filtros.estado as never } : {}) },
      include: {
        cliente: { include: { conjunto: { select: { nombre: true } } } },
        cotizaciones: { select: { id: true, codigo: true, estado: true } },
        novedad: { select: { id: true, titulo: true } },
      },
      orderBy: [{ estado: "asc" }, { prioridad: "asc" }, { fecha: "desc" }],
      take: 500,
    });
    return solicitudes.map(({ cliente, ...s }) => ({ ...s, cliente: { id: cliente.id, nombre: cliente.conjunto?.nombre ?? cliente.nombre } }));
  }

  async descartarSolicitud(actor: ActorModulo, id: number, motivo: string) {
    const solicitud = await this.prisma.solicitudCotizacion.findFirst({ where: { id, empresaId: actor.empresaId } });
    if (!solicitud) throw errorAplicacion(404, "Solicitud no encontrada", "NO_ENCONTRADO");
    if (solicitud.estado === "COTIZADA") throw errorAplicacion(409, "La solicitud ya tiene cotización.", "ESTADO_INVALIDO");
    await this.prisma.solicitudCotizacion.update({ where: { id }, data: { estado: "DESCARTADA", motivoDescarte: motivo } });
    await this.auditar(actor, "SolicitudCotizacion", id, "DESCARTAR", motivo, null, null);
    return { ok: true };
  }

  // ------------------------------------------------------------ cotizaciones

  async crear(actor: ActorModulo, dto: z.infer<typeof CrearCotizacionDTO>, verCostos: boolean) {
    const linea = await this.lineaPorCodigo(actor, dto.lineaCodigo);
    const cliente = await this.clientes.obtener(actor, dto.clienteId);
    if (dto.solicitudId) await this.exigirSolicitudAbierta(actor, dto.solicitudId);
    if (dto.costos?.length && !verCostos) throw errorAplicacion(403, "No tiene permiso para registrar costos internos.", "DENEGADO");
    const calculo = await this.calcular(actor, dto.items);
    const responsableId = dto.responsableId ?? actor.id;

    const creada = await this.prisma.$transaction(async (tx) => {
      const anio = anioEmisionColombia();
      const { numero, codigo } = await siguienteConsecutivo(tx, { empresaId: actor.empresaId, tipoDocumento: "COT", serie: linea.codigo, anio });
      const cotizacion = await tx.cotizacion.create({
        data: {
          empresaId: actor.empresaId,
          lineaId: linea.id,
          codigo,
          numero,
          anio,
          clienteId: cliente.id!,
          solicitudId: dto.solicitudId ?? null,
          responsableId,
          creadoPorId: actor.id,
        },
      });
      await this.guardarVersion(tx, cotizacion.id, 1, { ...dto, version: 1 }, calculo, actor.id, linea.vigenciaDias, linea.condicionesPorDefecto, true);
      if (dto.solicitudId) await tx.solicitudCotizacion.update({ where: { id: dto.solicitudId }, data: { estado: "EN_COTIZACION" } });
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.COMERCIAL,
        entidad: "Cotizacion",
        entidadId: cotizacion.id,
        accion: AccionAuditoria.CREAR,
        empresaId: actor.empresaId,
        conjuntoId: cliente.conjuntoId,
        actor: actorAuditoriaDe(actor),
        descripcion: `Cotización ${codigo} para ${cliente.nombre}`,
        datosDespues: { codigo, total: calculo.resultado.total.toString() },
      });
      return cotizacion;
    });
    return this.obtener(actor, creada.id, verCostos);
  }

  async editar(actor: ActorModulo, id: number, dto: z.infer<typeof EditarCotizacionDTO>, verCostos: boolean) {
    const cotizacion = await this.exigir(actor, id);
    if (!(ESTADOS_EDITABLES as readonly string[]).includes(cotizacion.estado)) {
      throw errorAplicacion(409, "Esta cotización ya no se puede editar: cree una versión nueva o una cotización adicional.", "NO_EDITABLE");
    }
    if (cotizacion.version !== dto.version) {
      throw errorAplicacion(409, "Otra persona cambió esta cotización. Recárguela antes de guardar.", "VERSION_DESACTUALIZADA");
    }
    const actual = await this.versionActual(cotizacion.id, cotizacion.versionActual);
    if (actual.estado !== "BORRADOR") throw errorAplicacion(409, "La versión emitida no se modifica: cree una versión nueva.", "VERSION_EMITIDA");
    if (dto.costos && !verCostos) throw errorAplicacion(403, "No tiene permiso para registrar costos internos.", "DENEGADO");
    const calculo = await this.calcular(actor, dto.items);
    const linea = await this.prisma.lineaNegocio.findUniqueOrThrow({ where: { id: cotizacion.lineaId } });

    await this.prisma.$transaction(async (tx) => {
      const cambio = await tx.cotizacion.updateMany({
        where: { id, version: dto.version },
        data: {
          version: { increment: 1 },
          // Editar después de una autorización exige autorizar de nuevo.
          estado: cotizacion.estado === "AUTORIZADA" || cotizacion.estado === "EN_REVISION" ? "BORRADOR" : cotizacion.estado,
          ...(dto.responsableId ? { responsableId: dto.responsableId } : {}),
        },
      });
      if (cambio.count !== 1) throw errorAplicacion(409, "Otra persona cambió esta cotización. Recárguela antes de guardar.", "VERSION_DESACTUALIZADA");
      await this.guardarVersion(tx, id, actual.numero, dto, calculo, actor.id, linea.vigenciaDias, null, false, actual.id);
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.COMERCIAL,
        entidad: "Cotizacion",
        entidadId: id,
        accion: AccionAuditoria.EDITAR,
        empresaId: actor.empresaId,
        actor: actorAuditoriaDe(actor),
        descripcion: `Borrador v${actual.numero} editado`,
        datosAntes: { total: actual.total.toString() },
        datosDespues: { total: calculo.resultado.total.toString() },
      });
    });
    return this.obtener(actor, id, verCostos);
  }

  async duplicar(actor: ActorModulo, id: number, dto: z.infer<typeof DuplicarCotizacionDTO>, verCostos: boolean) {
    const origen = await this.exigir(actor, id);
    const version = await this.prisma.cotizacionVersion.findFirstOrThrow({
      where: { cotizacionId: id, numero: origen.versionActual },
      include: { items: { orderBy: { orden: "asc" } }, costos: true },
    });
    const linea = dto.lineaCodigo
      ? await this.lineaPorCodigo(actor, dto.lineaCodigo)
      : await this.prisma.lineaNegocio.findUniqueOrThrow({ where: { id: origen.lineaId } });
    const nueva = await this.crear(
      actor,
      {
        lineaCodigo: linea.codigo,
        clienteId: dto.clienteId ?? origen.clienteId,
        solicitudId: null,
        responsableId: actor.id,
        titulo: version.titulo,
        objeto: version.objeto,
        alcance: version.alcance,
        condiciones: version.condiciones,
        inclusiones: version.inclusiones,
        exclusiones: version.exclusiones,
        formaPago: version.formaPago,
        tiempoEjecucion: version.tiempoEjecucion,
        garantia: version.garantia,
        observaciones: version.observaciones,
        vigenciaDias: version.vigenciaDias,
        items: version.items.map((i) => ({
          conceptoId: i.conceptoId,
          descripcion: i.descripcion,
          unidad: i.unidad,
          cantidad: i.cantidad.toNumber(),
          precioUnitario: i.precioUnitario.toNumber(),
          descuento: i.descuento.toNumber(),
          tratamientoId: i.tratamientoId ?? 0,
        })),
        costos: verCostos
          ? version.costos.map((c) => ({
              categoria: c.categoria,
              descripcion: c.descripcion,
              cantidad: c.cantidad.toNumber(),
              costoUnitario: c.costoUnitario.toNumber(),
              proveedorId: c.proveedorId,
            }))
          : undefined,
      },
      verCostos,
    );
    await this.prisma.cotizacion.update({ where: { id: nueva.id }, data: { duplicadaDeId: id } });
    return nueva;
  }

  async enviarARevision(actor: ActorModulo, id: number) {
    return this.cambiarEstadoSimple(actor, id, ["BORRADOR", "REQUIERE_MODIFICACION"], "EN_REVISION", "ENVIAR_REVISION", "Enviada a revisión interna");
  }

  async autorizar(actor: ActorModulo, id: number) {
    const cotizacion = await this.exigir(actor, id);
    if (!["BORRADOR", "EN_REVISION", "REQUIERE_MODIFICACION"].includes(cotizacion.estado)) {
      throw errorAplicacion(409, "Solo se autoriza una cotización en borrador o en revisión.", "ESTADO_INVALIDO");
    }
    const version = await this.versionActual(id, cotizacion.versionActual);
    if (version.estado !== "BORRADOR") throw errorAplicacion(409, "La versión ya fue emitida.", "VERSION_EMITIDA");
    await this.prisma.cotizacion.update({ where: { id }, data: { estado: "AUTORIZADA", version: { increment: 1 } } });
    await this.auditar(actor, "Cotizacion", id, "AUTORIZAR", `Versión ${version.numero} autorizada para emitir`, { estado: cotizacion.estado }, { estado: "AUTORIZADA" });
    return this.obtener(actor, id, false);
  }

  /** Congela la versión: recalcula con tratamientos validados, copia el cliente y archiva el PDF. */
  async emitir(actor: ActorModulo, id: number) {
    const cotizacion = await this.exigir(actor, id);
    const linea = await this.prisma.lineaNegocio.findUniqueOrThrow({ where: { id: cotizacion.lineaId } });
    const version = await this.prisma.cotizacionVersion.findFirstOrThrow({
      where: { cotizacionId: id, numero: cotizacion.versionActual },
      include: { items: { orderBy: { orden: "asc" } } },
    });
    if (version.estado !== "BORRADOR") throw errorAplicacion(409, "Esta versión ya fue emitida.", "VERSION_EMITIDA");
    if (!["BORRADOR", "AUTORIZADA", "REQUIERE_MODIFICACION"].includes(cotizacion.estado)) {
      throw errorAplicacion(409, "La cotización no está lista para emitir.", "ESTADO_INVALIDO");
    }
    const conDescuento = version.items.some((i) => i.descuento.greaterThan(0));
    if ((linea.requiereAutorizacionInterna || conDescuento) && cotizacion.estado !== "AUTORIZADA") {
      throw errorAplicacion(
        409,
        conDescuento ? "Tiene descuentos: debe autorizarla alguien con permiso antes de emitir." : "Esta línea exige revisión interna antes de emitir.",
        "AUTORIZACION_REQUERIDA",
      );
    }
    const tratamientos = await this.prisma.tratamientoTributario.findMany({
      where: { id: { in: version.items.map((i) => i.tratamientoId ?? -1) }, empresaId: actor.empresaId },
    });
    const sinValidar = tratamientos.filter((t) => !t.validadoEn || !t.activo);
    if (sinValidar.length || tratamientos.length !== new Set(version.items.map((i) => i.tratamientoId)).size) {
      throw errorAplicacion(
        409,
        `Hay tratamientos tributarios sin validar por contabilidad: ${sinValidar.map((t) => t.nombre).join(", ") || "revise los conceptos"}.`,
        "TRIBUTARIO_SIN_VALIDAR",
      );
    }
    const calculo = await this.calcular(
      actor,
      version.items.map((i) => ({
        descripcion: i.descripcion,
        unidad: i.unidad,
        cantidad: i.cantidad.toNumber(),
        precioUnitario: i.precioUnitario.toNumber(),
        descuento: i.descuento.toNumber(),
        tratamientoId: i.tratamientoId!,
        conceptoId: i.conceptoId,
      })),
    );
    const cliente = await this.clientes.obtener(actor, cotizacion.clienteId);
    const ahora = new Date();
    const fechaVencimiento = finDelDiaColombia(ahora, version.vigenciaDias);

    await this.prisma.$transaction(async (tx) => {
      // Recalcula las líneas con los tratamientos vigentes y validados.
      await this.reescribirItems(tx, version.id, version.items.map((i) => ({ ...i, conceptoId: i.conceptoId })), calculo);
      const emitida = await tx.cotizacionVersion.update({
        where: { id: version.id },
        data: {
          estado: "EMITIDA",
          fechaEmision: ahora,
          fechaVencimiento,
          emitidaPorId: actor.id,
          clienteSnapshot: cliente as unknown as Prisma.InputJsonValue,
          ...this.totales(calculo),
        },
        include: { items: { orderBy: { orden: "asc" } } },
      });
      const pdf = await documentoCotizacion({
        codigo: cotizacion.codigo,
        linea: { codigo: linea.codigo, nombre: linea.nombre, colorPrincipal: linea.colorPrincipal, colorAcento: linea.colorAcento, logo: linea.logoBytes ? Buffer.from(linea.logoBytes) : null },
        version: emitida,
        cliente,
      });
      await tx.cotizacionVersion.update({
        where: { id: version.id },
        data: { pdfBytes: pdf, pdfSha256: crypto.createHash("sha256").update(pdf).digest("hex") },
      });
      await tx.cotizacionVersion.updateMany({
        where: { cotizacionId: id, numero: { lt: version.numero }, estado: "EMITIDA" },
        data: { estado: "REEMPLAZADA" },
      });
      await tx.cotizacionEnlace.updateMany({
        where: { version: { cotizacionId: id, numero: { lt: version.numero } }, revocadoEn: null },
        data: { revocadoEn: ahora },
      });
      await tx.cotizacion.update({ where: { id }, data: { estado: "AUTORIZADA", version: { increment: 1 } } });
      if (cotizacion.solicitudId) await tx.solicitudCotizacion.update({ where: { id: cotizacion.solicitudId }, data: { estado: "COTIZADA" } });
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.COMERCIAL,
        entidad: "Cotizacion",
        entidadId: id,
        accion: "EMITIR",
        empresaId: actor.empresaId,
        conjuntoId: cliente.conjuntoId,
        actor: actorAuditoriaDe(actor),
        descripcion: `${cotizacion.codigo} v${version.numero} emitida por ${calculo.resultado.total.toString()}`,
        datosDespues: { version: version.numero, total: calculo.resultado.total.toString(), vence: fechaVencimiento },
      });
    });
    return this.obtener(actor, id, false);
  }

  async registrarEnvio(actor: ActorModulo, id: number, dto: z.infer<typeof EnvioCotizacionDTO>, archivos: Express.Multer.File[] = []) {
    const cotizacion = await this.exigir(actor, id);
    const version = await this.versionActual(id, cotizacion.versionActual);
    if (version.estado !== "EMITIDA") throw errorAplicacion(409, "Solo se envía una versión emitida.", "VERSION_NO_EMITIDA");
    if (dto.entregaConfirmada && !archivos.length) {
      throw errorAplicacion(400, "Para marcar la entrega como confirmada adjunte la evidencia (captura, acuse...).", "EVIDENCIA_REQUERIDA");
    }
    const cliente = await this.clientes.obtener(actor, cotizacion.clienteId);
    const evidencias = archivos.length
      ? await subirArchivosModulo({
          archivos,
          conjuntoNit: cliente.conjuntoId ?? `COMERCIAL-${actor.empresaId}`,
          conjuntoNombre: cliente.conjuntoId ? cliente.nombre : "Comercial",
          actor,
          subcarpeta: "Comercial - envios",
        })
      : [];
    await this.prisma.$transaction(async (tx) => {
      await tx.cotizacionEnvio.create({
        data: {
          versionId: version.id,
          canal: dto.canal,
          destinatario: dto.destinatario,
          tipoRegistro: "MANUAL",
          estadoEntrega: dto.entregaConfirmada ? "ENTREGA_CONFIRMADA" : "REGISTRADO",
          evidencias,
          observaciones: dto.observaciones,
          usuarioId: actor.id,
        },
      });
      await tx.cotizacion.updateMany({ where: { id, estado: "AUTORIZADA" }, data: { estado: "ENVIADA" } });
    });
    await this.auditar(actor, "Cotizacion", id, "REGISTRAR_ENVIO", `Envío por ${dto.canal} a ${dto.destinatario}`, null, dto);
    return this.obtener(actor, id, false);
  }

  /** Respuesta del cliente registrada por el equipo (aprobación manual del prototipo). */
  async registrarDecision(actor: ActorModulo, id: number, dto: z.infer<typeof DecisionClienteDTO>, archivos: Express.Multer.File[] = []) {
    const cotizacion = await this.exigir(actor, id);
    const cliente = await this.clientes.obtener(actor, cotizacion.clienteId);
    const evidencias = archivos.length
      ? await subirArchivosModulo({
          archivos,
          conjuntoNit: cliente.conjuntoId ?? `COMERCIAL-${actor.empresaId}`,
          conjuntoNombre: cliente.conjuntoId ? cliente.nombre : "Comercial",
          actor,
          subcarpeta: "Comercial - aprobaciones",
        })
      : [];
    await this.prisma.$transaction((tx) =>
      this.aplicarDecision(tx, cotizacion.id, cotizacion.versionActual, {
        decision: dto.decision,
        canal: "MANUAL",
        nombre: dto.nombre,
        identificacion: dto.identificacion,
        cargo: dto.cargo,
        medio: dto.medio,
        soporteReferencia: dto.soporteReferencia,
        observaciones: dto.observaciones,
        evidencias,
        registradaPorId: actor.id,
        actor,
      }),
    );
    return this.obtener(actor, id, false);
  }

  /**
   * Aplica la respuesta a la versión vigente. La usan el registro manual y el
   * enlace público. Exige versión EMITIDA, sin vencer y sin respuesta previa.
   */
  async aplicarDecision(
    tx: Tx,
    cotizacionId: number,
    numeroVersion: number,
    datos: {
      decision: "APROBADA" | "RECHAZADA" | "MODIFICACION_SOLICITADA";
      canal: "MANUAL" | "ENLACE";
      nombre: string;
      identificacion?: string | null;
      cargo?: string | null;
      medio: string;
      soporteReferencia?: string | null;
      observaciones?: string | null;
      evidencias?: string[];
      registradaPorId?: string | null;
      enlaceId?: number | null;
      ip?: string | null;
      userAgent?: string | null;
      actor?: ActorModulo | null;
    },
  ) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cotizacion:${cotizacionId}`})::bigint)`;
    const cotizacion = await tx.cotizacion.findUniqueOrThrow({ where: { id: cotizacionId } });
    const version = await tx.cotizacionVersion.findFirstOrThrow({
      where: { cotizacionId, numero: numeroVersion },
      include: { decision: { select: { id: true } } },
    });
    if (version.decision) throw errorAplicacion(409, "Esta versión ya tiene una respuesta registrada.", "YA_RESPONDIDA");
    if (version.estado !== "EMITIDA" || numeroVersion !== cotizacion.versionActual) {
      throw errorAplicacion(409, "Esta versión ya no está vigente: la respuesta debe ser sobre la versión actual.", "VERSION_REEMPLAZADA");
    }
    if (!(ESTADOS_RESPUESTA as readonly string[]).includes(cotizacion.estado)) {
      throw errorAplicacion(409, "La cotización no está esperando respuesta.", "ESTADO_INVALIDO");
    }
    if (version.fechaVencimiento && version.fechaVencimiento.getTime() < Date.now()) {
      throw errorAplicacion(409, "La cotización está vencida: debe reemitirse antes de responder.", "COTIZACION_VENCIDA");
    }

    try {
      await tx.cotizacionDecision.create({
        data: {
          versionId: version.id,
          decision: datos.decision,
          canal: datos.canal,
          nombre: datos.nombre,
          identificacion: datos.identificacion ?? null,
          cargo: datos.cargo ?? null,
          medio: datos.medio,
          soporteReferencia: datos.soporteReferencia ?? null,
          evidencias: datos.evidencias ?? [],
          observaciones: datos.observaciones ?? null,
          registradaPorId: datos.registradaPorId ?? null,
          enlaceId: datos.enlaceId ?? null,
          ip: datos.ip ?? null,
          userAgent: datos.userAgent ?? null,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw errorAplicacion(409, "Esta versión ya tiene una respuesta registrada.", "YA_RESPONDIDA");
      }
      throw error;
    }

    const nuevoEstadoCotizacion =
      datos.decision === "APROBADA" ? "APROBADA" : datos.decision === "RECHAZADA" ? "RECHAZADA" : "REQUIERE_MODIFICACION";
    const nuevoEstadoVersion = datos.decision === "APROBADA" ? "APROBADA" : datos.decision === "RECHAZADA" ? "RECHAZADA" : "EMITIDA";
    await tx.cotizacionVersion.update({ where: { id: version.id }, data: { estado: nuevoEstadoVersion } });
    const cambio = await tx.cotizacion.updateMany({
      where: { id: cotizacionId, estado: { in: [...ESTADOS_RESPUESTA] } },
      data: { estado: nuevoEstadoCotizacion, version: { increment: 1 } },
    });
    if (cambio.count !== 1) throw errorAplicacion(409, "La cotización cambió mientras se respondía.", "ESTADO_INVALIDO");
    await tx.cotizacionEnlace.updateMany({ where: { versionId: version.id, revocadoEn: null }, data: { revocadoEn: new Date() } });

    await new AuditoriaService(tx).registrarEstricto({
      modulo: ModuloAuditoria.COMERCIAL,
      entidad: "Cotizacion",
      entidadId: cotizacionId,
      accion: `RESPUESTA_${datos.decision}`,
      empresaId: cotizacion.empresaId,
      actor: datos.actor ? actorAuditoriaDe(datos.actor) : { nombre: `${datos.nombre} (cliente, por enlace)` },
      descripcion: `${cotizacion.codigo} v${numeroVersion}: ${datos.decision} por ${datos.nombre} (${datos.medio})`,
      datosDespues: { canal: datos.canal, medio: datos.medio, ip: datos.ip ?? null },
    });

    await new NotificacionService(tx).crearParaUsuarios({
      usuarioIds: [cotizacion.responsableId],
      tipo: `COTIZACION_${datos.decision}`,
      titulo: `${cotizacion.codigo}: ${datos.decision === "APROBADA" ? "aprobada" : datos.decision === "RECHAZADA" ? "rechazada" : "piden modificación"}`,
      mensaje: `${datos.nombre} respondió por ${datos.medio}.${datos.observaciones ? ` ${datos.observaciones}` : ""}`.slice(0, 480),
      referenciaTipo: "Cotizacion",
      referenciaId: cotizacionId,
    });
  }

  /** Reemisión: nueva versión en borrador copiada de la vigente; la anterior queda reemplazada. */
  async nuevaVersion(actor: ActorModulo, id: number, motivo: string, verCostos: boolean) {
    const cotizacion = await this.exigir(actor, id);
    if (["APROBADA", "ANULADA"].includes(cotizacion.estado)) {
      throw errorAplicacion(409, "Una cotización aprobada o anulada no se reemite: cree una cotización adicional.", "ESTADO_INVALIDO");
    }
    const actual = await this.prisma.cotizacionVersion.findFirstOrThrow({
      where: { cotizacionId: id, numero: cotizacion.versionActual },
      include: { items: true, costos: true },
    });
    if (actual.estado === "BORRADOR") throw errorAplicacion(409, "La versión actual aún es un borrador: edítela.", "VERSION_BORRADOR");
    const numero = actual.numero + 1;
    await this.prisma.$transaction(async (tx) => {
      await tx.cotizacionVersion.create({
        data: {
          cotizacionId: id,
          numero,
          estado: "BORRADOR",
          vigenciaDias: actual.vigenciaDias,
          titulo: actual.titulo,
          objeto: actual.objeto,
          alcance: actual.alcance,
          condiciones: actual.condiciones,
          inclusiones: actual.inclusiones,
          exclusiones: actual.exclusiones,
          formaPago: actual.formaPago,
          tiempoEjecucion: actual.tiempoEjecucion,
          garantia: actual.garantia,
          observaciones: actual.observaciones,
          subtotal: actual.subtotal,
          descuentos: actual.descuentos,
          aiu: actual.aiu,
          baseGravable: actual.baseGravable,
          iva: actual.iva,
          total: actual.total,
          totalesJson: actual.totalesJson ?? Prisma.JsonNull,
          motivoCambio: motivo,
          creadaPorId: actor.id,
          items: {
            create: actual.items.map(({ id: _id, versionId: _v, tratamientoSnapshot, ...i }) => ({
              ...i,
              tratamientoSnapshot: tratamientoSnapshot as Prisma.InputJsonValue,
            })),
          },
          costos: { create: actual.costos.map(({ id: _id, versionId: _v, ...c }) => c) },
        },
      });
      if (actual.estado === "EMITIDA") {
        await tx.cotizacionVersion.update({ where: { id: actual.id }, data: { estado: "REEMPLAZADA" } });
      }
      await tx.cotizacionEnlace.updateMany({ where: { versionId: actual.id, revocadoEn: null }, data: { revocadoEn: new Date() } });
      await tx.cotizacion.update({ where: { id }, data: { versionActual: numero, estado: "BORRADOR", version: { increment: 1 } } });
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.COMERCIAL,
        entidad: "Cotizacion",
        entidadId: id,
        accion: "NUEVA_VERSION",
        empresaId: actor.empresaId,
        actor: actorAuditoriaDe(actor),
        descripcion: `${cotizacion.codigo}: versión ${numero} (${motivo})`,
        datosAntes: { version: actual.numero, total: actual.total.toString() },
      });
    });
    return this.obtener(actor, id, verCostos);
  }

  async anular(actor: ActorModulo, id: number, motivo: string) {
    const cotizacion = await this.exigir(actor, id);
    if (cotizacion.estado === "APROBADA") {
      throw errorAplicacion(409, "Una cotización aprobada no se anula: cancele su orden de servicio si corresponde.", "ESTADO_INVALIDO");
    }
    if (cotizacion.estado === "ANULADA") throw errorAplicacion(409, "Ya estaba anulada.", "SIN_CAMBIO");
    await this.prisma.$transaction(async (tx) => {
      await tx.cotizacion.update({ where: { id }, data: { estado: "ANULADA", anuladaMotivo: motivo, version: { increment: 1 } } });
      await tx.cotizacionVersion.updateMany({ where: { cotizacionId: id, estado: { in: ["BORRADOR", "EMITIDA"] } }, data: { estado: "ANULADA" } });
      await tx.cotizacionEnlace.updateMany({ where: { version: { cotizacionId: id }, revocadoEn: null }, data: { revocadoEn: new Date() } });
    });
    await this.auditar(actor, "Cotizacion", id, "ANULAR", motivo, { estado: cotizacion.estado }, { estado: "ANULADA" });
    return this.obtener(actor, id, false);
  }

  async listar(actor: ActorModulo, filtros: z.infer<typeof FiltroComercialDTO>) {
    const cotizaciones = await this.prisma.cotizacion.findMany({
      where: {
        empresaId: actor.empresaId,
        ...(filtros.lineaCodigo ? { linea: { codigo: filtros.lineaCodigo } } : {}),
        ...(filtros.clienteId ? { clienteId: filtros.clienteId } : {}),
        ...(filtros.responsableId ? { responsableId: filtros.responsableId } : {}),
        ...(filtros.desde || filtros.hasta ? { creadoEn: { gte: filtros.desde, lte: filtros.hasta } } : {}),
        ...(filtros.buscar
          ? {
              OR: [
                { codigo: { contains: filtros.buscar, mode: "insensitive" } },
                { cliente: { nombre: { contains: filtros.buscar, mode: "insensitive" } } },
                { cliente: { conjunto: { nombre: { contains: filtros.buscar, mode: "insensitive" } } } },
                { versiones: { some: { titulo: { contains: filtros.buscar, mode: "insensitive" } } } },
              ],
            }
          : {}),
      },
      include: {
        linea: { select: { codigo: true, nombre: true } },
        cliente: { select: { nombre: true, conjunto: { select: { nombre: true } } } },
        versiones: { orderBy: { numero: "desc" }, take: 1 },
        orden: { select: { id: true, codigo: true, estado: true } },
      },
      orderBy: { creadoEn: "desc" },
      take: 500,
    });
    const ahora = new Date();
    const filas = cotizaciones.map((c) => {
      const v = c.versiones[0] ?? null;
      return {
        id: c.id,
        codigo: c.codigo,
        linea: c.linea,
        cliente: c.cliente.conjunto?.nombre ?? c.cliente.nombre,
        clienteId: c.clienteId,
        titulo: v?.titulo ?? "",
        version: c.versionActual,
        estado: c.estado,
        estadoVisible: estadoVisibleCotizacion(c.estado, v, ahora),
        total: v?.total.toString() ?? "0",
        fechaEmision: v?.fechaEmision ?? null,
        fechaVencimiento: v?.fechaVencimiento ?? null,
        responsableId: c.responsableId,
        orden: c.orden,
        creadoEn: c.creadoEn,
      };
    });
    return filtros.estado ? filas.filter((f) => f.estadoVisible === filtros.estado || f.estado === filtros.estado) : filas;
  }

  async obtener(actor: ActorModulo, id: number, verCostos: boolean) {
    const cotizacion = await this.prisma.cotizacion.findFirst({
      where: { id, empresaId: actor.empresaId },
      include: {
        linea: { select: { id: true, codigo: true, nombre: true, vigenciaDias: true, requiereAutorizacionInterna: true } },
        solicitud: { select: { id: true, origen: true, descripcion: true, novedadId: true } },
        orden: { select: { id: true, codigo: true, estado: true } },
        versiones: {
          orderBy: { numero: "desc" },
          select: {
            id: true,
            numero: true,
            estado: true,
            fechaEmision: true,
            fechaVencimiento: true,
            total: true,
            motivoCambio: true,
            pdfSha256: true,
            decision: true,
          },
        },
      },
    });
    if (!cotizacion) throw errorAplicacion(404, "Cotización no encontrada", "NO_ENCONTRADO");
    const actual = await this.prisma.cotizacionVersion.findFirstOrThrow({
      where: { cotizacionId: id, numero: cotizacion.versionActual },
      include: {
        items: { orderBy: { orden: "asc" } },
        costos: verCostos,
        envios: { orderBy: { fecha: "desc" } },
        decision: true,
        enlaces: { where: { revocadoEn: null }, select: { id: true, expiraEn: true, creadoEn: true, accesos: true, ultimoAcceso: true } },
      },
    });
    const cliente = await this.clientes.obtener(actor, cotizacion.clienteId);
    const dec = (v: Prisma.Decimal | null | undefined) => (v === null || v === undefined ? null : v.toString());
    // Sin costos registrados no hay margen que mostrar (no es 100 %).
    const costoTotal =
      verCostos && actual.costos?.length ? actual.costos.reduce((a, c) => a.add(c.total), new Prisma.Decimal(0)) : null;
    const totalesJson = (actual.totalesJson ?? {}) as Record<string, string>;
    const precioAntesImpuestos = totalesJson.precioAntesImpuestos ? new Prisma.Decimal(totalesJson.precioAntesImpuestos) : actual.total.sub(actual.iva);
    return {
      id: cotizacion.id,
      codigo: cotizacion.codigo,
      linea: cotizacion.linea,
      estado: cotizacion.estado,
      estadoVisible: estadoVisibleCotizacion(cotizacion.estado, actual),
      version: cotizacion.version,
      versionActual: cotizacion.versionActual,
      responsableId: cotizacion.responsableId,
      solicitud: cotizacion.solicitud,
      orden: cotizacion.orden,
      anuladaMotivo: cotizacion.anuladaMotivo,
      cliente,
      versiones: cotizacion.versiones.map((v) => ({ ...v, total: v.total.toString() })),
      actual: {
        id: actual.id,
        numero: actual.numero,
        estado: actual.estado,
        titulo: actual.titulo,
        objeto: actual.objeto,
        alcance: actual.alcance,
        condiciones: actual.condiciones,
        inclusiones: actual.inclusiones,
        exclusiones: actual.exclusiones,
        formaPago: actual.formaPago,
        tiempoEjecucion: actual.tiempoEjecucion,
        garantia: actual.garantia,
        observaciones: actual.observaciones,
        vigenciaDias: actual.vigenciaDias,
        fechaEmision: actual.fechaEmision,
        fechaVencimiento: actual.fechaVencimiento,
        motivoCambio: actual.motivoCambio,
        tienePdf: !!actual.pdfSha256,
        items: actual.items.map((i) => ({
          id: i.id,
          conceptoId: i.conceptoId,
          descripcion: i.descripcion,
          unidad: i.unidad,
          cantidad: i.cantidad.toString(),
          precioUnitario: i.precioUnitario.toString(),
          descuento: i.descuento.toString(),
          tratamientoId: i.tratamientoId,
          tratamiento: i.tratamientoSnapshot,
          base: i.base.toString(),
          aiu: i.aiu.toString(),
          baseGravable: i.baseGravable.toString(),
          iva: i.iva.toString(),
          total: i.total.toString(),
        })),
        totales: {
          subtotal: actual.subtotal.toString(),
          descuentos: actual.descuentos.toString(),
          aiu: actual.aiu.toString(),
          baseGravable: actual.baseGravable.toString(),
          iva: actual.iva.toString(),
          total: actual.total.toString(),
          detalle: actual.totalesJson,
        },
        envios: actual.envios,
        decision: actual.decision,
        enlacesActivos: actual.enlaces,
        ...(verCostos
          ? {
              costos: (actual.costos ?? []).map((c) => ({
                ...c,
                cantidad: c.cantidad.toString(),
                costoUnitario: c.costoUnitario.toString(),
                total: c.total.toString(),
              })),
              rentabilidad: {
                costoEstimado: dec(costoTotal),
                precioAntesImpuestos: precioAntesImpuestos.toString(),
                utilidadEstimada: dec(costoTotal ? precioAntesImpuestos.sub(costoTotal) : null),
                margenPct:
                  costoTotal && precioAntesImpuestos.greaterThan(0)
                    ? precioAntesImpuestos.sub(costoTotal).div(precioAntesImpuestos).mul(100).toDecimalPlaces(1).toString()
                    : null,
                nota: "El margen comercial no es el AIU: el AIU es tributario/contractual.",
              },
            }
          : {}),
      },
    };
  }

  /** PDF archivado de una versión emitida (nunca se regenera con datos nuevos). */
  async pdf(actor: ActorModulo, id: number, numero?: number) {
    const cotizacion = await this.exigir(actor, id);
    const version = await this.prisma.cotizacionVersion.findFirst({
      where: { cotizacionId: id, numero: numero ?? cotizacion.versionActual },
      select: { pdfBytes: true, numero: true },
    });
    if (!version?.pdfBytes) throw errorAplicacion(404, "Esa versión no tiene documento emitido.", "SIN_DOCUMENTO");
    return { bytes: Buffer.from(version.pdfBytes), nombre: `${cotizacion.codigo}_v${version.numero}.pdf` };
  }

  /** Vista previa del borrador (no se archiva). */
  async vistaPrevia(actor: ActorModulo, id: number) {
    const cotizacion = await this.exigir(actor, id);
    const linea = await this.prisma.lineaNegocio.findUniqueOrThrow({ where: { id: cotizacion.lineaId } });
    const version = await this.prisma.cotizacionVersion.findFirstOrThrow({
      where: { cotizacionId: id, numero: cotizacion.versionActual },
      include: { items: { orderBy: { orden: "asc" } } },
    });
    const cliente = await this.clientes.obtener(actor, cotizacion.clienteId);
    const bytes = await documentoCotizacion({
      codigo: cotizacion.codigo,
      linea: { codigo: linea.codigo, nombre: linea.nombre, colorPrincipal: linea.colorPrincipal, colorAcento: linea.colorAcento, logo: linea.logoBytes ? Buffer.from(linea.logoBytes) : null },
      version,
      cliente,
      borrador: version.estado === "BORRADOR",
    });
    return { bytes, nombre: `${cotizacion.codigo}_v${version.numero}_vista_previa.pdf` };
  }

  // ---------------------------------------------------------------- internos

  async exigir(actor: ActorModulo, id: number) {
    const cotizacion = await this.prisma.cotizacion.findFirst({ where: { id, empresaId: actor.empresaId } });
    if (!cotizacion) throw errorAplicacion(404, "Cotización no encontrada", "NO_ENCONTRADO");
    return cotizacion;
  }

  private async versionActual(cotizacionId: number, numero: number) {
    return this.prisma.cotizacionVersion.findFirstOrThrow({ where: { cotizacionId, numero } });
  }

  private async lineaPorCodigo(actor: ActorModulo, codigo: string) {
    const linea = await this.prisma.lineaNegocio.findUnique({ where: { empresaId_codigo: { empresaId: actor.empresaId, codigo } } });
    if (!linea || !linea.activo) throw errorAplicacion(404, `La línea ${codigo} no existe o está inactiva.`, "NO_ENCONTRADO");
    return linea;
  }

  private async exigirSolicitudAbierta(actor: ActorModulo, id: number) {
    const solicitud = await this.prisma.solicitudCotizacion.findFirst({ where: { id, empresaId: actor.empresaId } });
    if (!solicitud) throw errorAplicacion(404, "Solicitud no encontrada", "NO_ENCONTRADO");
    if (solicitud.estado === "DESCARTADA") throw errorAplicacion(409, "La solicitud fue descartada.", "ESTADO_INVALIDO");
  }

  private async calcular(actor: ActorModulo, items: ContenidoVersion["items"]) {
    const ids = [...new Set(items.map((i) => i.tratamientoId))];
    const tratamientos = await this.prisma.tratamientoTributario.findMany({ where: { id: { in: ids }, empresaId: actor.empresaId, activo: true } });
    if (tratamientos.length !== ids.length) throw errorAplicacion(400, "Hay conceptos con un tratamiento tributario inexistente o inactivo.", "TRIBUTARIO_INVALIDO");
    const porId = new Map(tratamientos.map((t) => [t.id, t]));
    const aCalculo = (t: (typeof tratamientos)[number]): TratamientoCalculo => ({
      id: t.id,
      codigo: t.codigo,
      nombre: t.nombre,
      modoAiu: t.modoAiu,
      administracionPct: t.administracionPct,
      imprevistosPct: t.imprevistosPct,
      utilidadPct: t.utilidadPct,
      baseIva: t.baseIva,
      tarifaIvaPct: t.tarifaIvaPct,
    });
    const resultado = calcularCotizacion(
      items.map((i) => ({
        descripcion: i.descripcion,
        cantidad: i.cantidad,
        precioUnitario: i.precioUnitario,
        descuento: i.descuento ?? 0,
        tratamiento: aCalculo(porId.get(i.tratamientoId)!),
      })),
    );
    return { resultado, tratamientos: items.map((i) => aCalculo(porId.get(i.tratamientoId)!)) };
  }

  private totales(calculo: Awaited<ReturnType<CotizacionService["calcular"]>>) {
    const r = calculo.resultado;
    return {
      subtotal: r.subtotal,
      descuentos: r.descuentos,
      aiu: r.aiu,
      baseGravable: r.baseGravable,
      iva: r.iva,
      total: r.total,
      totalesJson: totalesComoTexto(r) as unknown as Prisma.InputJsonValue,
    };
  }

  private async reescribirItems(
    tx: Tx,
    versionId: number,
    items: Array<{ conceptoId?: number | null; descripcion: string; unidad: string; cantidad: number | Prisma.Decimal; precioUnitario: number | Prisma.Decimal; descuento?: number | Prisma.Decimal | null; tratamientoId?: number | null }>,
    calculo: Awaited<ReturnType<CotizacionService["calcular"]>>,
  ) {
    await tx.cotizacionItem.deleteMany({ where: { versionId } });
    await tx.cotizacionItem.createMany({
      data: items.map((item, orden) => {
        const linea = calculo.resultado.lineas[orden];
        const t = calculo.tratamientos[orden];
        return {
          versionId,
          orden,
          conceptoId: item.conceptoId ?? null,
          descripcion: item.descripcion,
          unidad: item.unidad,
          cantidad: aDecimal(item.cantidad),
          precioUnitario: aDecimal(item.precioUnitario),
          descuento: linea.descuento,
          tratamientoId: t.id ?? null,
          tratamientoSnapshot: {
            ...t,
            administracionPct: String(t.administracionPct),
            imprevistosPct: String(t.imprevistosPct),
            utilidadPct: String(t.utilidadPct),
            tarifaIvaPct: String(t.tarifaIvaPct),
          } as Prisma.InputJsonValue,
          base: linea.base,
          aiu: linea.aiu,
          baseGravable: linea.baseGravable,
          iva: linea.iva,
          total: linea.total,
        };
      }),
    });
  }

  private async guardarVersion(
    tx: Tx,
    cotizacionId: number,
    numero: number,
    dto: ContenidoVersion,
    calculo: Awaited<ReturnType<CotizacionService["calcular"]>>,
    actorId: string,
    vigenciaPorDefecto: number,
    condicionesPorDefecto: string | null,
    nueva: boolean,
    versionId?: number,
  ) {
    const contenido = {
      titulo: dto.titulo,
      objeto: dto.objeto,
      alcance: dto.alcance,
      condiciones: dto.condiciones ?? (nueva ? condicionesPorDefecto : null),
      inclusiones: dto.inclusiones,
      exclusiones: dto.exclusiones,
      formaPago: dto.formaPago,
      tiempoEjecucion: dto.tiempoEjecucion,
      garantia: dto.garantia,
      observaciones: dto.observaciones,
      vigenciaDias: dto.vigenciaDias ?? vigenciaPorDefecto,
      ...this.totales(calculo),
    };
    const id = nueva
      ? (await tx.cotizacionVersion.create({ data: { cotizacionId, numero, creadaPorId: actorId, ...contenido }, select: { id: true } })).id
      : (await tx.cotizacionVersion.update({ where: { id: versionId! }, data: contenido, select: { id: true } })).id;
    await this.reescribirItems(tx, id, dto.items, calculo);
    if (dto.costos) {
      await tx.cotizacionCosto.deleteMany({ where: { versionId: id } });
      await tx.cotizacionCosto.createMany({
        data: dto.costos.map((c) => ({
          versionId: id,
          categoria: c.categoria,
          descripcion: c.descripcion,
          cantidad: c.cantidad,
          costoUnitario: c.costoUnitario,
          total: totalLinea(c.cantidad, c.costoUnitario),
          proveedorId: c.proveedorId ?? null,
        })),
      });
    }
  }

  private async cambiarEstadoSimple(actor: ActorModulo, id: number, desde: string[], hacia: "EN_REVISION", accion: string, descripcion: string) {
    const cotizacion = await this.exigir(actor, id);
    if (!desde.includes(cotizacion.estado)) throw errorAplicacion(409, "La cotización no está en un estado que permita esta acción.", "ESTADO_INVALIDO");
    await this.prisma.cotizacion.update({ where: { id }, data: { estado: hacia, version: { increment: 1 } } });
    await this.auditar(actor, "Cotizacion", id, accion, descripcion, { estado: cotizacion.estado }, { estado: hacia });
    return this.obtener(actor, id, false);
  }

  private auditar(actor: ActorModulo, entidad: string, id: number, accion: string, descripcion: string, antes: unknown, despues: unknown) {
    return this.auditoria.registrar({
      modulo: ModuloAuditoria.COMERCIAL,
      entidad,
      entidadId: id,
      accion,
      empresaId: actor.empresaId,
      actor: actorAuditoriaDe(actor),
      descripcion,
      datosAntes: antes ?? undefined,
      datosDespues: despues ?? undefined,
    });
  }
}

export type { ClienteVista };
