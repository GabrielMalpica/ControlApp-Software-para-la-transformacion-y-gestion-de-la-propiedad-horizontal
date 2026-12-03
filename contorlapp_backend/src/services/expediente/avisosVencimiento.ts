// src/services/expediente/avisosVencimiento.ts
//
// Avisos en la campanita de documentos laborales por vencer y vencidos
// (docs/expediente-laboral.md). Los corre la tarea horaria de los módulos
// (TareasProgramadasModulos) bajo su candado. Un aviso por documento, estado
// y destinatario: nunca se repite (al reemplazar el documento hay uno nuevo).
//
// Reciben el aviso los gerentes de la empresa y, si su rol tiene
// `expedientes.ver` en la matriz de la empresa, jefes de operaciones y
// supervisores, siempre dentro de la jerarquía (src/utils/jerarquiaRoles.ts).
import { EstadoDocumentoLaboral, Rol, type PrismaClient } from "@prisma/client";

import { motivoRechazoGestionUsuario } from "../../utils/jerarquiaRoles";
import type { NotificacionService } from "../NotificacionService";
import { PermissionService } from "../PermissionService";
import { hoyYmdBogota } from "../PlanillaPersonalService";
import { estadoDeDocumento } from "./estadoExpediente";

export const AVISO_EXPEDIENTE_POR_VENCER = "EXPEDIENTE_POR_VENCER";
export const AVISO_EXPEDIENTE_VENCIDO = "EXPEDIENTE_VENCIDO";

type Destinatario = { id: string; rol: string };

function fechaCorta(fecha: Date): string {
  const [y, m, d] = fecha.toISOString().slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** Gerentes activos y, si su rol tiene `expedientes.ver`, jefes y supervisores activos. */
export async function destinatariosExpediente(
  prisma: PrismaClient,
  empresaId: string,
  permisos: PermissionService = new PermissionService(prisma),
): Promise<Destinatario[]> {
  const conPermiso = async (rol: Rol) =>
    PermissionService.hasAnyPermission(await permisos.getEffectivePermissionsForRole(empresaId, rol), [
      "expedientes.ver",
    ]);
  const activo = { usuario: { activo: true } };
  const [gerentes, jefes, supervisores] = await Promise.all([
    prisma.gerente.findMany({ where: { empresaId, ...activo }, select: { id: true } }),
    (await conPermiso(Rol.jefe_operaciones))
      ? prisma.jefeOperaciones.findMany({ where: { empresaId, ...activo }, select: { id: true } })
      : Promise.resolve([]),
    (await conPermiso(Rol.supervisor))
      ? prisma.supervisor.findMany({ where: { empresaId, ...activo }, select: { id: true } })
      : Promise.resolve([]),
  ]);
  return [
    ...gerentes.map((g) => ({ id: g.id, rol: Rol.gerente as string })),
    ...jefes.map((j) => ({ id: j.id, rol: Rol.jefe_operaciones as string })),
    ...supervisores.map((s) => ({ id: s.id, rol: Rol.supervisor as string })),
  ];
}

/** ¿Este destinatario puede ver el expediente de esa persona? (misma regla que la API). */
function puedeVer(destinatario: Destinatario, persona: { id: string; rol: string }): boolean {
  if (destinatario.id === persona.id) return true; // su propio expediente: solo lectura
  return (
    motivoRechazoGestionUsuario({
      actor: { id: destinatario.id, rol: destinatario.rol },
      objetivoId: persona.id,
      rolActual: persona.rol,
    }) == null
  );
}

/**
 * Crea los avisos que falten. Solo documentos vigentes, de tipos activos que
 * vencen y de personas activas (de un retirado ya no importa que su curso
 * venza). Devuelve cuántas notificaciones creó.
 */
export async function avisarVencimientosExpediente(
  prisma: PrismaClient,
  notificaciones: NotificacionService,
  ahora: Date = new Date(),
): Promise<number> {
  const hoy = hoyYmdBogota(ahora);
  const limite = new Date(`${hoy}T00:00:00.000Z`);
  limite.setUTCDate(limite.getUTCDate() + 365); // el aviso más largo permitido

  const documentos = await prisma.documentoLaboral.findMany({
    where: {
      estado: EstadoDocumentoLaboral.VIGENTE,
      fechaVencimiento: { not: null, lte: limite },
      tipoDocumento: { manejaVencimiento: true, activo: true },
      usuario: { activo: true },
    },
    select: {
      id: true,
      empresaId: true,
      usuarioId: true,
      fechaVencimiento: true,
      tipoDocumento: { select: { nombre: true, manejaVencimiento: true, diasAvisoVencimiento: true } },
      usuario: { select: { nombre: true, rol: true } },
    },
    orderBy: { fechaVencimiento: "asc" },
  });

  const permisos = new PermissionService(prisma);
  const porEmpresa = new Map<string, Destinatario[]>();
  let creados = 0;

  for (const doc of documentos) {
    const { estado, diasParaVencer } = estadoDeDocumento(
      { fechaVencimiento: doc.fechaVencimiento, requiereActualizacion: false },
      doc.tipoDocumento,
      hoy,
    );
    if (estado !== "POR_VENCER" && estado !== "VENCIDO") continue;

    let destinatarios = porEmpresa.get(doc.empresaId);
    if (!destinatarios) {
      destinatarios = await destinatariosExpediente(prisma, doc.empresaId, permisos);
      porEmpresa.set(doc.empresaId, destinatarios);
    }
    const persona = { id: doc.usuarioId, rol: doc.usuario.rol };
    const candidatos = destinatarios.filter((d) => puedeVer(d, persona)).map((d) => d.id);
    if (!candidatos.length) continue;

    const tipo = estado === "VENCIDO" ? AVISO_EXPEDIENTE_VENCIDO : AVISO_EXPEDIENTE_POR_VENCER;
    const yaAvisados = await prisma.notificacion.findMany({
      where: { tipo, referenciaId: doc.id, usuarioId: { in: candidatos } },
      select: { usuarioId: true },
    });
    const avisados = new Set(yaAvisados.map((n) => n.usuarioId));
    const pendientes = candidatos.filter((id) => !avisados.has(id));
    if (!pendientes.length) continue;

    const fecha = fechaCorta(doc.fechaVencimiento!);
    const nombreTipo = doc.tipoDocumento.nombre;
    const cuando =
      estado === "VENCIDO"
        ? `venció el ${fecha}`
        : `vence el ${fecha} (${diasParaVencer === 0 ? "hoy" : diasParaVencer === 1 ? "mañana" : `en ${diasParaVencer} días`})`;
    creados += await notificaciones.crearParaUsuarios({
      usuarioIds: pendientes,
      tipo,
      titulo: estado === "VENCIDO" ? `Documento vencido: ${nombreTipo}` : `Documento por vencer: ${nombreTipo}`,
      mensaje: `${doc.usuario.nombre}: "${nombreTipo}" ${cuando}. Sube el nuevo en su expediente laboral.`.slice(0, 480),
      referenciaTipo: "DocumentoLaboral",
      referenciaId: doc.id,
      data: { usuarioId: doc.usuarioId, documentoId: doc.id },
    });
  }

  return creados;
}
