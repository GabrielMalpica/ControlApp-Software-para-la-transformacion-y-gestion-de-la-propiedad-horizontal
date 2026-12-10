// src/aplicacion/accionesLote.ts
//
// Lotes de ACCIONES para los módulos que el gerente configura y opera por MCP
// (Cotizaciones y órdenes de servicio, Piscinas, hoja de vida). Cada acción
// llama al mismo service que la ruta de la app, con las mismas reglas:
// - previsualizar ejecuta todo el lote dentro de una transacción y la deshace
//   (`simularEnTransaccion`): detecta cualquier error, también los que solo
//   aparecen por el orden de las acciones;
// - confirmar ejecuta el mismo lote en una transacción: todo o nada;
// - una acción que crea algo puede llevar `alias` y las siguientes lo usan
//   con "@alias" en cualquier campo de id (crear un cliente y su cotización
//   en el mismo lote, emitirla y registrar la respuesta...);
// - el impacto que se compara al confirmar es determinista: lo que hará cada
//   acción con nombres y valores, nunca ids ni consecutivos generados.
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

import type { ActorModulo } from "../controller/actorModulo";
import { errorAplicacion, type ContextoAccion } from "./contexto";
import {
  clienteDeLote,
  ejecutarEnTransaccion,
  errorDeLote,
  esErrorDeBase,
  motivoDeError,
  simularEnTransaccion,
  sinCedulas,
  type ErrorFila,
} from "./lotes";
import { asegurarPermiso } from "./politicas";

/** "@nombre": id de algo creado antes en el mismo lote. */
export const PATRON_ALIAS = /^@[A-Za-z0-9_-]{1,30}$/;

export const aliasDeLote = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,30}$/, "Alias de 1 a 30 letras, números, - o _.")
  .optional()
  .describe("Nombre para usar lo que crea esta acción en las siguientes del lote, escribiendo \"@alias\" donde va el id.");

/** Id existente o "@alias" de algo creado antes en el lote. */
export const idOAlias = z.union([
  z.number().int().positive(),
  z.string().regex(PATRON_ALIAS, "Use un id numérico o \"@alias\" de una acción anterior del lote."),
]);

export type SalidaAccion = {
  /** Lo que hizo, con nombres y valores: entra en el impacto (determinista). */
  descripcion: string;
  /** Id de lo creado o tocado: para alias y para el resultado final. */
  id?: number | string;
  /** Datos útiles tras confirmar (códigos, estados, totales). No entran en el impacto. */
  resultado?: Record<string, unknown>;
  /** La acción toca algo de un conjunto (bitácora). */
  conjuntoId?: string | null;
};

export type ContextoLoteAcciones = {
  /** Cliente de la transacción del lote (emula $transaction). */
  prisma: PrismaClient;
  ctx: ContextoAccion;
  actor: ActorModulo;
  /** Un service por lote, construido con el cliente de la transacción. */
  servicio<T>(clave: string, crear: (prisma: PrismaClient) => T): T;
};

export type DefinicionAccion = {
  titulo: string;
  /** Alguno de estos permisos de la matriz (como `requirePermission` de la ruta). */
  permisos: string[];
  /** Acciones con consecuencias sanitarias, contables o contractuales: aprobación en ControlApp. */
  sensible?: (datos: Record<string, unknown>) => boolean;
  ejecutar: (lote: ContextoLoteAcciones, datos: any) => Promise<SalidaAccion>;
};

export type CatalogoAcciones = Record<string, DefinicionAccion>;

export type AccionDeLote = { accion: string; alias?: string } & Record<string, unknown>;

/**
 * Los campos de un DTO de la app sin algunos (p. ej. ids de personas, que
 * por MCP van como referencias). Sirve también para DTO con reglas de
 * objeto, que en zod 4 no admiten `.omit()`: el DTO completo vuelve a
 * validar al ejecutar.
 */
export function camposDe<T extends z.ZodRawShape>(esquema: { shape: T }, ...quitar: Array<keyof T & string>) {
  const forma: Record<string, unknown> = { ...esquema.shape };
  for (const campo of quitar) delete forma[campo];
  return forma as unknown as Omit<T, (typeof quitar)[number]>;
}

