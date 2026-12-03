// Quita el permiso "cualquiera con el enlace" de los archivos que la cuenta de
// servicio publicó así antes de agosto de 2026 (evidencias hasta el
// 2026-08-18, Plan Esperanza hasta el 2026-08-11). La app ya no los usa: todo
// se lee por el backend (/evidencias, /commerce/web/archivos), que revisa
// quién pide qué. Mientras el permiso siga, quien tenga un enlace viejo los
// abre sin sesión.
//
// - Solo toca permisos de tipo "anyone"; los archivos no se mueven ni borran.
// - Con el alcance drive.file, la cuenta solo ve los archivos que ella creó.
// - Es idempotente: un archivo ya revocado deja de aparecer en la búsqueda.
//
// Uso (desde contorlapp_backend; usa GOOGLE_CREDENTIALS del .env):
//   npx tsx scripts/revocar-enlaces-publicos-drive.ts                (simulación: cuenta, no cambia nada)
//   npx tsx scripts/revocar-enlaces-publicos-drive.ts --apply        (revoca)
//   npx tsx scripts/revocar-enlaces-publicos-drive.ts --apply --limite 50   (prueba con pocos)
import "dotenv/config";

import { getDrive } from "../src/utils/drive_evidencias";

const APPLY = process.argv.includes("--apply");
const LIMITE = (() => {
  const i = process.argv.indexOf("--limite");
  const n = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : Infinity;
})();
const SIMULTANEOS = 4;

type ArchivoPublico = { id: string; name: string; mimeType: string; createdTime: string };

function cuentaDeServicio(): string {
  try {
    return String(JSON.parse(process.env.GOOGLE_CREDENTIALS ?? "{}").client_email ?? "?");
  } catch {
    return "?";
  }
}

function esLimiteDeDrive(err: any): boolean {
  const status = err?.code ?? err?.response?.status;
  const motivo = String(err?.errors?.[0]?.reason ?? err?.response?.data?.error?.errors?.[0]?.reason ?? "");
  return status === 429 || (status === 403 && /rateLimit|userRateLimit/i.test(motivo));
}

async function conReintentos<T>(fn: () => Promise<T>): Promise<T> {
  for (let intento = 0; ; intento++) {
    try {
      return await fn();
    } catch (err) {
      if (!esLimiteDeDrive(err) || intento >= 5) throw err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** intento));
    }
  }
}

async function listarPublicos(drive: ReturnType<typeof getDrive>): Promise<ArchivoPublico[]> {
  const out: ArchivoPublico[] = [];
  let pageToken: string | undefined;
  do {
    const res = await conReintentos(() =>
      drive.files.list({
        q: "visibility = 'anyoneWithLink' and trashed = false",
        fields: "nextPageToken, files(id, name, mimeType, createdTime)",
        pageSize: 1000,
        pageToken,
      }),
    );
    for (const f of res.data.files ?? []) {
      if (!f.id) continue;
      out.push({
        id: f.id,
        name: f.name ?? "",
        mimeType: f.mimeType ?? "",
        createdTime: f.createdTime ?? "",
      });
    }
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
  return out;
}

async function revocar(drive: ReturnType<typeof getDrive>, fileId: string): Promise<number> {
  const res = await conReintentos(() =>
    drive.permissions.list({ fileId, fields: "permissions(id, type)" }),
  );
  let quitados = 0;
  for (const p of res.data.permissions ?? []) {
    if (p.type !== "anyone" || !p.id) continue;
    await conReintentos(() => drive.permissions.delete({ fileId, permissionId: p.id! }));
    quitados += 1;
  }
  return quitados;
}

function resumen(archivos: ArchivoPublico[]) {
  const porMes = new Map<string, number>();
  const porTipo = new Map<string, number>();
  for (const a of archivos) {
    const mes = a.createdTime.slice(0, 7) || "sin fecha";
    porMes.set(mes, (porMes.get(mes) ?? 0) + 1);
    const tipo = a.mimeType === "application/vnd.google-apps.folder" ? "carpeta" : a.mimeType || "?";
    porTipo.set(tipo, (porTipo.get(tipo) ?? 0) + 1);
  }
  console.log("\nPor mes de creación:");
  for (const [mes, n] of [...porMes].sort()) console.log(`  ${mes}  ${n}`);
  console.log("\nPor tipo:");
  for (const [tipo, n] of [...porTipo].sort((a, b) => b[1] - a[1])) console.log(`  ${tipo}  ${n}`);
  const recientes = archivos.filter((a) => a.createdTime >= "2026-08-19");
  if (recientes.length) {
    // Después del cambio ningún archivo debería quedar público: si aparecen,
    // algo los publica todavía y hay que revisarlo antes de aplicar.
    console.log(`\nAtención: ${recientes.length} archivo(s) públicos creados desde el 2026-08-19, por ejemplo:`);
    for (const a of recientes.slice(0, 5)) console.log(`  ${a.createdTime}  ${a.id}  ${a.mimeType}`);
  }
}

async function main() {
  const drive = getDrive();
  console.log(`Cuenta de servicio: ${cuentaDeServicio()}`);
  console.log(APPLY ? "Modo: APLICAR (se quitan los permisos públicos)" : "Modo: simulación (no cambia nada)");

  const publicos = await listarPublicos(drive);
  console.log(`\nArchivos con "cualquiera con el enlace": ${publicos.length}`);
  if (publicos.length === 0) return;
  resumen(publicos);

  if (!APPLY) {
    console.log("\nPara revocarlos: npx tsx scripts/revocar-enlaces-publicos-drive.ts --apply");
    return;
  }

  const objetivo = publicos.slice(0, Number.isFinite(LIMITE) ? LIMITE : undefined);
  let hechos = 0;
  let permisos = 0;
  const fallidos: Array<{ id: string; error: string }> = [];
  let siguiente = 0;
  const trabajador = async () => {
    while (siguiente < objetivo.length) {
      const archivo = objetivo[siguiente++];
      try {
        permisos += await revocar(drive, archivo.id);
        hechos += 1;
      } catch (err: any) {
        fallidos.push({ id: archivo.id, error: String(err?.message ?? err) });
      }
      if ((hechos + fallidos.length) % 200 === 0) {
        console.log(`  … ${hechos + fallidos.length} de ${objetivo.length}`);
      }
    }
  };
  await Promise.all(Array.from({ length: SIMULTANEOS }, trabajador));

  console.log(`\nRevisados: ${hechos} · permisos públicos quitados: ${permisos} · con error: ${fallidos.length}`);
  for (const f of fallidos.slice(0, 20)) console.log(`  ${f.id}: ${f.error}`);
  if (objetivo.length < publicos.length) {
    console.log(`Quedan ${publicos.length - objetivo.length} por revisar (se usó --limite).`);
  }
}

main().catch((err) => {
  console.error("No se pudo completar:", err?.message ?? err);
  process.exitCode = 1;
});
