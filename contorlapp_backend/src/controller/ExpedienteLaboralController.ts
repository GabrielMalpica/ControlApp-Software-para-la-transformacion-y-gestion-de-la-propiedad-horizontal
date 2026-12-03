// src/controller/ExpedienteLaboralController.ts
//
// Expediente laboral (docs/expediente-laboral.md): lectura de la petición,
// validación con zod y forma de la respuesta. Las reglas viven en
// ExpedienteLaboralService.
import fs from "fs";
import type { Request, RequestHandler } from "express";
import { z } from "zod";

import { prisma } from "../db/prisma";
import {
  CrearTipoDocumentoDTO,
  EditarDocumentoDTO,
  EditarTipoDocumentoDTO,
  MotivoDTO,
  ReemplazarDocumentoDTO,
  SubirDocumentoDTO,
} from "../model/ExpedienteLaboral";
import { ExpedienteLaboralService } from "../services/ExpedienteLaboralService";
import { actorDesdeRequest } from "./actorModulo";

const UsuarioParam = z.object({
  usuarioId: z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9._-]+$/, "Identificación no válida."),
});
const IdParam = z.object({ id: z.coerce.number().int().positive() });

async function servicio(req: Request) {
  return new ExpedienteLaboralService(prisma, await actorDesdeRequest(req));
}

function json(fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler {
  return async (req, res, next) => {
    try {
      res.status(status).json(await fn(req));
    } catch (error) {
      next(error);
    }
  };
}

/** Rutas con archivo: el temporal de multer se borra pase lo que pase. */
function conArchivo(fn: (req: Request, archivo: Express.Multer.File) => Promise<unknown>, status = 201): RequestHandler {
  return async (req, res, next) => {
    const archivo = req.file;
    try {
      if (!archivo) {
        res.status(400).json({ ok: false, message: "Adjunta el archivo del documento (PDF, JPG o PNG)." });
        return;
      }
      res.status(status).json(await fn(req, archivo));
    } catch (error) {
      next(error);
    } finally {
      if (archivo?.path) await fs.promises.unlink(archivo.path).catch(() => undefined);
    }
  };
}

/** `filename*` (RFC 5987) para tildes y eñes, con un `filename` ASCII de respaldo. */
function contentDisposition(tipo: "inline" | "attachment", nombre: string): string {
  const ascii = nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `${tipo}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nombre)}`;
}

export class ExpedienteLaboralController {
  listar = json(async (req) => (await servicio(req)).listar(req.query));

  requisitos = json(async (req) => (await servicio(req)).requisitos(req.query));

  listarTipos = json(async (req) => (await servicio(req)).listarTipos());

  crearTipo = json(async (req) => (await servicio(req)).crearTipo(CrearTipoDocumentoDTO.parse(req.body)), 201);

  editarTipo = json(async (req) =>
    (await servicio(req)).editarTipo(IdParam.parse(req.params).id, EditarTipoDocumentoDTO.parse(req.body)),
  );

  obtener = json(async (req) => (await servicio(req)).obtener(UsuarioParam.parse(req.params).usuarioId));

  historial = json(async (req) => (await servicio(req)).historial(UsuarioParam.parse(req.params).usuarioId));

  versiones = json(async (req) => (await servicio(req)).versiones(IdParam.parse(req.params).id));

  subir = conArchivo(async (req, archivo) =>
    (await servicio(req)).subir(UsuarioParam.parse(req.params).usuarioId, SubirDocumentoDTO.parse(req.body ?? {}), archivo),
  );

  reemplazar = conArchivo(async (req, archivo) =>
    (await servicio(req)).reemplazar(IdParam.parse(req.params).id, ReemplazarDocumentoDTO.parse(req.body ?? {}), archivo),
  );

  editar = json(async (req) =>
    (await servicio(req)).editar(IdParam.parse(req.params).id, EditarDocumentoDTO.parse(req.body)),
  );

  anular = json(async (req) =>
    (await servicio(req)).anular(IdParam.parse(req.params).id, MotivoDTO.parse(req.body).motivo),
  );

  purgar = json(async (req) =>
    (await servicio(req)).purgar(IdParam.parse(req.params).id, MotivoDTO.parse(req.body).motivo),
  );

  /**
   * El archivo nunca queda en caché (ni del navegador ni de intermediarios) y
   * su tipo es el que se validó al subirlo, no el que diga Drive.
   */
  archivo: RequestHandler = async (req, res, next) => {
    try {
      const { id } = IdParam.parse(req.params);
      const descarga = req.query.descarga === "1" || req.query.descarga === "true";
      const archivo = await (await servicio(req)).archivo(id, descarga);
      res.setHeader("Content-Type", archivo.mimeType);
      res.setHeader("Content-Disposition", contentDisposition(descarga ? "attachment" : "inline", archivo.nombre));
      res.setHeader("Cache-Control", "no-store, max-age=0");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("X-Content-Type-Options", "nosniff");
      archivo.stream.on("error", next);
      archivo.stream.pipe(res);
    } catch (error) {
      next(error);
    }
  };
}
