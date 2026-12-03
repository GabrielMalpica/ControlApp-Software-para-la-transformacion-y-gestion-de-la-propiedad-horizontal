// Pruebas de scripts/subir-android-json.sh y scripts/asegurar-estado-ftp.sh
// con un curl falso (sin servidor FTP; necesita bash). Desde
// controlapp_frontend:
//   node scripts/ftp-hostinger.test.js

const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const ESTADO = ".ftp-deploy-sync-state.json";
const temporales = [];
after(() => temporales.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

// curl falso: guarda los argumentos (uno por línea) y lo que recibe por stdin
// de cada llamada, copia lo que se sube y, al descargar, escribe
// CURL_FALSO_CONTENIDO. Los códigos de salida salen de CURL_FALSO_DESCARGA y
// CURL_FALSO_SUBIDA.
const CURL_FALSO = `#!/usr/bin/env bash
dir="$CURL_FALSO_DIR"
n=$(( $(ls "$dir"/llamada-*.args 2>/dev/null | wc -l) + 1 ))
printf '%s\\n' "$@" > "$dir/llamada-$n.args"
cat > "$dir/llamada-$n.stdin"
salida=""; subida=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --output) salida="$2"; shift ;;
    --upload-file) subida="$2"; shift ;;
  esac
  shift
done
if [[ -n "$subida" ]]; then
  cp "$subida" "$dir/subido-$n"
  exit "\${CURL_FALSO_SUBIDA:-0}"
fi
codigo="\${CURL_FALSO_DESCARGA:-0}"
if [[ "$codigo" == 0 && -n "$salida" ]]; then cp "$CURL_FALSO_CONTENIDO" "$salida"; fi
exit "$codigo"
`;

function entorno() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ftp-hostinger-"));
  temporales.push(dir);
  fs.mkdirSync(path.join(dir, "bin"));
  fs.writeFileSync(path.join(dir, "bin", "curl"), CURL_FALSO, { mode: 0o755 });
  return dir;
}

function correr(dir, script, args = [], env = {}) {
  return new Promise((resolve) => {
    execFile(
      "bash",
      [path.join(__dirname, script), ...args],
      {
        env: {
          ...process.env,
          PATH: path.join(dir, "bin") + path.delimiter + process.env.PATH,
          CURL_FALSO_DIR: dir,
          HOSTINGER_FTP_SERVER: "ftp.ejemplo.com",
          HOSTINGER_FTP_USER: "usuario",
          HOSTINGER_FTP_PASSWORD: 'cla"ve\\secreta',
          HOSTINGER_FTP_DIR: "./",
          FTP_PROTOCOLO: "ftps",
          FTP_SEGURIDAD: "strict",
          FTP_PAUSA_REINTENTO: "0",
          ...env,
        },
      },
      (error, stdout, stderr) => resolve({ codigo: error ? error.code : 0, stdout, stderr }),
    );
  });
}

function llamadas(dir) {
  return fs
    .readdirSync(dir)
    .filter((f) => /^llamada-\d+\.args$/.test(f))
    .map((f) => Number(f.match(/\d+/)[0]))
    .sort((a, b) => a - b)
    .map((n) => ({
      args: fs.readFileSync(path.join(dir, `llamada-${n}.args`), "utf8").split("\n").filter(Boolean),
      stdin: fs.readFileSync(path.join(dir, `llamada-${n}.stdin`), "utf8"),
      subido: fs.existsSync(path.join(dir, `subido-${n}`))
        ? fs.readFileSync(path.join(dir, `subido-${n}`), "utf8")
        : null,
    }));
}

function contenido(dir, texto) {
  const archivo = path.join(dir, "contenido.json");
  fs.writeFileSync(archivo, texto);
  return { CURL_FALSO_CONTENIDO: archivo };
}

test("android.json va a descargas/ de la carpeta de la web y la contraseña no va en la línea de comandos", async () => {
  const dir = entorno();
  const json = path.join(dir, "android.json");
  fs.writeFileSync(json, '{"versionCode":7}');

  const r = await correr(dir, "subir-android-json.sh", [json]);
  assert.equal(r.codigo, 0, r.stdout + r.stderr);
  const [llamada, ...otras] = llamadas(dir);
  assert.equal(otras.length, 0);
  assert.equal(llamada.args.at(-1), "ftp://ftp.ejemplo.com/descargas/android.json");
  assert.ok(llamada.args.includes("--ssl-reqd"));
  assert.ok(!llamada.args.includes("--insecure"));
  assert.ok(llamada.args.includes("--ftp-create-dirs"));
  assert.equal(llamada.subido, '{"versionCode":7}');
  assert.ok(!llamada.args.some((a) => a.includes("secreta")));
  assert.equal(llamada.stdin, 'user = "usuario:cla\\"ve\\\\secreta"\n');
});

