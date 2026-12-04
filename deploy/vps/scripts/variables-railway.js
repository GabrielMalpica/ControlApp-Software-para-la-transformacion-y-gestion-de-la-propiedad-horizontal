#!/usr/bin/env node
// Arma el .env de producción del VPS con las variables de Railway (API + MCP),
// sin mostrar ningún valor en pantalla. Ver docs/despliegue-vps.md.
//
// Desde el PC, en la carpeta del repo, con la CLI de Railway enlazada al proyecto:
//   node deploy/vps/scripts/variables-railway.js --salida <ruta-fuera-del-repo>/controlapp.env
//   scp <ruta>/controlapp.env deploy@<IP>:~/controlapp/deploy/vps/.env
//   (y borrar la copia local)
//
// - Descarta lo que pone Railway o fija docker-compose (RAILWAY_*, DATABASE_URL,
//   REDIS_URL, PORT, HOST, NODE_ENV) y lo que no se usa (JWT_EXPIRES_IN,
//   NODE_TLS_REJECT_UNAUTHORIZED, que nunca debe ir a producción).
// - Fija las URLs públicas nuevas (API_PUBLIC_URL, MCP_PUBLIC_URL, MCP_ISSUER).
// - Agrega lo propio del VPS: POSTGRES_PASSWORD y RESPALDO_CLAVE nuevas y
//   aleatorias, dominios de Caddy y DRIVE_RESPALDOS_ROOT_ID (vacía).
// - Escribe cada valor entre comillas simples: docker compose lo toma literal
//   (sin expandir $) y GOOGLE_CREDENTIALS queda en una sola línea.
"use strict";

const { execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");

const DESCARTAR = new Set([
  "DATABASE_URL",
  "DATABASE_PUBLIC_URL",
  "REDIS_URL",
  "PORT",
  "HOST",
  "NODE_ENV",
  "JWT_EXPIRES_IN",
  "NODE_TLS_REJECT_UNAUTHORIZED",
]);

function descartada(clave) {
  return DESCARTAR.has(clave) || clave.startsWith("RAILWAY_");
}

// Una variable con saltos de línea solo se acepta donde el código los entiende.
function normalizarValor(clave, valor) {
  if (clave === "GOOGLE_CREDENTIALS") {
    // JSON compacto: los saltos de la llave privada quedan como \n dentro del JSON.
    return JSON.stringify(JSON.parse(valor));
  }
  if (valor.includes("\n") || valor.includes("\r")) {
    if (clave === "MCP_JWT_PRIVATE_KEY") return valor.replace(/\r?\n/g, "\\n");
    throw new Error(`${clave} tiene saltos de línea; pasarla a mano`);
  }
  return valor;
}

function lineaEnv(clave, valor) {
  if (valor.includes("'")) throw new Error(`${clave} tiene comillas simples; pasarla a mano`);
  return `${clave}='${valor}'`;
}

/**
 * Junta las variables de la API y del MCP. Si la misma variable tiene valores
 * distintos en los dos servicios, falla: en el VPS comparten un solo .env.
 */
function construirEnv(api, mcp, opciones = {}) {
  const dominioApi = opciones.dominioApi || "api.controlsas.com.co";
  const dominioMcp = opciones.dominioMcp || "mcp.controlsas.com.co";
  const aleatorio = opciones.aleatorio || ((bytes) => crypto.randomBytes(bytes).toString("hex"));

  const valores = new Map();
  const conflictos = [];
  for (const origen of [api, mcp]) {
    for (const [clave, valorCrudo] of Object.entries(origen || {})) {
      if (descartada(clave) || valorCrudo === undefined || valorCrudo === null) continue;
      const valor = normalizarValor(clave, String(valorCrudo));
      if (valores.has(clave) && valores.get(clave) !== valor) conflictos.push(clave);
      valores.set(clave, valor);
    }
  }
  if (conflictos.length) {
    throw new Error(`Valores distintos en la API y el MCP: ${conflictos.join(", ")}`);
  }

  valores.set("API_PUBLIC_URL", `https://${dominioApi}`);
  valores.set("MCP_PUBLIC_URL", `https://${dominioMcp}/mcp`);
  if (valores.has("MCP_ISSUER")) valores.set("MCP_ISSUER", `https://${dominioMcp}`);

  const propias = [
    ["POSTGRES_PASSWORD", aleatorio(32)],
    ["RESPALDO_CLAVE", aleatorio(32)],
    ["API_DOMINIO", dominioApi],
    ["MCP_DOMINIO", dominioMcp],
    ["CADDY_MODO", "acme"],
    ["DRIVE_RESPALDOS_ROOT_ID", ""],
  ];

  const lineas = [
    "# .env de producción del VPS, generado con deploy/vps/scripts/variables-railway.js.",
    "# NUNCA subirlo a git. Ver deploy/vps/.env.example y docs/despliegue-vps.md.",
    "",
    "# ---- Propias del VPS ----",
    ...propias.map(([clave, valor]) => lineaEnv(clave, valor)),
    "",
    "# ---- Traídas de Railway (API + MCP) ----",
    ...[...valores.keys()].sort().map((clave) => lineaEnv(clave, valores.get(clave))),
    "",
  ];
  return { texto: lineas.join("\n"), claves: [...valores.keys()].sort() };
}

function variablesDe(servicio) {
  const salida = execFileSync("railway", ["variables", "--service", servicio, "--json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    shell: process.platform === "win32",
  });
  return JSON.parse(salida);
}

function main(argv) {
  const i = argv.indexOf("--salida");
  const salida = i >= 0 ? argv[i + 1] : null;
  if (!salida) {
    console.error("Uso: node deploy/vps/scripts/variables-railway.js --salida <archivo>");
    process.exitCode = 2;
    return;
  }
  if (fs.existsSync(salida)) {
    console.error(`${salida} ya existe; no se sobrescribe.`);
    process.exitCode = 1;
    return;
  }
  const { texto, claves } = construirEnv(variablesDe("thriving-empathy"), variablesDe("controlapp-mcp"));
  fs.writeFileSync(salida, texto, { mode: 0o600 });
  console.log(`Escrito ${salida} con ${claves.length} variables de Railway + las propias del VPS:`);
  console.log(`  ${claves.join(" ")}`);
  console.log("Guarda RESPALDO_CLAVE (está en el archivo) en el gestor de contraseñas de la empresa.");
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`variables-railway: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { construirEnv, descartada, normalizarValor, lineaEnv };
