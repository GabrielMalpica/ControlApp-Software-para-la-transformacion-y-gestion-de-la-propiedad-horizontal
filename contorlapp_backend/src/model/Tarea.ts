// src/models/tarea.ts
import { z } from "zod";
import { EstadoTarea, TipoTarea, Frecuencia } from "@prisma/client";
import {
  elementoParentChainInclude,
  operarioResumenSelect,
  supervisorResumenSelect,
} from "../utils/elementoHierarchy";

export const InsumoUsadoItemDTO = z.object({
  insumoId: z.number().int().positive(),
  cantidad: z.coerce.number().positive(),
});

/** Planificación (JSON) */
export const InsumoPlanItemDTO = z.object({
  insumoId: z.number().int().positive(),
  consumoPorUnidad: z.coerce.number().min(0),
});
export const MaquinariaPlanItemDTO = z.object({
  maquinariaId: z.number().int().positive().optional(),
  tipo: z.string().min(1).optional(),
  cantidad: z.coerce.number().min(0).optional(),
});

/** Crear tarea (correctiva o preventiva ya instanciada) */
export const CrearTareaDTO = z
  .object({
    descripcion: z.string().min(3),

    fechaInicio: z.coerce.date(),
    // ✅ opcional (puede venir o no)
    fechaFin: z.coerce.date().optional(),

    // ✅ opcional (puede venir o no)
    duracionMinutos: z.coerce.number().int().min(1).optional(),
    duracionHoras: z.coerce.number().positive().optional(),

    prioridad: z.coerce.number().int().min(1).max(3).optional(),

    tipo: z.nativeEnum(TipoTarea).optional(),
    estado: z.nativeEnum(EstadoTarea).optional(),
    frecuencia: z.nativeEnum(Frecuencia).optional(),

    evidencias: z.array(z.string()).optional().default([]),
    insumosUsados: z.any().optional(),

    observaciones: z.string().optional(),
    observacionesRechazo: z.string().optional(),

    ubicacionId: z.coerce.number().int().positive(),
    elementoId: z.coerce.number().int().positive(),

    conjuntoId: z.string().min(1).nullable().optional(),
    supervisorId: z.string().min(1).nullable().optional(),

    operariosIds: z.array(z.string().min(1)).optional(),
    operarioId: z.string().min(1).optional(),

    // ✅ NUEVO: asignación de maquinaria/herramientas en creación
    maquinariaIds: z
      .array(z.coerce.number().int().positive())
      .optional()
      .default([]),

    herramientas: z
      .array(
        z.object({
          herramientaId: z.coerce.number().int().positive(),
          cantidad: z.coerce.number().positive().default(1),
        }),
      )
      .optional()
      .default([]),

    // Unidades físicas de herramienta (HerramientaItem) a reservar por código.
    herramientaItemIds: z
      .array(z.coerce.number().int().positive())
      .optional()
      .default([]),

    // Piscinas: al cerrarla se pide la toma de parámetros (solo en un lugar
    // que sea piscina o una zona con piscinas).
    requiereTomaParametros: z.boolean().optional(),
  })
  .superRefine((d, ctx) => {
    // ✅ debe existir al menos uno: fechaFin o duración
    const hasDur =
      (d.duracionMinutos != null && d.duracionMinutos >= 1) ||
      (d.duracionHoras != null && d.duracionHoras > 0);

    if (!d.fechaFin && !hasDur) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Debes enviar fechaFin o duracionMinutos o duracionHoras.",
        path: ["fechaFin"],
      });
      return;
    }

    // ✅ si vienen ambos (fechaFin y duración), validamos coherencia mínima
    if (d.fechaFin && hasDur) {
      const durMin =
        d.duracionMinutos ?? Math.round((d.duracionHoras ?? 0) * 60);

      const diffMin = Math.round(
        (d.fechaFin.getTime() - d.fechaInicio.getTime()) / 60000,
      );

      // tolerancia 1 min
      if (Math.abs(diffMin - durMin) > 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "fechaFin no coincide con la duración enviada (duracionMinutos/duracionHoras).",
          path: ["fechaFin"],
        });
      }
    }

    // ✅ fechaFin no puede ser antes de inicio
    if (d.fechaFin && d.fechaFin.getTime() <= d.fechaInicio.getTime()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "fechaFin debe ser posterior a fechaInicio.",
        path: ["fechaFin"],
      });
    }
  });

