// src/services/piscinas/MotorPiscinasService.ts
//
// Flujo técnico del módulo Piscinas (docs/piscinas.md):
//   Medición → Evaluación → Alerta → Tratamiento (dosis validada o revisión
//   técnica) → Tarea correctiva → Aplicación (cierre normal de la tarea) →
//   Nueva medición → Verificación → Cierre de la alerta.
//
// Reglas de integridad:
//  - Cada medición corre bajo un candado por piscina: dos mediciones
//    simultáneas no duplican alertas ni tareas.
//  - `clienteMedicionId` hace idempotente el reenvío desde la app.
//  - Una sola alerta abierta por piscina y parámetro (`claveAbierta` única).
//  - La dosis solo sale de una fórmula VALIDADA con volumen confirmado; si no,
//    revisión técnica. Lo crítico, escalonado o incompatible pide aprobación.
//  - "Aplicado" se deduce del cierre de la tarea (no se descuenta inventario
//    aquí: lo hace el cierre normal, una sola vez).
import { Prisma, type PrismaClient } from "@prisma/client";
import type { z } from "zod";

import { errorAplicacion } from "../../aplicacion/contexto";
import { clienteDeLote } from "../../aplicacion/lotes";
import { actorAuditoriaDe, type ActorModulo } from "../../controller/actorModulo";
import { ModuloAuditoria } from "../../model/Auditoria";
import { OperacionPiscinaDTO } from "../../model/Piscinas";
import type {
  AprobarTratamientoDTO,
  CorregirMedicionDTO,
  LaboratorioDTO,
  MedicionDTO,
  RevisarLaboratorioDTO,
  VerificarTratamientoDTO,
} from "../../model/Piscinas";
import { subirArchivosModulo } from "../../utils/archivosModulo";
import { desfaseRelojMs, resolverHora } from "../../utils/horaSinConexion";
import { ORIGENES_TAREA, type OrigenTarea } from "../../utils/origenTarea";
import {
  MENSAJE_REVISION_TECNICA,
  calcularDosis,
  convertirUnidad,
  direccionNecesaria,
  type LecturaVigente,
} from "../../utils/piscinas/dosificacion";
import { empeora, evaluarResultado, seleccionarRango, type Evaluacion, type RangoEvaluable, type Semaforo } from "../../utils/piscinas/evaluacion";
import { volumenParaDosificar } from "../../utils/piscinas/volumen";
import { AuditoriaService } from "../AuditoriaService";
import { NotificacionService } from "../NotificacionService";
import { exigirPiscinaVisible, filtroPiscinasVisibles } from "./alcance";
import { tareaAplicada, tareaNoAplicada, ultimasLecturas } from "./lecturas";

/** Igual que los cierres de tarea: lo hecho sin señal hace más de esto ya no se registra. */
const ANTIGUEDAD_MAXIMA_MEDICION_MS = 45 * 86_400_000;

type Tx = Prisma.TransactionClient;

type PiscinaMotor = {
  id: number;
  nombre: string;
  tipo: string;
  empresaId: string;
  conjuntoId: string;
  conjuntoNombre: string;
  elementoId: number;
  ubicacionId: number;
  volumenConfirmadoM3: Prisma.Decimal | null;
  supervisorId: string | null;
  operariosIds: string[];
  activo: boolean;
};

type ParametroMotor = {
  id: number;
  codigo: string;
  nombre: string;
  unidad: string;
  rangos: RangoEvaluable[];
};

type Aviso = { titulo: string; mensaje: string; alertaId: number; nivel: Semaforo };

type Efectos = {
  tareas: Array<{ tareaId: number; descripcion: string; operariosIds: string[] }>;
  avisos: Aviso[];
  recomendaciones: string[];
};

type Contexto = {
  piscina: PiscinaMotor;
  actor: ActorModulo;
  ahora: Date;
  lecturas: Map<string, LecturaVigente>;
  efectos: Efectos;
};

/**
 * Lo que agrega quien registra una toma de parámetros por una tarea (cierre,
 * toma tardía del gerente o lote del MCP). La medición normal no lo usa.
 */
export type OpcionesMedicion = {
  tareaId?: number | null;
  tardia?: boolean;
  motivoTardia?: string | null;
  /** Quién midió de verdad cuando lo registra otra persona. */
  medidaPorId?: string | null;
  /** Fotos ya subidas (las del cierre de la tarea). */
  evidenciasExistentes?: string[];
  /** El llamador ya comprobó que el actor puede tocar esta piscina (por la tarea). */
  alcanceVerificado?: boolean;
};

const incluirMedicion = {
  resultados: { include: { parametro: { select: { codigo: true, nombre: true } } } },
  operacion: true,
} satisfies Prisma.MedicionPiscinaInclude;

const ESTADOS_ALERTA_ABIERTA = ["ABIERTA", "EN_TRATAMIENTO"] as const;
const ESTADOS_TRATAMIENTO_ACTIVO = ["REVISION_TECNICA", "PENDIENTE_APROBACION", "AUTORIZADO"] as const;
const PLAZO_HORAS: Record<"AMARILLO" | "ROJO", number> = { AMARILLO: 24, ROJO: 4 };
const MINUTOS_APLICACION = 30;
const MINUTOS_REVISION = 60;

export class MotorPiscinasService {
  private notificaciones: NotificacionService;

  constructor(private prisma: PrismaClient) {
    this.notificaciones = new NotificacionService(prisma);
  }

  /** Lo que la app del trabajador necesita para medir: parámetros, rangos y última lectura. */
  async formularioMedicion(actor: ActorModulo, piscinaId: number) {
    await exigirPiscinaVisible(this.prisma, actor, piscinaId);
    const piscina = await this.prisma.piscina.findUniqueOrThrow({
      where: { id: piscinaId },
      select: { id: true, nombre: true, tipo: true, estadoOperativo: true, conjunto: { select: { nombre: true } } },
    });
    const configs = await this.prisma.piscinaParametroConfig.findMany({
      where: { piscinaId, activo: true, parametro: { activo: true } },
      select: { parametroId: true, obligatorio: true, frecuenciaHoras: true },
    });
    const parametros = await this.prisma.parametroAgua.findMany({
      where: {
        empresaId: actor.empresaId,
        activo: true,
        ...(configs.length ? { id: { in: configs.map((c) => c.parametroId) } } : {}),
      },
      include: { rangos: { where: { vigenteHasta: null } } },
      orderBy: [{ orden: "asc" }, { nombre: "asc" }],
    });
    const lecturas = (await ultimasLecturas(this.prisma, [piscinaId])).get(piscinaId) ?? new Map();
    const ahora = new Date();
    return {
      piscina: { id: piscina.id, nombre: piscina.nombre, tipo: piscina.tipo, conjunto: piscina.conjunto.nombre, estadoOperativo: piscina.estadoOperativo },
      parametros: parametros.map((p) => {
        const rango = seleccionarRango(p.rangos, piscina.tipo, ahora);
        const config = configs.find((c) => c.parametroId === p.id);
        return {
          id: p.id,
          codigo: p.codigo,
          nombre: p.nombre,
          unidad: p.unidad,
          decimales: p.decimales,
          obligatorio: config?.obligatorio ?? false,
          frecuenciaHoras: config?.frecuenciaHoras ?? null,
          rango: rango
            ? {
                minimo: rango.minimo?.toString() ?? null,
                maximo: rango.maximo?.toString() ?? null,
                objetivo: rango.objetivo?.toString() ?? null,
              }
            : null,
          ultimaLectura: lecturas.get(p.id) ?? null,
        };
      }),
    };
  }

