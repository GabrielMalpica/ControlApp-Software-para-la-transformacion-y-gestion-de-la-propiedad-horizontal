// src/aplicacion/personalLote.ts
//
// Administradores y supervisores en lote para el MCP, con los services de la
// app (crearUsuario, reemplazarAdminEnVariosConjuntos, asignarSupervisor):
// jerarquia de roles, auditoria PERSONAL y reglas de empresa de siempre. El
// lote corre en una transaccion (todo o nada); la previsualizacion la deshace.
// Las cuentas nuevas quedan con una contrasena aleatoria que nadie conoce: el
// gerente la restablece en ControlApp para entregar el acceso.
import { randomBytes } from "crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

import { GerenteService } from "../services/GerenteServices";
import { conjuntoEnAlcance } from "./alcanceConjuntos";
import { actorAuditoria, type ContextoAccion } from "./contexto";
import {
  clienteDeLote,
  ejecutarEnTransaccion,
  errorDeLote,
  esErrorDeBase,
  listaCorta,
  motivoDeError,
  simularEnTransaccion,
  sinCedulas,
  type ErrorFila,
} from "./lotes";
import { alcanceDe, asegurarPermiso } from "./politicas";

const PERMISO = "usuarios.gestionar";
const fechaYmd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato AAAA-MM-DD");

const camposPersona = {
  cedula: z.string().trim().regex(/^\d{5,15}$/, "La cédula debe tener solo dígitos (5 a 15)"),
  nombre: z.string().trim().min(3).max(120),
  correo: z.string().trim().toLowerCase().email(),
  telefono: z.string().trim().regex(/^\d{7,15}$/, "El teléfono debe tener solo dígitos (7 a 15)"),
  fechaNacimiento: fechaYmd,
};

function ultimosDigitos(cedula: string): string {
  return `…${cedula.slice(-4)}`;
}

function payloadUsuario(p: { cedula: string; nombre: string; correo: string; telefono: string; fechaNacimiento: string }, rol: string) {
  return {
    id: p.cedula,
    nombre: p.nombre,
    correo: p.correo,
    contrasena: randomBytes(24).toString("base64url"),
    rol,
    telefono: p.telefono,
    fechaNacimiento: p.fechaNacimiento,
    activo: true,
  };
}

/** Cedulas y correos que ya existen (en toda la base: son unicos). */
async function personasExistentes(cliente: Prisma.TransactionClient, filas: Array<{ cedula: string; correo: string }>) {
  const [porId, porCorreo] = await Promise.all([
    cliente.usuario.findMany({ where: { id: { in: filas.map((f) => f.cedula) } }, select: { id: true } }),
    cliente.usuario.findMany({ where: { correo: { in: filas.map((f) => f.correo) } }, select: { correo: true } }),
  ]);
  return {
    cedulas: new Set(porId.map((u) => u.id)),
    correos: new Set(porCorreo.map((u) => u.correo.trim().toLowerCase())),
  };
}

function motivoPersona(
  fila: { cedula: string; correo: string },
  indice: number,
  filas: Array<{ cedula: string; correo: string }>,
  existentes: { cedulas: Set<string>; correos: Set<string> },
): string | null {
  const primeraCedula = filas.findIndex((f) => f.cedula === fila.cedula);
  if (primeraCedula !== indice) return `Cédula repetida con la fila ${primeraCedula + 1}.`;
  const primerCorreo = filas.findIndex((f) => f.correo === fila.correo);
  if (primerCorreo !== indice) return `Correo repetido con la fila ${primerCorreo + 1}.`;
  if (existentes.cedulas.has(fila.cedula)) return `Ya existe un usuario con la cédula ${ultimosDigitos(fila.cedula)}.`;
  if (existentes.correos.has(fila.correo)) return `Ya existe un usuario con el correo ${fila.correo}.`;
  return null;
}

/* ------------------------------- lecturas -------------------------------- */

