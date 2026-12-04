// Respaldos de la base de datos en Google Drive (docs/despliegue-vps.md).
//
// Los usa deploy/vps/scripts/respaldar-bd.sh (sube el respaldo cifrado de la
// noche y borra los viejos) y sirven para restaurar: la carpeta la crea y la
// ve solo la cuenta de servicio, así que se lista y descarga por aquí.
//
// En el VPS (dentro de la imagen, con el .env de producción):
//   node dist/herramientas/respaldosDrive.js subir /respaldos/<archivo>
//   node dist/herramientas/respaldosDrive.js listar
//   node dist/herramientas/respaldosDrive.js descargar <nombre> <destino>
//   node dist/herramientas/respaldosDrive.js crear-carpeta
// Desde el PC (GOOGLE_CREDENTIALS y DRIVE_RESPALDOS_ROOT_ID en el entorno):
//   npx tsx src/herramientas/respaldosDrive.ts listar
//
// No se expone por MCP ni por HTTP: es una herramienta de operación.
import fs from "fs";
import path from "path";
import { pipeline } from "stream/promises";

import { getDrive } from "../utils/drive_evidencias";

export const PREFIJO_RESPALDO = "controlapp_";
export const EXTENSION_RESPALDO = ".dump.gpg";
const NOMBRE_CARPETA = "ControlApp - Respaldos BD";
const MIME_RESPALDO = "application/pgp-encrypted";

export type RespaldoEnDrive = {
  id: string;
  name: string;
  createdTime: string;
  size?: string | null;
};

/** Solo los archivos que crea respaldar-bd.sh (controlapp_AAAA-MM-DD_HHMM.dump.gpg). */
export function esNombreDeRespaldo(nombre: string): boolean {
  return (
    nombre.startsWith(PREFIJO_RESPALDO) &&
    nombre.endsWith(EXTENSION_RESPALDO) &&
    !nombre.includes("/") &&
    !nombre.includes("\\")
  );
}

/**
 * Respaldos que ya pasaron los días de retención. Nunca devuelve el más
 * reciente: si el cron dejó de correr, el último respaldo bueno no se borra.
 */
export function respaldosVencidos(
  respaldos: RespaldoEnDrive[],
  dias: number,
  ahora: Date,
): RespaldoEnDrive[] {
  const propios = respaldos.filter((r) => esNombreDeRespaldo(r.name));
  if (propios.length <= 1 || !(dias > 0)) return [];
  const ordenados = [...propios].sort((a, b) => Date.parse(b.createdTime) - Date.parse(a.createdTime));
  const limite = ahora.getTime() - dias * 24 * 60 * 60 * 1000;
  return ordenados.slice(1).filter((r) => {
    const creado = Date.parse(r.createdTime);
    return Number.isFinite(creado) && creado < limite;
  });
}

export function diasDeRetencion(valor: string | undefined): number {
  const n = Number(valor);
  return Number.isInteger(n) && n > 0 ? n : 30;
}

function carpetaRespaldos(): string {
  const id = String(process.env.DRIVE_RESPALDOS_ROOT_ID ?? "").trim();
  if (!id) throw new Error("Falta DRIVE_RESPALDOS_ROOT_ID (crear la carpeta con: crear-carpeta)");
  return id;
}