  async registrarMedicion(
    actor: ActorModulo,
    dto: z.infer<typeof MedicionDTO>,
    archivos: Express.Multer.File[] = [],
    opciones: OpcionesMedicion = {},
  ) {
    if (dto.clienteMedicionId) {
      const previa = await this.buscarPorClienteId(dto.clienteMedicionId);
      if (previa) {
        if (previa.piscinaId !== dto.piscinaId) {
          throw errorAplicacion(409, "Ese identificador de envío ya se usó en otra piscina.", "CLIENTE_ID_REUTILIZADO");
        }
        return { ...(await this.resumenMedicion(previa.id)), duplicada: true };
      }
    }

    if (!opciones.alcanceVerificado) await exigirPiscinaVisible(this.prisma, actor, dto.piscinaId);
    const piscina = await this.cargarPiscina(dto.piscinaId);
    if (piscina.empresaId !== actor.empresaId) throw errorAplicacion(404, "Piscina no encontrada", "NO_ENCONTRADO");
    if (!piscina.activo) throw errorAplicacion(409, "La piscina está inactiva.", "PISCINA_INACTIVA");

    const ahora = new Date();
    let fechaHora = dto.fechaHora ?? ahora;
    let horaAjustada: string | null = null;
    if (dto.sinConexion) {
      // Hecha sin señal y enviada después: su hora original, corregida si el
      // reloj del celular estaba mal (igual que cierres y asistencia).
      const resuelta = resolverHora({
        hora: dto.fechaHora ?? null,
        horaEstimada: dto.horaEstimada ?? null,
        desfaseMs: desfaseRelojMs(dto.horaDispositivoEnvio, ahora),
        recibidoEn: ahora,
      });
      fechaHora = resuelta.hora ?? ahora;
      if (resuelta.ajustada) horaAjustada = resuelta.motivo ?? "AJUSTADA";
      if (ahora.getTime() - fechaHora.getTime() > ANTIGUEDAD_MAXIMA_MEDICION_MS) {
        throw errorAplicacion(
          400,
          "Esta medición es de hace más de 45 días y ya no se puede registrar. Avísele a su supervisor.",
          "FECHA_MEDICION_ANTIGUA",
        );
      }
    } else if (fechaHora.getTime() > ahora.getTime() + 10 * 60_000) {
      throw errorAplicacion(400, "La fecha de la medición no puede estar en el futuro.", "FECHA_FUTURA");
    }

    const parametros = await this.cargarParametros(actor.empresaId, dto.resultados.map((r) => r.parametroId));
    const evidencias = [
      ...(opciones.evidenciasExistentes ?? []),
      ...(archivos.length
        ? await subirArchivosModulo({
            archivos,
            conjuntoNit: piscina.conjuntoId,
            conjuntoNombre: piscina.conjuntoNombre,
            actor,
            subcarpeta: "Piscinas - mediciones",
          })
        : []),
    ];
    const operacion = dto.operacion ? datosOperacion(dto.operacion) : null;

    const efectos: Efectos = { tareas: [], avisos: [], recomendaciones: [] };
    const medicionId = await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`piscina:${piscina.id}`})::bigint)`;
        if (dto.clienteMedicionId) {
          const carrera = await tx.medicionPiscina.findUnique({ where: { clienteMedicionId: dto.clienteMedicionId }, select: { id: true } });
          if (carrera) return carrera.id;
        }

        // Una medición que llega tarde (sin señal) no reabre alertas ni
        // verifica tratamientos con datos viejos: si ya hay una medición más
        // reciente del parámetro, esta queda solo en el historial.
        const masRecientes = new Set(
          (
            await tx.resultadoParametro.findMany({
              where: {
                parametroId: { in: dto.resultados.map((r) => r.parametroId) },
                estadoDato: "MEDIDO",
                medicion: { piscinaId: piscina.id, anulada: false, fechaHora: { gt: fechaHora } },
              },
              select: { parametroId: true },
              distinct: ["parametroId"],
            })
          ).map((r) => r.parametroId),
        );

        const evaluaciones = dto.resultados.map((r) => {
          const parametro = parametros.get(r.parametroId)!;
          const rango = seleccionarRango(parametro.rangos, piscina.tipo, fechaHora);
          return { r, parametro, rango, evaluacion: evaluarResultado({ estadoDato: r.estadoDato, valor: r.valor, rango, unidad: parametro.unidad }) };
        });

        const medicion = await tx.medicionPiscina.create({
          data: {
            piscinaId: piscina.id,
            empresaId: piscina.empresaId,
            conjuntoId: piscina.conjuntoId,
            fechaHora,
            registradaPorId: actor.id,
            registradaPorRol: actor.rol,
            metodo: dto.metodo,
            equipo: dto.equipo,
            observaciones: dto.observaciones,
            evidencias,
            estadoObservado: dto.estadoObservado ?? null,
            clienteMedicionId: dto.clienteMedicionId ?? null,
            sinConexion: dto.sinConexion ?? false,
            tareaId: opciones.tareaId ?? null,
            tardia: opciones.tardia ?? false,
            motivoTardia: opciones.motivoTardia ?? null,
            medidaPorId: opciones.medidaPorId ?? null,
            ...(operacion ? { operacion: { create: { ...operacion, piscinaId: piscina.id } } } : {}),
            resultados: {
              create: evaluaciones.map(({ r, parametro, rango, evaluacion }) => ({
                parametroId: parametro.id,
                estadoDato: r.estadoDato,
                valor: r.estadoDato === "MEDIDO" && r.valor !== null && r.valor !== undefined ? new Prisma.Decimal(r.valor) : null,
                unidad: parametro.unidad,
                rangoVersionId: rango?.id ?? null,
                semaforo: evaluacion.semaforo,
                desviacion: evaluacion.desviacion,
                evaluacionJson: { ...evaluacion.snapshot, mensaje: evaluacion.mensaje, direccion: evaluacion.direccion } as Prisma.InputJsonValue,
                motivo: r.estadoDato === "MEDIDO" ? null : (r.motivo ?? null),
              })),
            },
          },
          select: { id: true, resultados: { select: { id: true, parametroId: true } } },
        });

        // Lecturas vigentes (24 h) + las de esta medición, para condiciones de fórmulas.
        const lecturas = await this.lecturasVigentes(tx, piscina.id, ahora);
        for (const { r, parametro } of evaluaciones) {
          if (r.estadoDato === "MEDIDO") lecturas.set(parametro.codigo, { estadoDato: "MEDIDO", valor: r.valor });
        }
        const ctx: Contexto = { piscina, actor, ahora, lecturas, efectos };

        for (const { r, parametro, evaluacion } of evaluaciones) {
          const resultadoId = medicion.resultados.find((x) => x.parametroId === parametro.id)!.id;
          if (r.estadoDato === "INVALIDO") {
            efectos.recomendaciones.push(`Repita la medición de ${parametro.nombre}: el resultado fue inválido.`);
            continue;
          }
          if (r.estadoDato !== "MEDIDO" || evaluacion.semaforo === "GRIS") continue;
          if (masRecientes.has(parametro.id)) {
            efectos.recomendaciones.push(
              `${parametro.nombre}: esta medición llegó después de una más reciente; queda en el historial sin abrir ni cerrar alertas.`,
            );
            continue;
          }
          await this.procesarResultado(tx, ctx, parametro, resultadoId, r.valor ?? null, evaluacion);
        }

        await new AuditoriaService(tx).registrarEstricto({
          modulo: ModuloAuditoria.PISCINAS,
          entidad: "MedicionPiscina",
          entidadId: medicion.id,
          accion: "REGISTRAR_MEDICION",
          empresaId: piscina.empresaId,
          conjuntoId: piscina.conjuntoId,
          actor: actorAuditoriaDe(actor),
          descripcion: `${opciones.tareaId ? "Toma de parámetros" : "Medición"} en ${piscina.nombre}${
            opciones.tareaId ? ` (tarea #${opciones.tareaId})` : ""
          }${opciones.tardia ? " registrada después" : ""}${dto.sinConexion ? " (hecha sin señal)" : ""}`,
          datosDespues: {
            sinConexion: dto.sinConexion ?? false,
            tareaId: opciones.tareaId ?? null,
            tardia: opciones.tardia ?? false,
            motivoTardia: opciones.motivoTardia ?? null,
            medidaPorId: opciones.medidaPorId ?? null,
            operacion: operacion ? Object.fromEntries(Object.entries(operacion).map(([k, v]) => [k, v?.toString() ?? null])) : null,
            horaAjustada,
            soloHistorial: [...masRecientes],
            resultados: evaluaciones.map(({ r, parametro, evaluacion }) => ({
              parametro: parametro.codigo,
              estadoDato: r.estadoDato,
              valor: r.valor ?? null,
              semaforo: evaluacion.semaforo,
            })),
          },
        });
        return medicion.id;
      },
      { timeout: 30_000 },
    );

    await this.enviarEfectos(piscina, actor, efectos);
    return { ...(await this.resumenMedicion(medicionId)), recomendaciones: efectos.recomendaciones, duplicada: false };
  }

  async listarMediciones(actor: ActorModulo, piscinaId: number, filtros: { desde?: Date; hasta?: Date }) {
    await exigirPiscinaVisible(this.prisma, actor, piscinaId);
    const mediciones = await this.prisma.medicionPiscina.findMany({
      where: {
        piscinaId,
        fechaHora: { gte: filtros.desde, lte: filtros.hasta },
      },
      include: incluirMedicion,
      orderBy: { fechaHora: "desc" },
      take: 500,
    });
    return mediciones.map(serializarMedicion);
  }

  async anularMedicion(actor: ActorModulo, medicionId: number, motivo: string) {
    const medicion = await this.prisma.medicionPiscina.findFirst({
      where: { id: medicionId, piscina: filtroPiscinasVisibles(actor) },
      select: { id: true, anulada: true, piscinaId: true, conjuntoId: true },
    });
    if (!medicion) throw errorAplicacion(404, "Medición no encontrada", "NO_ENCONTRADO");
    if (medicion.anulada) throw errorAplicacion(409, "La medición ya estaba anulada.", "SIN_CAMBIO");
    await this.prisma.medicionPiscina.update({
      where: { id: medicionId },
      data: { anulada: true, anuladaMotivo: motivo, anuladaPorId: actor.id, anuladaEn: new Date() },
    });
    await new AuditoriaService(this.prisma).registrar({
      modulo: ModuloAuditoria.PISCINAS,
      entidad: "MedicionPiscina",
      entidadId: medicionId,
      accion: "ANULAR",
      empresaId: actor.empresaId,
      conjuntoId: medicion.conjuntoId,
      actor: actorAuditoriaDe(actor),
      descripcion: motivo,
    });
    return { ok: true, nota: "Las alertas y tratamientos que generó siguen su curso; revíselos si la medición era errónea." };
  }

  /**
   * Corrige una medición mal anotada. Las mediciones no se reescriben: la
   * original queda anulada con el motivo y se registra otra con su misma
   * fecha, tarea, fotos y persona que midió, todo o nada. La nueva pasa por el
   * motor de siempre: si era la última del parámetro, abre o cierra su alerta.
   */
  async corregirMedicion(actor: ActorModulo, medicionId: number, dto: z.infer<typeof CorregirMedicionDTO>) {
    const original = await this.prisma.medicionPiscina.findFirst({
      where: { id: medicionId, piscina: filtroPiscinasVisibles(actor) },
      include: incluirMedicion,
    });
    if (!original) throw errorAplicacion(404, "Medición no encontrada", "NO_ENCONTRADO");
    const clienteMedicionId = `correccion-${medicionId}`;
    const previa = await this.buscarPorClienteId(clienteMedicionId);
    if (previa) return { ...(await this.resumenMedicion(previa.id)), duplicada: true };
    if (original.anulada) throw errorAplicacion(409, "La medición ya estaba anulada.", "SIN_CAMBIO");
    if (Date.now() - original.fechaHora.getTime() > ANTIGUEDAD_MAXIMA_MEDICION_MS) {
      throw errorAplicacion(400, "Solo se corrigen mediciones de los últimos 45 días.", "FECHA_MEDICION_ANTIGUA");
    }
    const operacion =
      dto.operacion !== undefined ? dto.operacion : original.operacion ? OperacionPiscinaDTO.parse(serializarOperacion(original.operacion)) : null;

    return this.prisma.$transaction(
      async (tx) => {
        const { count } = await tx.medicionPiscina.updateMany({
          where: { id: medicionId, anulada: false },
          data: { anulada: true, anuladaMotivo: `Corregida: ${dto.motivo}`, anuladaPorId: actor.id, anuladaEn: new Date() },
        });
        if (count === 0) throw errorAplicacion(409, "La medición ya estaba anulada.", "SIN_CAMBIO");
        const r = await new MotorPiscinasService(clienteDeLote(tx)).registrarMedicion(
          actor,
          {
            piscinaId: original.piscinaId,
            fechaHora: original.fechaHora,
            clienteMedicionId,
            metodo: original.metodo,
            equipo: original.equipo,
            observaciones: dto.observaciones === undefined ? original.observaciones : dto.observaciones || null,
            estadoObservado: original.estadoObservado,
            resultados: dto.resultados,
            operacion,
          },
          [],
          {
            tareaId: original.tareaId,
            tardia: original.tardia,
            motivoTardia: original.motivoTardia,
            medidaPorId: original.medidaPorId ?? original.registradaPorId,
            evidenciasExistentes: original.evidencias,
          },
        );
        await new AuditoriaService(tx).registrarEstricto({
          modulo: ModuloAuditoria.PISCINAS,
          entidad: "MedicionPiscina",
          entidadId: medicionId,
          accion: "CORREGIR_MEDICION",
          empresaId: actor.empresaId,
          conjuntoId: original.conjuntoId,
          actor: actorAuditoriaDe(actor),
          descripcion: dto.motivo,
          datosAntes: { resultados: serializarMedicion(original).resultados.map(resumenResultado) },
          datosDespues: { medicionId: r.medicion.id, resultados: r.medicion.resultados.map(resumenResultado) },
        });
        return r;
      },
      { timeout: 30_000 },
    );
  }

  async listarAlertas(actor: ActorModulo, filtros: { piscinaId?: number; conjuntoId?: string; soloAbiertas?: boolean }) {
    const alertas = await this.prisma.alertaPiscina.findMany({
      where: {
        piscina: filtroPiscinasVisibles(actor),
        piscinaId: filtros.piscinaId,
        conjuntoId: filtros.conjuntoId,
        ...(filtros.soloAbiertas === false ? {} : { estado: { in: [...ESTADOS_ALERTA_ABIERTA] } }),
      },
      include: {
        piscina: { select: { nombre: true, conjunto: { select: { nombre: true } } } },
        parametro: { select: { codigo: true, nombre: true, unidad: true } },
        tratamientos: {
          orderBy: { creadoEn: "desc" },
          take: 1,
          include: {
            producto: { select: { insumo: { select: { nombre: true } } } },
            tarea: { select: { id: true, estado: true, fechaFin: true } },
          },
        },
      },
      orderBy: [{ nivel: "desc" }, { abiertaEn: "asc" }],
      take: 500,
    });
    return alertas.map((a) => ({
      id: a.id,
      piscinaId: a.piscinaId,
      piscina: a.piscina.nombre,
      conjunto: a.piscina.conjunto.nombre,
      conjuntoId: a.conjuntoId,
      tipo: a.tipo,
      parametro: a.parametro,
      nivel: a.nivel,
      estado: a.estado,
      mensaje: a.mensaje,
      escalamientos: a.escalamientos,
      abiertaEn: a.abiertaEn,
      cerradaEn: a.cerradaEn,
      motivoCierre: a.motivoCierre,
      tratamiento: a.tratamientos[0] ? serializarTratamiento(a.tratamientos[0]) : null,
    }));
  }

  async listarTratamientos(actor: ActorModulo, filtros: { piscinaId?: number; estado?: string }) {
    const tratamientos = await this.prisma.tratamientoPiscina.findMany({
      where: {
        piscina: filtroPiscinasVisibles(actor),
        piscinaId: filtros.piscinaId,
        ...(filtros.estado ? { estado: filtros.estado as never } : {}),
      },
      include: {
        piscina: { select: { nombre: true } },
        parametro: { select: { codigo: true, nombre: true, unidad: true } },
        producto: { select: { insumo: { select: { nombre: true } }, epp: true } },
        tarea: { select: { id: true, estado: true, fechaFin: true } },
      },
      orderBy: { creadoEn: "desc" },
      take: 500,
    });
    return tratamientos.map((t) => ({ ...serializarTratamiento(t), piscina: t.piscina.nombre, parametro: t.parametro }));
  }

  async aprobarTratamiento(actor: ActorModulo, id: number, dto: z.infer<typeof AprobarTratamientoDTO>) {
    const tratamiento = await this.exigirTratamiento(actor, id);
    if (tratamiento.estado !== "PENDIENTE_APROBACION") {
      throw errorAplicacion(409, "Solo se aprueba un tratamiento pendiente de aprobación.", "ESTADO_INVALIDO");
    }
    const calculo = (tratamiento.calculoJson ?? {}) as Record<string, unknown>;
    const maximo = new Prisma.Decimal(String(calculo.cantidadAAplicar ?? tratamiento.cantidadRecomendada ?? 0));
    const cantidad = dto.cantidadAutorizada !== undefined ? new Prisma.Decimal(dto.cantidadAutorizada) : maximo;
    if (cantidad.lessThanOrEqualTo(0) || cantidad.greaterThan(maximo)) {
      throw errorAplicacion(
        400,
        `La cantidad autorizada debe ser mayor que cero y no superar ${maximo.toString()} ${tratamiento.unidad ?? ""}.`,
        "CANTIDAD_INVALIDA",
      );
    }
    const piscina = await this.cargarPiscina(tratamiento.piscinaId);
    const efectos: Efectos = { tareas: [], avisos: [], recomendaciones: [] };

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`piscina:${piscina.id}`})::bigint)`;
      const cambio = await tx.tratamientoPiscina.updateMany({
        where: { id, estado: "PENDIENTE_APROBACION" },
        data: {
          estado: "AUTORIZADO",
          cantidadAutorizada: cantidad,
          aprobadoPorId: actor.id,
          aprobadoEn: new Date(),
          observacionVerificacion: dto.observacion ?? null,
        },
      });
      if (cambio.count !== 1) throw errorAplicacion(409, "Otra persona ya decidió este tratamiento.", "ESTADO_INVALIDO");
      const completo = await tx.tratamientoPiscina.findUniqueOrThrow({
        where: { id },
        include: { alerta: true, parametro: true, producto: { include: { insumo: true } } },
      });
      const tarea = await this.crearTareaTratamiento(tx, { piscina, actor, ahora: new Date(), lecturas: new Map(), efectos }, completo);
      await tx.tratamientoPiscina.update({ where: { id }, data: { tareaId: tarea } });
      await tx.alertaPiscina.update({ where: { id: completo.alertaId }, data: { estado: "EN_TRATAMIENTO" } });
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PISCINAS,
        entidad: "TratamientoPiscina",
        entidadId: id,
        accion: "AUTORIZAR",
        empresaId: piscina.empresaId,
        conjuntoId: piscina.conjuntoId,
        actor: actorAuditoriaDe(actor),
        descripcion: `Tratamiento autorizado: ${cantidad.toString()} ${completo.unidad ?? ""}`,
        datosDespues: { cantidadAutorizada: cantidad.toString(), tareaId: tarea, observacion: dto.observacion ?? null },
      });
    });
    await this.enviarEfectos(piscina, actor, efectos);
    return this.obtenerTratamiento(actor, id);
  }

  /**
   * Verificación por criterio técnico (además de la automática por medición).
   * Exige que la tarea esté ejecutada y que haya evidencia: fotos en el cierre
   * o una medición posterior.
   */
  async verificarTratamiento(actor: ActorModulo, id: number, dto: z.infer<typeof VerificarTratamientoDTO>) {
    const tratamiento = await this.exigirTratamiento(actor, id);
    if (tratamiento.estado !== "AUTORIZADO") throw errorAplicacion(409, "El tratamiento no está pendiente de verificación.", "ESTADO_INVALIDO");
    const tarea = tratamiento.tareaId
      ? await this.prisma.tarea.findUnique({ where: { id: tratamiento.tareaId }, select: { estado: true, evidencias: true, fechaFinalizarTarea: true } })
      : null;
    if (!tarea || !tareaAplicada(tarea.estado)) {
      throw errorAplicacion(409, "La tarea del tratamiento aún no está ejecutada.", "TAREA_PENDIENTE");
    }
    const posterior = await this.prisma.resultadoParametro.findFirst({
      where: {
        parametroId: tratamiento.parametroId ?? -1,
        estadoDato: "MEDIDO",
        medicion: { piscinaId: tratamiento.piscinaId, anulada: false, fechaHora: { gte: tarea.fechaFinalizarTarea ?? tratamiento.creadoEn } },
      },
      orderBy: { medicion: { fechaHora: "desc" } },
      select: { id: true },
    });
    if (!tarea.evidencias.length && !posterior) {
      throw errorAplicacion(409, "No hay evidencia para verificar: falta foto del cierre o una medición posterior.", "SIN_EVIDENCIA");
    }
    const piscina = await this.cargarPiscina(tratamiento.piscinaId);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`piscina:${piscina.id}`})::bigint)`;
      const aplicada = await this.cantidadAplicada(tx, id);
      await tx.tratamientoPiscina.update({
        where: { id },
        data: {
          estado: dto.efectivo ? "VERIFICADO_EFECTIVO" : "NO_EFECTIVO",
          verificadoPorId: actor.id,
          verificadoEn: new Date(),
          observacionVerificacion: dto.observacion,
          verificacionResultadoId: posterior?.id ?? null,
          ...aplicada,
        },
      });
      if (dto.efectivo) {
        await this.cerrarAlerta(tx, tratamiento.alertaId, "RESUELTA", `Verificado por criterio técnico: ${dto.observacion}`, actor.id);
      } else {
        await tx.alertaPiscina.update({ where: { id: tratamiento.alertaId }, data: { estado: "ABIERTA", escalamientos: { increment: 1 } } });
      }
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PISCINAS,
        entidad: "TratamientoPiscina",
        entidadId: id,
        accion: "VERIFICAR",
        empresaId: piscina.empresaId,
        conjuntoId: piscina.conjuntoId,
        actor: actorAuditoriaDe(actor),
        descripcion: `${dto.efectivo ? "Efectivo" : "No efectivo"}: ${dto.observacion}`,
      });
    });
    return this.obtenerTratamiento(actor, id);
  }

  /** Vuelve a calcular el tratamiento de una alerta (p. ej. tras validar una fórmula o confirmar el volumen). */
  async recalcularAlerta(actor: ActorModulo, alertaId: number) {
    const alerta = await this.prisma.alertaPiscina.findFirst({
      where: { id: alertaId, piscina: filtroPiscinasVisibles(actor), estado: { in: [...ESTADOS_ALERTA_ABIERTA] }, tipo: "PARAMETRO" },
      include: { parametro: true },
    });
    if (!alerta || !alerta.parametroId) throw errorAplicacion(404, "Alerta abierta no encontrada", "NO_ENCONTRADO");
    const activo = await this.prisma.tratamientoPiscina.findFirst({
      where: { alertaId, estado: { in: ["PENDIENTE_APROBACION", "AUTORIZADO"] } },
      select: { id: true, estado: true },
    });
    if (activo) {
      throw errorAplicacion(409, "La alerta ya tiene un tratamiento en curso; verifíquelo o cancélelo antes de recalcular.", "TRATAMIENTO_ACTIVO");
    }
    const piscina = await this.cargarPiscina(alerta.piscinaId);
    const parametros = await this.cargarParametros(actor.empresaId, [alerta.parametroId]);
    const parametro = parametros.get(alerta.parametroId)!;
    const efectos: Efectos = { tareas: [], avisos: [], recomendaciones: [] };
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`piscina:${piscina.id}`})::bigint)`;
      const ultimo = await tx.resultadoParametro.findFirst({
        where: { parametroId: alerta.parametroId!, estadoDato: "MEDIDO", medicion: { piscinaId: piscina.id, anulada: false } },
        orderBy: { medicion: { fechaHora: "desc" } },
        include: { medicion: { select: { fechaHora: true } } },
      });
      if (!ultimo) throw errorAplicacion(409, "No hay una medición válida para recalcular.", "SIN_MEDICION");
      const rango = seleccionarRango(parametro.rangos, piscina.tipo, ultimo.medicion.fechaHora);
      const evaluacion = evaluarResultado({ estadoDato: "MEDIDO", valor: ultimo.valor, rango, unidad: parametro.unidad });
      await tx.tratamientoPiscina.updateMany({
        where: { alertaId, estado: "REVISION_TECNICA" },
        data: { estado: "CANCELADO", observacionVerificacion: "Reemplazado por un nuevo cálculo." },
      });
      const lecturas = await this.lecturasVigentes(tx, piscina.id, new Date());
      const ctx: Contexto = { piscina, actor, ahora: new Date(), lecturas, efectos };
      if (evaluacion.semaforo === "VERDE") {
        await this.cerrarAlerta(tx, alertaId, "RESUELTA", "La última medición está en rango.", actor.id);
        return;
      }
      await this.proponerTratamiento(tx, ctx, parametro, { id: alertaId, nivel: alerta.nivel as Semaforo }, ultimo.id, ultimo.valor, evaluacion);
    });
    await this.enviarEfectos(piscina, actor, efectos);
    return (await this.listarAlertas(actor, { piscinaId: piscina.id, soloAbiertas: false })).find((a) => a.id === alertaId) ?? null;
  }

  async descartarAlerta(actor: ActorModulo, alertaId: number, motivo: string) {
    const alerta = await this.prisma.alertaPiscina.findFirst({
      where: { id: alertaId, piscina: filtroPiscinasVisibles(actor), estado: { in: [...ESTADOS_ALERTA_ABIERTA] } },
      select: { id: true, piscinaId: true, conjuntoId: true, empresaId: true },
    });
    if (!alerta) throw errorAplicacion(404, "Alerta abierta no encontrada", "NO_ENCONTRADO");
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`piscina:${alerta.piscinaId}`})::bigint)`;
      await this.cancelarTratamientosActivos(tx, alertaId, `Alerta descartada: ${motivo}`);
      await this.cerrarAlerta(tx, alertaId, "DESCARTADA", motivo, actor.id);
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PISCINAS,
        entidad: "AlertaPiscina",
        entidadId: alertaId,
        accion: "DESCARTAR",
        empresaId: alerta.empresaId,
        conjuntoId: alerta.conjuntoId,
        actor: actorAuditoriaDe(actor),
        descripcion: motivo,
      });
    });
    return { ok: true };
  }

  // -------------------------------------------------------------- laboratorio

  async registrarLaboratorio(
    actor: ActorModulo,
    piscinaId: number,
    dto: z.infer<typeof LaboratorioDTO>,
    archivo?: Express.Multer.File,
  ) {
    await exigirPiscinaVisible(this.prisma, actor, piscinaId);
    const piscina = await this.cargarPiscina(piscinaId);
    const [archivoUrl] = archivo
      ? await subirArchivosModulo({
          archivos: [archivo],
          conjuntoNit: piscina.conjuntoId,
          conjuntoNombre: piscina.conjuntoNombre,
          actor,
          subcarpeta: "Piscinas - laboratorio",
        })
      : [null];
    const efectos: Efectos = { tareas: [], avisos: [], recomendaciones: [] };

    const id = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`piscina:${piscina.id}`})::bigint)`;
      const resultado = await tx.resultadoLaboratorio.create({
        data: {
          piscinaId,
          empresaId: piscina.empresaId,
          conjuntoId: piscina.conjuntoId,
          laboratorio: dto.laboratorio,
          tipo: dto.tipo,
          fechaMuestra: dto.fechaMuestra,
          fechaResultado: dto.fechaResultado ?? null,
          resultadosJson: dto.resultados as unknown as Prisma.InputJsonValue,
          concepto: dto.concepto,
          archivoUrl,
          observaciones: dto.observaciones,
          registradoPorId: actor.id,
        },
      });
      await this.aplicarConceptoLaboratorio(tx, { piscina, actor, ahora: new Date(), lecturas: new Map(), efectos }, resultado.id, dto.tipo, dto.concepto);
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PISCINAS,
        entidad: "ResultadoLaboratorio",
        entidadId: resultado.id,
        accion: "REGISTRAR",
        empresaId: piscina.empresaId,
        conjuntoId: piscina.conjuntoId,
        actor: actorAuditoriaDe(actor),
        descripcion: `${dto.tipo} de ${dto.laboratorio}: ${dto.concepto}`,
      });
      return resultado.id;
    });
    await this.enviarEfectos(piscina, actor, efectos);
    return this.prisma.resultadoLaboratorio.findUniqueOrThrow({ where: { id } });
  }

  async revisarLaboratorio(actor: ActorModulo, id: number, dto: z.infer<typeof RevisarLaboratorioDTO>) {
    const resultado = await this.prisma.resultadoLaboratorio.findFirst({
      where: { id, piscina: filtroPiscinasVisibles(actor) },
    });
    if (!resultado) throw errorAplicacion(404, "Resultado no encontrado", "NO_ENCONTRADO");
    const piscina = await this.cargarPiscina(resultado.piscinaId);
    const efectos: Efectos = { tareas: [], avisos: [], recomendaciones: [] };
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`piscina:${piscina.id}`})::bigint)`;
      await tx.resultadoLaboratorio.update({
        where: { id },
        data: {
          concepto: dto.concepto ?? resultado.concepto,
          observaciones: [resultado.observaciones, `Revisión: ${dto.observaciones}`].filter(Boolean).join("\n"),
          revisadoPorId: actor.id,
          revisadoEn: new Date(),
        },
      });
      if (dto.concepto && dto.concepto !== resultado.concepto) {
        await this.aplicarConceptoLaboratorio(tx, { piscina, actor, ahora: new Date(), lecturas: new Map(), efectos }, id, resultado.tipo, dto.concepto);
      }
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PISCINAS,
        entidad: "ResultadoLaboratorio",
        entidadId: id,
        accion: "REVISAR",
        empresaId: piscina.empresaId,
        conjuntoId: piscina.conjuntoId,
        actor: actorAuditoriaDe(actor),
        descripcion: dto.observaciones,
        datosAntes: { concepto: resultado.concepto },
        datosDespues: { concepto: dto.concepto ?? resultado.concepto },
      });
    });
    await this.enviarEfectos(piscina, actor, efectos);
    return this.prisma.resultadoLaboratorio.findUniqueOrThrow({ where: { id } });
  }

  async listarLaboratorios(actor: ActorModulo, filtros: { piscinaId?: number; conjuntoId?: string; pendientes?: boolean }) {
    return this.prisma.resultadoLaboratorio.findMany({
      where: {
        piscina: filtroPiscinasVisibles(actor),
        piscinaId: filtros.piscinaId,
        conjuntoId: filtros.conjuntoId,
        ...(filtros.pendientes ? { OR: [{ concepto: "PENDIENTE" }, { revisadoEn: null }] } : {}),
      },
      include: { piscina: { select: { nombre: true } } },
      orderBy: { fechaMuestra: "desc" },
      take: 500,
    });
  }

  // ------------------------------------------------------------ núcleo interno

  private async procesarResultado(
    tx: Tx,
    ctx: Contexto,
    parametro: ParametroMotor,
    resultadoId: number,
    valor: number | null,
    evaluacion: Evaluacion,
  ) {
    const alerta = await tx.alertaPiscina.findFirst({
      where: { piscinaId: ctx.piscina.id, parametroId: parametro.id, tipo: "PARAMETRO", estado: { in: [...ESTADOS_ALERTA_ABIERTA] } },
    });
    const tratamiento = alerta
      ? await tx.tratamientoPiscina.findFirst({
          where: { alertaId: alerta.id },
          orderBy: { creadoEn: "desc" },
          include: { tarea: { select: { id: true, estado: true } } },
        })
      : null;

    if (evaluacion.semaforo === "VERDE") {
      if (!alerta) return;
      if (tratamiento?.estado === "AUTORIZADO" && tareaAplicada(tratamiento.tarea?.estado)) {
        const aplicada = await this.cantidadAplicada(tx, tratamiento.id);
        await tx.tratamientoPiscina.update({
          where: { id: tratamiento.id },
          data: { estado: "VERIFICADO_EFECTIVO", verificacionResultadoId: resultadoId, verificadoEn: ctx.ahora, ...aplicada },
        });
      } else {
        await this.cancelarTratamientosActivos(tx, alerta.id, `${parametro.nombre} volvió al rango sin aplicar el tratamiento.`);
      }
      await this.cerrarAlerta(tx, alerta.id, "RESUELTA", `Medición en rango (resultado #${resultadoId}).`, ctx.actor.id);
      return;
    }

    const nivel = evaluacion.semaforo as "AMARILLO" | "ROJO";
    if (!alerta) {
      const nueva = await tx.alertaPiscina.create({
        data: {
          piscinaId: ctx.piscina.id,
          empresaId: ctx.piscina.empresaId,
          conjuntoId: ctx.piscina.conjuntoId,
          tipo: "PARAMETRO",
          parametroId: parametro.id,
          nivel,
          mensaje: `${parametro.nombre}: ${evaluacion.mensaje}`,
          resultadoOrigenId: resultadoId,
          ultimoResultadoId: resultadoId,
          claveAbierta: `${ctx.piscina.id}:PARAMETRO:${parametro.id}`,
        },
      });
      this.recomendar(ctx, parametro, evaluacion, nivel);
      await this.proponerTratamiento(tx, ctx, parametro, { id: nueva.id, nivel }, resultadoId, valor, evaluacion);
      return;
    }

    const escala = empeora(alerta.nivel as Semaforo, nivel);
    await tx.alertaPiscina.update({
      where: { id: alerta.id },
      data: {
        ultimoResultadoId: resultadoId,
        mensaje: `${parametro.nombre}: ${evaluacion.mensaje}`,
        ...(escala ? { nivel, escalamientos: { increment: 1 } } : {}),
      },
    });
    if (escala) {
      this.recomendar(ctx, parametro, evaluacion, nivel);
      ctx.efectos.avisos.push({
        alertaId: alerta.id,
        nivel,
        titulo: `Empeoró ${parametro.nombre} en ${ctx.piscina.nombre}`,
        mensaje: evaluacion.mensaje,
      });
    }

    if (tratamiento?.estado === "AUTORIZADO" && tareaAplicada(tratamiento.tarea?.estado)) {
      const aplicada = await this.cantidadAplicada(tx, tratamiento.id);
      await tx.tratamientoPiscina.update({
        where: { id: tratamiento.id },
        data: { estado: "NO_EFECTIVO", verificacionResultadoId: resultadoId, verificadoEn: ctx.ahora, ...aplicada },
      });
      await tx.alertaPiscina.update({ where: { id: alerta.id }, data: { estado: "ABIERTA", escalamientos: { increment: 1 } } });
      ctx.efectos.avisos.push({
        alertaId: alerta.id,
        nivel,
        titulo: `Tratamiento no efectivo en ${ctx.piscina.nombre}`,
        mensaje: `${parametro.nombre} sigue fuera de rango después del tratamiento. Requiere reevaluación.`,
      });
      // Reevaluación escalada: la nueva propuesta siempre pide aprobación.
      await this.proponerTratamiento(tx, ctx, parametro, { id: alerta.id, nivel: "ROJO" }, resultadoId, valor, evaluacion);
      return;
    }
    if (tratamiento?.estado === "AUTORIZADO" && tareaNoAplicada(tratamiento.tarea?.estado)) {
      await tx.tratamientoPiscina.update({ where: { id: tratamiento.id }, data: { estado: "NO_APLICADO" } });
      await this.proponerTratamiento(tx, ctx, parametro, { id: alerta.id, nivel }, resultadoId, valor, evaluacion);
      return;
    }
    if (!tratamiento || !(ESTADOS_TRATAMIENTO_ACTIVO as readonly string[]).includes(tratamiento.estado)) {
      await this.proponerTratamiento(tx, ctx, parametro, { id: alerta.id, nivel }, resultadoId, valor, evaluacion);
    }
    // Con un tratamiento en curso (tarea abierta, aprobación o revisión pendientes) solo se actualiza la alerta.
  }

  private async proponerTratamiento(
    tx: Tx,
    ctx: Contexto,
    parametro: ParametroMotor,
    alerta: { id: number; nivel: Semaforo },
    resultadoId: number,
    valor: number | string | Prisma.Decimal | null,
    evaluacion: Evaluacion,
  ) {
    const objetivo = (evaluacion.snapshot.objetivo as string | null) ?? null;
    const critica = alerta.nivel === "ROJO";
    const base = {
      piscinaId: ctx.piscina.id,
      empresaId: ctx.piscina.empresaId,
      conjuntoId: ctx.piscina.conjuntoId,
      alertaId: alerta.id,
      parametroId: parametro.id,
      valorInicial: valor === null ? null : new Prisma.Decimal(valor),
      objetivo: objetivo === null ? null : new Prisma.Decimal(objetivo),
      volumenUsadoM3: volumenParaDosificar(ctx.piscina),
    };

    const revision = async (motivo: string, calculo: Record<string, unknown>) => {
      const tratamiento = await tx.tratamientoPiscina.create({
        data: { ...base, estado: "REVISION_TECNICA", motivoRevision: motivo, calculoJson: calculo as Prisma.InputJsonValue },
      });
      const yaHayRevision = await tx.tarea.findFirst({
        where: {
          origenTipo: ORIGENES_TAREA.PISCINA_REVISION,
          origenId: alerta.id,
          estado: { in: ["ASIGNADA", "EN_PROCESO", "PENDIENTE_REPROGRAMACION"] },
        },
        select: { id: true },
      });
      if (!yaHayRevision) {
        const tareaId = await this.crearTarea(tx, ctx, {
          origen: ORIGENES_TAREA.PISCINA_REVISION,
          origenId: alerta.id,
          descripcion: `Revisión técnica — ${parametro.nombre} en ${ctx.piscina.nombre}: ${evaluacion.mensaje} ${MENSAJE_REVISION_TECNICA}. Motivo: ${motivo}`,
          prioridad: critica ? 1 : 2,
          plazoHoras: PLAZO_HORAS[critica ? "ROJO" : "AMARILLO"],
          minutos: MINUTOS_REVISION,
          operariosIds: [],
        });
        await tx.tratamientoPiscina.update({ where: { id: tratamiento.id }, data: { tareaId } });
      }
      ctx.efectos.avisos.push({
        alertaId: alerta.id,
        nivel: alerta.nivel,
        titulo: `Revisión técnica: ${parametro.nombre} en ${ctx.piscina.nombre}`,
        mensaje: `${MENSAJE_REVISION_TECNICA}. ${motivo}`,
      });
    };

    if (evaluacion.requiereRevisionTecnica) {
      await revision("El rango de este parámetro exige revisión técnica antes de tratar.", { resultadoId });
      return;
    }
    const necesaria = direccionNecesaria(valor, objetivo);
    if (!necesaria) {
      await revision("El rango vigente no tiene un valor objetivo para calcular la corrección.", { resultadoId });
      return;
    }

    const formulas = await tx.formulaDosificacion.findMany({
      where: { parametroId: parametro.id, estado: "VALIDADA", direccion: necesaria, producto: { activo: true, empresaId: ctx.piscina.empresaId } },
      include: { producto: { include: { insumo: { select: { id: true, nombre: true, unidad: true } } } } },
      orderBy: [{ productoId: "asc" }, { version: "desc" }],
    });
    const elegida = formulas[0] ?? null;
    const dosis = calcularDosis({
      volumenConfirmadoM3: ctx.piscina.volumenConfirmadoM3,
      valorActual: valor,
      objetivo,
      formula: elegida,
      lecturas: ctx.lecturas,
      critica,
    });
    if (!dosis.ok) {
      await revision(dosis.motivo, { ...dosis.traza, resultadoId });
      return;
    }

    // Incompatibilidades con otros tratamientos autorizados y aún abiertos en la piscina.
    const advertencias: string[] = [];
    const otros = await tx.tratamientoPiscina.findMany({
      where: { piscinaId: ctx.piscina.id, estado: "AUTORIZADO", productoId: { not: null }, alertaId: { not: alerta.id } },
      select: { productoId: true, producto: { select: { insumo: { select: { nombre: true } } } } },
    });
    if (otros.length && elegida) {
      const incompatibles = await tx.incompatibilidadQuimica.findMany({
        where: { productoId: elegida.productoId, incompatibleConId: { in: otros.map((o) => o.productoId!) } },
        include: { incompatibleCon: { select: { insumo: { select: { nombre: true } } } } },
      });
      for (const inc of incompatibles) advertencias.push(`Incompatible con ${inc.incompatibleCon.insumo.nombre}: ${inc.motivo}`);
    }
    const requiereAprobacion = dosis.requiereAprobacion || advertencias.length > 0;
    const calculo = {
      ...dosis.traza,
      resultadoId,
      cantidadAAplicar: dosis.cantidadAAplicar.toString(),
      alternativas: formulas.slice(1).map((f) => ({ productoId: f.productoId, producto: f.producto.insumo.nombre, version: f.version })),
      advertencias,
      epp: elegida!.producto.epp,
      condicionesAplicacion: elegida!.producto.condicionesAplicacion,
      restricciones: elegida!.producto.restricciones,
    };

    const tratamiento = await tx.tratamientoPiscina.create({
      data: {
        ...base,
        estado: requiereAprobacion ? "PENDIENTE_APROBACION" : "AUTORIZADO",
        productoId: elegida!.productoId,
        formulaId: elegida!.id,
        formulaVersion: elegida!.version,
        cantidadRecomendada: dosis.cantidadRecomendada,
        cantidadAutorizada: requiereAprobacion ? null : dosis.cantidadAAplicar,
        unidad: dosis.unidad,
        escalonado: dosis.escalonado,
        requiereAprobacion,
        calculoJson: calculo as Prisma.InputJsonValue,
      },
      include: { alerta: true, parametro: true, producto: { include: { insumo: true } } },
    });

    if (requiereAprobacion) {
      ctx.efectos.avisos.push({
        alertaId: alerta.id,
        nivel: alerta.nivel,
        titulo: `Tratamiento por aprobar: ${parametro.nombre} en ${ctx.piscina.nombre}`,
        mensaje: `${dosis.cantidadAAplicar.toString()} ${dosis.unidad} de ${elegida!.producto.insumo.nombre}.${advertencias.length ? ` ${advertencias.join(" ")}` : ""}`,
      });
      return;
    }
    const tareaId = await this.crearTareaTratamiento(tx, ctx, tratamiento);
    await tx.tratamientoPiscina.update({ where: { id: tratamiento.id }, data: { tareaId } });
    await tx.alertaPiscina.update({ where: { id: alerta.id }, data: { estado: "EN_TRATAMIENTO" } });
  }

  private async crearTareaTratamiento(
    tx: Tx,
    ctx: Contexto,
    tratamiento: Prisma.TratamientoPiscinaGetPayload<{ include: { alerta: true; parametro: true; producto: { include: { insumo: true } } } }>,
  ): Promise<number> {
    const calculo = (tratamiento.calculoJson ?? {}) as Record<string, unknown>;
    const producto = tratamiento.producto!;
    const cantidad = tratamiento.cantidadAutorizada!;
    const critica = tratamiento.alerta.nivel === "ROJO";
    const epp = producto.epp.length ? ` EPP: ${producto.epp.join(", ")}.` : "";
    const espera = calculo.tiempoEsperaHoras ? ` Volver a medir después de ${calculo.tiempoEsperaHoras} h.` : " Volver a medir después de aplicar.";
    const escalonado = tratamiento.escalonado ? " Tratamiento escalonado: es la primera aplicación; no aplicar más hasta medir de nuevo." : "";
    const condiciones = producto.condicionesAplicacion ? ` Condiciones: ${producto.condicionesAplicacion}.` : "";
    const descripcion =
      `Corregir ${tratamiento.parametro?.nombre ?? "parámetro"} en ${ctx.piscina.nombre}: medido ${tratamiento.valorInicial?.toString() ?? "—"} ` +
      `${tratamiento.parametro?.unidad ?? ""}, objetivo ${tratamiento.objetivo?.toString() ?? "—"}. ` +
      `Aplicar ${cantidad.toString()} ${tratamiento.unidad ?? ""} de ${producto.insumo.nombre} (cantidad autorizada).` +
      `${condiciones}${epp}${escalonado}${espera} Si aplica una cantidad distinta, explique el motivo al cerrar.`;
    const cantidadInventario = convertirUnidad(cantidad, tratamiento.unidad ?? "", producto.insumo.unidad);
    return this.crearTarea(tx, ctx, {
      origen: ORIGENES_TAREA.PISCINA_ALERTA,
      origenId: tratamiento.alertaId,
      descripcion,
      prioridad: critica ? 1 : 2,
      plazoHoras: PLAZO_HORAS[critica ? "ROJO" : "AMARILLO"],
      minutos: MINUTOS_APLICACION,
      operariosIds: ctx.piscina.operariosIds,
      insumoId: producto.insumoId,
      consumoEstimado: cantidadInventario,
    });
  }

  private async crearTarea(
    tx: Tx,
    ctx: Contexto,
    datos: {
      origen: OrigenTarea;
      origenId: number;
      descripcion: string;
      prioridad: number;
      plazoHoras: number;
      minutos: number;
      operariosIds: string[];
      insumoId?: number;
      consumoEstimado?: Prisma.Decimal | null;
    },
  ): Promise<number> {
    const inicio = ctx.ahora;
    const tarea = await tx.tarea.create({
      data: {
        descripcion: datos.descripcion.slice(0, 1900),
        fechaInicio: inicio,
        fechaFin: new Date(inicio.getTime() + datos.plazoHoras * 3600_000),
        duracionMinutos: datos.minutos,
        prioridad: datos.prioridad,
        estado: "ASIGNADA",
        tipo: "CORRECTIVA",
        borrador: false,
        conjuntoId: ctx.piscina.conjuntoId,
        ubicacionId: ctx.piscina.ubicacionId,
        elementoId: ctx.piscina.elementoId,
        supervisorId: ctx.piscina.supervisorId,
        origenTipo: datos.origen,
        origenId: datos.origenId,
        insumoPrincipalId: datos.insumoId ?? null,
        consumoTotalEstimado: datos.consumoEstimado ?? null,
        operarios: datos.operariosIds.length ? { connect: datos.operariosIds.map((id) => ({ id })) } : undefined,
      },
      select: { id: true, descripcion: true },
    });
    ctx.efectos.tareas.push({ tareaId: tarea.id, descripcion: tarea.descripcion, operariosIds: datos.operariosIds });
    return tarea.id;
  }

  private async aplicarConceptoLaboratorio(tx: Tx, ctx: Contexto, laboratorioId: number, tipo: string, concepto: string) {
    const clave = `${ctx.piscina.id}:LABORATORIO:${tipo}`;
    const abierta = await tx.alertaPiscina.findUnique({ where: { claveAbierta: clave } });
    if (concepto === "FAVORABLE") {
      if (abierta) {
        await this.cancelarTratamientosActivos(tx, abierta.id, "Nuevo resultado de laboratorio favorable.");
        await this.cerrarAlerta(tx, abierta.id, "RESUELTA", `Resultado de laboratorio favorable (#${laboratorioId}).`, ctx.actor.id);
      }
      return;
    }
    if (concepto !== "DESFAVORABLE") return;
    const nivel: Semaforo = tipo === "MICROBIOLOGICO" ? "ROJO" : "AMARILLO";
    const alertaId =
      abierta?.id ??
      (
        await tx.alertaPiscina.create({
          data: {
            piscinaId: ctx.piscina.id,
            empresaId: ctx.piscina.empresaId,
            conjuntoId: ctx.piscina.conjuntoId,
            tipo: "LABORATORIO",
            nivel,
            mensaje: `Resultado ${tipo === "MICROBIOLOGICO" ? "microbiológico" : "fisicoquímico"} desfavorable.`,
            laboratorioId,
            claveAbierta: clave,
          },
        })
      ).id;
    if (abierta) {
      await tx.alertaPiscina.update({ where: { id: abierta.id }, data: { laboratorioId, escalamientos: { increment: 1 } } });
    }
    await tx.resultadoLaboratorio.update({ where: { id: laboratorioId }, data: { alertaId } });
    // Nunca dosis automática para un laboratorio: protocolo + revisión técnica.
    const motivo =
      tipo === "MICROBIOLOGICO"
        ? "Resultado microbiológico desfavorable: aplicar el protocolo específico con revisión técnica. No se calcula tratamiento químico ordinario."
        : "Resultado fisicoquímico de laboratorio desfavorable: requiere revisión técnica.";
    await tx.tratamientoPiscina.create({
      data: {
        piscinaId: ctx.piscina.id,
        empresaId: ctx.piscina.empresaId,
        conjuntoId: ctx.piscina.conjuntoId,
        alertaId,
        estado: "REVISION_TECNICA",
        motivoRevision: motivo,
        calculoJson: { laboratorioId } as Prisma.InputJsonValue,
      },
    });
    const yaHay = await tx.tarea.findFirst({
      where: { origenTipo: ORIGENES_TAREA.PISCINA_LABORATORIO, origenId: alertaId, estado: { in: ["ASIGNADA", "EN_PROCESO", "PENDIENTE_REPROGRAMACION"] } },
      select: { id: true },
    });
    if (!yaHay) {
      await this.crearTarea(tx, ctx, {
        origen: ORIGENES_TAREA.PISCINA_LABORATORIO,
        origenId: alertaId,
        descripcion: `Revisión técnica por laboratorio en ${ctx.piscina.nombre}: ${motivo}`,
        prioridad: 1,
        plazoHoras: PLAZO_HORAS.ROJO,
        minutos: MINUTOS_REVISION,
        operariosIds: [],
      });
    }
    ctx.efectos.recomendaciones.push(
      tipo === "MICROBIOLOGICO"
        ? `Evalúe restringir ${ctx.piscina.nombre}: resultado microbiológico desfavorable.`
        : `Revise ${ctx.piscina.nombre}: resultado de laboratorio desfavorable.`,
    );
    ctx.efectos.avisos.push({ alertaId, nivel, titulo: `Laboratorio desfavorable en ${ctx.piscina.nombre}`, mensaje: motivo });
  }

  private recomendar(ctx: Contexto, parametro: ParametroMotor, evaluacion: Evaluacion, nivel: "AMARILLO" | "ROJO") {
    const restricciones = evaluacion.snapshot.restriccionesUso as string | null;
    if (nivel === "ROJO") {
      ctx.efectos.recomendaciones.push(
        `Desviación crítica de ${parametro.nombre} en ${ctx.piscina.nombre}: evalúe restringir el uso.${restricciones ? ` ${restricciones}` : ""}`,
      );
    }
    const acciones = evaluacion.snapshot.accionesRecomendadas as string | null;
    if (acciones) ctx.efectos.recomendaciones.push(`${parametro.nombre}: ${acciones}`);
  }

  private async cerrarAlerta(tx: Tx, alertaId: number, estado: "RESUELTA" | "DESCARTADA", motivo: string, actorId: string) {
    await tx.alertaPiscina.update({
      where: { id: alertaId },
      data: { estado, claveAbierta: null, cerradaEn: new Date(), cerradaPorId: actorId, motivoCierre: motivo },
    });
  }

  /** Cancela tratamientos sin ejecutar; su tarea, si nadie la empezó, queda como no completada con el motivo. */
  private async cancelarTratamientosActivos(tx: Tx, alertaId: number, motivo: string) {
    const activos = await tx.tratamientoPiscina.findMany({
      where: { alertaId, estado: { in: [...ESTADOS_TRATAMIENTO_ACTIVO] } },
      include: { tarea: { select: { id: true, estado: true } } },
    });
    for (const t of activos) {
      if (t.estado === "AUTORIZADO" && tareaAplicada(t.tarea?.estado)) continue;
      await tx.tratamientoPiscina.update({ where: { id: t.id }, data: { estado: "CANCELADO", observacionVerificacion: motivo } });
      if (t.tarea?.estado === "ASIGNADA") {
        await tx.tarea.update({
          where: { id: t.tarea.id },
          data: { estado: "NO_COMPLETADA", observaciones: `No requerida: ${motivo} No aplicar el producto.`, finalizadaPorRol: "SISTEMA" },
        });
      }
    }
    const revisiones = await tx.tarea.findMany({
      where: {
        origenId: alertaId,
        origenTipo: { in: [ORIGENES_TAREA.PISCINA_REVISION, ORIGENES_TAREA.PISCINA_LABORATORIO] },
        estado: "ASIGNADA",
      },
      select: { id: true },
    });
    for (const r of revisiones) {
      await tx.tarea.update({ where: { id: r.id }, data: { estado: "NO_COMPLETADA", observaciones: `No requerida: ${motivo}`, finalizadaPorRol: "SISTEMA" } });
    }
  }

  /** Cantidad realmente aplicada: los consumos que registró el cierre de la tarea. */
  private async cantidadAplicada(tx: Tx | PrismaClient, tratamientoId: number) {
    const t = await tx.tratamientoPiscina.findUnique({
      where: { id: tratamientoId },
      select: {
        tareaId: true,
        unidad: true,
        cantidadAutorizada: true,
        producto: { select: { insumoId: true, insumo: { select: { unidad: true } } } },
        tarea: { select: { observaciones: true } },
      },
    });
    if (!t?.tareaId || !t.producto) return {};
    const suma = await tx.consumoInsumo.aggregate({
      where: { tareaId: t.tareaId, insumoId: t.producto.insumoId, tipo: "SALIDA" },
      _sum: { cantidad: true },
    });
    const enInventario = suma._sum.cantidad;
    if (!enInventario) return {};
    const enUnidad = convertirUnidad(enInventario, t.producto.insumo.unidad, t.unidad ?? t.producto.insumo.unidad) ?? enInventario;
    const distinta = t.cantidadAutorizada && !enUnidad.equals(t.cantidadAutorizada);
    return {
      cantidadAplicada: enUnidad.toDecimalPlaces(4),
      motivoDiferencia: distinta ? t.tarea?.observaciones ?? "Diferente a la autorizada (sin motivo registrado)." : null,
    };
  }

  private async lecturasVigentes(tx: Tx, piscinaId: number, ahora: Date): Promise<Map<string, LecturaVigente>> {
    const lecturas = (await ultimasLecturas(tx, [piscinaId], new Date(ahora.getTime() - 24 * 3600_000))).get(piscinaId);
    const mapa = new Map<string, LecturaVigente>();
    for (const l of lecturas?.values() ?? []) mapa.set(l.codigo, { estadoDato: l.estadoDato, valor: l.valor });
    return mapa;
  }

  private async cargarPiscina(id: number): Promise<PiscinaMotor> {
    const p = await this.prisma.piscina.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        nombre: true,
        tipo: true,
        empresaId: true,
        conjuntoId: true,
        elementoId: true,
        volumenConfirmadoM3: true,
        supervisorId: true,
        activo: true,
        conjunto: { select: { nombre: true } },
        elemento: { select: { ubicacionId: true } },
        operarios: { select: { id: true } },
      },
    });
    return {
      id: p.id,
      nombre: p.nombre,
      tipo: p.tipo,
      empresaId: p.empresaId,
      conjuntoId: p.conjuntoId,
      conjuntoNombre: p.conjunto.nombre,
      elementoId: p.elementoId,
      ubicacionId: p.elemento.ubicacionId,
      volumenConfirmadoM3: p.volumenConfirmadoM3,
      supervisorId: p.supervisorId,
      operariosIds: p.operarios.map((o) => o.id),
      activo: p.activo,
    };
  }

  private async cargarParametros(empresaId: string, ids: number[]): Promise<Map<number, ParametroMotor>> {
    const parametros = await this.prisma.parametroAgua.findMany({
      where: { id: { in: ids }, empresaId },
      include: { rangos: true },
    });
    if (parametros.length !== new Set(ids).size) {
      throw errorAplicacion(400, "Hay parámetros que no existen en la empresa.", "PARAMETRO_INVALIDO");
    }
    const inactivo = parametros.find((p) => !p.activo);
    if (inactivo) throw errorAplicacion(400, `El parámetro ${inactivo.nombre} está inactivo.`, "PARAMETRO_INACTIVO");
    return new Map(parametros.map((p) => [p.id, { id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, rangos: p.rangos }]));
  }

  private buscarPorClienteId(clienteMedicionId: string) {
    return this.prisma.medicionPiscina.findUnique({ where: { clienteMedicionId }, select: { id: true, piscinaId: true } });
  }

  private async resumenMedicion(medicionId: number) {
    const medicion = await this.prisma.medicionPiscina.findUniqueOrThrow({
      where: { id: medicionId },
      include: incluirMedicion,
    });
    const alertas = await this.prisma.alertaPiscina.findMany({
      where: { piscinaId: medicion.piscinaId, estado: { in: [...ESTADOS_ALERTA_ABIERTA] } },
      include: {
        parametro: { select: { codigo: true, nombre: true, unidad: true } },
        tratamientos: {
          orderBy: { creadoEn: "desc" },
          take: 1,
          include: {
            producto: { select: { insumo: { select: { nombre: true } } } },
            tarea: { select: { id: true, estado: true, fechaFin: true } },
          },
        },
      },
    });
    return {
      medicion: serializarMedicion(medicion),
      alertasAbiertas: alertas.map((a) => ({
        id: a.id,
        tipo: a.tipo,
        nivel: a.nivel,
        estado: a.estado,
        mensaje: a.mensaje,
        parametro: a.parametro,
        tratamiento: a.tratamientos[0] ? serializarTratamiento(a.tratamientos[0]) : null,
      })),
    };
  }

  private async exigirTratamiento(actor: ActorModulo, id: number) {
    const tratamiento = await this.prisma.tratamientoPiscina.findFirst({
      where: { id, piscina: filtroPiscinasVisibles(actor) },
    });
    if (!tratamiento) throw errorAplicacion(404, "Tratamiento no encontrado", "NO_ENCONTRADO");
    return tratamiento;
  }

  private async obtenerTratamiento(actor: ActorModulo, id: number) {
    const lista = await this.listarTratamientos(actor, {});
    return lista.find((t) => t.id === id) ?? null;
  }

  private async enviarEfectos(piscina: PiscinaMotor, actor: ActorModulo, efectos: Efectos) {
    try {
      for (const tarea of efectos.tareas) {
        await this.notificaciones.notificarAsignacionTareaOperarios({
          tareaId: tarea.tareaId,
          descripcionTarea: tarea.descripcion,
          conjuntoId: piscina.conjuntoId,
          operariosIds: tarea.operariosIds,
          asignadorId: actor.id,
        });
      }
      if (!efectos.avisos.length) return;
      const jefes = await this.prisma.jefeOperaciones.findMany({ where: { empresaId: piscina.empresaId }, select: { id: true } });
      const destinatarios = [piscina.supervisorId, ...jefes.map((j) => j.id)].filter((id): id is string => !!id && id !== actor.id);
      // Un solo aviso por alerta en esta operación (evita saturar).
      const porAlerta = new Map<number, Aviso>();
      for (const aviso of efectos.avisos) porAlerta.set(aviso.alertaId, aviso);
      for (const aviso of porAlerta.values()) {
        await this.notificaciones.crearParaUsuarios({
          usuarioIds: destinatarios,
          tipo: aviso.nivel === "ROJO" ? "PISCINA_ALERTA_CRITICA" : "PISCINA_ALERTA",
          titulo: aviso.titulo,
          mensaje: aviso.mensaje.slice(0, 480),
          referenciaTipo: "AlertaPiscina",
          referenciaId: aviso.alertaId,
          data: { piscinaId: piscina.id, conjuntoId: piscina.conjuntoId },
        });
      }
    } catch (error) {
      // Best-effort: la medición y sus efectos ya quedaron guardados.
      console.error("[piscinas] No se pudieron enviar notificaciones:", (error as Error)?.message);
    }
  }
}

