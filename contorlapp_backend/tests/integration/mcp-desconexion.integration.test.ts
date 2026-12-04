// Fuga de memoria del MCP (2026-12): un `subscriptions/listen` (SSE de larga
// vida, protocolo 2026-07-28) que el cliente o el proxy cortaban seguia vivo
// en el servidor, con su keep-alive cada 15 s encolando frames que nadie leia.
// El adaptador Express -> fetch debe propagar la desconexion para que el SDK
// cierre la suscripcion.
import { generateKeyPairSync, randomBytes } from "crypto";
import type { Server } from "http";
import type { AddressInfo } from "net";

jest.mock("../../src/db/prisma", () => ({ prisma: {} }));

import { crearAppMcp } from "../../src/mcp/app";
import { leerConfigMcp } from "../../src/mcp/config";
import { invalidarFlagsMcp } from "../../src/mcp/estado";
import { firmarAccessToken } from "../../src/mcp/oauth/tokens";
import { reiniciarVentanasLocales } from "../../src/middlewares/rate-limit.middleware";
import { crearFakeMcpPrisma } from "../helpers/fakeMcpPrisma";

const CLAUDE_ID = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const KEEP_ALIVE_SDK_MS = 15_000;

async function montar() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const config = leerConfigMcp({
    NODE_ENV: "test",
    MCP_ENABLED: "true",
    MCP_ISSUER: "http://localhost:3100",
    MCP_JWT_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    MCP_REF_KEY: randomBytes(32).toString("base64"),
  } as NodeJS.ProcessEnv);
  const prisma = crearFakeMcpPrisma({
    usuarios: [{ id: "g-1", nombre: "Gabriela Gerente", rol: "gerente" }],
    gerentes: [{ id: "g-1", empresaId: "E-1", mcpHabilitado: true }],
  });
  const scopes = ["conjuntos:read", "personal:read"];
  await prisma.mcpConexion.create({
    data: {
      id: "c-1",
      usuarioId: "g-1",
      empresaId: "E-1",
      clienteId: CLAUDE_ID,
      clienteNombre: "Claude",
      estado: "ACTIVA",
      scopes,
      autorizadaEn: new Date(),
    },
  });
  const { token } = firmarAccessToken(config, { usuarioId: "g-1", clienteId: CLAUDE_ID, conexionId: "c-1", scopes });
  const app = crearAppMcp({ config, prisma, verificarCredenciales: async () => ({ id: "x", nombre: "x", rol: "x" }) });
  const servidor: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/mcp`;
  return { servidor, url, token };
}

function escuchar(url: string, token: string, signal: AbortSignal) {
  return fetch(url, {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "subscriptions/listen",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "listen-1",
      method: "subscriptions/listen",
      params: {
        notifications: { toolsListChanged: true },
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
          "io.modelcontextprotocol/clientInfo": { name: "prueba", version: "1" },
        },
      },
    }),
  });
}

async function esperarHasta(condicion: () => boolean, ms = 2_000): Promise<boolean> {
  const limite = Date.now() + ms;
  while (Date.now() < limite) {
    if (condicion()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return condicion();
}

let servidor: Server | undefined;

beforeEach(async () => {
  reiniciarVentanasLocales();
  await invalidarFlagsMcp();
});

afterEach(() => {
  jest.restoreAllMocks();
  servidor?.closeAllConnections();
  servidor?.close();
  servidor = undefined;
});

test("si el cliente corta un subscriptions/listen, el servidor cierra la suscripcion y su keep-alive", async () => {
  const montado = await montar();
  servidor = montado.servidor;
  const setIntervalEspia = jest.spyOn(global, "setInterval");
  const clearIntervalEspia = jest.spyOn(global, "clearInterval");

  const corte = new AbortController();
  const respuesta = await escuchar(montado.url, montado.token, corte.signal);
  expect(respuesta.status).toBe(200);
  expect(respuesta.headers.get("content-type")).toContain("text/event-stream");
  const lector = respuesta.body!.getReader();
  const { value } = await lector.read();
  expect(new TextDecoder().decode(value)).toContain("notifications/subscriptions/acknowledged");

  // La suscripcion quedo abierta con su keep-alive del SDK.
  const indice = setIntervalEspia.mock.calls.findIndex(([, ms]) => ms === KEEP_ALIVE_SDK_MS);
  expect(indice).toBeGreaterThanOrEqual(0);
  const keepAlive = setIntervalEspia.mock.results[indice].value;

  // El cliente se va (corte del proxy de Railway, pestaña cerrada...).
  corte.abort();
  await lector.cancel().catch(() => {});

  const cerrado = await esperarHasta(() => clearIntervalEspia.mock.calls.some(([t]) => t === keepAlive));
  expect(cerrado).toBe(true);
});