/** Editar tarea (parcial) */
export const EditarTareaDTO = z.object({
  descripcion: z.string().min(3).optional(),

  fechaInicio: z.coerce.date().optional(),
  fechaFin: z.coerce.date().optional(),

  duracionMinutos: z.number().int().min(1).optional(),
  duracionHoras: z.coerce.number().positive().optional(),

  prioridad: z.number().int().min(1).max(3).optional(),

  tipo: z.nativeEnum(TipoTarea).optional(),
  estado: z.nativeEnum(EstadoTarea).optional(),
  frecuencia: z.nativeEnum(Frecuencia).optional(),

  evidencias: z.array(z.string()).optional(),
  insumosUsados: z.any().optional(),

  observaciones: z.string().nullable().optional(),
  observacionesRechazo: z.string().nullable().optional(),

  ubicacionId: z.number().int().positive().optional(),
  elementoId: z.number().int().positive().optional(),

  conjuntoId: z.string().min(1).nullable().optional(),
  supervisorId: z.string().min(1).nullable().optional(),

  operariosIds: z.array(z.string().min(1)).optional(),
  operarioId: z.string().min(1).optional(),

  requiereTomaParametros: z.boolean().optional(),

  // Agenda de recursos: si al mover la tarea algún recurso reservado no está
  // libre, por defecto se rechaza (409 RECURSO_OCUPADO). Con true, el usuario
  // decide liberar esas reservas (quedan canceladas en el histórico).
  liberarRecursosOcupados: z.boolean().optional(),

  // Correctivas: preventivas que se reemplazan al alargarla, moverla o sumar
  // operarios (las ids salen de POST /gerente/tareas/reemplazo/impacto con
  // `tareaId`). Quedan NO_COMPLETADA en la misma transacción.
  reemplazarIds: z.array(z.number().int().positive()).optional(),
  motivoReemplazo: z
    .string()
    .trim()
    .min(3, "El motivo del reemplazo debe tener al menos 3 caracteres.")
    .max(500)
    .optional(),
});

/** Booleano de query string ("true"/"false"/"1"/"0"); también acepta un booleano real. */
const BooleanoQueryDTO = z.union([
  z.boolean(),
  z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1"),
]);

/**
 * Filtros para listar/consultar tareas. Llegan por query string (todo es
 * texto), así que los números y el booleano se convierten aquí.
 */
export const FiltroTareaDTO = z.object({
  conjuntoId: z.string().optional(),
  supervisorId: z.string().optional(),
  operarioId: z.string().optional(),
  ubicacionId: z.coerce.number().int().optional(),
  elementoId: z.coerce.number().int().optional(),

  tipo: z.nativeEnum(TipoTarea).optional(),
  frecuencia: z.nativeEnum(Frecuencia).optional(),
  estado: z.nativeEnum(EstadoTarea).optional(),
  borrador: BooleanoQueryDTO.optional(),

  periodoAnio: z.coerce.number().int().optional(),
  periodoMes: z.coerce.number().int().min(1).max(12).optional(),

  grupoPlanId: z.string().uuid().optional(),

  fechaInicio: z.coerce.date().optional(),
  fechaFin: z.coerce.date().optional(),
});

/** Iniciar tarea (track operario y timestamp real) */
export const IniciarTareaDTO = z.object({
  fechaIniciarTarea: z.coerce.date().default(() => new Date()),
});

/** Finalizar tarea (track operario y timestamp real) */
export const FinalizarTareaDTO = z.object({
  fechaFinalizarTarea: z.coerce.date().default(() => new Date()),
});

