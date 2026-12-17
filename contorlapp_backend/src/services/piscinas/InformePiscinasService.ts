// src/services/piscinas/InformePiscinasService.ts
//
// Informe mensual de piscinas (docs/piscinas.md, sección 22):
//   - PISCINA: una piscina.
//   - CLIENTE: consolidado de las piscinas de un conjunto.
//   - INTERNO: incluye consumos de químicos y tiempos de respuesta.
// La versión para el cliente (y siempre la del administrador) no muestra
// información interna: consumos, personas, identificadores ni cálculos.
import { Prisma, type PrismaClient } from "@prisma/client";

import { errorAplicacion } from "../../aplicacion/contexto";
import type { ActorModulo } from "../../controller/actorModulo";
import {
  COLORES,
  datos,
  fechaCorta,
  fechaHora,
  graficaLineas,
  nuevoDocumento,
  parrafo,
  seccion,
  tabla,
} from "../../utils/pdfModulo";
import { formatearPesos } from "../../utils/dineroCop";
import { exigirConjuntoDeEmpresa, exigirPiscinaVisible, filtroPiscinasVisibles } from "./alcance";
import { PanelPiscinasService } from "./PanelPiscinasService";
import { ReportesPiscinasService } from "./ReportesPiscinasService";

export type AlcanceInformePiscinas = "PISCINA" | "CLIENTE" | "INTERNO";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

const ETIQUETA_TRATAMIENTO: Record<string, string> = {
  REVISION_TECNICA: "Revisión técnica",
  PENDIENTE_APROBACION: "Por aprobar",
  AUTORIZADO: "Autorizado",
  VERIFICADO_EFECTIVO: "Efectivo",
  NO_EFECTIVO: "No efectivo",
  NO_APLICADO: "No aplicado",
  CANCELADO: "Cancelado",
};

export class InformePiscinasService {
  constructor(private prisma: PrismaClient) {}

