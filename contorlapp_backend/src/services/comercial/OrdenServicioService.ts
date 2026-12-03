// src/services/comercial/OrdenServicioService.ts
//
// Órdenes de servicio (docs/comercial.md):
//   cotización aprobada → borrador de orden (alcance copiado y protegido) →
//   programación (operarios de la base, actividades, recursos, conflictos) →
//   emisión (cada actividad es una Tarea con origen ORDEN_SERVICIO, en el
//   conjunto del cliente o en la sede técnica) → ejecución (cierre normal de
//   tareas) → verificación con evidencia → entrega y acta → cierre →
//   solicitud de facturación (número de factura externo).
// Reglas: una orden por cotización; reprogramar y cancelar exigen motivo y
// dejan historial; nada ejecutado se toca; una orden no ejecutada no se cierra.
import { Prisma, type PrismaClient } from "@prisma/client";
import type { z } from "zod";

import { errorAplicacion } from "../../aplicacion/contexto";
import { actorAuditoriaDe, type ActorModulo } from "../../controller/actorModulo";
import { ModuloAuditoria } from "../../model/Auditoria";
import type {
  CancelarOrdenDTO,
  CrearOrdenDTO,
  EntregaOrdenDTO,
  EstadoRecursoDTO,
  FiltroComercialDTO,
  ProgramarOrdenDTO,
  RecursoOrdenDTO,
  RegistrarFacturaDTO,
  ReprogramarOrdenDTO,
  VerificarOrdenDTO,
} from "../../model/Comercial";
import { subirArchivosModulo } from "../../utils/archivosModulo";
import { anioEmisionColombia, siguienteConsecutivo } from "../../utils/consecutivos";
import { ORIGENES_TAREA } from "../../utils/origenTarea";
import { convertirUnidad } from "../../utils/piscinas/dosificacion";
import { AuditoriaService } from "../AuditoriaService";
import { NotificacionService } from "../NotificacionService";
import { NovedadOperativaService } from "../NovedadOperativaService";
import { SedeTecnicaService } from "../SedeTecnicaService";
import { costosDeInsumos } from "../insumos/CostoInsumoService";
import { claveReserva, disponibilidad } from "../insumos/reservasInsumo";
import { tareaAplicada } from "../piscinas/lecturas";
import { ClienteComercialService } from "./ClienteComercialService";
import { documentoActa, documentoOrden, type OrdenDoc } from "./DocumentosComercialesPdf";

type Tx = Prisma.TransactionClient;

const ESTADOS_TAREA_ABIERTA = ["ASIGNADA", "EN_PROCESO", "PENDIENTE_REPROGRAMACION"] as const;
const ESTADOS_TAREA_CERRADA = ["COMPLETADA", "APROBADA", "PENDIENTE_APROBACION", "NO_COMPLETADA", "RECHAZADA"] as const;
const ESTADOS_PROGRAMABLES = ["BORRADOR", "PENDIENTE_PROGRAMACION", "PENDIENTE_MATERIALES"] as const;
const ESTADOS_EN_CURSO = ["PROGRAMADA", "PENDIENTE_MATERIALES", "CONFIRMADA", "EN_EJECUCION", "SUSPENDIDA"] as const;
const NOMBRE_UBICACION_SERVICIOS = "Servicios adicionales";
const NOMBRE_ELEMENTO_SERVICIO = "Servicio";

export type Conflicto = {
  operarioId: string;
  operario: string;
  tareaId: number;
  descripcion: string;
  inicio: Date;
  fin: Date;
  actividad: string;
};

export class OrdenServicioService {
  private auditoria: AuditoriaService;
  private clientes: ClienteComercialService;

  constructor(private prisma: PrismaClient) {
    this.auditoria = new AuditoriaService(prisma);
    this.clientes = new ClienteComercialService(prisma);
  }

