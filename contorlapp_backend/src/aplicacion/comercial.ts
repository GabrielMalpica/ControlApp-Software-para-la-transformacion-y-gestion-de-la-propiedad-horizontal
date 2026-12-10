// src/aplicacion/comercial.ts
//
// Módulo 02 (Cotizaciones y órdenes de servicio) para el MCP: consultas y
// lotes de acciones que llaman a los mismos services que las rutas
// /comercial de la app (docs/comercial.md). Lo que el MCP no hace aquí:
// enlaces públicos (el token no debe pasar por el chat), PDFs y adjuntos.
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

import { actorTienePermiso } from "../controller/actorModulo";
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
  EntregaOrdenDTO,
  EnvioCotizacionDTO,
  EstadoRecursoDTO,
  FiltroComercialDTO,
  ItemCotizacionDTO,
  LineaNegocioDTO,
  ProgramarOrdenDTO,
  RecursoOrdenDTO,
  RegistrarFacturaDTO,
  ReprogramarOrdenDTO,
  SolicitudCotizacionDTO,
  TratamientoTributarioDTO,
  VerificarOrdenDTO,
} from "../model/Comercial";
import { ClienteComercialService } from "../services/comercial/ClienteComercialService";
import { ConfigComercialService } from "../services/comercial/ConfigComercialService";
import { CotizacionService } from "../services/comercial/CotizacionService";
import { OrdenServicioService } from "../services/comercial/OrdenServicioService";
import { PanelComercialService } from "../services/comercial/PanelComercialService";
import { CostoInsumoService } from "../services/insumos/CostoInsumoService";
import {
  actorDeContexto,
  aliasDeLote,
  ejecutarAcciones,
  idOAlias,
  previsualizarAcciones,
  type AccionDeLote,
  type CatalogoAcciones,
  type ContextoLoteAcciones,
} from "./accionesLote";
import { errorAplicacion, noEncontrado, type ContextoAccion } from "./contexto";
import { asegurarPermiso } from "./politicas";

/* --------------------------------- utilidades -------------------------------- */

const formatoPesos = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 2 });