type MedicionConResultados = Prisma.MedicionPiscinaGetPayload<{
  include: { resultados: { include: { parametro: { select: { codigo: true; nombre: true } } } } };
}> & { operacion?: Prisma.RegistroOperacionPiscinaGetPayload<object> | null };

/** Bitácora del día (art. 16) en el tipo que guarda la base. */
export function datosOperacion(o: NonNullable<z.infer<typeof MedicionDTO>["operacion"]>) {
  const dec = (v: number | null | undefined) => (v === null || v === undefined ? null : new Prisma.Decimal(v));
  return {
    banistas: o.banistas ?? null,
    retrolavado: o.retrolavado ?? null,
    retrolavadoMin: o.retrolavadoMin ?? null,
    horasBomba: dec(o.horasBomba),
    aguaReposicionM3: dec(o.aguaReposicionM3),
    presionFiltro: dec(o.presionFiltro),
    fondoVisible: o.fondoVisible ?? null,
    averias: o.averias ?? null,
    mantenimientos: o.mantenimientos ?? null,
  };
}

export function serializarOperacion(o: Prisma.RegistroOperacionPiscinaGetPayload<object> | null | undefined) {
  if (!o) return null;
  const dec = (v: Prisma.Decimal | null) => (v === null ? null : v.toString());
  return {
    banistas: o.banistas,
    retrolavado: o.retrolavado,
    retrolavadoMin: o.retrolavadoMin,
    horasBomba: dec(o.horasBomba),
    aguaReposicionM3: dec(o.aguaReposicionM3),
    presionFiltro: dec(o.presionFiltro),
    fondoVisible: o.fondoVisible,
    averias: o.averias,
    mantenimientos: o.mantenimientos,
  };
}

