// src/services/piscinas/PanelPiscinasService.ts
//
// Panel general, indicadores y necesidades de químicos (docs/piscinas.md,
// secciones 19, 20 y 23). Cada indicador declara su numerador y denominador;
// sin denominador se devuelve null ("sin datos"), nunca un 100 % engañoso.
import { Prisma, type PrismaClient } from "@prisma/client";

import { errorAplicacion } from "../../aplicacion/contexto";
import { actorTienePermiso, type ActorModulo } from "../../controller/actorModulo";
import { ORIGENES_TAREA } from "../../utils/origenTarea";
import { convertirUnidad } from "../../utils/piscinas/dosificacion";
import { SolicitudInsumoService } from "../SolicitudInsumoServices";
import { costosDeInsumos } from "../insumos/CostoInsumoService";
import { claveReserva, disponibilidad, reservasActivas } from "../insumos/reservasInsumo";
import { exigirConjuntoDeEmpresa, filtroPiscinasVisibles } from "./alcance";
import { ESTADOS_TAREA_APLICADA, medicionesPendientes, tareaAplicada } from "./lecturas";

export type Indicador = {
  valor: number | null;
  numerador: number;
  denominador: number;
  definicion: string;
};

const ORIGENES_PISCINA = [ORIGENES_TAREA.PISCINA_ALERTA, ORIGENES_TAREA.PISCINA_REVISION, ORIGENES_TAREA.PISCINA_LABORATORIO];
const ESTADOS_TAREA_ABIERTA = ["ASIGNADA", "EN_PROCESO", "PENDIENTE_REPROGRAMACION"] as const;

function indicador(numerador: number, denominador: number, definicion: string): Indicador {
  return {
    valor: denominador > 0 ? Math.round((numerador / denominador) * 1000) / 10 : null,
    numerador,
    denominador,
    definicion,
  };
}

function periodoPorDefecto(desde?: Date, hasta?: Date) {
  const fin = hasta ?? new Date();
  const inicio = desde ?? new Date(fin.getTime() - 30 * 24 * 3600_000);
  return { inicio, fin };
}

export class PanelPiscinasService {
  constructor(private prisma: PrismaClient) {}

  async panel(actor: ActorModulo, filtros: { conjuntoId?: string; piscinaId?: number }) {
    const piscinas = await this.prisma.piscina.findMany({
      where: { AND: [filtroPiscinasVisibles(actor), { conjuntoId: filtros.conjuntoId, id: filtros.piscinaId }] },
      select: { id: true, conjuntoId: true, activo: true, estadoOperativo: true },
    });
    const ids = piscinas.map((p) => p.id);
    const activas = piscinas.filter((p) => p.activo);
    const ahora = new Date();
    const inicioMes = new Date(ahora.getFullYear(), ahora.getMonth(), 1);

    const [alertas, tareas, tratamientos, laboratorios, pendientes, consumos] = await Promise.all([
      this.prisma.alertaPiscina.groupBy({
        by: ["nivel"],
        where: { piscinaId: { in: ids }, estado: { in: ["ABIERTA", "EN_TRATAMIENTO"] } },
        _count: true,
      }),
      this.prisma.tarea.findMany({
        where: { origenTipo: { in: ORIGENES_PISCINA }, elemento: { piscina: { id: { in: ids } } }, estado: { in: [...ESTADOS_TAREA_ABIERTA] } },
        select: { fechaFin: true },
      }),
      this.prisma.tratamientoPiscina.findMany({
        where: { piscinaId: { in: ids }, estado: { in: ["AUTORIZADO", "PENDIENTE_APROBACION", "REVISION_TECNICA"] } },
        select: { estado: true, tarea: { select: { estado: true } } },
      }),
      this.prisma.resultadoLaboratorio.count({
        where: { piscinaId: { in: ids }, OR: [{ concepto: "PENDIENTE" }, { revisadoEn: null }] },
      }),
      medicionesPendientes(
        this.prisma,
        activas.map((p) => p.id),
        ahora,
      ),
      this.consumoQuimicos(actor, ids, inicioMes, ahora),
    ]);

    const contar = (nivel: string) => alertas.find((a) => a.nivel === nivel)?._count ?? 0;
    return {
      generadoEn: ahora,
      clientesConPiscinas: new Set(piscinas.map((p) => p.conjuntoId)).size,
      piscinasRegistradas: piscinas.length,
      piscinasActivas: activas.length,
      piscinasHabilitadas: activas.filter((p) => p.estadoOperativo === "HABILITADA").length,
      piscinasRestringidas: activas.filter((p) => ["RESTRINGIDA", "CERRADA_TEMPORALMENTE"].includes(p.estadoOperativo)).length,
      medicionesPendientes: pendientes.length,
      piscinasConMedicionesPendientes: new Set(pendientes.map((p) => p.piscinaId)).size,
      parametrosFueraDeRango: contar("AMARILLO") + contar("ROJO"),
      alertasCriticas: contar("ROJO"),
      correctivasPendientes: tareas.length,
      correctivasVencidas: tareas.filter((t) => t.fechaFin.getTime() < ahora.getTime()).length,
      tratamientosPorAprobar: tratamientos.filter((t) => t.estado === "PENDIENTE_APROBACION").length,
      tratamientosEnRevisionTecnica: tratamientos.filter((t) => t.estado === "REVISION_TECNICA").length,
      tratamientosPendientesVerificacion: tratamientos.filter((t) => t.estado === "AUTORIZADO" && tareaAplicada(t.tarea?.estado)).length,
      laboratoriosPendientes: laboratorios,
      consumoMes: consumos,
      cumplimientoPreventivoMes: await this.cumplimientoPreventivo(ids, inicioMes, ahora),
    };
  }

