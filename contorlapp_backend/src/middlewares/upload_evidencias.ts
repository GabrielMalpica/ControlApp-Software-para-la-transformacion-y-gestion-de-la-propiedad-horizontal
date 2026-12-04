import multer from "multer";
import path from "path";
import os from "os";
import crypto from "crypto";
import fs from "fs";
import type { RequestHandler } from "express";

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, os.tmpdir()),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "") || ".jpg";
    const name = `evi_${Date.now()}_${crypto.randomBytes(6).toString("hex")}${ext}`;
    cb(null, name);
  },
});

export type FormatoAdmitido = "jpeg" | "png" | "pdf";

const FORMATOS: Record<FormatoAdmitido, { mime: string; ext: string; extensiones: string[] }> = {
  jpeg: { mime: "image/jpeg", ext: ".jpg", extensiones: [".jpg", ".jpeg"] },
  png: { mime: "image/png", ext: ".png", extensiones: [".png"] },
  pdf: { mime: "application/pdf", ext: ".pdf", extensiones: [".pdf"] },
};

const DOCUMENTOS: FormatoAdmitido[] = ["jpeg", "png", "pdf"];
const SOLO_IMAGENES: FormatoAdmitido[] = ["jpeg", "png"];

const MENSAJE_DOCUMENTOS = "Solo se permiten archivos JPG, JPEG, PNG o PDF validos.";
const MENSAJE_IMAGENES = "Solo se permiten fotografías JPG, JPEG o PNG.";

/**
 * Tipos que mandan los celulares y navegadores cuando no saben qué es el
 * archivo (Flutter sin `contentType`, algunos Android, archivos sin
 * extensión). No se rechazan aquí: el contenido decide en [validarContenido].
 */
const MIMES_SIN_TIPO = new Set(["", "application/octet-stream", "binary/octet-stream", "application/binary"]);

function mimeLimpio(file: Express.Multer.File): string {
  return String(file.mimetype ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * Primer filtro, por lo que dice el cliente: solo descarta lo que claramente
 * no es una foto ni un documento admitido (un .exe, un Excel…). Lo que dice
 * ser imagen o no dice nada pasa, porque el tipo y el nombre que manda el
 * celular no son confiables: decide el contenido real ([validarContenido]).
 */
function crearFiltro(formatos: FormatoAdmitido[], mensaje: string) {
  return (_req: any, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
    const mime = mimeLimpio(file);
    const ext = path.extname(file.originalname || "").toLowerCase();
    const posible =
      MIMES_SIN_TIPO.has(mime) ||
      mime.startsWith("image/") ||
      formatos.some((f) => FORMATOS[f].mime === mime || FORMATOS[f].extensiones.includes(ext)) ||
      [".jfif", ".jpe"].includes(ext);
    if (!posible) {
      cb(new Error(mensaje));
      return;
    }
    cb(null, true);
  };
}

const fileFilter = crearFiltro(DOCUMENTOS, MENSAJE_DOCUMENTOS);

/** Qué hay de verdad en el archivo, por sus primeros bytes. */
export function detectarFormato(bytes: Buffer): FormatoAdmitido | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "png";
  }
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString("ascii") === "%PDF-") return "pdf";
  return null;
}

/**
 * Nombre de un formato de imagen conocido que no se admite (HEIC del iPhone,
 * WebP…), para decirle a la persona qué pasó en vez de "no coincide".
 */
export function formatoNoAdmitido(bytes: Buffer): string | null {
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString("ascii") === "ftyp") {
    const marca = bytes.subarray(8, 12).toString("ascii").toLowerCase();
    if (marca.startsWith("avi")) return "AVIF";
    if (["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1"].includes(marca)) {
      return "HEIC";
    }
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "WebP";
  }
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString("ascii") === "GIF8") return "GIF";
  if (bytes.length >= 2 && bytes.subarray(0, 2).toString("ascii") === "BM") return "BMP";
  if (
    bytes.length >= 4 &&
    (bytes.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2a, 0x00])) ||
      bytes.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2a])))
  ) {
    return "TIFF";
  }
  return null;
}

