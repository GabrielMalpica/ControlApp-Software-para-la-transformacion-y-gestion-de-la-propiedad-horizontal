// src/aplicacion/hojaVida.ts
//
// Hoja de vida de operarios en lote para el MCP: crear operarios con su hoja
// de vida completa o actualizar la de los existentes (datos personales,
// seguridad social, tallas, contrato, contacto de emergencia, cursos, fechas
// laborales). Usa GerenteService como la pantalla de usuarios: la jerarquía
// de roles, la regla de plazas al quitar funciones y la de cursos con soporte
// vigente en el expediente son las de la app.
// - Previsualizar valida todo, ejecuta el lote en una transacción y la
//   deshace; confirmar ejecuta el mismo lote: todo o nada.
// - Nunca salen valores de la hoja de vida (salud, tallas, dirección,
//   teléfonos): el impacto dice qué campos cambian, no a qué valor, y las
//   cédulas van enmascaradas.
// - No cambia rol, activo, contraseña, empresa ni conjunto (traslados por su
//   herramienta). Una contraseña nueva la restablece el gerente en la app.
import { randomBytes } from "crypto";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

import { CrearOperarioDTO, EditarOperarioDTO } from "../model/Operario";
import { CrearUsuarioDTO, EditarUsuarioDTO } from "../model/Usuario";
import { ConjuntoNecesidadService } from "../services/ConjuntoNecesidadService";
import { GerenteService } from "../services/GerenteServices";
import { actorAuditoria, errorAplicacion, type ContextoAccion } from "./contexto";
import {
  clienteDeLote,
  ejecutarEnTransaccion,
  errorDeLote,
  motivoDeError,
  simularEnTransaccion,
  sinCedulas,
  type ErrorFila,
} from "./lotes";
import {
  NuevoOperarioMcpDTO,
  payloadOperario,
  payloadUsuario,
  ultimosDigitos,
  validarNuevoOperario,
  type NuevoOperarioMcp,
} from "./personal";
import { asegurarPermiso } from "./politicas";

const U = EditarUsuarioDTO.shape;
const fechaYmd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato AAAA-MM-DD");

/** Datos personales y de afiliación (tabla Usuario). */
export const CAMPOS_HOJA_VIDA = {
  direccion: z.string().trim().max(200).nullable().optional(),
  estadoCivil: U.estadoCivil,
  numeroHijos: z.number().int().min(0).max(30).optional(),
  padresVivos: U.padresVivos,
  tipoSangre: U.tipoSangre,
  eps: U.eps,
  fondoPensiones: U.fondoPensiones,
  arl: U.arl,
  cajaCompensacion: U.cajaCompensacion,
  contactoEmergenciaNombre: U.contactoEmergenciaNombre,
  contactoEmergenciaParentesco: U.contactoEmergenciaParentesco,
  contactoEmergenciaTelefono: U.contactoEmergenciaTelefono,
  tallaCamisa: U.tallaCamisa,
  tallaPantalon: U.tallaPantalon,
  tallaCalzado: U.tallaCalzado,
  tipoContrato: U.tipoContrato,
  patronJornada: U.patronJornada,
};

/** Datos laborales (tabla Operario). */
const CAMPOS_LABORALES = {
  funciones: NuevoOperarioMcpDTO.shape.funciones.optional(),
  cursoAlturas: z.boolean().optional(),
  cursoSalvamentoAcuatico: z.boolean().optional(),
  examenIngreso: z.boolean().optional(),
  fechaIngreso: fechaYmd.optional(),
  fechaSalida: fechaYmd.nullable().optional().describe("Fecha de retiro (AAAA-MM-DD); null la quita."),
  fechaUltimasVacaciones: fechaYmd.nullable().optional(),
  observaciones: z.string().trim().max(2000).nullable().optional(),
};

const CLAVES_USUARIO = ["nombre", "correo", "telefono", "fechaNacimiento", "jornadaLaboral", ...Object.keys(CAMPOS_HOJA_VIDA)];
const CLAVES_OPERARIO = Object.keys(CAMPOS_LABORALES);

export const CrearOperarioHojaVidaDTO = NuevoOperarioMcpDTO.extend({
  accion: z.literal("crear"),
  ...CAMPOS_HOJA_VIDA,
  fechaUltimasVacaciones: CAMPOS_LABORALES.fechaUltimasVacaciones,
  observaciones: CAMPOS_LABORALES.observaciones,
}).strict();