  async indicadores(actor: ActorModulo, filtros: { conjuntoId?: string; piscinaId?: number; desde?: Date; hasta?: Date }) {
    const { inicio, fin } = periodoPorDefecto(filtros.desde, filtros.hasta);
    const piscinas = await this.prisma.piscina.findMany({
      where: { AND: [filtroPiscinasVisibles(actor), { conjuntoId: filtros.conjuntoId, id: filtros.piscinaId, activo: true }] },
      select: { id: true, creadoEn: true },
    });
    const ids = piscinas.map((p) => p.id);

    // Cumplimiento de mediciones: por cada (piscina, parámetro obligatorio), las
    // programadas son las ventanas de su frecuencia dentro del periodo (desde que
    // existe la piscina); las realizadas, las ventanas con al menos una medición
    // válida. Así diez mediciones en una hora no compensan días sin medir.
    const configs = await this.prisma.piscinaParametroConfig.findMany({
      where: { piscinaId: { in: ids }, activo: true, obligatorio: true },
      select: { piscinaId: true, parametroId: true, frecuenciaHoras: true },
    });
    const resultados = await this.prisma.resultadoParametro.findMany({
      where: {
        estadoDato: "MEDIDO",
        medicion: { piscinaId: { in: ids }, anulada: false, fechaHora: { gte: inicio, lte: fin } },
      },
      select: { parametroId: true, semaforo: true, medicion: { select: { piscinaId: true, fechaHora: true } } },
    });
    let programadas = 0;
    let realizadas = 0;
    for (const config of configs) {
      const creada = piscinas.find((p) => p.id === config.piscinaId)!.creadoEn;
      const desde = creada.getTime() > inicio.getTime() ? creada : inicio;
      const ventanaMs = config.frecuenciaHoras * 3600_000;
      const ventanas = Math.floor((fin.getTime() - desde.getTime()) / ventanaMs);
      if (ventanas <= 0) continue;
      programadas += ventanas;
      const cubiertas = new Set<number>();
      for (const r of resultados) {
        if (r.medicion.piscinaId !== config.piscinaId || r.parametroId !== config.parametroId) continue;
        const indice = Math.floor((r.medicion.fechaHora.getTime() - desde.getTime()) / ventanaMs);
        if (indice >= 0 && indice < ventanas) cubiertas.add(indice);
      }
      realizadas += cubiertas.size;
    }

    const evaluables = resultados.filter((r) => r.semaforo !== "GRIS");
    const enRango = evaluables.filter((r) => r.semaforo === "VERDE").length;

    const tratamientos = await this.prisma.tratamientoPiscina.findMany({
      where: { piscinaId: { in: ids }, verificadoEn: { gte: inicio, lte: fin }, estado: { in: ["VERIFICADO_EFECTIVO", "NO_EFECTIVO"] } },
      select: { estado: true },
    });
    const efectivos = tratamientos.filter((t) => t.estado === "VERIFICADO_EFECTIVO").length;

    const correctivas = await this.prisma.tarea.findMany({
      where: {
        origenTipo: { in: ORIGENES_PISCINA },
        elemento: { piscina: { id: { in: ids } } },
        fechaFin: { gte: inicio, lte: fin },
      },
      select: { estado: true, fechaFin: true, fechaFinalizarTarea: true, fechaVerificacion: true, fechaInicio: true },
    });
    const cerradasATiempo = correctivas.filter((t) => {
      if (!(ESTADOS_TAREA_APLICADA as readonly string[]).includes(t.estado)) return false;
      const cierre = t.fechaFinalizarTarea ?? t.fechaVerificacion;
      return !!cierre && cierre.getTime() <= t.fechaFin.getTime();
    }).length;

    const alertasCerradas = await this.prisma.alertaPiscina.findMany({
      where: { piscinaId: { in: ids }, estado: "RESUELTA", cerradaEn: { gte: inicio, lte: fin } },
      select: { abiertaEn: true, cerradaEn: true, parametroId: true, parametro: { select: { nombre: true } } },
    });
    const horasCorreccion = alertasCerradas.map((a) => (a.cerradaEn!.getTime() - a.abiertaEn.getTime()) / 3600_000);
    const respuestas = correctivas
      .map((t) => t.fechaFinalizarTarea ?? t.fechaVerificacion)
      .filter((d): d is Date => !!d);
    const horasRespuesta = correctivas
      .filter((t) => t.fechaFinalizarTarea ?? t.fechaVerificacion)
      .map((t) => ((t.fechaFinalizarTarea ?? t.fechaVerificacion)!.getTime() - t.fechaInicio.getTime()) / 3600_000);

    const recurrentes = new Map<string, number>();
    const todasAlertas = await this.prisma.alertaPiscina.findMany({
      where: { piscinaId: { in: ids }, abiertaEn: { gte: inicio, lte: fin }, tipo: "PARAMETRO" },
      select: { parametro: { select: { nombre: true } } },
    });
    for (const a of todasAlertas) {
      const nombre = a.parametro?.nombre ?? "—";
      recurrentes.set(nombre, (recurrentes.get(nombre) ?? 0) + 1);
    }

    const restricciones = await this.prisma.piscinaEstadoHistorial.count({
      where: { piscinaId: { in: ids }, creadoEn: { gte: inicio, lte: fin }, estadoNuevo: { in: ["RESTRINGIDA", "CERRADA_TEMPORALMENTE"] } },
    });

    const promedio = (valores: number[]) =>
      valores.length ? Math.round((valores.reduce((a, b) => a + b, 0) / valores.length) * 10) / 10 : null;

    return {
      periodo: { desde: inicio, hasta: fin },
      cumplimientoMediciones: indicador(
        realizadas,
        programadas,
        "Ventanas de frecuencia con al menos una medición válida / ventanas programadas de los parámetros obligatorios.",
      ),
      cumplimientoPreventivo: await this.cumplimientoPreventivo(ids, inicio, fin),
      conformidadParametros: indicador(enRango, evaluables.length, "Resultados evaluables en rango / resultados evaluables (sin grises)."),
      efectividadTratamientos: indicador(efectivos, tratamientos.length, "Tratamientos verificados efectivos / tratamientos con verificación realizada."),
      cumplimientoCorrectivo: indicador(
        cerradasATiempo,
        correctivas.length,
        "Correctivas de piscina ejecutadas a tiempo / correctivas con fecha límite en el periodo.",
      ),
      tiempoPromedioRespuestaHoras: promedio(horasRespuesta),
      tiempoPromedioCorreccionHoras: promedio(horasCorreccion),
      respuestasRegistradas: respuestas.length,
      desviacionesRecurrentes: [...recurrentes.entries()]
        .map(([parametro, veces]) => ({ parametro, veces }))
        .sort((a, b) => b.veces - a.veces),
      restriccionesEnPeriodo: restricciones,
      consumoQuimico: await this.consumoQuimicos(actor, ids, inicio, fin),
      verificacionesPendientes: (
        await this.prisma.tratamientoPiscina.findMany({
          where: { piscinaId: { in: ids }, estado: "AUTORIZADO" },
          select: { tarea: { select: { estado: true } } },
        })
      ).filter((t) => tareaAplicada(t.tarea?.estado)).length,
    };
  }

