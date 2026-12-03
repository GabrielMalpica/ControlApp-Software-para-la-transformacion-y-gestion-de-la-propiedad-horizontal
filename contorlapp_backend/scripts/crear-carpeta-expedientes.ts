// Prepara la raíz de Drive de los expedientes laborales (DRIVE_EXPEDIENTES_ROOT_ID).
//
// La carpeta la crea la propia cuenta de servicio, fuera de la raíz de
// evidencias: así no hereda permisos que alguien haya compartido allí y solo
// la cuenta de servicio la ve. No se comparte con nadie ni se publica (si se
// decide compartirla con una cuenta de la empresa, es un cambio aparte).
//
// Uso (desde contorlapp_backend; usa GOOGLE_CREDENTIALS del .env):
//   npx tsx scripts/crear-carpeta-expedientes.ts           (revisa: cuota y raíz configurada)
//   npx tsx scripts/crear-carpeta-expedientes.ts --crear   (crea la carpeta y muestra su id)
// Después: DRIVE_EXPEDIENTES_ROOT_ID=<id> en el .env / variables del servicio.
import "dotenv/config";

import { getDrive } from "../src/utils/drive_evidencias";

const CREAR = process.argv.includes("--crear");
const NOMBRE = "ControlApp - Expedientes laborales";

function gb(bytes: string | null | undefined): string {
  const n = Number(bytes ?? NaN);
  return Number.isFinite(n) ? `${(n / 1024 ** 3).toFixed(2)} GB` : "sin límite informado";
}

async function main() {
  const drive = getDrive();

  const about = await drive.about.get({ fields: "user(emailAddress), storageQuota(limit, usage)" });
  console.log(`Cuenta de servicio: ${about.data.user?.emailAddress ?? "?"}`);
  console.log(`Espacio usado: ${gb(about.data.storageQuota?.usage)} de ${gb(about.data.storageQuota?.limit)}`);

  const actual = String(process.env.DRIVE_EXPEDIENTES_ROOT_ID ?? "").trim();
  if (actual) {
    const meta = await drive.files.get({ fileId: actual, fields: "id, name, trashed, shared, parents" });
    console.log(
      `DRIVE_EXPEDIENTES_ROOT_ID ya apunta a "${meta.data.name}" (${meta.data.id})` +
        `${meta.data.trashed ? " — ¡ESTÁ EN LA PAPELERA!" : ""}${meta.data.shared ? " — compartida con alguien" : ""}.`,
    );
    if (actual === String(process.env.DRIVE_EVIDENCIAS_ROOT_ID ?? "").trim()) {
      console.log("Atención: es la misma raíz de las evidencias. Los expedientes deben ir en una carpeta aparte.");
      process.exitCode = 1;
    }
    return;
  }

  if (!CREAR) {
    console.log(`DRIVE_EXPEDIENTES_ROOT_ID no está configurada. Para crear la carpeta: --crear`);
    return;
  }

  const creada = await drive.files.create({
    requestBody: { name: NOMBRE, mimeType: "application/vnd.google-apps.folder" },
    fields: "id, name",
  });
  console.log(`Carpeta creada: "${creada.data.name}"`);
  console.log(`DRIVE_EXPEDIENTES_ROOT_ID=${creada.data.id}`);
}

main().catch((error) => {
  console.error("No se pudo revisar o crear la carpeta:", error?.message ?? error);
  process.exitCode = 1;
});
