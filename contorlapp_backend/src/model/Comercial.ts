// src/model/Comercial.ts
//
// Validación de entrada del módulo de cotizaciones y órdenes de servicio
// (docs/comercial.md).
import { z } from "zod";

const texto = (max: number) => z.string().trim().max(max);
const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
const dinero = z.coerce.number().finite().min(0).max(1e12);
const porcentaje = z.coerce.number().finite().min(0).max(100);

export const LineaNegocioDTO = z
  .object({
    codigo: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2,6}$/, "El código son 2 a 6 letras (ej. CI)."),
    nombre: texto(120).min(2),
    colorPrincipal: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().nullable(),
    colorAcento: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().nullable(),
    vigenciaDias: z.coerce.number().int().min(1).max(365).default(15),
    condicionesPorDefecto: textoOpcional(5000),
    requiereAutorizacionInterna: z.coerce.boolean().default(false),
    activo: z.coerce.boolean().default(true),
  })
  .strict();

export const EditarLineaNegocioDTO = LineaNegocioDTO.omit({ codigo: true }).partial().strict();

export const TratamientoTributarioDTO = z
  .object({
    codigo: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z][A-Z0-9_]{1,40}$/, "Código en mayúsculas, sin espacios."),
    nombre: texto(160).min(3),
    descripcion: textoOpcional(1000),
    modoAiu: z.enum(["NO_APLICA", "ADICIONADO", "INCLUIDO"]),
    administracionPct: porcentaje.default(0),
    imprevistosPct: porcentaje.default(0),
    utilidadPct: porcentaje.default(0),
    baseIva: z.enum(["NINGUNA", "AIU", "UTILIDAD", "SUBTOTAL", "SUBTOTAL_AIU"]),
    tarifaIvaPct: porcentaje.default(0),
    notaContable: textoOpcional(1000),
    activo: z.coerce.boolean().default(true),
  })
  .strict();

export const ConceptoCatalogoDTO = z
  .object({
    codigo: z.string().trim().toUpperCase().min(1).max(40),
    nombre: texto(200).min(2),
    descripcion: textoOpcional(2000),
    unidad: texto(30).min(1),
    precioReferencia: dinero,
    costoReferencia: dinero.optional().nullable(),
    lineaId: z.coerce.number().int().positive().optional().nullable(),
    tratamientoId: z.coerce.number().int().positive().optional().nullable(),
    activo: z.coerce.boolean().default(true),
  })
  .strict();

export const EditarConceptoCatalogoDTO = ConceptoCatalogoDTO.omit({ codigo: true }).partial().strict();

export const ClienteComercialDTO = z
  .object({
    tipo: z.enum(["PROPIEDAD_HORIZONTAL", "EMPRESA", "PERSONA_NATURAL"]),
    estado: z.enum(["PROSPECTO", "CLIENTE", "INACTIVO"]).default("PROSPECTO"),
    nombre: texto(200).min(2),
    tipoDocumento: z.enum(["NIT", "CC", "CE", "PASAPORTE", "PPT", "OTRO"]).optional().nullable(),
    documento: textoOpcional(40),
    correo: z.string().trim().email("Correo no válido").max(200).optional().nullable().or(z.literal("").transform(() => null)),
    telefono: textoOpcional(40),
    direccion: textoOpcional(300),
    ciudad: textoOpcional(120),
    contactoNombre: textoOpcional(160),
    contactoCargo: textoOpcional(120),
    observaciones: textoOpcional(2000),
    lineasNegocio: z.array(z.string().trim().toUpperCase().regex(/^[A-Z]{2,6}$/)).max(10).default([]),
    /** Crear aunque haya posibles duplicados (con justificación en observaciones). */
    ignorarDuplicados: z.coerce.boolean().optional(),
  })
  .strict();

export const EditarClienteComercialDTO = ClienteComercialDTO.omit({ ignorarDuplicados: true }).partial().strict();

export const SolicitudCotizacionDTO = z
  .object({
    clienteId: z.coerce.number().int().positive(),
    lineaCodigo: z.string().trim().toUpperCase().max(6).optional().nullable(),
    origen: z.enum(["ADMINISTRACION", "NOVEDAD", "INSPECCION", "RESIDENTE", "PARTICULAR", "CORRECTIVO", "TRABAJADOR", "OPORTUNIDAD", "PISCINA", "OTRO"]),
    origenId: z.coerce.number().int().positive().optional().nullable(),
    novedadId: z.coerce.number().int().positive().optional().nullable(),
    solicitante: texto(200).min(2),
    descripcion: texto(5000).min(3),
    ubicacion: textoOpcional(300),
    prioridad: z.coerce.number().int().min(1).max(3).default(2),
    responsableId: textoOpcional(40),
  })
  .strict();

