// src/model/ExpedienteLaboral.ts
//
// Expediente laboral (docs/expediente-laboral.md): catálogo base de tipos de
// documento, relación de los tipos "de sistema" con los datos que ya existen
// (interruptores del operario y afiliaciones de la hoja de vida) y DTOs.
import { CategoriaDocumentoLaboral, Rol, TipoFuncion } from "@prisma/client";
import { z } from "zod";

/** Roles que tienen expediente laboral. Administrador (cliente) y residente no. */
export const ROLES_CON_EXPEDIENTE = [
  Rol.gerente,
  Rol.jefe_operaciones,
  Rol.supervisor,
  Rol.operario,
] as const satisfies readonly Rol[];

export function rolTieneExpediente(rol: string | null | undefined): boolean {
  return (ROLES_CON_EXPEDIENTE as readonly string[]).includes(String(rol ?? "").trim().toLowerCase());
}

export const CodigoDocumentoSistema = {
  CONTRATO_LABORAL: "CONTRATO_LABORAL",
  OTROSI: "OTROSI",
  TERMINACION_CONTRATO: "TERMINACION_CONTRATO",
  DOCUMENTO_IDENTIDAD: "DOCUMENTO_IDENTIDAD",
  HOJA_VIDA: "HOJA_VIDA",
  CERT_EPS: "CERT_EPS",
  CERT_ARL: "CERT_ARL",
  CERT_PENSION: "CERT_PENSION",
  CERT_CAJA: "CERT_CAJA",
  EXAMEN_INGRESO: "EXAMEN_INGRESO",
  CURSO_SALVAMENTO_ACUATICO: "CURSO_SALVAMENTO_ACUATICO",
  CURSO_ALTURAS: "CURSO_ALTURAS",
  CERT_LABORAL: "CERT_LABORAL",
  CERT_ACADEMICO: "CERT_ACADEMICO",
  OTRO: "OTRO",
} as const;

export type InterruptorOperario = "cursoSalvamentoAcuatico" | "cursoAlturas" | "examenIngreso";

/**
 * Tipos cuyo soporte vigente enciende un interruptor del operario (y que con
 * el interruptor encendido y sin archivo quedan "pendiente de soporte").
 */
export const INTERRUPTOR_POR_CODIGO: Readonly<Record<string, InterruptorOperario>> = {
  [CodigoDocumentoSistema.CURSO_SALVAMENTO_ACUATICO]: "cursoSalvamentoAcuatico",
  [CodigoDocumentoSistema.CURSO_ALTURAS]: "cursoAlturas",
  [CodigoDocumentoSistema.EXAMEN_INGRESO]: "examenIngreso",
};

export type CampoAfiliacion = "eps" | "arl" | "fondoPensiones" | "cajaCompensacion";

/**
 * Certificados de afiliación: si la entidad cambia en la hoja de vida y hay
 * un certificado vigente, queda "por actualizar". La entidad actual se lee de
 * Usuario (no se copia en el documento).
 */
export const AFILIACION_POR_CODIGO: Readonly<Record<string, { campo: CampoAfiliacion; etiqueta: string }>> = {
  [CodigoDocumentoSistema.CERT_EPS]: { campo: "eps", etiqueta: "la EPS" },
  [CodigoDocumentoSistema.CERT_ARL]: { campo: "arl", etiqueta: "la ARL" },
  [CodigoDocumentoSistema.CERT_PENSION]: { campo: "fondoPensiones", etiqueta: "el fondo de pensiones" },
  [CodigoDocumentoSistema.CERT_CAJA]: { campo: "cajaCompensacion", etiqueta: "la caja de compensación" },
};

export type TipoBase = {
  codigo: string;
  nombre: string;
  categoria: CategoriaDocumentoLaboral;
  descripcion: string;
  permiteVarios?: boolean;
  manejaVencimiento?: boolean;
  diasAvisoVencimiento?: number;
  requeridoParaRoles?: Rol[];
  requeridoParaFunciones?: TipoFuncion[];
  sistema?: boolean;
};

