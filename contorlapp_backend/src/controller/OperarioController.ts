// src/controllers/OperarioController.ts
import { RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../db/prisma";
import { OperarioService } from "../services/OperarioServices";
import { InventarioService } from "../services/InventarioServices";
import { TomaParametrosService } from "../services/piscinas/TomaParametrosService";
import { actorDesdeRequest } from "./actorModulo";

// ── Schemas ─────────────────────────────────────────────────────────────────
const OperarioIdParam = z.object({ operarioId: z.coerce.number().int().positive() });
const TareaIdParam   = z.object({ tareaId: z.coerce.number().int().positive() });
const ClienteCierreIdParam = z.object({ clienteCierreId: z.string().uuid() });

// Query/body helpers
const FechaQuery = z.object({ fecha: z.coerce.date() });

// Rango opcional (ISO 8601) para no traer todo el historial del operario.
const RangoTareasQuery = z.object({
  desde: z.coerce.date().optional(),
  hasta: z.coerce.date().optional(),
});

const AsignarBody = z.object({
  tareaId: z.number().int().positive(),
});

const CompletarBody = z.object({
  tareaId: z.number().int().positive(),
  evidencias: z.array(z.string()).optional().default([]),
  insumosUsados: z
    .array(
      z.object({
        insumoId: z.number().int().positive(),
        cantidad: z.number().int().positive(),
      })
    )
    .optional()
  .default([]),
});

function getOperarioIdFromReq(req: any): number {
  const raw = String(req.user?.sub ?? '').trim();
  const operarioId = Number(raw);

  if (!Number.isInteger(operarioId) || operarioId <= 0) {
    const error: any = new Error('No se pudo identificar el operario autenticado.');
    error.status = 401;
    throw error;
  }

  return operarioId;
}

function assertOperarioMatchesSession(req: any, operarioId: number) {
  const authOperarioId = getOperarioIdFromReq(req);
  if (authOperarioId !== operarioId) {
    const error: any = new Error('No tiene autorizacion para operar sobre tareas de otro operario.');
    error.status = 403;
    throw error;
  }
}

export class OperarioController {

  // POST /operarios/:operarioId/tareas/asignar
  asignarTarea: RequestHandler = async (req, res, next) => {
    try {
      const { operarioId } = OperarioIdParam.parse(req.params);
      assertOperarioMatchesSession(req, operarioId);
      const { tareaId }   = AsignarBody.parse(req.body);

      const service = new OperarioService(prisma, operarioId);
      await service.asignarTarea({ tareaId });
      res.status(204).send();
    } catch (err) { next(err); }
  };

  // POST /operarios/:operarioId/tareas/:tareaId/iniciar
  iniciarTarea: RequestHandler = async (req, res, next) => {
    try {
      const { operarioId } = OperarioIdParam.parse(req.params);
      assertOperarioMatchesSession(req, operarioId);
      const { tareaId }    = TareaIdParam.parse(req.params);

      const service = new OperarioService(prisma, operarioId);
      await service.iniciarTarea({ tareaId });
      res.status(204).send();
    } catch (err) { next(err); }
  };

  // POST /operarios/:operarioId/tareas/completar
  marcarComoCompletada: RequestHandler = async (req, res, next) => {
    try {
      const { operarioId } = OperarioIdParam.parse(req.params);
      assertOperarioMatchesSession(req, operarioId);
      const body = CompletarBody.parse(req.body);

      // 1) Resolver inventario del conjunto de la tarea
      const tarea = await prisma.tarea.findUnique({
        where: { id: body.tareaId },
        select: { conjuntoId: true },
      });
      if (!tarea?.conjuntoId) {
        const e: any = new Error("La tarea no existe o no tiene conjunto asignado.");
        e.status = 400; throw e;
      }
      const inventario = await prisma.inventario.findUnique({
        where: { conjuntoId: tarea.conjuntoId },
        select: { id: true },
      });
      if (!inventario) {
        const e: any = new Error("No existe inventario para el conjunto de la tarea.");
        e.status = 400; throw e;
      }

      // 2) Ejecutar flujo de cierre con consumo de insumos
      const service = new OperarioService(prisma, operarioId);
      const inventarioService = new InventarioService(prisma, inventario.id);
      await service.marcarComoCompletada(body, inventarioService);

      res.status(204).send();
    } catch (err) { next(err); }
  };

  // POST /operarios/:operarioId/tareas/:tareaId/cerrar
  cerrarTareaConEvidencias: RequestHandler = async (req, res, next) => {
    try {
      const { operarioId } = OperarioIdParam.parse(req.params);
      assertOperarioMatchesSession(req, operarioId);
      const { tareaId } = TareaIdParam.parse(req.params);
      const inicio = Date.now();

      const tarea = await prisma.tarea.findUnique({
        where: { id: tareaId },
        select: { descripcion: true, conjunto: { select: { nombre: true } } },
      });

      const service = new OperarioService(prisma, operarioId);
      const files = (req.files as Express.Multer.File[]) ?? [];

      const resultado = await service.cerrarTareaConEvidencias(
        tareaId,
        {
          accion: req.body.accion,
          observaciones: req.body.observaciones,
          fechaFinalizarTarea: req.body.fechaFinalizarTarea,
          insumosUsados: req.body.insumosUsados,
          clienteCierreId: req.body.clienteCierreId,
          evidenciasCaptura: req.body.evidenciasCaptura,
          sinConexion: req.body.sinConexion,
          horaDispositivoEnvio: req.body.horaDispositivoEnvio,
          horaEstimada: req.body.horaEstimada,
        },
        files,
      );

      // Tareas de piscina con el check: la toma de parámetros se registra
      // después del cierre y nunca lo bloquea (ver TomaParametrosService).
      const toma = await new TomaParametrosService(prisma).registrarDesdeCierre(
        await actorDesdeRequest(req),
        tareaId,
        req.body.tomaParametros,
        { accion: req.body.accion, clienteCierreId: req.body.clienteCierreId },
      );

      const conjunto = (tarea?.conjunto?.nombre ?? '').trim();
      const detalle = conjunto.length > 0
          ? `${conjunto} - tarea #${tareaId}`
          : `tarea #${tareaId}`;
      console.log(
        `[perf] Cierre tarea operario ${detalle} (${files.length} evidencia(s)): ${(
          (Date.now() - inicio) /
          1000
        ).toFixed(2)} s`,
      );

      res.json({
        ok: true,
        ...(resultado.duplicado ? { duplicado: true } : {}),
        ...(toma ? { tomaParametros: toma } : {}),
      });
    } catch (err) {
      next(err);
    }
  };

  // GET /operarios/:operarioId/cierres/:clienteCierreId
  // La cola de la app pregunta si un cierre ya entró antes de reenviar fotos.
  estadoCierre: RequestHandler = async (req, res, next) => {
    try {
      const { operarioId } = OperarioIdParam.parse(req.params);
      assertOperarioMatchesSession(req, operarioId);
      const { clienteCierreId } = ClienteCierreIdParam.parse(req.params);
      const service = new OperarioService(prisma, operarioId);
      res.json(await service.estadoCierreCliente(clienteCierreId));
    } catch (err) {
      next(err);
    }
  };

  // POST /operarios/:operarioId/tareas/:tareaId/no-completada
  marcarComoNoCompletada: RequestHandler = async (req, res, next) => {
    try {
      const { operarioId } = OperarioIdParam.parse(req.params);
      assertOperarioMatchesSession(req, operarioId);
      const { tareaId }    = TareaIdParam.parse(req.params);

      const service = new OperarioService(prisma, operarioId);
      await service.marcarComoNoCompletada({ tareaId });
      res.status(204).send();
    } catch (err) { next(err); }
  };

  // GET /operarios/:operarioId/tareas/dia?fecha=YYYY-MM-DD
  tareasDelDia: RequestHandler = async (req, res, next) => {
    try {
      const { operarioId } = OperarioIdParam.parse(req.params);
      assertOperarioMatchesSession(req, operarioId);
      const { fecha }      = FechaQuery.parse(req.query);

      const service = new OperarioService(prisma, operarioId);
      const tareas = await service.tareasDelDia({ fecha });
      res.json(tareas);
    } catch (err) { next(err); }
  };

  // GET /operarios/:operarioId/tareas
  listarTareas: RequestHandler = async (req, res, next) => {
    try {
      const { operarioId } = OperarioIdParam.parse(req.params);
      assertOperarioMatchesSession(req, operarioId);
      const rango = RangoTareasQuery.parse(req.query);
      const service = new OperarioService(prisma, operarioId);
      const list = await service.listarTareas(rango);
      res.json(list);
    } catch (err) { next(err); }
  };

  // GET /operarios/:operarioId/horas/restantes?fecha=YYYY-MM-DD
  horasRestantesEnSemana: RequestHandler = async (req, res, next) => {
    try {
      const { operarioId } = OperarioIdParam.parse(req.params);
      assertOperarioMatchesSession(req, operarioId);
      const { fecha }      = FechaQuery.parse(req.query);

      const service = new OperarioService(prisma, operarioId);
      const horas = await service.horasRestantesEnSemana({ fecha });
      res.json({ horasRestantes: horas });
    } catch (err) { next(err); }
  };

  // GET /operarios/:operarioId/horas/resumen?fecha=YYYY-MM-DD
  resumenDeHoras: RequestHandler = async (req, res, next) => {
    try {
      const { operarioId } = OperarioIdParam.parse(req.params);
      assertOperarioMatchesSession(req, operarioId);
      const { fecha }      = FechaQuery.parse(req.query);

      const service = new OperarioService(prisma, operarioId);
      const resumen = await service.resumenDeHoras({ fecha });
      res.json({ resumen });
    } catch (err) { next(err); }
  };
}
