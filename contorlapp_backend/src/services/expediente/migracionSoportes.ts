// src/services/expediente/migracionSoportes.ts
//
// Pasa al expediente laboral los soportes viejos de la ficha del operario
// (`Operario.urlEvidenciaSalvamento|Alturas|ExamenIngreso`). Lo corre
// `scripts/migrar-soportes-operario-expediente.ts`: en simulación por defecto
// (no escribe nada) y con `--apply` solo con aprobación.
//
// Por cada enlace:
// - Si es un archivo de Drive que la cuenta de servicio puede leer, PDF/JPG/
//   PNG y de hasta 20 MB: se descarga, se guarda una COPIA privada y marcada
//   en la raíz de expedientes y se registra con su huella. El original no se
//   toca (sus permisos los revisa scripts/revocar-enlaces-publicos-drive.ts).
// - Si no: se registra como enlace heredado, "por actualizar".
// Las columnas `urlEvidencia*` no se borran: quedan como historia.
// Es idempotente: lo ya migrado, o lo que ya tiene un documento vigente, se
// salta antes de tocar Drive.
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

import type { PrismaClient } from "@prisma/client";

import { extraerDriveId } from "../../utils/drive_evidencias";
import { registrarSoporteHeredado, SOPORTES_OPERARIO, type CopiaSoporte } from "./soportesHeredados";

export const MAX_BYTES_SOPORTE = 20 * 1024 * 1024;
const MIMES_PERMITIDOS: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
};

/** Lo que la migración necesita de Drive (las pruebas lo simulan). */
export type DriveSoportes = {
  /** Metadatos si la cuenta de servicio puede leer el archivo; null si no. */
  metadatos(fileId: string): Promise<{ nombre: string; mimeType: string; tamano: number; enPapelera: boolean } | null>;
  /** Baja el contenido a `destino`. */
  descargar(fileId: string, destino: string): Promise<void>;
  /** Sube la copia a {raíz}/{NIT}/{cédula} con la marca del expediente; devuelve el id. */
  subirCopia(params: { filePath: string; nombreArchivo: string; mimeType: string; empresaId: string; usuarioId: string }): Promise<string>;
  eliminar(fileId: string): Promise<void>;
};

export type AccionSoporte = "COPIAR" | "ENLACE" | "YA_REGISTRADO" | "YA_HAY_VIGENTE" | "ERROR";

export type FilaMigracion = {
  usuarioId: string;
  nombre: string;
  empresaId: string;
  codigo: string;
  accion: AccionSoporte;
  detalle?: string;
};

function tipoPorBytes(bytes: Buffer): string | null {
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  return null;
}

/** Lo que hace innecesario migrar ese soporte (sin tocar Drive). */
async function yaCubierto(prisma: PrismaClient, empresaId: string, usuarioId: string, codigo: string, url: string) {
  const docs = await prisma.documentoLaboral.findMany({
    where: { usuarioId, empresaId, tipoDocumento: { codigo } },
    select: { estado: true, urlExterna: true, origen: true, tipoDocumento: { select: { permiteVarios: true } } },
  });
  if (docs.some((d) => d.urlExterna === url.trim() || d.origen === "MIGRACION")) return "YA_REGISTRADO" as const;
  if (docs.some((d) => d.estado === "VIGENTE" && !d.tipoDocumento.permiteVarios)) return "YA_HAY_VIGENTE" as const;
  return null;
}

/**
 * Recorre los operarios con soportes viejos. Con `aplicar: false` solo dice
 * qué haría (sí consulta los metadatos en Drive, que no cambia nada).
 */
