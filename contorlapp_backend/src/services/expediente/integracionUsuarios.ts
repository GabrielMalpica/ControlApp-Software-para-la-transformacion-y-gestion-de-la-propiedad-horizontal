// src/services/expediente/integracionUsuarios.ts
//
// Lo que la gestión de usuarios (GerenteServices) necesita del expediente
// laboral, sin depender del servicio completo: bloquear el borrado de quien
// tiene documentos, no apagar un curso con soporte vigente, reconstruir los
// interruptores al volver a operario y marcar certificados por actualizar
// cuando cambia una afiliación. Reglas en docs/expediente-laboral.md.
import { EstadoDocumentoLaboral, type Prisma, type PrismaClient } from "@prisma/client";

import {
  AccionAuditoria,
  EntidadAuditoria,
  ModuloAuditoria,
  type ActorAuditoria,
} from "../../model/Auditoria";
import {
  AFILIACION_POR_CODIGO,
  INTERRUPTOR_POR_CODIGO,
  type CampoAfiliacion,
  type InterruptorOperario,
} from "../../model/ExpedienteLaboral";
import { describirActor } from "../../utils/auditoria";
import { AuditoriaService } from "../AuditoriaService";
import { hoyYmdBogota } from "../PlanillaPersonalService";

type Cliente = PrismaClient | Prisma.TransactionClient;

const CODIGOS_INTERRUPTOR = Object.keys(INTERRUPTOR_POR_CODIGO);

/** 409 si la persona tiene documentos laborales (de cualquier estado). */
export async function asegurarSinExpedienteParaBorrar(cliente: Cliente, usuarioId: string): Promise<void> {
  const total = await cliente.documentoLaboral.count({ where: { usuarioId } });
  if (total > 0) {
    throw Object.assign(
      new Error(
        "Esta persona tiene expediente laboral: desactívala en lugar de eliminarla. Sus documentos se conservan.",
      ),
      { status: 409, code: "USUARIO_CON_EXPEDIENTE" },
    );
  }
}

/** Interruptores del operario con soporte vigente, con el nombre del tipo. */
export async function interruptoresConSoporte(
  cliente: Cliente,
  usuarioId: string,
): Promise<Map<InterruptorOperario, string>> {
  const docs = await cliente.documentoLaboral.findMany({
    where: {
      usuarioId,
      estado: EstadoDocumentoLaboral.VIGENTE,
      tipoDocumento: { codigo: { in: CODIGOS_INTERRUPTOR } },
    },
    select: { tipoDocumento: { select: { codigo: true, nombre: true } } },
  });
  const salida = new Map<InterruptorOperario, string>();
  for (const doc of docs) {
    const campo = INTERRUPTOR_POR_CODIGO[doc.tipoDocumento.codigo];
    if (campo) salida.set(campo, doc.tipoDocumento.nombre);
  }
  return salida;
}

/**
 * Un curso o examen con soporte vigente no se apaga desde el formulario del
 * operario: primero se anula el documento (queda la razón en el expediente).
 */
export async function asegurarPuedeApagarInterruptores(
  cliente: Cliente,
  usuarioId: string,
  cambios: Partial<Record<InterruptorOperario, boolean>>,
): Promise<void> {
  const apagados = (Object.entries(cambios) as Array<[InterruptorOperario, boolean | undefined]>)
    .filter(([, valor]) => valor === false)
    .map(([campo]) => campo);
  if (!apagados.length) return;
  const conSoporte = await interruptoresConSoporte(cliente, usuarioId);
  const bloqueado = apagados.find((campo) => conSoporte.has(campo));
  if (bloqueado) {
    throw Object.assign(
      new Error(
        `Tiene un soporte vigente de "${conSoporte.get(bloqueado)}" en el expediente laboral: anula ese documento para quitarlo.`,
      ),
      { status: 409, code: "INTERRUPTOR_CON_SOPORTE" },
    );
  }
}

/** Enciende el interruptor del operario que corresponde al código, si tiene uno. */
export async function encenderInterruptorPorCodigo(
  tx: Prisma.TransactionClient,
  codigo: string,
  usuarioId: string,
): Promise<InterruptorOperario | null> {
  const campo = INTERRUPTOR_POR_CODIGO[codigo];
  if (!campo) return null;
  const { count } = await tx.operario.updateMany({
    where: { id: usuarioId, [campo]: false },
    data: { [campo]: true },
  });
  return count > 0 ? campo : null;
}