export const ActualizarHojaVidaDTO = z
  .object({
    accion: z.literal("actualizar"),
    /** Lo pone la herramienta MCP al resolver la referencia op_. */
    operarioId: z.string().trim().min(1).optional(),
    cedula: z.string().trim().regex(/^\d{5,15}$/, "La cédula debe tener solo dígitos (5 a 15)").optional(),
    nombre: z.string().trim().min(3).max(120).optional(),
    correo: z.string().trim().toLowerCase().email().optional(),
    telefono: z.string().trim().regex(/^\d{7,15}$/, "El teléfono debe tener solo dígitos (7 a 15)").optional(),
    fechaNacimiento: fechaYmd.optional(),
    jornadaLaboral: U.jornadaLaboral,
    ...CAMPOS_HOJA_VIDA,
    ...CAMPOS_LABORALES,
  })
  .strict();

export const FilaHojaVidaDTO = z.discriminatedUnion("accion", [CrearOperarioHojaVidaDTO, ActualizarHojaVidaDTO]);
export type FilaHojaVida = z.infer<typeof FilaHojaVidaDTO>;
type FilaActualizar = z.infer<typeof ActualizarHojaVidaDTO>;
type FilaCrear = z.infer<typeof CrearOperarioHojaVidaDTO>;

/** El lote registra el retiro de alguien (necesita la aprobación del gerente en ControlApp). */
export function registraRetiros(filas: FilaHojaVida[]): boolean {
  return filas.some((f) => f.accion === "actualizar" && Boolean(f.fechaSalida));
}

const ETIQUETAS: Record<string, string> = {
  nombre: "nombre",
  correo: "correo",
  telefono: "teléfono",
  fechaNacimiento: "fecha de nacimiento",
  jornadaLaboral: "jornada",
  direccion: "dirección",
  estadoCivil: "estado civil",
  numeroHijos: "número de hijos",
  padresVivos: "padres vivos",
  tipoSangre: "tipo de sangre",
  eps: "EPS",
  fondoPensiones: "fondo de pensiones",
  arl: "ARL",
  cajaCompensacion: "caja de compensación",
  contactoEmergenciaNombre: "contacto de emergencia",
  contactoEmergenciaParentesco: "parentesco del contacto",
  contactoEmergenciaTelefono: "teléfono del contacto",
  tallaCamisa: "talla de camisa",
  tallaPantalon: "talla de pantalón",
  tallaCalzado: "talla de calzado",
  tipoContrato: "tipo de contrato",
  patronJornada: "patrón de jornada",
  funciones: "funciones",
  cursoAlturas: "curso de alturas",
  cursoSalvamentoAcuatico: "curso de salvamento acuático",
  examenIngreso: "examen de ingreso",
  fechaIngreso: "fecha de ingreso",
  fechaSalida: "fecha de retiro",
  fechaUltimasVacaciones: "últimas vacaciones",
  observaciones: "observaciones",
};

function presentes(fila: Record<string, unknown>, claves: string[]): Record<string, unknown> {
  return Object.fromEntries(claves.filter((k) => fila[k] !== undefined).map((k) => [k, fila[k]]));
}

function nombresDeCampos(datos: Record<string, unknown>): string {
  return Object.keys(datos)
    .map((k) => ETIQUETAS[k] ?? k)
    .join(", ");
}

function primerError(resultado: { success: boolean; error?: z.ZodError }): string | null {
  if (resultado.success || !resultado.error) return null;
  const issue = resultado.error.issues[0];
  return `${issue.path.join(".") || "datos"}: ${issue.message}`;
}

function hojaVidaDeCreacion(fila: FilaCrear) {
  return presentes(fila as Record<string, unknown>, Object.keys(CAMPOS_HOJA_VIDA));
}

/** Lo que se le entrega a GerenteService.crearUsuario: base + hoja de vida. */
function usuarioNuevo(fila: FilaCrear, contrasena: string) {
  return { ...payloadUsuario(fila as NuevoOperarioMcp, contrasena), ...hojaVidaDeCreacion(fila) };
}

function operarioNuevo(fila: FilaCrear) {
  return {
    ...payloadOperario(fila as NuevoOperarioMcp),
    ...(fila.fechaUltimasVacaciones ? { fechaUltimasVacaciones: fila.fechaUltimasVacaciones } : {}),
    ...(fila.observaciones ? { observaciones: fila.observaciones } : {}),
  };
}

type Plan =
  | { accion: "crear"; fila: number; dto: FilaCrear; conjunto?: string; plaza?: string }
  | { accion: "actualizar"; fila: number; id: string; nombre: string; usuario: Record<string, unknown>; operario: Record<string, unknown> };

