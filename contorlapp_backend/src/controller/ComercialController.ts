// src/controller/ComercialController.ts
//
// Entrada HTTP del módulo de cotizaciones y órdenes de servicio
// (docs/comercial.md). Los costos internos solo salen con
// `cotizaciones.costos_ver`; el resto de reglas vive en los servicios.
import type { Request, RequestHandler, Response } from "express";
import { z } from "zod";

import { prisma } from "../db/prisma";
import {
  CancelarOrdenDTO,
  ClienteComercialDTO,
  ConceptoCatalogoDTO,
  CostoInsumoDTO,
  CrearCotizacionDTO,
  CrearOrdenDTO,
  DecisionClienteDTO,
  DuplicarCotizacionDTO,
  EditarClienteComercialDTO,
  EditarConceptoCatalogoDTO,
  EditarCotizacionDTO,
  EditarLineaNegocioDTO,
  EmitirOrdenDTO,
  EntregaOrdenDTO,
  EnvioCotizacionDTO,
  EstadoRecursoDTO,
  FiltroComercialDTO,
  LineaNegocioDTO,
  MotivoDTO,
  ProgramarOrdenDTO,
  RecursoOrdenDTO,
  RegistrarFacturaDTO,
  ReprogramarOrdenDTO,
  SolicitudCotizacionDTO,
  SolicitudFacturacionDTO,
  TratamientoTributarioDTO,
  VerificarOrdenDTO,
} from "../model/Comercial";
import { ClienteComercialService } from "../services/comercial/ClienteComercialService";
import { ConfigComercialService } from "../services/comercial/ConfigComercialService";
import { CotizacionService } from "../services/comercial/CotizacionService";
import { EnlaceCotizacionService } from "../services/comercial/EnlaceCotizacionService";
import { OrdenServicioService } from "../services/comercial/OrdenServicioService";
import { PanelComercialService } from "../services/comercial/PanelComercialService";
import { CostoInsumoService } from "../services/insumos/CostoInsumoService";
import { actorDesdeRequest, actorTienePermiso } from "./actorModulo";

const config = new ConfigComercialService(prisma);
const clientes = new ClienteComercialService(prisma);
const cotizaciones = new CotizacionService(prisma);
const enlaces = new EnlaceCotizacionService(prisma);
const ordenes = new OrdenServicioService(prisma);
const panel = new PanelComercialService(prisma);
const costos = new CostoInsumoService(prisma);

const IdParam = z.object({ id: z.coerce.number().int().positive() });
const RecursoParam = z.object({ id: z.coerce.number().int().positive(), recursoId: z.coerce.number().int().positive() });