const resumenResultado = (r: { codigo: string; estadoDato: string; valor: string | null; semaforo: string }) => ({
  parametro: r.codigo,
  estadoDato: r.estadoDato,
  valor: r.valor,
  semaforo: r.semaforo,
});

export function serializarMedicion(m: MedicionConResultados) {
  return {
    id: m.id,
    piscinaId: m.piscinaId,
    fechaHora: m.fechaHora,
    registradaPorId: m.registradaPorId,
    metodo: m.metodo,
    equipo: m.equipo,
    observaciones: m.observaciones,
    evidencias: m.evidencias,
    anulada: m.anulada,
    anuladaMotivo: m.anuladaMotivo,
    sinConexion: m.sinConexion,
    tareaId: m.tareaId,
    tardia: m.tardia,
    motivoTardia: m.motivoTardia,
    medidaPorId: m.medidaPorId,
    operacion: serializarOperacion(m.operacion),
    resultados: m.resultados.map((r) => ({
      id: r.id,
      parametroId: r.parametroId,
      codigo: r.parametro.codigo,
      parametro: r.parametro.nombre,
      estadoDato: r.estadoDato,
      valor: r.valor?.toString() ?? null,
      unidad: r.unidad,
      semaforo: r.semaforo,
      desviacion: r.desviacion?.toString() ?? null,
      motivo: r.motivo,
      mensaje: (r.evaluacionJson as Record<string, unknown>)?.mensaje ?? null,
      rango: {
        minimo: (r.evaluacionJson as Record<string, unknown>)?.minimo ?? null,
        maximo: (r.evaluacionJson as Record<string, unknown>)?.maximo ?? null,
        objetivo: (r.evaluacionJson as Record<string, unknown>)?.objetivo ?? null,
        version: (r.evaluacionJson as Record<string, unknown>)?.rangoVersion ?? null,
      },
    })),
  };
}

