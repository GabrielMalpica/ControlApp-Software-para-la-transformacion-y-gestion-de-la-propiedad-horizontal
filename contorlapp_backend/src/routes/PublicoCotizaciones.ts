// src/routes/PublicoCotizaciones.ts
//
// Página pública de consulta y aceptación de una cotización (sin sesión; la
// autentica la posesión del token). Ver EnlaceCotizacionService y la excepción
// en isPublicRequest (auth.middleware). Límite de peticiones propio, más
// estricto que el global, para frenar adivinanzas de tokens.
import express, { Router, type Request } from "express";
import rateLimit from "express-rate-limit";

import { enlacesCotizacion } from "../controller/ComercialController";
import { DecisionPublicaDTO } from "../model/Comercial";
import { paginaCotizacion } from "../services/comercial/EnlaceCotizacionService";

const router = Router();

router.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Demasiadas consultas. Intente más tarde." },
  }),
);

function sinCache(res: express.Response) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Referrer-Policy", "no-referrer");
}

router.get("/:token", async (req: Request, res, next) => {
  try {
    sinCache(res);
    const estado = await enlacesCotizacion.consultar(String(req.params.token));
    res.status(estado.estado === "NO_DISPONIBLE" ? 410 : 200).type("html").send(paginaCotizacion(estado, String(req.params.token)));
  } catch (error) {
    next(error);
  }
});

router.post("/:token/decision", express.urlencoded({ extended: false, limit: "20kb" }), async (req: Request, res, next) => {
  const token = String(req.params.token);
  try {
    sinCache(res);
    const datos = DecisionPublicaDTO.safeParse(req.body ?? {});
    if (!datos.success) {
      const estado = await enlacesCotizacion.consultar(token, false);
      res.status(400).type("html").send(paginaCotizacion(estado, token, { error: datos.error.issues[0]?.message ?? "Revise los datos." }));
      return;
    }
    const estado = await enlacesCotizacion.decidir(token, datos.data, req.ip ?? null, req.get("user-agent") ?? null);
    res.type("html").send(paginaCotizacion(estado, token, { enviada: true }));
  } catch (error) {
    const err = error as { status?: number; message?: string };
    if (err?.status && err.status < 500) {
      const estado = await enlacesCotizacion.consultar(token, false).catch(() => ({ estado: "NO_DISPONIBLE" as const, mensaje: err.message ?? "" }));
      res.status(err.status).type("html").send(paginaCotizacion(estado, token, { error: err.message }));
      return;
    }
    next(error);
  }
});

router.get("/:token/pdf", async (req: Request, res, next) => {
  try {
    sinCache(res);
    const archivo = await enlacesCotizacion.pdf(String(req.params.token));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${archivo.nombre.replace(/[^a-zA-Z0-9_.-]/g, "_")}"`);
    res.send(archivo.bytes);
  } catch (error) {
    next(error);
  }
});

export default router;