/**
 * Deja el tipo y la extensión del archivo según lo que tiene dentro: así lo
 * que se guarda en Drive (nombre y tipo) siempre corresponde al contenido,
 * aunque el celular lo haya mandado sin tipo o con otra extensión.
 */
export function normalizarSegunContenido(file: Express.Multer.File, formato: FormatoAdmitido): void {
  const { mime, ext, extensiones } = FORMATOS[formato];
  file.mimetype = mime;
  const original = file.originalname || "";
  const extActual = path.extname(original);
  if (extensiones.includes(extActual.toLowerCase())) return;
  const base = path.basename(original, extActual).trim() || (formato === "pdf" ? "documento" : "foto");
  file.originalname = `${base}${ext}`;
}

function mensajeContenidoInvalido(bytes: Buffer, formatos: FormatoAdmitido[]): string {
  const admitidos = formatos.includes("pdf") ? "JPG, PNG o PDF" : "JPG o PNG";
  const conocido = formatoNoAdmitido(bytes);
  if (conocido === "HEIC") {
    return (
      `La foto está en formato HEIC, que no se puede guardar. Súbela como ${admitidos} ` +
      "(en el iPhone: Ajustes > Cámara > Formatos > Más compatible) o tómala con el botón de cámara de la app."
    );
  }
  if (conocido) {
    return `El archivo está en formato ${conocido}, que no se puede guardar. Súbelo como ${admitidos}.`;
  }
  if (!formatos.includes("pdf") && detectarFormato(bytes) === "pdf") return MENSAJE_IMAGENES;
  return `El contenido del archivo no coincide con un ${admitidos} valido.`;
}

/**
 * Cambia el error de tamaño de multer por un 413 que dice el tope de esta
 * subida (cada middleware tiene el suyo; el mensaje global no puede saberlo).
 */
function conTopeDeTamano(handler: RequestHandler, maxMb: number, sujeto: string): RequestHandler {
  return (req, res, next) => {
    handler(req, res, (error?: unknown) => {
      if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
        next({
          ok: false,
          status: 413,
          code: "LIMIT_FILE_SIZE",
          message: `${sujeto} supera el tamaño máximo permitido de ${maxMb} MB.`,
        });
        return;
      }
      next(error);
    });
  };
}

const MAX_EVIDENCIA_MB = 10;
const baseUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: MAX_EVIDENCIA_MB * 1024 * 1024, files: 10 },
});

function uploadedFiles(req: Express.Request): Express.Multer.File[] {
  if (req.file) return [req.file];
  if (Array.isArray(req.files)) return req.files;
  if (req.files && typeof req.files === "object") return Object.values(req.files).flat();
  return [];
}

async function primerosBytes(file: Express.Multer.File): Promise<Buffer> {
  if (file.buffer) return file.buffer.subarray(0, 16);
  const handle = await fs.promises.open(file.path, "r");
  try {
    const buffer = Buffer.alloc(16);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Revisa el contenido real (firma) de cada archivo: si es uno de [formatos]
 * lo acepta y le corrige tipo y extensión; si no, lo rechaza con un mensaje
 * que dice qué formato llegó. No se fía del tipo ni del nombre del cliente:
 * una foto JPG mandada como `application/octet-stream` o sin extensión es
 * válida, y un archivo llamado .png que no es imagen no lo es.
 */
function validarContenido(formatos: FormatoAdmitido[]): RequestHandler {
  return async (req, _res, next) => {
    const files = uploadedFiles(req);
    try {
      for (const file of files) {
        const bytes = await primerosBytes(file);
        const formato = detectarFormato(bytes);
        if (!formato || !formatos.includes(formato)) {
          throw new Error(mensajeContenidoInvalido(bytes, formatos));
        }
        normalizarSegunContenido(file, formato);
      }
      next();
    } catch (error) {
      await Promise.all(
        files.filter((file) => file.path).map((file) => fs.promises.unlink(file.path).catch(() => undefined)),
      );
      next(error);
    }
  };
}

const validateMagicBytes = validarContenido(DOCUMENTOS);

/** Comprobación estricta (tipo + extensión + firma); la usan las pruebas. */
export function matchesDeclaredType(file: Express.Multer.File, bytes: Buffer): boolean {
  const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng =
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isPdf = bytes.length >= 5 && bytes.subarray(0, 5).toString("ascii") === "%PDF-";
  const ext = path.extname(file.originalname || "").toLowerCase();

  if (file.mimetype === "image/jpeg") return isJpeg && [".jpg", ".jpeg"].includes(ext);
  if (file.mimetype === "image/png") return isPng && ext === ".png";
  if (file.mimetype === "application/pdf") return isPdf && ext === ".pdf";
  return false;
}

const MAX_IMAGEN_MEMORIA_MB = 10;
const imageMemoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGEN_MEMORIA_MB * 1024 * 1024, files: 1 },
  fileFilter: crearFiltro(SOLO_IMAGENES, "Solo se permiten imagenes JPG, JPEG o PNG validas."),
});