const CONTRATADOS: Rol[] = [Rol.operario, Rol.supervisor, Rol.jefe_operaciones];
const INTERNOS: Rol[] = [...ROLES_CON_EXPEDIENTE];

/**
 * Catálogo con que arranca cada empresa. Todo se puede editar después
 * (obligatorios, vencimientos, avisos); los de sistema no cambian de categoría.
 * Por la Resolución 2346 de 2007 el empleador recibe el certificado de
 * aptitud del examen, no la historia clínica.
 */
export const CATALOGO_BASE: readonly TipoBase[] = [
  {
    codigo: CodigoDocumentoSistema.CONTRATO_LABORAL,
    nombre: "Contrato laboral firmado",
    categoria: CategoriaDocumentoLaboral.CONTRATACION,
    descripcion: "Contrato de trabajo firmado por ambas partes.",
    requeridoParaRoles: CONTRATADOS,
  },
  {
    codigo: CodigoDocumentoSistema.OTROSI,
    nombre: "Otrosí o modificación del contrato",
    categoria: CategoriaDocumentoLaboral.CONTRATACION,
    descripcion: "Cambios de cargo, salario, jornada o duración del contrato.",
    permiteVarios: true,
  },
  {
    codigo: CodigoDocumentoSistema.DOCUMENTO_IDENTIDAD,
    nombre: "Documento de identidad",
    categoria: CategoriaDocumentoLaboral.IDENTIFICACION_HOJA_VIDA,
    descripcion: "Cédula por ambas caras (puede ir en un solo PDF).",
    requeridoParaRoles: INTERNOS,
  },
  {
    codigo: CodigoDocumentoSistema.HOJA_VIDA,
    nombre: "Hoja de vida",
    categoria: CategoriaDocumentoLaboral.IDENTIFICACION_HOJA_VIDA,
    descripcion: "Hoja de vida entregada al ingresar.",
    requeridoParaRoles: INTERNOS,
  },
  {
    codigo: CodigoDocumentoSistema.CERT_EPS,
    nombre: "Certificado de afiliación a EPS",
    categoria: CategoriaDocumentoLaboral.SEGURIDAD_SOCIAL,
    descripcion: "Debe corresponder a la EPS registrada en la hoja de vida.",
    requeridoParaRoles: INTERNOS,
    sistema: true,
  },
  {
    codigo: CodigoDocumentoSistema.CERT_ARL,
    nombre: "Certificado de afiliación a ARL",
    categoria: CategoriaDocumentoLaboral.SEGURIDAD_SOCIAL,
    descripcion: "Debe corresponder a la ARL registrada en la hoja de vida.",
    requeridoParaRoles: INTERNOS,
    sistema: true,
  },
  {
    codigo: CodigoDocumentoSistema.CERT_PENSION,
    nombre: "Certificado de afiliación a fondo de pensiones",
    categoria: CategoriaDocumentoLaboral.SEGURIDAD_SOCIAL,
    descripcion: "Debe corresponder al fondo registrado en la hoja de vida.",
    requeridoParaRoles: INTERNOS,
    sistema: true,
  },
  {
    codigo: CodigoDocumentoSistema.CERT_CAJA,
    nombre: "Certificado de afiliación a caja de compensación",
    categoria: CategoriaDocumentoLaboral.SEGURIDAD_SOCIAL,
    descripcion: "Debe corresponder a la caja registrada en la hoja de vida.",
    requeridoParaRoles: INTERNOS,
    sistema: true,
  },
  {
    codigo: CodigoDocumentoSistema.EXAMEN_INGRESO,
    nombre: "Certificado de aptitud del examen de ingreso",
    categoria: CategoriaDocumentoLaboral.SALUD_OCUPACIONAL,
    descripcion: "Solo el certificado de aptitud; la historia clínica no se recibe ni se guarda.",
    requeridoParaRoles: [Rol.operario],
    sistema: true,
  },
  {
    codigo: CodigoDocumentoSistema.CURSO_SALVAMENTO_ACUATICO,
    nombre: "Curso de salvamento acuático",
    categoria: CategoriaDocumentoLaboral.FORMACION_CERTIFICACIONES,
    descripcion: "Certificado vigente del curso de salvamento acuático.",
    manejaVencimiento: true,
    diasAvisoVencimiento: 30,
    requeridoParaFunciones: [TipoFuncion.SALVAVIDAS],
    sistema: true,
  },
  {
    codigo: CodigoDocumentoSistema.CURSO_ALTURAS,
    nombre: "Curso de trabajo en alturas",
    categoria: CategoriaDocumentoLaboral.FORMACION_CERTIFICACIONES,
    descripcion: "Certificado vigente del curso de trabajo seguro en alturas.",
    manejaVencimiento: true,
    diasAvisoVencimiento: 30,
    sistema: true,
  },
  {
    codigo: CodigoDocumentoSistema.CERT_LABORAL,
    nombre: "Certificación laboral",
    categoria: CategoriaDocumentoLaboral.FORMACION_CERTIFICACIONES,
    descripcion: "Certificaciones de empleos anteriores.",
    permiteVarios: true,
  },
  {
    codigo: CodigoDocumentoSistema.CERT_ACADEMICO,
    nombre: "Certificado académico",
    categoria: CategoriaDocumentoLaboral.FORMACION_CERTIFICACIONES,
    descripcion: "Diplomas, actas de grado y cursos.",
    permiteVarios: true,
  },
  {
    codigo: CodigoDocumentoSistema.TERMINACION_CONTRATO,
    nombre: "Terminación o liquidación del contrato",
    categoria: CategoriaDocumentoLaboral.RETIRO,
    descripcion: "Carta de terminación, liquidación y paz y salvo. Se exige solo a personas retiradas.",
    permiteVarios: true,
    requeridoParaRoles: CONTRATADOS,
  },
  {
    codigo: CodigoDocumentoSistema.OTRO,
    nombre: "Otro documento",
    categoria: CategoriaDocumentoLaboral.OTROS,
    descripcion: "Cualquier soporte que no tenga un tipo propio.",
    permiteVarios: true,
  },
];