const formatoFechaHora = new Intl.DateTimeFormat("es-CO", {
  timeZone: "America/Bogota",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** Fecha y hora en Colombia, igual en la previsualización y al confirmar. */
export function fechaHoraColombia(valor: unknown): string {
  const fecha = valor instanceof Date ? valor : new Date(String(valor ?? ""));
  return Number.isNaN(fecha.getTime()) ? String(valor ?? "—") : formatoFechaHora.format(fecha);
}

export function pesos(valor: unknown): string {
  const numero = Number(valor);
  return Number.isFinite(numero) ? formatoPesos.format(numero) : String(valor ?? "—");
}

function servicios(lote: ContextoLoteAcciones) {
  return {
    config: lote.servicio("config", (p) => new ConfigComercialService(p)),
    clientes: lote.servicio("clientes", (p) => new ClienteComercialService(p)),
    cotizaciones: lote.servicio("cotizaciones", (p) => new CotizacionService(p)),
    ordenes: lote.servicio("ordenes", (p) => new OrdenServicioService(p)),
    costos: lote.servicio("costos", (p) => new CostoInsumoService(p)),
  };
}

async function lineaPorCodigo(prisma: PrismaClient, empresaId: string, codigo: string) {
  const linea = await prisma.lineaNegocio.findFirst({
    where: { empresaId, codigo: codigo.trim().toUpperCase() },
    select: { id: true, codigo: true, nombre: true },
  });
  if (!linea) throw noEncontrado(`No existe la línea de negocio ${codigo}.`);
  return linea;
}

async function etiquetaCotizacion(prisma: PrismaClient, empresaId: string, id: number) {
  const c = await prisma.cotizacion.findFirst({
    where: { id, empresaId },
    select: { codigo: true, version: true, versionActual: true, estado: true, cliente: { select: { nombre: true } } },
  });
  if (!c) throw noEncontrado("Cotización no encontrada.");
  return { ...c, texto: `${c.codigo} (${c.cliente.nombre})` };
}

async function etiquetaOrden(prisma: PrismaClient, empresaId: string, id: number) {
  const o = await prisma.ordenServicio.findFirst({
    where: { id, empresaId },
    select: { codigo: true, version: true, estado: true, conjuntoId: true, cliente: { select: { nombre: true } } },
  });
  if (!o) throw noEncontrado("Orden de servicio no encontrada.");
  return { ...o, texto: `${o.codigo} (${o.cliente.nombre})` };
}

/** Lo que guardó el service: la vista de la cotización con su total actual. */
function totalDe(vista: unknown): string {
  const total = (vista as { actual?: { totales?: { total?: string } } })?.actual?.totales?.total;
  return total ? pesos(total) : "—";
}

async function verCostos(lote: ContextoLoteAcciones): Promise<boolean> {
  return actorTienePermiso(lote.actor, "cotizaciones.costos_ver");
}

/* ------------------------------ esquemas de acción ------------------------------ */
// Son los DTO de la app con dos cambios: los ids aceptan "@alias" de una
// acción anterior del lote, y nunca llevan ids de personas (responsable =
// quien autoriza la conexión; operarios y supervisores van por referencia en
// la herramienta MCP).

const accion = <T extends string>(nombre: T) => ({ accion: z.literal(nombre), alias: aliasDeLote });
const motivo = z.string().trim().min(5).max(2000);
const idCotizacion = { cotizacionId: idOAlias.describe("Id de la cotización o @alias.") };
const idOrden = { ordenId: idOAlias.describe("Id de la orden de servicio o @alias.") };

const ItemCotizacionMcp = ItemCotizacionDTO.extend({
  conceptoId: idOAlias.optional().nullable().describe("Concepto del catálogo (id o @alias); opcional."),
  tratamientoId: idOAlias.describe("Tratamiento tributario del concepto (id o @alias)."),
});
const contenidoCotizacionMcp = {
  items: z.array(ItemCotizacionMcp).min(1).max(200),
};

export const ESQUEMAS_CONFIG_COMERCIAL = [
  LineaNegocioDTO.extend(accion("crear_linea")),
  EditarLineaNegocioDTO.extend({ ...accion("editar_linea"), codigo: z.string().trim().toUpperCase().regex(/^[A-Z]{2,6}$/).describe("Código de la línea a editar.") }),
  TratamientoTributarioDTO.extend(accion("crear_tratamiento")),
  TratamientoTributarioDTO.extend({ ...accion("editar_tratamiento"), tratamientoId: idOAlias }),
  z.object({ ...accion("validar_tratamiento"), tratamientoId: idOAlias, nota: z.string().trim().max(1000).optional() }).strict(),
  ConceptoCatalogoDTO.omit({ lineaId: true, tratamientoId: true }).extend({
    ...accion("crear_concepto"),
    lineaCodigo: z.string().trim().toUpperCase().regex(/^[A-Z]{2,6}$/).optional().describe("Línea del concepto; sin ella sirve para todas."),
    tratamientoId: idOAlias.optional().describe("Tratamiento tributario por defecto (id o @alias)."),
  }),
  EditarConceptoCatalogoDTO.omit({ lineaId: true, tratamientoId: true }).extend({
    ...accion("editar_concepto"),
    conceptoId: idOAlias.optional(),
    codigo: z.string().trim().toUpperCase().min(1).max(40).optional().describe("Código del concepto a editar (o conceptoId)."),
    lineaCodigo: z.string().trim().toUpperCase().regex(/^[A-Z]{2,6}$/).nullable().optional(),
    tratamientoId: idOAlias.nullable().optional(),
  }),
  CostoInsumoDTO.extend({ ...accion("fijar_costo_insumo"), insumoId: z.number().int().positive() }),
  ClienteComercialDTO.extend(accion("crear_cliente")),
  EditarClienteComercialDTO.extend({ ...accion("editar_cliente"), clienteId: idOAlias }),
  z.object({ ...accion("cliente_de_conjunto"), conjuntoId: z.string().trim().min(1).max(40).describe("NIT del conjunto: crea (si falta) su ficha de cliente.") }).strict(),
] as const;

export const ESQUEMAS_COTIZACIONES = [
  SolicitudCotizacionDTO.omit({ responsableId: true, clienteId: true }).extend({ ...accion("crear_solicitud"), clienteId: idOAlias }),
  z.object({ ...accion("descartar_solicitud"), solicitudId: idOAlias, motivo }).strict(),
  CrearCotizacionDTO.omit({ responsableId: true, clienteId: true, solicitudId: true, items: true }).extend({
    ...accion("crear_cotizacion"),
    clienteId: idOAlias.optional().describe("Cliente (id o @alias). O usa conjuntoId."),
    conjuntoId: z.string().trim().min(1).max(40).optional().describe("NIT de un conjunto de la empresa como cliente."),
    solicitudId: idOAlias.optional(),
    ...contenidoCotizacionMcp,
  }),
  EditarCotizacionDTO.omit({ responsableId: true, version: true, items: true }).extend({
    ...accion("editar_cotizacion"),
    ...idCotizacion,
    version: z.number().int().positive().optional().describe("Versión de control que leíste; si falta se usa la actual."),
    ...contenidoCotizacionMcp,
  }),
  DuplicarCotizacionDTO.omit({ clienteId: true }).extend({ ...accion("duplicar_cotizacion"), ...idCotizacion, clienteId: idOAlias.optional() }),
  z.object({ ...accion("enviar_revision"), ...idCotizacion }).strict(),
  z.object({ ...accion("autorizar_cotizacion"), ...idCotizacion }).strict(),
  z.object({ ...accion("emitir_cotizacion"), ...idCotizacion }).strict(),
  EnvioCotizacionDTO.omit({ entregaConfirmada: true }).extend({ ...accion("registrar_envio"), ...idCotizacion }),
  DecisionClienteDTO.extend({ ...accion("registrar_decision"), ...idCotizacion }),
  z.object({ ...accion("nueva_version"), ...idCotizacion, motivo }).strict(),
  z.object({ ...accion("anular_cotizacion"), ...idCotizacion, motivo }).strict(),
] as const;

// Campos de la programación sin la versión de control (el DTO lleva una regla de fechas: no admite omit).
const { version: _versionProgramacion, ...camposProgramacion } = ProgramarOrdenDTO.shape;

export const ESQUEMAS_ORDENES = [
  CrearOrdenDTO.omit({ cotizacionId: true }).extend({ ...accion("crear_orden"), ...idCotizacion }),
  z
    .object({
      ...accion("programar_orden"),
      ...idOrden,
      version: z.number().int().positive().optional(),
      ...camposProgramacion,
    })
    .strict(),
  z.object({ ...accion("emitir_orden"), ...idOrden, aceptarConflictos: z.boolean().default(false) }).strict(),
  z
    .object({
      ...accion("reprogramar_orden"),
      ...idOrden,
      version: z.number().int().positive().optional(),
      motivo,
      notificadoCliente: z.boolean().default(false),
      ...camposProgramacion,
    })
    .strict(),
  z.object({ ...accion("suspender_orden"), ...idOrden, motivo }).strict(),
  z.object({ ...accion("reanudar_orden"), ...idOrden, motivo }).strict(),
  CancelarOrdenDTO.extend({ ...accion("cancelar_orden"), ...idOrden }),
  RecursoOrdenDTO.omit({ responsableId: true }).extend({ ...accion("agregar_recurso"), ...idOrden }),
  EstadoRecursoDTO.extend({ ...accion("estado_recurso"), ...idOrden, recursoId: idOAlias }),
  VerificarOrdenDTO.extend({ ...accion("verificar_orden"), ...idOrden }),
  EntregaOrdenDTO.extend({ ...accion("registrar_entrega"), ...idOrden }),
  z.object({ ...accion("cerrar_orden"), ...idOrden }).strict(),
  z.object({ ...accion("solicitar_facturacion"), ...idOrden, observaciones: z.string().trim().max(2000).optional() }).strict(),
  RegistrarFacturaDTO.extend({ ...accion("registrar_factura"), solicitudFacturacionId: idOAlias }),
] as const;

/* ------------------------------ acciones: configuración ------------------------------ */

const ACCIONES_CONFIG: CatalogoAcciones = {
  crear_linea: {
    titulo: "Crear línea de negocio",
    permisos: ["comercial.configurar"],
    ejecutar: async (lote, d) => {
      const dto = LineaNegocioDTO.parse(d);
      const linea = await servicios(lote).config.crearLinea(lote.actor, dto);
      return { id: linea.id, descripcion: `Crear la línea ${dto.codigo} "${dto.nombre}" (vigencia ${dto.vigenciaDias} días${dto.requiereAutorizacionInterna ? ", con revisión interna antes de emitir" : ""}).` };
    },
  },
  editar_linea: {
    titulo: "Editar línea de negocio",
    permisos: ["comercial.configurar"],
    ejecutar: async (lote, d) => {
      const { codigo, ...cambios } = d;
      const linea = await lineaPorCodigo(lote.prisma, lote.actor.empresaId, codigo);
      const dto = EditarLineaNegocioDTO.parse(cambios);
      await servicios(lote).config.editarLinea(lote.actor, linea.id, dto);
      return { id: linea.id, descripcion: `Editar la línea ${linea.codigo}: ${Object.keys(dto).join(", ") || "sin cambios"}.` };
    },
  },
  crear_tratamiento: {
    titulo: "Crear tratamiento tributario",
    permisos: ["comercial.configurar"],
    ejecutar: async (lote, d) => {
      const dto = TratamientoTributarioDTO.parse(d);
      const creado = await servicios(lote).config.crearTratamiento(lote.actor, dto);
      return {
        id: (creado as { id: number }).id,
        descripcion: `Crear el tratamiento ${dto.codigo} "${dto.nombre}" (AIU ${dto.modoAiu}, IVA ${dto.tarifaIvaPct} % sobre ${dto.baseIva}). Queda por validar por contabilidad.`,
      };
    },
  },
  editar_tratamiento: {
    titulo: "Editar tratamiento tributario",
    permisos: ["comercial.configurar"],
    ejecutar: async (lote, d) => {
      const { tratamientoId, ...resto } = d;
      const dto = TratamientoTributarioDTO.parse(resto);
      await servicios(lote).config.editarTratamiento(lote.actor, tratamientoId, dto);
      return { id: tratamientoId, descripcion: `Editar el tratamiento ${dto.codigo} (AIU ${dto.modoAiu}, IVA ${dto.tarifaIvaPct} %). Vuelve a quedar por validar.` };
    },
  },
  validar_tratamiento: {
    titulo: "Validar tratamiento tributario",
    permisos: ["comercial.configurar"],
    // Es la firma de contabilidad sobre una regla tributaria.
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const t = await servicios(lote).config.validarTratamientoContable(lote.actor, d.tratamientoId, d.nota ?? null);
      return { id: d.tratamientoId, descripcion: `Validar por contabilidad el tratamiento ${(t as { codigo?: string }).codigo ?? d.tratamientoId}.` };
    },
  },
  crear_concepto: {
    titulo: "Crear concepto del catálogo",
    permisos: ["comercial.configurar"],
    ejecutar: async (lote, d) => {
      const { lineaCodigo, ...resto } = d;
      const lineaId = lineaCodigo ? (await lineaPorCodigo(lote.prisma, lote.actor.empresaId, lineaCodigo)).id : null;
      const dto = ConceptoCatalogoDTO.parse({ ...resto, lineaId });
      const creado = await servicios(lote).config.crearConcepto(lote.actor, dto);
      return { id: creado.id, descripcion: `Crear el concepto ${dto.codigo} "${dto.nombre}" a ${pesos(dto.precioReferencia)} por ${dto.unidad}${lineaCodigo ? ` (línea ${lineaCodigo})` : ""}.` };
    },
  },
  editar_concepto: {
    titulo: "Editar concepto del catálogo",
    permisos: ["comercial.configurar"],
    ejecutar: async (lote, d) => {
      const { conceptoId, codigo, lineaCodigo, ...resto } = d;
      const concepto = await lote.prisma.conceptoCatalogo.findFirst({
        where: { empresaId: lote.actor.empresaId, ...(conceptoId ? { id: conceptoId } : { codigo: String(codigo ?? "").toUpperCase() }) },
        select: { id: true, codigo: true, precioReferencia: true },
      });
      if (!concepto) throw noEncontrado("Concepto no encontrado (indica conceptoId o su código).");
      const cambios: Record<string, unknown> = { ...resto };
      if (lineaCodigo !== undefined) cambios.lineaId = lineaCodigo ? (await lineaPorCodigo(lote.prisma, lote.actor.empresaId, lineaCodigo)).id : null;
      const dto = EditarConceptoCatalogoDTO.parse(cambios);
      await servicios(lote).config.editarConcepto(lote.actor, concepto.id, dto);
      const precio = dto.precioReferencia !== undefined ? ` (precio ${pesos(concepto.precioReferencia.toString())} → ${pesos(dto.precioReferencia)})` : "";
      return { id: concepto.id, descripcion: `Editar el concepto ${concepto.codigo}: ${Object.keys(dto).join(", ")}${precio}.` };
    },
  },
  fijar_costo_insumo: {
    titulo: "Fijar costo de insumo",
    permisos: ["cotizaciones.costos_ver"],
    ejecutar: async (lote, d) => {
      const { insumoId, ...resto } = d;
      const insumo = await lote.prisma.insumo.findFirst({ where: { id: insumoId, empresaId: lote.actor.empresaId }, select: { nombre: true, unidad: true } });
      if (!insumo) throw noEncontrado("Insumo no encontrado.");
      const dto = CostoInsumoDTO.parse(resto);
      await servicios(lote).costos.fijar(lote.actor, insumoId, dto);
      return {
        id: insumoId,
        descripcion: dto.costoUnitario == null ? `Quitar el costo de ${insumo.nombre}.` : `Costo de ${insumo.nombre}: ${pesos(dto.costoUnitario)} por ${insumo.unidad}.`,
      };
    },
  },
  crear_cliente: {
    titulo: "Crear cliente comercial",
    permisos: ["cotizaciones.crear"],
    ejecutar: async (lote, d) => {
      const dto = ClienteComercialDTO.parse(d);
      const cliente = await servicios(lote).clientes.crear(lote.actor, dto);
      return { id: cliente.id ?? undefined, descripcion: `Crear el ${dto.estado === "CLIENTE" ? "cliente" : "prospecto"} "${dto.nombre}" (${dto.tipo}).` };
    },
  },
  editar_cliente: {
    titulo: "Editar cliente comercial",
    permisos: ["cotizaciones.crear"],
    ejecutar: async (lote, d) => {
      const { clienteId, ...resto } = d;
      const dto = EditarClienteComercialDTO.parse(resto);
      const cliente = await servicios(lote).clientes.editar(lote.actor, clienteId, dto);
      return { id: clienteId, descripcion: `Editar el cliente "${cliente.nombre}": ${Object.keys(dto).join(", ")}.` };
    },
  },
  cliente_de_conjunto: {
    titulo: "Ficha de cliente de un conjunto",
    permisos: ["cotizaciones.crear"],
    ejecutar: async (lote, d) => {
      const cliente = await servicios(lote).clientes.fichaDeConjunto(lote.actor, d.conjuntoId);
      return { id: cliente.id ?? undefined, conjuntoId: d.conjuntoId, descripcion: `Usar el conjunto "${cliente.nombre}" como cliente.` };
    },
  },
};

/* ------------------------------ acciones: cotizaciones ------------------------------ */

const ACCIONES_COT: CatalogoAcciones = {
  crear_solicitud: {
    titulo: "Registrar solicitud de cotización",
    permisos: ["cotizaciones.crear"],
    ejecutar: async (lote, d) => {
      const dto = SolicitudCotizacionDTO.parse(d);
      const s = await servicios(lote).cotizaciones.crearSolicitud(lote.actor, dto, []);
      const cliente = await servicios(lote).clientes.obtener(lote.actor, dto.clienteId);
      return { id: (s as { id: number }).id, descripcion: `Registrar la solicitud de ${cliente.nombre}: "${dto.descripcion.slice(0, 120)}".` };
    },
  },
  descartar_solicitud: {
    titulo: "Descartar solicitud",
    permisos: ["cotizaciones.crear"],
    ejecutar: async (lote, d) => {
      // Por sus datos y no por el id: la solicitud puede ser del mismo lote.
      const s = await lote.prisma.solicitudCotizacion.findFirst({
        where: { id: d.solicitudId, empresaId: lote.actor.empresaId },
        select: { descripcion: true, cliente: { select: { nombre: true } } },
      });
      if (!s) throw noEncontrado("Solicitud de cotización no encontrada.");
      await servicios(lote).cotizaciones.descartarSolicitud(lote.actor, d.solicitudId, d.motivo);
      return { id: d.solicitudId, descripcion: `Descartar la solicitud de ${s.cliente.nombre}: "${s.descripcion.slice(0, 120)}".` };
    },
  },
  crear_cotizacion: {
    titulo: "Crear cotización",
    permisos: ["cotizaciones.crear"],
    ejecutar: async (lote, d) => {
      const { conjuntoId, clienteId, ...resto } = d;
      if (!clienteId && !conjuntoId) throw errorAplicacion(400, "Indica clienteId o conjuntoId.", "VALIDACION");
      const s = servicios(lote);
      const cliente = clienteId ? await s.clientes.obtener(lote.actor, clienteId) : await s.clientes.fichaDeConjunto(lote.actor, conjuntoId);
      const dto = CrearCotizacionDTO.parse({ ...resto, clienteId: cliente.id });
      const vista = await s.cotizaciones.crear(lote.actor, dto, await verCostos(lote));
      return {
        id: vista.id,
        conjuntoId: cliente.conjuntoId ?? null,
        descripcion: `Crear la cotización ${dto.lineaCodigo} "${dto.titulo}" para ${cliente.nombre}: ${dto.items.length} concepto(s), total ${totalDe(vista)} (borrador).`,
        resultado: { codigo: vista.codigo, estado: vista.estado, total: vista.actual.totales.total },
      };
    },
  },
  editar_cotizacion: {
    titulo: "Editar borrador de cotización",
    permisos: ["cotizaciones.crear"],
    ejecutar: async (lote, d) => {
      const { cotizacionId, version, ...resto } = d;
      const actual = await etiquetaCotizacion(lote.prisma, lote.actor.empresaId, cotizacionId);
      const dto = EditarCotizacionDTO.parse({ ...resto, version: version ?? actual.version });
      const vista = await servicios(lote).cotizaciones.editar(lote.actor, cotizacionId, dto, await verCostos(lote));
      return { id: cotizacionId, descripcion: `Editar el borrador de ${actual.texto}: total ${totalDe(vista)}.`, resultado: { total: vista.actual.totales.total } };
    },
  },
  duplicar_cotizacion: {
    titulo: "Duplicar cotización",
    permisos: ["cotizaciones.crear"],
    ejecutar: async (lote, d) => {
      const { cotizacionId, ...resto } = d;
      const origen = await etiquetaCotizacion(lote.prisma, lote.actor.empresaId, cotizacionId);
      const vista = await servicios(lote).cotizaciones.duplicar(lote.actor, cotizacionId, DuplicarCotizacionDTO.parse(resto), await verCostos(lote));
      return { id: vista.id, descripcion: `Duplicar ${origen.texto} como borrador nuevo (total ${totalDe(vista)}).`, resultado: { codigo: vista.codigo } };
    },
  },
  enviar_revision: {
    titulo: "Enviar cotización a revisión",
    permisos: ["cotizaciones.crear"],
    ejecutar: async (lote, d) => {
      const c = await etiquetaCotizacion(lote.prisma, lote.actor.empresaId, d.cotizacionId);
      await servicios(lote).cotizaciones.enviarARevision(lote.actor, d.cotizacionId);
      return { id: d.cotizacionId, descripcion: `Enviar ${c.texto} a revisión interna.` };
    },
  },
  autorizar_cotizacion: {
    titulo: "Autorizar cotización",
    permisos: ["cotizaciones.autorizar"],
    ejecutar: async (lote, d) => {
      const c = await etiquetaCotizacion(lote.prisma, lote.actor.empresaId, d.cotizacionId);
      await servicios(lote).cotizaciones.autorizar(lote.actor, d.cotizacionId);
      return { id: d.cotizacionId, descripcion: `Autorizar ${c.texto} (descuentos y revisión interna).` };
    },
  },
  emitir_cotizacion: {
    titulo: "Emitir cotización",
    permisos: ["cotizaciones.emitir"],
    ejecutar: async (lote, d) => {
      const c = await etiquetaCotizacion(lote.prisma, lote.actor.empresaId, d.cotizacionId);
      const vista = await servicios(lote).cotizaciones.emitir(lote.actor, d.cotizacionId);
      return {
        id: d.cotizacionId,
        descripcion: `Emitir ${c.texto} versión ${c.versionActual}: total ${totalDe(vista)}. La versión emitida ya no se puede modificar.`,
        resultado: { codigo: vista.codigo, estado: vista.estado, vence: vista.actual.fechaVencimiento },
      };
    },
  },
  registrar_envio: {
    titulo: "Registrar envío al cliente",
    permisos: ["cotizaciones.emitir"],
    ejecutar: async (lote, d) => {
      const { cotizacionId, ...resto } = d;
      const c = await etiquetaCotizacion(lote.prisma, lote.actor.empresaId, cotizacionId);
      // Sin evidencia adjunta la entrega nunca se marca confirmada (docs/comercial.md).
      const dto = EnvioCotizacionDTO.parse({ ...resto, entregaConfirmada: false });
      await servicios(lote).cotizaciones.registrarEnvio(lote.actor, cotizacionId, dto, []);
      return { id: cotizacionId, descripcion: `Registrar el envío de ${c.texto} por ${dto.canal} (entrega sin confirmar).` };
    },
  },
  registrar_decision: {
    titulo: "Registrar respuesta del cliente",
    permisos: ["cotizaciones.aprobacion_registrar"],
    // Aprobar o rechazar compromete a la empresa con el cliente.
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const { cotizacionId, ...resto } = d;
      const c = await etiquetaCotizacion(lote.prisma, lote.actor.empresaId, cotizacionId);
      const dto = DecisionClienteDTO.parse(resto);
      await servicios(lote).cotizaciones.registrarDecision(lote.actor, cotizacionId, dto, []);
      return { id: cotizacionId, descripcion: `Registrar que el cliente respondió ${dto.decision} a ${c.texto} (por ${dto.medio}).` };
    },
  },
  nueva_version: {
    titulo: "Nueva versión de cotización",
    permisos: ["cotizaciones.emitir"],
    ejecutar: async (lote, d) => {
      const c = await etiquetaCotizacion(lote.prisma, lote.actor.empresaId, d.cotizacionId);
      await servicios(lote).cotizaciones.nuevaVersion(lote.actor, d.cotizacionId, d.motivo, await verCostos(lote));
      return { id: d.cotizacionId, descripcion: `Abrir la versión ${c.versionActual + 1} de ${c.texto} (borrador).` };
    },
  },
  anular_cotizacion: {
    titulo: "Anular cotización",
    permisos: ["cotizaciones.emitir"],
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const c = await etiquetaCotizacion(lote.prisma, lote.actor.empresaId, d.cotizacionId);
      await servicios(lote).cotizaciones.anular(lote.actor, d.cotizacionId, d.motivo);
      return { id: d.cotizacionId, descripcion: `Anular ${c.texto}.` };
    },
  },
};

