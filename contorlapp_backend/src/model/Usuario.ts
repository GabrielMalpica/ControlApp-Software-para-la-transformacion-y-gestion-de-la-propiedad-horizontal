import { z } from "zod";
/**
 * Importamos los enums directamente del client generado por Prisma,
 * según tu generator (output: ../src/generated/prisma).
 */
import {
  ARL,
  CajaCompensacion,
  EPS,
  DiaSemana,
  EstadoCivil,
  FondoPension,
  JornadaLaboral,
  PatronJornada,
  TallaCalzado,
  TallaCamisa,
  TallaPantalon,
  TipoContrato,
  TipoSangre,
  Rol, // aunque en el modelo 'rol' es String, usamos este enum para validar
} from "@prisma/client";

/**
 * Nota: En tu Prisma, Usuario.id es Int @id (SIN autoincrement).
 * Por tanto, para crear un usuario debes proveer el id manualmente.
 */
export type UsuarioId = string;

/** Tipado de dominio alineado 1:1 con tu modelo (sin relaciones) */
export interface UsuarioDominio {
  id: UsuarioId;
  nombre: string;
  correo: string;
  contrasena: string;
  rol: `${Rol}` | string;

  activo: boolean; // ✅ NUEVO

  telefono: bigint;
  fechaNacimiento: Date;
  direccion?: string | null;
  estadoCivil?: EstadoCivil | null;
  numeroHijos?: number | null;
  padresVivos?: boolean | null;
  tipoSangre?: TipoSangre | null;
  eps?: EPS | null;
  fondoPensiones?: FondoPension | null;
  arl?: ARL | null;
  cajaCompensacion?: CajaCompensacion | null;
  tallaCamisa?: TallaCamisa | null;
  tallaPantalon?: TallaPantalon | null;
  tallaCalzado?: TallaCalzado | null;
  tipoContrato?: TipoContrato | null;
  contactoEmergenciaNombre?: string | null;
  contactoEmergenciaParentesco?: string | null;
  contactoEmergenciaTelefono?: string | null;

  jornadaLaboral?: JornadaLaboral | null;
  patronJornada?: PatronJornada | null;
  disponibilidadPeriodos?: Array<{
    id?: number;
    fechaInicio: Date;
    fechaFin?: Date | null;
    trabajaDomingo: boolean;
    diaDescanso?: DiaSemana | null;
    observaciones?: string | null;
  }>;
}

/** Lo que devolvemos públicamente (sin contraseña) */
export type UsuarioPublico = Omit<UsuarioDominio, "contrasena">;

/** ---------- ZOD DTOs ---------- */

/** Texto opcional de la hoja de vida: vacío o solo espacios se guarda como null. */
const textoOpcional = (max: number, campo: string) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(max, `${campo}: máximo ${max} caracteres`).optional().nullable(),
  );

/**
 * Contacto de emergencia. El teléfono es texto (admite fijo con indicativo o
 * celular con +57); se exige que tenga entre 7 y 15 dígitos.
 */
export const contactoEmergenciaCampos = {
  contactoEmergenciaNombre: textoOpcional(120, "Nombre del contacto de emergencia"),
  contactoEmergenciaParentesco: textoOpcional(60, "Parentesco del contacto de emergencia"),
  contactoEmergenciaTelefono: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z
      .string()
      .trim()
      .regex(/^[0-9+()\s-]+$/, "El teléfono de emergencia solo admite números, espacios, +, - y paréntesis")
      .refine((v) => {
        const digitos = v.replace(/\D/g, "").length;
        return digitos >= 7 && digitos <= 15;
      }, "El teléfono de emergencia debe tener entre 7 y 15 dígitos")
      .optional()
      .nullable(),
  ),
};

/**
 * Como 'id' no es autoincrement, lo exigimos al crear.
 * telefono es BigInt: usamos z.coerce.bigint() para aceptar string/number.
 * rol en BD es String, pero validamos contra enum Rol para consistencia.
 */
export const CrearUsuarioDTO = z.object({
  id: z.string().min(5, "La cédula debe tener al menos 5 caracteres"),
  nombre: z.string().min(1, "El nombre es obligatorio"),
  correo: z.string().email("Correo inválido"),
  contrasena: z.string().min(8, "La contraseña debe tener mínimo 8 caracteres"),
  rol: z.nativeEnum(Rol),
  telefono: z.coerce.bigint(),
  fechaNacimiento: z.coerce.date(),
  activo: z.boolean().optional(),
  patronJornada: z.nativeEnum(PatronJornada).optional().nullable(),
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

  direccion: z.string().optional().nullable(),
  estadoCivil: z.nativeEnum(EstadoCivil).optional().nullable(),
  numeroHijos: z.coerce.number().int().min(0).optional(),
  padresVivos: z.boolean().optional(),

  tipoSangre: z.nativeEnum(TipoSangre).optional().nullable(),
  eps: z.nativeEnum(EPS).optional().nullable(),
  fondoPensiones: z.nativeEnum(FondoPension).optional().nullable(),
  arl: z.nativeEnum(ARL).optional().nullable(),
  cajaCompensacion: z.nativeEnum(CajaCompensacion).optional().nullable(),
  ...contactoEmergenciaCampos,

  // 🔹 Ahora las tallas son OPCIONALES
  tallaCamisa: z.nativeEnum(TallaCamisa).optional().nullable(),
  tallaPantalon: z.nativeEnum(TallaPantalon).optional().nullable(),
  tallaCalzado: z.nativeEnum(TallaCalzado).optional().nullable(),

  tipoContrato: z.nativeEnum(TipoContrato).optional().nullable(),
  jornadaLaboral: z.nativeEnum(JornadaLaboral).optional().nullable(),
});