export const ETIQUETA_CATEGORIA: Readonly<Record<CategoriaDocumentoLaboral, string>> = {
  [CategoriaDocumentoLaboral.CONTRATACION]: "Contratación",
  [CategoriaDocumentoLaboral.SEGURIDAD_SOCIAL]: "Seguridad social",
  [CategoriaDocumentoLaboral.IDENTIFICACION_HOJA_VIDA]: "Identificación y hoja de vida",
  [CategoriaDocumentoLaboral.FORMACION_CERTIFICACIONES]: "Formación y certificaciones",
  [CategoriaDocumentoLaboral.SALUD_OCUPACIONAL]: "Salud ocupacional",
  [CategoriaDocumentoLaboral.RETIRO]: "Retiro",
  [CategoriaDocumentoLaboral.OTROS]: "Otros",
};

/* ===================== DTOs ===================== */

/** Fecha sin hora "AAAA-MM-DD" (día puro, se guarda como DATE). */
const fechaDia = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Usa el formato AAAA-MM-DD.")
  .transform((valor, ctx) => {
    const [y, m, d] = valor.split("-").map(Number);
    const fecha = new Date(Date.UTC(y, m - 1, d));
    if (fecha.getUTCFullYear() !== y || fecha.getUTCMonth() !== m - 1 || fecha.getUTCDate() !== d) {
      ctx.addIssue({ code: "custom", message: "La fecha no existe." });
      return z.NEVER;
    }
    return fecha;
  });

/** Campo de formulario: "" o ausente = no viene; "null" = borrar. */
const fechaFormulario = z.preprocess(
  (v) => (v === "" || v === undefined ? undefined : v === "null" ? null : v),
  fechaDia.nullable().optional(),
);

const textoFormulario = (max: number) =>
  z.preprocess(
    (v) => (v === undefined ? undefined : v === null || v === "null" ? null : String(v).trim() || null),
    z.string().max(max, `Máximo ${max} caracteres.`).nullable().optional(),
  );

/** Booleano que llega como texto en multipart ("true", "1", "on"). */
const booleanoFormulario = z.preprocess(
  (v) => v === true || v === "true" || v === "1" || v === "on",
  z.boolean(),
);