/* ------------------------------ acciones: órdenes ------------------------------ */

function programacionDe(d: Record<string, unknown>) {
  const n = Array.isArray(d.operariosIds) ? d.operariosIds.length : 0;
  const actividades = Array.isArray(d.actividades) ? d.actividades.length : 0;
  return `${n} trabajador(es), ${actividades} actividad(es), del ${fechaHoraColombia(d.fechaInicio)} al ${fechaHoraColombia(d.fechaFin)}`;
}

const ACCIONES_ORD: CatalogoAcciones = {
  crear_orden: {
    titulo: "Crear orden de servicio",
    permisos: ["ordenes_servicio.crear"],
    ejecutar: async (lote, d) => {
      const c = await etiquetaCotizacion(lote.prisma, lote.actor.empresaId, d.cotizacionId);
      const orden = await servicios(lote).ordenes.crear(lote.actor, CrearOrdenDTO.parse(d));
      return {
        id: orden.id,
        conjuntoId: orden.conjuntoId,
        descripcion: `Crear la orden de servicio de ${c.texto} (pendiente de programación).`,
        resultado: { codigo: orden.codigo, estado: orden.estado },
      };
    },
  },
  programar_orden: {
    titulo: "Programar orden",
    permisos: ["ordenes_servicio.programar"],
    ejecutar: async (lote, d) => {
      const { ordenId, version, ...resto } = d;
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, ordenId);
      const dto = ProgramarOrdenDTO.parse({ ...resto, version: version ?? o.version });
      await servicios(lote).ordenes.programar(lote.actor, ordenId, dto);
      return { id: ordenId, conjuntoId: o.conjuntoId, descripcion: `Programar ${o.texto}: ${programacionDe(resto)}.` };
    },
  },
  emitir_orden: {
    titulo: "Emitir orden (crea las tareas)",
    permisos: ["ordenes_servicio.programar"],
    // Aceptar cruces deja a un trabajador con dos trabajos a la vez.
    sensible: (d) => d.aceptarConflictos === true,
    ejecutar: async (lote, d) => {
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, d.ordenId);
      await servicios(lote).ordenes.emitir(lote.actor, d.ordenId, d.aceptarConflictos === true);
      return { id: d.ordenId, conjuntoId: o.conjuntoId, descripcion: `Emitir ${o.texto}: crea sus tareas en el cronograma${d.aceptarConflictos ? " aceptando cruces de horario" : ""}.` };
    },
  },
  reprogramar_orden: {
    titulo: "Reprogramar orden",
    permisos: ["ordenes_servicio.programar"],
    ejecutar: async (lote, d) => {
      const { ordenId, version, ...resto } = d;
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, ordenId);
      const dto = ReprogramarOrdenDTO.parse({ ...resto, version: version ?? o.version });
      await servicios(lote).ordenes.reprogramar(lote.actor, ordenId, dto);
      return { id: ordenId, conjuntoId: o.conjuntoId, descripcion: `Reprogramar ${o.texto}: ${programacionDe(resto)}.` };
    },
  },
  suspender_orden: {
    titulo: "Suspender orden",
    permisos: ["ordenes_servicio.programar"],
    ejecutar: async (lote, d) => {
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, d.ordenId);
      await servicios(lote).ordenes.suspender(lote.actor, d.ordenId, d.motivo);
      return { id: d.ordenId, conjuntoId: o.conjuntoId, descripcion: `Suspender ${o.texto}.` };
    },
  },
  reanudar_orden: {
    titulo: "Reanudar orden",
    permisos: ["ordenes_servicio.programar"],
    ejecutar: async (lote, d) => {
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, d.ordenId);
      await servicios(lote).ordenes.reanudar(lote.actor, d.ordenId, d.motivo);
      return { id: d.ordenId, conjuntoId: o.conjuntoId, descripcion: `Reanudar ${o.texto}.` };
    },
  },
  cancelar_orden: {
    titulo: "Cancelar orden",
    permisos: ["ordenes_servicio.cancelar"],
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const { ordenId, ...resto } = d;
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, ordenId);
      await servicios(lote).ordenes.cancelar(lote.actor, ordenId, CancelarOrdenDTO.parse(resto));
      return { id: ordenId, conjuntoId: o.conjuntoId, descripcion: `Cancelar ${o.texto} y sus tareas pendientes.` };
    },
  },
  agregar_recurso: {
    titulo: "Agregar recurso a la orden",
    permisos: ["ordenes_servicio.programar"],
    ejecutar: async (lote, d) => {
      const { ordenId, ...resto } = d;
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, ordenId);
      const dto = RecursoOrdenDTO.parse(resto);
      const recurso = await servicios(lote).ordenes.agregarRecurso(lote.actor, ordenId, dto);
      return { id: (recurso as { id: number }).id, conjuntoId: o.conjuntoId, descripcion: `Agregar a ${o.texto}: ${dto.cantidad} ${dto.unidad} de ${dto.descripcion} (${dto.tipo}).` };
    },
  },
  estado_recurso: {
    titulo: "Cambiar estado de un recurso",
    permisos: ["ordenes_servicio.programar"],
    ejecutar: async (lote, d) => {
      const { ordenId, recursoId, ...resto } = d;
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, ordenId);
      const dto = EstadoRecursoDTO.parse(resto);
      await servicios(lote).ordenes.cambiarEstadoRecurso(lote.actor, ordenId, recursoId, dto);
      return { id: recursoId, conjuntoId: o.conjuntoId, descripcion: `Recurso de ${o.texto} → ${dto.estado}.` };
    },
  },
  verificar_orden: {
    titulo: "Verificar ejecución de la orden",
    permisos: ["ordenes_servicio.verificar"],
    // Es el concepto de supervisión sobre lo ejecutado en campo.
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const { ordenId, ...resto } = d;
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, ordenId);
      const dto = VerificarOrdenDTO.parse(resto);
      await servicios(lote).ordenes.verificar(lote.actor, ordenId, dto);
      return { id: ordenId, conjuntoId: o.conjuntoId, descripcion: `Verificar ${o.texto}: ${dto.aprobado ? "aprobada" : "con observaciones"}.` };
    },
  },
  registrar_entrega: {
    titulo: "Registrar entrega al cliente",
    permisos: ["ordenes_servicio.verificar"],
    sensible: (d) => d.aceptadaPorCliente === true,
    ejecutar: async (lote, d) => {
      const { ordenId, ...resto } = d;
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, ordenId);
      const dto = EntregaOrdenDTO.parse(resto);
      await servicios(lote).ordenes.registrarEntrega(lote.actor, ordenId, dto, []);
      return { id: ordenId, conjuntoId: o.conjuntoId, descripcion: `Registrar la entrega de ${o.texto}${dto.aceptadaPorCliente ? ` aceptada por el cliente (${dto.medioAceptacion})` : " sin aceptación del cliente"}.` };
    },
  },
  cerrar_orden: {
    titulo: "Cerrar orden",
    permisos: ["ordenes_servicio.verificar"],
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, d.ordenId);
      await servicios(lote).ordenes.cerrar(lote.actor, d.ordenId);
      return { id: d.ordenId, conjuntoId: o.conjuntoId, descripcion: `Cerrar ${o.texto}.` };
    },
  },
  solicitar_facturacion: {
    titulo: "Solicitar facturación",
    permisos: ["ordenes_servicio.facturacion"],
    ejecutar: async (lote, d) => {
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, d.ordenId);
      const solicitud = await servicios(lote).ordenes.solicitarFacturacion(lote.actor, d.ordenId, d.observaciones ?? null);
      return { id: (solicitud as { id?: number })?.id, conjuntoId: o.conjuntoId, descripcion: `Solicitar a facturación la factura de ${o.texto} (no se genera ninguna factura aquí).` };
    },
  },
  registrar_factura: {
    titulo: "Registrar factura externa",
    permisos: ["ordenes_servicio.facturacion"],
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const { solicitudFacturacionId, ...resto } = d;
      const dto = RegistrarFacturaDTO.parse(resto);
      const solicitud = await lote.prisma.solicitudFacturacion.findUnique({ where: { id: solicitudFacturacionId }, select: { ordenId: true } });
      if (!solicitud) throw noEncontrado("Solicitud de facturación no encontrada.");
      const o = await etiquetaOrden(lote.prisma, lote.actor.empresaId, solicitud.ordenId);
      await servicios(lote).ordenes.registrarFactura(lote.actor, solicitudFacturacionId, dto);
      return { id: solicitudFacturacionId, conjuntoId: o.conjuntoId, descripcion: `Registrar la factura ${dto.numeroFacturaExterna} de ${dto.sistemaExterno} para ${o.texto}.` };
    },
  },
};

