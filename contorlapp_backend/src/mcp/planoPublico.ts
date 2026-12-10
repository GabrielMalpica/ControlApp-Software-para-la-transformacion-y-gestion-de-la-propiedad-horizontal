// src/mcp/planoPublico.ts
//
// Enlace de un solo uso para subir el plano de un conjunto. Los asistentes de
// IA ven la imagen que el gerente adjunta en el chat, pero no pueden enviar
// sus bytes a una herramienta; por eso la herramienta subir_plano_conjunto
// devuelve un enlace que el gerente abre en su navegador o celular y ahí
// escoge el archivo. El enlace:
// - lo emite el servidor (token aleatorio; en la base solo queda su hash);
// - sirve para un conjunto, vence a los 30 minutos y se usa una vez;
// - guarda la imagen como el gerente que lo pidió, con sus mismos permisos,
//   y solo si su conexión sigue activa y el acceso por IA está encendido.
// Se registra en McpConfirmacion (operación subir_plano_conjunto) para que la
// IA pueda ver si ya se subió (estado_confirmacion) o cancelarlo.
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import express, { type Request, type Response, type Router } from "express";
import multer from "multer";
import type { PrismaClient } from "@prisma/client";

import type { ContextoAccion } from "../aplicacion/contexto";
import { conjuntoParaPlano, guardarPlanoConjunto, MAX_PLANO_BYTES } from "../aplicacion/planoConjunto";
import { distributedRateLimit } from "../middlewares/rate-limit.middleware";
import { ejecutarConOrigenAuditoria } from "../utils/contextoAuditoria";

import type { ConfigMcp } from "./config";
import { ESTADOS_CONFIRMACION, hashCanonico, OPERACION_ENLACE_PLANO } from "./confirmaciones";
import { evaluarGerente, flagsMcp } from "./estado";
import { expandirScopes } from "./scopes";