/** Administradores con al menos un conjunto de la empresa en el alcance del actor. */
export async function listarAdministradores(
  prisma: PrismaClient,
  ctx: ContextoAccion,
  filtro: { texto?: string; conjuntoId?: string },
) {
  await asegurarPermiso(prisma, ctx, PERMISO, "conjuntos.gestionar");
  const alcance = await alcanceDe(prisma, ctx);
  const texto = filtro.texto?.trim();
  const admins = await prisma.administrador.findMany({
    where: {
      conjuntos: { some: { empresaId: ctx.empresaId, ...(filtro.conjuntoId ? { nit: filtro.conjuntoId } : {}) } },
      ...(texto ? { usuario: { nombre: { contains: texto, mode: "insensitive" } } } : {}),
    },
    select: {
      id: true,
      usuario: { select: { nombre: true, activo: true } },
      conjuntos: { where: { empresaId: ctx.empresaId }, select: { nit: true, nombre: true } },
    },
    orderBy: { usuario: { nombre: "asc" } },
    take: 300,
  });
  return admins
    .map((a) => ({ ...a, conjuntos: a.conjuntos.filter((c) => conjuntoEnAlcance(alcance, c.nit)) }))
    .filter((a) => a.conjuntos.length)
    .slice(0, 200)
    .map((a) => ({
      administradorId: a.id,
      nombre: a.usuario.nombre,
      activo: a.usuario.activo,
      conjuntos: a.conjuntos.map((c) => ({ conjuntoId: c.nit, nombre: c.nombre })),
    }));
}

/* ---------------------- conjuntos para administradores ---------------------- */

type ConjuntoAdmin = { nit: string; nombre: string; administradorId: string | null; administrador: string | null };

async function conjuntosParaAdministrar(cliente: Prisma.TransactionClient, ctx: ContextoAccion, alcance: string[] | null, nits: string[]) {
  const filas = await cliente.conjunto.findMany({
    where: { empresaId: ctx.empresaId, nit: { in: [...new Set(nits)] } },
    select: {
      nit: true,
      nombre: true,
      administradorId: true,
      administrador: { select: { usuario: { select: { nombre: true } } } },
    },
  });
  return new Map<string, ConjuntoAdmin>(
    filas
      .filter((c) => conjuntoEnAlcance(alcance, c.nit))
      .map((c) => [
        c.nit,
        { nit: c.nit, nombre: c.nombre, administradorId: c.administradorId, administrador: c.administrador?.usuario.nombre ?? null },
      ]),
  );
}

type CambioAdmin = { conjunto: string; antes: string | null; despues: string };

/** Revisa conjuntos (existen, sin repetir en el lote, reemplazo explicito). */
function revisarConjuntos(
  nits: string[],
  reemplazar: boolean,
  conjuntos: Map<string, ConjuntoAdmin>,
  tomados: Map<string, number>,
  indice: number,
  nuevoAdminId: string | null,
): string | null {
  for (const nit of nits) {
    const c = conjuntos.get(nit);
    if (!c) return `El conjunto ${nit} no existe o no está a tu cargo.`;
    const otra = tomados.get(nit);
    if (otra != null && otra !== indice) return `El conjunto "${c.nombre}" ya se asigna en la fila ${otra + 1}.`;
    tomados.set(nit, indice);
    if (c.administradorId && c.administradorId !== nuevoAdminId && !reemplazar) {
      return `"${c.nombre}" ya tiene administrador (${c.administrador ?? "sin nombre"}); usa reemplazar: true para cambiarlo.`;
    }
  }
  return null;
}

/* ------------------------- crear administradores ------------------------- */

export const NuevoAdministradorMcpDTO = z
  .object({
    ...camposPersona,
    conjuntoIds: z.array(z.string().trim().min(1).max(40)).min(1).max(50).describe("NIT de los conjuntos que administrará."),
    reemplazar: z.boolean().default(false).describe("true para quitar al administrador actual de esos conjuntos."),
  })
  .strict();
export type NuevoAdministradorMcp = z.infer<typeof NuevoAdministradorMcpDTO>;

async function procesarAdministradores(
  tx: Prisma.TransactionClient,
  ctx: ContextoAccion,
  alcance: string[] | null,
  filas: NuevoAdministradorMcp[],
) {
  const errores: ErrorFila[] = [];
  const cambios: CambioAdmin[] = [];
  const existentes = await personasExistentes(tx, filas);
  const conjuntos = await conjuntosParaAdministrar(tx, ctx, alcance, filas.flatMap((f) => f.conjuntoIds));
  const tomados = new Map<string, number>();
  filas.forEach((f, i) => {
    const motivo =
      motivoPersona(f, i, filas, existentes) ?? revisarConjuntos(f.conjuntoIds, f.reemplazar, conjuntos, tomados, i, null);
    if (motivo) errores.push({ fila: i + 1, etiqueta: f.nombre, motivo });
  });
  if (errores.length) return { errores, cambios };

  const servicio = new GerenteService(clienteDeLote(tx), ctx.empresaId, actorAuditoria(ctx));
  for (const [i, f] of filas.entries()) {
    try {
      await servicio.crearUsuario(payloadUsuario(f, "administrador"));
      await servicio.reemplazarAdminEnVariosConjuntos({
        reemplazos: f.conjuntoIds.map((conjuntoId) => ({ conjuntoId, nuevoAdminId: f.cedula })),
      });
    } catch (error) {
      errores.push({ fila: i + 1, etiqueta: f.nombre, motivo: sinCedulas(motivoDeError(error)) });
      if (esErrorDeBase(error)) break;
      continue;
    }
    for (const nit of f.conjuntoIds) {
      const c = conjuntos.get(nit)!;
      cambios.push({ conjunto: c.nombre, antes: c.administrador, despues: f.nombre });
    }
  }
  return { errores, cambios };
}

