import { z } from "zod";
import {
  TipoFuncion,
  DiaSemana,
} from "@prisma/client";

import { camposFueraDeEdicionRapida, EditarUsuarioDTO } from "./Usuario";


/** Mismo tipo de ID que en Prisma: Int (misma FK que Usuario.id) */
export type OperarioId = number;

/** Constante que ya usabas en la clase */
export let LIMITE_SEMANAL_HORAS = 42 as const;

/** Dominio 1:1 con la tabla Operario (sin relaciones navegadas) */
export interface OperarioDominio {
  id: OperarioId;                 // FK a Usuario.id
  funciones: TipoFuncion[];       // enum[]
  cursoSalvamentoAcuatico: boolean;
  urlEvidenciaSalvamento?: string | null;
  cursoAlturas: boolean;
  urlEvidenciaAlturas?: string | null;
  examenIngreso: boolean;
  urlEvidenciaExamenIngreso?: string | null;
  fechaIngreso: Date;
  fechaSalida?: Date | null;
  fechaUltimasVacaciones?: Date | null;
  observaciones?: string | null;

  empresaId: string;
  disponibilidadPeriodos?: OperarioDisponibilidadPeriodoDominio[];
}

export interface OperarioDisponibilidadPeriodoDominio {
  id?: number;
  fechaInicio: Date;
  fechaFin?: Date | null;
  trabajaDomingo: boolean;
  diaDescanso?: DiaSemana | null;
  observaciones?: string | null;
}

/** Lo que puedes devolver públicamente */
export type OperarioPublico = OperarioDominio;

/* ===================== DTOs (Zod) ===================== */

/**
 * CrearOperarioDTO: solo campos propios de Operario.
 * OJO: La creación del Usuario (nombre, correo, etc.) va en su propio DTO/flow.
 */
export const CrearOperarioDTO = z.object({
  Id: z.string().min(1, "El id (cédula) del usuario es obligatorio"),
  funciones: z.array(z.nativeEnum(TipoFuncion)).nonempty(),
  cursoSalvamentoAcuatico: z.boolean(),
  urlEvidenciaSalvamento: z.string().url().optional(),
  cursoAlturas: z.boolean(),
  urlEvidenciaAlturas: z.string().url().optional(),
  examenIngreso: z.boolean(),
  urlEvidenciaExamenIngreso: z.string().url().optional(),
  fechaIngreso: z.coerce.date(),
  fechaSalida: z.coerce.date().optional(),
  fechaUltimasVacaciones: z.coerce.date().optional(),
  observaciones: z.string().optional(),
  disponibilidadPeriodos: z
    .array(
      z.object({
        fechaInicio: z.coerce.date(),
        fechaFin: z.coerce.date().optional().nullable(),
        trabajaDomingo: z.boolean().default(false),
        diaDescanso: z.nativeEnum(DiaSemana).optional().nullable(),
        observaciones: z.string().optional().nullable(),
      }),
    )
    .optional()
    .default([]),
});

/**
 * Edicion rapida (PATCH /gerente/operarios/:id). El servicio aplica nombre,
 * correo, funciones, cursos/examen, fechas de ingreso, retiro y vacaciones y
 * observaciones; un curso con soporte vigente en el expediente laboral no se
 * apaga aqui (409). Las urlEvidencia* heredadas se ignoran (el soporte va en
 * el expediente) y los periodos de disponibilidad van por la edicion completa.
 * La empresa, el rol, el estado y la contrasena se rechazan.
 */
export const EditarOperarioDTO = z.object({
  nombre: EditarUsuarioDTO.shape.nombre,
  correo: EditarUsuarioDTO.shape.correo,
  funciones: z.array(z.nativeEnum(TipoFuncion)).nonempty().optional(),
  cursoSalvamentoAcuatico: z.boolean().optional(),
  urlEvidenciaSalvamento: z.string().url().optional().nullable(),
  cursoAlturas: z.boolean().optional(),
  urlEvidenciaAlturas: z.string().url().optional().nullable(),
  examenIngreso: z.boolean().optional(),
  urlEvidenciaExamenIngreso: z.string().url().optional().nullable(),
  fechaIngreso: z.coerce.date().optional(),
  fechaSalida: z.coerce.date().optional().nullable(),
  fechaUltimasVacaciones: z.coerce.date().optional().nullable(),
  observaciones: z.string().optional().nullable(),
  disponibilidadPeriodos: z
    .array(
      z.object({
        id: z.number().int().positive().optional(),
        fechaInicio: z.coerce.date(),
        fechaFin: z.coerce.date().optional().nullable(),
        trabajaDomingo: z.boolean().default(false),
        diaDescanso: z.nativeEnum(DiaSemana).optional().nullable(),
        observaciones: z.string().optional().nullable(),
      }),
    )
    .optional(),
  ...camposFueraDeEdicionRapida,
});

/** Cierre en bloque de tareas abiertas (previo a un traslado de conjunto) */
export const CerrarTareasAbiertasDTO = z.object({
  resultado: z.enum(["COMPLETADA", "NO_COMPLETADA"]),
  observaciones: z.string().trim().max(500).optional(),
});

/** Traslado de un operario a otro conjunto (reemplaza sus conjuntos actuales) */
export const TrasladarOperarioDTO = z.object({
  conjuntoId: z.string().min(1, "El conjunto destino es obligatorio"),
});

/* ============== Select estándar para Prisma ============== */
/**
 * Úsalo en services para no traer relaciones ni campos extra.
 * (El shape coincide con OperarioPublico.)
 */
export const operarioPublicSelect = {
  id: true,
  funciones: true,
  cursoSalvamentoAcuatico: true,
  urlEvidenciaSalvamento: true,
  cursoAlturas: true,
  urlEvidenciaAlturas: true,
  examenIngreso: true,
  urlEvidenciaExamenIngreso: true,
  fechaIngreso: true,
  fechaSalida: true,
  fechaUltimasVacaciones: true,
  observaciones: true,
  empresaId: true,
  disponibilidadPeriodos: {
    select: {
      id: true,
      fechaInicio: true,
      fechaFin: true,
      trabajaDomingo: true,
      diaDescanso: true,
      observaciones: true,
    },
    orderBy: [{ fechaInicio: "desc" as const }],
  },
} as any;

/** Helper para castear el resultado del select a tu tipo público */
export function toOperarioPublico(row: any): OperarioPublico {
  return row as OperarioPublico;
}