export function actorDeContexto(ctx: ContextoAccion): ActorModulo {
  return { id: ctx.actor.id, rol: ctx.actor.rol, empresaId: ctx.empresaId, nombre: ctx.actor.nombre };
}

/** Reemplaza cada "@alias" (en cualquier nivel) por el id que se le asignó antes. */
export function resolverAlias(valor: unknown, alias: ReadonlyMap<string, number | string>): unknown {
  if (typeof valor === "string" && PATRON_ALIAS.test(valor)) {
    const id = alias.get(valor.slice(1));
    if (id === undefined) {
      throw errorAplicacion(400, `${valor} no es el alias de una acción anterior de este lote.`, "ALIAS_DESCONOCIDO");
    }
    return id;
  }
  if (Array.isArray(valor)) return valor.map((v) => resolverAlias(v, alias));
  if (valor && typeof valor === "object" && !(valor instanceof Date)) {
    return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, resolverAlias(v, alias)]));
  }
  return valor;
}

/** Errores de estructura antes de tocar la base: acciones desconocidas y alias repetidos o usados antes de existir. */
export function revisarEstructura(catalogo: CatalogoAcciones, acciones: AccionDeLote[]): ErrorFila[] {
  const errores: ErrorFila[] = [];
  const definidos = new Set<string>();
  acciones.forEach((accion, indice) => {
    const fila = indice + 1;
    if (!catalogo[accion.accion]) {
      errores.push({ fila, etiqueta: accion.accion, motivo: "Acción desconocida." });
      return;
    }
    const usados = new Set<string>();
    const recorrer = (valor: unknown) => {
      if (typeof valor === "string" && PATRON_ALIAS.test(valor)) usados.add(valor.slice(1));
      else if (Array.isArray(valor)) valor.forEach(recorrer);
      else if (valor && typeof valor === "object") Object.values(valor).forEach(recorrer);
    };
    const { alias, ...resto } = accion;
    recorrer(resto);
    const faltantes = [...usados].filter((a) => !definidos.has(a));
    if (faltantes.length) {
      errores.push({
        fila,
        etiqueta: accion.accion,
        motivo: `Usa ${faltantes.map((a) => `@${a}`).join(", ")} antes de que una acción anterior lo cree.`,
      });
    }
    if (alias) {
      if (definidos.has(alias)) errores.push({ fila, etiqueta: accion.accion, motivo: `El alias "${alias}" ya se usó en este lote.` });
      definidos.add(alias);
    }
  });
  return errores;
}

export function loteEsSensible(catalogo: CatalogoAcciones, acciones: AccionDeLote[]): boolean {
  return acciones.some((a) => catalogo[a.accion]?.sensible?.(a) ?? false);
}

type ResultadoLote = {
  impacto: Array<{ fila: number; accion: string; descripcion: string; alias?: string }>;
  resultados: Array<{ fila: number; accion: string; alias?: string; id?: number | string } & Record<string, unknown>>;
  conjuntos: string[];
};

async function correrAcciones(
  prismaLote: PrismaClient,
  ctx: ContextoAccion,
  catalogo: CatalogoAcciones,
  acciones: AccionDeLote[],
  que: string,
): Promise<ResultadoLote> {
  const actor = actorDeContexto(ctx);
  const servicios = new Map<string, unknown>();
  const lote: ContextoLoteAcciones = {
    prisma: prismaLote,
    ctx,
    actor,
    servicio<T>(clave: string, crear: (p: PrismaClient) => T): T {
      if (!servicios.has(clave)) servicios.set(clave, crear(prismaLote));
      return servicios.get(clave) as T;
    },
  };
  const alias = new Map<string, number | string>();
  const salida: ResultadoLote = { impacto: [], resultados: [], conjuntos: [] };

  for (const [indice, accion] of acciones.entries()) {
    const fila = indice + 1;
    const definicion = catalogo[accion.accion];
    try {
      const { accion: _nombre, alias: aliasAccion, ...datos } = accion;
      const hecho = await definicion.ejecutar(lote, resolverAlias(datos, alias));
      if (aliasAccion) {
        if (hecho.id === undefined) throw errorAplicacion(400, "Esta acción no crea nada a lo que ponerle alias.", "ALIAS_SIN_ID");
        alias.set(aliasAccion, hecho.id);
      }
      if (hecho.conjuntoId) salida.conjuntos.push(hecho.conjuntoId);
      salida.impacto.push({ fila, accion: accion.accion, descripcion: hecho.descripcion, ...(aliasAccion ? { alias: aliasAccion } : {}) });
      salida.resultados.push({
        fila,
        accion: accion.accion,
        ...(aliasAccion ? { alias: aliasAccion } : {}),
        ...(hecho.id !== undefined ? { id: hecho.id } : {}),
        ...(hecho.resultado ?? {}),
      });
    } catch (error) {
      // Las acciones dependen de las anteriores: se informa la primera que falla.
      const motivo = sinCedulas(motivoDeError(error));
      if (!esErrorDeBase(error) && (error as { status?: number })?.status === 403) {
        throw errorAplicacion(403, `fila ${fila} (${definicion.titulo}): ${motivo}`, "DENEGADO");
      }
      throw errorDeLote([{ fila, etiqueta: definicion.titulo, motivo }], que);
    }
  }
  salida.conjuntos = [...new Set(salida.conjuntos)];
  return salida;
}