export const SubirDocumentoDTO = z.object({
  tipoDocumentoId: z.coerce.number().int().positive("Escoge el tipo de documento."),
  fechaExpedicion: fechaFormulario,
  fechaVencimiento: fechaFormulario,
  observaciones: textoFormulario(1000),
  /** Confirmación consciente de que el mismo archivo ya está en otro expediente. */
  confirmarDuplicado: booleanoFormulario.optional(),
  /** CREACION_USUARIO cuando llega desde el formulario de crear trabajador. */
  origen: z.enum(["EXPEDIENTE", "CREACION_USUARIO"]).optional(),
});
export type SubirDocumentoInput = z.infer<typeof SubirDocumentoDTO>;

export const ReemplazarDocumentoDTO = SubirDocumentoDTO.omit({ tipoDocumentoId: true, origen: true });
export type ReemplazarDocumentoInput = z.infer<typeof ReemplazarDocumentoDTO>;

export const EditarDocumentoDTO = z
  .object({
    fechaExpedicion: fechaDia.nullable().optional(),
    fechaVencimiento: fechaDia.nullable().optional(),
    observaciones: z.string().trim().max(1000).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "No hay cambios para guardar." });
export type EditarDocumentoInput = z.infer<typeof EditarDocumentoDTO>;

export const MotivoDTO = z.object({
  motivo: z.string().trim().min(5, "Escribe el motivo (mínimo 5 caracteres).").max(500),
});

export const FiltroListaExpedientes = ["incompletos", "por_vencer", "vencidos", "por_actualizar", "al_dia"] as const;

export const ListarExpedientesDTO = z.object({
  q: z.string().trim().max(80).optional(),
  filtro: z.enum(FiltroListaExpedientes).optional(),
  estado: z.enum(["activos", "retirados", "todos"]).default("activos"),
});

const listaDeTexto = z.preprocess(
  (v) => (Array.isArray(v) ? v : typeof v === "string" && v.trim() ? v.split(",") : []),
  z.array(z.string().trim()),
);

export const RequisitosDTO = z.object({
  rol: z.enum(ROLES_CON_EXPEDIENTE),
  funciones: listaDeTexto.pipe(z.array(z.nativeEnum(TipoFuncion))).default([]),
});

const rolesConExpediente = z.array(z.enum(ROLES_CON_EXPEDIENTE));

export const CrearTipoDocumentoDTO = z
  .object({
    nombre: z.string().trim().min(3, "Escribe el nombre del tipo.").max(120),
    categoria: z.nativeEnum(CategoriaDocumentoLaboral),
    descripcion: z.string().trim().max(500).nullable().optional(),
    permiteVarios: z.boolean().default(false),
    manejaVencimiento: z.boolean().default(false),
    diasAvisoVencimiento: z.number().int().min(0).max(365).default(30),
    requeridoParaRoles: rolesConExpediente.default([]),
    requeridoParaFunciones: z.array(z.nativeEnum(TipoFuncion)).default([]),
    orden: z.number().int().min(0).max(9999).optional(),
  })
  .strict();
export type CrearTipoDocumentoInput = z.infer<typeof CrearTipoDocumentoDTO>;

export const EditarTipoDocumentoDTO = z
  .object({
    nombre: z.string().trim().min(3).max(120).optional(),
    categoria: z.nativeEnum(CategoriaDocumentoLaboral).optional(),
    descripcion: z.string().trim().max(500).nullable().optional(),
    permiteVarios: z.boolean().optional(),
    manejaVencimiento: z.boolean().optional(),
    diasAvisoVencimiento: z.number().int().min(0).max(365).optional(),
    requeridoParaRoles: rolesConExpediente.optional(),
    requeridoParaFunciones: z.array(z.nativeEnum(TipoFuncion)).optional(),
    activo: z.boolean().optional(),
    orden: z.number().int().min(0).max(9999).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "No hay cambios para guardar." });
export type EditarTipoDocumentoInput = z.infer<typeof EditarTipoDocumentoDTO>;