  async generar(
    actor: ActorModulo,
    opciones: {
      alcance: AlcanceInformePiscinas;
      anio: number;
      mes: number;
      conjuntoId?: string;
      piscinaId?: number;
      recomendaciones?: string | null;
      conclusiones?: string | null;
    },
  ): Promise<{ archivo: Buffer; nombre: string }> {
    // El cliente nunca recibe el informe interno.
    const alcance: AlcanceInformePiscinas =
      actor.rol === "administrador" && opciones.alcance === "INTERNO" ? "CLIENTE" : opciones.alcance;
    const interno = alcance === "INTERNO";
    const desde = new Date(Date.UTC(opciones.anio, opciones.mes - 1, 1, 5));
    const hasta = new Date(Date.UTC(opciones.anio, opciones.mes, 1, 5));

    let piscinaIds: number[];
    let conjuntoNombre = "Todos los conjuntos";
    if (alcance === "PISCINA") {
      if (!opciones.piscinaId) throw errorAplicacion(400, "Indique la piscina.", "PISCINA_REQUERIDA");
      await exigirPiscinaVisible(this.prisma, actor, opciones.piscinaId);
      piscinaIds = [opciones.piscinaId];
    } else {
      if (alcance === "CLIENTE" && !opciones.conjuntoId) throw errorAplicacion(400, "Indique el conjunto.", "CONJUNTO_REQUERIDO");
      if (opciones.conjuntoId) conjuntoNombre = (await exigirConjuntoDeEmpresa(this.prisma, actor, opciones.conjuntoId)).nombre;
      piscinaIds = (
        await this.prisma.piscina.findMany({
          where: { AND: [filtroPiscinasVisibles(actor), { conjuntoId: opciones.conjuntoId, activo: true }] },
          select: { id: true },
        })
      ).map((p) => p.id);
    }
    if (!piscinaIds.length) throw errorAplicacion(404, "No hay piscinas para este informe.", "SIN_PISCINAS");

    const piscinas = await this.prisma.piscina.findMany({
      where: { id: { in: piscinaIds } },
      include: { conjunto: { select: { nombre: true } } },
      orderBy: [{ conjunto: { nombre: "asc" } }, { nombre: "asc" }],
    });
    if (alcance === "PISCINA") conjuntoNombre = piscinas[0].conjunto.nombre;

    const [mediciones, alertas, tratamientos, laboratorios, estados, preventivas, correctivas] = await Promise.all([
      this.prisma.medicionPiscina.findMany({
        where: { piscinaId: { in: piscinaIds }, anulada: false, fechaHora: { gte: desde, lt: hasta } },
        include: { resultados: { include: { parametro: { select: { id: true, nombre: true, unidad: true, orden: true } } } } },
        orderBy: { fechaHora: "asc" },
      }),
      this.prisma.alertaPiscina.findMany({
        where: { piscinaId: { in: piscinaIds }, OR: [{ abiertaEn: { gte: desde, lt: hasta } }, { estado: { in: ["ABIERTA", "EN_TRATAMIENTO"] } }] },
        include: { parametro: { select: { nombre: true } } },
        orderBy: { abiertaEn: "asc" },
      }),
      this.prisma.tratamientoPiscina.findMany({
        where: { piscinaId: { in: piscinaIds }, creadoEn: { gte: desde, lt: hasta } },
        include: { parametro: { select: { nombre: true } }, producto: { select: { insumo: { select: { nombre: true } } } } },
        orderBy: { creadoEn: "asc" },
      }),
      this.prisma.resultadoLaboratorio.findMany({
        where: { piscinaId: { in: piscinaIds }, fechaMuestra: { gte: desde, lt: hasta } },
        orderBy: { fechaMuestra: "asc" },
      }),
      this.prisma.piscinaEstadoHistorial.findMany({
        where: { piscinaId: { in: piscinaIds }, creadoEn: { gte: desde, lt: hasta } },
        orderBy: { creadoEn: "asc" },
      }),
      this.prisma.tarea.findMany({
        where: { tipo: "PREVENTIVA", borrador: false, elemento: { piscina: { id: { in: piscinaIds } } }, fechaFin: { gte: desde, lt: hasta } },
        select: { estado: true, elementoId: true, descripcion: true },
      }),
      this.prisma.tarea.findMany({
        where: { origenTipo: { startsWith: "PISCINA_" }, elemento: { piscina: { id: { in: piscinaIds } } }, fechaInicio: { gte: desde, lt: hasta } },
        select: { estado: true, elementoId: true, descripcion: true, fechaInicio: true, fechaFin: true, fechaFinalizarTarea: true },
      }),
    ]);

    // Cobertura de las tomas previstas (actividades con el check), aparte de
    // las desviaciones: registrar no es lo mismo que cumplir.
    const cobertura = (
      await new ReportesPiscinasService(this.prisma).calendario(actor, {
        mes: `${opciones.anio}-${String(opciones.mes).padStart(2, "0")}`,
        ...(alcance === "PISCINA" ? { piscinaId: opciones.piscinaId } : opciones.conjuntoId ? { conjuntoId: opciones.conjuntoId } : {}),
      })
    ).totales;
    const tardias = mediciones.filter((m) => m.tardia).length;

    const titulo =
      alcance === "PISCINA" ? "Informe mensual de piscina" : alcance === "CLIENTE" ? "Informe mensual de piscinas" : "Informe interno de piscinas";
    const periodo = `${MESES[opciones.mes - 1]} de ${opciones.anio}`;
    const { doc, terminar } = nuevoDocumento({
      titulo,
      subtitulo: `${conjuntoNombre} · ${periodo}`,
      firma: "CONTROL SAS · Mantenimiento de piscinas",
    });

    // Resumen ejecutivo
    const resultados = mediciones.flatMap((m) => m.resultados.filter((r) => r.estadoDato === "MEDIDO"));
    const evaluables = resultados.filter((r) => r.semaforo !== "GRIS");
    const enRango = evaluables.filter((r) => r.semaforo === "VERDE").length;
    const conformidad = evaluables.length ? `${Math.round((enRango / evaluables.length) * 1000) / 10} %` : "sin datos evaluables";
    const preventivasOk = preventivas.filter((p) => p.estado === "APROBADA" || p.estado === "COMPLETADA").length;
    seccion(doc, "Resumen ejecutivo");
    datos(doc, [
      ["Cliente", conjuntoNombre],
      ["Periodo", periodo],
      ["Piscinas", piscinas.map((p) => p.nombre).join(", ")],
      ["Mediciones registradas", mediciones.length],
      [
        "Tomas de parámetros previstas",
        cobertura.previstas
          ? `${cobertura.previstas} · cumplimiento ${cobertura.cobertura ?? "—"} % (a tiempo ${cobertura.hechas}, después ${cobertura.tardias}, faltantes ${cobertura.faltantes}${cobertura.pendientes ? `, por hacer ${cobertura.pendientes}` : ""})`
          : "Sin actividades de toma programadas",
      ],
      ["Tomas registradas después", tardias],
      ["Resultados evaluados", evaluables.length],
      ["Conformidad de parámetros", conformidad],
      ["Desviaciones (alertas) del periodo", alertas.filter((a) => a.abiertaEn >= desde).length],
      ["Alertas abiertas al cierre", alertas.filter((a) => a.estado === "ABIERTA" || a.estado === "EN_TRATAMIENTO").length],
      ["Tratamientos", tratamientos.length],
      ["Mantenimiento preventivo", preventivas.length ? `${preventivasOk} de ${preventivas.length} ejecutadas` : "Sin preventivas programadas"],
      ["Resultados de laboratorio", laboratorios.length],
      ["Restricciones o cierres", estados.filter((e) => ["RESTRINGIDA", "CERRADA_TEMPORALMENTE"].includes(e.estadoNuevo)).length],
    ]);
    if (!evaluables.length) {
      parrafo(doc, "No hubo resultados evaluables en el periodo: el informe no permite concluir sobre la calidad del agua.", { color: COLORES.rojo });
    }

    for (const piscina of piscinas) {
      doc.addPage();
      doc.y = 50;
      seccion(doc, `${piscina.nombre} — ${piscina.conjunto.nombre}`);
      datos(doc, [
        ["Tipo", piscina.tipo.replace(/_/g, " ").toLowerCase()],
        ["Estado operativo", piscina.estadoOperativo.replace(/_/g, " ").toLowerCase()],
        [
          "Volumen",
          piscina.volumenConfirmadoM3
            ? `${piscina.volumenConfirmadoM3.toString()} m³ (confirmado)`
            : piscina.volumenEstimadoM3
              ? `${piscina.volumenEstimadoM3.toString()} m³ (estimado, sin confirmar)`
              : "Sin determinar",
        ],
        ["Revestimiento", piscina.revestimiento],
        ["Filtración", piscina.sistemaFiltracion],
        ["Desinfección", piscina.sistemaDesinfeccion],
        ["Horario de funcionamiento", piscina.horarioFuncionamiento],
      ]);

      const propios = mediciones.filter((m) => m.piscinaId === piscina.id);
      const porParametro = new Map<number, { nombre: string; unidad: string; orden: number; puntos: Array<{ fecha: Date; valor: number }>; verdes: number; evaluables: number; minimo: number | null; maximo: number | null }>();
      for (const m of propios) {
        for (const r of m.resultados) {
          if (r.estadoDato !== "MEDIDO" || r.valor === null) continue;
          const actual = porParametro.get(r.parametroId) ?? {
            nombre: r.parametro.nombre,
            unidad: r.parametro.unidad,
            orden: r.parametro.orden,
            puntos: [],
            verdes: 0,
            evaluables: 0,
            minimo: null,
            maximo: null,
          };
          actual.puntos.push({ fecha: m.fechaHora, valor: r.valor.toNumber() });
          if (r.semaforo !== "GRIS") actual.evaluables += 1;
          if (r.semaforo === "VERDE") actual.verdes += 1;
          const ev = r.evaluacionJson as Record<string, unknown>;
          if (ev?.minimo != null) actual.minimo = Number(ev.minimo);
          if (ev?.maximo != null) actual.maximo = Number(ev.maximo);
          porParametro.set(r.parametroId, actual);
        }
      }

      seccion(doc, "Mediciones del periodo");
      if (!porParametro.size) {
        parrafo(doc, "Sin mediciones válidas en el periodo.");
      } else {
        const filas = [...porParametro.values()]
          .sort((a, b) => a.orden - b.orden)
          .map((p) => {
            const valores = p.puntos.map((x) => x.valor);
            const promedio = valores.reduce((a, b) => a + b, 0) / valores.length;
            return [
              p.nombre,
              p.unidad,
              valores.length,
              Math.min(...valores).toFixed(2),
              promedio.toFixed(2),
              Math.max(...valores).toFixed(2),
              p.minimo != null || p.maximo != null ? `${p.minimo ?? "—"} a ${p.maximo ?? "—"}` : "Sin rango",
              p.evaluables ? `${Math.round((p.verdes / p.evaluables) * 100)} %` : "—",
            ];
          });
        tabla(
          doc,
          [
            { titulo: "Parámetro", ancho: 3 },
            { titulo: "Unidad", ancho: 1.5 },
            { titulo: "N.º", ancho: 1, alinear: "right" },
            { titulo: "Mín.", ancho: 1.3, alinear: "right" },
            { titulo: "Prom.", ancho: 1.3, alinear: "right" },
            { titulo: "Máx.", ancho: 1.3, alinear: "right" },
            { titulo: "Rango", ancho: 2 },
            { titulo: "En rango", ancho: 1.4, alinear: "right" },
          ],
          filas,
        );
        for (const p of [...porParametro.values()].sort((a, b) => a.orden - b.orden)) {
          graficaLineas(doc, `${p.nombre} (${p.unidad})`, p.puntos, { minimo: p.minimo, maximo: p.maximo });
        }
      }

      const desviaciones = alertas.filter((a) => a.piscinaId === piscina.id);
      seccion(doc, "Desviaciones y alertas");
      if (!desviaciones.length) parrafo(doc, "Sin desviaciones registradas.");
      else
        tabla(
          doc,
          [
            { titulo: "Abierta", ancho: 1.6 },
            { titulo: "Parámetro", ancho: 2 },
            { titulo: "Nivel", ancho: 1.1 },
            { titulo: "Detalle", ancho: 4 },
            { titulo: "Estado", ancho: 1.6 },
          ],
          desviaciones.map((a) => [
            fechaHora(a.abiertaEn),
            a.tipo === "LABORATORIO" ? "Laboratorio" : a.parametro?.nombre ?? "—",
            a.nivel === "ROJO" ? "Crítico" : "Atención",
            a.mensaje,
            a.estado === "RESUELTA" ? `Resuelta ${fechaCorta(a.cerradaEn)}` : a.estado.replace(/_/g, " ").toLowerCase(),
          ]),
        );

      const propiosTratamientos = tratamientos.filter((x) => x.piscinaId === piscina.id);
      seccion(doc, "Tratamientos");
      if (!propiosTratamientos.length) parrafo(doc, "Sin tratamientos en el periodo.");
      else
        tabla(
          doc,
          [
            { titulo: "Fecha", ancho: 1.5 },
            { titulo: "Parámetro", ancho: 1.8 },
            { titulo: "Producto", ancho: 2.4 },
            { titulo: "Autorizado", ancho: 1.5, alinear: "right" },
            { titulo: "Aplicado", ancho: 1.5, alinear: "right" },
            { titulo: "Resultado", ancho: 1.6 },
          ],
          propiosTratamientos.map((x) => [
            fechaCorta(x.creadoEn),
            x.parametro?.nombre ?? "Laboratorio",
            x.producto?.insumo.nombre ?? (x.estado === "REVISION_TECNICA" ? "Revisión técnica" : "—"),
            x.cantidadAutorizada ? `${x.cantidadAutorizada.toString()} ${x.unidad ?? ""}` : "—",
            x.cantidadAplicada ? `${x.cantidadAplicada.toString()} ${x.unidad ?? ""}` : "—",
            ETIQUETA_TRATAMIENTO[x.estado] ?? x.estado,
          ]),
        );

      const prevPiscina = preventivas.filter((p) => p.elementoId === piscina.elementoId);
      const corrPiscina = correctivas.filter((c) => c.elementoId === piscina.elementoId);
      seccion(doc, "Actividades");
      datos(doc, [
        [
          "Mantenimiento preventivo",
          prevPiscina.length
            ? `${prevPiscina.filter((p) => p.estado === "APROBADA" || p.estado === "COMPLETADA").length} de ${prevPiscina.length} ejecutadas`
            : "Sin preventivas programadas en el periodo",
        ],
        [
          "Actividades correctivas",
          corrPiscina.length
            ? `${corrPiscina.filter((c) => c.estado === "APROBADA" || c.estado === "COMPLETADA").length} de ${corrPiscina.length} ejecutadas`
            : "Ninguna",
        ],
        ["Fotos de mediciones", propios.reduce((a, m) => a + m.evidencias.length, 0)],
      ]);

      const labs = laboratorios.filter((l) => l.piscinaId === piscina.id);
      if (labs.length) {
        seccion(doc, "Resultados de laboratorio");
        tabla(
          doc,
          [
            { titulo: "Muestra", ancho: 1.5 },
            { titulo: "Laboratorio", ancho: 2.5 },
            { titulo: "Tipo", ancho: 1.8 },
            { titulo: "Concepto", ancho: 1.5 },
            { titulo: "Observaciones", ancho: 3.5 },
          ],
          labs.map((l) => [
            fechaCorta(l.fechaMuestra),
            l.laboratorio,
            l.tipo === "MICROBIOLOGICO" ? "Microbiológico" : "Fisicoquímico",
            l.concepto.toLowerCase(),
            l.observaciones ?? "",
          ]),
        );
      }

      const restricciones = estados.filter((e) => e.piscinaId === piscina.id);
      if (restricciones.length) {
        seccion(doc, "Cambios de estado operativo");
        tabla(
          doc,
          [
            { titulo: "Fecha", ancho: 1.6 },
            { titulo: "De", ancho: 1.6 },
            { titulo: "A", ancho: 1.6 },
            { titulo: "Motivo", ancho: 4.5 },
          ],
          restricciones.map((e) => [
            fechaHora(e.creadoEn),
            e.estadoAnterior.replace(/_/g, " ").toLowerCase(),
            e.estadoNuevo.replace(/_/g, " ").toLowerCase(),
            e.motivo + (e.condicionesReapertura ? ` Condiciones: ${e.condicionesReapertura}` : ""),
          ]),
        );
      }
    }

    if (interno) {
      const indicadores = await new PanelPiscinasService(this.prisma).indicadores(actor, {
        conjuntoId: opciones.conjuntoId,
        piscinaId: opciones.piscinaId,
        desde,
        hasta,
      });
      doc.addPage();
      doc.y = 50;
      seccion(doc, "Información interna");
      const pct = (i: { valor: number | null; numerador: number; denominador: number }) =>
        i.valor === null ? "Sin datos" : `${i.valor} % (${i.numerador}/${i.denominador})`;
      datos(doc, [
        ["Cumplimiento de mediciones", pct(indicadores.cumplimientoMediciones)],
        ["Cumplimiento preventivo", pct(indicadores.cumplimientoPreventivo)],
        ["Conformidad de parámetros", pct(indicadores.conformidadParametros)],
        ["Efectividad de tratamientos", pct(indicadores.efectividadTratamientos)],
        ["Cumplimiento correctivo", pct(indicadores.cumplimientoCorrectivo)],
        ["Tiempo promedio de respuesta", indicadores.tiempoPromedioRespuestaHoras === null ? "Sin datos" : `${indicadores.tiempoPromedioRespuestaHoras} h`],
        ["Tiempo promedio de corrección", indicadores.tiempoPromedioCorreccionHoras === null ? "Sin datos" : `${indicadores.tiempoPromedioCorreccionHoras} h`],
        ["Verificaciones pendientes", indicadores.verificacionesPendientes],
      ]);
      seccion(doc, "Consumo de productos químicos");
      const consumo = indicadores.consumoQuimico;
      if (!consumo.length) parrafo(doc, "Sin consumos registrados en cierres de tareas de piscina.");
      else {
        const conCosto = consumo.filter((c) => c.costo !== null);
        tabla(
          doc,
          [
            { titulo: "Producto", ancho: 4 },
            { titulo: "Cantidad", ancho: 2, alinear: "right" },
            { titulo: "Unidad", ancho: 1.5 },
            ...(conCosto.length ? [{ titulo: "Costo", ancho: 2, alinear: "right" as const }] : []),
          ],
          consumo.map((c) => [c.producto, c.cantidad, c.unidad, ...(conCosto.length ? [c.costo === null ? "Sin costo" : formatearPesos(c.costo)] : [])]),
        );
        if (conCosto.length) {
          const total = conCosto.reduce((a, c) => a.add(c.costo!), new Prisma.Decimal(0));
          parrafo(
            doc,
            `Costo de químicos del periodo: ${formatearPesos(total)}` +
              (conCosto.length < consumo.length ? ` (${consumo.length - conCosto.length} producto(s) sin costo registrado no se suman).` : "."),
            { negrita: true },
          );
        } else {
          parrafo(doc, "Costos: ningún producto consumido tiene costo registrado (Comercial → Costos de insumos).", { color: COLORES.apagado });
        }
      }
    }

    seccion(doc, "Recomendaciones");
    const abiertas = alertas.filter((a) => a.estado === "ABIERTA" || a.estado === "EN_TRATAMIENTO");
    parrafo(
      doc,
      opciones.recomendaciones ??
        (abiertas.length
          ? `Quedan ${abiertas.length} desviación(es) abiertas al cierre del periodo; se mantiene el seguimiento hasta su verificación.`
          : "Mantener la frecuencia de mediciones y el plan de mantenimiento preventivo."),
    );
    seccion(doc, "Conclusiones");
    parrafo(
      doc,
      opciones.conclusiones ??
        (evaluables.length
          ? `La conformidad de los parámetros en el periodo fue de ${conformidad}.`
          : "No hay datos suficientes para emitir una conclusión sobre la calidad del agua."),
    );

    const archivo = await terminar();
    const base = alcance === "PISCINA" ? piscinas[0].nombre : conjuntoNombre;
    const nombre = `informe_piscinas_${base}_${opciones.anio}_${String(opciones.mes).padStart(2, "0")}${interno ? "_interno" : ""}.pdf`
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-zA-Z0-9_.-]+/g, "_");
    return { archivo, nombre };
  }
}
