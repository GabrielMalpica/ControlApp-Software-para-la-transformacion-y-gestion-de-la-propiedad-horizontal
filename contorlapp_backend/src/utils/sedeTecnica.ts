// src/utils/sedeTecnica.ts
//
// Sede técnica: conjunto interno de cada empresa ("Servicios a particulares")
// donde se ejecutan las órdenes de servicio de clientes que no son un conjunto
// (Control Hogar en viviendas, empresas sin contrato de PH). Cada dirección de
// cliente es una Ubicacion de la sede, así esas órdenes usan sin cambios la app
// del operario, el cierre con fotos, el modo sin señal y el alcance por rol.
// Decisión y diseño: docs/modulos/piscinas-comercial.md (secciones D y F).
//
// Dónde se excluye la sede (`filtroConjuntosOperativos`): procesos que recorren
// todos los conjuntos como contratos (generación automática de borradores
// mensuales). Dónde NO se excluye: informes de tareas y agenda de recursos,
// porque sus tareas son trabajo real de la empresa. Los listados del gerente la
// devuelven con `esSedeTecnica: true` para que la app la etiquete.
import type { Prisma } from "@prisma/client";

export const NOMBRE_SEDE_TECNICA = "Servicios a particulares";
export const DIRECCION_SEDE_TECNICA = "Varias direcciones (una ubicación por cliente)";

const PREFIJO_NIT_SEDE = "SEDE-TECNICA-";

/**
 * NIT interno y determinista de la sede de una empresa. No se parece a un NIT
 * real (lleva letras), así nunca choca con el de un conjunto.
 */
export function nitSedeTecnica(empresaNit: string): string {
  const empresa = String(empresaNit ?? "").trim();
  if (!empresa) throw new Error("Falta la empresa de la sede técnica");
  return `${PREFIJO_NIT_SEDE}${empresa}`;
}

export function esNitSedeTecnica(nit: string | null | undefined): boolean {
  return String(nit ?? "").startsWith(PREFIJO_NIT_SEDE);
}

/** Filtro Prisma para recorrer solo los conjuntos con contrato (sin la sede). */
export const filtroConjuntosOperativos = {
  esSedeTecnica: false,
} as const satisfies Prisma.ConjuntoWhereInput;
