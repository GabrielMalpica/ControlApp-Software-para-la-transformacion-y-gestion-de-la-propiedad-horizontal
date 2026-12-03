import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import { google } from "googleapis";

dotenv.config();

type DriveFile = {
  id?: string;
};

function monthNameEs(monthIndex0: number) {
  const m = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
  ];
  return m[monthIndex0] ?? "Mes";
}

function monthFolderLabel(date: Date) {
  const mm = monthNameEs(date.getMonth());
  const yyyy = date.getFullYear();
  return `Evidencias ${mm} ${yyyy}`;
}

function safeName(s: string) {
  return s.replace(/[\\/:*?"<>|]/g, "-").trim();
}

function fechaDDMMYYYY(d: Date) {
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

/** Nombre del archivo tal como se ve en Drive: quién lo subió, su rol y la fecha (sin hora). */
export function buildEvidenciaFileName(params: {
  subidoPor: string;
  rol: string;
  fecha: Date;
  originalName: string;
  indice?: number;
}) {
  const ext = path.extname(params.originalName || "") || "";
  const sufijo = params.indice && params.indice > 1 ? `_${params.indice}` : "";
  return safeName(
    `${params.subidoPor}_${params.rol}_${fechaDDMMYYYY(params.fecha)}${sufijo}${ext}`,
  );
}

let driveClient: ReturnType<typeof google.drive> | null = null;
let driveClientCredentials: string | null = null;

export function getDrive() {
  if (!process.env.GOOGLE_CREDENTIALS) {
    throw new Error("GOOGLE_CREDENTIALS no está definida");
  }
  // Se reutiliza el cliente mientras las credenciales no cambien: crear uno
  // por archivo obligaba a renegociar el token para cada foto de un informe.
  if (driveClient && driveClientCredentials === process.env.GOOGLE_CREDENTIALS) {
    return driveClient;
  }
  const credentials = JSON.parse(process.env.GOOGLE_CREDENTIALS);

  const auth = new google.auth.GoogleAuth({
    credentials: {
      ...credentials,
      private_key: (credentials.private_key || "").replace(/\\n/g, "\n"),
    },
    scopes: ["https://www.googleapis.com/auth/drive.file"],
  });

  driveClient = google.drive({ version: "v3", auth });
  driveClientCredentials = process.env.GOOGLE_CREDENTIALS;
  return driveClient;
}

async function findFolderByName(drive: any, parentId: string, name: string) {
  const q =
    `mimeType='application/vnd.google-apps.folder' and ` +
    `name='${name.replace(/'/g, "\\'")}' and ` +
    `'${parentId}' in parents and trashed=false`;

  const res = await drive.files.list({
    q,
    fields: "files(id, name)",
    pageSize: 10,
  });

  const files = res.data.files ?? [];
  return files.length ? (files[0].id as string) : null;
}

async function createFolder(drive: any, parentId: string, name: string) {
  const res = await drive.files.create({
    requestBody: {
      name,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId],
    },
    fields: "id",
  });

  return res.data.id as string;
}

async function getOrCreateFolder(drive: any, parentId: string, name: string) {
  const existing = await findFolderByName(drive, parentId, name);
  if (existing) return existing;
  return createFolder(drive, parentId, name);
}

// Ids de carpetas ya resueltas (conjunto y mes). Antes cada foto hacía dos
// búsquedas en Drive antes de subirse; las carpetas casi nunca cambian. Se
// guarda la promesa, así las fotos de un mismo cierre que suben a la vez
// comparten la búsqueda y no crean la carpeta del mes dos veces. Vigencia
// corta: si alguien manda una carpeta a la papelera, pronto se vuelve a buscar.
const CARPETAS_TTL_MS = 10 * 60 * 1000;
const carpetasCache = new Map<string, { id: Promise<string>; expira: number }>();

/** Olvida las carpetas guardadas (pruebas con un Drive simulado que se vacía). */
export function vaciarCacheCarpetasDrive() {
  carpetasCache.clear();
  carpetasCasoWebCache.clear();
}

function carpeta(drive: any, parentId: string, name: string): Promise<string> {
  const clave = `${parentId}/${name}`;
  const hit = carpetasCache.get(clave);
  if (hit && hit.expira > Date.now()) return hit.id;
  const id = getOrCreateFolder(drive, parentId, name);
  carpetasCache.set(clave, { id, expira: Date.now() + CARPETAS_TTL_MS });
  id.catch(() => carpetasCache.delete(clave));
  return id;
}

function esNoEncontrado(err: any): boolean {
  return (err?.code ?? err?.response?.status) === 404;
}

export async function uploadEvidenciaToDrive(params: {
  filePath: string;
  fileName: string;
  mimeType: string;
  conjuntoNit: string;
  conjuntoNombre?: string;
  fecha: Date; // para carpeta mensual
  /**
   * Carpeta fija dentro de la carpeta del conjunto (p. ej. "comprobantes-pago").
   * Si se indica, el archivo va ahi directamente y no en la carpeta mensual de
   * evidencias.
   */
  subcarpeta?: string;
}) {
  const rootId = process.env.DRIVE_EVIDENCIAS_ROOT_ID;
  if (!rootId) throw new Error("DRIVE_EVIDENCIAS_ROOT_ID no está definida");

  const drive = getDrive();

  const carpetaConjunto = safeName(
    `Conjunto ${params.conjuntoNit}${params.conjuntoNombre ? " - " + params.conjuntoNombre : ""}`
  );

  const nombreDestino = params.subcarpeta ? safeName(params.subcarpeta) : monthFolderLabel(params.fecha);

  const fileId = await subirEnCarpetas(drive, rootId, [carpetaConjunto, nombreDestino], params);
  return `https://drive.google.com/file/d/${fileId}/view`;
}

/**
 * Sube un archivo a raiz/segmento1/segmento2/... (creando las carpetas que
 * falten) y devuelve su id. `appProperties` quedan en el archivo y solo las ve
 * esta aplicación (p. ej. la marca de los documentos laborales).
 */
export async function subirEnCarpetas(
  drive: ReturnType<typeof getDrive>,
  rootId: string,
  segmentos: string[],
  archivo: {
    filePath: string;
    fileName: string;
    mimeType: string;
    appProperties?: Record<string, string>;
  },
): Promise<string> {
  const subir = async () => {
    let parentId = rootId;
    for (const nombre of segmentos) {
      parentId = await carpeta(drive, parentId, nombre);
    }
    return drive.files.create({
      requestBody: {
        name: safeName(archivo.fileName),
        parents: [parentId],
        ...(archivo.appProperties ? { appProperties: archivo.appProperties } : {}),
      },
      media: {
        mimeType: archivo.mimeType,
        body: fs.createReadStream(archivo.filePath),
      },
      fields: "id",
    });
  };

  let res;
  try {
    res = await subir();
  } catch (err) {
    // Alguien borró la carpeta en Drive después de guardarla en caché: se
    // olvida lo guardado y se vuelve a resolver una vez.
    if (!esNoEncontrado(err)) throw err;
    carpetasCache.clear();
    res = await subir();
  }

  const file = res.data as DriveFile;
  if (!file.id) throw new Error("No se pudo obtener id del archivo en Drive");
  return file.id;
}

/** Carpeta de Drive donde caen los archivos que llegan desde la página web. */
export const CARPETA_DRIVE_PAGINA_WEB = "Página web";
const CARPETAS_CASO_WEB = {
  conjunto: "Conjuntos registrados",
  trabajador: "Postulaciones de trabajadores",
} as const;
export type CasoArchivoWeb = keyof typeof CARPETAS_CASO_WEB;

/**
 * Documentos de los formularios de la página web (registro de conjuntos y
 * postulación de trabajadores), para que no ocupen el almacenamiento de
 * WordPress. Quedan en raiz/Página web/{caso}/{carpeta}, una carpeta por
 * conjunto o postulante. La raiz es DRIVE_REGISTROS_ROOT_ID o, si no está,
 * la misma de las evidencias.
 */
export async function uploadArchivoWebToDrive(params: {
  filePath: string;
  fileName: string;
  mimeType: string;
  caso: CasoArchivoWeb;
  carpeta: string;
}): Promise<{ fileId: string }> {
  const rootId = process.env.DRIVE_REGISTROS_ROOT_ID?.trim() || process.env.DRIVE_EVIDENCIAS_ROOT_ID;
  if (!rootId) throw new Error("DRIVE_EVIDENCIAS_ROOT_ID no está definida");

  const carpetaCaso = safeName(params.carpeta).slice(0, 120) || "Sin nombre";
  const fileId = await subirEnCarpetas(
    getDrive(),
    rootId,
    [CARPETA_DRIVE_PAGINA_WEB, CARPETAS_CASO_WEB[params.caso], carpetaCaso],
    params,
  );
  return { fileId };
}

function raizArchivosWeb(): string | null {
  return process.env.DRIVE_REGISTROS_ROOT_ID?.trim() || process.env.DRIVE_EVIDENCIAS_ROOT_ID?.trim() || null;
}

// Ids de raiz/Página web/{caso}. Se buscan sin crear nada (una consulta no
// debe dejar carpetas vacías) y se recuerdan un rato, como las demás carpetas.
const carpetasCasoWebCache = new Map<string, { ids: Promise<Set<string>>; expira: number }>();

function idsCarpetasCasoWeb(drive: any, rootId: string): Promise<Set<string>> {
  const hit = carpetasCasoWebCache.get(rootId);
  if (hit && hit.expira > Date.now()) return hit.ids;
  const ids = (async () => {
    const out = new Set<string>();
    const paginaWeb = await findFolderByName(drive, rootId, CARPETA_DRIVE_PAGINA_WEB);
    if (!paginaWeb) return out;
    for (const nombre of Object.values(CARPETAS_CASO_WEB)) {
      const id = await findFolderByName(drive, paginaWeb, nombre);
      if (id) out.add(id);
    }
    return out;
  })();
  carpetasCasoWebCache.set(rootId, { ids, expira: Date.now() + CARPETAS_TTL_MS });
  ids.catch(() => carpetasCasoWebCache.delete(rootId));
  return ids;
}

async function padresDe(drive: any, fileId: string): Promise<string[]> {
  const res = await drive.files.get({ fileId, fields: "id, parents" });
  return (res.data?.parents as string[] | undefined) ?? [];
}

/**
 * ¿El archivo es un documento de los formularios de la página web? Solo si
 * está en raiz/Página web/{caso}/{carpeta}/ (lo que deja
 * `uploadArchivoWebToDrive`). Así el proxy de "Solicitudes de la web" no sirve
 * evidencias de tareas, comprobantes ni documentos laborales aunque alguien
 * conozca su id. Un archivo que no existe o no se puede leer da false.
 */
export async function esArchivoDePaginaWeb(fileId: string): Promise<boolean> {
  const rootId = raizArchivosWeb();
  if (!rootId) return false;
  const drive = getDrive();
  try {
    const casos = await idsCarpetasCasoWeb(drive, rootId);
    if (casos.size === 0) return false;
    const carpetasDelArchivo = await padresDe(drive, fileId);
    for (const carpetaArchivo of carpetasDelArchivo) {
      const abuelos = await padresDe(drive, carpetaArchivo);
      if (abuelos.some((id) => casos.has(id))) return true;
    }
    return false;
  } catch (err) {
    if (esNoEncontrado(err)) return false;
    throw err;
  }
}

/** Propiedad privada (appProperties) con la que ControlApp marca sus archivos. */
export const PROPIEDAD_ARCHIVO_CONTROLAPP = "controlapp";
/** Valor de la marca en los documentos del expediente laboral. */
export const MARCA_ARCHIVO_EXPEDIENTE = "expediente";

export function esArchivoDeExpediente(appProperties: unknown): boolean {
  if (!appProperties || typeof appProperties !== "object") return false;
  return (appProperties as Record<string, unknown>)[PROPIEDAD_ARCHIVO_CONTROLAPP] === MARCA_ARCHIVO_EXPEDIENTE;
}

/** 404 sin decir si el archivo existe (mismo trato que un id desconocido). */
function archivoNoDisponible(): Error & { status: number } {
  const error = new Error("No se pudo obtener el archivo.") as Error & { status: number };
  error.status = 404;
  return error;
}

/**
 * Descarga el binario de una evidencia directamente desde Drive usando la
 * cuenta de servicio. El scope es "drive.file", así que la cuenta solo puede
 * leer archivos que ella misma creó (las evidencias) — no hay riesgo de
 * exponer otros archivos de Drive aunque alguien adivine un fileId ajeno.
 *
 * Esto reemplaza el hotlink directo a drive.google.com: los enlaces de Drive
 * (thumbnail/uc/googleusercontent) no traen cabecera Access-Control-Allow-Origin,
 * así que el navegador los bloquea por CORS al intentar cargarlos desde la app.
 * Sirviéndolos desde nuestro propio backend evitamos ese problema.
 */
export async function getEvidenciaStream(fileId: string) {
  const drive = getDrive();

  const meta = await drive.files.get({
    fileId,
    fields: "id, name, mimeType, appProperties",
  });
  // Un documento laboral solo sale por /expedientes, que revisa sus permisos:
  // ni /evidencias ni el proxy de la web lo sirven aunque una tarea lo cite.
  if (esArchivoDeExpediente(meta.data.appProperties)) throw archivoNoDisponible();

  const media = await drive.files.get(
    { fileId, alt: "media" },
    { responseType: "stream" },
  );

  return {
    stream: media.data as NodeJS.ReadableStream,
    mimeType: (meta.data.mimeType as string) || "application/octet-stream",
    name: (meta.data.name as string) || fileId,
  };
}

/**
 * Descarga una evidencia completa en memoria. Corta con timeout: los informes
 * piden muchas fotos y una sola colgada no debe frenar todo el PDF.
 */
export async function getEvidenciaBuffer(
  fileId: string,
  timeoutMs = 20_000,
): Promise<Buffer> {
  const drive = getDrive();
  // La marca se consulta a la vez que la descarga: el informe no espera más,
  // pero un documento laboral citado en una tarea nunca llega al PDF.
  const [meta, res] = await Promise.all([
    drive.files.get({ fileId, fields: "appProperties" }, { timeout: timeoutMs }),
    drive.files.get(
      { fileId, alt: "media" },
      { responseType: "arraybuffer", timeout: timeoutMs },
    ),
  ]);
  if (esArchivoDeExpediente(meta.data.appProperties)) throw archivoNoDisponible();
  return Buffer.from(res.data as ArrayBuffer);
}

/**
 * Id de archivo de Drive dentro de un enlace (`/d/ID`, `?id=ID`), de la ruta
 * del proxy `/evidencias/ID` o un id suelto. Null si no parece de Drive.
 */
export function extraerDriveId(raw: string): string | null {
  const v = String(raw ?? "").trim().replace(/^["']|["']$/g, "");
  if (!v) return null;
  if (/^[a-zA-Z0-9_-]{20,}$/.test(v)) return v;
  const patrones = [
    /\/d\/([a-zA-Z0-9_-]{20,})/,
    /[?&]id=([a-zA-Z0-9_-]{20,})/,
    /\/evidencias\/([a-zA-Z0-9_-]{10,})/,
  ];
  for (const p of patrones) {
    const m = v.match(p);
    if (m) return m[1];
  }
  return null;
}

/**
 * Manda a la papelera de Drive un archivo de la pagina web (p. ej. los
 * documentos de una postulacion borrada desde ControlApp). No se borra del
 * todo: Drive lo deja recuperable 30 dias. Si ya no existe se considera hecho.
 */
export async function enviarArchivoWebAPapelera(fileId: string): Promise<void> {
  const drive = getDrive();
  try {
    await drive.files.update({ fileId, requestBody: { trashed: true }, supportsAllDrives: true });
  } catch (err: any) {
    const status = err?.code ?? err?.response?.status;
    if (status === 404) return;
    throw err;
  }
}

/**
 * Borra una evidencia de Drive. El scope "drive.file" solo permite tocar
 * archivos que la cuenta de servicio creo (las evidencias). Si el archivo ya
 * no existe se considera hecho.
 */
export async function eliminarEvidenciaDeDrive(fileId: string): Promise<void> {
  const drive = getDrive();
  try {
    await drive.files.delete({ fileId, supportsAllDrives: true });
  } catch (err: any) {
    const status = err?.code ?? err?.response?.status;
    if (status === 404) return;
    throw err;
  }
}
