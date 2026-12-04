// node deploy/vps/scripts/variables-railway.test.js
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { construirEnv, descartada, normalizarValor } = require("./variables-railway");

const fijo = () => "x".repeat(64);

test("descarta lo de Railway, lo que fija compose y lo que no se usa", () => {
  for (const clave of ["RAILWAY_PUBLIC_DOMAIN", "DATABASE_URL", "REDIS_URL", "PORT", "NODE_TLS_REJECT_UNAUTHORIZED"]) {
    assert.equal(descartada(clave), true, clave);
  }
  assert.equal(descartada("JWT_SECRET"), false);
});

test("junta API y MCP, fija URLs nuevas y agrega lo propio del VPS", () => {
  const { texto, claves } = construirEnv(
    {
      JWT_SECRET: "secreto$con$dolar",
      MCP_PUBLIC_URL: "https://controlapp-mcp-production.up.railway.app",
      DATABASE_URL: "postgresql://railway",
      RAILWAY_SERVICE_ID: "abc",
      REDIS_URL: "redis://railway",
    },
    { MCP_ENABLED: "true", MCP_ISSUER: "https://controlapp-mcp-production.up.railway.app", DATABASE_URL: "otra" },
    { aleatorio: fijo },
  );
  assert.deepEqual(claves, ["API_PUBLIC_URL", "JWT_SECRET", "MCP_ENABLED", "MCP_ISSUER", "MCP_PUBLIC_URL"]);
  assert.match(texto, /^JWT_SECRET='secreto\$con\$dolar'$/m);
  assert.match(texto, /^MCP_ISSUER='https:\/\/mcp\.controlsas\.com\.co'$/m);
  assert.match(texto, /^MCP_PUBLIC_URL='https:\/\/mcp\.controlsas\.com\.co\/mcp'$/m);
  assert.match(texto, /^API_PUBLIC_URL='https:\/\/api\.controlsas\.com\.co'$/m);
  assert.match(texto, /^POSTGRES_PASSWORD='x{64}'$/m);
  assert.match(texto, /^RESPALDO_CLAVE='x{64}'$/m);
  assert.match(texto, /^DRIVE_RESPALDOS_ROOT_ID=''$/m);
  assert.doesNotMatch(texto, /railway\.app/);
  assert.doesNotMatch(texto, /DATABASE_URL|REDIS_URL|RAILWAY_SERVICE_ID/);
});

test("falla si la API y el MCP tienen valores distintos para la misma variable", () => {
  assert.throws(() => construirEnv({ GOOGLE_CREDENTIALS: '{"a":1}' }, { GOOGLE_CREDENTIALS: '{"a":2}' }), /GOOGLE_CREDENTIALS/);
});

test("GOOGLE_CREDENTIALS queda en una sola línea y la llave del MCP con \\n", () => {
  const credenciales = JSON.stringify({ type: "service_account", private_key: "-----BEGIN-----\nAAA\n-----END-----\n" }, null, 2);
  const compacto = normalizarValor("GOOGLE_CREDENTIALS", credenciales);
  assert.equal(compacto.includes("\n"), false);
  assert.equal(JSON.parse(compacto).private_key, "-----BEGIN-----\nAAA\n-----END-----\n");
  assert.equal(normalizarValor("MCP_JWT_PRIVATE_KEY", "-----BEGIN-----\nBBB\n-----END-----"), "-----BEGIN-----\\nBBB\\n-----END-----");
  assert.throws(() => normalizarValor("OTRA", "a\nb"), /saltos de línea/);
});

test("rechaza valores con comillas simples", () => {
  assert.throws(() => construirEnv({ CLAVE: "con'comilla" }, {}), /comillas simples/);
});
