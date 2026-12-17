// Reportes del módulo Piscinas (docs/piscinas.md, "Reportes"):
//  - Calendario de cumplimiento: tomas previstas (actividades con el check
//    "Requiere toma de parámetros", publicadas) contra tomas hechas, hechas
//    después (tardías) y faltantes, por piscina y día. "Registrar no es lo
//    mismo que cumplir": repetir una medición no sube la cobertura, y las
//    desviaciones (resultados fuera de rango) se cuentan aparte.
//  - Tendencia por parámetro con el rango con que se evaluó cada lectura.
//  - Libro de registro de la operación (formato basado en el art. 16 de la
//    Res. 234 de 2026) en PDF y Excel, y cartel mensual para publicar.
// Ningún rango ni regla sanitaria vive aquí: todo sale de lo evaluado y
// guardado en cada medición.
import ExcelJS from "exceljs";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

import { errorAplicacion } from "../../aplicacion/contexto";
import type { ActorModulo } from "../../controller/actorModulo";
import {
  COLORES,
  datos,
  fechaHora,
  graficaLineas,
  nuevoDocumento,
  parrafo,
  seccion,
  tabla,
} from "../../utils/pdfModulo";
import { exigirPiscinaVisible, filtroPiscinasVisibles } from "./alcance";
import { piscinasPorElemento } from "./lugares";
import { rutaLugar } from "./PiscinaService";

const DESFASE_COLOMBIA_MS = 5 * 3600_000;
const DIA_MS = 24 * 3600_000;
/** Tope del período de los reportes (un trimestre). */
export const DIAS_MAXIMOS_REPORTE = 93;

/** "AAAA-MM-DD" del día en Colombia (UTC−5, sin horario de verano). */
export function claveDia(fecha: Date): string {
  return new Date(fecha.getTime() - DESFASE_COLOMBIA_MS).toISOString().slice(0, 10);
}

/** Inicio (00:00 en Colombia) del día de esa clave. */
function inicioDeClave(clave: string): Date {
  return new Date(Date.parse(`${clave}T00:00:00Z`) + DESFASE_COLOMBIA_MS);
}

/** Mes "AAAA-MM" en Colombia → [desde, hasta). */
export function rangoMes(mes: string): { desde: Date; hasta: Date } {
  const m = /^(\d{4})-(\d{2})$/.exec(mes);
  const anio = m ? Number(m[1]) : NaN;
  const numero = m ? Number(m[2]) : NaN;
  if (!m || numero < 1 || numero > 12 || anio < 2000 || anio > 2100) {
    throw errorAplicacion(400, "Indique el mes como AAAA-MM (ej. 2026-12).", "MES_INVALIDO");
  }
  return {
    desde: new Date(Date.UTC(anio, numero - 1, 1) + DESFASE_COLOMBIA_MS),
    hasta: new Date(Date.UTC(anio, numero, 1) + DESFASE_COLOMBIA_MS),
  };
}

/** Días (claves) de un período [desde, hasta). */
export function diasDelPeriodo(desde: Date, hasta: Date): string[] {
  const out: string[] = [];
  let clave = claveDia(desde);
  const ultima = claveDia(new Date(hasta.getTime() - 1));
  while (clave <= ultima) {
    out.push(clave);
    clave = claveDia(new Date(inicioDeClave(clave).getTime() + DIA_MS));
  }
  return out;
}

export type EstadoDia = "CUMPLIDO" | "TARDIA" | "PARCIAL" | "FALTO" | "EN_CURSO" | "PENDIENTE" | "SOLO_MEDICIONES" | "SIN_PREVISTA";

export type DiaCobertura = {
  fecha: string;
  previstas: number;
  hechas: number;
  tardias: number;
  faltantes: number;
  pendientes: number;
  mediciones: number;
  rojos: number;
  amarillos: number;
  estado: EstadoDia;
};

export function estadoDia(d: Omit<DiaCobertura, "fecha" | "estado">): EstadoDia {
  if (d.previstas === 0) return d.mediciones > 0 ? "SOLO_MEDICIONES" : "SIN_PREVISTA";
  const cumplidas = d.hechas + d.tardias;
  if (d.faltantes > 0) return cumplidas > 0 ? "PARCIAL" : "FALTO";
  if (d.pendientes > 0) return cumplidas > 0 ? "EN_CURSO" : "PENDIENTE";
  return d.tardias > 0 ? "TARDIA" : "CUMPLIDO";
}