/** Verificar tarea por supervisor/empresa */
export const VerificarTareaDTO = z.object({
  supervisorId: z.number().int().optional(), // si aplica verificación por supervisor
  fechaVerificacion: z.coerce.date().default(() => new Date()),
});

/** Aprobar tarea por empresa (usa relación empresaAprobada) */
export const AprobarTareaEmpresaDTO = z.object({
  empresaAprobadaId: z.number().int().positive(),
});

/** Rechazar tarea por empresa (usa relación empresaRechazada) */
export const RechazarTareaEmpresaDTO = z.object({
  empresaRechazadaId: z.number().int().positive(),
  observacionesRechazo: z.string().min(3).optional(),
});

/** Agregar evidencias (anexos) */
export const AgregarEvidenciasDTO = z.object({
  evidencias: z.array(z.string()).min(1),
});

/** Registrar insumos usados (JSON real) */
export const RegistrarInsumosUsadosDTO = z.object({
  insumosUsados: z.array(InsumoUsadoItemDTO).min(1),
});

/** Corregir el cierre de una tarea ya cerrada (evidencias/insumos/observaciones) */
export const CorregirCierreDTO = z.object({
  motivo: z.string().trim().min(3, "Debes indicar el motivo de la corrección."),
  evidenciasEliminar: z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (!raw || !raw.trim()) return [] as string[];
      try {
        const parsed = JSON.parse(raw);
        return z.array(z.string()).parse(parsed);
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'evidenciasEliminar debe ser JSON válido: ["url1","url2"]',
        });
        return z.NEVER;
      }
    }),
  insumosUsados: z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw == null) return undefined;
      if (!raw.trim()) return [] as z.infer<typeof InsumoUsadoItemDTO>[];
      try {
        const parsed = JSON.parse(raw);
        return z.array(InsumoUsadoItemDTO).parse(parsed);
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "insumosUsados debe ser un JSON válido: [{insumoId, cantidad}]",
        });
        return z.NEVER;
      }
    }),
  observaciones: z.string().optional(),
  evidenciasCaptura: z.string().optional(), // JSON: [{tomadaEn, latitud, longitud} | null]
});

/* ===================== SELECT BASE PARA PRISMA ===================== */
export const tareaPublicSelect = {
  id: true,
  descripcion: true,
  fechaInicio: true,
  fechaFin: true,
  fechaFinalizarTarea: true,

  duracionMinutos: true,
  prioridad: true,

  estado: true,
  evidencias: true,
  insumosUsados: true,
  observaciones: true,
  observacionesRechazo: true,
  tipo: true,
  frecuencia: true,
  conjuntoId: true,
  supervisorId: true,
  ubicacionId: true,
  elementoId: true,
  finalizadaPorRol: true,
  requiereTomaParametros: true,

  conjunto: { select: { nit: true, nombre: true } },
  ubicacion: { select: { id: true, nombre: true } },
  elemento: { select: { id: true, nombre: true, ...elementoParentChainInclude } },
  operarios: { select: operarioResumenSelect },
  supervisor: { select: supervisorResumenSelect },
} as const;

/** Helper para castear el resultado Prisma */
export type TareaPublica = {
  [K in keyof typeof tareaPublicSelect]: any;
} & { conjuntoNombre?: string | null };

/**
 * Castea el resultado Prisma y agrega `conjuntoNombre` plano: el resto de
 * relaciones (ubicacion/elemento/supervisor) ya las resuelve el front desde
 * el objeto anidado, pero `conjuntoNombre` no tiene ese fallback en
 * `TareaModel.fromJson`.
 */
export function toTareaPublica<
  T extends Record<keyof typeof tareaPublicSelect, any>,
>(row: T): TareaPublica {
  return {
    ...(row as unknown as TareaPublica),
    conjuntoNombre: row.conjunto?.nombre ?? null,
  };
}