/**
 * Las acciones tal como quedan guardadas en la confirmación (JSON): fechas
 * como texto, sin `undefined`. Así la previsualización y la confirmación
 * ven exactamente lo mismo y el hash del impacto coincide.
 */
export function normalizarAcciones(acciones: AccionDeLote[]): AccionDeLote[] {
  return JSON.parse(JSON.stringify(acciones ?? [])) as AccionDeLote[];
}

async function prepararLote(prisma: PrismaClient, ctx: ContextoAccion, catalogo: CatalogoAcciones, acciones: AccionDeLote[], que: string) {
  if (!acciones.length) throw errorAplicacion(400, "El lote no trae acciones.", "VALIDACION");
  const errores = revisarEstructura(catalogo, acciones);
  if (errores.length) throw errorDeLote(errores, que);
  const permisos = new Map<string, string[]>();
  for (const accion of acciones) {
    const definicion = catalogo[accion.accion];
    permisos.set(definicion.permisos.join("|"), definicion.permisos);
  }
  for (const lista of permisos.values()) await asegurarPermiso(prisma, ctx, ...lista);
}

function resumen(catalogo: CatalogoAcciones, acciones: AccionDeLote[], que: string): string {
  const conteo = new Map<string, number>();
  for (const a of acciones) {
    const titulo = catalogo[a.accion].titulo;
    conteo.set(titulo, (conteo.get(titulo) ?? 0) + 1);
  }
  const partes = [...conteo.entries()].map(([titulo, n]) => `${titulo}${n > 1 ? ` ×${n}` : ""}`);
  const sensibles = acciones.filter((a) => catalogo[a.accion].sensible?.(a)).length;
  return `${que}: ${acciones.length} acción(es) — ${partes.join("; ")}.${sensibles ? ` ${sensibles} necesita(n) tu aprobación en ControlApp.` : ""}`;
}

/** Ejecuta el lote completo y lo deshace: impacto exacto sin escribir nada. */
export async function previsualizarAcciones(
  prisma: PrismaClient,
  ctx: ContextoAccion,
  catalogo: CatalogoAcciones,
  acciones: AccionDeLote[],
  que: string,
) {
  acciones = normalizarAcciones(acciones);
  await prepararLote(prisma, ctx, catalogo, acciones, que);
  const simulado = await simularEnTransaccion(prisma, (tx) => correrAcciones(clienteDeLote(tx), ctx, catalogo, acciones, que));
  return {
    resumen: resumen(catalogo, acciones, que),
    impacto: { total: acciones.length, acciones: simulado.impacto },
  };
}

/** Ejecuta el lote en una transacción: todo o nada. */
export async function ejecutarAcciones(
  prisma: PrismaClient,
  ctx: ContextoAccion,
  catalogo: CatalogoAcciones,
  acciones: AccionDeLote[],
  que: string,
) {
  acciones = normalizarAcciones(acciones);
  await prepararLote(prisma, ctx, catalogo, acciones, que);
  const hecho = await ejecutarEnTransaccion(prisma, (tx) => correrAcciones(clienteDeLote(tx), ctx, catalogo, acciones, que));
  return { total: hecho.resultados.length, resultados: hecho.resultados, conjuntos: hecho.conjuntos };
}