export const VIGENCIA_ENLACE_PLANO_MS = 30 * 60_000;
const SCOPE_PLANO = "conjuntos:write";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function iguales(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Crea el enlace (y cancela los anteriores del mismo conjunto que no se usaron). */
export async function crearEnlacePlano(
  prisma: PrismaClient,
  ctx: { accion: ContextoAccion; conexionId: string; urlPublica: string },
  conjuntoId: string,
) {
  const conjunto = await conjuntoParaPlano(prisma, ctx.accion, conjuntoId);
  await prisma.mcpConfirmacion.updateMany({
    where: {
      usuarioId: ctx.accion.actor.id,
      operacion: OPERACION_ENLACE_PLANO,
      estado: ESTADOS_CONFIRMACION.PENDIENTE,
      parametros: { path: ["conjuntoId"], equals: conjunto.nit },
    },
    data: { estado: ESTADOS_CONFIRMACION.CANCELADA },
  });
  // Hexadecimal: el registro de accesos lo reconoce como identificador y no lo escribe.
  const token = randomBytes(32).toString("hex");
  const parametros = { conjuntoId: conjunto.nit, tokenHash: hashToken(token) };
  const impacto = { conjunto: conjunto.nombre };
  const fila = await prisma.mcpConfirmacion.create({
    data: {
      conexionId: ctx.conexionId,
      usuarioId: ctx.accion.actor.id,
      empresaId: ctx.accion.empresaId,
      operacion: OPERACION_ENLACE_PLANO,
      parametros,
      parametrosHash: hashCanonico(parametros),
      resumen: `Subir el plano de ${conjunto.nombre} con el enlace de un solo uso.`,
      impacto,
      impactoHash: hashCanonico(impacto),
      requiereAprobacionHumana: false,
      estado: ESTADOS_CONFIRMACION.PENDIENTE,
      expiraEn: new Date(Date.now() + VIGENCIA_ENLACE_PLANO_MS),
    },
    select: { id: true, expiraEn: true },
  });
  return {
    confirmacionId: fila.id,
    conjunto: conjunto.nombre,
    enlace: `${ctx.urlPublica}/plano/${fila.id}/${token}`,
    venceEn: fila.expiraEn.toISOString(),
  };
}

/* ---------------------------------- página ---------------------------------- */

const ESTILO = `body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0;background:#f4f6f8;color:#1b1f24}
main{max-width:520px;margin:0 auto;padding:24px 16px}
.tarjeta{background:#fff;border:1px solid #d9dee4;border-radius:12px;padding:20px}
h1{font-size:1.3rem;margin:0 0 8px}p{line-height:1.5;margin:8px 0}
label{display:block;font-weight:600;margin:16px 0 8px}
input[type=file]{width:100%;font-size:1rem;padding:10px 0}
button{width:100%;min-height:48px;margin-top:16px;border:0;border-radius:8px;background:#0b5cad;color:#fff;font-size:1rem;font-weight:600;cursor:pointer}
button:focus-visible,input:focus-visible{outline:3px solid #f5a623;outline-offset:2px}
.nota{color:#4a5560;font-size:.9rem}.error{color:#a4161a;font-weight:600}.ok{color:#1d6b2a;font-weight:600}`;

function escapar(texto: string): string {
  return texto.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function pagina(res: Response, status: number, titulo: string, cuerpo: string) {
  const nonce = randomBytes(16).toString("base64");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    ["default-src 'none'", `style-src 'nonce-${nonce}'`, "form-action 'self'", "frame-ancestors 'none'", "base-uri 'none'"].join("; "),
  );
  res
    .status(status)
    .type("html")
    .send(
      `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapar(titulo)} · ControlApp</title><style nonce="${nonce}">${ESTILO}</style></head><body><main><div class="tarjeta">${cuerpo}</div></main></body></html>`,
    );
}

function paginaError(res: Response, status: number, mensaje: string) {
  pagina(res, status, "Subir plano", `<h1>Subir plano del conjunto</h1><p class="error" role="alert">${escapar(mensaje)}</p><p class="nota">Pídele al asistente un enlace nuevo si lo necesitas.</p>`);
}

type Enlace = { id: string; usuarioId: string; empresaId: string; conjuntoId: string; conjunto: string; venceEn: Date };

type Dependencias = { prisma: PrismaClient; config: Pick<ConfigMcp, "habilitado"> };

/** El enlace vigente o el motivo por el que no sirve. */
async function enlaceVigente(deps: Dependencias, id: string, token: string): Promise<Enlace | { error: string; status: number }> {
  const noSirve = { error: "Este enlace no existe o ya no sirve.", status: 404 };
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f]{64}$/i.test(token)) return noSirve;
  const fila = await deps.prisma.mcpConfirmacion.findFirst({
    where: { id, operacion: OPERACION_ENLACE_PLANO },
    select: { id: true, usuarioId: true, empresaId: true, estado: true, expiraEn: true, parametros: true, impacto: true },
  });
  const params = (fila?.parametros ?? {}) as { conjuntoId?: string; tokenHash?: string };
  if (!fila || !params.tokenHash || !params.conjuntoId || !iguales(params.tokenHash, hashToken(token))) return noSirve;
  if (fila.estado === ESTADOS_CONFIRMACION.EJECUTADA) return { error: "Con este enlace ya se subió el plano.", status: 410 };
  if (fila.estado !== ESTADOS_CONFIRMACION.PENDIENTE) return noSirve;
  if (fila.expiraEn.getTime() <= Date.now()) return { error: "Este enlace venció (dura 30 minutos).", status: 410 };
  if (!deps.config.habilitado || !(await flagsMcp(deps.prisma)).habilitado) {
    return { error: "El acceso por IA está apagado en este momento.", status: 503 };
  }
  return {
    id: fila.id,
    usuarioId: fila.usuarioId,
    empresaId: fila.empresaId,
    conjuntoId: params.conjuntoId,
    conjunto: String((fila.impacto as { conjunto?: string } | null)?.conjunto ?? "el conjunto"),
    venceEn: fila.expiraEn,
  };
}

/** El gerente dueño del enlace, si sigue habilitado y su conexión sigue activa con el permiso. */
async function contextoDelEnlace(prisma: PrismaClient, enlace: Enlace): Promise<ContextoAccion | { error: string }> {
  const gerente = await evaluarGerente(prisma, enlace.usuarioId);
  if (!gerente.ok || gerente.empresaId !== enlace.empresaId) return { error: gerente.ok ? "Este enlace no es válido." : gerente.motivo };
  const fila = await prisma.mcpConfirmacion.findUnique({
    where: { id: enlace.id },
    select: { conexion: { select: { estado: true, scopes: true } } },
  });
  if (fila?.conexion.estado !== "ACTIVA" || !expandirScopes(fila.conexion.scopes ?? []).has(SCOPE_PLANO)) {
    return { error: "La integración que pidió este enlace ya no está activa." };
  }
  return { actor: { id: gerente.usuarioId, rol: "gerente", nombre: gerente.nombre }, empresaId: gerente.empresaId, canal: "MCP" };
}

const subida = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PLANO_BYTES, files: 1, fields: 2, parts: 4 },
}).single("archivo");

function recibirArchivo(req: Request, res: Response): Promise<Express.Multer.File | undefined> {
  return new Promise((resolver, rechazar) => {
    subida(req, res, (err?: unknown) => (err ? rechazar(err) : resolver(req.file)));
  });
}