const validateImageBuffer = validarContenido(SOLO_IMAGENES);

const MAX_FOTO_INVENTARIO_MB = 5;
const inventoryPhotoUpload = multer({
  storage,
  fileFilter: crearFiltro(SOLO_IMAGENES, MENSAJE_IMAGENES),
  limits: { fileSize: MAX_FOTO_INVENTARIO_MB * 1024 * 1024, files: 1 },
});
const validateFotoInventario = validarContenido(SOLO_IMAGENES);

// Comprobantes de pago: capturas de pantalla de celulares recientes y PDFs de
// bancos suelen pasar de 5 MB, asi que tienen un tope propio mas holgado.
const MAX_COMPROBANTE_MB = 25;
const comprobanteUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: MAX_COMPROBANTE_MB * 1024 * 1024, files: 1 },
});

// Documentos que llegan desde los formularios de la pagina web (los plugins
// limitan a 5-8 MB; aqui un poco mas de margen).
const MAX_ARCHIVO_WEB_MB = 10;
const archivoWebUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: MAX_ARCHIVO_WEB_MB * 1024 * 1024, files: 1, fields: 5 },
});

// Documentos del expediente laboral: contratos y certificados escaneados en
// varias páginas pasan de 10 MB. Un archivo por petición.
const MAX_DOCUMENTO_LABORAL_MB = 20;
const documentoLaboralUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: MAX_DOCUMENTO_LABORAL_MB * 1024 * 1024, files: 1, fields: 10 },
});

export const uploadDocumentoLaboral = {
  single: (fieldName: string): RequestHandler[] => [
    conTopeDeTamano(documentoLaboralUpload.single(fieldName), MAX_DOCUMENTO_LABORAL_MB, "El documento"),
    validateMagicBytes,
  ],
};

export const uploadArchivoWeb = {
  single: (fieldName: string): RequestHandler[] => [
    conTopeDeTamano(archivoWebUpload.single(fieldName), MAX_ARCHIVO_WEB_MB, "El archivo"),
    validateMagicBytes,
  ],
};

export const uploadComprobante = {
  single: (fieldName: string): RequestHandler[] => [
    conTopeDeTamano(comprobanteUpload.single(fieldName), MAX_COMPROBANTE_MB, "El comprobante"),
    validateMagicBytes,
  ],
};

export const uploadEvidencias = {
  single: (fieldName: string): RequestHandler[] => [
    conTopeDeTamano(baseUpload.single(fieldName), MAX_EVIDENCIA_MB, "El archivo"),
    validateMagicBytes,
  ],
  array: (fieldName: string, maxCount?: number): RequestHandler[] => [
    conTopeDeTamano(baseUpload.array(fieldName, maxCount), MAX_EVIDENCIA_MB, "Uno de los archivos"),
    validateMagicBytes,
  ],
};

export const uploadImagenMemoria = {
  single: (fieldName: string): RequestHandler[] => [
    conTopeDeTamano(imageMemoryUpload.single(fieldName), MAX_IMAGEN_MEMORIA_MB, "La imagen"),
    validateImageBuffer,
  ],
};

export const uploadFotoInventario = {
  single: (fieldName: string): RequestHandler[] => [
    conTopeDeTamano(inventoryPhotoUpload.single(fieldName), MAX_FOTO_INVENTARIO_MB, "La fotografía"),
    validateFotoInventario,
  ],
};
