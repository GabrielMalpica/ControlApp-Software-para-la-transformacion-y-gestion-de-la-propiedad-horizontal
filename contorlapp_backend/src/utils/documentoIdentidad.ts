// src/utils/documentoIdentidad.ts
//
// Normaliza NIT / cédula / documento para detectar clientes y proveedores
// duplicados (columna `documentoNormalizado` de ClienteComercial y Proveedor).
// "900.123.456-7", "900123456 - 7" y "900123456" son el mismo NIT: se quita el
// dígito de verificación (lo que va después del último guion) y todo lo que no
// sea letra o dígito.

export const TIPOS_DOCUMENTO_IDENTIDAD = ["NIT", "CC", "CE", "PASAPORTE", "PPT", "OTRO"] as const;
export type TipoDocumentoIdentidad = (typeof TIPOS_DOCUMENTO_IDENTIDAD)[number];

/** Devuelve null cuando no queda nada útil (documento vacío o solo símbolos). */
export function normalizarDocumento(
  documento: unknown,
  tipo?: TipoDocumentoIdentidad | string | null,
): string | null {
  let texto = String(documento ?? "").trim().toUpperCase();
  if (!texto) return null;

  if (String(tipo ?? "").toUpperCase() === "NIT" && texto.includes("-")) {
    texto = texto.slice(0, texto.lastIndexOf("-"));
  }

  const limpio = texto.replace(/[^0-9A-Z]/g, "");
  return limpio.length > 0 ? limpio : null;
}