export type TareaToma = { id: number; elementoId: number | null; estado: string; fechaInicio: Date; fechaFin: Date };
export type MedicionResumen = {
  piscinaId: number;
  fechaHora: Date;
  tareaId: number | null;
  tardia: boolean;
  resultados: Array<{ parametro: string; semaforo: string }>;
};
export type PiscinaBase = { id: number; nombre: string; tipo: string; conjuntoId: string; conjuntoNombre: string };

/**
 * Calendario de una lista de piscinas: para cada día, las tomas previstas
 * (una por actividad marcada y piscina que cubre), cuáles se hicieron a
 * tiempo, después o faltan, y aparte las mediciones y desviaciones del día.
 */
export function calcularCalendario(entrada: {
  piscinas: PiscinaBase[];
  tareas: TareaToma[];
  /** Piscinas que cubre cada lugar (área → la suya; zona → todas las suyas). */
  cubiertas: Map<number, Array<{ id: number }>>;
  mediciones: MedicionResumen[];
  desde: Date;
  hasta: Date;
  ahora: Date;
}) {
  const dias = diasDelPeriodo(entrada.desde, entrada.hasta);
  const enPeriodo = new Set(dias);
  const piscinas = entrada.piscinas.map((p) => {
    const porDia = new Map<string, Omit<DiaCobertura, "estado">>(
      dias.map((fecha) => [fecha, { fecha, previstas: 0, hechas: 0, tardias: 0, faltantes: 0, pendientes: 0, mediciones: 0, rojos: 0, amarillos: 0 }]),
    );
    const propias = entrada.mediciones.filter((m) => m.piscinaId === p.id);
    const desviaciones = new Map<string, { parametro: string; rojos: number; amarillos: number }>();

    for (const t of entrada.tareas) {
      if (t.elementoId == null || !(entrada.cubiertas.get(t.elementoId) ?? []).some((x) => x.id === p.id)) continue;
      const d = porDia.get(claveDia(t.fechaInicio));
      if (!d) continue;
      d.previstas++;
      const tomas = propias.filter((m) => m.tareaId === t.id);
      if (tomas.some((m) => !m.tardia)) d.hechas++;
      else if (tomas.length) d.tardias++;
      else if (t.estado === "NO_COMPLETADA" || t.fechaFin.getTime() < entrada.ahora.getTime()) d.faltantes++;
      else d.pendientes++;
    }
    for (const m of propias) {
      const d = porDia.get(claveDia(m.fechaHora));
      if (!d) continue;
      d.mediciones++;
      for (const r of m.resultados) {
        if (r.semaforo !== "ROJO" && r.semaforo !== "AMARILLO") continue;
        if (r.semaforo === "ROJO") d.rojos++;
        else d.amarillos++;
        const acc = desviaciones.get(r.parametro) ?? { parametro: r.parametro, rojos: 0, amarillos: 0 };
        if (r.semaforo === "ROJO") acc.rojos++;
        else acc.amarillos++;
        desviaciones.set(r.parametro, acc);
      }
    }
    const diasPiscina: DiaCobertura[] = [...porDia.values()].map((d) => ({ ...d, estado: estadoDia(d) }));
    const totales = sumar(diasPiscina);
    return {
      ...p,
      dias: diasPiscina,
      totales,
      desviacionesPorParametro: [...desviaciones.values()].sort((a, b) => b.rojos + b.amarillos - (a.rojos + a.amarillos)),
    };
  });
  return {
    desde: entrada.desde,
    hasta: entrada.hasta,
    dias,
    piscinas,
    totales: sumar(piscinas.flatMap((p) => p.dias)),
    enPeriodo: enPeriodo.size,
  };
}

function sumar(dias: DiaCobertura[]) {
  const t = { previstas: 0, hechas: 0, tardias: 0, faltantes: 0, pendientes: 0, mediciones: 0, rojos: 0, amarillos: 0 };
  for (const d of dias) {
    t.previstas += d.previstas;
    t.hechas += d.hechas;
    t.tardias += d.tardias;
    t.faltantes += d.faltantes;
    t.pendientes += d.pendientes;
    t.mediciones += d.mediciones;
    t.rojos += d.rojos;
    t.amarillos += d.amarillos;
  }
  // Cobertura sobre lo que ya debía estar hecho (lo pendiente aún no cuenta).
  const vencidas = t.previstas - t.pendientes;
  return {
    ...t,
    cobertura: vencidas > 0 ? Math.round(((t.hechas + t.tardias) / vencidas) * 1000) / 10 : null,
    aTiempo: vencidas > 0 ? Math.round((t.hechas / vencidas) * 1000) / 10 : null,
  };
}