test("ruta absoluta, TLS implícito y certificado sin verificar", async () => {
  const dir = entorno();
  const json = path.join(dir, "android.json");
  fs.writeFileSync(json, "{}");

  const r = await correr(dir, "subir-android-json.sh", [json], {
    HOSTINGER_FTP_SERVER: "ftps://ftp.ejemplo.com/",
    HOSTINGER_FTP_DIR: "/public_html/",
    FTP_PROTOCOLO: "ftps-legacy",
    FTP_SEGURIDAD: "loose",
  });
  assert.equal(r.codigo, 0, r.stdout + r.stderr);
  const [llamada] = llamadas(dir);
  assert.equal(llamada.args.at(-1), "ftps://ftp.ejemplo.com/%2Fpublic_html/descargas/android.json");
  assert.ok(llamada.args.includes("--insecure"));
  assert.ok(!llamada.args.includes("--ssl-reqd"));
});

test("sin una variable no llama a curl", async () => {
  const dir = entorno();
  const json = path.join(dir, "android.json");
  fs.writeFileSync(json, "{}");

  const r = await correr(dir, "subir-android-json.sh", [json], { HOSTINGER_FTP_PASSWORD: "" });
  assert.equal(r.codigo, 1);
  assert.match(r.stdout, /::error::Falta HOSTINGER_FTP_PASSWORD/);
  assert.equal(llamadas(dir).length, 0);

  const r2 = await correr(dir, "asegurar-estado-ftp.sh", [], { FTP_PROTOCOLO: "sftp" });
  assert.equal(r2.codigo, 1);
  assert.match(r2.stdout, /::error::HOSTINGER_FTP_PROTOCOL/);
  assert.equal(llamadas(dir).length, 0);
});

test("estado presente: no sube nada", async () => {
  const dir = entorno();
  const estado = { version: "1.0.0", generatedTime: 1, data: [{ type: "file", name: "index.html" }, { type: "folder", name: "assets" }] };

  const r = await correr(dir, "asegurar-estado-ftp.sh", [], contenido(dir, JSON.stringify(estado)));
  assert.equal(r.codigo, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /2 archivos y carpetas/);
  const todas = llamadas(dir);
  assert.equal(todas.length, 1);
  assert.equal(todas[0].args.at(-1), `ftp://ftp.ejemplo.com/${ESTADO}`);
  assert.equal(todas[0].subido, null);
});

for (const [caso, env] of [
  ["el servidor dice que no existe (curl 78)", { CURL_FALSO_DESCARGA: "78" }],
  ["respuesta rara a RETR (curl 19)", { CURL_FALSO_DESCARGA: "19" }],
  ["llegó HTML en vez del estado", { contenido: "<!doctype html>" }],
  ["el estado no tiene la lista de archivos", { contenido: '{"version":"1.0.0"}' }],
]) {
  test(`sin estado legible (${caso}): deja uno vacío`, async () => {
    const dir = entorno();
    const { contenido: texto = "{}", ...resto } = env;

    const r = await correr(dir, "asegurar-estado-ftp.sh", [], { ...contenido(dir, texto), ...resto });
    assert.equal(r.codigo, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /::warning::/);
    const todas = llamadas(dir);
    assert.equal(todas.length, 2);
    const subida = todas[1];
    assert.equal(subida.args.at(-1), `ftp://ftp.ejemplo.com/${ESTADO}`);
    const estado = JSON.parse(subida.subido);
    assert.deepEqual(estado.data, []);
    assert.equal(estado.version, "1.0.0");
    assert.equal(typeof estado.generatedTime, "number");
    assert.match(estado.description, /^DO NOT DELETE THIS FILE/);
  });
}

test("el servidor no responde: reintenta, avisa y no toca nada", async () => {
  const dir = entorno();

  const r = await correr(dir, "asegurar-estado-ftp.sh", [], { ...contenido(dir, "{}"), CURL_FALSO_DESCARGA: "7" });
  assert.equal(r.codigo, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /::warning::No se pudo comprobar/);
  const todas = llamadas(dir);
  assert.equal(todas.length, 3);
  assert.ok(todas.every((l) => l.subido === null));
});

test("si no puede dejar el estado, falla antes de subir la web", async () => {
  const dir = entorno();

  const r = await correr(dir, "asegurar-estado-ftp.sh", [], {
    ...contenido(dir, "{}"),
    CURL_FALSO_DESCARGA: "78",
    CURL_FALSO_SUBIDA: "28",
  });
  assert.equal(r.codigo, 1);
  assert.match(r.stdout, /::error::No se pudo dejar/);
});
