// src/controller/actorModulo.ts
//
// Quién actúa en los módulos Piscinas y Comercial: id y rol del JWT, empresa
// resuelta en la base (nunca la que manda el cliente) y nombre para auditoría.
import type { Request } from "express";

import { prisma } from "../db/prisma";
import { empresaIdAutenticada } from "../middlewares/tenant.middleware";
import type { ActorAuditoria } from "../model/Auditoria";
import { PermissionService } from "../services/PermissionService";
import { resolverNombreUsuario } from "../utils/auditoria";

const permisos = new PermissionService(prisma);

/** ¿El actor tiene alguno de estos permisos (matriz efectiva de su empresa)? */
export async function actorTienePermiso(actor: ActorModulo, ...claves: string[]): Promise<boolean> {
  if (actor.rol === "gerente") return true;
  const efectivos = await permisos.getEffectivePermissionsForRole(actor.empresaId, actor.rol);
  return PermissionService.hasAnyPermission(efectivos, claves);
}

export type ActorModulo = {
  id: string;
  rol: string;
  empresaId: string;
  nombre: string | null;
};

export async function actorDesdeRequest(req: Request): Promise<ActorModulo> {
  const empresaId = await empresaIdAutenticada(req);
  const id = String(req.user?.sub ?? "").trim();
  const rol = String(req.user?.rol ?? "").trim().toLowerCase();
  return { id, rol, empresaId, nombre: await resolverNombreUsuario(id) };
}

export function actorAuditoriaDe(actor: ActorModulo): ActorAuditoria {
  return { id: actor.id, rol: actor.rol, nombre: actor.nombre };
}