export const CATALOGOS_COMERCIAL = {
  configuracion: ACCIONES_CONFIG,
  cotizaciones: ACCIONES_COT,
  ordenes: ACCIONES_ORD,
} as const;

export type FamiliaComercial = keyof typeof CATALOGOS_COMERCIAL;

const NOMBRE_FAMILIA: Record<FamiliaComercial, string> = {
  configuracion: "Configuración comercial",
  cotizaciones: "Cotizaciones",
  ordenes: "Órdenes de servicio",
};

export function previsualizarComercial(prisma: PrismaClient, ctx: ContextoAccion, familia: FamiliaComercial, acciones: AccionDeLote[]) {
  return previsualizarAcciones(prisma, ctx, CATALOGOS_COMERCIAL[familia], acciones, NOMBRE_FAMILIA[familia]);
}

export function ejecutarComercial(prisma: PrismaClient, ctx: ContextoAccion, familia: FamiliaComercial, acciones: AccionDeLote[]) {
  return ejecutarAcciones(prisma, ctx, CATALOGOS_COMERCIAL[familia], acciones, NOMBRE_FAMILIA[familia]);
}

/* ---------------------------------- consultas ---------------------------------- */

export const CONSULTAS_COMERCIAL = [
  "guia",
  "panel",
  "lineas",
  "tratamientos",
  "catalogo",
  "clientes",
  "cliente",
  "solicitudes",
  "cotizaciones",
  "cotizacion",
  "ordenes",
  "orden",
  "aprobadas_sin_orden",
  "facturacion",
  "costos_insumos",
] as const;