/**
 * Para editar: todos opcionales. Si permites cambio de id, deja comentado.
 * Mantenemos la validación de rol con el enum Rol aunque sea String en BD.
 */
export const EditarUsuarioDTO = z.object({
  // id: z.number().int().positive().optional(), // normalmente NO se edita
  nombre: z.string().min(2).optional(),
  correo: z
    .string()
    .email()
    .transform((v) => v.toLowerCase().trim())
    .optional(),
  contrasena: z.string().min(8).optional(),
  rol: z.nativeEnum(Rol).optional(),
  conjuntoId: z.string().trim().min(3).optional(),
  telefono: z.coerce.bigint().optional(),
  fechaNacimiento: z.coerce.date().optional(),
  direccion: z.string().optional().nullable(),
  estadoCivil: z.nativeEnum(EstadoCivil).optional().nullable(),
  numeroHijos: z.number().int().min(0).optional(),
  padresVivos: z.boolean().optional(),
  tipoSangre: z.nativeEnum(TipoSangre).optional().nullable(),
  eps: z.nativeEnum(EPS).optional().nullable(),
  fondoPensiones: z.nativeEnum(FondoPension).optional().nullable(),
  arl: z.nativeEnum(ARL).optional().nullable(),
  cajaCompensacion: z.nativeEnum(CajaCompensacion).optional().nullable(),
  ...contactoEmergenciaCampos,
  tallaCamisa: z.nativeEnum(TallaCamisa).optional().nullable(),
  tallaPantalon: z.nativeEnum(TallaPantalon).optional().nullable(),
  tallaCalzado: z.nativeEnum(TallaCalzado).optional().nullable(),
  tipoContrato: z.nativeEnum(TipoContrato).optional().nullable(),
  jornadaLaboral: z.nativeEnum(JornadaLaboral).optional().nullable(),
  activo: z.boolean().optional(),
  patronJornada: z.nativeEnum(PatronJornada).optional().nullable(),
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
});

const noSeEditaAqui = (message: string) =>
  z.custom<never>(() => false, { error: message }).optional();

/**
 * Las ediciones rapidas (PATCH /gerente/administradores|operarios|supervisores/:id)
 * rechazan estos campos en vez de ignorarlos. Rol, estado y contrasena solo se
 * cambian con `PATCH /gerente/usuarios/:id`, que aplica la jerarquia, sincroniza el
 * perfil e invalida la sesion; la empresa nunca viene del cliente.
 */
export const camposFueraDeEdicionRapida = {
  rol: noSeEditaAqui("El rol se cambia desde la edición completa del usuario."),
  activo: noSeEditaAqui("Activar o desactivar se hace desde la edición completa del usuario."),
  contrasena: noSeEditaAqui("La contraseña se cambia desde la edición completa del usuario."),
  empresaId: noSeEditaAqui("La empresa no se puede cambiar: siempre es la de tu sesión."),
};

/** ---------- SELECT reutilizable para Prisma (oculta contrasena) ---------- */
export const usuarioPublicSelect = {
  id: true,
  nombre: true,
  correo: true,
  rol: true,
  activo: true,
  telefono: true,
  fechaNacimiento: true,
  direccion: true,
  estadoCivil: true,
  numeroHijos: true,
  padresVivos: true,
  tipoSangre: true,
  eps: true,
  fondoPensiones: true,
  arl: true,
  cajaCompensacion: true,
  tallaCamisa: true,
  tallaPantalon: true,
  tallaCalzado: true,
  tipoContrato: true,
  contactoEmergenciaNombre: true,
  contactoEmergenciaParentesco: true,
  contactoEmergenciaTelefono: true,
  jornadaLaboral: true,
  patronJornada: true,
  operario: {
    select: {
      funciones: true,
      // Para editarlos en la app. Los soportes (urlEvidencia*) no salen: van
      // en el expediente laboral.
      cursoSalvamentoAcuatico: true,
      cursoAlturas: true,
      examenIngreso: true,
      fechaIngreso: true,
      fechaSalida: true,
      observaciones: true,
      conjuntos: {
        select: {
          nit: true,
          nombre: true,
        },
        orderBy: [{ nombre: "asc" as const }],
      },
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
    },
  },
} as any;

/** Helper para castear el result de Prisma con ese select a UsuarioPublico */
export function toUsuarioPublico(row: any): UsuarioPublico {
  return row as UsuarioPublico;
}

export const ListarUsuariosDTO = z.object({
  rol: z
    .nativeEnum(Rol)
    .optional()
    .nullable()
    .transform((v) => (v === null ? undefined : v)),
});
