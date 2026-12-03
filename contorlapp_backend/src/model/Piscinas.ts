// src/model/Piscinas.ts
//
// Validación de entrada del módulo Piscinas (docs/piscinas.md).
import { z } from "zod";

const numeroNoNegativo = z.coerce.number().finite().min(0);
const numeroPositivo = z.coerce.number().finite().positive();
const texto = (max: number) => z.string().trim().max(max);
const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const TIPOS_ESTANQUE = ["PISCINA", "PISCINA_INFANTIL", "JACUZZI", "CHAPOTEADERO", "OTRO"] as const;
export const FORMAS_ESTANQUE = ["RECTANGULAR", "CIRCULAR", "IRREGULAR"] as const;
export const ESTADOS_OPERATIVOS = [
  "HABILITADA",
  "EN_MANTENIMIENTO",
  "EN_TRATAMIENTO",
  "PENDIENTE_VERIFICACION",
  "RESTRINGIDA",
  "CERRADA_TEMPORALMENTE",
  "INACTIVA",
] as const;
export const CATEGORIAS_QUIMICAS = [
  "INCREMENTADOR_PH",
  "REDUCTOR_PH",
  "INCREMENTADOR_ALCALINIDAD",
  "DESINFECTANTE",
  "ALGICIDA",
  "CLARIFICANTE",
  "FLOCULANTE",
  "CORRECTOR_DUREZA",
  "ESTABILIZADOR",
  "OTRO",
] as const;

const ZonaDTO = z.object({
  nombre: texto(80).min(1),
  areaM2: numeroPositivo.optional().nullable(),
  profundidadPromedioM: numeroPositivo,
});

const camposFicha = {
  nombre: texto(120).min(1),
  tipo: z.enum(TIPOS_ESTANQUE),
  forma: z.enum(FORMAS_ESTANQUE),
  largoM: numeroPositivo.optional().nullable(),
  anchoM: numeroPositivo.optional().nullable(),
  diametroM: numeroPositivo.optional().nullable(),
  profundidadMinM: numeroPositivo.optional().nullable(),
  profundidadMaxM: numeroPositivo.optional().nullable(),
  profundidadPromedioM: numeroPositivo.optional().nullable(),
  zonas: z.array(ZonaDTO).max(20).optional(),
  revestimiento: textoOpcional(200),
  sistemaFiltracion: textoOpcional(300),
  bombas: textoOpcional(300),
  capacidadFiltracion: textoOpcional(200),
  sistemaDesinfeccion: textoOpcional(200),
  horarioFuncionamiento: textoOpcional(300),
  operariosIds: z.array(z.string().trim().min(1)).max(30).optional(),
  supervisorId: textoOpcional(40),
  observaciones: textoOpcional(2000),
};

function profundidadesCoherentes(d: { profundidadMinM?: number | null; profundidadMaxM?: number | null }) {
  return d.profundidadMinM == null || d.profundidadMaxM == null || d.profundidadMinM <= d.profundidadMaxM;
}

export const CrearPiscinaDTO = z
  .object({
    conjuntoId: texto(40).min(1),
    /** Ubicación existente del conjunto; si no viene, se usa (o crea) "Zona húmeda". */
    ubicacionId: z.coerce.number().int().positive().optional(),
    /** Elemento existente a convertir en piscina (en vez de crear uno nuevo). */
    elementoId: z.coerce.number().int().positive().optional(),
    ...camposFicha,
  })
  .strict()
  .refine(profundidadesCoherentes, { message: "La profundidad mínima no puede ser mayor que la máxima." });

export const EditarPiscinaDTO = z
  .object(camposFicha)
  .partial()
  .extend({
    version: z.coerce.number().int().positive(),
    motivo: textoOpcional(300),
  })
  .strict()
  .refine(profundidadesCoherentes, {
    message: "La profundidad mínima no puede ser mayor que la máxima.",
  });

export const ConfirmarVolumenDTO = z
  .object({
    volumenM3: numeroPositivo.max(100000),
    nota: texto(500).min(5, "Explique cómo se confirmó el volumen."),
  })
  .strict();

export const ConfigParametrosDTO = z
  .object({
    items: z
      .array(
        z.object({
          parametroId: z.coerce.number().int().positive(),
          frecuenciaHoras: z.coerce.number().int().min(1).max(24 * 31),
          obligatorio: z.boolean().default(true),
          activo: z.boolean().default(true),
        }),
      )
      .max(60),
  })
  .strict();

export const CambiarEstadoPiscinaDTO = z
  .object({
    estado: z.enum(ESTADOS_OPERATIVOS),
    motivo: texto(1000).min(5, "El motivo es obligatorio."),
    condicionesReapertura: textoOpcional(1000),
  })
  .strict();

export const CambiarActivoPiscinaDTO = z
  .object({ activo: z.boolean(), motivo: texto(500).min(5, "El motivo es obligatorio.") })
  .strict();