  /**
   * Necesidades de químicos por conjunto y producto: lo reservado (tratamientos
   * autorizados sin aplicar + recursos RESERVADOS de órdenes de servicio,
   * src/services/insumos/reservasInsumo.ts) contra las existencias del
   * inventario del conjunto. Es una NECESIDAD estimada; la compra se autoriza
   * aparte (solicitud de insumos). El costo del faltante solo sale con
   * `cotizaciones.costos_ver`.
   */
  async necesidadesQuimicos(actor: ActorModulo) {
    const conjuntoIds = (
      await this.prisma.piscina.findMany({ where: filtroPiscinasVisibles(actor), select: { conjuntoId: true }, distinct: ["conjuntoId"] })
    ).map((p) => p.conjuntoId);
    if (!conjuntoIds.length) return [];
    const quimicos = await this.prisma.productoQuimico.findMany({
      where: { empresaId: actor.empresaId },
      select: { insumoId: true, insumo: { select: { nombre: true, unidad: true } } },
    });
    if (!quimicos.length) return [];
    const { reservas, sinConvertir } = await reservasActivas(this.prisma, actor.empresaId, {
      conjuntoIds,
      insumoIds: quimicos.map((q) => q.insumoId),
    });
    const pares = [...new Map(reservas.map((r) => [claveReserva(r.conjuntoId, r.insumoId), { conjuntoId: r.conjuntoId, insumoId: r.insumoId }])).values()];
    const [disp, conjuntos, costos] = await Promise.all([
      disponibilidad(this.prisma, actor.empresaId, pares),
      this.prisma.conjunto.findMany({ where: { nit: { in: pares.map((p) => p.conjuntoId) } }, select: { nit: true, nombre: true } }),
      actorTienePermiso(actor, "cotizaciones.costos_ver").then((ver) =>
        ver ? costosDeInsumos(this.prisma, actor.empresaId, pares.map((p) => p.insumoId)) : null,
      ),
    ]);
    const suma = (lista: typeof reservas) => lista.reduce((a, r) => a.add(r.cantidad), new Prisma.Decimal(0));
    return pares.map((p) => {
      const d = disp.get(claveReserva(p.conjuntoId, p.insumoId))!;
      const quimico = quimicos.find((q) => q.insumoId === p.insumoId)!;
      const faltante = d.reservado.sub(d.existencias);
      const faltanteFinal = faltante.greaterThan(0) ? faltante.toDecimalPlaces(4) : new Prisma.Decimal(0);
      const unitario = costos?.get(p.insumoId);
      return {
        conjuntoId: p.conjuntoId,
        conjunto: conjuntos.find((c) => c.nit === p.conjuntoId)?.nombre ?? p.conjuntoId,
        insumoId: p.insumoId,
        producto: quimico.insumo.nombre,
        unidad: quimico.insumo.unidad,
        // Total reservado (nombre anterior, se conserva para la app).
        cantidadAutorizadaPendiente: d.reservado.toString(),
        reservadoTratamientos: suma(d.reservas.filter((r) => r.origen === "TRATAMIENTO_PISCINA")).toString(),
        reservadoOrdenes: suma(d.reservas.filter((r) => r.origen === "ORDEN_SERVICIO")).toString(),
        existencias: d.existencias.toString(),
        disponible: d.disponible.toString(),
        faltante: faltanteFinal.toString(),
        costoFaltante: unitario && faltanteFinal.greaterThan(0) ? unitario.mul(faltanteFinal).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toString() : null,
        tratamientosSinConversionDeUnidad: sinConvertir,
      };
    });
  }