export type ConsultaComercial = {
  que: (typeof CONSULTAS_COMERCIAL)[number];
  id?: number;
  estado?: string;
  lineaCodigo?: string;
  clienteId?: number;
  buscar?: string;
  desde?: string;
  hasta?: string;
  incluirInactivos?: boolean;
};

const PERMISOS_CONSULTA: Record<ConsultaComercial["que"], string[]> = {
  guia: ["cotizaciones.ver", "ordenes_servicio.ver", "comercial.configurar"],
  panel: ["cotizaciones.ver", "ordenes_servicio.ver"],
  lineas: ["cotizaciones.ver", "ordenes_servicio.ver"],
  tratamientos: ["cotizaciones.ver"],
  catalogo: ["cotizaciones.ver"],
  clientes: ["cotizaciones.ver"],
  cliente: ["cotizaciones.ver"],
  solicitudes: ["cotizaciones.ver"],
  cotizaciones: ["cotizaciones.ver"],
  cotizacion: ["cotizaciones.ver"],
  ordenes: ["ordenes_servicio.ver"],
  orden: ["ordenes_servicio.ver"],
  aprobadas_sin_orden: ["ordenes_servicio.crear"],
  facturacion: ["ordenes_servicio.facturacion"],
  costos_insumos: ["cotizaciones.costos_ver"],
};