/** En multipart los objetos llegan como texto JSON y los booleanos como "true". */
function cuerpo(req: Request): Record<string, unknown> {
  const body = { ...(req.body ?? {}) } as Record<string, unknown>;
  for (const [clave, valor] of Object.entries(body)) {
    if (typeof valor === "string" && /^[[{]/.test(valor.trim())) {
      try {
        body[clave] = JSON.parse(valor);
      } catch {
        // zod reportará el formato.
      }
    }
  }
  return body;
}

function archivos(req: Request): Express.Multer.File[] {
  return (req.files as Express.Multer.File[] | undefined) ?? [];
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

function enviarPdf(res: Response, archivo: { bytes: Buffer; nombre: string }, enLinea = false) {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `${enLinea ? "inline" : "attachment"}; filename="${archivo.nombre.replace(/[^a-zA-Z0-9_.-]/g, "_")}"`);
  res.send(archivo.bytes);
}

function pdf(fn: (req: Request) => Promise<{ bytes: Buffer; nombre: string }>): RequestHandler {
  return async (req, res, next) => {
    try {
      enviarPdf(res, await fn(req));
    } catch (error) {
      next(error);
    }
  };
}

async function verCostos(req: Request) {
  return actorTienePermiso(await actorDesdeRequest(req), "cotizaciones.costos_ver");
}

function urlPublica(req: Request, token: string): string {
  const base = (process.env.API_PUBLIC_URL ?? `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
  return `${base}/publico/cotizaciones/${token}`;
}

export class ComercialController {
  // Costos unitarios de los insumos del catálogo (permiso cotizaciones.costos_ver)
  listarCostosInsumos = manejar(async (req) =>
    costos.listar(await actorDesdeRequest(req), z.object({ buscar: z.string().trim().max(120).optional() }).parse(req.query).buscar),
  );
  fijarCostoInsumo = manejar(async (req) =>
    costos.fijar(await actorDesdeRequest(req), IdParam.parse(req.params).id, CostoInsumoDTO.parse(req.body)),
  );

  // Configuración
  listarLineas = manejar(async (req) => config.listarLineas(await actorDesdeRequest(req)));
  crearLinea = manejar(async (req) => config.crearLinea(await actorDesdeRequest(req), LineaNegocioDTO.parse(req.body)), 201);
  editarLinea = manejar(async (req) => config.editarLinea(await actorDesdeRequest(req), IdParam.parse(req.params).id, EditarLineaNegocioDTO.parse(req.body)));
  guardarLogo = manejar(async (req) => config.guardarLogo(await actorDesdeRequest(req), IdParam.parse(req.params).id, req.file));
  logo: RequestHandler = async (req, res, next) => {
    try {
      const logo = await config.logo(await actorDesdeRequest(req), IdParam.parse(req.params).id);
      res.setHeader("Content-Type", logo.mimeType);
      res.send(logo.bytes);
    } catch (error) {
      next(error);
    }
  };
  listarTratamientos = manejar(async (req) => config.listarTratamientos(await actorDesdeRequest(req)));
  crearTratamiento = manejar(async (req) => config.crearTratamiento(await actorDesdeRequest(req), TratamientoTributarioDTO.parse(req.body)), 201);
  editarTratamiento = manejar(async (req) =>
    config.editarTratamiento(await actorDesdeRequest(req), IdParam.parse(req.params).id, TratamientoTributarioDTO.parse(req.body)),
  );
  validarTratamiento = manejar(async (req) =>
    config.validarTratamientoContable(
      await actorDesdeRequest(req),
      IdParam.parse(req.params).id,
      z.object({ nota: z.string().trim().max(1000).optional().nullable() }).parse(req.body ?? {}).nota ?? null,
    ),
  );
  listarConceptos = manejar(async (req) => {
    const q = z.object({ lineaId: z.coerce.number().int().positive().optional(), incluirInactivos: z.coerce.boolean().optional() }).parse(req.query);
    return config.listarConceptos(await actorDesdeRequest(req), q);
  });
  crearConcepto = manejar(async (req) => config.crearConcepto(await actorDesdeRequest(req), ConceptoCatalogoDTO.parse(req.body)), 201);
  editarConcepto = manejar(async (req) =>
    config.editarConcepto(await actorDesdeRequest(req), IdParam.parse(req.params).id, EditarConceptoCatalogoDTO.parse(req.body)),
  );

  // Clientes
  listarClientes = manejar(async (req) => {
    const q = z.object({ buscar: z.string().trim().max(120).optional(), estado: z.string().trim().optional(), incluirConjuntos: z.enum(["true", "false"]).optional() }).parse(req.query);
    return clientes.listar(await actorDesdeRequest(req), { ...q, incluirConjuntos: q.incluirConjuntos !== "false" });
  });
  obtenerCliente = manejar(async (req) => clientes.obtener(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  crearCliente = manejar(async (req) => clientes.crear(await actorDesdeRequest(req), ClienteComercialDTO.parse(req.body)), 201);
  editarCliente = manejar(async (req) =>
    clientes.editar(await actorDesdeRequest(req), IdParam.parse(req.params).id, EditarClienteComercialDTO.parse(req.body)),
  );
  duplicadosCliente = manejar(async (req) =>
    clientes.posiblesDuplicados(await actorDesdeRequest(req), ClienteComercialDTO.partial().parse(req.body ?? {})),
  );
  clienteDesdeConjunto = manejar(async (req) =>
    clientes.fichaDeConjunto(await actorDesdeRequest(req), z.object({ nit: z.string().trim().min(1) }).parse(req.params).nit),
  );

  // Solicitudes
  listarSolicitudes = manejar(async (req) =>
    cotizaciones.listarSolicitudes(await actorDesdeRequest(req), z.object({ estado: z.string().optional() }).parse(req.query)),
  );
  crearSolicitud = manejar(
    async (req) => cotizaciones.crearSolicitud(await actorDesdeRequest(req), SolicitudCotizacionDTO.parse(cuerpo(req)), archivos(req)),
    201,
  );
  descartarSolicitud = manejar(async (req) =>
    cotizaciones.descartarSolicitud(await actorDesdeRequest(req), IdParam.parse(req.params).id, MotivoDTO.parse(req.body).motivo),
  );

  // Cotizaciones
  listarCotizaciones = manejar(async (req) => cotizaciones.listar(await actorDesdeRequest(req), FiltroComercialDTO.parse(req.query)));
  crearCotizacion = manejar(async (req) => cotizaciones.crear(await actorDesdeRequest(req), CrearCotizacionDTO.parse(req.body), await verCostos(req)), 201);
  obtenerCotizacion = manejar(async (req) => cotizaciones.obtener(await actorDesdeRequest(req), IdParam.parse(req.params).id, await verCostos(req)));
  editarCotizacion = manejar(async (req) =>
    cotizaciones.editar(await actorDesdeRequest(req), IdParam.parse(req.params).id, EditarCotizacionDTO.parse(req.body), await verCostos(req)),
  );
  duplicarCotizacion = manejar(
    async (req) =>
      cotizaciones.duplicar(await actorDesdeRequest(req), IdParam.parse(req.params).id, DuplicarCotizacionDTO.parse(req.body ?? {}), await verCostos(req)),
    201,
  );
  enviarARevision = manejar(async (req) => cotizaciones.enviarARevision(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  autorizarCotizacion = manejar(async (req) => cotizaciones.autorizar(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  emitirCotizacion = manejar(async (req) => cotizaciones.emitir(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  registrarEnvio = manejar(async (req) =>
    cotizaciones.registrarEnvio(await actorDesdeRequest(req), IdParam.parse(req.params).id, EnvioCotizacionDTO.parse(cuerpo(req)), archivos(req)),
  );
  registrarDecision = manejar(async (req) =>
    cotizaciones.registrarDecision(await actorDesdeRequest(req), IdParam.parse(req.params).id, DecisionClienteDTO.parse(cuerpo(req)), archivos(req)),
  );
  nuevaVersion = manejar(async (req) =>
    cotizaciones.nuevaVersion(await actorDesdeRequest(req), IdParam.parse(req.params).id, MotivoDTO.parse(req.body).motivo, await verCostos(req)),
  );
  anularCotizacion = manejar(async (req) =>
    cotizaciones.anular(await actorDesdeRequest(req), IdParam.parse(req.params).id, MotivoDTO.parse(req.body).motivo),
  );
  generarEnlace = manejar(async (req) => {
    const { token, expiraEn } = await enlaces.generar(await actorDesdeRequest(req), IdParam.parse(req.params).id);
    return { url: urlPublica(req, token), expiraEn, nota: "Guarde o comparta este enlace ahora: por seguridad no se puede volver a mostrar." };
  });
  pdfCotizacion = pdf(async (req) => {
    const { version } = z.object({ version: z.coerce.number().int().positive().optional() }).parse(req.query);
    return cotizaciones.pdf(await actorDesdeRequest(req), IdParam.parse(req.params).id, version);
  });
  vistaPrevia = pdf(async (req) => cotizaciones.vistaPrevia(await actorDesdeRequest(req), IdParam.parse(req.params).id));

  // Órdenes de servicio
  listarOrdenes = manejar(async (req) => ordenes.listar(await actorDesdeRequest(req), FiltroComercialDTO.parse(req.query)));
  aprobadasSinOrden = manejar(async (req) => ordenes.aprobadasSinOrden(await actorDesdeRequest(req)));
  crearOrden = manejar(async (req) => ordenes.crear(await actorDesdeRequest(req), CrearOrdenDTO.parse(req.body)), 201);
  obtenerOrden = manejar(async (req) => ordenes.obtener(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  programarOrden = manejar(async (req) =>
    ordenes.programar(await actorDesdeRequest(req), IdParam.parse(req.params).id, ProgramarOrdenDTO.parse(req.body)),
  );
  emitirOrden = manejar(async (req) =>
    ordenes.emitir(await actorDesdeRequest(req), IdParam.parse(req.params).id, EmitirOrdenDTO.parse(req.body ?? {}).aceptarConflictos),
  );
  reprogramarOrden = manejar(async (req) =>
    ordenes.reprogramar(await actorDesdeRequest(req), IdParam.parse(req.params).id, ReprogramarOrdenDTO.parse(req.body)),
  );
  suspenderOrden = manejar(async (req) => ordenes.suspender(await actorDesdeRequest(req), IdParam.parse(req.params).id, MotivoDTO.parse(req.body).motivo));
  reanudarOrden = manejar(async (req) => ordenes.reanudar(await actorDesdeRequest(req), IdParam.parse(req.params).id, MotivoDTO.parse(req.body).motivo));
  cancelarOrden = manejar(async (req) =>
    ordenes.cancelar(await actorDesdeRequest(req), IdParam.parse(req.params).id, CancelarOrdenDTO.parse(req.body)),
  );
  agregarRecurso = manejar(
    async (req) => ordenes.agregarRecurso(await actorDesdeRequest(req), IdParam.parse(req.params).id, RecursoOrdenDTO.parse(req.body)),
    201,
  );
  estadoRecurso = manejar(async (req) => {
    const { id, recursoId } = RecursoParam.parse(req.params);
    return ordenes.cambiarEstadoRecurso(await actorDesdeRequest(req), id, recursoId, EstadoRecursoDTO.parse(req.body));
  });
  verificarOrden = manejar(async (req) =>
    ordenes.verificar(await actorDesdeRequest(req), IdParam.parse(req.params).id, VerificarOrdenDTO.parse(req.body)),
  );
  entregarOrden = manejar(async (req) =>
    ordenes.registrarEntrega(await actorDesdeRequest(req), IdParam.parse(req.params).id, EntregaOrdenDTO.parse(cuerpo(req)), archivos(req)),
  );
  cerrarOrden = manejar(async (req) => ordenes.cerrar(await actorDesdeRequest(req), IdParam.parse(req.params).id));
  solicitarFacturacion = manejar(async (req) =>
    ordenes.solicitarFacturacion(
      await actorDesdeRequest(req),
      IdParam.parse(req.params).id,
      SolicitudFacturacionDTO.parse(req.body ?? {}).observaciones,
    ),
  );
  documentoOrden: RequestHandler = async (req, res, next) => {
    try {
      const actor = await actorDesdeRequest(req);
      const { tipo } = z.object({ tipo: z.enum(["interna", "cliente", "acta"]) }).parse(req.params);
      // La orden interna lleva datos reservados: solo para quien programa o verifica.
      if (tipo === "interna" && !(await actorTienePermiso(actor, "ordenes_servicio.programar", "ordenes_servicio.verificar"))) {
        res.status(403).json({ error: "No tiene permiso para la orden interna." });
        return;
      }
      enviarPdf(res, await ordenes.documento(actor, IdParam.parse(req.params).id, tipo.toUpperCase() as "INTERNA" | "CLIENTE" | "ACTA"));
    } catch (error) {
      next(error);
    }
  };
  listarFacturacion = manejar(async (req) =>
    ordenes.listarFacturacion(await actorDesdeRequest(req), z.object({ estado: z.string().optional() }).parse(req.query).estado),
  );
  registrarFactura = manejar(async (req) =>
    ordenes.registrarFactura(await actorDesdeRequest(req), IdParam.parse(req.params).id, RegistrarFacturaDTO.parse(req.body)),
  );

  panel = manejar(async (req) => panel.panel(await actorDesdeRequest(req), FiltroComercialDTO.parse(req.query), await verCostos(req)));

  /** Operarios y supervisores activos de la empresa (solo id y nombre) para los selectores. */
  personas = manejar(async (req) => {
    const actor = await actorDesdeRequest(req);
    const [operarios, supervisores] = await Promise.all([
      prisma.operario.findMany({
        where: { empresaId: actor.empresaId, usuario: { activo: true } },
        select: { id: true, funciones: true, usuario: { select: { nombre: true } }, conjuntos: { select: { nit: true } } },
        orderBy: { usuario: { nombre: "asc" } },
      }),
      prisma.supervisor.findMany({
        where: { empresaId: actor.empresaId, usuario: { activo: true } },
        select: { id: true, usuario: { select: { nombre: true } } },
        orderBy: { usuario: { nombre: "asc" } },
      }),
    ]);
    return {
      operarios: operarios.map((o) => ({ id: o.id, nombre: o.usuario.nombre, funciones: o.funciones, conjuntos: o.conjuntos.map((c) => c.nit) })),
      supervisores: supervisores.map((s) => ({ id: s.id, nombre: s.usuario.nombre })),
    };
  });
}

export { enlaces as enlacesCotizacion };
