// src/services/comercial/PanelComercialService.ts
//
// Indicadores comerciales (docs/comercial.md, sección 52) con estados
// separados (el prototipo mezclaba borradores con pendientes y dividía la
// aprobación entre todas las cotizaciones). Definiciones:
//   - Valor de una cotización = total de su versión actual.
//   - Tasa de conversión = aprobadas / decididas (aprobadas + rechazadas + vencidas).
//   - Tiempo de aprobación = días entre la emisión y la aprobación.
//   - Rentabilidad estimada = precio antes de IVA − costos estimados (solo con
//     permiso de costos); real = precio − costo real de los recursos de la orden.
import { Prisma, type PrismaClient } from "@prisma/client";
import type { z } from "zod";

import type { ActorModulo } from "../../controller/actorModulo";
import type { FiltroComercialDTO } from "../../model/Comercial";
import { estadoVisibleCotizacion } from "./CotizacionService";

const CERO = new Prisma.Decimal(0);

type Acumulado = { cantidad: number; valor: Prisma.Decimal };

function sumar(a: Acumulado, valor: Prisma.Decimal): Acumulado {
  return { cantidad: a.cantidad + 1, valor: a.valor.add(valor) };
}

function texto(a: Acumulado) {
  return { cantidad: a.cantidad, valor: a.valor.toString() };
}

export class PanelComercialService {
  constructor(private prisma: PrismaClient) {}

