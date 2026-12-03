// src/utils/drive_expedientes.ts
//
// Archivos del expediente laboral en Google Drive. Van en una raíz aparte
// (DRIVE_EXPEDIENTES_ROOT_ID), creada por la cuenta de servicio y sin heredar
// los permisos compartidos de la raíz de evidencias; sin esa variable no se
// guarda nada (nunca se cae a la raíz de evidencias). Estructura:
// {raíz}/{NIT de la empresa}/{cédula}/{archivo}. Cada archivo lleva la marca
// appProperties.controlapp = "expediente": /evidencias y el proxy de la web
// la rechazan, así un documento laboral solo sale por /expedientes. Nunca se
// crean permisos ni enlaces públicos.
import {
  getDrive,
  MARCA_ARCHIVO_EXPEDIENTE,
  PROPIEDAD_ARCHIVO_CONTROLAPP,
  subirEnCarpetas,
  esArchivoDeExpediente,
} from "./drive_evidencias";

type ErrorConEstado = Error & { status: number; code?: string };

function errorConEstado(status: number, message: string, code?: string): ErrorConEstado {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

/** Raíz de los expedientes o 503 si no está configurada. */
export function raizExpedientes(): string {
  const raiz = String(process.env.DRIVE_EXPEDIENTES_ROOT_ID ?? "").trim();
  if (!raiz) {
    throw errorConEstado(
      503,
      "El almacenamiento de expedientes no está configurado. Avisa al área de TI.",
      "EXPEDIENTES_SIN_ALMACENAMIENTO",
    );
  }
  return raiz;
}

function segmentoSeguro(valor: string): string {
  return valor.replace(/[\\/:*?"<>|']/g, "-").trim().slice(0, 80) || "sin-dato";
}

export async function subirDocumentoExpediente(params: {
  filePath: string;
  nombreArchivo: string;
  mimeType: string;
  empresaId: string;
  usuarioId: string;
}): Promise<string> {
  const raiz = raizExpedientes();
  return subirEnCarpetas(
    getDrive(),
    raiz,
    [segmentoSeguro(params.empresaId), segmentoSeguro(params.usuarioId)],
    {
      filePath: params.filePath,
      fileName: params.nombreArchivo,
      mimeType: params.mimeType,
      appProperties: {
        [PROPIEDAD_ARCHIVO_CONTROLAPP]: MARCA_ARCHIVO_EXPEDIENTE,
        empresa: params.empresaId,
      },
    },
  );
}

/**
 * Lee un documento del expediente. El id sale de la base (nunca del cliente);
 * igual se exige la marca, para que esta ruta tampoco sirva archivos de otro
 * módulo.
 */
export async function leerDocumentoExpediente(fileId: string): Promise<NodeJS.ReadableStream> {
  const drive = getDrive();
  const meta = await drive.files.get({ fileId, fields: "id, appProperties, trashed" });
  if (!esArchivoDeExpediente(meta.data.appProperties) || meta.data.trashed) {
    throw errorConEstado(404, "El archivo no está disponible.");
  }
  const media = await drive.files.get({ fileId, alt: "media" }, { responseType: "stream" });
  return media.data as NodeJS.ReadableStream;
}

/** Deshace una subida cuyo registro no se guardó. Si ya no existe, listo. */
export async function eliminarDocumentoExpediente(fileId: string): Promise<void> {
  try {
    await getDrive().files.delete({ fileId, supportsAllDrives: true });
  } catch (err: any) {
    if ((err?.code ?? err?.response?.status) === 404) return;
    throw err;
  }
}

/** Purga: a la papelera de Drive (recuperable 30 días), no borrado definitivo. */
export async function papeleraDocumentoExpediente(fileId: string): Promise<void> {
  try {
    await getDrive().files.update({ fileId, requestBody: { trashed: true }, supportsAllDrives: true });
  } catch (err: any) {
    if ((err?.code ?? err?.response?.status) === 404) return;
    throw err;
  }
}
