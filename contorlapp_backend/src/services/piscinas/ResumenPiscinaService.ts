// src/services/piscinas/ResumenPiscinaService.ts
//
// Panel de una piscina para el gerente (docs/piscinas.md, "Panel de la
// piscina"): calidad del agua (última lectura de cada parámetro contra su
// rango vigente), alertas abiertas, químicos con existencias bajas en el
// conjunto y las últimas mediciones. Solo lee: nada de rangos ni fórmulas aquí.
import type { Prisma, PrismaClient } from "@prisma/client";

import type { ActorModulo } from "../../controller/actorModulo";
import { seleccionarRango } from "../../utils/piscinas/evaluacion";
import { exigirPiscinaVisible } from "./alcance";
import { peorSemaforo, semaforoGeneral } from "./HoyPiscinasService";
import { ultimasLecturas } from "./lecturas";
import { serializarMedicion } from "./MotorPiscinasService";
import { rutaLugar } from "./PiscinaService";
import { quimicosBajosDe } from "./quimicosBajos";

const MEDICIONES_RESUMEN = 5;

const incluir = {
  resultados: { include: { parametro: { select: { codigo: true, nombre: true } } } },
  operacion: true,
} satisfies Prisma.MedicionPiscinaInclude;

/**
 * De qué lado del rango quedó un valor. `null` si está dentro o no hay rango
 * con que compararlo (un límite sin definir no se incumple).
 */
export function ladoDelRango(
  valor: number | null,
  minimo: number | null,
  maximo: number | null,
): "ALTO" | "BAJO" | null {
  if (valor === null) return null;
  if (maximo !== null && valor > maximo) return "ALTO";
  if (minimo !== null && valor < minimo) return "BAJO";
  return null;
}

