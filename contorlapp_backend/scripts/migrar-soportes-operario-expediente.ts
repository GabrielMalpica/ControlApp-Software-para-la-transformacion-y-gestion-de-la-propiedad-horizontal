// Pasa al expediente laboral los soportes viejos de la ficha del operario
// (urlEvidenciaSalvamento, urlEvidenciaAlturas, urlEvidenciaExamenIngreso).
// Reglas en src/services/expediente/migracionSoportes.ts y en
// docs/expediente-laboral.md ("Soportes heredados").
//
// - Simulación por defecto: no escribe nada (sí lee metadatos en Drive).
// - Con --apply: copia privada en la raíz de expedientes cuando se puede leer
//   el archivo; si no, enlace heredado "por actualizar". Nunca borra las
//   columnas viejas ni cambia los permisos del archivo original.
// - Necesita DRIVE_EXPEDIENTES_ROOT_ID para copiar.
//
// Uso (desde contorlapp_backend; usa DATABASE_URL y GOOGLE_CREDENTIALS del .env):
//   npx tsx scripts/migrar-soportes-operario-expediente.ts
//   npx tsx scripts/migrar-soportes-operario-expediente.ts --apply
//   npx tsx scripts/migrar-soportes-operario-expediente.ts --apply --limite 5
//   npx tsx scripts/migrar-soportes-operario-expediente.ts --usuario 1032456789
import "dotenv/config";
import fs from "fs";

import { PrismaClient } from "@prisma/client";

import { migrarSoportesOperario, type DriveSoportes } from "../src/services/expediente/migracionSoportes";
import { getDrive } from "../src/utils/drive_evidencias";
import { eliminarDocumentoExpediente, subirDocumentoExpediente } from "../src/utils/drive_expedientes";

const APPLY = process.argv.includes("--apply");
const LIMITE = (() => {
  const i = process.argv.indexOf("--limite");
  const n = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : undefined;
})();
const USUARIOS = process.argv.flatMap((arg, i) => (arg === "--usuario" && process.argv[i + 1] ? [process.argv[i + 1]] : []));

const driveReal: DriveSoportes = {
  async metadatos(fileId) {
    try {
      const res = await getDrive().files.get({ fileId, fields: "id, name, mimeType, size, trashed" });
      return {
        nombre: res.data.name ?? "",
        mimeType: res.data.mimeType ?? "",
        tamano: Number(res.data.size ?? 0),
        enPapelera: !!res.data.trashed,
      };
    } catch {
      return null;
    }
  },
  async descargar(fileId, destino) {
    const res = await getDrive().files.get({ fileId, alt: "media" }, { responseType: "stream" });
    await new Promise<void>((resolve, reject) => {
      const salida = fs.createWriteStream(destino);
      (res.data as NodeJS.ReadableStream).on("error", reject).pipe(salida).on("finish", resolve).on("error", reject);
    });
  },
  subirCopia: subirDocumentoExpediente,
  eliminar: eliminarDocumentoExpediente,
};

async function main() {
  if (APPLY && !String(process.env.DRIVE_EXPEDIENTES_ROOT_ID ?? "").trim()) {
    throw new Error("Falta DRIVE_EXPEDIENTES_ROOT_ID: sin ella no se pueden guardar las copias.");
  }
  const prisma = new PrismaClient();
  try {
    console.log(APPLY ? "Aplicando la migración…" : "Simulación (no se escribe nada). Usa --apply para migrar.");
    const filas = await migrarSoportesOperario({
      prisma,
      drive: driveReal,
      aplicar: APPLY,
      limite: LIMITE,
      usuarioIds: USUARIOS.length ? USUARIOS : undefined,
      log: (f) =>
        console.log(`${f.accion.padEnd(14)} ${f.usuarioId} (${f.nombre}) · ${f.codigo}${f.detalle ? ` · ${f.detalle}` : ""}`),
    });
    const cuenta = (accion: string) => filas.filter((f) => f.accion === accion).length;
    console.log(
      `\nResumen: ${cuenta("COPIAR")} copia(s), ${cuenta("ENLACE")} enlace(s), ${cuenta("YA_REGISTRADO")} ya registrado(s), ` +
        `${cuenta("YA_HAY_VIGENTE")} con documento vigente, ${cuenta("ERROR")} error(es).`,
    );
    if (cuenta("ERROR")) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("La migración falló:", error?.message ?? error);
  process.exitCode = 1;
});