/** Revisa todas las filas antes de escribir: devuelve el plan o todos los errores. */
async function planificar(prisma: PrismaClient, ctx: ContextoAccion, filas: FilaHojaVida[]): Promise<Plan[]> {
  const errores: ErrorFila[] = [];
  const planes: Plan[] = [];
  const vistos = { personas: new Set<string>(), correos: new Set<string>(), plazas: new Set<string>() };

  for (const [indice, fila] of filas.entries()) {
    const numero = indice + 1;
    if (fila.accion === "crear") {
      const etiqueta = fila.nombre;
      const plaza = fila.plazaId ? `${fila.conjuntoId}:${fila.plazaId}` : null;
      if (vistos.personas.has(fila.cedula)) errores.push({ fila: numero, etiqueta, motivo: "Persona repetida en el lote." });
      else if (vistos.correos.has(fila.correo)) errores.push({ fila: numero, etiqueta, motivo: "Correo repetido en el lote." });
      else if (plaza && vistos.plazas.has(plaza)) errores.push({ fila: numero, etiqueta, motivo: "Plaza repetida en el lote." });
      else {
        const base = await validarNuevoOperario(prisma, ctx, fila as NuevoOperarioMcp);
        const motivo =
          base.motivo ??
          primerError(CrearUsuarioDTO.safeParse(usuarioNuevo(fila, "x".repeat(16)))) ??
          primerError(CrearOperarioDTO.safeParse(operarioNuevo(fila)));
        if (motivo) errores.push({ fila: numero, etiqueta, motivo });
        else planes.push({ accion: "crear", fila: numero, dto: fila, conjunto: base.conjunto, plaza: base.plaza });
      }
      vistos.personas.add(fila.cedula);
      vistos.correos.add(fila.correo);
      if (plaza) vistos.plazas.add(plaza);
      continue;
    }

    const id = (fila as FilaActualizar).operarioId ?? (fila as FilaActualizar).cedula;
    const etiqueta = fila.cedula ? ultimosDigitos(fila.cedula) : `fila ${numero}`;
    if (!id || (fila.operarioId && fila.cedula)) {
      errores.push({ fila: numero, etiqueta, motivo: "Indica la persona con operarioRef o con cédula (solo uno)." });
      continue;
    }
    const usuario = presentes(fila as Record<string, unknown>, CLAVES_USUARIO);
    const operario = presentes(fila as Record<string, unknown>, CLAVES_OPERARIO);
    if (!Object.keys(usuario).length && !Object.keys(operario).length) {
      errores.push({ fila: numero, etiqueta, motivo: "No trae ningún campo para actualizar." });
      continue;
    }
    if (vistos.personas.has(id)) {
      errores.push({ fila: numero, etiqueta, motivo: "Persona repetida en el lote: junta sus cambios en una sola fila." });
      continue;
    }
    vistos.personas.add(id);
    const existente = await prisma.operario.findFirst({
      where: { id, empresaId: ctx.empresaId },
      select: { usuario: { select: { nombre: true } } },
    });
    if (!existente) {
      errores.push({ fila: numero, etiqueta, motivo: "No hay un operario de la empresa con esa referencia o cédula." });
      continue;
    }
    const nombre = existente.usuario.nombre;
    const motivo =
      primerError(EditarUsuarioDTO.safeParse(usuario)) ??
      primerError(EditarOperarioDTO.safeParse(operario)) ??
      (usuario.correo
        ? vistos.correos.has(usuario.correo as string)
          ? "Correo repetido en el lote."
          : (await prisma.usuario.findFirst({ where: { correo: usuario.correo as string, NOT: { id } }, select: { id: true } }))
            ? `El correo ${usuario.correo} ya es de otro usuario.`
            : null
        : null);
    if (usuario.correo) vistos.correos.add(usuario.correo as string);
    if (motivo) errores.push({ fila: numero, etiqueta: nombre, motivo });
    else planes.push({ accion: "actualizar", fila: numero, id, nombre, usuario, operario });
  }

  if (errores.length) throw errorDeLote(errores, "Hoja de vida");
  return planes;
}