const PeriodoReporteDTO = z.object({
  desde: z.coerce.date().optional(),
  hasta: z.coerce.date().optional(),
  mes: z.string().trim().optional(),
  conjuntoId: z.string().trim().min(1).optional(),
  piscinaId: z.coerce.number().int().positive().optional(),
  parametroId: z.coerce.number().int().positive().optional(),
});

/** Período del reporte: mes, o desde/hasta, o el mes en curso. Máximo un trimestre. */
export function periodoReporte(q: { desde?: Date; hasta?: Date; mes?: string }, ahora = new Date()) {
  let desde: Date;
  let hasta: Date;
  if (q.mes) ({ desde, hasta } = rangoMes(q.mes));
  else if (q.desde || q.hasta) {
    hasta = q.hasta ?? ahora;
    desde = q.desde ?? new Date(hasta.getTime() - 30 * DIA_MS);
  } else ({ desde, hasta } = rangoMes(claveDia(ahora).slice(0, 7)));
  if (desde >= hasta) throw errorAplicacion(400, "La fecha inicial debe ser anterior a la final.", "PERIODO_INVALIDO");
  if (hasta.getTime() - desde.getTime() > DIAS_MAXIMOS_REPORTE * DIA_MS) {
    throw errorAplicacion(400, `El período no puede pasar de ${DIAS_MAXIMOS_REPORTE} días.`, "PERIODO_MUY_LARGO");
  }
  return { desde, hasta };
}

const ETIQUETA_TIPO: Record<string, string> = {
  PISCINA: "Piscina",
  PISCINA_INFANTIL: "Piscina infantil",
  JACUZZI: "Jacuzzi",
  CHAPOTEADERO: "Chapoteadero",
  OTRO: "Estanque",
};
const ETIQUETA_ESTADO: Record<string, string> = {
  HABILITADA: "Habilitada",
  CON_OBSERVACIONES: "Con observaciones",
  RESTRINGIDA: "Uso restringido",
  CERRADA_TEMPORALMENTE: "Cerrada temporalmente",
};
const NOMBRES_MES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function textoMes(mes: string): string {
  const [a, m] = mes.split("-").map(Number);
  return `${NOMBRES_MES[m - 1]} de ${a}`;
}

function nombreArchivo(base: string): string {
  return base
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9_.-]+/g, "_");
}

function sino(v: boolean | null | undefined): string {
  return v == null ? "" : v ? "Sí" : "No";
}

function num(v: { toString(): string } | null | undefined): string {
  return v == null ? "" : v.toString();
}

/** "Cloro libre (mg/L)"; sin repetir la unidad si es el mismo nombre (pH). */
function tituloParametro(c: { nombre: string; unidad: string | null }): string {
  const unidad = (c.unidad ?? "").trim();
  return !unidad || unidad.toLowerCase() === c.nombre.trim().toLowerCase() ? c.nombre : `${c.nombre} (${unidad})`;
}

export class ReportesPiscinasService {
  constructor(private prisma: PrismaClient) {}