  /** Crea una solicitud de insumos normal del conjunto (no es una compra: se aprueba aparte). */
  async generarSolicitud(actor: ActorModulo, dto: { conjuntoId: string; items: Array<{ insumoId: number; cantidad: number }> }) {
    await exigirConjuntoDeEmpresa(this.prisma, actor, dto.conjuntoId);
    const validos = await this.prisma.insumo.count({
      where: { id: { in: dto.items.map((i) => i.insumoId) }, empresaId: actor.empresaId },
    });
    if (validos !== new Set(dto.items.map((i) => i.insumoId)).size) {
      throw errorAplicacion(400, "Hay insumos que no son de la empresa.", "INSUMO_INVALIDO");
    }
    return new SolicitudInsumoService(this.prisma).crear(
      { conjuntoId: dto.conjuntoId, empresaId: actor.empresaId, items: dto.items },
      actor.id,
    );
  }

  /** Consumo de químicos en cierres de correcciones; el costo solo con `cotizaciones.costos_ver`. */
  private async consumoQuimicos(actor: ActorModulo, piscinaIds: number[], desde: Date, hasta: Date) {
    if (!piscinaIds.length) return [];
    const filas = await this.prisma.consumoInsumo.groupBy({
      by: ["insumoId"],
      where: {
        tipo: "SALIDA",
        fecha: { gte: desde, lte: hasta },
        tarea: { origenTipo: ORIGENES_TAREA.PISCINA_ALERTA, elemento: { piscina: { id: { in: piscinaIds } } } },
      },
      _sum: { cantidad: true },
    });
    const insumos = await this.prisma.insumo.findMany({
      where: { id: { in: filas.map((f) => f.insumoId) } },
      select: { id: true, nombre: true, unidad: true },
    });
    const costos = (await actorTienePermiso(actor, "cotizaciones.costos_ver"))
      ? await costosDeInsumos(this.prisma, actor.empresaId, filas.map((f) => f.insumoId))
      : null;
    return filas.map((f) => {
      const cantidad = f._sum.cantidad ?? new Prisma.Decimal(0);
      const unitario = costos?.get(f.insumoId);
      return {
        insumoId: f.insumoId,
        producto: insumos.find((i) => i.id === f.insumoId)?.nombre ?? String(f.insumoId),
        unidad: insumos.find((i) => i.id === f.insumoId)?.unidad ?? "",
        cantidad: cantidad.toString(),
        // null: sin permiso de costos o sin costo registrado para el insumo.
        costo: unitario ? unitario.mul(cantidad).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toString() : null,
      };
    });
  }

  private async cumplimientoPreventivo(piscinaIds: number[], desde: Date, hasta: Date): Promise<Indicador> {
    if (!piscinaIds.length) return indicador(0, 0, "Preventivas de piscina aceptadas / preventivas programadas en el periodo.");
    const tareas = await this.prisma.tarea.findMany({
      where: {
        tipo: "PREVENTIVA",
        borrador: false,
        elemento: { piscina: { id: { in: piscinaIds } } },
        fechaFin: { gte: desde, lte: hasta },
      },
      select: { estado: true },
    });
    const aceptadas = tareas.filter((t) => t.estado === "APROBADA" || t.estado === "COMPLETADA").length;
    return indicador(aceptadas, tareas.length, "Preventivas de piscina aceptadas / preventivas programadas en el periodo.");
  }
}