  async crear(actor: ActorModulo, dto: z.infer<typeof CrearOrdenDTO>) {
    const cotizacion = await this.prisma.cotizacion.findFirst({
      where: { id: dto.cotizacionId, empresaId: actor.empresaId },
      include: { orden: { select: { id: true, codigo: true } }, linea: true },
    });
    if (!cotizacion) throw errorAplicacion(404, "Cotización no encontrada", "NO_ENCONTRADO");
    if (cotizacion.estado !== "APROBADA") throw errorAplicacion(409, "Solo una cotización aprobada genera orden de servicio.", "COTIZACION_NO_APROBADA");
    if (cotizacion.orden) throw errorAplicacion(409, `Esta cotización ya tiene la orden ${cotizacion.orden.codigo}.`, "ORDEN_DUPLICADA");
    const version = await this.prisma.cotizacionVersion.findFirstOrThrow({
      where: { cotizacionId: cotizacion.id, numero: cotizacion.versionActual, estado: "APROBADA" },
      include: { items: { orderBy: { orden: "asc" } }, decision: true },
    });
    const cliente = await this.clientes.obtener(actor, cotizacion.clienteId);
    const direccion = dto.direccionServicio ?? cliente.direccion ?? null;

    const creada = await this.prisma
      .$transaction(async (tx) => {
        const sitio = await this.resolverSitio(tx, actor, cliente, direccion);
        const anio = anioEmisionColombia();
        const { numero, codigo } = await siguienteConsecutivo(tx, { empresaId: actor.empresaId, tipoDocumento: "OS", serie: cotizacion.linea.codigo, anio });
        const orden = await tx.ordenServicio.create({
          data: {
            empresaId: actor.empresaId,
            lineaId: cotizacion.lineaId,
            codigo,
            numero,
            anio,
            cotizacionId: cotizacion.id,
            versionAprobadaId: version.id,
            clienteId: cotizacion.clienteId,
            conjuntoId: sitio.conjuntoId,
            ubicacionId: sitio.ubicacionId,
            elementoId: sitio.elementoId,
            direccionServicio: direccion,
            estado: "PENDIENTE_PROGRAMACION",
            alcanceSnapshot: {
              titulo: version.titulo,
              objeto: version.objeto,
              alcance: version.alcance,
              condiciones: version.condiciones,
              inclusiones: version.inclusiones,
              exclusiones: version.exclusiones,
              items: version.items.map((i) => ({ descripcion: i.descripcion, unidad: i.unidad, cantidad: i.cantidad.toString() })),
              aprobacion: version.decision
                ? { nombre: version.decision.nombre, medio: version.decision.medio, fecha: version.decision.fecha, canal: version.decision.canal }
                : null,
              total: version.total.toString(),
            } as Prisma.InputJsonValue,
            creadoPorId: actor.id,
          },
        });
        await this.evento(tx, orden.id, actor, "CREAR", null, null, { codigo, cotizacion: cotizacion.codigo });
        return orden;
      })
      .catch((error) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw errorAplicacion(409, "Esta cotización ya tiene orden de servicio.", "ORDEN_DUPLICADA");
        }
        throw error;
      });
    await this.auditar(actor, creada.id, "CREAR", `Orden ${creada.codigo} desde ${cotizacion.codigo}`);
    return this.obtener(actor, creada.id);
  }

  /** Cotizaciones aprobadas que aún no tienen orden (el atajo del prototipo). */
  async aprobadasSinOrden(actor: ActorModulo) {
    const cotizaciones = await this.prisma.cotizacion.findMany({
      where: { empresaId: actor.empresaId, estado: "APROBADA", orden: null },
      include: { cliente: { select: { nombre: true, conjunto: { select: { nombre: true } } } }, versiones: { where: { estado: "APROBADA" }, take: 1 } },
      orderBy: { actualizadoEn: "desc" },
    });
    return cotizaciones.map((c) => ({
      id: c.id,
      codigo: c.codigo,
      cliente: c.cliente.conjunto?.nombre ?? c.cliente.nombre,
      titulo: c.versiones[0]?.titulo ?? "",
      total: c.versiones[0]?.total.toString() ?? "0",
    }));
  }

  async programar(actor: ActorModulo, id: number, dto: z.infer<typeof ProgramarOrdenDTO>) {
    const orden = await this.exigir(actor, id);
    if (!(ESTADOS_PROGRAMABLES as readonly string[]).includes(orden.estado)) {
      throw errorAplicacion(409, "La orden ya fue emitida: use reprogramar (con motivo).", "YA_EMITIDA");
    }
    await this.validarPersonasYSitio(actor, orden, dto);
    await this.prisma.$transaction(async (tx) => {
      await this.guardarProgramacion(tx, orden, dto);
      await this.evento(tx, id, actor, "PROGRAMAR", null, null, resumenProgramacion(dto));
    });
    return { ...(await this.obtener(actor, id)), conflictos: await this.conflictos(id) };
  }

  /** Emite: crea las tareas de las actividades planeadas (idempotente). */
  async emitir(actor: ActorModulo, id: number, aceptarConflictos: boolean) {
    const orden = await this.exigir(actor, id);
    if (!(ESTADOS_PROGRAMABLES as readonly string[]).includes(orden.estado) && orden.estado !== "PROGRAMADA") {
      throw errorAplicacion(409, "La orden no está en programación.", "ESTADO_INVALIDO");
    }
    const actividades = await this.prisma.ordenServicioActividad.findMany({ where: { ordenId: id, estado: "PLANEADA" }, orderBy: { posicion: "asc" } });
    const totalActividades = await this.prisma.ordenServicioActividad.count({ where: { ordenId: id, estado: { not: "CANCELADA" } } });
    if (!totalActividades) throw errorAplicacion(400, "Defina las actividades antes de emitir.", "SIN_ACTIVIDADES");
    if (!orden.operariosIds.length || !orden.fechaInicio) throw errorAplicacion(400, "Programe fechas y trabajadores antes de emitir.", "SIN_PROGRAMACION");
    if (!orden.ubicacionId || !orden.elementoId) throw errorAplicacion(400, "Indique el lugar del servicio.", "SIN_LUGAR");
    const faltantes = await this.prisma.ordenServicioRecurso.count({ where: { ordenId: id, estado: "FALTANTE" } });
    if (faltantes) throw errorAplicacion(409, "Hay recursos faltantes: resuélvalos antes de emitir.", "RECURSOS_FALTANTES");
    const conflictos = await this.conflictos(id);
    if (conflictos.length && !aceptarConflictos) {
      throw Object.assign(
        errorAplicacion(409, `Hay ${conflictos.length} cruce(s) de horario con otras actividades de los trabajadores.`, "CONFLICTO_HORARIO"),
        { detalles: conflictos },
      );
    }
    const materialesPendientes = await this.prisma.ordenServicioRecurso.count({
      where: { ordenId: id, tipo: "MATERIAL", estado: "REQUERIDO" },
    });

    const creadas: Array<{ tareaId: number; descripcion: string }> = [];
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`orden-servicio:${id}`})::bigint)`;
      for (const actividad of actividades) {
        const vigente = await tx.ordenServicioActividad.findUniqueOrThrow({ where: { id: actividad.id } });
        if (vigente.tareaId) continue;
        const tareaId = await this.crearTarea(tx, orden, actividad);
        await tx.ordenServicioActividad.update({ where: { id: actividad.id }, data: { tareaId, estado: "PROGRAMADA" } });
        creadas.push({ tareaId, descripcion: actividad.descripcion });
      }
      await tx.ordenServicio.update({
        where: { id },
        data: { estado: materialesPendientes ? "PENDIENTE_MATERIALES" : "PROGRAMADA", emitidaEn: orden.emitidaEn ?? new Date(), version: { increment: 1 } },
      });
      await this.evento(tx, id, actor, "EMITIR", conflictos.length ? `Emitida aceptando ${conflictos.length} cruce(s) de horario` : null, null, {
        tareas: creadas.map((c) => c.tareaId),
        materialesPendientes,
      });
    });
    await this.notificarTareas(orden, actor, creadas);
    await this.auditar(actor, id, "EMITIR", `Orden ${orden.codigo} emitida con ${creadas.length} actividad(es)`);
    return this.obtener(actor, id);
  }

  async reprogramar(actor: ActorModulo, id: number, dto: z.infer<typeof ReprogramarOrdenDTO>) {
    const orden = await this.exigir(actor, id);
    if (!(ESTADOS_EN_CURSO as readonly string[]).includes(orden.estado)) {
      throw errorAplicacion(409, "Solo se reprograma una orden emitida que no esté cerrada, ejecutada o cancelada.", "ESTADO_INVALIDO");
    }
    if (orden.version !== dto.version) throw errorAplicacion(409, "Otra persona cambió esta orden. Recárguela.", "VERSION_DESACTUALIZADA");
    await this.validarPersonasYSitio(actor, orden, dto);
    const antes = await this.instantanea(id);
    const nuevas: Array<{ tareaId: number; descripcion: string }> = [];
    const afectadas: number[] = [];

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`orden-servicio:${id}`})::bigint)`;
      const cambio = await tx.ordenServicio.updateMany({
        where: { id, version: dto.version },
        data: {
          fechaInicio: dto.fechaInicio,
          fechaFin: dto.fechaFin,
          operariosIds: dto.operariosIds,
          responsableOperarioId: dto.responsableOperarioId ?? null,
          supervisorId: dto.supervisorId ?? null,
          instruccionesSeguridad: dto.instruccionesSeguridad,
          evidenciasRequeridas: dto.evidenciasRequeridas,
          instruccionesAcceso: dto.instruccionesAcceso,
          observaciones: dto.observaciones,
          version: { increment: 1 },
        },
      });
      if (cambio.count !== 1) throw errorAplicacion(409, "Otra persona cambió esta orden. Recárguela.", "VERSION_DESACTUALIZADA");
      const actual = await tx.ordenServicio.findUniqueOrThrow({ where: { id } });
      const existentes = await tx.ordenServicioActividad.findMany({ where: { ordenId: id }, include: { tarea: { select: { estado: true } } } });
      const idsEnviados = new Set(dto.actividades.filter((a) => a.id).map((a) => a.id!));

      for (const existente of existentes) {
        if (existente.estado === "CANCELADA" || idsEnviados.has(existente.id)) continue;
        // Actividad retirada: si su tarea no se ha ejecutado, queda sin hacer.
        if (existente.tareaId && existente.tarea && (ESTADOS_TAREA_ABIERTA as readonly string[]).includes(existente.tarea.estado)) {
          if (existente.tarea.estado === "EN_PROCESO") {
            throw errorAplicacion(409, `"${existente.descripcion}" ya está en ejecución: no se puede retirar.`, "ACTIVIDAD_EN_EJECUCION");
          }
          await tx.tarea.update({
            where: { id: existente.tareaId },
            data: { estado: "NO_COMPLETADA", observaciones: `Retirada al reprogramar la orden ${orden.codigo}: ${dto.motivo}`, finalizadaPorRol: "SISTEMA" },
          });
          afectadas.push(existente.tareaId);
        }
        await tx.ordenServicioActividad.update({ where: { id: existente.id }, data: { estado: "CANCELADA" } });
      }

      for (const [posicion, a] of dto.actividades.entries()) {
        const existente = a.id ? existentes.find((e) => e.id === a.id) : undefined;
        if (a.id && !existente) throw errorAplicacion(400, "Una actividad no pertenece a esta orden.", "ACTIVIDAD_INVALIDA");
        if (existente) {
          if (existente.tareaId && existente.tarea && !(ESTADOS_TAREA_ABIERTA as readonly string[]).includes(existente.tarea.estado)) {
            continue; // ya ejecutada: no se toca
          }
          await tx.ordenServicioActividad.update({
            where: { id: existente.id },
            data: { posicion, descripcion: a.descripcion, fechaInicio: a.fechaInicio, fechaFin: a.fechaFin, duracionMinutos: a.duracionMinutos },
          });
          if (existente.tareaId) {
            await tx.tarea.update({
              where: { id: existente.tareaId },
              data: {
                descripcion: `[${orden.codigo}] ${a.descripcion}`,
                fechaInicio: a.fechaInicio,
                fechaFin: a.fechaFin,
                duracionMinutos: a.duracionMinutos,
                supervisorId: dto.supervisorId ?? null,
                reprogramada: true,
                reprogramadaEn: new Date(),
                reprogramadaMotivo: dto.motivo,
                operarios: { set: dto.operariosIds.map((operarioId) => ({ id: operarioId })) },
              },
            });
            afectadas.push(existente.tareaId);
          }
        } else {
          const nueva = await tx.ordenServicioActividad.create({
            data: { ordenId: id, posicion, descripcion: a.descripcion, fechaInicio: a.fechaInicio, fechaFin: a.fechaFin, duracionMinutos: a.duracionMinutos },
          });
          const tareaId = await this.crearTarea(tx, actual, nueva);
          await tx.ordenServicioActividad.update({ where: { id: nueva.id }, data: { tareaId, estado: "PROGRAMADA" } });
          nuevas.push({ tareaId, descripcion: a.descripcion });
        }
      }
      await this.evento(tx, id, actor, "REPROGRAMAR", dto.motivo, antes, { ...resumenProgramacion(dto), tareasAfectadas: afectadas, tareasNuevas: nuevas.map((n) => n.tareaId) }, dto.notificadoCliente);
    });
    await this.notificarTareas(orden, actor, nuevas);
    await this.auditar(actor, id, "REPROGRAMAR", `${orden.codigo}: ${dto.motivo}`);
    return { ...(await this.obtener(actor, id)), conflictos: await this.conflictos(id) };
  }

  async suspender(actor: ActorModulo, id: number, motivo: string) {
    const orden = await this.exigir(actor, id);
    if (!["PROGRAMADA", "PENDIENTE_MATERIALES", "CONFIRMADA", "EN_EJECUCION"].includes(orden.estado)) {
      throw errorAplicacion(409, "La orden no se puede suspender en su estado actual.", "ESTADO_INVALIDO");
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.ordenServicio.update({ where: { id }, data: { estado: "SUSPENDIDA", version: { increment: 1 } } });
      await this.evento(tx, id, actor, "SUSPENDER", motivo, { estado: orden.estado }, { estado: "SUSPENDIDA" });
    });
    return this.obtener(actor, id);
  }

  async reanudar(actor: ActorModulo, id: number, motivo: string) {
    const orden = await this.exigir(actor, id);
    if (orden.estado !== "SUSPENDIDA") throw errorAplicacion(409, "La orden no está suspendida.", "ESTADO_INVALIDO");
    await this.prisma.$transaction(async (tx) => {
      await tx.ordenServicio.update({ where: { id }, data: { estado: "PROGRAMADA", version: { increment: 1 } } });
      await this.evento(tx, id, actor, "REANUDAR", motivo, { estado: "SUSPENDIDA" }, { estado: "PROGRAMADA" });
    });
    return this.obtener(actor, id);
  }

  async cancelar(actor: ActorModulo, id: number, dto: z.infer<typeof CancelarOrdenDTO>) {
    const orden = await this.exigir(actor, id);
    if (["CERRADA", "CANCELADA", "ENTREGADA", "EJECUTADA"].includes(orden.estado)) {
      throw errorAplicacion(409, "Esta orden ya no se puede cancelar.", "ESTADO_INVALIDO");
    }
    const afectadas: number[] = [];
    await this.prisma.$transaction(async (tx) => {
      const actividades = await tx.ordenServicioActividad.findMany({ where: { ordenId: id }, include: { tarea: { select: { id: true, estado: true } } } });
      for (const a of actividades) {
        if (a.tarea && ["ASIGNADA", "PENDIENTE_REPROGRAMACION"].includes(a.tarea.estado)) {
          await tx.tarea.update({
            where: { id: a.tarea.id },
            data: { estado: "NO_COMPLETADA", observaciones: `Orden ${orden.codigo} cancelada: ${dto.motivo}`, finalizadaPorRol: "SISTEMA" },
          });
          afectadas.push(a.tarea.id);
        }
        if (a.estado !== "CANCELADA" && (!a.tarea || a.tarea.estado !== "EN_PROCESO")) {
          await tx.ordenServicioActividad.update({ where: { id: a.id }, data: { estado: "CANCELADA" } });
        }
      }
      const recursos = await tx.ordenServicioRecurso.updateMany({
        where: { ordenId: id, estado: { in: ["REQUERIDO", "RESERVADO", "FALTANTE"] } },
        data: { estado: "CANCELADO" },
      });
      await tx.ordenServicio.update({ where: { id }, data: { estado: "CANCELADA", canceladaMotivo: dto.motivo, version: { increment: 1 } } });
      await this.evento(
        tx,
        id,
        actor,
        "CANCELAR",
        dto.motivo,
        { estado: orden.estado },
        { estado: "CANCELADA", tareasAfectadas: afectadas, recursosLiberados: recursos.count, costosIncurridos: dto.costosIncurridos ?? null },
        dto.notificadoCliente,
      );
    });
    await this.auditar(actor, id, "CANCELAR", `${orden.codigo}: ${dto.motivo}`);
    return this.obtener(actor, id);
  }

  async verificar(actor: ActorModulo, id: number, dto: z.infer<typeof VerificarOrdenDTO>) {
    const orden = await this.sincronizarEstado(await this.exigir(actor, id));
    if (orden.estado !== "PENDIENTE_VERIFICACION") {
      throw errorAplicacion(409, "La orden aún tiene actividades sin ejecutar.", "EJECUCION_PENDIENTE");
    }
    const tareas = await this.tareasDeOrden(id);
    const conEvidencia = tareas.filter((t) => t.evidencias.length > 0).length;
    if (dto.aprobado && !conEvidencia) {
      throw errorAplicacion(409, "No hay evidencias en las actividades: no se puede verificar sin evidencia.", "SIN_EVIDENCIA");
    }
    await this.prisma.$transaction(async (tx) => {
      if (dto.aprobado) {
        await tx.ordenServicioEntrega.upsert({
          where: { ordenId: id },
          create: { ordenId: id, conceptoSupervision: dto.conceptoSupervision, verificadoPorId: actor.id, observaciones: dto.observaciones },
          update: { conceptoSupervision: dto.conceptoSupervision, verificadoPorId: actor.id, verificadoEn: new Date(), observaciones: dto.observaciones },
        });
        await tx.ordenServicio.update({ where: { id }, data: { estado: "EJECUTADA", version: { increment: 1 } } });
      } else {
        // Correcciones: vuelve a programación para agregar las actividades que falten.
        await tx.ordenServicio.update({ where: { id }, data: { estado: "PROGRAMADA", version: { increment: 1 } } });
      }
      await this.evento(tx, id, actor, dto.aprobado ? "VERIFICAR" : "SOLICITAR_CORRECCIONES", dto.conceptoSupervision, null, { aprobado: dto.aprobado });
    });
    await this.auditar(actor, id, dto.aprobado ? "VERIFICAR" : "SOLICITAR_CORRECCIONES", dto.conceptoSupervision);
    return this.obtener(actor, id);
  }

  async registrarEntrega(actor: ActorModulo, id: number, dto: z.infer<typeof EntregaOrdenDTO>, archivos: Express.Multer.File[] = []) {
    const orden = await this.exigir(actor, id);
    if (orden.estado !== "EJECUTADA") throw errorAplicacion(409, "Primero el supervisor debe verificar la ejecución.", "SIN_VERIFICAR");
    const entrega = await this.prisma.ordenServicioEntrega.findUniqueOrThrow({ where: { ordenId: id } });
    const evidencias = archivos.length
      ? await subirArchivosModulo({ archivos, conjuntoNit: orden.conjuntoId, actor, subcarpeta: "Comercial - entregas" })
      : [];
    const datosOrden = await this.datosDocumento(actor, id);
    const tareas = await this.tareasDeOrden(id);
    const verificador = await this.prisma.usuario.findUnique({ where: { id: entrega.verificadoPorId }, select: { nombre: true } });
    const acta = await documentoActa({
      orden: datosOrden,
      conceptoSupervision: entrega.conceptoSupervision,
      verificadoPor: verificador?.nombre ?? entrega.verificadoPorId,
      verificadoEn: entrega.verificadoEn,
      aceptadaPorCliente: dto.aceptadaPorCliente,
      nombreRecibe: dto.nombreRecibe,
      medioAceptacion: dto.medioAceptacion,
      observaciones: dto.observaciones,
      evidencias: tareas.reduce((a, t) => a + t.evidencias.length, 0),
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.ordenServicioEntrega.update({
        where: { ordenId: id },
        data: {
          aceptadaPorCliente: dto.aceptadaPorCliente,
          nombreRecibe: dto.nombreRecibe,
          medioAceptacion: dto.medioAceptacion,
          aceptadaEn: dto.aceptadaPorCliente ? new Date() : null,
          evidencias: [...entrega.evidencias, ...evidencias],
          observaciones: [entrega.observaciones, dto.observaciones].filter(Boolean).join("\n") || null,
          actaPdfBytes: acta,
        },
      });
      await tx.ordenServicio.update({ where: { id }, data: { estado: "ENTREGADA", version: { increment: 1 } } });
      await this.evento(tx, id, actor, "ENTREGAR", dto.observaciones, null, { aceptadaPorCliente: dto.aceptadaPorCliente, nombreRecibe: dto.nombreRecibe });
    });
    await this.auditar(actor, id, "ENTREGAR", `${orden.codigo} entregada${dto.aceptadaPorCliente ? ` y aceptada por ${dto.nombreRecibe}` : ""}`);
    return this.obtener(actor, id);
  }

  async cerrar(actor: ActorModulo, id: number) {
    const orden = await this.exigir(actor, id);
    if (!["EJECUTADA", "ENTREGADA"].includes(orden.estado)) {
      throw errorAplicacion(409, "Solo se cierra una orden ejecutada y verificada.", "NO_EJECUTADA");
    }
    const origen = await this.prisma.cotizacion.findUnique({
      where: { id: orden.cotizacionId },
      select: { solicitud: { select: { novedadId: true } } },
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.ordenServicio.update({ where: { id }, data: { estado: "CERRADA", cerradaEn: new Date(), version: { increment: 1 } } });
      await this.evento(tx, id, actor, "CERRAR", null, { estado: orden.estado }, { estado: "CERRADA" });
      // Integración: la novedad que originó la cotización queda atendida.
      if (origen?.solicitud?.novedadId) {
        await NovedadOperativaService.resolverPorOrdenCerrada(tx, origen.solicitud.novedadId, orden.codigo, actor.id);
      }
    });
    await this.auditar(actor, id, "CERRAR", `${orden.codigo} cerrada`);
    return this.obtener(actor, id);
  }

  async solicitarFacturacion(actor: ActorModulo, id: number, observaciones: string | null) {
    const orden = await this.exigir(actor, id);
    if (!["EJECUTADA", "ENTREGADA", "CERRADA"].includes(orden.estado)) {
      throw errorAplicacion(409, "Se factura una orden ejecutada y verificada.", "NO_EJECUTADA");
    }
    const version = await this.prisma.cotizacionVersion.findUniqueOrThrow({ where: { id: orden.versionAprobadaId }, select: { total: true } });
    try {
      await this.prisma.solicitudFacturacion.create({
        data: { empresaId: actor.empresaId, ordenId: id, valor: version.total, solicitadaPorId: actor.id, observaciones },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw errorAplicacion(409, "La orden ya tiene solicitud de facturación.", "FACTURACION_DUPLICADA");
      }
      throw error;
    }
    await this.auditar(actor, id, "SOLICITAR_FACTURACION", `${orden.codigo}: facturar ${version.total.toString()}`);
    return this.obtener(actor, id);
  }

  async registrarFactura(actor: ActorModulo, solicitudId: number, dto: z.infer<typeof RegistrarFacturaDTO>) {
    const solicitud = await this.prisma.solicitudFacturacion.findFirst({ where: { id: solicitudId, empresaId: actor.empresaId } });
    if (!solicitud) throw errorAplicacion(404, "Solicitud de facturación no encontrada", "NO_ENCONTRADO");
    if (solicitud.estado === "FACTURADA" || solicitud.estado === "ANULADA") throw errorAplicacion(409, "La solicitud ya está cerrada.", "ESTADO_INVALIDO");
    const actualizada = await this.prisma.solicitudFacturacion.update({
      where: { id: solicitudId },
      data: {
        estado: "FACTURADA",
        numeroFacturaExterna: dto.numeroFacturaExterna,
        sistemaExterno: dto.sistemaExterno,
        fechaFactura: dto.fechaFactura,
        observaciones: [solicitud.observaciones, dto.observaciones].filter(Boolean).join("\n") || null,
      },
    });
    await this.auditar(actor, solicitud.ordenId, "REGISTRAR_FACTURA", `Factura ${dto.numeroFacturaExterna} (${dto.sistemaExterno})`);
    return { ...actualizada, valor: actualizada.valor.toString() };
  }

  async listarFacturacion(actor: ActorModulo, estado?: string) {
    const filas = await this.prisma.solicitudFacturacion.findMany({
      where: { empresaId: actor.empresaId, ...(estado ? { estado: estado as never } : {}) },
      include: { orden: { select: { codigo: true, cotizacion: { select: { codigo: true } }, cliente: { select: { nombre: true, conjunto: { select: { nombre: true } } } } } } },
      orderBy: { creadoEn: "desc" },
    });
    return filas.map((f) => ({
      ...f,
      valor: f.valor.toString(),
      orden: { codigo: f.orden.codigo, cotizacion: f.orden.cotizacion.codigo, cliente: f.orden.cliente.conjunto?.nombre ?? f.orden.cliente.nombre },
    }));
  }

  // ------------------------------------------------------------- recursos

  async agregarRecurso(actor: ActorModulo, id: number, dto: z.infer<typeof RecursoOrdenDTO>) {
    const orden = await this.exigir(actor, id);
    if (["CERRADA", "CANCELADA"].includes(orden.estado)) throw errorAplicacion(409, "La orden está cerrada.", "ESTADO_INVALIDO");
    await this.validarRecurso(actor, dto);
    const datos = { ...dto };
    if (dto.insumoId) {
      // Con insumo del inventario: misma unidad del insumo (para reservar y
      // descontar sin conversiones) y costo estimado desde su costo unitario.
      const insumo = await this.prisma.insumo.findFirstOrThrow({ where: { id: dto.insumoId }, select: { unidad: true } });
      if (dto.unidad.trim().toLowerCase() !== insumo.unidad.trim().toLowerCase()) {
        const convertida = convertirUnidad(dto.cantidad, dto.unidad, insumo.unidad);
        if (!convertida) {
          throw errorAplicacion(400, `La unidad no corresponde al insumo: se maneja en ${insumo.unidad}.`, "UNIDAD_INVALIDA");
        }
        datos.cantidad = convertida.toNumber();
        datos.unidad = insumo.unidad;
      }
      if (datos.costoEstimado === undefined || datos.costoEstimado === null) {
        const costo = (await costosDeInsumos(this.prisma, actor.empresaId, [dto.insumoId])).get(dto.insumoId);
        if (costo) datos.costoEstimado = costo.mul(datos.cantidad).toDecimalPlaces(2).toNumber();
      }
    }
    const recurso = await this.prisma.ordenServicioRecurso.create({ data: { ...datos, ordenId: id } });
    await this.evento(this.prisma, id, actor, "AGREGAR_RECURSO", null, null, { tipo: dto.tipo, descripcion: dto.descripcion, cantidad: dto.cantidad });
    return recurso;
  }

  async cambiarEstadoRecurso(actor: ActorModulo, id: number, recursoId: number, dto: z.infer<typeof EstadoRecursoDTO>) {
    const orden = await this.exigir(actor, id);
    const recurso = await this.prisma.ordenServicioRecurso.findFirst({ where: { id: recursoId, ordenId: id } });
    if (!recurso) throw errorAplicacion(404, "Recurso no encontrado", "NO_ENCONTRADO");
    // Consumido sin costo real: se calcula con el costo unitario del insumo.
    let costoReal = dto.costoReal;
    if (dto.estado === "CONSUMIDO" && costoReal === undefined && recurso.costoReal === null && recurso.insumoId) {
      const costo = (await costosDeInsumos(this.prisma, actor.empresaId, [recurso.insumoId])).get(recurso.insumoId);
      if (costo) costoReal = costo.mul(recurso.cantidad).toDecimalPlaces(2).toNumber();
    }
    await this.prisma.$transaction(async (tx) => {
      if (dto.estado === "RESERVADO" && recurso.estado !== "RESERVADO" && recurso.insumoId) {
        // Reservar exige existencias libres en el inventario del conjunto; el
        // candado evita que dos órdenes reserven el mismo stock a la vez.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`reserva-insumo:${orden.conjuntoId}:${recurso.insumoId}`})::bigint)`;
        const clave = claveReserva(orden.conjuntoId, recurso.insumoId);
        const libre = (
          await disponibilidad(tx, actor.empresaId, [{ conjuntoId: orden.conjuntoId, insumoId: recurso.insumoId }], { excluirRecursoId: recurso.id })
        ).get(clave)!;
        if (libre.disponible.lessThan(recurso.cantidad)) {
          throw errorAplicacion(
            409,
            `Solo hay ${libre.disponible.greaterThan(0) ? libre.disponible.toString() : "0"} ${recurso.unidad} disponibles en el inventario del lugar del servicio ` +
              `(${libre.existencias.toString()} en existencia, ${libre.reservado.toString()} ya reservados). Márquelo como faltante o pida el insumo.`,
            "INSUMO_INSUFICIENTE",
          );
        }
      }
      await tx.ordenServicioRecurso.update({
        where: { id: recursoId },
        data: {
          estado: dto.estado,
          ...(costoReal !== undefined ? { costoReal } : {}),
          observaciones: dto.observaciones ?? recurso.observaciones,
        },
      });
      await this.evento(tx, id, actor, "RECURSO_" + dto.estado, dto.observaciones, { estado: recurso.estado }, { recursoId, estado: dto.estado });
      if (orden.estado === "PENDIENTE_MATERIALES") {
        const pendientes = await tx.ordenServicioRecurso.count({ where: { ordenId: id, tipo: "MATERIAL", estado: { in: ["REQUERIDO", "FALTANTE"] } } });
        if (!pendientes) await tx.ordenServicio.update({ where: { id }, data: { estado: "PROGRAMADA" } });
      }
    });
    return this.obtener(actor, id);
  }

  // --------------------------------------------------------------- lectura

  async listar(actor: ActorModulo, filtros: z.infer<typeof FiltroComercialDTO>) {
    const ordenes = await this.prisma.ordenServicio.findMany({
      where: {
        empresaId: actor.empresaId,
        ...(filtros.estado ? { estado: filtros.estado as never } : {}),
        ...(filtros.lineaCodigo ? { linea: { codigo: filtros.lineaCodigo } } : {}),
        ...(filtros.clienteId ? { clienteId: filtros.clienteId } : {}),
        ...(filtros.buscar ? { OR: [{ codigo: { contains: filtros.buscar, mode: "insensitive" } }, { cotizacion: { codigo: { contains: filtros.buscar, mode: "insensitive" } } }] } : {}),
      },
      include: {
        linea: { select: { codigo: true } },
        cotizacion: { select: { codigo: true } },
        cliente: { select: { nombre: true, conjunto: { select: { nombre: true } } } },
        facturacion: { select: { estado: true } },
      },
      orderBy: { creadoEn: "desc" },
      take: 500,
    });
    return ordenes.map((o) => ({
      id: o.id,
      codigo: o.codigo,
      linea: o.linea.codigo,
      cotizacion: o.cotizacion.codigo,
      cliente: o.cliente.conjunto?.nombre ?? o.cliente.nombre,
      titulo: (o.alcanceSnapshot as { titulo?: string })?.titulo ?? "",
      estado: o.estado,
      fechaInicio: o.fechaInicio,
      fechaFin: o.fechaFin,
      facturacion: o.facturacion?.estado ?? null,
    }));
  }

  async obtener(actor: ActorModulo, id: number) {
    const orden = await this.sincronizarEstado(await this.exigir(actor, id));
    const [completa, conflictos] = await Promise.all([
      this.prisma.ordenServicio.findUniqueOrThrow({
        where: { id },
        include: {
          linea: { select: { codigo: true, nombre: true } },
          cotizacion: { select: { id: true, codigo: true } },
          versionAprobada: { select: { numero: true, total: true } },
          conjunto: { select: { nit: true, nombre: true, esSedeTecnica: true } },
          ubicacion: { select: { id: true, nombre: true } },
          actividades: { orderBy: { posicion: "asc" }, include: { tarea: { select: { id: true, estado: true, evidencias: true, fechaFinalizarTarea: true } } } },
          recursos: { include: { proveedor: { select: { nombre: true } } }, orderBy: { id: "asc" } },
          eventos: { orderBy: { creadoEn: "desc" }, take: 100 },
          entrega: { select: { conceptoSupervision: true, verificadoPorId: true, verificadoEn: true, aceptadaPorCliente: true, nombreRecibe: true, medioAceptacion: true, aceptadaEn: true, evidencias: true, observaciones: true, actaPdfBytes: false } },
          facturacion: true,
        },
      }),
      ["CERRADA", "CANCELADA", "EJECUTADA", "ENTREGADA"].includes(orden.estado) ? Promise.resolve([]) : this.conflictos(id),
    ]);
    const cliente = await this.clientes.obtener(actor, completa.clienteId);
    const nombres = await this.nombresUsuarios([...completa.operariosIds, completa.supervisorId, completa.responsableOperarioId].filter((x): x is string => !!x));
    const costoReal = completa.recursos.reduce((a, r) => a.add(r.costoReal ?? 0), new Prisma.Decimal(0));
    return {
      ...completa,
      cliente,
      versionAprobada: { numero: completa.versionAprobada.numero, total: completa.versionAprobada.total.toString() },
      operarios: completa.operariosIds.map((oid) => ({ id: oid, nombre: nombres.get(oid) ?? oid })),
      supervisorNombre: completa.supervisorId ? nombres.get(completa.supervisorId) ?? null : null,
      recursos: completa.recursos.map((r) => ({
        ...r,
        cantidad: r.cantidad.toString(),
        costoEstimado: r.costoEstimado?.toString() ?? null,
        costoReal: r.costoReal?.toString() ?? null,
        proveedor: r.proveedor?.nombre ?? null,
      })),
      costoRealRecursos: costoReal.toString(),
      facturacion: completa.facturacion ? { ...completa.facturacion, valor: completa.facturacion.valor.toString() } : null,
      conflictos,
    };
  }

  async documento(actor: ActorModulo, id: number, tipo: "INTERNA" | "CLIENTE" | "ACTA") {
    const orden = await this.exigir(actor, id);
    if (tipo === "ACTA") {
      const entrega = await this.prisma.ordenServicioEntrega.findUnique({ where: { ordenId: id }, select: { actaPdfBytes: true } });
      if (!entrega?.actaPdfBytes) throw errorAplicacion(404, "La orden aún no tiene acta de entrega.", "SIN_DOCUMENTO");
      return { bytes: Buffer.from(entrega.actaPdfBytes), nombre: `${orden.codigo}_acta.pdf` };
    }
    const bytes = await documentoOrden(await this.datosDocumento(actor, id), tipo);
    return { bytes, nombre: `${orden.codigo}_${tipo === "INTERNA" ? "orden_interna" : "confirmacion_cliente"}.pdf` };
  }

  /** Cruces de horario de los trabajadores con otras tareas abiertas. */
  async conflictos(id: number): Promise<Conflicto[]> {
    const orden = await this.prisma.ordenServicio.findUniqueOrThrow({ where: { id }, select: { operariosIds: true } });
    if (!orden.operariosIds.length) return [];
    const actividades = await this.prisma.ordenServicioActividad.findMany({ where: { ordenId: id, estado: { not: "CANCELADA" } } });
    const nombres = await this.nombresUsuarios(orden.operariosIds);
    const conflictos: Conflicto[] = [];
    for (const a of actividades) {
      const cruces = await this.prisma.tarea.findMany({
        where: {
          borrador: false,
          estado: { in: [...ESTADOS_TAREA_ABIERTA] },
          fechaInicio: { lt: a.fechaFin },
          fechaFin: { gt: a.fechaInicio },
          operarios: { some: { id: { in: orden.operariosIds } } },
          NOT: { origenTipo: ORIGENES_TAREA.ORDEN_SERVICIO, origenId: id },
        },
        select: { id: true, descripcion: true, fechaInicio: true, fechaFin: true, operarios: { select: { id: true } } },
        take: 50,
      });
      for (const t of cruces) {
        for (const o of t.operarios.filter((x) => orden.operariosIds.includes(x.id))) {
          conflictos.push({
            operarioId: o.id,
            operario: nombres.get(o.id) ?? o.id,
            tareaId: t.id,
            descripcion: t.descripcion,
            inicio: t.fechaInicio,
            fin: t.fechaFin,
            actividad: a.descripcion,
          });
        }
      }
    }
    return conflictos;
  }

  // -------------------------------------------------------------- internos

  async exigir(actor: ActorModulo, id: number) {
    const orden = await this.prisma.ordenServicio.findFirst({ where: { id, empresaId: actor.empresaId } });
    if (!orden) throw errorAplicacion(404, "Orden de servicio no encontrada", "NO_ENCONTRADO");
    return orden;
  }

  /** El avance se deduce de las tareas: en ejecución o lista para verificar. */
  private async sincronizarEstado<T extends { id: number; estado: string }>(orden: T): Promise<T> {
    if (!["PROGRAMADA", "CONFIRMADA", "EN_EJECUCION", "PENDIENTE_MATERIALES"].includes(orden.estado)) return orden;
    const tareas = await this.tareasDeOrden(orden.id);
    if (!tareas.length) return orden;
    const cerradas = tareas.filter((t) => (ESTADOS_TAREA_CERRADA as readonly string[]).includes(t.estado));
    const iniciadas = tareas.filter((t) => t.estado === "EN_PROCESO" || (ESTADOS_TAREA_CERRADA as readonly string[]).includes(t.estado));
    const nuevo = cerradas.length === tareas.length ? "PENDIENTE_VERIFICACION" : iniciadas.length ? "EN_EJECUCION" : orden.estado;
    if (nuevo === orden.estado) return orden;
    const cambio = await this.prisma.ordenServicio.updateMany({ where: { id: orden.id, estado: orden.estado as never }, data: { estado: nuevo as never } });
    if (cambio.count) {
      await this.prisma.ordenServicioEvento.create({
        data: { ordenId: orden.id, tipo: "CAMBIO_ESTADO", antesJson: { estado: orden.estado }, despuesJson: { estado: nuevo }, actorId: "SISTEMA", actorRol: "sistema" },
      });
    }
    return { ...orden, estado: nuevo };
  }

  private async tareasDeOrden(ordenId: number) {
    const actividades = await this.prisma.ordenServicioActividad.findMany({
      where: { ordenId, estado: { not: "CANCELADA" }, tareaId: { not: null } },
      select: { tarea: { select: { id: true, estado: true, evidencias: true } } },
    });
    return actividades.map((a) => a.tarea!).filter(Boolean);
  }

  private async resolverSitio(tx: Tx, actor: ActorModulo, cliente: { conjuntoId: string | null; nombre: string }, direccion: string | null) {
    let conjuntoId = cliente.conjuntoId;
    let nombreUbicacion = NOMBRE_UBICACION_SERVICIOS;
    if (!conjuntoId) {
      // Cliente sin conjunto: sede técnica, una ubicación por cliente y dirección.
      const sede = await new SedeTecnicaService(this.prisma).obtenerOCrear(actor.empresaId, { actor: actorAuditoriaDe(actor) });
      conjuntoId = sede.nit;
      nombreUbicacion = `${cliente.nombre}${direccion ? ` — ${direccion}` : ""}`.slice(0, 190);
    }
    const ubicacion =
      (await tx.ubicacion.findFirst({ where: { conjuntoId, nombre: nombreUbicacion }, select: { id: true } })) ??
      (await tx.ubicacion.create({ data: { conjuntoId, nombre: nombreUbicacion }, select: { id: true } }));
    const elemento =
      (await tx.elemento.findFirst({ where: { ubicacionId: ubicacion.id, nombre: NOMBRE_ELEMENTO_SERVICIO, padreId: null }, select: { id: true } })) ??
      (await tx.elemento.create({ data: { ubicacionId: ubicacion.id, nombre: NOMBRE_ELEMENTO_SERVICIO }, select: { id: true } }));
    return { conjuntoId, ubicacionId: ubicacion.id, elementoId: elemento.id };
  }

  private async validarPersonasYSitio(
    actor: ActorModulo,
    orden: { conjuntoId: string },
    dto: { operariosIds: string[]; supervisorId?: string | null; responsableOperarioId?: string | null; ubicacionId?: number | null; elementoId?: number | null },
  ) {
    const operarios = await this.prisma.operario.count({ where: { id: { in: dto.operariosIds }, empresaId: actor.empresaId } });
    if (operarios !== new Set(dto.operariosIds).size) throw errorAplicacion(400, "Hay trabajadores que no son de la empresa.", "OPERARIO_INVALIDO");
    if (dto.responsableOperarioId && !dto.operariosIds.includes(dto.responsableOperarioId)) {
      throw errorAplicacion(400, "El responsable debe estar entre los trabajadores asignados.", "RESPONSABLE_INVALIDO");
    }
    if (dto.supervisorId) {
      const supervisor = await this.prisma.supervisor.count({ where: { id: dto.supervisorId, empresaId: actor.empresaId } });
      if (!supervisor) throw errorAplicacion(400, "El supervisor no es de la empresa.", "SUPERVISOR_INVALIDO");
    }
    if (dto.ubicacionId) {
      const ubicacion = await this.prisma.ubicacion.count({ where: { id: dto.ubicacionId, conjuntoId: orden.conjuntoId } });
      if (!ubicacion) throw errorAplicacion(400, "La ubicación no es del lugar del servicio.", "UBICACION_INVALIDA");
      if (dto.elementoId) {
        const elemento = await this.prisma.elemento.count({ where: { id: dto.elementoId, ubicacionId: dto.ubicacionId } });
        if (!elemento) throw errorAplicacion(400, "El elemento no es de esa ubicación.", "ELEMENTO_INVALIDO");
      }
    }
  }

  private async validarRecurso(actor: ActorModulo, dto: z.infer<typeof RecursoOrdenDTO>) {
    if (dto.insumoId && !(await this.prisma.insumo.count({ where: { id: dto.insumoId, empresaId: actor.empresaId } }))) {
      throw errorAplicacion(400, "El insumo no es de la empresa.", "INSUMO_INVALIDO");
    }
    if (dto.herramientaId && !(await this.prisma.herramienta.count({ where: { id: dto.herramientaId, empresaId: actor.empresaId } }))) {
      throw errorAplicacion(400, "La herramienta no es de la empresa.", "HERRAMIENTA_INVALIDA");
    }
    if (dto.proveedorId && !(await this.prisma.proveedor.count({ where: { id: dto.proveedorId, empresaId: actor.empresaId } }))) {
      throw errorAplicacion(400, "El proveedor no es de la empresa.", "PROVEEDOR_INVALIDO");
    }
  }

  private async guardarProgramacion(tx: Tx, orden: { id: number; ubicacionId: number | null; elementoId: number | null }, dto: z.infer<typeof ProgramarOrdenDTO>) {
    await tx.ordenServicio.update({
      where: { id: orden.id },
      data: {
        fechaInicio: dto.fechaInicio,
        fechaFin: dto.fechaFin,
        operariosIds: dto.operariosIds,
        responsableOperarioId: dto.responsableOperarioId ?? null,
        supervisorId: dto.supervisorId ?? null,
        ubicacionId: dto.ubicacionId ?? orden.ubicacionId,
        elementoId: dto.elementoId ?? (dto.ubicacionId ? null : orden.elementoId),
        instruccionesSeguridad: dto.instruccionesSeguridad,
        evidenciasRequeridas: dto.evidenciasRequeridas,
        instruccionesAcceso: dto.instruccionesAcceso,
        observaciones: dto.observaciones,
        estado: "PENDIENTE_PROGRAMACION",
        version: { increment: 1 },
      },
    });
    // Si cambió la ubicación y no se dio elemento, se usa (o crea) "Servicio" en ella.
    if (dto.ubicacionId && !dto.elementoId) {
      const elemento =
        (await tx.elemento.findFirst({ where: { ubicacionId: dto.ubicacionId, padreId: null }, select: { id: true }, orderBy: { id: "asc" } })) ??
        (await tx.elemento.create({ data: { ubicacionId: dto.ubicacionId, nombre: NOMBRE_ELEMENTO_SERVICIO }, select: { id: true } }));
      await tx.ordenServicio.update({ where: { id: orden.id }, data: { elementoId: elemento.id } });
    }
    await tx.ordenServicioActividad.deleteMany({ where: { ordenId: orden.id, tareaId: null } });
    await tx.ordenServicioActividad.createMany({
      data: dto.actividades.map((a, posicion) => ({
        ordenId: orden.id,
        posicion,
        descripcion: a.descripcion,
        fechaInicio: a.fechaInicio,
        fechaFin: a.fechaFin,
        duracionMinutos: a.duracionMinutos,
      })),
    });
  }

  private async crearTarea(
    tx: Tx,
    orden: { id: number; codigo: string; conjuntoId: string; ubicacionId: number | null; elementoId: number | null; supervisorId: string | null; operariosIds: string[] },
    actividad: { descripcion: string; fechaInicio: Date; fechaFin: Date; duracionMinutos: number },
  ): Promise<number> {
    if (!orden.ubicacionId || !orden.elementoId) throw errorAplicacion(400, "Indique el lugar del servicio.", "SIN_LUGAR");
    const tarea = await tx.tarea.create({
      data: {
        descripcion: `[${orden.codigo}] ${actividad.descripcion}`.slice(0, 1900),
        fechaInicio: actividad.fechaInicio,
        fechaFin: actividad.fechaFin,
        duracionMinutos: actividad.duracionMinutos,
        prioridad: 2,
        estado: "ASIGNADA",
        tipo: "CORRECTIVA",
        borrador: false,
        conjuntoId: orden.conjuntoId,
        ubicacionId: orden.ubicacionId,
        elementoId: orden.elementoId,
        supervisorId: orden.supervisorId,
        origenTipo: ORIGENES_TAREA.ORDEN_SERVICIO,
        origenId: orden.id,
        operarios: orden.operariosIds.length ? { connect: orden.operariosIds.map((id) => ({ id })) } : undefined,
      },
      select: { id: true },
    });
    return tarea.id;
  }

  private async notificarTareas(orden: { conjuntoId: string; operariosIds: string[] }, actor: ActorModulo, tareas: Array<{ tareaId: number; descripcion: string }>) {
    const notificaciones = new NotificacionService(this.prisma);
    for (const t of tareas) {
      await notificaciones
        .notificarAsignacionTareaOperarios({
          tareaId: t.tareaId,
          descripcionTarea: t.descripcion,
          conjuntoId: orden.conjuntoId,
          operariosIds: orden.operariosIds,
          asignadorId: actor.id,
        })
        .catch(() => undefined);
    }
  }

  private async instantanea(id: number) {
    const orden = await this.prisma.ordenServicio.findUniqueOrThrow({
      where: { id },
      include: { actividades: { where: { estado: { not: "CANCELADA" } }, select: { id: true, descripcion: true, fechaInicio: true, fechaFin: true } } },
    });
    return {
      fechaInicio: orden.fechaInicio,
      fechaFin: orden.fechaFin,
      operariosIds: orden.operariosIds,
      supervisorId: orden.supervisorId,
      actividades: orden.actividades,
    };
  }

  private async datosDocumento(actor: ActorModulo, id: number): Promise<OrdenDoc> {
    const orden = await this.prisma.ordenServicio.findUniqueOrThrow({
      where: { id },
      include: {
        linea: true,
        cotizacion: { select: { codigo: true } },
        versionAprobada: { select: { numero: true } },
        actividades: { where: { estado: { not: "CANCELADA" } }, orderBy: { posicion: "asc" }, include: { tarea: { select: { estado: true } } } },
        recursos: { include: { proveedor: { select: { nombre: true } } } },
      },
    });
    const alcance = orden.alcanceSnapshot as { titulo: string; alcance: string | null; condiciones: string | null; items: Array<{ descripcion: string; unidad: string; cantidad: string }> };
    const nombres = await this.nombresUsuarios([...orden.operariosIds, orden.supervisorId].filter((x): x is string => !!x));
    return {
      codigo: orden.codigo,
      cotizacionCodigo: orden.cotizacion.codigo,
      version: orden.versionAprobada.numero,
      linea: { codigo: orden.linea.codigo, nombre: orden.linea.nombre, colorPrincipal: orden.linea.colorPrincipal, colorAcento: orden.linea.colorAcento, logo: orden.linea.logoBytes ? Buffer.from(orden.linea.logoBytes) : null },
      cliente: await this.clientes.obtener(actor, orden.clienteId),
      titulo: alcance.titulo,
      alcance: alcance.alcance,
      items: alcance.items ?? [],
      condiciones: alcance.condiciones,
      fechaInicio: orden.fechaInicio,
      fechaFin: orden.fechaFin,
      direccionServicio: orden.direccionServicio,
      instruccionesAcceso: orden.instruccionesAcceso,
      instruccionesSeguridad: orden.instruccionesSeguridad,
      evidenciasRequeridas: orden.evidenciasRequeridas,
      observaciones: orden.observaciones,
      supervisor: orden.supervisorId ? nombres.get(orden.supervisorId) ?? null : null,
      operarios: orden.operariosIds.map((oid) => nombres.get(oid) ?? oid),
      actividades: orden.actividades.map((a) => ({
        descripcion: a.descripcion,
        fechaInicio: a.fechaInicio,
        fechaFin: a.fechaFin,
        estado: a.tarea ? (tareaAplicada(a.tarea.estado) ? "Ejecutada" : a.tarea.estado.replace(/_/g, " ")) : a.estado,
      })),
      recursos: orden.recursos.map((r) => ({
        tipo: r.tipo,
        descripcion: r.descripcion,
        cantidad: r.cantidad.toString(),
        unidad: r.unidad,
        estado: r.estado,
        proveedor: r.proveedor?.nombre ?? null,
        costoEstimado: r.costoEstimado?.toString() ?? null,
      })),
    };
  }

  private async nombresUsuarios(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const usuarios = await this.prisma.usuario.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, nombre: true } });
    return new Map(usuarios.map((u) => [u.id, u.nombre]));
  }

  private evento(
    db: Tx | PrismaClient,
    ordenId: number,
    actor: ActorModulo,
    tipo: string,
    motivo: string | null | undefined,
    antes: unknown,
    despues: unknown,
    notificadoCliente = false,
  ) {
    return db.ordenServicioEvento.create({
      data: {
        ordenId,
        tipo,
        motivo: motivo ?? null,
        antesJson: (antes ?? undefined) as Prisma.InputJsonValue | undefined,
        despuesJson: (despues ?? undefined) as Prisma.InputJsonValue | undefined,
        notificadoCliente,
        actorId: actor.id,
        actorRol: actor.rol,
      },
    });
  }

  private auditar(actor: ActorModulo, id: number, accion: string, descripcion: string) {
    return this.auditoria.registrar({
      modulo: ModuloAuditoria.COMERCIAL,
      entidad: "OrdenServicio",
      entidadId: id,
      accion,
      empresaId: actor.empresaId,
      actor: actorAuditoriaDe(actor),
      descripcion,
    });
  }
}

function resumenProgramacion(dto: { fechaInicio: Date; fechaFin: Date; operariosIds: string[]; supervisorId?: string | null; actividades: Array<{ descripcion: string }> }) {
  return {
    fechaInicio: dto.fechaInicio,
    fechaFin: dto.fechaFin,
    operariosIds: dto.operariosIds,
    supervisorId: dto.supervisorId ?? null,
    actividades: dto.actividades.map((a) => a.descripcion),
  };
}