export const ParametroAguaDTO = z
  .object({
    codigo: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z][A-Z0-9_]{1,40}$/, "Código en mayúsculas, sin espacios (ej. CLORO_LIBRE)."),
    nombre: texto(120).min(1),
    unidad: texto(30).min(1),
    descripcion: textoOpcional(500),
    decimales: z.coerce.number().int().min(0).max(4).default(2),
    orden: z.coerce.number().int().min(0).max(10000).default(100),
    activo: z.boolean().default(true),
  })
  .strict();

export const EditarParametroAguaDTO = ParametroAguaDTO.omit({ codigo: true }).partial().strict();

const decimalOpcional = z.coerce.number().finite().optional().nullable();

export const RangoParametroDTO = z
  .object({
    tipoEstanque: z.enum(TIPOS_ESTANQUE).optional().nullable(),
    minimo: decimalOpcional,
    maximo: decimalOpcional,
    objetivo: decimalOpcional,
    criticoMinimo: decimalOpcional,
    criticoMaximo: decimalOpcional,
    fuente: texto(500).min(3, "Indique la norma o el protocolo que respalda el rango."),
    causasPosibles: textoOpcional(2000),
    accionesRecomendadas: textoOpcional(2000),
    restriccionesUso: textoOpcional(1000),
    requiereRevisionTecnica: z.boolean().default(false),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.minimo == null && d.maximo == null) {
      ctx.addIssue({ code: "custom", message: "Indique al menos el mínimo o el máximo." });
    }
    if (d.minimo != null && d.maximo != null && d.minimo > d.maximo) {
      ctx.addIssue({ code: "custom", message: "El mínimo no puede ser mayor que el máximo." });
    }
    if (d.criticoMinimo != null && d.minimo != null && d.criticoMinimo > d.minimo) {
      ctx.addIssue({ code: "custom", message: "El crítico mínimo debe ser menor o igual al mínimo." });
    }
    if (d.criticoMaximo != null && d.maximo != null && d.criticoMaximo < d.maximo) {
      ctx.addIssue({ code: "custom", message: "El crítico máximo debe ser mayor o igual al máximo." });
    }
    if (d.objetivo != null && ((d.minimo != null && d.objetivo < d.minimo) || (d.maximo != null && d.objetivo > d.maximo))) {
      ctx.addIssue({ code: "custom", message: "El objetivo debe estar dentro del rango." });
    }
  });

export const ResultadoMedicionDTO = z
  .object({
    parametroId: z.coerce.number().int().positive(),
    estadoDato: z.enum(["MEDIDO", "NO_MEDIDO", "INVALIDO"]),
    valor: z.coerce.number().finite().min(0, "Un resultado no puede ser negativo.").optional().nullable(),
  })
  .superRefine((d, ctx) => {
    if (d.estadoDato === "MEDIDO" && (d.valor === null || d.valor === undefined)) {
      ctx.addIssue({ code: "custom", message: "Un parámetro medido necesita su valor (cero es válido)." });
    }
  });

export const MedicionDTO = z
  .object({
    piscinaId: z.coerce.number().int().positive(),
    fechaHora: z.coerce.date().optional(),
    clienteMedicionId: z.string().trim().min(8).max(100).optional(),
    metodo: textoOpcional(120),
    equipo: textoOpcional(120),
    observaciones: textoOpcional(2000),
    estadoObservado: z.enum(ESTADOS_OPERATIVOS).optional().nullable(),
    sinConexion: z.coerce.boolean().optional(),
    /** Hora estimada con el reloj monotónico del celular (src/utils/horaSinConexion.ts). */
    horaEstimada: z.coerce.date().optional().nullable(),
    /** Hora del reloj del celular al enviar: mide cuánto está corrido. */
    horaDispositivoEnvio: z.string().max(40).optional().nullable(),
    resultados: z.array(ResultadoMedicionDTO).min(1, "Registre al menos un parámetro.").max(60),
  })
  .strict()
  .superRefine((d, ctx) => {
    const ids = d.resultados.map((r) => r.parametroId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", message: "Cada parámetro va una sola vez por medición." });
    }
  });

export const AnularMedicionDTO = z.object({ motivo: texto(500).min(5, "El motivo es obligatorio.") }).strict();

const FichaProductoQuimico = z
  .object({
    /** Insumo del catálogo de la empresa al que se le hace la ficha. */
    insumoId: z.coerce.number().int().positive().optional(),
    /** O el insumo nuevo que se crea en el catálogo (categoría Piscina) junto con la ficha. */
    insumoNuevo: z
      .object({
        nombre: texto(120).min(2, "Escriba el nombre del insumo."),
        unidad: texto(20).min(1, "Escriba la unidad del insumo (kg, L, galón...)."),
      })
      .strict()
      .optional(),
    categoria: z.enum(CATEGORIAS_QUIMICAS),
    fabricante: textoOpcional(200),
    principioActivo: textoOpcional(200),
    concentracion: textoOpcional(100),
    presentacion: textoOpcional(100),
    condicionesAplicacion: textoOpcional(2000),
    restricciones: textoOpcional(2000),
    tiempoEspera: textoOpcional(200),
    epp: z.array(texto(80).min(1)).max(20).default([]),
    fichaTecnicaUrl: textoOpcional(500),
    hojaSeguridadUrl: textoOpcional(500),
    activo: z.boolean().default(true),
  })
  .strict();

