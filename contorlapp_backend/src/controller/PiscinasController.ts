// src/controller/PiscinasController.ts
//
// Entrada HTTP del módulo Piscinas: valida con zod, arma el actor y delega en
// los servicios de src/services/piscinas (docs/piscinas.md).
import type { Request, RequestHandler } from "express";
import { z } from "zod";

import { prisma } from "../db/prisma";
import {
  AnularMedicionDTO,
  AprobarTratamientoDTO,
  CambiarActivoPiscinaDTO,
  CambiarEstadoPiscinaDTO,
  ConfigParametrosDTO,
  ConfirmarVolumenDTO,
  CrearPiscinaDTO,
  DescartarAlertaDTO,
  EditarParametroAguaDTO,
  EditarPiscinaDTO,
  EditarProductoQuimicoDTO,
  FormulaDosificacionDTO,
  IncompatibilidadDTO,
  LaboratorioDTO,
  MedicionDTO,
  ParametroAguaDTO,
  PeriodoDTO,
  PlantillaPreventivasDTO,
  ProductoQuimicoDTO,
  RangoParametroDTO,
  RevisarLaboratorioDTO,
  SolicitudQuimicosDTO,
  VerificarTratamientoDTO,
} from "../model/Piscinas";
import { CatalogoPiscinasService } from "../services/piscinas/CatalogoPiscinasService";
import { InformePiscinasService } from "../services/piscinas/InformePiscinasService";
import { MotorPiscinasService } from "../services/piscinas/MotorPiscinasService";
import { PanelPiscinasService } from "../services/piscinas/PanelPiscinasService";
import { ACTIVIDADES_PREVENTIVAS_SUGERIDAS, PiscinaService } from "../services/piscinas/PiscinaService";
import { PortalClientePiscinasService } from "../services/piscinas/PortalClientePiscinasService";
import { actorDesdeRequest } from "./actorModulo";

const fichas = new PiscinaService(prisma);
const catalogo = new CatalogoPiscinasService(prisma);
const motor = new MotorPiscinasService(prisma);
const panel = new PanelPiscinasService(prisma);
const informes = new InformePiscinasService(prisma);
const portalCliente = new PortalClientePiscinasService(prisma);

const IdParam = z.object({ id: z.coerce.number().int().positive() });
const OtroIdParam = z.object({ id: z.coerce.number().int().positive(), otroId: z.coerce.number().int().positive() });
const ListadoQuery = z.object({
  conjuntoId: z.string().trim().min(1).optional(),
  piscinaId: z.coerce.number().int().positive().optional(),
  incluirInactivas: z.coerce.boolean().optional(),
  soloAbiertas: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  estado: z.string().trim().min(1).optional(),
  pendientes: z.coerce.boolean().optional(),
});
const InformeDTO = z
  .object({
    alcance: z.enum(["PISCINA", "CLIENTE", "INTERNO"]),
    anio: z.coerce.number().int().min(2020).max(2100),
    mes: z.coerce.number().int().min(1).max(12),
    conjuntoId: z.string().trim().min(1).optional(),
    piscinaId: z.coerce.number().int().positive().optional(),
    recomendaciones: z.string().trim().max(4000).optional().nullable(),
    conclusiones: z.string().trim().max(4000).optional().nullable(),
  })
  .strict();

/** Informe del cliente: nunca el interno ni textos del personal. */
const InformeClienteDTO = z
  .object({
    anio: z.coerce.number().int().min(2020).max(2100),
    mes: z.coerce.number().int().min(1).max(12),
    conjuntoId: z.string().trim().min(1).optional(),
    piscinaId: z.coerce.number().int().positive().optional(),
  })
  .strict()
  .refine((d) => !!d.conjuntoId !== !!d.piscinaId, { message: "Indique la piscina o el conjunto del informe." });

/** En multipart los objetos llegan como texto JSON. */
function cuerpo(req: Request): Record<string, unknown> {
  const body = { ...(req.body ?? {}) } as Record<string, unknown>;
  for (const campo of ["resultados", "zonas", "operariosIds", "condiciones", "epp"]) {
    if (typeof body[campo] === "string") {
      try {
        body[campo] = JSON.parse(body[campo] as string);
      } catch {
        // zod reportará el formato inválido.
      }
    }
  }
  return body;
}