function resumenAdministradores(filas: Array<{ nombre: string }>, cambios: CambioAdmin[]) {
  const reemplazos = cambios.filter((c) => c.antes).length;
  return {
    resumen: `Se crearán ${filas.length} administrador(es) (${listaCorta(filas.map((f) => f.nombre))}) a cargo de ${
      cambios.length
    } conjunto(s)${reemplazos ? `; en ${reemplazos} reemplazan al administrador actual` : ""}. Quedan sin contraseña utilizable: restablécela en ControlApp para darles acceso.`,
    impacto: { administradores: filas.length, conjuntos: cambios },
  };
}

export async function previsualizarCrearAdministradores(prisma: PrismaClient, ctx: ContextoAccion, filas: NuevoAdministradorMcp[]) {
  await asegurarPermiso(prisma, ctx, PERMISO);
  const alcance = await alcanceDe(prisma, ctx);
  const out = await simularEnTransaccion(prisma, (tx) => procesarAdministradores(tx, ctx, alcance, filas));
  if (out.errores.length) throw errorDeLote(out.errores, "los administradores");
  return resumenAdministradores(filas, out.cambios);
}

export async function crearAdministradores(prisma: PrismaClient, ctx: ContextoAccion, filas: NuevoAdministradorMcp[]) {
  await asegurarPermiso(prisma, ctx, PERMISO);
  const alcance = await alcanceDe(prisma, ctx);
  const cambios = await ejecutarEnTransaccion(prisma, async (tx) => {
    const out = await procesarAdministradores(tx, ctx, alcance, filas);
    if (out.errores.length) throw errorDeLote(out.errores, "los administradores");
    return out.cambios;
  });
  return { administradores: filas.length, conjuntos: cambios.length };
}

/* ------------------- asignar administradores existentes ------------------- */

export type AsignacionAdministrador = { conjuntoId: string; administradorId: string; reemplazar: boolean };

async function procesarAsignaciones(
  tx: Prisma.TransactionClient,
  ctx: ContextoAccion,
  alcance: string[] | null,
  filas: AsignacionAdministrador[],
) {
  const errores: ErrorFila[] = [];
  const cambios: CambioAdmin[] = [];
  const conjuntos = await conjuntosParaAdministrar(tx, ctx, alcance, filas.map((f) => f.conjuntoId));
  const admins = new Map(
    (
      await tx.usuario.findMany({
        where: { id: { in: [...new Set(filas.map((f) => f.administradorId))] } },
        select: {
          id: true,
          nombre: true,
          rol: true,
          activo: true,
          administrador: { select: { conjuntos: { select: { empresaId: true } } } },
        },
      })
    ).map((a) => [a.id, a]),
  );
  const tomados = new Map<string, number>();
  filas.forEach((f, i) => {
    const admin = admins.get(f.administradorId);
    const deLaEmpresa =
      admin?.rol === "administrador" &&
      (admin.administrador?.conjuntos ?? []).length > 0 &&
      admin.administrador!.conjuntos.every((c) => c.empresaId === ctx.empresaId);
    let motivo: string | null = null;
    if (!admin || !deLaEmpresa) motivo = "El administrador no es de la empresa.";
    else if (!admin.activo) motivo = `${admin.nombre} está inactivo; actívalo en ControlApp antes de asignarle conjuntos.`;
    else motivo = revisarConjuntos([f.conjuntoId], f.reemplazar, conjuntos, tomados, i, f.administradorId);
    if (motivo) {
      errores.push({ fila: i + 1, etiqueta: conjuntos.get(f.conjuntoId)?.nombre ?? f.conjuntoId, motivo });
      return;
    }
    const c = conjuntos.get(f.conjuntoId)!;
    if (c.administradorId !== f.administradorId) cambios.push({ conjunto: c.nombre, antes: c.administrador, despues: admin!.nombre });
  });
  if (errores.length) return { errores, cambios };
  if (!cambios.length) {
    errores.push({ fila: 1, motivo: "No hay nada que cambiar: esos conjuntos ya tienen ese administrador." });
    return { errores, cambios };
  }
  try {
    await new GerenteService(clienteDeLote(tx), ctx.empresaId, actorAuditoria(ctx)).reemplazarAdminEnVariosConjuntos({
      reemplazos: filas.map((f) => ({ conjuntoId: f.conjuntoId, nuevoAdminId: f.administradorId })),
    });
  } catch (error) {
    errores.push({ fila: 1, motivo: sinCedulas(motivoDeError(error)) });
  }
  return { errores, cambios };
}