async function listar(): Promise<RespaldoEnDrive[]> {
  const drive = getDrive();
  const carpeta = carpetaRespaldos();
  const respaldos: RespaldoEnDrive[] = [];
  let pageToken: string | undefined;
  do {
    const res = await drive.files.list({
      q: `'${carpeta}' in parents and trashed=false`,
      fields: "nextPageToken, files(id, name, createdTime, size)",
      orderBy: "createdTime desc",
      pageSize: 200,
      pageToken,
    });
    for (const f of res.data.files ?? []) {
      if (f.id && f.name && f.createdTime) {
        respaldos.push({ id: f.id, name: f.name, createdTime: f.createdTime, size: f.size });
      }
    }
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
  return respaldos;
}

async function subir(ruta: string): Promise<void> {
  const nombre = path.basename(ruta);
  if (!esNombreDeRespaldo(nombre)) {
    throw new Error(`"${nombre}" no parece un respaldo (${PREFIJO_RESPALDO}*${EXTENSION_RESPALDO})`);
  }
  const tamano = fs.statSync(ruta).size;
  if (tamano === 0) throw new Error(`"${nombre}" está vacío`);

  const drive = getDrive();
  const creado = await drive.files.create({
    requestBody: { name: nombre, parents: [carpetaRespaldos()], mimeType: MIME_RESPALDO },
    media: { mimeType: MIME_RESPALDO, body: fs.createReadStream(ruta) },
    fields: "id, size",
  });
  if (Number(creado.data.size) !== tamano) {
    throw new Error(`Drive recibió ${creado.data.size ?? "?"} bytes de ${tamano}`);
  }
  console.log(`Subido ${nombre} (${(tamano / 1024 / 1024).toFixed(1)} MB) id=${creado.data.id}`);

  const vencidos = respaldosVencidos(
    await listar(),
    diasDeRetencion(process.env.RESPALDO_DIAS_DRIVE),
    new Date(),
  );
  for (const r of vencidos) {
    await drive.files.delete({ fileId: r.id });
    console.log(`Borrado de Drive (vencido): ${r.name}`);
  }
}

async function descargar(nombre: string, destino: string): Promise<void> {
  const respaldo = (await listar()).find((r) => r.name === nombre);
  if (!respaldo) throw new Error(`No hay un respaldo llamado "${nombre}" (ver: listar)`);
  const drive = getDrive();
  const res = await drive.files.get({ fileId: respaldo.id, alt: "media" }, { responseType: "stream" });
  const salida = fs.statSync(destino, { throwIfNoEntry: false })?.isDirectory()
    ? path.join(destino, nombre)
    : destino;
  await pipeline(res.data as NodeJS.ReadableStream, fs.createWriteStream(salida));
  console.log(`Descargado en ${salida}`);
}

async function crearCarpeta(): Promise<void> {
  const actual = String(process.env.DRIVE_RESPALDOS_ROOT_ID ?? "").trim();
  if (actual) {
    console.log(`DRIVE_RESPALDOS_ROOT_ID ya está configurada (${actual}); no se crea otra.`);
    return;
  }
  // La crea la cuenta de servicio fuera de las demás raíces: no hereda
  // permisos compartidos y solo ella la ve.
  const drive = getDrive();
  const creada = await drive.files.create({
    requestBody: { name: NOMBRE_CARPETA, mimeType: "application/vnd.google-apps.folder" },
    fields: "id",
  });
  console.log(`Carpeta "${NOMBRE_CARPETA}" creada.`);
  console.log(`DRIVE_RESPALDOS_ROOT_ID=${creada.data.id}`);
}

const USO =
  "Uso: respaldosDrive <subir <archivo> | listar | descargar <nombre> <destino> | crear-carpeta>";

export async function ejecutar(args: string[]): Promise<void> {
  const [accion, a, b] = args;
  if (accion === "subir" && a) return subir(a);
  if (accion === "descargar" && a && b) return descargar(a, b);
  if (accion === "crear-carpeta") return crearCarpeta();
  if (accion === "listar") {
    for (const r of await listar()) {
      const mb = r.size ? `${(Number(r.size) / 1024 / 1024).toFixed(1)} MB` : "?";
      console.log(`${r.createdTime}  ${mb.padStart(9)}  ${r.name}`);
    }
    return;
  }
  throw new Error(USO);
}

if (require.main === module) {
  ejecutar(process.argv.slice(2)).catch((error) => {
    console.error(`respaldosDrive: ${error?.message ?? error}`);
    process.exitCode = 1;
  });
}
