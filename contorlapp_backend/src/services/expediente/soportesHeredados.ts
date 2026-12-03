// src/services/expediente/soportesHeredados.ts
//
// Soportes de cursos y examen que antes se guardaban como enlace en la ficha
// del operario (`Operario.urlEvidencia*`) y que ahora van al expediente
// laboral (docs/expediente-laboral.md, "Soportes heredados"). Los usan la
// carga masiva (origen CARGA_MASIVA, siempre como enlace) y el script
// `scripts/migrar-soportes-operario-expediente.ts` (origen MIGRACION, con
// copia privada en Drive cuando el archivo es de la cuenta de servicio).
import crypto from "crypto";

import { EstadoDocumentoLaboral, OrigenDocumentoLaboral, type Prisma } from "@prisma/client";

import { AccionAuditoria, EntidadAuditoria, ModuloAuditoria, type ActorAuditoria } from "../../model/Auditoria";
import { describirActor } from "../../utils/auditoria";
import { AuditoriaService } from "../AuditoriaService";
import { asegurarCatalogoEmpresa } from "../ExpedienteLaboralService";
import { encenderInterruptorPorCodigo } from "./integracionUsuarios";

export const SOPORTES_OPERARIO = [
  { campoUrl: "urlEvidenciaSalvamento", codigo: "CURSO_SALVAMENTO_ACUATICO" },
  { campoUrl: "urlEvidenciaAlturas", codigo: "CURSO_ALTURAS" },
  { campoUrl: "urlEvidenciaExamenIngreso", codigo: "EXAMEN_INGRESO" },
] as const;

export type CampoUrlSoporte = (typeof SOPORTES_OPERARIO)[number]["campoUrl"];
export type EnlacesSoporte = Partial<Record<CampoUrlSoporte, string | null | undefined>>;

/** Archivo ya copiado (privado y marcado) en la raíz de expedientes. */
export type CopiaSoporte = {
  driveFileId: string;
  nombreArchivo: string;
  mimeType: string | null;
  tamanoBytes: number | null;
  sha256: string | null;
};

export type ResultadoSoporte = "CREADO" | "YA_REGISTRADO" | "YA_HAY_VIGENTE" | "SIN_TIPO";

export const MOTIVO_ENLACE_HEREDADO =
  "Es un enlace heredado de la ficha del operario: sube el archivo para guardarlo en el expediente.";

/**
 * Registra un soporte heredado como documento del expediente. No duplica:
 * - el mismo enlace ya registrado para ese tipo → YA_REGISTRADO;
 * - en la migración, cualquier documento migrado de ese tipo → YA_REGISTRADO;
 * - un tipo de "uno solo" con un vigente → YA_HAY_VIGENTE (manda el real).
 * Enciende el interruptor del curso o examen y deja auditoría estricta.
 */