export async function previsualizarAsignarAdministradores(
  prisma: PrismaClient,
  ctx: ContextoAccion,
  filas: AsignacionAdministrador[],
) {
  await asegurarPermiso(prisma, ctx, PERMISO);
  const alcance = await alcanceDe(prisma, ctx);
  const out = await simularEnTransaccion(prisma, (tx) => procesarAsignaciones(tx, ctx, alcance, filas));
  if (out.errores.length) throw errorDeLote(out.errores, "las asignaciones");
  const reemplazos = out.cambios.filter((c) => c.antes).length;
  return {
    resumen: `Se asignará administrador a ${out.cambios.length} conjunto(s) (${listaCorta(out.cambios.map((c) => c.conjunto))})${
      reemplazos ? `; en ${reemplazos} se reemplaza al administrador actual, que deja de ver ese conjunto` : ""
    }.`,
    impacto: { conjuntos: out.cambios },
  };
}

export async function asignarAdministradores(prisma: PrismaClient, ctx: ContextoAccion, filas: AsignacionAdministrador[]) {
  await asegurarPermiso(prisma, ctx, PERMISO);
  const alcance = await alcanceDe(prisma, ctx);
  const cambios = await ejecutarEnTransaccion(prisma, async (tx) => {
    const out = await procesarAsignaciones(tx, ctx, alcance, filas);
    if (out.errores.length) throw errorDeLote(out.errores, "las asignaciones");
    return out.cambios;
  });
  return { conjuntos: cambios.length };
}

/* --------------------------- crear supervisores --------------------------- */

export const NuevoSupervisorMcpDTO = z.object(camposPersona).strict();
export type NuevoSupervisorMcp = z.infer<typeof NuevoSupervisorMcpDTO>;

async function procesarSupervisores(tx: Prisma.TransactionClient, ctx: ContextoAccion, filas: NuevoSupervisorMcp[]) {
  const errores: ErrorFila[] = [];
  const existentes = await personasExistentes(tx, filas);
  filas.forEach((f, i) => {
    const motivo = motivoPersona(f, i, filas, existentes);
    if (motivo) errores.push({ fila: i + 1, etiqueta: f.nombre, motivo });
  });
  if (errores.length) return { errores };
  const servicio = new GerenteService(clienteDeLote(tx), ctx.empresaId, actorAuditoria(ctx));
  for (const [i, f] of filas.entries()) {
    try {
      await servicio.crearUsuario(payloadUsuario(f, "supervisor"));
      await servicio.asignarSupervisor({ Id: f.cedula });
    } catch (error) {
      errores.push({ fila: i + 1, etiqueta: f.nombre, motivo: sinCedulas(motivoDeError(error)) });
      if (esErrorDeBase(error)) break;
    }
  }
  return { errores };
}

export async function previsualizarCrearSupervisores(prisma: PrismaClient, ctx: ContextoAccion, filas: NuevoSupervisorMcp[]) {
  await asegurarPermiso(prisma, ctx, PERMISO);
  const out = await simularEnTransaccion(prisma, (tx) => procesarSupervisores(tx, ctx, filas));
  if (out.errores.length) throw errorDeLote(out.errores, "los supervisores");
  return {
    resumen: `Se crearán ${filas.length} supervisor(es): ${listaCorta(filas.map((f) => f.nombre))}. Quedan sin contraseña utilizable: restablécela en ControlApp para darles acceso.`,
    impacto: { supervisores: filas.map((f) => ({ nombre: f.nombre, cedula: ultimosDigitos(f.cedula) })) },
  };
}

export async function crearSupervisores(prisma: PrismaClient, ctx: ContextoAccion, filas: NuevoSupervisorMcp[]) {
  await asegurarPermiso(prisma, ctx, PERMISO);
  await ejecutarEnTransaccion(prisma, async (tx) => {
    const out = await procesarSupervisores(tx, ctx, filas);
    if (out.errores.length) throw errorDeLote(out.errores, "los supervisores");
  });
  return { supervisores: filas.length };
}