export const ItemCotizacionDTO = z.object({
  conceptoId: z.coerce.number().int().positive().optional().nullable(),
  descripcion: texto(1000).min(1, "Cada concepto necesita descripción."),
  unidad: texto(30).min(1),
  cantidad: z.coerce.number().finite().positive("La cantidad debe ser mayor que cero."),
  precioUnitario: dinero,
  descuento: dinero.default(0),
  tratamientoId: z.coerce.number().int().positive("Cada concepto necesita su tratamiento tributario."),
});

export const CostoCotizacionDTO = z.object({
  categoria: z.enum(["MANO_OBRA", "MATERIALES", "HERRAMIENTAS", "EQUIPOS", "TRANSPORTE", "PROVEEDORES", "SUBCONTRATISTAS", "OTROS_DIRECTOS", "INDIRECTOS"]),
  descripcion: texto(300).min(1),
  cantidad: z.coerce.number().finite().positive(),
  costoUnitario: dinero,
  proveedorId: z.coerce.number().int().positive().optional().nullable(),
});

const contenidoVersion = {
  titulo: texto(300).min(3, "El título del servicio es obligatorio."),
  objeto: textoOpcional(5000),
  alcance: textoOpcional(20000),
  condiciones: textoOpcional(10000),
  inclusiones: textoOpcional(5000),
  exclusiones: textoOpcional(5000),
  formaPago: textoOpcional(2000),
  tiempoEjecucion: textoOpcional(500),
  garantia: textoOpcional(2000),
  observaciones: textoOpcional(5000),
  vigenciaDias: z.coerce.number().int().min(1).max(365).optional(),
  items: z.array(ItemCotizacionDTO).min(1, "La cotización necesita al menos un concepto.").max(200),
  costos: z.array(CostoCotizacionDTO).max(200).optional(),
};

export const CrearCotizacionDTO = z
  .object({
    lineaCodigo: z.string().trim().toUpperCase().regex(/^[A-Z]{2,6}$/),
    clienteId: z.coerce.number().int().positive(),
    solicitudId: z.coerce.number().int().positive().optional().nullable(),
    responsableId: textoOpcional(40),
    ...contenidoVersion,
  })
  .strict();

export const EditarCotizacionDTO = z
  .object({
    version: z.coerce.number().int().positive(),
    responsableId: textoOpcional(40),
    ...contenidoVersion,
  })
  .strict();

export const DuplicarCotizacionDTO = z
  .object({
    lineaCodigo: z.string().trim().toUpperCase().regex(/^[A-Z]{2,6}$/).optional(),
    clienteId: z.coerce.number().int().positive().optional(),
  })
  .strict();

export const MotivoDTO = z.object({ motivo: texto(2000).min(5, "El motivo es obligatorio.") }).strict();

export const EnvioCotizacionDTO = z
  .object({
    canal: z.enum(["CORREO", "WHATSAPP", "ENLACE", "PRESENCIAL", "OTRO"]),
    destinatario: texto(300).min(2),
    entregaConfirmada: z.coerce.boolean().default(false),
    observaciones: textoOpcional(2000),
  })
  .strict();

export const DecisionClienteDTO = z
  .object({
    decision: z.enum(["APROBADA", "RECHAZADA", "MODIFICACION_SOLICITADA"]),
    nombre: texto(200).min(3, "Nombre de quien responde."),
    identificacion: textoOpcional(60),
    cargo: textoOpcional(120),
    medio: texto(120).min(2, "Medio por el que respondió (correo, WhatsApp, documento firmado...)."),
    soporteReferencia: textoOpcional(500),
    observaciones: textoOpcional(2000),
    /** Confirmación expresa de que se recibió una respuesta válida del cliente. */
    confirmacion: z.coerce.boolean().refine((v) => v === true, "Confirme que recibió una respuesta válida del cliente."),
  })
  .strict();

export const DecisionPublicaDTO = z
  .object({
    decision: z.enum(["APROBADA", "RECHAZADA", "MODIFICACION_SOLICITADA"]),
    nombre: texto(200).min(3, "Escriba su nombre."),
    identificacion: textoOpcional(60),
    cargo: textoOpcional(120),
    observaciones: textoOpcional(2000),
    acepto: z.string().optional(),
  })
  .superRefine((d, ctx) => {
    if (d.decision === "APROBADA" && d.acepto !== "si") {
      ctx.addIssue({ code: "custom", message: "Para aprobar marque que acepta la cotización." });
    }
    if (d.decision !== "APROBADA" && !d.observaciones) {
      ctx.addIssue({ code: "custom", message: "Cuéntenos el motivo o lo que desea cambiar." });
    }
  });

export const CrearOrdenDTO = z
  .object({
    cotizacionId: z.coerce.number().int().positive(),
    direccionServicio: textoOpcional(300),
  })
  .strict();

const ActividadOrdenDTO = z
  .object({
    id: z.coerce.number().int().positive().optional(),
    descripcion: texto(1000).min(3),
    fechaInicio: z.coerce.date(),
    fechaFin: z.coerce.date(),
    duracionMinutos: z.coerce.number().int().min(5).max(24 * 60),
  })
  .refine((a) => a.fechaFin.getTime() > a.fechaInicio.getTime(), { message: "Cada actividad debe terminar después de empezar." });