  /** Calendario de cumplimiento y desviaciones del período. */
  async calendario(actor: ActorModulo, query: unknown) {
    const q = PeriodoReporteDTO.parse(query ?? {});
    const ahora = new Date();
    const { desde, hasta } = periodoReporte(q, ahora);
    const piscinas = await this.prisma.piscina.findMany({
      where: {
        AND: [
          filtroPiscinasVisibles(actor),
          { activo: true },
          q.conjuntoId ? { conjuntoId: q.conjuntoId } : {},
          q.piscinaId ? { id: q.piscinaId } : {},
        ],
      },
      select: {
        id: true,
        nombre: true,
        tipo: true,
        conjuntoId: true,
        elementoId: true,
        conjunto: { select: { nombre: true } },
        elemento: { select: { padreId: true } },
      },
      orderBy: [{ conjunto: { nombre: "asc" } }, { nombre: "asc" }],
    });
    if (piscinas.length === 0) {
      return calcularCalendario({ piscinas: [], tareas: [], cubiertas: new Map(), mediciones: [], desde, hasta, ahora });
    }
    const elementos = [...new Set(piscinas.flatMap((p) => [p.elementoId, p.elemento.padreId]).filter((x): x is number => x != null))];
    const tareas = await this.prisma.tarea.findMany({
      where: {
        requiereTomaParametros: true,
        borrador: false,
        elementoId: { in: elementos },
        fechaInicio: { gte: desde, lt: hasta },
        estado: { not: "RECHAZADA" },
      },
      select: { id: true, elementoId: true, estado: true, fechaInicio: true, fechaFin: true },
    });
    const cubiertas = await piscinasPorElemento(
      this.prisma,
      tareas.map((t) => t.elementoId).filter((x): x is number => x != null),
    );
    const ids = piscinas.map((p) => p.id);
    const tareaIds = tareas.map((t) => t.id);
    const mediciones = await this.prisma.medicionPiscina.findMany({
      where: {
        piscinaId: { in: ids },
        anulada: false,
        // Las del período y las tardías de tareas del período (pueden registrarse después).
        OR: [{ fechaHora: { gte: desde, lt: hasta } }, ...(tareaIds.length ? [{ tareaId: { in: tareaIds } }] : [])],
      },
      select: {
        piscinaId: true,
        fechaHora: true,
        tareaId: true,
        tardia: true,
        resultados: { select: { semaforo: true, parametro: { select: { nombre: true } } } },
      },
    });
    return calcularCalendario({
      piscinas: piscinas.map((p) => ({ id: p.id, nombre: p.nombre, tipo: p.tipo, conjuntoId: p.conjuntoId, conjuntoNombre: p.conjunto.nombre })),
      tareas,
      cubiertas,
      mediciones: mediciones.map((m) => ({
        piscinaId: m.piscinaId,
        fechaHora: m.fechaHora,
        tareaId: m.tareaId,
        tardia: m.tardia,
        resultados: m.resultados.map((r) => ({ parametro: r.parametro.nombre, semaforo: r.semaforo })),
      })),
      desde,
      hasta,
      ahora,
    });
  }

  /** Valores de cada parámetro en el período, con el rango con que se evaluó cada uno. */
  async tendencia(actor: ActorModulo, query: unknown) {
    const q = PeriodoReporteDTO.parse(query ?? {});
    if (!q.piscinaId) throw errorAplicacion(400, "Indique la piscina.", "PISCINA_REQUERIDA");
    await exigirPiscinaVisible(this.prisma, actor, q.piscinaId);
    const ahora = new Date();
    const { desde, hasta } = q.mes || q.desde || q.hasta ? periodoReporte(q, ahora) : { desde: new Date(ahora.getTime() - 30 * DIA_MS), hasta: ahora };
    const resultados = await this.prisma.resultadoParametro.findMany({
      where: {
        estadoDato: "MEDIDO",
        valor: { not: null },
        ...(q.parametroId ? { parametroId: q.parametroId } : {}),
        medicion: { piscinaId: q.piscinaId, anulada: false, fechaHora: { gte: desde, lt: hasta } },
      },
      select: {
        valor: true,
        unidad: true,
        semaforo: true,
        evaluacionJson: true,
        parametro: { select: { id: true, nombre: true, orden: true } },
        medicion: { select: { fechaHora: true, tardia: true } },
      },
      orderBy: { medicion: { fechaHora: "asc" } },
      take: 3000,
    });
    const series = new Map<number, { parametroId: number; parametro: string; unidad: string; orden: number; puntos: unknown[] }>();
    for (const r of resultados) {
      const ev = (r.evaluacionJson ?? {}) as Record<string, unknown>;
      const s = series.get(r.parametro.id) ?? { parametroId: r.parametro.id, parametro: r.parametro.nombre, unidad: r.unidad, orden: r.parametro.orden, puntos: [] };
      s.puntos.push({
        fechaHora: r.medicion.fechaHora,
        valor: Number(r.valor),
        semaforo: r.semaforo,
        minimo: ev.minimo ?? null,
        maximo: ev.maximo ?? null,
        tardia: r.medicion.tardia,
      });
      series.set(r.parametro.id, s);
    }
    return {
      piscinaId: q.piscinaId,
      desde,
      hasta,
      series: [...series.values()].sort((a, b) => a.orden - b.orden).map(({ orden: _orden, ...s }) => s),
    };
  }