/** Cómo se configura y opera el módulo, con lo que falta en esta empresa. */
async function guiaComercial(prisma: PrismaClient, ctx: ContextoAccion) {
  const empresaId = ctx.empresaId;
  const [lineas, tratamientos, porValidar, conceptos, clientes, borradores, sinOrden] = await Promise.all([
    prisma.lineaNegocio.count({ where: { empresaId, activo: true } }),
    prisma.tratamientoTributario.count({ where: { empresaId, activo: true } }),
    prisma.tratamientoTributario.count({ where: { empresaId, activo: true, validadoEn: null } }),
    prisma.conceptoCatalogo.count({ where: { empresaId, activo: true } }),
    prisma.clienteComercial.count({ where: { empresaId } }),
    prisma.cotizacion.count({ where: { empresaId, estado: { in: ["BORRADOR", "EN_REVISION", "REQUIERE_MODIFICACION"] } } }),
    prisma.cotizacion.count({ where: { empresaId, estado: "APROBADA", orden: { is: null } } }),
  ]);
  const pendientes: string[] = [];
  if (!lineas) pendientes.push("No hay líneas de negocio activas: crea al menos una (crear_linea, p. ej. CI, CH o CS).");
  if (!tratamientos) pendientes.push("No hay tratamientos tributarios: contabilidad define el AIU y el IVA (crear_tratamiento).");
  if (porValidar) pendientes.push(`${porValidar} tratamiento(s) tributario(s) sin validar: sin validación no se puede emitir (validar_tratamiento, requiere aprobación en ControlApp).`);
  if (!conceptos) pendientes.push("El catálogo de servicios está vacío: crea conceptos con precio de referencia (crear_concepto).");
  if (sinOrden) pendientes.push(`${sinOrden} cotización(es) aprobada(s) sin orden de servicio (crear_orden).`);
  return {
    estado: { lineasActivas: lineas, tratamientosActivos: tratamientos, tratamientosSinValidar: porValidar, conceptosActivos: conceptos, clientes, cotizacionesEnBorrador: borradores, aprobadasSinOrden: sinOrden },
    pendientes,
    flujo: [
      "1. Configuración (previsualizar_configuracion_comercial): líneas de negocio → tratamientos tributarios (los valida contabilidad) → conceptos del catálogo con precio → costos de insumos (opcional) → clientes (o cliente_de_conjunto para un conjunto).",
      "2. Cotizaciones (previsualizar_cotizaciones): solicitud (opcional) → crear_cotizacion (borrador, el servidor calcula AIU e IVA) → editar → enviar_revision/autorizar si hay descuentos o la línea lo exige → emitir_cotizacion (la versión queda congelada) → registrar_envio → registrar_decision (APROBADA, RECHAZADA o MODIFICACION_SOLICITADA). Un cambio después de emitir = nueva_version.",
      "3. Órdenes (previsualizar_ordenes_servicio): crear_orden (de una cotización APROBADA) → agregar_recurso → programar_orden (trabajadores por referencia op_/sup_ de listar_personal, actividades con fecha y hora) → emitir_orden (crea las tareas) → verificar_orden → registrar_entrega → cerrar_orden → solicitar_facturacion → registrar_factura (el número de la factura externa).",
    ],
    reglas: [
      "Nunca inventes precios, tarifas de IVA ni porcentajes de AIU: pídeselos al gerente o a contabilidad.",
      "Dinero en pesos: el servidor recalcula los totales; muestra al gerente el total del impacto antes de confirmar.",
      "En un mismo lote usa alias: una acción con \"alias\": \"cli1\" y las siguientes con \"clienteId\": \"@cli1\".",
      "Necesitan aprobación en ControlApp: validar tratamientos, registrar la respuesta del cliente, anular cotizaciones, cancelar, verificar o cerrar órdenes, entregas aceptadas, emitir aceptando cruces y registrar facturas.",
      "El enlace público para el cliente, los PDF y los adjuntos (soportes, evidencias) se manejan en ControlApp.",
    ],
  };
}