export function crearRouterPlano(deps: Dependencias): Router {
  const router = express.Router();
  const limite = distributedRateLimit({
    name: "mcp:plano:ip",
    windowMs: 60_000,
    limit: 30,
    key: (req) => req.ip ?? "sin-ip",
  });

  router.get("/plano/:id/:token", limite, async (req, res, next) => {
    try {
      const enlace = await enlaceVigente(deps, String(req.params.id), String(req.params.token));
      if ("error" in enlace) return paginaError(res, enlace.status, enlace.error);
      const minutos = Math.max(1, Math.round((enlace.venceEn.getTime() - Date.now()) / 60_000));
      pagina(
        res,
        200,
        "Subir plano",
        `<h1>Plano de ${escapar(enlace.conjunto)}</h1>
<p>Escoge la imagen del plano (JPG o PNG, máximo 10 MB). Reemplaza el plano que tenga el conjunto en ControlApp.</p>
<form method="post" enctype="multipart/form-data">
<label for="archivo">Imagen del plano</label>
<input id="archivo" name="archivo" type="file" accept="image/jpeg,image/png" required>
<button type="submit">Subir plano</button>
</form>
<p class="nota">Este enlace es solo tuyo: sirve una vez y vence en ${minutos} minuto(s).</p>`,
      );
    } catch (err) {
      next(err);
    }
  });

  router.post("/plano/:id/:token", limite, async (req, res, next) => {
    try {
      const enlace = await enlaceVigente(deps, String(req.params.id), String(req.params.token));
      if ("error" in enlace) return paginaError(res, enlace.status, enlace.error);
      let archivo: Express.Multer.File | undefined;
      try {
        archivo = await recibirArchivo(req, res);
      } catch (err) {
        const grande = (err as { code?: string })?.code === "LIMIT_FILE_SIZE";
        return paginaError(res, grande ? 413 : 400, grande ? "La imagen pesa más de 10 MB." : "No se pudo leer el archivo.");
      }
      if (!archivo?.buffer?.length) return paginaError(res, 400, "Escoge la imagen del plano antes de subirla.");

      const ctx = await contextoDelEnlace(deps.prisma, enlace);
      if ("error" in ctx) return paginaError(res, 403, ctx.error);

      // Un solo uso: gana quien cambia el estado.
      const tomada = await deps.prisma.mcpConfirmacion.updateMany({
        where: { id: enlace.id, estado: ESTADOS_CONFIRMACION.PENDIENTE, expiraEn: { gt: new Date() } },
        data: { estado: ESTADOS_CONFIRMACION.EJECUTANDO },
      });
      if (tomada.count !== 1) return paginaError(res, 410, "Este enlace ya se usó.");

      try {
        const hecho = await ejecutarConOrigenAuditoria(
          { origen: "MCP", metadata: { herramienta: "subir_plano_conjunto", enlace: true } },
          () => guardarPlanoConjunto(deps.prisma, ctx, { conjuntoId: enlace.conjuntoId, bytes: archivo!.buffer, nombreArchivo: archivo!.originalname }),
        );
        await deps.prisma.mcpConfirmacion.update({
          where: { id: enlace.id },
          data: { estado: ESTADOS_CONFIRMACION.EJECUTADA, ejecutadaEn: new Date(), resultado: hecho },
        });
        pagina(
          res,
          200,
          "Plano guardado",
          `<h1>Plano guardado</h1><p class="ok" role="status">El plano de ${escapar(hecho.conjunto)} quedó en ControlApp (${hecho.formato}, ${hecho.tamanoKb} KB).</p><p class="nota">Ya puedes cerrar esta página y volver al chat.</p>`,
        );
      } catch (err) {
        const e = err as { status?: number; message?: string };
        // Un archivo que no sirve (formato, tamaño) no gasta el enlace: puede escoger otro.
        const reintentable = typeof e?.status === "number" && e.status >= 400 && e.status < 500 && e.status !== 403 && e.status !== 404;
        await deps.prisma.mcpConfirmacion
          .update({
            where: { id: enlace.id },
            data: reintentable
              ? { estado: ESTADOS_CONFIRMACION.PENDIENTE }
              : { estado: ESTADOS_CONFIRMACION.FALLIDA, resultado: { error: String(e?.message ?? "error").slice(0, 300) } },
          })
          .catch(() => undefined);
        if (typeof e?.status === "number" && e.status < 500) {
          return paginaError(res, e.status, `${e.message ?? "No se pudo guardar el plano."}${reintentable ? " Puedes volver atrás y escoger otro archivo." : ""}`);
        }
        throw err;
      }
    } catch (err) {
      next(err);
    }
  });

  return router;
}
