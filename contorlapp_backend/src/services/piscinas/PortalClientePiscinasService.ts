// src/services/piscinas/PortalClientePiscinasService.ts
//
// Consulta del administrador (cliente) sobre las piscinas de sus conjuntos
// (docs/piscinas.md, "Vista del administrador"). Solo lectura y con datos
// reducidos: estado de uso, últimas mediciones con su semáforo, historial de
// mediciones y el informe mensual. No incluye nada interno: ni tratamientos,
// dosis, productos o fórmulas, ni quién midió, fotos, GPS u observaciones del
// personal, ni costos. El alcance (sus conjuntos) lo da filtroPiscinasVisibles.
import type { PrismaClient } from "@prisma/client";

import type { ActorModulo } from "../../controller/actorModulo";
import { exigirPiscinaVisible, filtroPiscinasVisibles } from "./alcance";
import { InformePiscinasService } from "./InformePiscinasService";
import { ultimasLecturas } from "./lecturas";

const DIAS_HISTORIAL = 31;

type Rango = { minimo: unknown; maximo: unknown };

function rangoDe(evaluacion: unknown): Rango | null {
  const e = (evaluacion ?? {}) as Record<string, unknown>;
  // Sin rango vigente en su hora (medición sin evaluar): no hay rango que mostrar.
  if ((e.minimo ?? null) === null && (e.maximo ?? null) === null) return null;
  return { minimo: e.minimo ?? null, maximo: e.maximo ?? null };
}

export class PortalClientePiscinasService {
  constructor(private prisma: PrismaClient) {}

  /** Piscinas activas de los conjuntos del cliente con su estado y últimas lecturas. */
  async listar(actor: ActorModulo) {
    const piscinas = await this.prisma.piscina.findMany({
      where: { AND: [filtroPiscinasVisibles(actor), { activo: true }] },
      select: {
        id: true,
        nombre: true,
        tipo: true,
        estadoOperativo: true,
        conjunto: { select: { nit: true, nombre: true } },
        alertas: { where: { estado: { in: ["ABIERTA", "EN_TRATAMIENTO"] } }, select: { nivel: true } },
      },
      orderBy: [{ conjunto: { nombre: "asc" } }, { nombre: "asc" }],
    });
    const ids = piscinas.map((p) => p.id);
    const [lecturas, parametros] = await Promise.all([ultimasLecturas(this.prisma, ids), this.parametros(actor)]);
    return piscinas.map((p) => {
      const propias = [...(lecturas.get(p.id)?.values() ?? [])];
      return {
        id: p.id,
        nombre: p.nombre,
        tipo: p.tipo,
        conjuntoId: p.conjunto.nit,
        conjuntoNombre: p.conjunto.nombre,
        estadoOperativo: p.estadoOperativo,
        alertasAbiertas: {
          rojas: p.alertas.filter((a) => a.nivel === "ROJO").length,
          amarillas: p.alertas.filter((a) => a.nivel === "AMARILLO").length,
        },
        ultimaMedicion: propias.reduce<Date | null>((max, l) => (!max || l.fechaHora > max ? l.fechaHora : max), null),
        lecturas: propias
          .map((l) => {
            const parametro = parametros.get(l.parametroId);
            return {
              parametro: parametro?.nombre ?? l.codigo,
              unidad: parametro?.unidad ?? "",
              orden: parametro?.orden ?? 0,
              valor: l.valor,
              semaforo: l.semaforo,
              fechaHora: l.fechaHora,
            };
          })
          .sort((a, b) => a.orden - b.orden),
      };
    });
  }

  /** Ficha básica, mediciones del último mes y cambios de estado de una piscina suya. */
  async detalle(actor: ActorModulo, id: number) {
    await exigirPiscinaVisible(this.prisma, actor, id);
    const desde = new Date(Date.now() - DIAS_HISTORIAL * 86_400_000);
    const [piscina, mediciones, estados] = await Promise.all([
      this.prisma.piscina.findUniqueOrThrow({
        where: { id },
        select: {
          id: true,
          nombre: true,
          tipo: true,
          estadoOperativo: true,
          volumenConfirmadoM3: true,
          conjunto: { select: { nit: true, nombre: true } },
        },
      }),
      this.prisma.medicionPiscina.findMany({
        where: { piscinaId: id, anulada: false, fechaHora: { gte: desde } },
        select: {
          fechaHora: true,
          resultados: {
            select: {
              estadoDato: true,
              valor: true,
              unidad: true,
              semaforo: true,
              evaluacionJson: true,
              parametro: { select: { nombre: true, orden: true } },
            },
          },
        },
        orderBy: { fechaHora: "desc" },
        take: 200,
      }),
      this.prisma.piscinaEstadoHistorial.findMany({
        where: { piscinaId: id },
        select: { estadoNuevo: true, creadoEn: true },
        orderBy: { creadoEn: "desc" },
        take: 20,
      }),
    ]);
    return {
      id: piscina.id,
      nombre: piscina.nombre,
      tipo: piscina.tipo,
      conjuntoId: piscina.conjunto.nit,
      conjuntoNombre: piscina.conjunto.nombre,
      estadoOperativo: piscina.estadoOperativo,
      volumenM3: piscina.volumenConfirmadoM3?.toString() ?? null,
      mediciones: mediciones.map((m) => ({
        fechaHora: m.fechaHora,
        resultados: m.resultados
          .slice()
          .sort((a, b) => a.parametro.orden - b.parametro.orden)
          .map((r) => ({
            parametro: r.parametro.nombre,
            estadoDato: r.estadoDato,
            valor: r.valor?.toString() ?? null,
            unidad: r.unidad,
            semaforo: r.semaforo,
            rango: rangoDe(r.evaluacionJson),
          })),
      })),
      cambiosDeEstado: estados.map((e) => ({ estado: e.estadoNuevo, fecha: e.creadoEn })),
    };
  }

  /** Informe mensual para el cliente: de una piscina o consolidado del conjunto, nunca el interno. */
  informe(actor: ActorModulo, opciones: { anio: number; mes: number; piscinaId?: number; conjuntoId?: string }) {
    return new InformePiscinasService(this.prisma).generar(actor, {
      alcance: opciones.piscinaId ? "PISCINA" : "CLIENTE",
      anio: opciones.anio,
      mes: opciones.mes,
      piscinaId: opciones.piscinaId,
      conjuntoId: opciones.conjuntoId,
      recomendaciones: null,
      conclusiones: null,
    });
  }

  private async parametros(actor: ActorModulo) {
    const lista = await this.prisma.parametroAgua.findMany({
      where: { empresaId: actor.empresaId },
      select: { id: true, nombre: true, unidad: true, orden: true },
    });
    return new Map(lista.map((p) => [p.id, p]));
  }
}