type TratamientoSerializable = Prisma.TratamientoPiscinaGetPayload<object> & {
  producto?: { insumo: { nombre: string }; epp?: string[] } | null;
  tarea?: { id: number; estado: string; fechaFin: Date } | null;
};

export function serializarTratamiento(t: TratamientoSerializable) {
  const dec = (v: Prisma.Decimal | null) => (v === null ? null : v.toString());
  const aplicadoPendiente = t.estado === "AUTORIZADO" && tareaAplicada(t.tarea?.estado);
  return {
    id: t.id,
    alertaId: t.alertaId,
    piscinaId: t.piscinaId,
    estado: t.estado,
    /** Estado para mostrar: "aplicado, pendiente de verificación" se deduce de la tarea. */
    estadoVisible: aplicadoPendiente ? "PENDIENTE_VERIFICACION" : t.estado,
    motivoRevision: t.motivoRevision,
    producto: t.producto?.insumo.nombre ?? null,
    epp: t.producto?.epp ?? [],
    formulaVersion: t.formulaVersion,
    volumenUsadoM3: dec(t.volumenUsadoM3),
    valorInicial: dec(t.valorInicial),
    objetivo: dec(t.objetivo),
    cantidadRecomendada: dec(t.cantidadRecomendada),
    cantidadAutorizada: dec(t.cantidadAutorizada),
    cantidadAplicada: dec(t.cantidadAplicada),
    unidad: t.unidad,
    escalonado: t.escalonado,
    requiereAprobacion: t.requiereAprobacion,
    motivoDiferencia: t.motivoDiferencia,
    calculo: t.calculoJson,
    tarea: t.tarea ?? null,
    aprobadoPorId: t.aprobadoPorId,
    aprobadoEn: t.aprobadoEn,
    verificadoEn: t.verificadoEn,
    observacionVerificacion: t.observacionVerificacion,
    creadoEn: t.creadoEn,
  };
}