export const ProductoQuimicoDTO = FichaProductoQuimico.superRefine((d, ctx) => {
  if (!d.insumoId === !d.insumoNuevo) {
    ctx.addIssue({ code: "custom", message: "Elija un insumo del catálogo o escriba uno nuevo (solo una de las dos)." });
  }
});

export const EditarProductoQuimicoDTO = FichaProductoQuimico.omit({ insumoId: true, insumoNuevo: true }).partial().strict();

export const IncompatibilidadDTO = z
  .object({
    incompatibleConId: z.coerce.number().int().positive(),
    motivo: texto(500).min(3),
  })
  .strict();

export const FormulaDosificacionDTO = z
  .object({
    parametroId: z.coerce.number().int().positive(),
    direccion: z.enum(["SUBIR", "BAJAR"]),
    dosisReferencia: numeroPositivo,
    unidadDosis: texto(20).min(1),
    volumenReferenciaM3: numeroPositivo,
    cambioReferencia: numeroPositivo,
    dosisMaximaPorM3: numeroPositivo.optional().nullable(),
    condiciones: z
      .array(
        z.object({
          parametroCodigo: z.string().trim().toUpperCase().min(1).max(40),
          minimo: z.coerce.number().finite().optional().nullable(),
          maximo: z.coerce.number().finite().optional().nullable(),
        }),
      )
      .max(10)
      .default([]),
    requiereAprobacion: z.boolean().default(false),
    tiempoEsperaHoras: z.coerce.number().int().min(0).max(24 * 14).optional().nullable(),
    fuente: texto(500).min(3, "Indique la ficha técnica o el manual de donde sale la fórmula."),
  })
  .strict();

export const AprobarTratamientoDTO = z
  .object({
    cantidadAutorizada: numeroPositivo.optional(),
    observacion: textoOpcional(1000),
  })
  .strict();

export const VerificarTratamientoDTO = z
  .object({
    efectivo: z.boolean(),
    observacion: texto(1000).min(10, "Describa el criterio técnico de la verificación."),
  })
  .strict();

export const DescartarAlertaDTO = z.object({ motivo: texto(1000).min(5, "El motivo es obligatorio.") }).strict();

export const LaboratorioDTO = z
  .object({
    laboratorio: texto(200).min(2),
    tipo: z.enum(["FISICOQUIMICO", "MICROBIOLOGICO"]),
    fechaMuestra: z.coerce.date(),
    fechaResultado: z.coerce.date().optional().nullable(),
    resultados: z
      .array(
        z.object({
          parametro: texto(120).min(1),
          valor: texto(60),
          unidad: textoOpcional(30),
          rango: textoOpcional(120),
          cumple: z.boolean().optional().nullable(),
        }),
      )
      .max(60)
      .default([]),
    concepto: z.enum(["PENDIENTE", "FAVORABLE", "DESFAVORABLE"]),
    observaciones: textoOpcional(2000),
  })
  .strict();

export const RevisarLaboratorioDTO = z
  .object({
    concepto: z.enum(["PENDIENTE", "FAVORABLE", "DESFAVORABLE"]).optional(),
    observaciones: texto(2000).min(3),
  })
  .strict();

export const FRECUENCIAS_PREVENTIVAS = [
  "DIARIA",
  "SEMANAL",
  "QUINCENAL",
  "MENSUAL",
  "BIMESTRAL",
  "TRIMESTRAL",
  "SEMESTRAL",
  "ANUAL",
] as const;

export const PlantillaPreventivasDTO = z
  .object({
    actividades: z
      .array(
        z.object({
          descripcion: texto(300).min(3),
          frecuencia: z.enum(FRECUENCIAS_PREVENTIVAS),
          duracionMinutos: z.coerce.number().int().min(5).max(8 * 60),
          diaSemanaProgramado: z
            .enum(["LUNES", "MARTES", "MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO"])
            .optional()
            .nullable(),
        }),
      )
      .min(1)
      .max(40),
    operariosIds: z.array(z.string().trim().min(1)).max(20).optional(),
    supervisorId: textoOpcional(40),
  })
  .strict();

export const SolicitudQuimicosDTO = z
  .object({
    conjuntoId: texto(40).min(1),
    items: z
      .array(z.object({ insumoId: z.coerce.number().int().positive(), cantidad: numeroPositivo }))
      .min(1)
      .max(60),
  })
  .strict();

export const PeriodoDTO = z
  .object({
    desde: z.coerce.date().optional(),
    hasta: z.coerce.date().optional(),
    conjuntoId: z.string().trim().min(1).optional(),
    piscinaId: z.coerce.number().int().positive().optional(),
  })
  .refine((d) => !d.desde || !d.hasta || d.desde.getTime() <= d.hasta.getTime(), {
    message: "La fecha inicial no puede ser posterior a la final.",
  });
