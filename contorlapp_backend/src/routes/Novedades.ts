// src/routes/Novedades.ts — novedades operativas compartidas (Piscinas y Comercial).
import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";

import { actorDesdeRequest } from "../controller/actorModulo";
import { prisma } from "../db/prisma";
import { authRequired } from "../middlewares/auth.middleware";
import { requirePermission } from "../middlewares/permission.middleware";
import { uploadEvidencias } from "../middlewares/upload_evidencias";
import {
  ClasificarNovedadDTO,
  NovedadOperativaService,
  ReportarNovedadDTO,
  ResolverNovedadDTO,
  SolicitarCotizacionNovedadDTO,
} from "../services/NovedadOperativaService";

const router = Router();
const service = new NovedadOperativaService(prisma);
const IdParam = z.object({ id: z.coerce.number().int().positive() });

function manejar(fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler {
  return async (req, res, next) => {
    try {
      res.status(status).json(await fn(req));
    } catch (error) {
      next(error);
    }
  };
}

router.use(authRequired);

router.get(
  "/",
  requirePermission("novedades.ver"),
  manejar(async (req) => {
    const q = z
      .object({
        conjuntoId: z.string().trim().min(1).optional(),
        estado: z.string().trim().optional(),
        clasificacion: z.string().trim().optional(),
        abiertas: z.coerce.boolean().optional(),
      })
      .parse(req.query);
    return service.listar(await actorDesdeRequest(req), q);
  }),
);

router.post(
  "/",
  requirePermission("novedades.reportar"),
  ...uploadEvidencias.array("fotos", 6),
  manejar(async (req) => service.reportar(await actorDesdeRequest(req), ReportarNovedadDTO.parse(req.body), (req.files as Express.Multer.File[]) ?? []), 201),
);

router.post(
  "/:id/clasificar",
  requirePermission("novedades.gestionar"),
  manejar(async (req) => service.clasificar(await actorDesdeRequest(req), IdParam.parse(req.params).id, ClasificarNovedadDTO.parse(req.body))),
);

router.post(
  "/:id/solicitar-cotizacion",
  requirePermission("novedades.gestionar"),
  manejar(
    async (req) => service.solicitarCotizacion(await actorDesdeRequest(req), IdParam.parse(req.params).id, SolicitarCotizacionNovedadDTO.parse(req.body ?? {})),
    201,
  ),
);

router.post(
  "/:id/resolver",
  requirePermission("novedades.gestionar"),
  manejar(async (req) => service.resolver(await actorDesdeRequest(req), IdParam.parse(req.params).id, ResolverNovedadDTO.parse(req.body))),
);

export default router;