  /** Datos del libro del mes: una fila por toma, con la bitácora y los químicos del cierre. */
  private async datosLibro(actor: ActorModulo, piscinaId: number, mes: string, cliente: boolean) {
    await exigirPiscinaVisible(this.prisma, actor, piscinaId);
    const { desde, hasta } = rangoMes(mes);
    const piscina = await this.prisma.piscina.findUniqueOrThrow({
      where: { id: piscinaId },
      select: {
        id: true,
        nombre: true,
        tipo: true,
        estadoOperativo: true,
        volumenConfirmadoM3: true,
        conjunto: { select: { nombre: true } },
        elemento: { select: { nombre: true, padreId: true, padre: { select: { nombre: true } }, ubicacion: { select: { nombre: true } } } },
      },
    });
    const mediciones = await this.prisma.medicionPiscina.findMany({
      where: { piscinaId, anulada: false, fechaHora: { gte: desde, lt: hasta } },
      orderBy: { fechaHora: "asc" },
      take: 2000,
      select: {
        id: true,
        fechaHora: true,
        tareaId: true,
        tardia: true,
        sinConexion: true,
        medidaPorId: true,
        registradaPorId: true,
        observaciones: true,
        resultados: {
          select: {
            estadoDato: true,
            valor: true,
            semaforo: true,
            evaluacionJson: true,
            parametro: { select: { id: true, nombre: true, codigo: true, unidad: true, orden: true } },
          },
        },
        operacion: true,
      },
    });
    const parametros = new Map<number, { id: number; nombre: string; codigo: string; unidad: string; orden: number }>();
    for (const m of mediciones) for (const r of m.resultados) parametros.set(r.parametro.id, r.parametro);
    const columnas = [...parametros.values()].sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre));

    const personas = new Map<string, string>();
    const quimicos = new Map<number, string>();
    if (!cliente) {
      const ids = [...new Set(mediciones.map((m) => m.medidaPorId ?? m.registradaPorId))];
      if (ids.length) {
        for (const u of await this.prisma.usuario.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } })) {
          personas.set(u.id, u.nombre);
        }
      }
      const tareaIds = [...new Set(mediciones.map((m) => m.tareaId).filter((x): x is number => x != null))];
      if (tareaIds.length) {
        const consumos = await this.prisma.consumoInsumo.findMany({
          where: { tareaId: { in: tareaIds }, tipo: "SALIDA" },
          select: { tareaId: true, cantidad: true, insumo: { select: { nombre: true, unidad: true } } },
        });
        for (const c of consumos) {
          const previo = quimicos.get(c.tareaId!);
          const texto = `${c.insumo.nombre} ${c.cantidad.toString()} ${c.insumo.unidad}`.trim();
          quimicos.set(c.tareaId!, previo ? `${previo}; ${texto}` : texto);
        }
      }
    }
    const estados = await this.prisma.piscinaEstadoHistorial.findMany({
      where: { piscinaId, creadoEn: { gte: desde, lt: hasta } },
      select: { estadoNuevo: true, creadoEn: true },
      orderBy: { creadoEn: "asc" },
    });
    return { piscina, mediciones, columnas, personas, quimicos, estados, desde, hasta };
  }

  /** Libro de registro de la operación del mes (PDF o Excel). */
  async libro(actor: ActorModulo, piscinaId: number, opciones: { mes: string; formato: "pdf" | "xlsx"; cliente?: boolean }) {
    const cliente = opciones.cliente === true;
    const d = await this.datosLibro(actor, piscinaId, opciones.mes, cliente);
    const valorDe = (m: (typeof d.mediciones)[number], parametroId: number) => {
      const r = m.resultados.find((x) => x.parametro.id === parametroId);
      if (!r) return "";
      if (r.estadoDato !== "MEDIDO" || r.valor == null) return "No medido";
      const marca = r.semaforo === "ROJO" ? " !!" : r.semaforo === "AMARILLO" ? " !" : "";
      return `${r.valor.toString()}${marca}`;
    };
    const marcas = (m: (typeof d.mediciones)[number]) => [m.tardia ? "D" : "", m.sinConexion ? "S" : ""].filter(Boolean).join(" ");
    const quien = (m: (typeof d.mediciones)[number]) => d.personas.get(m.medidaPorId ?? m.registradaPorId) ?? "";
    const base = nombreArchivo(`libro_${d.piscina.nombre}_${opciones.mes}`);

    if (opciones.formato === "xlsx") {
      const libro = new ExcelJS.Workbook();
      libro.creator = "ControlApp";
      const hoja = libro.addWorksheet("Parámetros");
      hoja.columns = [
        { header: "Fecha y hora", key: "fecha", width: 20 },
        ...(cliente ? [] : [{ header: "Medida por", key: "quien", width: 24 }]),
        ...d.columnas.map((c) => ({ header: tituloParametro(c), key: `p${c.id}`, width: 14 })),
        { header: "Marcas", key: "marcas", width: 10 },
        { header: "Observaciones", key: "obs", width: 40 },
      ];
      for (const m of d.mediciones) {
        hoja.addRow({
          fecha: fechaHora(m.fechaHora),
          quien: quien(m),
          ...Object.fromEntries(d.columnas.map((c) => [`p${c.id}`, valorDe(m, c.id)])),
          marcas: marcas(m),
          obs: cliente ? "" : (m.observaciones ?? ""),
        });
      }
      hoja.getRow(1).font = { bold: true };
      const op = libro.addWorksheet("Operación");
      op.columns = [
        { header: "Fecha y hora", key: "fecha", width: 20 },
        { header: "Bañistas", key: "banistas", width: 10 },
        { header: "Retrolavado", key: "retro", width: 12 },
        { header: "Retrolavado (min)", key: "retroMin", width: 16 },
        { header: "Bomba (h)", key: "bomba", width: 10 },
        { header: "Agua de reposición (m³)", key: "agua", width: 22 },
        { header: "Presión del filtro", key: "presion", width: 16 },
        { header: "Fondo visible", key: "fondo", width: 13 },
        ...(cliente ? [] : [{ header: "Químicos del cierre", key: "quimicos", width: 40 }]),
        { header: "Averías", key: "averias", width: 30 },
        { header: "Mantenimientos", key: "mant", width: 30 },
      ];
      for (const m of d.mediciones.filter((x) => x.operacion || (!cliente && x.tareaId && d.quimicos.has(x.tareaId)))) {
        const o = m.operacion;
        op.addRow({
          fecha: fechaHora(m.fechaHora),
          banistas: o?.banistas ?? "",
          retro: sino(o?.retrolavado),
          retroMin: o?.retrolavadoMin ?? "",
          bomba: num(o?.horasBomba),
          agua: num(o?.aguaReposicionM3),
          presion: num(o?.presionFiltro),
          fondo: sino(o?.fondoVisible),
          quimicos: m.tareaId ? (d.quimicos.get(m.tareaId) ?? "") : "",
          averias: o?.averias ?? "",
          mant: o?.mantenimientos ?? "",
        });
      }
      op.getRow(1).font = { bold: true };
      const notas = libro.addWorksheet("Notas");
      notas.addRow([`${d.piscina.nombre} · ${d.piscina.conjunto.nombre} · ${textoMes(opciones.mes)}`]);
      notas.addRow(["Marcas: D = registrada después (toma tardía), S = enviada sin señal. Valores: ! requiere atención, !! fuera de rango."]);
      notas.addRow(["Formato basado en el libro de registro del art. 16 de la Resolución 234 de 2026."]);
      const archivo = Buffer.from(await libro.xlsx.writeBuffer());
      return { archivo, nombre: `${base}.xlsx`, tipo: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
    }

    const { doc, terminar } = nuevoDocumento({
      titulo: "Libro de registro de la piscina",
      subtitulo: `${d.piscina.nombre} · ${d.piscina.conjunto.nombre} · ${textoMes(opciones.mes)}`,
      firma: "CONTROL SAS · Mantenimiento de piscinas",
    });
    datos(doc, [
      ["Piscina", `${d.piscina.nombre} (${ETIQUETA_TIPO[d.piscina.tipo] ?? d.piscina.tipo})`],
      ["Conjunto", d.piscina.conjunto.nombre],
      ["Lugar", rutaLugar(d.piscina.elemento)],
      ["Volumen confirmado", d.piscina.volumenConfirmadoM3 ? `${d.piscina.volumenConfirmadoM3.toString()} m³` : "Sin confirmar"],
      ["Estado actual", ETIQUETA_ESTADO[d.piscina.estadoOperativo] ?? d.piscina.estadoOperativo],
      ["Tomas del mes", String(d.mediciones.length)],
    ]);
    seccion(doc, "Parámetros medidos");
    if (d.mediciones.length === 0) parrafo(doc, "No hay tomas registradas en el mes.");
    else {
      // Como mucho 6 parámetros por tabla para que quepa en la hoja.
      for (let i = 0; i < Math.max(1, d.columnas.length); i += 6) {
        const grupo = d.columnas.slice(i, i + 6);
        tabla(
          doc,
          [
            { titulo: "Fecha y hora", ancho: 2.7 },
            ...(cliente ? [] : [{ titulo: "Medida por", ancho: 2.1 }]),
            ...grupo.map((c) => ({ titulo: tituloParametro(c), ancho: 1.3, alinear: "right" as const })),
            { titulo: "Marcas", ancho: 1.15, alinear: "center" as const },
          ],
          d.mediciones.map((m) => [fechaHora(m.fechaHora), ...(cliente ? [] : [quien(m)]), ...grupo.map((c) => valorDe(m, c.id)), marcas(m)]),
        );
        doc.moveDown(0.5);
      }
    }
    const conOperacion = d.mediciones.filter((x) => x.operacion || (!cliente && x.tareaId && d.quimicos.has(x.tareaId)));
    seccion(doc, "Operación del día");
    if (conOperacion.length === 0) parrafo(doc, "No hay bitácora de operación registrada en el mes.");
    else {
      tabla(
        doc,
        [
          // Igual de ancha que "Fecha y hora": a 1.8 el "p. m." se partía en dos renglones.
          { titulo: "Fecha", ancho: 2.2 },
          { titulo: "Bañistas", ancho: 1, alinear: "right" },
          { titulo: "Retrolavado", ancho: 1.2, alinear: "center" },
          { titulo: "Bomba (h)", ancho: 1, alinear: "right" },
          { titulo: "Agua (m³)", ancho: 1, alinear: "right" },
          { titulo: "Fondo", ancho: 0.8, alinear: "center" },
          { titulo: cliente ? "Averías y mantenimientos" : "Químicos, averías y mantenimientos", ancho: 3.6 },
        ],
        conOperacion.map((m) => {
          const o = m.operacion;
          const notas = [
            !cliente && m.tareaId ? d.quimicos.get(m.tareaId) : null,
            o?.averias ? `Avería: ${o.averias}` : null,
            o?.mantenimientos ? `Mantenimiento: ${o.mantenimientos}` : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return [
            fechaHora(m.fechaHora),
            o?.banistas ?? "",
            o?.retrolavado == null ? "" : `${sino(o.retrolavado)}${o.retrolavadoMin ? ` (${o.retrolavadoMin} min)` : ""}`,
            num(o?.horasBomba),
            num(o?.aguaReposicionM3),
            sino(o?.fondoVisible),
            notas,
          ];
        }),
      );
    }
    if (d.estados.length) {
      seccion(doc, "Cambios de estado en el mes");
      tabla(
        doc,
        [
          { titulo: "Fecha", ancho: 2 },
          { titulo: "Estado", ancho: 4 },
        ],
        d.estados.map((e) => [fechaHora(e.creadoEn), ETIQUETA_ESTADO[e.estadoNuevo] ?? e.estadoNuevo]),
      );
    }
    parrafo(
      doc,
      "Marcas: D = registrada después (toma tardía), S = enviada sin señal. Valores: ! requiere atención, !! fuera del rango vigente al medir. Formato basado en el libro de registro del art. 16 de la Resolución 234 de 2026.",
      { tamano: 8, color: COLORES.apagado },
    );
    return { archivo: await terminar(), nombre: `${base}.pdf`, tipo: "application/pdf" };
  }

  /** Cartel mensual para publicar en un lugar visible: resumen del mes y últimos valores. */
  async cartel(actor: ActorModulo, piscinaId: number, mes: string) {
    const d = await this.datosLibro(actor, piscinaId, mes, true);
    const { doc, terminar } = nuevoDocumento({
      titulo: `Calidad del agua · ${d.piscina.nombre}`,
      subtitulo: `${d.piscina.conjunto.nombre} · ${textoMes(mes)}`,
      firma: "CONTROL SAS · Mantenimiento de piscinas",
    });
    parrafo(doc, `Estado de la piscina: ${ETIQUETA_ESTADO[d.piscina.estadoOperativo] ?? d.piscina.estadoOperativo}`, {
      tamano: 16,
      negrita: true,
      color: ["RESTRINGIDA", "CERRADA_TEMPORALMENTE"].includes(d.piscina.estadoOperativo) ? COLORES.rojo : COLORES.verde,
    });
    const dias = new Set(d.mediciones.map((m) => claveDia(m.fechaHora)));
    // En el mes en curso solo cuentan los días que ya pasaron (hoy incluido).
    const hoy = claveDia(new Date());
    const diasMes = diasDelPeriodo(d.desde, d.hasta);
    const transcurridos = diasMes.filter((dia) => dia <= hoy).length || diasMes.length;
    const enCurso = transcurridos < diasMes.length;
    datos(doc, [
      [
        enCurso ? "Días con control (mes en curso)" : "Días con control en el mes",
        `${dias.size} de ${transcurridos}`,
      ],
      ["Controles registrados", String(d.mediciones.length)],
    ]);

    seccion(doc, "Últimos valores medidos");
    const ultimos = d.columnas
      .map((c) => {
        for (let i = d.mediciones.length - 1; i >= 0; i--) {
          const r = d.mediciones[i].resultados.find((x) => x.parametro.id === c.id && x.estadoDato === "MEDIDO" && x.valor != null);
          if (r) return { c, r, fecha: d.mediciones[i].fechaHora };
        }
        return null;
      })
      .filter((x): x is NonNullable<typeof x> => x != null);
    if (ultimos.length === 0) parrafo(doc, "Sin mediciones en el mes.");
    else {
      tabla(
        doc,
        [
          { titulo: "Parámetro", ancho: 3 },
          { titulo: "Valor", ancho: 1.6, alinear: "right" },
          { titulo: "Estado", ancho: 1.8, alinear: "center" },
          { titulo: "Medido", ancho: 2.2 },
        ],
        ultimos.map(({ c, r, fecha }) => [
          c.nombre,
          `${r.valor!.toString()} ${c.unidad}`.trim(),
          r.semaforo === "VERDE" ? "En rango" : r.semaforo === "ROJO" ? "Fuera de rango" : r.semaforo === "AMARILLO" ? "En atención" : "Sin rango",
          fechaHora(fecha),
        ]),
      );
    }

    seccion(doc, "Resultados del mes");
    const filas = d.columnas.map((c) => {
      const rs = d.mediciones.flatMap((m) => m.resultados.filter((r) => r.parametro.id === c.id && r.estadoDato === "MEDIDO" && r.semaforo !== "GRIS"));
      const enRango = rs.filter((r) => r.semaforo === "VERDE").length;
      return [c.nombre, String(rs.length), rs.length ? `${Math.round((enRango / rs.length) * 100)} %` : "—"];
    });
    if (filas.length) {
      tabla(
        doc,
        [
          { titulo: "Parámetro", ancho: 3 },
          { titulo: "Lecturas", ancho: 1.5, alinear: "right" },
          { titulo: "En rango", ancho: 1.5, alinear: "right" },
        ],
        filas,
      );
    }
    for (const c of d.columnas.slice(0, 3)) {
      const medidos = d.mediciones.flatMap((m) =>
        m.resultados
          .filter((r) => r.parametro.id === c.id && r.estadoDato === "MEDIDO" && r.valor != null)
          .map((r) => ({ fecha: m.fechaHora, valor: Number(r.valor), ev: (r.evaluacionJson ?? {}) as Record<string, unknown> })),
      );
      // La banda es el rango con que se evaluó la última lectura.
      const ultimo = medidos[medidos.length - 1]?.ev ?? {};
      const numero = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
      graficaLineas(
        doc,
        tituloParametro(c),
        medidos.map(({ fecha, valor }) => ({ fecha, valor })),
        { minimo: numero(ultimo.minimo), maximo: numero(ultimo.maximo) },
      );
    }
    if (d.estados.length) {
      seccion(doc, "Restricciones o cierres del mes");
      for (const e of d.estados) parrafo(doc, `${fechaHora(e.creadoEn)}: ${ETIQUETA_ESTADO[e.estadoNuevo] ?? e.estadoNuevo}`);
    }
    parrafo(doc, "Los rangos de referencia son los vigentes al momento de cada medición.", { tamano: 8, color: COLORES.apagado });
    return { archivo: await terminar(), nombre: `${nombreArchivo(`cartel_${d.piscina.nombre}_${mes}`)}.pdf`, tipo: "application/pdf" };
  }
}
