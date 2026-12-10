// src/aplicacion/planoConjunto.ts
//
// Plano (mapa) de un conjunto: la misma imagen que se sube en la app
// (PUT /conjuntos/:nit/mapa). Lo usa el MCP, con la imagen en Base64 o con el
// enlace de un solo uso que el gerente abre en su navegador. El formato lo
// decide el contenido (firma de los primeros bytes), nunca el nombre.
import type { PrismaClient } from "@prisma/client";

import { detectarFormato, formatoNoAdmitido } from "../middlewares/upload_evidencias";
import { AccionAuditoria, EntidadAuditoria, ModuloAuditoria } from "../model/Auditoria";
import { AuditoriaService } from "../services/AuditoriaService";
import { ConjuntoService } from "../services/ConjuntoServices";

import { actorAuditoria, errorAplicacion, type ContextoAccion } from "./contexto";
import { asegurarPermiso, conjuntoAccesible } from "./politicas";

export const PERMISO_PLANO = "mapa_areas.gestionar";
export const MAX_PLANO_BYTES = 10 * 1024 * 1024;

const MIME = { jpeg: "image/jpeg", png: "image/png" } as const;

/** Formato de la imagen del plano, o un error que explica qué hacer. */
export function formatoPlano(bytes: Buffer): keyof typeof MIME {
  if (!bytes.length) throw errorAplicacion(400, "El archivo del plano está vacío.", "VALIDACION");
  if (bytes.length > MAX_PLANO_BYTES) {
    throw errorAplicacion(413, "El plano pesa más de 10 MB: guárdalo con menos resolución.", "VALIDACION");
  }
  const formato = detectarFormato(bytes);
  if (formato === "jpeg" || formato === "png") return formato;
  if (formato === "pdf") {
    throw errorAplicacion(400, "El plano debe ser una imagen JPG o PNG; exporta la página del PDF como imagen.", "FORMATO_NO_ADMITIDO");
  }
  const otro = formatoNoAdmitido(bytes);
  throw errorAplicacion(
    400,
    otro ? `El plano está en ${otro}; guárdalo como JPG o PNG.` : "El plano debe ser una imagen JPG o PNG.",
    "FORMATO_NO_ADMITIDO",
  );
}

function nombreSeguro(nombre: string | undefined, formato: keyof typeof MIME): string {
  const base = String(nombre ?? "")
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} ._()-]/gu, "")
    .trim()
    .slice(0, 80);
  const extension = formato === "png" ? ".png" : ".jpg";
  if (!base) return `plano_conjunto${extension}`;
  return /\.(jpe?g|png)$/i.test(base) ? base : `${base}${extension}`;
}

/** Conjunto en el que se puede cambiar el plano (permiso de la app y alcance). */
export async function conjuntoParaPlano(prisma: PrismaClient, ctx: ContextoAccion, conjuntoId: string) {
  await asegurarPermiso(prisma, ctx, PERMISO_PLANO);
  return conjuntoAccesible(prisma, ctx, conjuntoId);
}

/** Reemplaza el plano del conjunto. */
export async function guardarPlanoConjunto(
  prisma: PrismaClient,
  ctx: ContextoAccion,
  params: { conjuntoId: string; bytes: Buffer; nombreArchivo?: string },
) {
  const conjunto = await conjuntoParaPlano(prisma, ctx, params.conjuntoId);
  const formato = formatoPlano(params.bytes);
  const anterior = await prisma.conjunto.findUnique({
    where: { nit: conjunto.nit },
    select: { mapaConjuntoActualizadoEn: true },
  });
  const nombre = nombreSeguro(params.nombreArchivo, formato);
  await new ConjuntoService(prisma, conjunto.nit, actorAuditoria(ctx)).actualizarMapaArchivo({
    buffer: params.bytes,
    mimetype: MIME[formato],
    originalname: nombre,
  } as Express.Multer.File);
  await new AuditoriaService(prisma).registrar({
    modulo: ModuloAuditoria.OPERACION,
    entidad: EntidadAuditoria.CONJUNTO,
    entidadId: conjunto.nit,
    accion: AccionAuditoria.EDITAR,
    conjuntoId: conjunto.nit,
    empresaId: ctx.empresaId,
    actor: actorAuditoria(ctx),
    descripcion: anterior?.mapaConjuntoActualizadoEn
      ? `Reemplazó el plano de ${conjunto.nombre}.`
      : `Subió el plano de ${conjunto.nombre}.`,
    metadataJson: { archivo: nombre, formato, bytes: params.bytes.length },
  });
  return {
    conjunto: conjunto.nombre,
    archivo: nombre,
    formato: formato === "png" ? "PNG" : "JPG",
    tamanoKb: Math.round(params.bytes.length / 1024),
    reemplazoUnPlanoAnterior: Boolean(anterior?.mapaConjuntoActualizadoEn),
  };
}