/**
 * `opciones.costos`: el canal puede ver costos y márgenes (por MCP, el scope
 * comercial:costos). Además hace falta el permiso cotizaciones.costos_ver.
 */
export async function consultarComercial(
  prisma: PrismaClient,
  ctx: ContextoAccion,
  q: ConsultaComercial,
  opciones: { costos: boolean } = { costos: false },
) {
  if (q.que === "costos_insumos" && !opciones.costos) {
    throw errorAplicacion(403, "Los costos de insumos necesitan el permiso \"Ver costos y márgenes\" de la conexión.", "DENEGADO");
  }
  await asegurarPermiso(prisma, ctx, ...PERMISOS_CONSULTA[q.que]);
  const actor = actorDeContexto(ctx);
  const costos = opciones.costos && (await actorTienePermiso(actor, "cotizaciones.costos_ver"));
  const requiereId = () => {
    if (!q.id) throw errorAplicacion(400, `Para "${q.que}" indica el id.`, "VALIDACION");
    return q.id;
  };
  const filtros = () =>
    FiltroComercialDTO.parse({
      estado: q.estado,
      lineaCodigo: q.lineaCodigo,
      clienteId: q.clienteId,
      buscar: q.buscar,
      desde: q.desde,
      hasta: q.hasta,
    });

  switch (q.que) {
    case "guia":
      return guiaComercial(prisma, ctx);
    case "panel":
      return new PanelComercialService(prisma).panel(actor, filtros(), costos);
    case "lineas":
      return new ConfigComercialService(prisma).listarLineas(actor);
    case "tratamientos":
      return new ConfigComercialService(prisma).listarTratamientos(actor);
    case "catalogo": {
      const lineaId = q.lineaCodigo ? (await lineaPorCodigo(prisma, ctx.empresaId, q.lineaCodigo)).id : undefined;
      return new ConfigComercialService(prisma).listarConceptos(actor, { lineaId, incluirInactivos: q.incluirInactivos });
    }
    case "clientes":
      return new ClienteComercialService(prisma).listar(actor, { buscar: q.buscar, estado: q.estado, incluirConjuntos: true });
    case "cliente":
      return new ClienteComercialService(prisma).obtener(actor, requiereId());
    case "solicitudes":
      return new CotizacionService(prisma).listarSolicitudes(actor, { estado: q.estado });
    case "cotizaciones":
      return new CotizacionService(prisma).listar(actor, filtros());
    case "cotizacion":
      return new CotizacionService(prisma).obtener(actor, requiereId(), costos);
    case "ordenes":
      return new OrdenServicioService(prisma).listar(actor, filtros());
    case "orden":
      return new OrdenServicioService(prisma).obtener(actor, requiereId());
    case "aprobadas_sin_orden":
      return new OrdenServicioService(prisma).aprobadasSinOrden(actor);
    case "facturacion":
      return new OrdenServicioService(prisma).listarFacturacion(actor, q.estado);
    case "costos_insumos":
      return new CostoInsumoService(prisma).listar(actor, q.buscar);
  }
}