function describir(plan: Plan): string {
  if (plan.accion === "crear") {
    const campos = nombresDeCampos({ ...hojaVidaDeCreacion(plan.dto), ...presentes(plan.dto as Record<string, unknown>, ["fechaUltimasVacaciones", "observaciones"]) });
    return `Crear a ${plan.dto.nombre} (${ultimosDigitos(plan.dto.cedula)}) como operario (${plan.dto.funciones.join(", ")})${
      plan.conjunto ? ` en ${plan.conjunto}` : ""
    }${plan.plaza ? `, plaza "${plan.plaza}"` : ""}${campos ? `, con hoja de vida: ${campos}` : ""}.`;
  }
  const campos = nombresDeCampos({ ...plan.usuario, ...plan.operario });
  const retiro = plan.operario.fechaSalida ? " Registra su retiro." : "";
  return `Actualizar la hoja de vida de ${plan.nombre} (${ultimosDigitos(plan.id)}): ${campos}.${retiro}`;
}

async function aplicar(prisma: PrismaClient, ctx: ContextoAccion, planes: Plan[]) {
  const gerente = new GerenteService(prisma, ctx.empresaId, actorAuditoria(ctx));
  const personas: Array<{ fila: number; accion: string; nombre: string; operarioId: string }> = [];
  for (const plan of planes) {
    try {
      if (plan.accion === "crear") {
        // Contraseña aleatoria que nadie conoce: el gerente la restablece en la app.
        await gerente.crearUsuario(usuarioNuevo(plan.dto, randomBytes(24).toString("base64url")));
        await gerente.asignarOperario(operarioNuevo(plan.dto));
        if (plan.dto.conjuntoId && plan.dto.plazaId) {
          await new ConjuntoNecesidadService(prisma, plan.dto.conjuntoId, actorAuditoria(ctx)).asignarOperario(plan.dto.plazaId, {
            operarioId: plan.dto.cedula,
            reemplazar: false,
          });
        } else if (plan.dto.conjuntoId) {
          await gerente.asignarOperarioAConjunto({ conjuntoId: plan.dto.conjuntoId, operarioId: plan.dto.cedula });
        }
        personas.push({ fila: plan.fila, accion: "creado", nombre: plan.dto.nombre, operarioId: plan.dto.cedula });
      } else {
        if (Object.keys(plan.usuario).length) await gerente.editarUsuario(plan.id, plan.usuario);
        if (Object.keys(plan.operario).length) await gerente.editarOperario(Number(plan.id), plan.operario);
        personas.push({ fila: plan.fila, accion: "actualizado", nombre: plan.nombre, operarioId: plan.id });
      }
    } catch (error) {
      const nombre = plan.accion === "crear" ? plan.dto.nombre : plan.nombre;
      throw errorDeLote([{ fila: plan.fila, etiqueta: nombre, motivo: sinCedulas(motivoDeError(error)) }], "Hoja de vida");
    }
  }
  return personas;
}

async function prepararFilas(prisma: PrismaClient, ctx: ContextoAccion, filas: FilaHojaVida[]) {
  await asegurarPermiso(prisma, ctx, "usuarios.gestionar");
  if (!filas.length) throw errorAplicacion(400, "El lote no trae filas.", "VALIDACION");
  // Igual que quedan guardadas en la confirmación (JSON) y validadas otra vez.
  return z.array(FilaHojaVidaDTO).parse(JSON.parse(JSON.stringify(filas)));
}

export async function previsualizarHojaVida(prisma: PrismaClient, ctx: ContextoAccion, filas: FilaHojaVida[]) {
  const normalizadas = await prepararFilas(prisma, ctx, filas);
  const planes = await planificar(prisma, ctx, normalizadas);
  // Ejecuta todo y lo deshace: descubre lo que solo falla al escribir.
  await simularEnTransaccion(prisma, (tx) => aplicar(clienteDeLote(tx), ctx, planes));
  const creados = planes.filter((p) => p.accion === "crear").length;
  const retiros = planes.filter((p) => p.accion === "actualizar" && p.operario.fechaSalida).length;
  return {
    resumen: `Hoja de vida: ${creados} operario(s) nuevo(s) y ${planes.length - creados} actualización(es).${
      creados ? " Los nuevos quedan sin contraseña utilizable: restablécela en ControlApp para entregarles el acceso." : ""
    }${retiros ? ` ${retiros} retiro(s).` : ""}`,
    impacto: { total: planes.length, filas: planes.map((p) => ({ fila: p.fila, descripcion: describir(p) })) },
  };
}

export async function aplicarHojaVida(prisma: PrismaClient, ctx: ContextoAccion, filas: FilaHojaVida[]) {
  const normalizadas = await prepararFilas(prisma, ctx, filas);
  const planes = await planificar(prisma, ctx, normalizadas);
  const personas = await ejecutarEnTransaccion(prisma, (tx) => aplicar(clienteDeLote(tx), ctx, planes));
  return { total: personas.length, personas };
}
