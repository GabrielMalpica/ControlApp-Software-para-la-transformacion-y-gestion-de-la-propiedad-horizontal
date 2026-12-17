// src/services/piscinas/HoyPiscinasService.ts
//
// Tarjeta "Hoy" de cada piscina en el inicio del módulo (docs/piscinas.md,
// "Inicio del módulo"): semáforo, última toma con sus valores contra el rango
// con que se evaluó, quién midió y cuándo, y las tomas previstas hoy por las
// actividades marcadas con "Requiere toma de parámetros". Registrar no es lo
// mismo que cumplir: las tomas del día cuentan aparte de las desviaciones.
import type { PrismaClient } from "@prisma/client";

import type { ActorModulo } from "../../controller/actorModulo";
import { filtroPiscinasVisibles } from "./alcance";
import { piscinasPorElemento } from "./lugares";
import { rutaLugar } from "./PiscinaService";

/** Colombia no tiene horario de verano: el día va de 05:00 a 05:00 UTC. */
const DESFASE_COLOMBIA_MS = 5 * 3600_000;
const DIA_MS = 24 * 3600_000;

/** Inicio y fin del día de hoy en Colombia (UTC). */
export function diaColombia(ahora: Date): { inicio: Date; fin: Date } {
  const local = new Date(ahora.getTime() - DESFASE_COLOMBIA_MS);
  const inicio = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + DESFASE_COLOMBIA_MS;
  return { inicio: new Date(inicio), fin: new Date(inicio + DIA_MS) };
}

const PESO_SEMAFORO: Record<string, number> = { ROJO: 3, AMARILLO: 2, VERDE: 1, GRIS: 0 };

/** El peor semáforo de una lista (ROJO > AMARILLO > VERDE > GRIS). */
export function peorSemaforo(semaforos: string[]): string | null {
  let peor: string | null = null;
  for (const s of semaforos) {
    if (peor === null || (PESO_SEMAFORO[s] ?? 0) > (PESO_SEMAFORO[peor] ?? 0)) peor = s;
  }
  return peor;
}

/**
 * Estado general de la piscina para la tarjeta: las alertas abiertas mandan;
 * sin alertas, el peor resultado de la última toma; sin tomas, SIN_DATOS.
 */
export function semaforoGeneral(alertasRojas: number, alertasAmarillas: number, ultimaToma: string[] | null): string {
  if (alertasRojas > 0) return "ROJO";
  if (alertasAmarillas > 0) return "AMARILLO";
  if (!ultimaToma || ultimaToma.length === 0) return "SIN_DATOS";
  // Nada evaluable (sin rango o sin medir): no se puede decir que está bien.
  const peor = peorSemaforo(ultimaToma);
  return peor === null ? "SIN_DATOS" : peor;
}

export class HoyPiscinasService {
  constructor(private prisma: PrismaClient) {}