export async function registrarSoporteHeredado(
  tx: Prisma.TransactionClient,
  params: {
    empresaId: string;
    usuarioId: string;
    codigo: (typeof SOPORTES_OPERARIO)[number]["codigo"];
    url: string;
    origen: "CARGA_MASIVA" | "MIGRACION";
    copia?: CopiaSoporte | null;
    actor?: ActorAuditoria | null;
    nombrePersona?: string;
  },
): Promise<ResultadoSoporte> {
  const url = params.url.trim();
  await asegurarCatalogoEmpresa(tx, params.empresaId);
  const tipo = await tx.tipoDocumentoLaboral.findUnique({
    where: { empresaId_codigo: { empresaId: params.empresaId, codigo: params.codigo } },
  });
  if (!tipo) return "SIN_TIPO";

  const yaRegistrado = await tx.documentoLaboral.count({
    where: {
      usuarioId: params.usuarioId,
      tipoDocumentoId: tipo.id,
      OR: [
        { urlExterna: url },
        ...(params.origen === "MIGRACION" ? [{ origen: OrigenDocumentoLaboral.MIGRACION }] : []),
      ],
    },
  });
  if (yaRegistrado > 0) return "YA_REGISTRADO";

  if (!tipo.permiteVarios) {
    const vigente = await tx.documentoLaboral.count({
      where: { usuarioId: params.usuarioId, tipoDocumentoId: tipo.id, estado: EstadoDocumentoLaboral.VIGENTE },
    });
    if (vigente > 0) return "YA_HAY_VIGENTE";
  }

  const copia = params.copia ?? null;
  const etiquetaOrigen = params.origen === "MIGRACION" ? "migración de la ficha del operario" : "carga masiva";
  const doc = await tx.documentoLaboral.create({
    data: {
      empresaId: params.empresaId,
      usuarioId: params.usuarioId,
      tipoDocumentoId: tipo.id,
      cadenaId: crypto.randomUUID(),
      version: 1,
      estado: EstadoDocumentoLaboral.VIGENTE,
      origen: params.origen === "MIGRACION" ? OrigenDocumentoLaboral.MIGRACION : OrigenDocumentoLaboral.CARGA_MASIVA,
      driveFileId: copia?.driveFileId ?? null,
      urlExterna: copia ? null : url,
      nombreArchivo: copia?.nombreArchivo ?? "Enlace heredado",
      mimeType: copia?.mimeType ?? null,
      tamanoBytes: copia?.tamanoBytes ?? null,
      sha256: copia?.sha256 ?? null,
      observaciones: tipo.manejaVencimiento
        ? `Llegó por ${etiquetaOrigen} sin fecha de vencimiento: corrígela en "Editar datos".`
        : `Llegó por ${etiquetaOrigen}.`,
      // Un enlace no está protegido en el expediente: queda por actualizar.
      requiereActualizacion: !copia,
      motivoActualizacion: copia ? null : MOTIVO_ENLACE_HEREDADO,
      subidoPorId: params.actor?.id ?? (params.origen === "MIGRACION" ? "migracion" : "carga-masiva"),
      subidoPorNombre: params.actor?.nombre ?? (params.origen === "MIGRACION" ? "Migración" : "Carga masiva"),
    },
  });
  const interruptor = await encenderInterruptorPorCodigo(tx, params.codigo, params.usuarioId);
  await new AuditoriaService(tx).registrarEstricto({
    modulo: ModuloAuditoria.PERSONAL,
    entidad: EntidadAuditoria.EXPEDIENTE_LABORAL,
    entidadId: params.usuarioId,
    accion: AccionAuditoria.CREAR,
    empresaId: params.empresaId,
    actor: params.actor ?? null,
    descripcion: `${describirActor(params.actor)} registró "${tipo.nombre}"${params.nombrePersona ? ` de ${params.nombrePersona}` : ""} desde la ${etiquetaOrigen}${copia ? " (copia privada del archivo)" : " (enlace)"}.`,
    metadataJson: {
      documentoId: doc.id,
      codigo: params.codigo,
      origen: doc.origen,
      ...(interruptor ? { interruptorEncendido: interruptor } : {}),
    },
  });
  return "CREADO";
}

/** Los enlaces de una fila de operario que traen algo. */
export function enlacesConValor(enlaces: EnlacesSoporte) {
  return SOPORTES_OPERARIO.flatMap((s) => {
    const url = String(enlaces[s.campoUrl] ?? "").trim();
    return url ? [{ ...s, url }] : [];
  });
}

/** Registra como enlaces todos los soportes de una fila (carga masiva). */
export async function registrarEnlacesDeOperario(
  tx: Prisma.TransactionClient,
  params: {
    empresaId: string;
    usuarioId: string;
    enlaces: EnlacesSoporte;
    origen: "CARGA_MASIVA" | "MIGRACION";
    actor?: ActorAuditoria | null;
    nombrePersona?: string;
  },
): Promise<number> {
  let creados = 0;
  for (const soporte of enlacesConValor(params.enlaces)) {
    const resultado = await registrarSoporteHeredado(tx, {
      empresaId: params.empresaId,
      usuarioId: params.usuarioId,
      codigo: soporte.codigo,
      url: soporte.url,
      origen: params.origen,
      actor: params.actor,
      nombrePersona: params.nombrePersona,
    });
    if (resultado === "CREADO") creados += 1;
  }
  return creados;
}
