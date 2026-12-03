// src/services/piscinas/lecturas.ts
//
// Lecturas vigentes por piscina y parámetro, y mediciones pendientes según la
// frecuencia configurada (PiscinaParametroConfig). "Pendiente" se calcula,
// nunca se rellena con valores.
import { Prisma } from "@prisma/client";

import type { DbClient } from "../../db/types";

export type LecturaPiscina = {
  piscinaId: number;
  parametroId: number;
  codigo: string;
  estadoDato: string;
  valor: string | null;
  semaforo: string;
  fechaHora: Date;
  resultadoId: number;
};

/** Última lectura MEDIDA de cada parámetro en cada piscina (mediciones no anuladas). */
export async function ultimasLecturas(
  db: DbClient,
  piscinaIds: number[],
  desde?: Date,
): Promise<Map<number, Map<number, LecturaPiscina>>> {
  const resultado = new Map<number, Map<number, LecturaPiscina>>();
  if (piscinaIds.length === 0) return resultado;

  const filtroDesde = desde ? Prisma.sql`AND m."fechaHora" >= ${desde}` : Prisma.empty;
  const filas = await db.$queryRaw<
    Array<{
      piscinaId: number;
      parametroId: number;
      codigo: string;
      estadoDato: string;
      valor: Prisma.Decimal | null;
      semaforo: string;
      fechaHora: Date;
      resultadoId: number;
    }>
  >`
    SELECT DISTINCT ON (m."piscinaId", r."parametroId")
      m."piscinaId" AS "piscinaId",
      r."parametroId" AS "parametroId",
      p."codigo" AS "codigo",
      r."estadoDato"::text AS "estadoDato",
      r."valor" AS "valor",
      r."semaforo"::text AS "semaforo",
      m."fechaHora" AS "fechaHora",
      r."id" AS "resultadoId"
    FROM "ResultadoParametro" r
    JOIN "MedicionPiscina" m ON m."id" = r."medicionId"
    JOIN "ParametroAgua" p ON p."id" = r."parametroId"
    WHERE m."piscinaId" IN (${Prisma.join(piscinaIds)})
      AND m."anulada" = false
      AND r."estadoDato" = 'MEDIDO'
      ${filtroDesde}
    ORDER BY m."piscinaId", r."parametroId", m."fechaHora" DESC, r."id" DESC
  `;

  for (const fila of filas) {
    const porParametro = resultado.get(fila.piscinaId) ?? new Map<number, LecturaPiscina>();
    porParametro.set(fila.parametroId, {
      ...fila,
      valor: fila.valor === null ? null : fila.valor.toString(),
    });
    resultado.set(fila.piscinaId, porParametro);
  }
  return resultado;
}

export type MedicionPendiente = {
  piscinaId: number;
  parametroId: number;
  parametro: string;
  frecuenciaHoras: number;
  ultimaMedicion: Date | null;
  vencidaDesde: Date;
};

/** Parámetros obligatorios cuya última lectura es más vieja que su frecuencia. */
export async function medicionesPendientes(
  db: DbClient,
  piscinaIds: number[],
  ahora = new Date(),
): Promise<MedicionPendiente[]> {
  if (piscinaIds.length === 0) return [];
  const [configs, lecturas] = await Promise.all([
    db.piscinaParametroConfig.findMany({
      where: { piscinaId: { in: piscinaIds }, activo: true, obligatorio: true, parametro: { activo: true } },
      select: {
        piscinaId: true,
        parametroId: true,
        frecuenciaHoras: true,
        parametro: { select: { nombre: true } },
        piscina: { select: { creadoEn: true } },
      },
    }),
    ultimasLecturas(db, piscinaIds),
  ]);

  const pendientes: MedicionPendiente[] = [];
  for (const config of configs) {
    const ultima = lecturas.get(config.piscinaId)?.get(config.parametroId)?.fechaHora ?? null;
    const referencia = ultima ?? config.piscina.creadoEn;
    const vence = new Date(referencia.getTime() + config.frecuenciaHoras * 3600_000);
    if (!ultima || vence.getTime() <= ahora.getTime()) {
      pendientes.push({
        piscinaId: config.piscinaId,
        parametroId: config.parametroId,
        parametro: config.parametro.nombre,
        frecuenciaHoras: config.frecuenciaHoras,
        ultimaMedicion: ultima,
        vencidaDesde: ultima ? vence : config.piscina.creadoEn,
      });
    }
  }
  return pendientes;
}

/** Estados de Tarea que significan "se ejecutó" (el producto se aplicó). */
export const ESTADOS_TAREA_APLICADA = ["COMPLETADA", "APROBADA", "PENDIENTE_APROBACION"] as const;
/** Estados de Tarea que significan "no se ejecutó". */
export const ESTADOS_TAREA_NO_APLICADA = ["NO_COMPLETADA", "RECHAZADA"] as const;

export function tareaAplicada(estado: string | null | undefined): boolean {
  return (ESTADOS_TAREA_APLICADA as readonly string[]).includes(String(estado));
}

export function tareaNoAplicada(estado: string | null | undefined): boolean {
  return (ESTADOS_TAREA_NO_APLICADA as readonly string[]).includes(String(estado));
}
