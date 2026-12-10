// src/aplicacion/lotes.ts
//
// Operaciones masivas (MCP) con las reglas de siempre y sin copiarlas:
// - la previsualizacion EJECUTA el lote con los services de la app dentro de
//   una transaccion y la deshace al final: detecta cualquier error de
//   cualquier fila (incluidos choques entre filas del mismo lote) sin dejar
//   nada escrito;
// - la confirmacion ejecuta el mismo codigo en una transaccion que se
//   confirma solo si todas las filas pasan: todo o nada.
// Los services que abren su propia transaccion la reutilizan cuando se
// construyen con el cliente de la transaccion del lote (`enTransaccion`).
import { Prisma, type PrismaClient } from "@prisma/client";

import { errorAplicacion } from "./contexto";

/** Un lote grande con hashes y validaciones tarda: margen amplio, nunca infinito. */
export const OPCIONES_TRANSACCION_LOTE = { maxWait: 15_000, timeout: 180_000 } as const;

const MAX_ERRORES_EN_MENSAJE = 25;

/** Error de una fila del lote, numerada desde 1 como la ve el gerente. */
export type ErrorFila = { fila: number; etiqueta?: string; motivo: string };

class SimulacionDeshecha<T> extends Error {
  constructor(readonly resultado: T) {
    super("simulacion deshecha");
  }
}

/**
 * Ejecuta `fn` en una transaccion y la deshace siempre. Lo escrito se pierde
 * (los consecutivos de la base si avanzan: nunca uses ids en el impacto).
 */
export async function simularEnTransaccion<T>(
  prisma: PrismaClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  try {
    await prisma.$transaction(async (tx) => {
      throw new SimulacionDeshecha(await fn(tx));
    }, OPCIONES_TRANSACCION_LOTE);
  } catch (error) {
    if (error instanceof SimulacionDeshecha) return error.resultado as T;
    throw error;
  }
  throw new Error("La simulación no se deshizo.");
}

/** Ejecuta el lote completo en una transaccion: si algo lanza, no queda nada. */
export function ejecutarEnTransaccion<T>(
  prisma: PrismaClient,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  opciones: { isolationLevel?: Prisma.TransactionIsolationLevel } = {},
): Promise<T> {
  return prisma.$transaction(fn, { ...OPCIONES_TRANSACCION_LOTE, ...opciones });
}

const CLIENTES_DE_LOTE = new WeakMap<object, PrismaClient>();

/**
 * Un service que espera PrismaClient, construido con el cliente del lote.
 * El cliente de una transaccion no tiene `$transaction`: aqui se emula
 * ejecutando dentro de la misma transaccion del lote, asi los services que
 * abren la suya (Cotizaciones, Piscinas, usuarios...) escriben en la del lote
 * sin cambiarlos. Las opciones (aislamiento, tiempos) son las del lote.
 */
export function clienteDeLote(tx: Prisma.TransactionClient): PrismaClient {
  const existente = CLIENTES_DE_LOTE.get(tx);
  if (existente) return existente;
  const cliente: PrismaClient = new Proxy(tx as object, {
    get(destino, propiedad) {
      if (propiedad === "$transaction") {
        return async (entrada: unknown) => {
          if (typeof entrada === "function") return (entrada as (c: PrismaClient) => unknown)(cliente);
          const resultados: unknown[] = [];
          for (const consulta of entrada as Array<Promise<unknown>>) resultados.push(await consulta);
          return resultados;
        };
      }
      const valor = Reflect.get(destino, propiedad);
      return typeof valor === "function" ? valor.bind(destino) : valor;
    },
  }) as PrismaClient;
  CLIENTES_DE_LOTE.set(tx, cliente);
  return cliente;
}

/**
 * Un fallo de la base (no de validacion) deja la transaccion de Postgres
 * inservible: seguir con mas filas solo produciria errores en cadena.
 */
export function esErrorDeBase(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    error instanceof Prisma.PrismaClientUnknownRequestError ||
    error instanceof Prisma.PrismaClientRustPanicError
  );
}

export function motivoDeError(error: unknown): string {
  if (esErrorDeBase(error)) {
    const codigo = (error as { code?: string }).code;
    if (codigo === "P2002") return "Ya existe un registro con esos datos.";
    if (codigo === "P2003" || codigo === "P2025") return "Hace referencia a algo que no existe.";
    return "La base de datos rechazó la operación.";
  }
  if (error && typeof error === "object" && Array.isArray((error as { issues?: unknown }).issues)) {
    return (error as { issues: Array<{ path: Array<string | number>; message: string }> }).issues
      .map((issue) => `${issue.path.join(".") || "datos"}: ${issue.message}`)
      .join("; ");
  }
  const texto = error instanceof Error ? error.message : String(error ?? "error");
  return texto.slice(0, 300) || "No se pudo procesar.";
}

/** Cedulas (5 a 15 digitos) que un mensaje interno pudiera traer: solo los ultimos 4. */
export function sinCedulas(texto: string): string {
  return texto.replace(/\b\d{5,15}\b/g, (c) => `…${c.slice(-4)}`);
}

/** 400 con todas las filas que fallaron: no se escribio nada. */
export function errorDeLote(errores: ErrorFila[], que = "el lote"): Error {
  const visibles = errores.slice(0, MAX_ERRORES_EN_MENSAJE);
  const detalle = visibles
    .map((e) => `fila ${e.fila}${e.etiqueta ? ` (${e.etiqueta})` : ""}: ${e.motivo}`)
    .join(" | ");
  const resto = errores.length > visibles.length ? ` | y ${errores.length - visibles.length} error(es) más` : "";
  return errorAplicacion(
    400,
    `No se guardó nada de ${que}: ${errores.length} fila(s) con problemas. Corrígelas y vuelve a previsualizar. ${detalle}${resto}`,
    "VALIDACION",
  );
}

/** Repetidos dentro del mismo lote, con la fila de la primera aparicion. */
export function repetidosEnLote<T>(filas: T[], clave: (fila: T) => string | null): Map<number, number> {
  const vistos = new Map<string, number>();
  const repetidos = new Map<number, number>();
  filas.forEach((fila, indice) => {
    const k = clave(fila);
    if (!k) return;
    const primera = vistos.get(k);
    if (primera != null) repetidos.set(indice, primera);
    else vistos.set(k, indice);
  });
  return repetidos;
}

/** Texto para comparar nombres y titulos: sin tildes, mayusculas ni espacios extra. */
export function normalizarTexto(valor: string): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** "a, b y 3 más" para resumenes cortos. */
export function listaCorta(valores: string[], maximo = 5): string {
  const unicos = [...new Set(valores.filter(Boolean))];
  if (unicos.length <= maximo) return unicos.join(", ");
  return `${unicos.slice(0, maximo).join(", ")} y ${unicos.length - maximo} más`;
}