export async function migrarSoportesOperario(params: {
  prisma: PrismaClient;
  drive: DriveSoportes;
  aplicar: boolean;
  limite?: number;
  /** Solo estas personas (cédulas); por defecto, todas. */
  usuarioIds?: string[];
  log?: (fila: FilaMigracion) => void;
}): Promise<FilaMigracion[]> {
  const { prisma, drive, aplicar } = params;
  const operarios = await prisma.operario.findMany({
    where: {
      ...(params.usuarioIds ? { id: { in: params.usuarioIds } } : {}),
      OR: [
        { urlEvidenciaSalvamento: { not: null } },
        { urlEvidenciaAlturas: { not: null } },
        { urlEvidenciaExamenIngreso: { not: null } },
      ],
    },
    select: {
      id: true,
      empresaId: true,
      urlEvidenciaSalvamento: true,
      urlEvidenciaAlturas: true,
      urlEvidenciaExamenIngreso: true,
      usuario: { select: { nombre: true } },
    },
    orderBy: { id: "asc" },
  });

  const filas: FilaMigracion[] = [];
  const limite = params.limite ?? Infinity;
  const anotar = (fila: FilaMigracion) => {
    filas.push(fila);
    params.log?.(fila);
  };

  for (const operario of operarios) {
    for (const soporte of SOPORTES_OPERARIO) {
      if (filas.filter((f) => f.accion === "COPIAR" || f.accion === "ENLACE").length >= limite) return filas;
      const url = String(operario[soporte.campoUrl] ?? "").trim();
      if (!url) continue;
      const base = {
        usuarioId: operario.id,
        nombre: operario.usuario.nombre,
        empresaId: operario.empresaId ?? "",
        codigo: soporte.codigo,
      };
      if (!operario.empresaId) {
        anotar({ ...base, accion: "ERROR", detalle: "El operario no tiene empresa." });
        continue;
      }
      const cubierto = await yaCubierto(prisma, operario.empresaId, operario.id, soporte.codigo, url);
      if (cubierto) {
        anotar({ ...base, accion: cubierto });
        continue;
      }

      const fileId = extraerDriveId(url);
      const meta = fileId ? await drive.metadatos(fileId).catch(() => null) : null;
      const copiable =
        !!fileId &&
        !!meta &&
        !meta.enPapelera &&
        meta.tamano > 0 &&
        meta.tamano <= MAX_BYTES_SOPORTE &&
        meta.mimeType in MIMES_PERMITIDOS;
      const accion: AccionSoporte = copiable ? "COPIAR" : "ENLACE";
      const detalle = copiable
        ? undefined
        : !fileId
          ? "No es un enlace de Drive."
          : !meta
            ? "La cuenta de servicio no puede leerlo."
            : meta.enPapelera
              ? "Está en la papelera de Drive."
              : !(meta.mimeType in MIMES_PERMITIDOS)
                ? `Tipo no admitido (${meta.mimeType}).`
                : "Pesa más de 20 MB.";

      if (!aplicar) {
        anotar({ ...base, accion, detalle });
        continue;
      }

      try {
        let copia: CopiaSoporte | null = null;
        if (copiable) {
          copia = await copiarSoporte(drive, {
            fileId: fileId!,
            nombreOriginal: meta!.nombre,
            empresaId: operario.empresaId,
            usuarioId: operario.id,
            codigo: soporte.codigo,
          });
        }
        try {
          const resultado = await prisma.$transaction((tx) =>
            registrarSoporteHeredado(tx, {
              empresaId: operario.empresaId!,
              usuarioId: operario.id,
              codigo: soporte.codigo,
              url,
              origen: "MIGRACION",
              copia,
              nombrePersona: operario.usuario.nombre,
            }),
          );
          if (resultado !== "CREADO") {
            if (copia) await drive.eliminar(copia.driveFileId).catch(() => undefined);
            anotar({ ...base, accion: resultado === "YA_HAY_VIGENTE" ? "YA_HAY_VIGENTE" : "YA_REGISTRADO" });
            continue;
          }
        } catch (error) {
          if (copia) await drive.eliminar(copia.driveFileId).catch(() => undefined);
          throw error;
        }
        anotar({ ...base, accion, detalle });
      } catch (error) {
        anotar({ ...base, accion: "ERROR", detalle: (error as Error)?.message ?? String(error) });
      }
    }
  }
  return filas;
}

/** Descarga, valida los bytes, calcula la huella y sube la copia marcada. */
async function copiarSoporte(
  drive: DriveSoportes,
  params: { fileId: string; nombreOriginal: string; empresaId: string; usuarioId: string; codigo: string },
): Promise<CopiaSoporte> {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "soporte-"));
  const temporal = path.join(carpeta, "archivo");
  try {
    await drive.descargar(params.fileId, temporal);
    const bytes = fs.readFileSync(temporal);
    if (bytes.length > MAX_BYTES_SOPORTE) throw new Error("Pesa más de 20 MB.");
    const mimeType = tipoPorBytes(bytes);
    if (!mimeType) throw new Error("El contenido no es PDF, JPG ni PNG.");
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    const fecha = new Date().toISOString().slice(0, 10);
    const driveFileId = await drive.subirCopia({
      filePath: temporal,
      nombreArchivo: `${params.codigo} - migrado ${fecha}${MIMES_PERMITIDOS[mimeType]}`,
      mimeType,
      empresaId: params.empresaId,
      usuarioId: params.usuarioId,
    });
    return {
      driveFileId,
      nombreArchivo: path.basename(params.nombreOriginal || `soporte${MIMES_PERMITIDOS[mimeType]}`).slice(0, 200),
      mimeType,
      tamanoBytes: bytes.length,
      sha256,
    };
  } finally {
    fs.rmSync(carpeta, { recursive: true, force: true });
  }
}