const programacion = {
  fechaInicio: z.coerce.date(),
  fechaFin: z.coerce.date(),
  operariosIds: z.array(z.string().trim().min(1)).min(1, "Asigne al menos un trabajador.").max(30),
  responsableOperarioId: textoOpcional(40),
  supervisorId: textoOpcional(40),
  ubicacionId: z.coerce.number().int().positive().optional().nullable(),
  elementoId: z.coerce.number().int().positive().optional().nullable(),
  instruccionesSeguridad: textoOpcional(5000),
  evidenciasRequeridas: textoOpcional(2000),
  instruccionesAcceso: textoOpcional(2000),
  observaciones: textoOpcional(5000),
  actividades: z.array(ActividadOrdenDTO).min(1, "Defina al menos una actividad.").max(100),
};

export const ProgramarOrdenDTO = z
  .object({ version: z.coerce.number().int().positive(), ...programacion })
  .strict()
  .refine((d) => d.fechaFin.getTime() >= d.fechaInicio.getTime(), { message: "La fecha final no puede ser anterior a la inicial." });

export const ReprogramarOrdenDTO = z
  .object({
    version: z.coerce.number().int().positive(),
    motivo: texto(2000).min(5, "El motivo de la reprogramación es obligatorio."),
    notificadoCliente: z.coerce.boolean().default(false),
    ...programacion,
  })
  .strict()
  .refine((d) => d.fechaFin.getTime() >= d.fechaInicio.getTime(), { message: "La fecha final no puede ser anterior a la inicial." });

export const EmitirOrdenDTO = z.object({ aceptarConflictos: z.coerce.boolean().default(false) }).strict();

export const CancelarOrdenDTO = z
  .object({
    motivo: texto(2000).min(5, "El motivo de la cancelación es obligatorio."),
    costosIncurridos: dinero.optional().nullable(),
    notificadoCliente: z.coerce.boolean().default(false),
  })
  .strict();

export const RecursoOrdenDTO = z
  .object({
    tipo: z.enum(["MATERIAL", "HERRAMIENTA", "EQUIPO", "EPP", "SERVICIO_PROVEEDOR", "SUBCONTRATO"]),
    descripcion: texto(500).min(2),
    insumoId: z.coerce.number().int().positive().optional().nullable(),
    herramientaId: z.coerce.number().int().positive().optional().nullable(),
    cantidad: z.coerce.number().finite().positive(),
    unidad: texto(30).min(1),
    costoEstimado: dinero.optional().nullable(),
    proveedorId: z.coerce.number().int().positive().optional().nullable(),
    responsableId: textoOpcional(40),
    fechaRequerida: z.coerce.date().optional().nullable(),
    observaciones: textoOpcional(1000),
  })
  .strict();

export const EstadoRecursoDTO = z
  .object({
    estado: z.enum(["REQUERIDO", "RESERVADO", "ENTREGADO", "DEVUELTO", "CONSUMIDO", "FALTANTE", "CANCELADO"]),
    costoReal: dinero.optional().nullable(),
    observaciones: textoOpcional(1000),
  })
  .strict();

export const VerificarOrdenDTO = z
  .object({
    aprobado: z.coerce.boolean(),
    conceptoSupervision: texto(5000).min(10, "Describa la verificación realizada."),
    observaciones: textoOpcional(2000),
  })
  .strict();

export const EntregaOrdenDTO = z
  .object({
    aceptadaPorCliente: z.coerce.boolean(),
    nombreRecibe: textoOpcional(200),
    medioAceptacion: textoOpcional(120),
    observaciones: textoOpcional(2000),
  })
  .strict()
  .refine((d) => !d.aceptadaPorCliente || (!!d.nombreRecibe && !!d.medioAceptacion), {
    message: "Para registrar la aceptación indique quién recibe y por qué medio.",
  });

export const SolicitudFacturacionDTO = z.object({ observaciones: textoOpcional(2000) }).strict();

export const RegistrarFacturaDTO = z
  .object({
    numeroFacturaExterna: texto(60).min(1),
    sistemaExterno: texto(80).default("World Office"),
    fechaFactura: z.coerce.date(),
    observaciones: textoOpcional(2000),
  })
  .strict();

/** Costo unitario de un insumo del catálogo; null lo quita. */
export const CostoInsumoDTO = z
  .object({
    costoUnitario: dinero.nullable(),
    nota: textoOpcional(300),
  })
  .strict();

export const FiltroComercialDTO = z.object({
  estado: z.string().trim().min(1).optional(),
  lineaCodigo: z.string().trim().toUpperCase().optional(),
  clienteId: z.coerce.number().int().positive().optional(),
  responsableId: z.string().trim().min(1).optional(),
  buscar: z.string().trim().max(120).optional(),
  desde: z.coerce.date().optional(),
  hasta: z.coerce.date().optional(),
});
