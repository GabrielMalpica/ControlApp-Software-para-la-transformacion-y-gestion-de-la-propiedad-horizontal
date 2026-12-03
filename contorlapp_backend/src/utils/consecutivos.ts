// src/utils/consecutivos.ts
//
// Numeración documental de la base compartida (tabla ConsecutivoDocumento):
// cotizaciones `CI-COT-2026-0001`, órdenes de servicio `CI-OS-2026-0001`...
// Diseño: docs/modulos/piscinas-comercial.md (sección F).
//
// `siguienteConsecutivo` reserva el número con una sola sentencia
// (INSERT ... ON CONFLICT DO UPDATE ... RETURNING): la fila del contador queda
// bloqueada hasta que termina la transacción, así dos usuarios simultáneos
// nunca reciben el mismo número. Debe llamarse DENTRO de la misma transacción
// que crea el documento: si esa transacción falla, el número vuelve a quedar
// libre (nunca se emitió); si el documento se crea y después se anula, su
// número no se reutiliza jamás. La unicidad final la garantiza además el
// `@@unique([empresaId, codigo])` de cada documento.
import { errorAplicacion } from "../aplicacion/contexto";
import type { DbClient } from "../db/types";

export const TIPOS_DOCUMENTO_CONSECUTIVO = ["COT", "OS"] as const;
export type TipoDocumentoConsecutivo = (typeof TIPOS_DOCUMENTO_CONSECUTIVO)[number];

/** Serie = código de la línea de negocio (CI, CH, CS...): 2 a 6 letras mayúsculas. */
const SERIE_VALIDA = /^[A-Z]{2,6}$/;
const CODIGO_DOCUMENTO = /^([A-Z]{2,6})-([A-Z]{2,4})-(\d{4})-(\d{4,})$/;
const DIGITOS_NUMERO = 4;

export type SolicitudConsecutivo = {
  empresaId: string;
  tipoDocumento: TipoDocumentoConsecutivo;
  serie: string;
  anio: number;
};

export type PartesCodigoDocumento = {
  serie: string;
  tipoDocumento: string;
  anio: number;
  numero: number;
};

export function validarSolicitudConsecutivo(solicitud: SolicitudConsecutivo): void {
  if (!String(solicitud.empresaId ?? "").trim()) {
    throw errorAplicacion(400, "Falta la empresa del consecutivo.", "CONSECUTIVO_INVALIDO");
  }
  if (!TIPOS_DOCUMENTO_CONSECUTIVO.includes(solicitud.tipoDocumento)) {
    throw errorAplicacion(400, "Tipo de documento no válido para numerar.", "CONSECUTIVO_INVALIDO");
  }
  if (!SERIE_VALIDA.test(solicitud.serie)) {
    throw errorAplicacion(400, "La serie debe ser el código de la línea de negocio (por ejemplo CI).", "CONSECUTIVO_INVALIDO");
  }
  if (!Number.isInteger(solicitud.anio) || solicitud.anio < 2000 || solicitud.anio > 9999) {
    throw errorAplicacion(400, "Año de emisión no válido.", "CONSECUTIVO_INVALIDO");
  }
}

/** `CI-COT-2026-0001`. Pasado el 9999 el número crece a 5 dígitos sin repetir. */
export function formatearCodigoDocumento(partes: PartesCodigoDocumento): string {
  return [
    partes.serie,
    partes.tipoDocumento,
    String(partes.anio),
    String(partes.numero).padStart(DIGITOS_NUMERO, "0"),
  ].join("-");
}

export function parsearCodigoDocumento(codigo: string): PartesCodigoDocumento | null {
  const coincide = CODIGO_DOCUMENTO.exec(String(codigo ?? "").trim());
  if (!coincide) return null;
  return {
    serie: coincide[1],
    tipoDocumento: coincide[2],
    anio: Number(coincide[3]),
    numero: Number(coincide[4]),
  };
}

/**
 * Año de emisión en hora de Colombia: un documento creado el 31 de diciembre
 * a las 10 p. m. en Bogotá es del año que termina, aunque en UTC ya sea enero.
 */
export function anioEmisionColombia(fecha = new Date()): number {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
  }).formatToParts(fecha);
  return Number(partes.find((parte) => parte.type === "year")?.value);
}

/** Reserva el siguiente número de la serie y devuelve el número y el código. */
export async function siguienteConsecutivo(
  db: DbClient,
  solicitud: SolicitudConsecutivo,
): Promise<{ numero: number; codigo: string }> {
  validarSolicitudConsecutivo(solicitud);
  const { empresaId, tipoDocumento, serie, anio } = solicitud;

  const filas = await db.$queryRaw<Array<{ ultimo: number }>>`
    INSERT INTO "ConsecutivoDocumento" ("empresaId", "tipoDocumento", "serie", "anio", "ultimo", "actualizadoEn")
    VALUES (${empresaId}, ${tipoDocumento}, ${serie}, ${anio}, 1, (NOW() AT TIME ZONE 'UTC'))
    ON CONFLICT ("empresaId", "tipoDocumento", "serie", "anio")
    DO UPDATE SET "ultimo" = "ConsecutivoDocumento"."ultimo" + 1,
                  "actualizadoEn" = (NOW() AT TIME ZONE 'UTC')
    RETURNING "ultimo"
  `;

  const numero = Number(filas[0]?.ultimo);
  if (!Number.isInteger(numero) || numero < 1) {
    throw errorAplicacion(500, "No se pudo asignar el consecutivo del documento.", "CONSECUTIVO_FALLIDO");
  }
  return { numero, codigo: formatearCodigoDocumento({ serie, tipoDocumento, anio, numero }) };
}