function textoEntidad(valor: string | null | undefined): string {
  return valor ? valor.replace(/_/g, " ") : "ninguna";
}

function fechaCorta(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
}

/**
 * Si cambió la EPS, la ARL, el fondo o la caja y hay un certificado vigente,
 * queda "por actualizar" con el motivo. Se limpia al reemplazarlo.
 * Devuelve cuántos certificados se marcaron.
 */
export async function marcarCertificadosPorActualizar(
  tx: Prisma.TransactionClient,
  params: {
    usuarioId: string;
    antes: Partial<Record<CampoAfiliacion, string | null>>;
    despues: Partial<Record<CampoAfiliacion, string | null>>;
    actor?: ActorAuditoria | null;
  },
): Promise<number> {
  let marcados = 0;
  const hoy = fechaCorta(hoyYmdBogota());

  for (const [codigo, { campo, etiqueta }] of Object.entries(AFILIACION_POR_CODIGO)) {
    if (!Object.prototype.hasOwnProperty.call(params.despues, campo)) continue;
    const antes = params.antes[campo] ?? null;
    const despues = params.despues[campo] ?? null;
    if (antes === despues) continue;

    const docs = await tx.documentoLaboral.findMany({
      where: {
        usuarioId: params.usuarioId,
        estado: EstadoDocumentoLaboral.VIGENTE,
        tipoDocumento: { codigo },
      },
      select: { id: true, empresaId: true, version: true, tipoDocumento: { select: { nombre: true } } },
    });
    if (!docs.length) continue;

    const motivo = `Cambió ${etiqueta} de ${textoEntidad(antes)} a ${textoEntidad(despues)} el ${hoy}.`;
    await tx.documentoLaboral.updateMany({
      where: { id: { in: docs.map((d) => d.id) }, estado: EstadoDocumentoLaboral.VIGENTE },
      data: { requiereActualizacion: true, motivoActualizacion: motivo },
    });
    marcados += docs.length;

    const auditoria = new AuditoriaService(tx);
    for (const doc of docs) {
      await auditoria.registrarEstricto({
        modulo: ModuloAuditoria.PERSONAL,
        entidad: EntidadAuditoria.EXPEDIENTE_LABORAL,
        entidadId: params.usuarioId,
        accion: AccionAuditoria.EDITAR,
        empresaId: doc.empresaId,
        actor: params.actor ?? null,
        descripcion: `${describirActor(params.actor)} cambió ${etiqueta} en la hoja de vida: "${doc.tipoDocumento.nombre}" quedó por actualizar.`,
        metadataJson: { documentoId: doc.id, version: doc.version, requiereActualizacion: true, motivo },
      });
    }
  }

  return marcados;
}

/** ¿Tiene un curso de salvamento acuático vigente y sin vencer en su expediente? */
export async function tieneCursoSalvamentoVigente(
  cliente: Cliente,
  usuarioId: string,
  hoyYmd: string = hoyYmdBogota(),
): Promise<boolean> {
  const hoy = new Date(`${hoyYmd}T00:00:00.000Z`);
  const vigentes = await cliente.documentoLaboral.count({
    where: {
      usuarioId,
      estado: EstadoDocumentoLaboral.VIGENTE,
      tipoDocumento: { codigo: "CURSO_SALVAMENTO_ACUATICO" },
      OR: [{ fechaVencimiento: null }, { fechaVencimiento: { gte: hoy } }],
    },
  });
  return vigentes > 0;
}

/**
 * Aviso (no bloquea) al dejar a alguien en una plaza de salvavidas sin curso
 * de salvamento vigente en su expediente. Null si no aplica.
 */
export async function advertenciaPlazaSalvavidas(
  cliente: Cliente,
  plaza: { roles: readonly string[]; operarioId: string | null },
): Promise<string | null> {
  if (!plaza.operarioId || !plaza.roles.includes("SALVAVIDAS")) return null;
  if (await tieneCursoSalvamentoVigente(cliente, plaza.operarioId)) return null;
  const persona = await cliente.usuario.findUnique({
    where: { id: plaza.operarioId },
    select: { nombre: true },
  });
  return `${persona?.nombre ?? "Esta persona"} no tiene un curso de salvamento acuático vigente en su expediente laboral. La plaza quedó asignada; sube el soporte cuando lo tengas.`;
}