const numero = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export class ResumenPiscinaService {
  constructor(private prisma: PrismaClient) {}

  async resumen(actor: ActorModulo, piscinaId: number) {
    await exigirPiscinaVisible(this.prisma, actor, piscinaId);
    const piscina = await this.prisma.piscina.findUniqueOrThrow({
      where: { id: piscinaId },
      select: {
        id: true,
        nombre: true,
        tipo: true,
        activo: true,
        estadoOperativo: true,
        conjuntoId: true,
        conjunto: { select: { nombre: true } },
        elemento: { select: { nombre: true, padreId: true, padre: { select: { nombre: true } }, ubicacion: { select: { nombre: true } } } },
      },
    });
    const [parametros, alertas, mediciones, quimicosBajos] = await Promise.all([
      this.parametros(piscinaId, piscina.tipo),
      this.alertas(piscinaId),
      this.prisma.medicionPiscina.findMany({
        where: { piscinaId, anulada: false },
        include: incluir,
        orderBy: { fechaHora: "desc" },
        take: MEDICIONES_RESUMEN,
      }),
      quimicosBajosDe(this.prisma, actor, [piscina.conjuntoId]).then((m) => m.get(piscina.conjuntoId) ?? []),
    ]);
    const filas = await this.conNombres(mediciones);
    const ultima = filas[0] ?? null;
    return {
      piscina: {
        id: piscina.id,
        nombre: piscina.nombre,
        tipo: piscina.tipo,
        activo: piscina.activo,
        estadoOperativo: piscina.estadoOperativo,
        conjuntoId: piscina.conjuntoId,
        conjuntoNombre: piscina.conjunto.nombre,
        lugar: rutaLugar(piscina.elemento),
      },
      semaforo: semaforoGeneral(
        alertas.filter((a) => a.nivel === "ROJO").length,
        alertas.filter((a) => a.nivel === "AMARILLO").length,
        ultima?.resultados.map((r) => r.semaforo) ?? null,
      ),
      ultimaMedicion: ultima ? { id: ultima.id, fechaHora: ultima.fechaHora, medidaPor: ultima.medidaPor, tardia: ultima.tardia } : null,
      parametros,
      alertas,
      quimicosBajos,
      mediciones: filas,
    };
  }

  /** Mediciones de la piscina con quién midió y el estado general de cada toma. */
  async mediciones(actor: ActorModulo, piscinaId: number, filtros: { desde?: Date; hasta?: Date }) {
    await exigirPiscinaVisible(this.prisma, actor, piscinaId);
    const filas = await this.prisma.medicionPiscina.findMany({
      where: { piscinaId, fechaHora: { gte: filtros.desde, lte: filtros.hasta } },
      include: incluir,
      orderBy: { fechaHora: "desc" },
      take: 500,
    });
    return this.conNombres(filas);
  }

  /**
   * Qué se mide en la piscina y cómo está: la última lectura MEDIDA contra el
   * rango vigente de hoy (el semáforo es el que se guardó al medir). Si la
   * piscina no tiene parámetros elegidos, los que ya se le midieron.
   */
  private async parametros(piscinaId: number, tipo: string) {
    const [config, lecturas] = await Promise.all([
      this.prisma.piscinaParametroConfig.findMany({
        where: { piscinaId, activo: true, parametro: { activo: true } },
        select: { parametroId: true },
      }),
      ultimasLecturas(this.prisma, [piscinaId]).then((m) => m.get(piscinaId) ?? new Map()),
    ]);
    const ids = config.length ? config.map((c) => c.parametroId) : [...lecturas.keys()];
    if (ids.length === 0) return [];
    const parametros = await this.prisma.parametroAgua.findMany({
      where: { id: { in: ids }, activo: true },
      include: { rangos: { where: { vigenteHasta: null } } },
      orderBy: [{ orden: "asc" }, { nombre: "asc" }],
    });
    const ahora = new Date();
    return parametros.map((p) => {
      const rango = seleccionarRango(p.rangos, tipo, ahora);
      const l = lecturas.get(p.id) ?? null;
      const minimo = numero(rango?.minimo);
      const maximo = numero(rango?.maximo);
      const valor = numero(l?.valor);
      return {
        parametroId: p.id,
        codigo: p.codigo,
        nombre: p.nombre,
        unidad: p.unidad,
        decimales: p.decimales,
        rango: rango ? { minimo, maximo, objetivo: numero(rango.objetivo) } : null,
        valor,
        semaforo: l?.semaforo ?? null,
        lado: ladoDelRango(valor, minimo, maximo),
        fechaHora: l?.fechaHora ?? null,
      };
    });
  }

  /** Alertas abiertas con el valor y el límite que las disparó. */
  private async alertas(piscinaId: number) {
    const filas = await this.prisma.alertaPiscina.findMany({
      where: { piscinaId, estado: { in: ["ABIERTA", "EN_TRATAMIENTO"] } },
      include: {
        parametro: { select: { id: true, nombre: true, unidad: true } },
        tratamientos: { orderBy: { creadoEn: "desc" }, take: 1, select: { estado: true } },
      },
      // El enum va VERDE < AMARILLO < ROJO: primero lo más grave.
      orderBy: [{ nivel: "desc" }, { abiertaEn: "desc" }],
    });
    const idsResultado = filas.map((a) => a.ultimoResultadoId ?? a.resultadoOrigenId).filter((x): x is number => x != null);
    const resultados = idsResultado.length
      ? await this.prisma.resultadoParametro.findMany({ where: { id: { in: idsResultado } }, select: { id: true, valor: true, evaluacionJson: true } })
      : [];
    return filas.map((a) => {
      const r = resultados.find((x) => x.id === (a.ultimoResultadoId ?? a.resultadoOrigenId));
      const ev = (r?.evaluacionJson ?? {}) as Record<string, unknown>;
      const valor = numero(r?.valor);
      const minimo = numero(ev.minimo);
      const maximo = numero(ev.maximo);
      return {
        id: a.id,
        tipo: a.tipo,
        nivel: a.nivel,
        estado: a.estado,
        parametroId: a.parametro?.id ?? null,
        parametro: a.parametro?.nombre ?? null,
        unidad: a.parametro?.unidad ?? null,
        mensaje: a.mensaje,
        valor,
        minimo,
        maximo,
        lado: ladoDelRango(valor, minimo, maximo),
        abiertaEn: a.abiertaEn,
        tratamiento: a.tratamientos[0]?.estado ?? null,
      };
    });
  }

  private async conNombres(filas: Array<Prisma.MedicionPiscinaGetPayload<{ include: typeof incluir }>>) {
    const ids = [...new Set(filas.map((m) => m.medidaPorId ?? m.registradaPorId))];
    const personas = ids.length
      ? await this.prisma.usuario.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } })
      : [];
    const nombres = new Map(personas.map((p) => [p.id, p.nombre]));
    return filas.map((m) => ({
      ...serializarMedicion(m),
      medidaPor: nombres.get(m.medidaPorId ?? m.registradaPorId) ?? null,
      semaforo: peorSemaforo(m.resultados.map((r) => r.semaforo)) ?? "GRIS",
    }));
  }
}