  async hoy(actor: ActorModulo, filtros: { conjuntoId?: string } = {}) {
    const ahora = new Date();
    const { inicio, fin } = diaColombia(ahora);
    const piscinas = await this.prisma.piscina.findMany({
      where: {
        AND: [filtroPiscinasVisibles(actor), { activo: true }, filtros.conjuntoId ? { conjuntoId: filtros.conjuntoId } : {}],
      },
      select: {
        id: true,
        nombre: true,
        tipo: true,
        conjuntoId: true,
        estadoOperativo: true,
        elementoId: true,
        conjunto: { select: { nombre: true } },
        elemento: { select: { nombre: true, padreId: true, padre: { select: { nombre: true } }, ubicacion: { select: { nombre: true } } } },
        alertas: { where: { estado: { in: ["ABIERTA", "EN_TRATAMIENTO"] } }, select: { nivel: true } },
      },
      orderBy: [{ conjunto: { nombre: "asc" } }, { nombre: "asc" }],
    });
    if (piscinas.length === 0) return { fecha: inicio, piscinas: [] };
    const ids = piscinas.map((p) => p.id);

    // Última toma válida de cada piscina (una consulta por piscina sería N+1).
    const ultimas = await this.prisma.medicionPiscina.findMany({
      where: { piscinaId: { in: ids }, anulada: false },
      distinct: ["piscinaId"],
      orderBy: [{ piscinaId: "asc" }, { fechaHora: "desc" }],
      select: {
        id: true,
        piscinaId: true,
        fechaHora: true,
        tardia: true,
        sinConexion: true,
        registradaPorId: true,
        medidaPorId: true,
        resultados: {
          select: {
            estadoDato: true,
            valor: true,
            unidad: true,
            semaforo: true,
            evaluacionJson: true,
            parametro: { select: { id: true, nombre: true, codigo: true } },
          },
          orderBy: { parametroId: "asc" },
        },
      },
    });
    const personas = await this.nombres(ultimas.flatMap((m) => [m.registradaPorId, m.medidaPorId]));

    // Tomas previstas hoy: actividades marcadas del día en el lugar de la piscina.
    const elementos = [...new Set(piscinas.flatMap((p) => [p.elementoId, p.elemento.padreId]).filter((x): x is number => x != null))];
    const tareas = await this.prisma.tarea.findMany({
      where: {
        requiereTomaParametros: true,
        borrador: false,
        elementoId: { in: elementos },
        fechaInicio: { lt: fin },
        fechaFin: { gte: inicio },
        // Las que no se hicieron no cuentan como toma prevista cumplible.
        estado: { notIn: ["NO_COMPLETADA", "RECHAZADA"] },
      },
      select: { id: true, elementoId: true, estado: true, fechaInicio: true, fechaFin: true },
    });
    const cubiertas = await piscinasPorElemento(
      this.prisma,
      tareas.map((t) => t.elementoId).filter((x): x is number => x != null),
    );
    const hechas = await this.prisma.medicionPiscina.findMany({
      where: { tareaId: { in: tareas.map((t) => t.id) }, anulada: false },
      select: { tareaId: true, piscinaId: true },
    });
    const hechasSet = new Set(hechas.map((h) => `${h.tareaId}:${h.piscinaId}`));
    const medidasHoy = await this.prisma.medicionPiscina.groupBy({
      by: ["piscinaId"],
      where: { piscinaId: { in: ids }, anulada: false, fechaHora: { gte: inicio, lt: fin } },
      _count: { _all: true },
    });

    return {
      fecha: inicio,
      piscinas: piscinas.map((p) => {
        const ultima = ultimas.find((m) => m.piscinaId === p.id) ?? null;
        const rojas = p.alertas.filter((a) => a.nivel === "ROJO").length;
        const amarillas = p.alertas.filter((a) => a.nivel === "AMARILLO").length;
        const delDia = tareas.filter((t) => t.elementoId != null && (cubiertas.get(t.elementoId) ?? []).some((x) => x.id === p.id));
        const previstas = delDia.length;
        const cumplidas = delDia.filter((t) => hechasSet.has(`${t.id}:${p.id}`)).length;
        const vencidas = delDia.filter((t) => !hechasSet.has(`${t.id}:${p.id}`) && t.fechaFin.getTime() < ahora.getTime()).length;
        return {
          id: p.id,
          nombre: p.nombre,
          tipo: p.tipo,
          conjuntoId: p.conjuntoId,
          conjuntoNombre: p.conjunto.nombre,
          lugar: rutaLugar(p.elemento),
          estadoOperativo: p.estadoOperativo,
          semaforo: semaforoGeneral(rojas, amarillas, ultima?.resultados.map((r) => r.semaforo) ?? null),
          alertasRojas: rojas,
          alertasAmarillas: amarillas,
          medidaHoy: (medidasHoy.find((m) => m.piscinaId === p.id)?._count._all ?? 0) > 0,
          tomasHoy: { previstas, hechas: cumplidas, pendientes: previstas - cumplidas, vencidas },
          ultimaToma: ultima
            ? {
                id: ultima.id,
                fechaHora: ultima.fechaHora,
                tardia: ultima.tardia,
                sinConexion: ultima.sinConexion,
                medidaPor: personas.get(ultima.medidaPorId ?? ultima.registradaPorId) ?? null,
                resultados: ultima.resultados.map((r) => {
                  const ev = (r.evaluacionJson ?? {}) as Record<string, unknown>;
                  return {
                    parametroId: r.parametro.id,
                    parametro: r.parametro.nombre,
                    estadoDato: r.estadoDato,
                    valor: r.valor?.toString() ?? null,
                    unidad: r.unidad,
                    semaforo: r.semaforo,
                    minimo: ev.minimo ?? null,
                    maximo: ev.maximo ?? null,
                  };
                }),
              }
            : null,
        };
      }),
    };
  }

  private async nombres(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
    const unicos = [...new Set(ids.filter((x): x is string => typeof x === "string" && x.length > 0))];
    if (unicos.length === 0) return new Map();
    const filas = await this.prisma.usuario.findMany({ where: { id: { in: unicos } }, select: { id: true, nombre: true } });
    return new Map(filas.map((f) => [f.id, f.nombre]));
  }
}