function manejar(fn: (req: Request) => Promise<unknown>, status = 200): RequestHandler {
  return async (req, res, next) => {
    try {
      res.status(status).json(await fn(req));
    } catch (error) {
      next(error);
    }
  };
}

export class PiscinasController {
  // Vista del administrador (cliente): solo lectura y datos reducidos.
  listarCliente = manejar(async (req) => portalCliente.listar(await actorDesdeRequest(req)));
  detalleCliente = manejar(async (req) => portalCliente.detalle(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  informeCliente: RequestHandler = async (req, res, next) => {
    try {
      const { archivo, nombre } = await portalCliente.informe(await actorDesdeRequest(req), InformeClienteDTO.parse(req.body));
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${nombre}"`);
      res.send(archivo);
    } catch (error) {
      next(error);
    }
  };

  listar = manejar(async (req) => {
    const q = ListadoQuery.parse(req.query);
    return fichas.listar(await actorDesdeRequest(req), q);
  });
  crear = manejar(async (req) => fichas.crear(await actorDesdeRequest(req), CrearPiscinaDTO.parse(cuerpo(req))), 201);
  obtener = manejar(async (req) => fichas.obtener(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  actualizar = manejar(async (req) =>
    fichas.actualizar(await actorDesdeRequest(req), IdParam.parse(req.params).id, EditarPiscinaDTO.parse(cuerpo(req))),
  );
  confirmarVolumen = manejar(async (req) =>
    fichas.confirmarVolumen(await actorDesdeRequest(req), IdParam.parse(req.params).id, ConfirmarVolumenDTO.parse(req.body)),
  );
  cambiarActivo = manejar(async (req) =>
    fichas.cambiarActivo(await actorDesdeRequest(req), IdParam.parse(req.params).id, CambiarActivoPiscinaDTO.parse(req.body)),
  );
  configurarParametros = manejar(async (req) =>
    fichas.configurarParametros(await actorDesdeRequest(req), IdParam.parse(req.params).id, ConfigParametrosDTO.parse(req.body)),
  );
  cambiarEstado = manejar(async (req) =>
    fichas.cambiarEstado(await actorDesdeRequest(req), IdParam.parse(req.params).id, CambiarEstadoPiscinaDTO.parse(req.body)),
  );
  historial = manejar(async (req) => fichas.historial(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  crearPreventivas = manejar(
    async (req) =>
      fichas.crearPreventivas(await actorDesdeRequest(req), IdParam.parse(req.params).id, PlantillaPreventivasDTO.parse(req.body)),
    201,
  );
  actividadesSugeridas = manejar(async () => ({ actividades: ACTIVIDADES_PREVENTIVAS_SUGERIDAS }));

  formularioMedicion = manejar(async (req) => motor.formularioMedicion(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  registrarMedicion = manejar(async (req) => {
    const archivos = (req.files as Express.Multer.File[] | undefined) ?? [];
    return motor.registrarMedicion(await actorDesdeRequest(req), MedicionDTO.parse(cuerpo(req)), archivos);
  }, 201);
  listarMediciones = manejar(async (req) => {
    const periodo = PeriodoDTO.parse(req.query);
    return motor.listarMediciones(await actorDesdeRequest(req), IdParam.parse(req.params).id, periodo);
  });
  anularMedicion = manejar(async (req) =>
    motor.anularMedicion(await actorDesdeRequest(req), IdParam.parse(req.params).id, AnularMedicionDTO.parse(req.body).motivo),
  );

  listarAlertas = manejar(async (req) => motor.listarAlertas(await actorDesdeRequest(req), ListadoQuery.parse(req.query)));
  recalcularAlerta = manejar(async (req) => motor.recalcularAlerta(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  descartarAlerta = manejar(async (req) =>
    motor.descartarAlerta(await actorDesdeRequest(req), IdParam.parse(req.params).id, DescartarAlertaDTO.parse(req.body).motivo),
  );
  listarTratamientos = manejar(async (req) => motor.listarTratamientos(await actorDesdeRequest(req), ListadoQuery.parse(req.query)));
  aprobarTratamiento = manejar(async (req) =>
    motor.aprobarTratamiento(await actorDesdeRequest(req), IdParam.parse(req.params).id, AprobarTratamientoDTO.parse(req.body ?? {})),
  );
  verificarTratamiento = manejar(async (req) =>
    motor.verificarTratamiento(await actorDesdeRequest(req), IdParam.parse(req.params).id, VerificarTratamientoDTO.parse(req.body)),
  );

  listarLaboratorios = manejar(async (req) => motor.listarLaboratorios(await actorDesdeRequest(req), ListadoQuery.parse(req.query)));
  registrarLaboratorio = manejar(
    async (req) =>
      motor.registrarLaboratorio(
        await actorDesdeRequest(req),
        IdParam.parse(req.params).id,
        LaboratorioDTO.parse(cuerpo(req)),
        req.file ?? undefined,
      ),
    201,
  );
  revisarLaboratorio = manejar(async (req) =>
    motor.revisarLaboratorio(await actorDesdeRequest(req), IdParam.parse(req.params).id, RevisarLaboratorioDTO.parse(req.body)),
  );

  panel = manejar(async (req) => panel.panel(await actorDesdeRequest(req), ListadoQuery.parse(req.query)));
  indicadores = manejar(async (req) => panel.indicadores(await actorDesdeRequest(req), PeriodoDTO.parse(req.query)));
  necesidadesQuimicos = manejar(async (req) => panel.necesidadesQuimicos(await actorDesdeRequest(req)));
  generarSolicitudQuimicos = manejar(
    async (req) => panel.generarSolicitud(await actorDesdeRequest(req), SolicitudQuimicosDTO.parse(req.body)),
    201,
  );

  informe: RequestHandler = async (req, res, next) => {
    try {
      const { archivo, nombre } = await informes.generar(await actorDesdeRequest(req), InformeDTO.parse(req.body));
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${nombre}"`);
      res.send(archivo);
    } catch (error) {
      next(error);
    }
  };

  listarParametros = manejar(async (req) =>
    catalogo.listarParametros(await actorDesdeRequest(req), ListadoQuery.parse(req.query).incluirInactivas ?? false),
  );
  crearParametro = manejar(async (req) => catalogo.crearParametro(await actorDesdeRequest(req), ParametroAguaDTO.parse(req.body)), 201);
  editarParametro = manejar(async (req) =>
    catalogo.editarParametro(await actorDesdeRequest(req), IdParam.parse(req.params).id, EditarParametroAguaDTO.parse(req.body)),
  );
  listarRangos = manejar(async (req) => catalogo.listarRangos(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  nuevaVersionRango = manejar(
    async (req) => catalogo.nuevaVersionRango(await actorDesdeRequest(req), IdParam.parse(req.params).id, RangoParametroDTO.parse(req.body)),
    201,
  );
  listarProductos = manejar(async (req) =>
    catalogo.listarProductos(await actorDesdeRequest(req), ListadoQuery.parse(req.query).incluirInactivas ?? false),
  );
  crearProducto = manejar(async (req) => catalogo.crearProducto(await actorDesdeRequest(req), ProductoQuimicoDTO.parse(cuerpo(req))), 201);
  editarProducto = manejar(async (req) =>
    catalogo.editarProducto(await actorDesdeRequest(req), IdParam.parse(req.params).id, EditarProductoQuimicoDTO.parse(cuerpo(req))),
  );
  validarProducto = manejar(async (req) => catalogo.validarProducto(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  agregarIncompatibilidad = manejar(async (req) =>
    catalogo.agregarIncompatibilidad(await actorDesdeRequest(req), IdParam.parse(req.params).id, IncompatibilidadDTO.parse(req.body)),
  );
  quitarIncompatibilidad = manejar(async (req) => {
    const { id, otroId } = OtroIdParam.parse(req.params);
    return catalogo.quitarIncompatibilidad(await actorDesdeRequest(req), id, otroId);
  });
  crearFormula = manejar(
    async (req) => catalogo.crearFormula(await actorDesdeRequest(req), IdParam.parse(req.params).id, FormulaDosificacionDTO.parse(cuerpo(req))),
    201,
  );
  validarFormula = manejar(async (req) => catalogo.validarFormula(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  retirarFormula = manejar(async (req) => catalogo.retirarFormula(await actorDesdeRequest(req), IdParam.parse(req.params).id));
}