  async panel(actor: ActorModulo, filtros: z.infer<typeof FiltroComercialDTO>, verCostos: boolean) {
    const cotizaciones = await this.prisma.cotizacion.findMany({
      where: {
        empresaId: actor.empresaId,
        ...(filtros.lineaCodigo ? { linea: { codigo: filtros.lineaCodigo } } : {}),
        ...(filtros.clienteId ? { clienteId: filtros.clienteId } : {}),
        ...(filtros.responsableId ? { responsableId: filtros.responsableId } : {}),
        ...(filtros.desde || filtros.hasta ? { creadoEn: { gte: filtros.desde, lte: filtros.hasta } } : {}),
      },
      include: {
        linea: { select: { codigo: true, nombre: true } },
        cliente: { select: { nombre: true, conjunto: { select: { nombre: true } } } },
        versiones: {
          orderBy: { numero: "desc" },
          take: 1,
          include: { decision: { select: { fecha: true, decision: true } }, costos: verCostos ? { select: { total: true } } : false },
        },
      },
    });

    const vacio = (): Acumulado => ({ cantidad: 0, valor: CERO });
    const porEstado = new Map<string, Acumulado>();
    const porLinea = new Map<string, Acumulado>();
    const porCliente = new Map<string, Acumulado>();
    const porResponsable = new Map<string, Acumulado>();
    let diasAprobacion: number[] = [];
    let rentabilidadEstimada = CERO;
    let conCostos = 0;
    const ahora = new Date();

    for (const c of cotizaciones) {
      const v = c.versiones[0];
      if (!v) continue;
      const estado = estadoVisibleCotizacion(c.estado, v, ahora);
      porEstado.set(estado, sumar(porEstado.get(estado) ?? vacio(), v.total));
      if (estado !== "ANULADA" && estado !== "BORRADOR") {
        porLinea.set(c.linea.codigo, sumar(porLinea.get(c.linea.codigo) ?? vacio(), v.total));
        const cliente = c.cliente.conjunto?.nombre ?? c.cliente.nombre;
        porCliente.set(cliente, sumar(porCliente.get(cliente) ?? vacio(), v.total));
        porResponsable.set(c.responsableId, sumar(porResponsable.get(c.responsableId) ?? vacio(), v.total));
      }
      if (estado === "APROBADA" && v.decision && v.fechaEmision) {
        diasAprobacion.push((v.decision.fecha.getTime() - v.fechaEmision.getTime()) / 86_400_000);
        if (verCostos && v.costos && v.costos.length) {
          const costo = v.costos.reduce((a, x) => a.add(x.total), CERO);
          rentabilidadEstimada = rentabilidadEstimada.add(v.total.sub(v.iva).sub(costo));
          conCostos += 1;
        }
      }
    }
    diasAprobacion = diasAprobacion.filter((d) => d >= 0);
    const cuenta = (estado: string) => porEstado.get(estado) ?? vacio();
    const decididas = cuenta("APROBADA").cantidad + cuenta("RECHAZADA").cantidad + cuenta("VENCIDA").cantidad;
    const emitidas = ["EMITIDA", "PENDIENTE_RESPUESTA", "VENCIDA", "APROBADA", "RECHAZADA", "REQUIERE_MODIFICACION"].reduce(
      (a, e) => ({ cantidad: a.cantidad + cuenta(e).cantidad, valor: a.valor.add(cuenta(e).valor) }),
      vacio(),
    );

    const ordenes = await this.prisma.ordenServicio.findMany({
      where: {
        empresaId: actor.empresaId,
        ...(filtros.lineaCodigo ? { linea: { codigo: filtros.lineaCodigo } } : {}),
        ...(filtros.clienteId ? { clienteId: filtros.clienteId } : {}),
      },
      select: {
        estado: true,
        facturacion: { select: { estado: true } },
        versionAprobada: { select: { total: true, iva: true } },
        recursos: verCostos ? { select: { costoReal: true } } : false,
      },
    });
    const ordenesPor = (estados: string[]) => ordenes.filter((o) => estados.includes(o.estado)).length;
    const porFacturar = ordenes.filter((o) => ["EJECUTADA", "ENTREGADA", "CERRADA"].includes(o.estado) && o.facturacion?.estado !== "FACTURADA");
    let rentabilidadReal = CERO;
    let cerradasConCosto = 0;
    if (verCostos) {
      for (const o of ordenes.filter((x) => x.estado === "CERRADA")) {
        const costo = (o.recursos ?? []).reduce((a, r) => a.add(r.costoReal ?? 0), CERO);
        if (costo.isZero()) continue;
        rentabilidadReal = rentabilidadReal.add(o.versionAprobada.total.sub(o.versionAprobada.iva).sub(costo));
        cerradasConCosto += 1;
      }
    }

    const ordenar = (m: Map<string, Acumulado>) =>
      [...m.entries()].map(([clave, a]) => ({ clave, ...texto(a) })).sort((a, b) => Number(b.valor) - Number(a.valor));

    return {
      generadoEn: ahora,
      cotizaciones: {
        borradores: texto(cuenta("BORRADOR")),
        enRevision: texto(cuenta("EN_REVISION")),
        emitidas: texto(emitidas),
        pendientesRespuesta: texto(cuenta("PENDIENTE_RESPUESTA")),
        emitidasSinEnvio: texto(cuenta("EMITIDA")),
        vencidas: texto(cuenta("VENCIDA")),
        aprobadas: texto(cuenta("APROBADA")),
        rechazadas: texto(cuenta("RECHAZADA")),
        requierenModificacion: texto(cuenta("REQUIERE_MODIFICACION")),
        anuladas: texto(cuenta("ANULADA")),
      },
      tasaConversion: {
        valor: decididas ? Math.round((cuenta("APROBADA").cantidad / decididas) * 1000) / 10 : null,
        numerador: cuenta("APROBADA").cantidad,
        denominador: decididas,
        definicion: "Aprobadas / decididas (aprobadas + rechazadas + vencidas). Borradores y pendientes no cuentan.",
      },
      tiempoPromedioAprobacionDias: diasAprobacion.length
        ? Math.round((diasAprobacion.reduce((a, b) => a + b, 0) / diasAprobacion.length) * 10) / 10
        : null,
      porLinea: ordenar(porLinea),
      porCliente: ordenar(porCliente).slice(0, 20),
      porResponsable: ordenar(porResponsable),
      ordenes: {
        pendientesProgramacion: ordenesPor(["BORRADOR", "PENDIENTE_PROGRAMACION"]),
        pendientesMateriales: ordenesPor(["PENDIENTE_MATERIALES"]),
        programadas: ordenesPor(["PROGRAMADA", "CONFIRMADA"]),
        enEjecucion: ordenesPor(["EN_EJECUCION"]),
        pendientesVerificacion: ordenesPor(["PENDIENTE_VERIFICACION"]),
        suspendidas: ordenesPor(["SUSPENDIDA"]),
        ejecutadasOEntregadas: ordenesPor(["EJECUTADA", "ENTREGADA"]),
        cerradas: ordenesPor(["CERRADA"]),
        canceladas: ordenesPor(["CANCELADA"]),
        pendientesFacturacion: porFacturar.length,
        valorPendienteFacturacion: porFacturar.reduce((a, o) => a.add(o.versionAprobada.total), CERO).toString(),
      },
      ...(verCostos
        ? {
            rentabilidad: {
              estimadaAprobadas: conCostos ? rentabilidadEstimada.toString() : null,
              cotizacionesConCostos: conCostos,
              realOrdenesCerradas: cerradasConCosto ? rentabilidadReal.toString() : null,
              ordenesCerradasConCosto: cerradasConCosto,
              nota: "Solo incluye cotizaciones u órdenes con costos registrados.",
            },
          }
        : {}),
    };
  }
}
