import type { PrismaClient } from "@prisma/client";
import {
  Rol,
  TipoFuncion,
  EstadoTarea,
  EstadoUsoHerramienta,
  JornadaLaboral,
  PatronJornada,
  TipoUnidadResidencial,
  DiaSemana,
  TipoMovimientoInsumo,
} from "@prisma/client";
import bcrypt from "bcrypt";
import { Prisma } from "@prisma/client";
import * as XLSX from "xlsx";

import {
  CrearUsuarioDTO,
  EditarUsuarioDTO,
  usuarioPublicSelect,
  toUsuarioPublico,
  UsuarioPublico,
} from "../model/Usuario";
import {
  AccionAuditoria,
  EntidadAuditoria,
  ModuloAuditoria,
  type ActorAuditoria,
  type RegistroAuditoria,
} from "../model/Auditoria";
import { AuditoriaService } from "./AuditoriaService";
import {
  asegurarPuedeApagarInterruptores,
  asegurarSinExpedienteParaBorrar,
  interruptoresConSoporte,
  marcarCertificadosPorActualizar,
} from "./expediente/integracionUsuarios";
import { describirActor } from "../utils/auditoria";
import {
  etiquetaRol,
  motivoRechazoGestionUsuario,
  normalizarRol,
} from "../utils/jerarquiaRoles";

import { CrearGerenteDTO } from "../model/Gerente";
import {
  CrearAdministradorDTO,
  EditarAdministradorDTO,
  ReemplazarAdministradoresDTO,
} from "../model/Administrador";
import { CrearJefeOperacionesDTO } from "../model/JefeOperaciones";
import { CrearSupervisorDTO, EditarSupervisorDTO } from "../model/Supervisor";
import {
  CrearOperarioDTO,
  EditarOperarioDTO,
  CerrarTareasAbiertasDTO,
  TrasladarOperarioDTO,
  operarioPublicSelect,
} from "../model/Operario";

import {
  conjuntoPublicSelect,
  CrearConjuntoDTO,
  EditarConjuntoDTO,
  HorarioDTO,
  toConjuntoPublico,
} from "../model/Conjunto";
import { necesidadPublicSelect } from "../model/ConjuntoNecesidad";
import { ConjuntoExcelTemplateService } from "./ConjuntoExcelTemplateService";
import {
  ConjuntoCargaMasivaService,
  type HojasCargaConjunto,
  type OpcionesCargaConjunto,
} from "./ConjuntoCargaMasivaService";
import {
  aplicarCambioTareaEnRecursos,
  cancelarReservasDeTareas,
  reservarRecursosDeTareaManual,
  reubicarReservasDeTarea,
} from "./ReservaRecursoService";
import {
  alcanceMutacionTareasDeServicio,
  exigirConjuntoDestinoEnAlcance,
  recursoFueraDeEmpresa,
  validarRelacionesDeTarea,
} from "./TareaServices";

import { CrearTareaDTO, EditarTareaDTO } from "../model/Tarea";
import { exigirLugarParaToma } from "./piscinas/tomaParametros";
import {
  CargaMasivaResidentesBodyDTO,
  CrearResidenteManualDTO,
  EditarResidenteDTO,
  ListarResidentesQueryDTO,
  type CrearResidenteManualInput,
  residentePublicSelect,
} from "../model/Residente";

import { CrearInsumoDTO, insumoPublicSelect } from "../model/Insumo";

import { z } from "zod";
import {
  Bloqueo,
  buildAgendaPorOperarioDia,
  buscarHuecoDiaConSplitEarliest,
  dateToDiaSemana,
  isFestivoDate,
  Intervalo,
  mergeIntervalos,
  toMin,
  toMinOfDaySafe,
} from "../utils/schedulerUtils";
import {
  buildBloqueosPorDescanso,
  buildBloqueosPorPatronJornada,
} from "./DefinicionTareaPreventivaService";
import { NotificacionService } from "./NotificacionService";
import { whereUsuariosDeEmpresa } from "./PlanillaPersonalService";
import { sincronizarActividadesConTitularDePlaza } from "./PlazaTitularSync";
import {
  construirRutaElemento,
  elementoParentChainInclude,
  elementoTreeInclude,
  operarioResumenSelect,
  supervisorResumenSelect,
  usuarioSinContrasenaSelect,
} from "../utils/elementoHierarchy";
import {
  evaluarIntervaloEnDisponibilidad,
  obtenerIntervalosEfectivosProgramacion,
  validarLimiteSemanalOperarios,
  validarOperariosDisponiblesEnFecha,
  operariosPuedenTrabajarFestivo,
} from "../utils/operarioAvailability";
import {
  buscarHuecoLibreDia,
  calcularImpactoCorrectiva,
  type TareaAgendaImpacto,
} from "../utils/impactoCorrectiva";
import { PermissionService } from "./PermissionService";
import { invalidarEstadoSesion } from "./SesionService";
import { invalidarEstadoMcp } from "../mcp/estado";
import { resolverCoordenadasDesdeMaps } from "../utils/ubicacionMaps";
import {
  normalizeCell,
  normalizeHeader,
  normalizeLocationPart,
} from "../utils/excelParsing";

const MENSAJE_MOTIVO_CORTO = "El motivo del reemplazo debe tener al menos 3 caracteres.";

export const AsignarConReemplazoDTO = z.object({
  tarea: CrearTareaDTO,
  reemplazarIds: z.array(z.number().int().positive()).min(1),
  motivoReemplazo: z.string().trim().min(3, MENSAJE_MOTIVO_CORTO).max(500).optional(),
});

const AsignarConReemplazoV2DTO = z.object({
  tarea: CrearTareaDTO,
  reemplazarIds: z.array(z.number().int().positive()).min(1),
  motivoReemplazo: z.string().trim().min(3, MENSAJE_MOTIVO_CORTO).max(500).optional(),
  motivo: z.string().trim().min(3, MENSAJE_MOTIVO_CORTO).max(500).optional(),
  accionReemplazadas: z.enum(["REPROGRAMAR", "CANCELAR"]).optional(),
  reprogramaciones: z
    .array(
      z.object({
        tareaId: z.number().int().positive(),
        fechaInicio: z.coerce.date(),
        fechaFin: z.coerce.date(),
      }),
    )
    .optional(),
});

const AgregarInsumoAConjuntoDTO = z.object({
  conjuntoId: z.string().min(3),
  insumoId: z.number().int().positive(),
  cantidad: z.number().int().positive(),
});

type ReemplazoPropuesta =
  | {
      ok: true;
      mode: "CREADA_SIN_REEMPLAZO";
      createdP1Id: number;
      message: string;

      // Ã¢Å“â€¦ NUEVO: info UX (solo si se moviÃƒÂ³)
      ajustadaAutomaticamente?: boolean;
      motivoAjuste?: string;

      // Ã¢Å“â€¦ NUEVO: solicitado vs asignado
      solicitadaInicio?: Date;
      solicitadaFin?: Date;
      asignadaInicio?: Date;
      asignadaFin?: Date;
    }
  | {
      ok: true;
      mode: "AUTO_REEMPLAZO_P3";
      createdP1Id: number;
      reemplazadasIds: number[];
      info: {
        motivo: string;
        reemplazadas: Array<{
          id: number;
          prioridad: number;
          descripcion: string;
          fechaInicio: Date;
          fechaFin: Date;
        }>;
      };
    }
  | {
      ok: true;
      mode: "REQUIERE_CONFIRMACION_P2" | "REQUIERE_CONFIRMACION_P1";
      message: string;
      prioridadObjetivo: 1 | 2;
      estiloConfirmacion: "warning" | "danger";
      colorConfirmacion: "amber" | "red";
      tituloConfirmacion: string;
      requiereMotivo: boolean;
      opciones: Array<{
        reemplazarIds: number[];
        resumen: string;
        tareas: Array<{
          id: number;
          tipo: string;
          prioridad: number;
          descripcion: string;
          fechaInicio: Date;
          fechaFin: Date;
        }>;
      }>;
      slotSugerido?: { fechaInicio: Date; fechaFin: Date };
    }
  | {
      ok: false;
      reason: "NO_ES_P1" | "SIN_CONJUNTO" | "SIN_HUECO";
      message: string;
    };

type ResidenteFilaError = {
  fila: number;
  cedula: string;
  nombre: string;
  correo: string;
  motivo: string;
};

type PrismaWriteClient = PrismaClient | Prisma.TransactionClient;

type ResidentLocation = {
  tipoUnidad: TipoUnidadResidencial;
  sector: string | null;
  unidad: string;
};

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

/** Campos del usuario que se guardan en auditoria. Nunca la contrasena ni su hash. */
const usuarioAuditoriaSelect = {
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
} as const;

type UsuarioAuditable = Record<string, unknown> & {
  id: string;
  nombre?: string | null;
  rol: string;
  activo?: boolean | null;
};

/** Copia JSON-segura (BigInt y fechas a texto) de los campos auditables de un usuario. */
function snapshotUsuario(row: Record<string, unknown>): Record<string, unknown> {
  const salida: Record<string, unknown> = {};
  for (const campo of Object.keys(usuarioAuditoriaSelect)) {
    if (!(campo in row)) continue;
    const valor = row[campo];
    salida[campo] =
      typeof valor === "bigint"
        ? valor.toString()
        : valor instanceof Date
          ? valor.toISOString()
          : (valor ?? null);
  }
  return salida;
}

function describirUsuario(usuario: { id: string; nombre?: string | null }): string {
  const nombre = String(usuario.nombre ?? "").trim();
  return nombre ? `${nombre} (${usuario.id})` : usuario.id;
}

function errorProhibido(message: string): Error {
  return Object.assign(new Error(message), { status: 403 });
}

function errorConEstado(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

function normalizarPatronJornada(
  jornadaLaboral: JornadaLaboral | null | undefined,
  patronJornada: PatronJornada | null | undefined,
): PatronJornada | null {
  return jornadaLaboral === JornadaLaboral.MEDIO_TIEMPO
    ? (patronJornada ?? null)
    : null;
}

const ESTADOS_TAREA_ACTIVOS = [
  EstadoTarea.ASIGNADA,
  EstadoTarea.EN_PROCESO,
] as const;

const ESTADOS_NO_BLOQUEAN_AGENDA = [
  EstadoTarea.PENDIENTE_REPROGRAMACION,
  EstadoTarea.COMPLETADA,
  EstadoTarea.APROBADA,
  EstadoTarea.RECHAZADA,
  EstadoTarea.NO_COMPLETADA,
  EstadoTarea.PENDIENTE_APROBACION,
] as const;

const ESTADOS_REEMPLAZABLES = [
  EstadoTarea.ASIGNADA,
  EstadoTarea.EN_PROCESO,
] as const;

const ESTADOS_BLOQUEADOS_PARA_REEMPLAZO = [
  EstadoTarea.APROBADA,
  EstadoTarea.PENDIENTE_REPROGRAMACION,
] as const;

/** "1 h 30 min", "45 min", "42 h". */
function formatoHoras(minutos: number): string {
  const total = Math.max(0, Math.round(minutos));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export class GerenteService {
  private permissionService: PermissionService;

  constructor(
    private prisma: PrismaClient,
    private readonly empresaIdAutenticada?: string,
    /** Quien hace la peticion. Obligatorio para gestionar usuarios; el resto no lo usa. */
    private readonly actor?: ActorAuditoria,
  ) {
    this.permissionService = new PermissionService(prisma);
  }

  /**
   * Construido con el cliente de una transacción abierta (lote del MCP), el
   * servicio escribe en ella; si no, abre la suya como siempre.
   */
  private enTransaccion<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    if (typeof (this.prisma as { $transaction?: unknown }).$transaction === "function") {
      return this.prisma.$transaction(fn);
    }
    return fn(this.prisma as unknown as Prisma.TransactionClient);
  }

  /**
   * Regla de jerarquia para gestionar usuarios. Vive en el servicio y no solo en
   * la ruta porque `usuarios.gestionar` se puede delegar desde la matriz de
   * permisos. El rol del actor se lee de la base y no del token, por si cambio
   * despues de iniciar sesion. Un rechazo queda en auditoria (best-effort).
   */
  private async asegurarJerarquia(params: {
    operacion: string;
    usuarioId: string;
    /** true al crear: el usuario aun no existe y no puede ser el propio actor. */
    nuevo?: boolean;
    rolActual?: string | null;
    rolNuevo?: string | null;
    cambiaActivo?: boolean;
    elimina?: boolean;
  }): Promise<void> {
    const actorId = String(this.actor?.id ?? "").trim();
    let motivo: string | null;

    if (!actorId) {
      motivo = "No se pudo identificar quién hace el cambio. Vuelve a iniciar sesión.";
    } else {
      const actor = await this.prisma.usuario.findUnique({
        where: { id: actorId },
        select: { rol: true, activo: true },
      });
      motivo =
        !actor || actor.activo === false
          ? "Tu usuario no está activo para gestionar usuarios."
          : motivoRechazoGestionUsuario({
              actor: { id: actorId, rol: actor.rol },
              objetivoId: params.nuevo ? null : params.usuarioId,
              rolActual: params.rolActual,
              rolNuevo: params.rolNuevo,
              cambiaActivo: params.cambiaActivo,
              elimina: params.elimina,
            });
    }

    if (!motivo) return;

    await new AuditoriaService(this.prisma).registrar({
      modulo: ModuloAuditoria.SEGURIDAD,
      entidad: EntidadAuditoria.USUARIO,
      entidadId: params.usuarioId,
      accion: AccionAuditoria.GESTION_DENEGADA,
      empresaId: this.empresaIdAutenticada ?? null,
      actor: this.actor ?? null,
      descripcion: `${describirActor(this.actor)} intentó ${params.operacion} ${params.usuarioId} y se rechazó: ${motivo}`,
      metadataJson: {
        operacion: params.operacion,
        rolActual: params.rolActual ?? null,
        rolNuevo: params.rolNuevo ?? null,
        cambiaActivo: params.cambiaActivo ?? false,
        elimina: params.elimina ?? false,
        motivo,
      },
    });
    throw errorProhibido(motivo);
  }

  /**
   * Evento de gestion de usuarios dentro de la transaccion de la operacion: si
   * la auditoria no se puede escribir, el cambio tampoco se aplica.
   */
  private async auditarUsuarios(
    tx: Prisma.TransactionClient,
    evento: Omit<RegistroAuditoria, "actor" | "empresaId">,
  ): Promise<void> {
    await new AuditoriaService(tx).registrarEstricto({
      empresaId: this.empresaIdAutenticada ?? null,
      actor: this.actor ?? null,
      ...evento,
    });
  }

  /**
   * Una edicion puede dejar hasta tres eventos: datos (EDITAR), rol
   * (CAMBIAR_ROL, en SEGURIDAD) y estado (ACTIVAR/DESACTIVAR). Solo se guardan
   * los campos que cambiaron.
   */
  private async auditarEdicionUsuario(
    tx: Prisma.TransactionClient,
    antesRow: UsuarioAuditable,
    despuesRow: UsuarioAuditable | null,
    extra: Record<string, unknown> = {},
    /** Campos del perfil (p. ej. funciones del operario) que no estan en Usuario. */
    cambiosPerfil: Record<string, { antes: unknown; despues: unknown }> = {},
  ): Promise<void> {
    if (!despuesRow) return;
    const antes = snapshotUsuario(antesRow);
    const despues = snapshotUsuario(despuesRow);
    const quien = describirActor(this.actor);
    const objetivo = describirUsuario(despuesRow);

    const camposEditados = Object.keys(despues).filter(
      (campo) => campo !== "rol" && campo !== "activo" && antes[campo] !== despues[campo],
    );
    const camposPerfil = Object.keys(cambiosPerfil);
    const extraConDatos = Object.fromEntries(
      Object.entries(extra).filter(([, valor]) => valor !== undefined && valor !== false),
    );

    if (camposEditados.length || camposPerfil.length || Object.keys(extraConDatos).length) {
      await this.auditarUsuarios(tx, {
        modulo: ModuloAuditoria.PERSONAL,
        entidad: EntidadAuditoria.USUARIO,
        entidadId: despuesRow.id,
        accion: AccionAuditoria.EDITAR,
        descripcion: `${quien} editó al usuario ${objetivo}.`,
        datosAntes: {
          ...Object.fromEntries(camposEditados.map((c) => [c, antes[c]])),
          ...Object.fromEntries(camposPerfil.map((c) => [c, cambiosPerfil[c].antes])),
        },
        datosDespues: {
          ...Object.fromEntries(camposEditados.map((c) => [c, despues[c]])),
          ...Object.fromEntries(camposPerfil.map((c) => [c, cambiosPerfil[c].despues])),
        },
        metadataJson: { campos: [...camposEditados, ...camposPerfil], ...extraConDatos },
      });
    }

    if (antes.rol !== despues.rol) {
      await this.auditarUsuarios(tx, {
        modulo: ModuloAuditoria.SEGURIDAD,
        entidad: EntidadAuditoria.USUARIO,
        entidadId: despuesRow.id,
        accion: AccionAuditoria.CAMBIAR_ROL,
        descripcion: `${quien} cambió el rol de ${objetivo} de ${etiquetaRol(String(antes.rol))} a ${etiquetaRol(String(despues.rol))}.`,
        datosAntes: { rol: antes.rol },
        datosDespues: { rol: despues.rol },
      });
    }

    if (antes.activo !== despues.activo) {
      await this.auditarUsuarios(tx, {
        modulo: ModuloAuditoria.PERSONAL,
        entidad: EntidadAuditoria.USUARIO,
        entidadId: despuesRow.id,
        accion: despues.activo ? AccionAuditoria.ACTIVAR : AccionAuditoria.DESACTIVAR,
        descripcion: `${quien} ${despues.activo ? "activó" : "desactivó"} al usuario ${objetivo}.`,
        datosAntes: { activo: antes.activo },
        datosDespues: { activo: despues.activo },
      });
    }
  }

  private async auditarAsignacionPerfil(
    tx: Prisma.TransactionClient,
    usuario: { id: string; nombre?: string | null; rol: string },
    perfil: Rol,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    await this.auditarUsuarios(tx, {
      modulo: ModuloAuditoria.PERSONAL,
      entidad: EntidadAuditoria.USUARIO,
      entidadId: usuario.id,
      accion: AccionAuditoria.ASIGNAR_PERFIL,
      descripcion: `${describirActor(this.actor)} asignó el perfil de ${etiquetaRol(perfil)} a ${describirUsuario(usuario)}.`,
      datosDespues: { perfil },
      metadataJson: Object.keys(metadata).length ? metadata : undefined,
    });
  }

  /**
   * Valida la jerarquia antes de eliminar y devuelve los datos del usuario para
   * auditar dentro de la transaccion de borrado. Si el usuario no existe se deja
   * que la eliminacion falle como antes.
   */
  private async prepararEliminacionUsuario(
    usuarioId: string,
    rolEsperado: Rol,
  ): Promise<UsuarioAuditable | null> {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
      select: usuarioAuditoriaSelect,
    });
    await this.asegurarJerarquia({
      operacion: "eliminar al usuario",
      usuarioId,
      rolActual: usuario?.rol ?? rolEsperado,
      elimina: true,
    });
    // El expediente laboral no se pierde con un borrado: quien tiene
    // documentos se desactiva (la base también lo impide).
    await asegurarSinExpedienteParaBorrar(this.prisma, usuarioId);
    return usuario;
  }

  private async auditarEliminacionUsuario(
    tx: Prisma.TransactionClient,
    usuario: UsuarioAuditable | null,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    if (!usuario) return;
    await this.auditarUsuarios(tx, {
      modulo: ModuloAuditoria.PERSONAL,
      entidad: EntidadAuditoria.USUARIO,
      entidadId: usuario.id,
      accion: AccionAuditoria.ELIMINAR,
      descripcion: `${describirActor(this.actor)} eliminó al usuario ${describirUsuario(usuario)} (${etiquetaRol(usuario.rol)}).`,
      datosAntes: snapshotUsuario(usuario),
      metadataJson: Object.keys(metadata).length ? metadata : undefined,
    });
  }

  private async obtenerEmpresaIdParaCambioRol(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<string> {
    const [gerente, jefe, supervisor, operario] = await Promise.all([
      tx.gerente.findUnique({ where: { id: userId }, select: { empresaId: true } }),
      tx.jefeOperaciones.findUnique({ where: { id: userId }, select: { empresaId: true } }),
      tx.supervisor.findUnique({ where: { id: userId }, select: { empresaId: true } }),
      tx.operario.findUnique({ where: { id: userId }, select: { empresaId: true } }),
    ]);

    return (
      gerente?.empresaId ??
      jefe?.empresaId ??
      supervisor?.empresaId ??
      operario?.empresaId ??
      (await this.resolverEmpresaNit())
    );
  }

  private async validarCambioRolSeguro(
    tx: Prisma.TransactionClient,
    userId: string,
    currentRole: Rol,
    nextRole: Rol,
  ) {
    if (currentRole === nextRole) return;

    if (currentRole === Rol.administrador) {
      const total = await tx.conjunto.count({ where: { administradorId: userId } });
      if (total > 0) {
        throw new Error(
          'No se puede cambiar el rol de este administrador porque tiene conjuntos asignados.',
        );
      }
    }

    if (currentRole === Rol.supervisor) {
      const [tareasActivas, preventivasActivas] = await Promise.all([
        tx.tarea.count({
          where: { supervisorId: userId, estado: { in: [...ESTADOS_TAREA_ACTIVOS] } },
        }),
        tx.definicionTareaPreventiva.count({ where: { supervisorId: userId, activo: true } }),
      ]);

      if (tareasActivas > 0 || preventivasActivas > 0) {
        throw new Error(
          'No se puede cambiar el rol de este supervisor porque tiene tareas o preventivas activas asignadas.',
        );
      }
    }

    if (currentRole === Rol.operario) {
      const [
        tareasActivas,
        preventivasActivas,
        conjuntosAsignados,
        solicitudesMaquinaria,
        maquinariaAsignada,
      ] = await Promise.all([
        tx.tarea.count({
          where: { operarios: { some: { id: userId } }, estado: { in: [...ESTADOS_TAREA_ACTIVOS] } },
        }),
        tx.definicionTareaPreventiva.count({
          where: { operarios: { some: { id: userId } }, activo: true },
        }),
        tx.conjunto.count({ where: { operarios: { some: { id: userId } } } }),
        tx.solicitudMaquinaria.count({ where: { operarioId: userId } }),
        tx.maquinaria.count({ where: { operarioId: userId } }),
      ]);

      if (
        tareasActivas > 0 ||
        preventivasActivas > 0 ||
        conjuntosAsignados > 0 ||
        solicitudesMaquinaria > 0 ||
        maquinariaAsignada > 0
      ) {
        throw new Error(
          'No se puede cambiar el rol de este operario porque tiene asignaciones activas, conjuntos, solicitudes o maquinaria asociada.',
        );
      }
    }
  }

  private async sincronizarPerfilRol(
    tx: Prisma.TransactionClient,
    userId: string,
    currentRole: Rol,
    nextRole: Rol,
  ) {
    if (currentRole === nextRole) return;

    await this.validarCambioRolSeguro(tx, userId, currentRole, nextRole);

    switch (currentRole) {
      case Rol.gerente:
        await tx.gerente.deleteMany({ where: { id: userId } });
        break;
      case Rol.administrador:
        await tx.administrador.deleteMany({ where: { id: userId } });
        break;
      case Rol.jefe_operaciones:
        await tx.jefeOperaciones.deleteMany({ where: { id: userId } });
        break;
      case Rol.supervisor:
        await tx.supervisor.deleteMany({ where: { id: userId } });
        break;
      case Rol.operario:
        await tx.operario.deleteMany({ where: { id: userId } });
        break;
      case Rol.residente:
        await tx.residente.deleteMany({ where: { id: userId } });
        break;
    }

    const empresaId = await this.obtenerEmpresaIdParaCambioRol(tx, userId);

    switch (nextRole) {
      case Rol.gerente:
        await tx.gerente.create({ data: { id: userId, empresaId } });
        break;
      case Rol.administrador:
        await tx.administrador.create({ data: { id: userId } });
        break;
      case Rol.jefe_operaciones:
        await tx.jefeOperaciones.create({ data: { id: userId, empresaId } });
        break;
      case Rol.supervisor:
        await tx.supervisor.create({ data: { id: userId, empresaId } });
        break;
      case Rol.operario: {
        // Quien vuelve a ser operario conserva sus cursos y examen si el
        // expediente laboral tiene el soporte vigente.
        const conSoporte = await interruptoresConSoporte(tx, userId);
        await tx.operario.create({
          data: {
            id: userId,
            empresaId,
            funciones: [],
            cursoSalvamentoAcuatico: conSoporte.has("cursoSalvamentoAcuatico"),
            cursoAlturas: conSoporte.has("cursoAlturas"),
            examenIngreso: conSoporte.has("examenIngreso"),
            fechaIngreso: new Date(),
          },
        });
        break;
      }
      case Rol.residente:
        // Residente debe crearse con datos completos, no desde cambio de rol
        break;
    }
  }

  private async resolverEmpresaNit(): Promise<string> {
    const empresaId = String(this.empresaIdAutenticada ?? "").trim();
    if (!empresaId) {
      throw new Error("No se pudo identificar la empresa autenticada.");
    }

    const empresa = await this.prisma.empresa.findUnique({
      where: { nit: empresaId },
      select: { nit: true },
    });
    if (!empresa) throw new Error("Empresa autenticada no encontrada.");
    return empresa.nit;
  }

  private resolverUbicacionResidente(input: {
    tipoUnidad?: TipoUnidadResidencial | null;
    sector?: string | null;
    unidad?: string | null;
    torre?: string | null;
    apartamento?: string | null;
    casa?: string | null;
  }): ResidentLocation {
    const tipoUnidad = input.tipoUnidad ?? null;
    const sector = normalizeLocationPart(input.sector);
    const unidad = normalizeLocationPart(input.unidad);
    const torre = normalizeLocationPart(input.torre);
    const apartamento = normalizeLocationPart(input.apartamento);
    const casa = normalizeLocationPart(input.casa);

    if (tipoUnidad != null) {
      if (!unidad) {
        throw new Error("La unidad residencial es obligatoria");
      }

      return {
        tipoUnidad,
        sector: sector || null,
        unidad,
      };
    }

    if (casa) {
      return {
        tipoUnidad: TipoUnidadResidencial.CASA,
        sector: null,
        unidad: casa,
      };
    }

    if (apartamento) {
      return {
        tipoUnidad: TipoUnidadResidencial.APARTAMENTO,
        sector: torre || null,
        unidad: apartamento,
      };
    }

    throw new Error(
      "Debes enviar tipoUnidad + unidad, o usar las columnas torre/apartamento o casa",
    );
  }

  private async resolverConjuntoPermitido(actorUserId: string, conjuntoId: string) {
    const [actor, conjunto] = await Promise.all([
      this.prisma.usuario.findUnique({
        where: { id: actorUserId },
        select: { id: true, rol: true },
      }),
      this.prisma.conjunto.findUnique({
        where: { nit: conjuntoId },
        select: {
          nit: true,
          nombre: true,
          empresaId: true,
          administradorId: true,
        },
      }),
    ]);

    if (!actor) throw new Error("Usuario solicitante no encontrado");
    if (!conjunto) throw new Error("Conjunto no encontrado");

    const actorRole = String(actor.rol).trim().toLowerCase();
    if (actorRole === Rol.gerente) {
      return conjunto;
    }

    if (actorRole === Rol.administrador) {
      if (conjunto.administradorId !== actorUserId) {
        throw new Error("No puedes gestionar residentes de un conjunto que no tienes asignado");
      }
      return conjunto;
    }

    const actorEmpresaId = await this.permissionService.resolveEmpresaIdForUser(
      actorUserId,
      actor.rol,
    );

    if (!conjunto.empresaId || actorEmpresaId !== conjunto.empresaId.trim()) {
      throw new Error("No puedes gestionar residentes de un conjunto fuera de tu empresa");
    }

    return conjunto;
  }

  private async crearUsuarioYResidente(
    tx: Prisma.TransactionClient,
    payload: {
      conjuntoId: string;
      cedula: string;
      nombre: string;
      correo: string;
      telefono?: string | null;
      location: ResidentLocation;
    },
  ) {
    const cedula = payload.cedula.trim();
    const nombre = payload.nombre.trim();
    const correo = normalizeEmail(payload.correo);
    const telefono = normalizeCell(payload.telefono);

    const [existeId, existeCorreo, existeResidente] = await Promise.all([
      tx.usuario.findUnique({ where: { id: cedula }, select: { id: true } }),
      tx.usuario.findUnique({ where: { correo }, select: { id: true } }),
      tx.residente.findUnique({ where: { id: cedula }, select: { id: true } }),
    ]);

    if (existeId || existeResidente) {
      throw new Error("Ya existe un usuario con esa cedula");
    }

    if (existeCorreo) {
      throw new Error("Ya existe un usuario con ese correo");
    }

    const hash = await bcrypt.hash(cedula, 10);
    const telefonoBigInt = telefono ? BigInt(telefono.replace(/\D/g, "") || "0") : BigInt(0);

    await tx.usuario.create({
      data: {
        id: cedula,
        nombre,
        correo,
        contrasena: hash,
        rol: Rol.residente,
        activo: true,
        requiereCambioContrasena: true,
        telefono: telefonoBigInt,
        fechaNacimiento: new Date("1900-01-01T00:00:00.000Z"),
      },
    });

    return tx.residente.create({
      data: {
        id: cedula,
        conjuntoId: payload.conjuntoId,
        tipoUnidad: payload.location.tipoUnidad,
        sector: payload.location.sector,
        unidad: payload.location.unidad,
        telefonoContacto: telefono || null,
      },
      select: residentePublicSelect,
    });
  }

  private mapResidentRow(raw: Record<string, unknown>) {
    const mapped: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw)) {
      mapped[normalizeHeader(key)] = normalizeCell(value);
    }

    const cedula = mapped.cedula || mapped.id || mapped.documento || mapped.identificacion || "";
    const nombre = mapped.nombre || mapped.nombres || mapped.residente || "";
    const correo = mapped.correo || mapped.email || mapped.correoelectronico || "";
    const telefono = mapped.telefono || mapped.celular || mapped.movil || "";
    const tipoUnidadRaw = mapped.tipounidad || mapped.tipo || "";
    const sector = mapped.sector || mapped.torre || mapped.bloque || mapped.manzana || "";
    const unidad = mapped.unidad || mapped.apartamento || mapped.apto || mapped.numero || "";
    const casa = mapped.casa || "";

    let tipoUnidad: TipoUnidadResidencial | null = null;
    const tipoNormalized = normalizeHeader(tipoUnidadRaw);
    if (tipoNormalized) {
      if (tipoNormalized.includes("casa")) tipoUnidad = TipoUnidadResidencial.CASA;
      else if (tipoNormalized.includes("apart")) tipoUnidad = TipoUnidadResidencial.APARTAMENTO;
      else if (tipoNormalized.includes("oficina")) tipoUnidad = TipoUnidadResidencial.OFICINA;
      else if (tipoNormalized.includes("local")) tipoUnidad = TipoUnidadResidencial.LOCAL;
    }

    return {
      cedula,
      nombre,
      correo,
      telefono,
      tipoUnidad,
      sector,
      unidad,
      torre: mapped.torre || "",
      apartamento: mapped.apartamento || mapped.apto || "",
      casa,
    };
  }

  private extraerAsignadorId(payload: unknown): string | null {
    if (!payload || typeof payload !== "object") return null;
    const raw = (payload as { asignadorId?: unknown }).asignadorId;
    if (raw == null) return null;
    const id = String(raw).trim();
    return id.length > 0 ? id : null;
  }

  private async crearArbolElementos(
    ubicacionId: number,
    nodos: Array<{ nombre: string; hijos?: Array<any> }>,
    padreId: number | null = null,
  ) {
    return this.crearArbolElementosConClient(
      this.prisma,
      ubicacionId,
      nodos,
      padreId,
    );
  }

  private async crearArbolElementosConClient(
    client: PrismaWriteClient,
    ubicacionId: number,
    nodos: Array<{ nombre: string; hijos?: Array<any> }>,
    padreId: number | null = null,
  ) {
    for (const nodo of nodos) {
      const creado = await client.elemento.create({
        data: {
          nombre: nodo.nombre,
          ubicacionId,
          padreId,
        },
      });

      if (nodo.hijos?.length) {
        await this.crearArbolElementosConClient(
          client,
          ubicacionId,
          nodo.hijos,
          creado.id,
        );
      }
    }
  }

  private async upsertArbolElementosPorNombre(
    ubicacionId: number,
    nodos: Array<{ nombre: string; hijos?: Array<any> }>,
    padreId: number | null = null,
  ) {
    const existentes = await this.prisma.elemento.findMany({
      where: { ubicacionId, padreId },
      select: { id: true, nombre: true },
    });

    const byNombre = new Map(
      existentes.map((e) => [e.nombre.trim().toLowerCase(), e]),
    );

    for (const nodo of nodos) {
      const key = nodo.nombre.trim().toLowerCase();
      const existente = byNombre.get(key);
      const elementoId = existente
        ? existente.id
        : (
            await this.prisma.elemento.create({
              data: {
                nombre: nodo.nombre,
                ubicacionId,
                padreId,
              },
              select: { id: true },
            })
          ).id;

      if (nodo.hijos?.length) {
        await this.upsertArbolElementosPorNombre(ubicacionId, nodo.hijos, elementoId);
      }
    }
  }

  private async sincronizarArbolElementos(
    client: PrismaWriteClient,
    ubicacionId: number,
    nodos: Array<{ id?: number; nombre: string; hijos?: Array<any> }>,
    padreId: number | null = null,
  ) {
    const existentes = await client.elemento.findMany({
      where: { ubicacionId, padreId },
      select: { id: true, nombre: true },
    });

    const existentesById = new Map(existentes.map((item) => [item.id, item]));
    const retainedIds = new Set<number>();

    for (const nodo of nodos) {
      const nombre = nodo.nombre.trim();
      if (!nombre) continue;

      let elementoId: number;
      if (nodo.id != null && existentesById.has(nodo.id)) {
        elementoId = nodo.id;
        retainedIds.add(elementoId);
        await client.elemento.update({
          where: { id: elementoId },
          data: { nombre },
        });
      } else {
        const creado = await client.elemento.create({
          data: { nombre, ubicacionId, padreId },
          select: { id: true },
        });
        elementoId = creado.id;
        retainedIds.add(elementoId);
      }

      await this.sincronizarArbolElementos(
        client,
        ubicacionId,
        nodo.hijos ?? [],
        elementoId,
      );
    }

    for (const existente of existentes) {
      if (!retainedIds.has(existente.id)) {
        try {
          await client.elemento.delete({ where: { id: existente.id } });
        } catch {
          throw new Error(
            `No se puede eliminar la zona o area "${existente.nombre}" porque ya tiene informacion operativa asociada.`,
          );
        }
      }
    }
  }

  private validarDisponibilidadOperarioPeriodos(
    periodos: Array<{
      trabajaDomingo: boolean;
      diaDescanso?: string | null;
    }>,
  ) {
    const invalido = periodos.some(
      (item) =>
        item.trabajaDomingo &&
        (!item.diaDescanso || String(item.diaDescanso).toUpperCase() === "DOMINGO"),
    );
    if (invalido) {
      throw new Error(
        "Si el operario trabaja domingo, debe tener un dia de descanso entre semana en ese periodo.",
      );
    }
  }

  private async validarFechaLaborable(
    fecha: Date,
    contexto?: { conjuntoId?: string | null; operariosIds?: string[] },
  ) {
    const esFestivo = await isFestivoDate({
      prisma: this.prisma,
      fecha,
      pais: "CO",
    });

    if (esFestivo) {
      // La plaza (necesidad operativa) que ocupa cada operario decide si
      // trabaja festivos, con su propio horario festivo -no depende del
      // rol-. Se valida el horario exacto más abajo igual que cualquier
      // otro día.
      const puedenTrabajarFestivo =
        contexto?.conjuntoId &&
        contexto.operariosIds?.length &&
        (await operariosPuedenTrabajarFestivo({
          prisma: this.prisma,
          conjuntoId: contexto.conjuntoId,
          operariosIds: contexto.operariosIds,
        }));
      if (!puedenTrabajarFestivo) {
        return {
          ok: false as const,
          reason: "FECHA_NO_LABORABLE" as const,
          message: "No se pueden programar tareas en festivos.",
        };
      }
    }

    return null;
  }

  /* ===================== EMPRESA ===================== */

  async crearEmpresa(payload: unknown, actorUserId?: string) {
    const dto = z
      .object({ nombre: z.string().min(3), nit: z.string().min(3) })
      .parse(payload);

    const existe = await this.prisma.empresa.findUnique({
      where: { nit: dto.nit },
    });
    if (existe) throw new Error("Ya existe una empresa con este NIT.");

    return this.prisma.$transaction(async (tx) => {
      const empresa = await tx.empresa.create({
        data: { nombre: dto.nombre, nit: dto.nit },
      });
      if (actorUserId) {
        await tx.gerente.update({
          where: { id: actorUserId },
          data: { empresaId: empresa.nit },
        });
      }
      return empresa;
    });
  }

  async actualizarLimiteHorasEmpresa(limiteHorasSemana: number) {
    const empresaId = await this.resolverEmpresaNit();
    return this.prisma.empresa.update({
      where: { nit: empresaId },
      data: { limiteHorasSemana },
      select: { nit: true, limiteHorasSemana: true },
    });
  }

  /* ===================== USUARIOS & ROLES ===================== */

  async crearUsuario(payload: unknown) {
    const dto = CrearUsuarioDTO.parse(payload);
    await this.asegurarJerarquia({
      operacion: "crear el usuario",
      usuarioId: dto.id,
      nuevo: true,
      rolNuevo: dto.rol,
    });

    const [existeId, existeCorreo] = await Promise.all([
      this.prisma.usuario.findUnique({ where: { id: dto.id } }),
      this.prisma.usuario.findUnique({ where: { correo: dto.correo } }),
    ]);

    if (existeId) {
      const error = new Error("USER_ALREADY_EXISTS");
      Object.assign(error, { status: 409, code: "USER_ALREADY_EXISTS" });
      throw error;
    }
    if (existeCorreo) throw new Error("Ya existe un usuario con ese correo.");

    const hash = await bcrypt.hash(dto.contrasena, 10);

    const creado = await this.enTransaccion(async (tx) => {
      const row = await tx.usuario.create({
        data: {
          id: dto.id,
          nombre: dto.nombre,
          correo: dto.correo,
          contrasena: hash,
          rol: dto.rol,
          telefono: dto.telefono,
          fechaNacimiento: dto.fechaNacimiento,
          direccion: dto.direccion,
          estadoCivil: dto.estadoCivil,
          numeroHijos: dto.numeroHijos,
          padresVivos: dto.padresVivos,
          tipoSangre: dto.tipoSangre,
          eps: dto.eps,
          fondoPensiones: dto.fondoPensiones,
          arl: dto.arl,
          cajaCompensacion: dto.cajaCompensacion,
          tallaCamisa: dto.tallaCamisa,
          tallaPantalon: dto.tallaPantalon,
          tallaCalzado: dto.tallaCalzado,
          tipoContrato: dto.tipoContrato,
          contactoEmergenciaNombre: dto.contactoEmergenciaNombre,
          contactoEmergenciaParentesco: dto.contactoEmergenciaParentesco,
          contactoEmergenciaTelefono: dto.contactoEmergenciaTelefono,
          jornadaLaboral: dto.jornadaLaboral,
          activo: dto.activo ?? true,
          patronJornada: normalizarPatronJornada(dto.jornadaLaboral, dto.patronJornada),
        },
        select: usuarioPublicSelect,
      });

      await this.auditarUsuarios(tx, {
        modulo: ModuloAuditoria.PERSONAL,
        entidad: EntidadAuditoria.USUARIO,
        entidadId: dto.id,
        accion: AccionAuditoria.CREAR,
        descripcion: `${describirActor(this.actor)} creó al usuario ${describirUsuario(dto)} con rol ${etiquetaRol(dto.rol)}.`,
        datosDespues: snapshotUsuario(row),
      });

      return row;
    });

    return toUsuarioPublico(creado);
  }

  async editarUsuario(id: string, payload: unknown) {
    const dto = EditarUsuarioDTO.parse(payload);
    if (dto.disponibilidadPeriodos !== undefined) {
      this.validarDisponibilidadOperarioPeriodos(dto.disponibilidadPeriodos);
    }

    const actual = await this.prisma.usuario.findUnique({
      where: { id },
      select: usuarioAuditoriaSelect,
    });
    if (!actual) {
      throw new Error("Usuario no encontrado");
    }

    const currentRole = String(actual.rol).trim().toLowerCase() as Rol;
    const nextRole = dto.rol ?? currentRole;
    await this.asegurarJerarquia({
      operacion: "editar el usuario",
      usuarioId: id,
      rolActual: currentRole,
      rolNuevo: nextRole,
      cambiaActivo: dto.activo !== undefined && dto.activo !== actual.activo,
    });

    if (dto.correo) {
      const otro = await this.prisma.usuario.findUnique({
        where: { correo: dto.correo },
      });
      if (otro && (otro as any).id !== id)
        throw new Error("EMAIL_YA_REGISTRADO");
    }
    if (dto.conjuntoId && nextRole !== Rol.administrador) {
      throw new Error("Solo se puede asignar un conjunto a un administrador.");
    }
    const empresaIdConjunto = dto.conjuntoId
      ? await this.resolverEmpresaNit()
      : null;

    const data: any = { ...dto };

    delete data.disponibilidadPeriodos;
    delete data.conjuntoId;

    if (dto.fechaNacimiento !== undefined) {
      data.fechaNacimiento = new Date(dto.fechaNacimiento);
    }

    if (Object.prototype.hasOwnProperty.call(dto, "jornadaLaboral")) {
      data.patronJornada = normalizarPatronJornada(
        dto.jornadaLaboral ?? null,
        dto.patronJornada ?? null,
      );
    } else if (Object.prototype.hasOwnProperty.call(dto, "patronJornada")) {
      data.patronJornada = dto.patronJornada ?? null;
    }
    if (dto.contrasena) {
      data.contrasena = await bcrypt.hash(dto.contrasena, 10);
    } else {
      delete data.contrasena;
    }

    await this.prisma.$transaction(async (tx) => {
      await this.sincronizarPerfilRol(tx, id, currentRole, nextRole);
      const despues = await tx.usuario.update({
        where: { id },
        data,
        select: usuarioAuditoriaSelect,
      });
      await this.auditarEdicionUsuario(tx, actual, despues, {
        contrasenaCambiada: Boolean(dto.contrasena),
        conjuntoAsignado: dto.conjuntoId,
        periodosDisponibilidad: dto.disponibilidadPeriodos?.length,
      });
      // Cambió una afiliación: el certificado vigente del expediente laboral
      // queda "por actualizar" (es de la entidad anterior).
      await marcarCertificadosPorActualizar(tx, {
        usuarioId: id,
        antes: actual,
        despues: Object.fromEntries(
          (["eps", "arl", "fondoPensiones", "cajaCompensacion"] as const)
            .filter((campo) => Object.prototype.hasOwnProperty.call(dto, campo))
            .map((campo) => [campo, despues[campo] ?? null]),
        ),
        actor: this.actor ?? null,
      });

      if (dto.conjuntoId && empresaIdConjunto) {
        const [conjunto, administrador] = await Promise.all([
          tx.conjunto.findFirst({
            where: { nit: dto.conjuntoId, empresaId: empresaIdConjunto },
            select: { nit: true, administradorId: true },
          }),
          tx.administrador.findUnique({ where: { id }, select: { id: true } }),
        ]);
        if (!conjunto) throw new Error("Conjunto no encontrado en la empresa.");
        if (!administrador) throw new Error("Perfil de administrador no encontrado.");
        if (conjunto.administradorId && conjunto.administradorId !== id) {
          throw new Error("El conjunto ya tiene otro administrador asignado.");
        }
        await tx.conjunto.update({
          where: { nit: conjunto.nit },
          data: { administrador: { connect: { id } } },
        });
      }

      if (dto.disponibilidadPeriodos !== undefined) {
        const operario = await tx.operario.findUnique({
          where: { id },
          select: { id: true },
        });

        if (operario) {
          await tx.operarioDisponibilidadPeriodo.deleteMany({
            where: { operarioId: id },
          });
          if (dto.disponibilidadPeriodos.length) {
            await tx.operarioDisponibilidadPeriodo.createMany({
              data: dto.disponibilidadPeriodos.map((item) => ({
                operarioId: id,
                fechaInicio: item.fechaInicio,
                fechaFin: item.fechaFin ?? null,
                trabajaDomingo: item.trabajaDomingo,
                diaDescanso: item.diaDescanso ?? null,
                observaciones: item.observaciones ?? null,
              })),
            });
          }
        }
      }
    });

    // Rol, activo o contrasena pudieron cambiar: la sesion abierta del usuario
    // lo nota en la proxima peticion, sin esperar a que venza el cache.
    await invalidarEstadoSesion(id);
    await invalidarEstadoMcp({ usuarioId: id });
    return this.prisma.usuario.findUnique({ where: { id }, select: usuarioPublicSelect });
  }

  async asignarGerente(payload: unknown) {
    const dto = CrearGerenteDTO.parse(payload);
    const empresaId = await this.resolverEmpresaNit();
    if (dto.empresaId !== empresaId) throw new Error("Empresa no autorizada.");

    const [empresa, usuario] = await Promise.all([
      this.prisma.empresa.findUnique({ where: { nit: empresaId } }),
      this.prisma.usuario.findUnique({ where: { id: dto.Id } }),
    ]);
    if (!empresa) throw new Error("Ã¢ÂÅ’ Empresa no encontrada con ese NIT.");
    if (!usuario) throw new Error("Ã¢ÂÅ’ Usuario no encontrado.");
    await this.asegurarJerarquia({
      operacion: "asignar el perfil de gerente al usuario",
      usuarioId: dto.Id,
      rolActual: usuario.rol,
      rolNuevo: Rol.gerente,
    });
    if (usuario.rol !== Rol.gerente)
      throw new Error("El usuario no tiene rol 'gerente'.");

    return this.prisma.$transaction(async (tx) => {
      const perfil = await tx.gerente.create({
        data: { id: dto.Id, empresaId },
        include: { usuario: { select: usuarioPublicSelect }, empresa: true },
      });
      await this.auditarAsignacionPerfil(tx, usuario, Rol.gerente);
      return perfil;
    });
  }

  async asignarAdministrador(payload: unknown) {
    const dto = CrearAdministradorDTO.parse(payload);
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: dto.Id },
    });
    if (!usuario) throw new Error("Ã¢ÂÅ’ Usuario no encontrado.");
    await this.asegurarJerarquia({
      operacion: "asignar el perfil de administrador al usuario",
      usuarioId: dto.Id,
      rolActual: usuario.rol,
      rolNuevo: Rol.administrador,
    });
    if (usuario.rol !== Rol.administrador)
      throw new Error("El usuario no tiene rol 'administrador'.");

    const empresaId = await this.resolverEmpresaNit();
    return this.prisma.$transaction(async (tx) => {
      const conjunto = await tx.conjunto.findFirst({
        where: { nit: dto.conjuntoId, empresaId },
        select: { nit: true, administradorId: true },
      });
      if (!conjunto) throw new Error("Conjunto no encontrado en la empresa.");
      if (conjunto.administradorId) {
        throw new Error("El conjunto ya tiene un administrador asignado.");
      }

      const perfil = await tx.administrador.create({
        data: {
          id: dto.Id,
          conjuntos: { connect: { nit: conjunto.nit } },
        },
        include: { usuario: { select: usuarioPublicSelect }, conjuntos: true },
      });
      await this.auditarAsignacionPerfil(tx, usuario, Rol.administrador, {
        conjuntoId: conjunto.nit,
      });
      return perfil;
    }, { isolationLevel: "Serializable" });
  }

  async asignarJefeOperaciones(payload: unknown) {
    const dto = CrearJefeOperacionesDTO.parse(payload);
    const empresaId = await this.resolverEmpresaNit();

    const [empresa, usuario] = await Promise.all([
      this.prisma.empresa.findUnique({ where: { nit: empresaId } }),
      this.prisma.usuario.findUnique({ where: { id: dto.Id } }),
    ]);

    if (!empresa) throw new Error("Ã¢ÂÅ’ No hay empresa registrada.");
    if (!usuario) throw new Error("Ã¢ÂÅ’ Usuario no encontrado.");
    await this.asegurarJerarquia({
      operacion: "asignar el perfil de jefe de operaciones al usuario",
      usuarioId: dto.Id,
      rolActual: usuario.rol,
      rolNuevo: Rol.jefe_operaciones,
    });
    if (usuario.rol !== Rol.jefe_operaciones)
      throw new Error("El usuario no tiene rol 'jefe_operaciones'.");

    return this.prisma.$transaction(async (tx) => {
      const perfil = await tx.jefeOperaciones.create({
        data: {
          id: dto.Id, // FK al Usuario
          empresaId: empresa.nit, // Ã°Å¸â€˜Ë† usamos el NIT de la empresa
        },
        include: { usuario: { select: usuarioPublicSelect }, empresa: true },
      });
      await this.auditarAsignacionPerfil(tx, usuario, Rol.jefe_operaciones);
      return perfil;
    });
  }

  async asignarSupervisor(payload: unknown) {
    const dto = CrearSupervisorDTO.parse(payload);
    const empresaId = await this.resolverEmpresaNit();

    const [empresa, usuario] = await Promise.all([
      this.prisma.empresa.findUnique({ where: { nit: empresaId } }),
      this.prisma.usuario.findUnique({ where: { id: dto.Id } }),
    ]);

    if (!empresa) throw new Error("Ã¢ÂÅ’ No hay empresa registrada.");
    if (!usuario) throw new Error("Ã¢ÂÅ’ Usuario no encontrado.");
    await this.asegurarJerarquia({
      operacion: "asignar el perfil de supervisor al usuario",
      usuarioId: dto.Id,
      rolActual: usuario.rol,
      rolNuevo: Rol.supervisor,
    });
    if (usuario.rol !== Rol.supervisor)
      throw new Error("El usuario no tiene rol 'supervisor'.");

    return this.enTransaccion(async (tx) => {
      const perfil = await tx.supervisor.create({
        data: {
          id: dto.Id,
          empresaId: empresa.nit,
        },
        include: { usuario: { select: usuarioPublicSelect }, empresa: true },
      });
      await this.auditarAsignacionPerfil(tx, usuario, Rol.supervisor);
      return perfil;
    });
  }

  async asignarOperario(payload: unknown) {
    const dto = CrearOperarioDTO.parse(payload);
    this.validarDisponibilidadOperarioPeriodos(dto.disponibilidadPeriodos);
    const empresaId = await this.resolverEmpresaNit();

    const [empresa, usuario] = await Promise.all([
      this.prisma.empresa.findUnique({ where: { nit: empresaId } }),
      this.prisma.usuario.findUnique({ where: { id: dto.Id } }),
    ]);

    if (!empresa) throw new Error("Ã¢ÂÅ’ No hay empresa registrada.");
    if (!usuario) throw new Error("Ã¢ÂÅ’ Usuario no encontrado.");
    await this.asegurarJerarquia({
      operacion: "asignar el perfil de operario al usuario",
      usuarioId: dto.Id,
      rolActual: usuario.rol,
      rolNuevo: Rol.operario,
    });
    if (usuario.rol !== Rol.operario)
      throw new Error("El usuario no tiene rol 'operario'.");

    return this.prisma.$transaction(async (tx) => {
      const perfil = await tx.operario.create({
        data: {
          id: dto.Id,
          empresaId: empresa.nit,
          funciones: dto.funciones as TipoFuncion[],

          cursoSalvamentoAcuatico: dto.cursoSalvamentoAcuatico,
          urlEvidenciaSalvamento: dto.urlEvidenciaSalvamento ?? null,

          cursoAlturas: dto.cursoAlturas,
          urlEvidenciaAlturas: dto.urlEvidenciaAlturas ?? null,

          examenIngreso: dto.examenIngreso,
          urlEvidenciaExamenIngreso: dto.urlEvidenciaExamenIngreso ?? null,

          fechaIngreso: dto.fechaIngreso,
          fechaSalida: dto.fechaSalida ?? null,
          fechaUltimasVacaciones: dto.fechaUltimasVacaciones ?? null,
          observaciones: dto.observaciones ?? null,
          disponibilidadPeriodos: dto.disponibilidadPeriodos.length
            ? {
                create: dto.disponibilidadPeriodos.map((item) => ({
                  fechaInicio: item.fechaInicio,
                  fechaFin: item.fechaFin ?? null,
                  trabajaDomingo: item.trabajaDomingo,
                  diaDescanso: item.diaDescanso ?? null,
                  observaciones: item.observaciones ?? null,
                })),
              }
            : undefined,
        },
        select: operarioPublicSelect,
      });
      await this.auditarAsignacionPerfil(tx, usuario, Rol.operario, {
        funciones: dto.funciones,
      });
      return perfil;
    });
  }

  async listarUsuarios(rol?: Rol): Promise<UsuarioPublico[]> {
    const empresaId = await this.resolverEmpresaNit();
    const where: any = whereUsuariosDeEmpresa(empresaId);
    if (rol) {
      where.rol = rol;
    } else {
      where.rol = { not: Rol.residente };
    }

    const usuarios = await this.prisma.usuario.findMany({
      where,
      select: usuarioPublicSelect,
      orderBy: { nombre: "asc" },
    });

    return usuarios.map(toUsuarioPublico);
  }

  async crearResidenteManual(actorUserId: string, payload: unknown) {
    const dto = CrearResidenteManualDTO.parse(payload);
    const conjunto = await this.resolverConjuntoPermitido(actorUserId, dto.conjuntoId);
    const location = this.resolverUbicacionResidente(dto);

    const creado = await this.prisma.$transaction(async (tx) => {
      return this.crearUsuarioYResidente(tx, {
        conjuntoId: conjunto.nit,
        cedula: dto.cedula,
        nombre: dto.nombre,
        correo: dto.correo,
        telefono: dto.telefono,
        location,
      });
    });

    return {
      ...creado,
      credenciales: {
        usuario: normalizeEmail(dto.correo),
        contrasenaTemporal: dto.cedula.trim(),
      },
    };
  }

  async cargarResidentesMasivo(
    actorUserId: string,
    body: unknown,
    file: Express.Multer.File | undefined,
  ) {
    const dto = CargaMasivaResidentesBodyDTO.parse(body);
    const conjunto = await this.resolverConjuntoPermitido(actorUserId, dto.conjuntoId);

    if (!file || !file.buffer || !file.buffer.length) {
      throw new Error("Debes adjuntar un archivo Excel o CSV con los residentes");
    }

    const workbook = XLSX.read(file.buffer, { type: "buffer" });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new Error("El archivo no contiene hojas para procesar");
    }

    const worksheet = workbook.Sheets[firstSheetName];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, {
      defval: "",
      raw: false,
    });

    if (rows.length === 0) {
      throw new Error("El archivo no contiene filas de residentes para importar");
    }

    const errors: ResidenteFilaError[] = [];
    const created: Array<{ fila: number; cedula: string; nombre: string; correo: string }> = [];
    const seenCedulas = new Set<string>();
    const seenCorreos = new Set<string>();

    for (let index = 0; index < rows.length; index += 1) {
      const fila = index + 2;
      const row = this.mapResidentRow(rows[index]);
      const cedula = row.cedula.trim();
      const nombre = row.nombre.trim();
      const correo = normalizeEmail(row.correo);

      const fail = (motivo: string) => {
        errors.push({ fila, cedula, nombre, correo, motivo });
      };

      if (!cedula) {
        fail("Falta la cedula del residente");
        continue;
      }
      if (!nombre) {
        fail("Falta el nombre del residente");
        continue;
      }
      if (!correo || !z.string().email().safeParse(correo).success) {
        fail("El correo no es valido");
        continue;
      }
      if (seenCedulas.has(cedula)) {
        fail("La cedula esta duplicada dentro del archivo");
        continue;
      }
      if (seenCorreos.has(correo)) {
        fail("El correo esta duplicado dentro del archivo");
        continue;
      }

      let location: ResidentLocation;
      try {
        location = this.resolverUbicacionResidente(row);
      } catch (error) {
        fail(error instanceof Error ? error.message : "No se pudo interpretar la ubicacion");
        continue;
      }

      try {
        await this.prisma.$transaction(async (tx) => {
          await this.crearUsuarioYResidente(tx, {
            conjuntoId: conjunto.nit,
            cedula,
            nombre,
            correo,
            telefono: row.telefono,
            location,
          });
        });

        seenCedulas.add(cedula);
        seenCorreos.add(correo);
        created.push({ fila, cedula, nombre, correo });
      } catch (error) {
        fail(error instanceof Error ? error.message : "No se pudo crear el residente");
      }
    }

    return {
      conjunto: {
        nit: conjunto.nit,
        nombre: conjunto.nombre,
      },
      resumen: {
        archivo: file.originalname,
        totalFilas: rows.length,
        creados: created.length,
        fallidos: errors.length,
      },
      creados: created,
      errores: errors,
      columnasEsperadas: [
        "cedula",
        "nombre",
        "correo",
        "telefono",
        "tipoUnidad",
        "sector",
        "unidad",
        "torre",
        "apartamento",
        "casa",
      ],
    };
  }

  async listarResidentes(actorUserId: string, query: unknown) {
    const dto = ListarResidentesQueryDTO.parse(query);
    const conjunto = await this.resolverConjuntoPermitido(actorUserId, dto.conjuntoId);
    const search = dto.q?.trim();

    return this.prisma.residente.findMany({
      where: {
        conjuntoId: conjunto.nit,
        ...(search
          ? {
              OR: [
                { id: { contains: search, mode: "insensitive" } },
                { unidad: { contains: search, mode: "insensitive" } },
                { sector: { contains: search, mode: "insensitive" } },
                { usuario: { nombre: { contains: search, mode: "insensitive" } } },
                { usuario: { correo: { contains: search, mode: "insensitive" } } },
              ],
            }
          : {}),
      },
      select: residentePublicSelect,
      orderBy: [
        { sector: "asc" },
        { unidad: "asc" },
        { usuario: { nombre: "asc" } },
      ],
    });
  }

  async editarResidente(actorUserId: string, residenteId: string, payload: unknown) {
    const dto = EditarResidenteDTO.parse(payload);
    const conjunto = await this.resolverConjuntoPermitido(actorUserId, dto.conjuntoId);

    const actual = await this.prisma.residente.findUnique({
      where: { id: residenteId },
      select: {
        id: true,
        conjuntoId: true,
        tipoUnidad: true,
        sector: true,
        unidad: true,
        usuario: { select: { correo: true } },
      },
    });

    if (!actual || actual.conjuntoId !== conjunto.nit) {
      throw new Error("Residente no encontrado en el conjunto seleccionado");
    }

    const location = this.resolverUbicacionResidente({
      tipoUnidad: dto.tipoUnidad ?? actual.tipoUnidad,
      sector: dto.sector ?? actual.sector,
      unidad: dto.unidad ?? actual.unidad,
      torre: dto.torre,
      apartamento: dto.apartamento,
      casa: dto.casa,
    });

    const nuevoCorreo = dto.correo ? normalizeEmail(dto.correo) : actual.usuario.correo;
    if (nuevoCorreo !== actual.usuario.correo) {
      const duplicado = await this.prisma.usuario.findUnique({
        where: { correo: nuevoCorreo },
        select: { id: true },
      });
      if (duplicado && duplicado.id !== residenteId) {
        throw new Error("Ya existe un usuario con ese correo");
      }
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.usuario.update({
        where: { id: residenteId },
        data: {
          ...(dto.nombre ? { nombre: dto.nombre.trim() } : {}),
          ...(dto.correo ? { correo: nuevoCorreo } : {}),
          ...(dto.activo != null ? { activo: dto.activo } : {}),
          ...(dto.telefono != null
            ? {
                telefono: BigInt(
                  normalizeCell(dto.telefono).replace(/\D/g, "") || "0",
                ),
              }
            : {}),
        },
      });

      return tx.residente.update({
        where: { id: residenteId },
        data: {
          conjuntoId: conjunto.nit,
          tipoUnidad: location.tipoUnidad,
          sector: location.sector,
          unidad: location.unidad,
          ...(dto.telefono != null
            ? { telefonoContacto: normalizeCell(dto.telefono) || null }
            : {}),
          ...(dto.activo != null ? { activo: dto.activo } : {}),
        },
        select: residentePublicSelect,
      });
    });
  }

  async eliminarResidenteGestion(actorUserId: string, residenteId: string, conjuntoId: string) {
    const conjunto = await this.resolverConjuntoPermitido(actorUserId, conjuntoId);
    const actual = await this.prisma.residente.findUnique({
      where: { id: residenteId },
      select: { id: true, conjuntoId: true },
    });

    if (!actual || actual.conjuntoId !== conjunto.nit) {
      throw new Error("Residente no encontrado en el conjunto seleccionado");
    }

    await this.eliminarResidente(residenteId);
    return { ok: true };
  }

  /* ===================== CONJUNTOS ===================== */

  private async crearConjuntoConEstructura(
    client: PrismaWriteClient,
    dto: z.infer<typeof CrearConjuntoDTO>,
    empresaId: string,
    administradorId: string | null,
    ubicacion?: { url: string; latitud: number; longitud: number } | null,
  ) {
    const creado = await client.conjunto.create({
      data: {
        nit: dto.nit,
        nombre: dto.nombre,
        direccion: dto.direccion,
        correo: dto.correo,

        empresaId,
        administradorId,

        fechaInicioContrato: dto.fechaInicioContrato ?? null,
        fechaFinContrato: dto.fechaFinContrato ?? null,
        activo: dto.activo,
        tipoServicio: dto.tipoServicio as any,
        valorMensual:
          dto.valorMensual != null
            ? new Prisma.Decimal(dto.valorMensual)
            : null,
        consignasEspeciales: dto.consignasEspeciales,
        valorAgregado: dto.valorAgregado,

        ubicacionMapsUrl: ubicacion?.url ?? null,
        latitud: ubicacion ? new Prisma.Decimal(ubicacion.latitud) : null,
        longitud: ubicacion ? new Prisma.Decimal(ubicacion.longitud) : null,
        ...(dto.radioAsistenciaMetros != null
          ? { radioAsistenciaMetros: dto.radioAsistenciaMetros }
          : {}),

        horarios:
          dto.horarios && dto.horarios.length
            ? {
                create: dto.horarios.map((h) => ({
                  dia: h.dia,
                  horaApertura: h.horaApertura,
                  horaCierre: h.horaCierre,

                  descansoInicio: h.descansoInicio ?? null,
                  descansoFin: h.descansoFin ?? null,
                })),
              }
            : undefined,

        ubicaciones:
          dto.ubicaciones && dto.ubicaciones.length
            ? {
                create: dto.ubicaciones.map((u) => ({
                  nombre: u.nombre,
                })),
              }
            : undefined,
      },
      select: conjuntoPublicSelect,
    });

    for (const ubicacion of dto.ubicaciones ?? []) {
      if (!ubicacion.elementos.length) continue;
      const creada = await client.ubicacion.findFirst({
        where: { conjuntoId: dto.nit, nombre: ubicacion.nombre },
        select: { id: true },
      });
      if (creada) {
        await this.crearArbolElementosConClient(
          client,
          creada.id,
          ubicacion.elementos,
        );
      }
    }

    const herramientasEmpresa = await client.herramienta.findMany({
      where: { empresaId },
      select: { id: true },
    });

    if (herramientasEmpresa.length > 0) {
      await client.conjuntoHerramientaStock.createMany({
        data: herramientasEmpresa.map((h) => ({
          conjuntoId: dto.nit,
          herramientaId: h.id,
          cantidad: 0 as any,
          estado: "OPERATIVA" as any,
        })),
        skipDuplicates: true,
      });
    }

    return toConjuntoPublico(creado);
  }

  async crearConjunto(payload: unknown) {
    const dto = CrearConjuntoDTO.parse(payload);
    const empresaId = await this.resolverEmpresaNit();

    let administradorId: string | null = null;
    if (dto.administradorId) {
      const admin = await this.prisma.administrador.findUnique({
        where: { id: dto.administradorId },
        include: { conjuntos: { select: { empresaId: true }, take: 1 } },
      });
      if (!admin) {
        throw new Error("El administrador seleccionado no existe.");
      }
      if (admin.conjuntos?.[0]?.empresaId && admin.conjuntos[0].empresaId !== empresaId) {
        throw new Error("El administrador pertenece a otra empresa.");
      }
      administradorId = dto.administradorId;
    }

    // La red (expandir enlaces cortos de Maps) va antes de la transacción.
    const ubicacionUrl = dto.ubicacionMapsUrl?.trim();
    const ubicacion = ubicacionUrl
      ? { url: ubicacionUrl, ...(await resolverCoordenadasDesdeMaps(ubicacionUrl)) }
      : null;

    return this.prisma.$transaction((tx) =>
      this.crearConjuntoConEstructura(tx, dto, empresaId, administradorId, ubicacion),
    );
  }

  async generarPlantillaConjunto(): Promise<Buffer> {
    const empresaId = await this.resolverEmpresaNit();
    const [insumos, herramientas, supervisores] = await Promise.all([
      this.prisma.insumo.findMany({
        where: { empresaId, conjuntoId: "" },
        select: { id: true, nombre: true, unidad: true },
        orderBy: [{ nombre: "asc" }, { unidad: "asc" }],
      }),
      this.prisma.herramienta.findMany({
        where: { empresaId },
        select: { id: true, nombre: true, unidad: true },
        orderBy: [{ nombre: "asc" }, { unidad: "asc" }],
      }),
      this.prisma.supervisor.findMany({
        where: { empresaId },
        select: { id: true, usuario: { select: { nombre: true } } },
        orderBy: { usuario: { nombre: "asc" } },
      }),
    ]);
    return new ConjuntoExcelTemplateService().generar({
      insumos,
      herramientas,
      supervisores: supervisores.map((item) => ({
        id: item.id,
        nombre: item.usuario.nombre,
      })),
    });
  }

  /**
   * Carga de un conjunto completo a partir de filas con las columnas de la
   * plantilla (MCP). Construido con el cliente de una transacción, escribe en
   * ella: quien llama decide si se confirma o se deshace.
   */
  async cargarConjuntoDesdeFilas(
    hojas: HojasCargaConjunto,
    opciones: OpcionesCargaConjunto = {},
  ) {
    const empresaId = await this.resolverEmpresaNit();
    return new ConjuntoCargaMasivaService(
      this.prisma,
      (client, dto, currentEmpresaId, administradorId) =>
        this.crearConjuntoConEstructura(
          client,
          dto,
          currentEmpresaId,
          administradorId,
        ),
    ).cargarDesdeFilas(empresaId, hojas, opciones);
  }

  async cargarConjuntoMasivo(
    _actorUserId: string,
    file: Express.Multer.File | undefined,
  ) {
    const empresaId = await this.resolverEmpresaNit();
    return new ConjuntoCargaMasivaService(
      this.prisma,
      (client, dto, currentEmpresaId, administradorId) =>
        this.crearConjuntoConEstructura(
          client,
          dto,
          currentEmpresaId,
          administradorId,
        ),
    ).cargar(empresaId, file);
  }
  async listarConjuntos() {
    const conjuntos = await this.prisma.conjunto.findMany({
      where: {
        empresaId: await this.resolverEmpresaNit(),
      },
      select: {
        nit: true,
        nombre: true,
        direccion: true,
        correo: true,
        activo: true,
        // La sede técnica (servicios a particulares) sale marcada para que la
        // app la etiquete y no le ofrezca funciones de contrato.
        esSedeTecnica: true,
        tipoServicio: true,
        valorMensual: true,
        fechaInicioContrato: true,
        fechaFinContrato: true,
        consignasEspeciales: true,
        valorAgregado: true,
        ubicacionMapsUrl: true,
        latitud: true,
        longitud: true,
        radioAsistenciaMetros: true,
        administrador: {
          select: { id: true, usuario: { select: usuarioSinContrasenaSelect } },
        },
        operarios: {
          // `funciones` es necesario para filtrar, en el frontend, qué
          // operarios pueden ocupar una necesidad según su rol.
          select: {
            id: true,
            funciones: true,
            usuario: { select: usuarioSinContrasenaSelect },
          },
        },
        horarios: true,
        ubicaciones: {
          include: {
            elementos: {
              where: { padreId: null },
              include: elementoTreeInclude,
              orderBy: { nombre: "asc" },
            },
          },
        },
        // Nunca se selecciona mapaConjuntoBytes aqui: es un blob binario que
        // solo se sirve por separado via obtenerMapaArchivo().
        mapaConjuntoNombreArchivo: true,
        mapaConjuntoMimeType: true,
        mapaConjuntoActualizadoEn: true,
      },
      orderBy: { nombre: "asc" },
    });

    return conjuntos;
  }

  async listarConjuntosSelector() {
    return this.prisma.conjunto.findMany({
      where: {
        empresaId: await this.resolverEmpresaNit(),
      },
      select: {
        nit: true,
        nombre: true,
        direccion: true,
        correo: true,
        activo: true,
        esSedeTecnica: true,
        tipoServicio: true,
        consignasEspeciales: true,
        valorAgregado: true,
      },
      orderBy: { nombre: "asc" },
    });
  }

  async obtenerConjunto(conjuntoId: string) {
    const conjunto = await this.prisma.conjunto.findUnique({
      where: { nit: conjuntoId },
      select: {
        nit: true,
        nombre: true,
        direccion: true,
        correo: true,
        activo: true,
        tipoServicio: true,
        valorMensual: true,
        fechaInicioContrato: true,
        fechaFinContrato: true,
        consignasEspeciales: true,
        valorAgregado: true,
        administrador: {
          select: { id: true, usuario: { select: usuarioSinContrasenaSelect } },
        },
        operarios: {
          // `funciones` es necesario para filtrar, en el frontend, qué
          // operarios pueden ocupar una necesidad según su rol.
          select: {
            id: true,
            funciones: true,
            usuario: { select: usuarioSinContrasenaSelect },
          },
        },
        horarios: true,
        ubicaciones: {
          include: {
            elementos: {
              where: { padreId: null },
              include: elementoTreeInclude,
              orderBy: { nombre: "asc" },
            },
          },
        },
        // Necesidades operativas (plazas/cargos): las consume tanto el
        // detalle del conjunto como el selector "Cargo requerido" al crear
        // una preventiva.
        necesidades: { select: necesidadPublicSelect },
        // Nunca se selecciona mapaConjuntoBytes aqui: es un blob binario que
        // solo se sirve por separado via obtenerMapaArchivo().
        mapaConjuntoNombreArchivo: true,
        mapaConjuntoMimeType: true,
        mapaConjuntoActualizadoEn: true,
      },
    });

    if (!conjunto) {
      throw new Error("Ã¢ÂÅ’ Conjunto no encontrado.");
    }

    return conjunto;
  }

  async editarConjunto(conjuntoId: string, payload: unknown) {
    const dto = EditarConjuntoDTO.parse(payload);

    const data: Prisma.ConjuntoUpdateInput = {};

    if (dto.nombre !== undefined) data.nombre = dto.nombre;
    if (dto.direccion !== undefined) data.direccion = dto.direccion;
    if (dto.correo !== undefined) data.correo = dto.correo;

    if (dto.administradorId !== undefined) {
      data.administrador = dto.administradorId
        ? {
            connect: { id: dto.administradorId },
          }
        : {
            disconnect: true,
          };
    }

    if (dto.fechaInicioContrato !== undefined) {
      data.fechaInicioContrato = dto.fechaInicioContrato;
    }

    if (dto.fechaFinContrato !== undefined) {
      // si el front manda fechaFin explÃƒÂ­cita, la usamos tal cua
      data.fechaFinContrato = dto.fechaFinContrato;
    }

    if (dto.activo !== undefined) {
      data.activo = dto.activo;

      if (dto.activo === false && dto.fechaFinContrato === undefined) {
        data.fechaFinContrato = new Date();
      }
    }

    if (dto.valorMensual !== undefined) {
      data.valorMensual =
        dto.valorMensual != null ? new Prisma.Decimal(dto.valorMensual) : null;
    }

    if (dto.tipoServicio !== undefined) {
      data.tipoServicio = dto.tipoServicio as any;
    }

    if (dto.consignasEspeciales !== undefined) {
      data.consignasEspeciales = dto.consignasEspeciales;
    }

    if (dto.valorAgregado !== undefined) {
      data.valorAgregado = dto.valorAgregado;
    }

    if (dto.ubicacionMapsUrl !== undefined) {
      const url = dto.ubicacionMapsUrl?.trim();
      if (url) {
        const coords = await resolverCoordenadasDesdeMaps(url);
        data.ubicacionMapsUrl = url;
        data.latitud = new Prisma.Decimal(coords.latitud);
        data.longitud = new Prisma.Decimal(coords.longitud);
      } else {
        data.ubicacionMapsUrl = null;
        data.latitud = null;
        data.longitud = null;
      }
    }
    if (dto.radioAsistenciaMetros !== undefined) {
      data.radioAsistenciaMetros = dto.radioAsistenciaMetros;
    }

    if (dto.horarios !== undefined) {
      await this.prisma.conjuntoHorario.deleteMany({ where: { conjuntoId } });

      if (dto.horarios.length > 0) {
        data.horarios = {
          create: dto.horarios.map((h) => ({
            dia: h.dia,
            horaApertura: h.horaApertura,
            horaCierre: h.horaCierre,

            descansoInicio: h.descansoInicio ?? null,
            descansoFin: h.descansoFin ?? null,
          })),
        };
      }
    }

    if (dto.operariosIds !== undefined) {
      data.operarios = {
        set: dto.operariosIds.map((id) => ({ id })),
      };
    }

    if (dto.ubicaciones !== undefined) {
      await this.prisma.$transaction(async (tx) => {
        const ubicacionesActuales = await tx.ubicacion.findMany({
          where: { conjuntoId },
          select: {
            id: true,
            nombre: true,
            elementos: {
              where: { padreId: null },
              select: { id: true, nombre: true, padreId: true },
            },
          },
        });

        const byId = new Map(ubicacionesActuales.map((u) => [u.id, u]));
        const retainedUbicaciones = new Set<number>();

        for (const u of dto.ubicaciones!) {
          const existente = u.id != null ? byId.get(u.id) : undefined;

          if (!existente) {
            const creada = await tx.ubicacion.create({
              data: {
                nombre: u.nombre,
                conjunto: { connect: { nit: conjuntoId } },
              },
              select: { id: true },
            });
            retainedUbicaciones.add(creada.id);
            if (u.elementos?.length) {
              await this.sincronizarArbolElementos(tx, creada.id, u.elementos);
            }
            continue;
          }

          retainedUbicaciones.add(existente.id);
          await tx.ubicacion.update({
            where: { id: existente.id },
            data: { nombre: u.nombre },
          });

          await this.sincronizarArbolElementos(
            tx,
            existente.id,
            u.elementos ?? [],
          );
        }

        // Todo o nada: si alguna ubicacion no se puede eliminar (porque ya
        // tiene informacion operativa asociada), se revierte la transaccion
        // completa en vez de dejar borrados solo algunos elementos del lote.
        const noEliminables: string[] = [];
        for (const ubicacion of ubicacionesActuales) {
          if (!retainedUbicaciones.has(ubicacion.id)) {
            try {
              await tx.ubicacion.delete({ where: { id: ubicacion.id } });
            } catch {
              noEliminables.push(ubicacion.nombre);
            }
          }
        }

        if (noEliminables.length > 0) {
          throw new Error(
            `No se puede eliminar la(s) ubicacion(es) "${noEliminables.join('", "')}" porque ya tiene(n) informacion operativa asociada. No se guardo ningun cambio de ubicaciones.`,
          );
        }
      });
    }

    await this.prisma.conjunto.update({
      where: { nit: conjuntoId },
      data,
      select: { nit: true },
    });

    return this.obtenerConjunto(conjuntoId);
  }

  async eliminarConjunto(
    conjuntoId: string,
    options: { confirmar?: boolean } = {},
  ) {
    const { confirmar = false } = options;
    const [tareasPendientes, maquinariaActivaEnConjunto] = await Promise.all([
      this.prisma.tarea.findMany({
        where: {
          conjuntoId,
          estado: { in: ["ASIGNADA", "EN_PROCESO", "PENDIENTE_APROBACION"] },
        },
        select: { id: true },
      }),
      this.prisma.maquinariaConjunto.findMany({
        where: {
          conjuntoId,
          estado: "ACTIVA",
        },
        select: { id: true },
      }),
    ]);

    if (tareasPendientes.length > 0)
      throw new Error("Ã¢ÂÅ’ El conjunto tiene tareas pendientes.");
    if (maquinariaActivaEnConjunto.length > 0)
      throw new Error(
        "Ã¢ÂÅ’ El conjunto tiene maquinaria activa asignada (propia o prestada).",
      );

    const [inventario, totalInsumosInventario, totalConsumos, totalSolicitudesInsumo, totalSolicitudesMaquinaria, totalSolicitudesTarea, totalAsignacionesMaquinaria] =
      await Promise.all([
        this.prisma.inventario.findUnique({
          where: { conjuntoId },
          select: { id: true },
        }),
        this.prisma.inventarioInsumo.count({
          where: { inventario: { conjuntoId } },
        }),
        this.prisma.consumoInsumo.count({
          where: { inventario: { conjuntoId } },
        }),
        this.prisma.solicitudInsumo.count({ where: { conjuntoId } }),
        this.prisma.solicitudMaquinaria.count({ where: { conjuntoId } }),
        this.prisma.solicitudTarea.count({ where: { conjuntoId } }),
        this.prisma.maquinariaConjunto.count({ where: { conjuntoId } }),
      ]);

    const dependencias = [
      {
        tipo: "insumosInventario",
        cantidad: totalInsumosInventario,
        mensaje: `${totalInsumosInventario} insumo(s) en inventario seran eliminados.`,
      },
      {
        tipo: "consumosInventario",
        cantidad: totalConsumos,
        mensaje: `${totalConsumos} movimiento(s) de consumo de insumos seran eliminados.`,
      },
      {
        tipo: "solicitudesInsumo",
        cantidad: totalSolicitudesInsumo,
        mensaje: `${totalSolicitudesInsumo} solicitud(es) de insumo seran eliminadas.`,
      },
      {
        tipo: "solicitudesMaquinaria",
        cantidad: totalSolicitudesMaquinaria,
        mensaje: `${totalSolicitudesMaquinaria} solicitud(es) de maquinaria seran eliminadas.`,
      },
      {
        tipo: "solicitudesTarea",
        cantidad: totalSolicitudesTarea,
        mensaje: `${totalSolicitudesTarea} solicitud(es) de tarea seran eliminadas.`,
      },
      {
        tipo: "asignacionesMaquinaria",
        cantidad: totalAsignacionesMaquinaria,
        mensaje: `${totalAsignacionesMaquinaria} asignacion(es) historicas de maquinaria seran eliminadas.`,
      },
    ].filter((item) => item.cantidad > 0);

    if (dependencias.length > 0 && !confirmar) {
      return {
        ok: false as const,
        requiresConfirmation: true as const,
        message:
          "El conjunto todavia tiene informacion relacionada. Si deseas borrarlo de todas formas, repite la solicitud con ?confirmar=true.",
        details: {
          conjuntoId,
          inventarioId: inventario?.id ?? null,
          dependencias,
        },
      };
    }

    await this.prisma.$transaction(async (tx) => {
      if (inventario) {
        await tx.consumoInsumo.deleteMany({
          where: { inventarioId: inventario.id },
        });

        await tx.inventarioInsumo.deleteMany({
          where: { inventarioId: inventario.id },
        });

        await tx.inventario.delete({ where: { conjuntoId } });
      }

      await tx.maquinariaConjunto.deleteMany({ where: { conjuntoId } });
      await tx.solicitudInsumo.deleteMany({ where: { conjuntoId } });
      await tx.solicitudMaquinaria.deleteMany({ where: { conjuntoId } });
      await tx.solicitudTarea.deleteMany({ where: { conjuntoId } });

      await tx.conjunto.delete({ where: { nit: conjuntoId } });
    });

    return { ok: true as const };
  }

  async asignarOperarioAConjunto(args: {
    conjuntoId: string;
    operarioId: string | number;
  }) {
    const { conjuntoId, operarioId } = args;
    const empresaId = await this.resolverEmpresaNit();
    const operario = await this.prisma.operario.findFirst({
      where: { id: operarioId.toString(), empresaId },
      select: { id: true },
    });
    if (!operario) throw new Error("Operario no encontrado.");

    return this.prisma.operario.update({
      where: { id: operarioId.toString() },
      data: {
        conjuntos: {
          connect: { nit: conjuntoId },
        },
      },
    });
  }

  async quitarOperarioDeConjunto(params: {
    conjuntoId: string;
    operarioId: string;
  }) {
    const { conjuntoId, operarioId } = params;

    await this.prisma.conjunto.update({
      where: { nit: conjuntoId },
      data: {
        operarios: {
          disconnect: { id: operarioId },
        },
      },
    });
  }

  /**
   * Tareas de un operario que todavía requieren acción (no fueron aprobadas
   * ni cerradas como no completadas). Bloquean el traslado a otro conjunto.
   */
  async listarTareasAbiertasOperario(operarioId: string) {
    const empresaId = await this.resolverEmpresaNit();
    const operario = await this.prisma.operario.findFirst({
      where: { id: operarioId, empresaId },
      select: { id: true },
    });
    if (!operario) throw new Error("Operario no encontrado.");

    return this.prisma.tarea.findMany({
      where: {
        operarios: { some: { id: operarioId } },
        borrador: false,
        estado: { notIn: [EstadoTarea.APROBADA, EstadoTarea.NO_COMPLETADA] },
      },
      select: {
        id: true,
        descripcion: true,
        estado: true,
        fechaInicio: true,
        fechaFin: true,
        conjunto: { select: { nit: true, nombre: true } },
      },
      orderBy: { fechaInicio: "asc" },
    });
  }

  /**
   * Cierre administrativo en bloque de las tareas abiertas de un operario
   * (usado cuando el gerente necesita liberarlo para trasladarlo de conjunto).
   */
  async cerrarTareasAbiertasOperario(
    operarioId: string,
    payload: unknown,
    actor: { id: string; rol: string },
  ) {
    const dto = CerrarTareasAbiertasDTO.parse(payload);
    const empresaId = await this.resolverEmpresaNit();
    const operario = await this.prisma.operario.findFirst({
      where: { id: operarioId, empresaId },
      select: { id: true },
    });
    if (!operario) throw new Error("Operario no encontrado.");

    const tareasAbiertas = await this.prisma.tarea.findMany({
      where: {
        operarios: { some: { id: operarioId } },
        borrador: false,
        estado: { notIn: [EstadoTarea.APROBADA, EstadoTarea.NO_COMPLETADA] },
      },
      select: { id: true },
    });
    if (!tareasAbiertas.length) return { cerradas: 0 };

    const ids = tareasAbiertas.map((t) => t.id);
    const ahora = new Date();
    const estadoDestino =
      dto.resultado === "COMPLETADA"
        ? EstadoTarea.APROBADA
        : EstadoTarea.NO_COMPLETADA;
    const observaciones =
      dto.observaciones && dto.observaciones.length
        ? dto.observaciones
        : `Tarea cerrada automáticamente (${
            dto.resultado === "COMPLETADA" ? "completada" : "no completada"
          }) por traslado del operario a otro conjunto.`;

    await this.prisma.$transaction(async (tx) => {
      await tx.usoMaquinaria.updateMany({
        where: { tareaId: { in: ids }, fechaFin: null },
        data: {
          fechaFin: ahora,
          operarioId,
          observacion: "Devuelta por traslado del operario a otro conjunto",
        },
      });

      await tx.usoHerramienta.updateMany({
        where: { tareaId: { in: ids }, fechaFin: null },
        data: {
          fechaFin: ahora,
          operarioId,
          estado: EstadoUsoHerramienta.DEVUELTA,
          observacion: "Devuelta por traslado del operario a otro conjunto",
        },
      });

      await tx.maquinariaConjunto.updateMany({
        where: { tareaId: { in: ids } },
        data: { tareaId: null, operarioId: null, fechaDevolucionEstimada: null },
      });

      await tx.tarea.updateMany({
        where: { id: { in: ids } },
        data: {
          estado: estadoDestino,
          observaciones,
          fechaFinalizarTarea: ahora,
          fechaVerificacion: dto.resultado === "COMPLETADA" ? ahora : null,
          finalizadaPorId: actor.id,
          finalizadaPorRol: actor.rol,
        },
      });
    });

    return { cerradas: ids.length };
  }

  /**
   * Traslada un operario a otro conjunto, reemplazando su(s) conjunto(s)
   * actual(es). Se bloquea si aún tiene tareas abiertas: primero deben
   * cerrarse (ver cerrarTareasAbiertasOperario) o reasignarse.
   */
  async trasladarOperario(operarioId: string, payload: unknown) {
    const dto = TrasladarOperarioDTO.parse(payload);
    const empresaId = await this.resolverEmpresaNit();

    const [operario, conjuntoDestino] = await Promise.all([
      this.prisma.operario.findFirst({
        where: { id: operarioId, empresaId },
        select: { id: true, conjuntos: { select: { nit: true } } },
      }),
      this.prisma.conjunto.findFirst({
        where: { nit: dto.conjuntoId, empresaId },
        select: { nit: true },
      }),
    ]);
    if (!operario) throw new Error("Operario no encontrado.");
    if (!conjuntoDestino) throw new Error("Conjunto destino no encontrado.");
    await this.asegurarJerarquia({
      operacion: "trasladar al operario",
      usuarioId: operarioId,
      rolActual: Rol.operario,
    });

    const yaEstaSoloAhi =
      operario.conjuntos.length === 1 &&
      operario.conjuntos[0]?.nit === dto.conjuntoId;
    if (yaEstaSoloAhi) {
      throw new Error("El operario ya pertenece a ese conjunto.");
    }

    const tareasAbiertas = await this.prisma.tarea.count({
      where: {
        operarios: { some: { id: operarioId } },
        borrador: false,
        estado: { notIn: [EstadoTarea.APROBADA, EstadoTarea.NO_COMPLETADA] },
      },
    });
    if (tareasAbiertas > 0) {
      const err: any = new Error(`TAREAS_ABIERTAS_${tareasAbiertas}`);
      err.status = 409;
      throw err;
    }

    await this.prisma.$transaction(async (tx) => {
      // El operario deja TODOS sus conjuntos actuales (el `set` de abajo los
      // reemplaza por solo el destino): libera cualquier plaza/necesidad que
      // ocupara en ellos para que quede vacante en vez de asignada a alguien
      // que ya no está ahí. La tarea/definición vinculada a esa plaza sigue
      // intacta; solo queda sin operario hasta que se reasigne (lo publicado
      // ya está cerrado por la validación de arriba; esto alcanza al borrador).
      const plazasOcupadas = await tx.conjuntoNecesidadOperario.findMany({
        where: { operarioId, activo: true },
        select: { id: true, conjuntoId: true, etiqueta: true },
      });
      await tx.conjuntoNecesidadOperario.updateMany({
        where: { operarioId, activo: true },
        data: { operarioId: null },
      });
      for (const plaza of plazasOcupadas) {
        await sincronizarActividadesConTitularDePlaza(tx, {
          conjuntoId: plaza.conjuntoId,
          plazaId: plaza.id,
          anteriorId: operarioId,
          nuevoId: null,
        });
      }
      await tx.operario.update({
        where: { id: operarioId },
        data: { conjuntos: { set: [{ nit: dto.conjuntoId }] } },
      });

      const conjuntosAntes = operario.conjuntos.map((c) => c.nit);
      await this.auditarUsuarios(tx, {
        modulo: ModuloAuditoria.PERSONAL,
        entidad: EntidadAuditoria.OPERARIO,
        entidadId: operarioId,
        accion: AccionAuditoria.TRASLADAR,
        conjuntoId: dto.conjuntoId,
        descripcion: `${describirActor(this.actor)} trasladó al operario ${operarioId} de ${conjuntosAntes.join(", ") || "ningún conjunto"} a ${dto.conjuntoId}${plazasOcupadas.length ? `; quedaron vacantes ${plazasOcupadas.length} plaza(s)` : ""}.`,
        datosAntes: { conjuntos: conjuntosAntes },
        datosDespues: { conjuntos: [dto.conjuntoId] },
        metadataJson: {
          plazasLiberadas: plazasOcupadas.map((p) => ({
            id: p.id,
            conjuntoId: p.conjuntoId,
            etiqueta: p.etiqueta,
          })),
        },
      });
    });

    return { ok: true as const };
  }

  /* ===================== INVENTARIO / INSUMOS ===================== */

  async agregarInsumoAConjunto(payload: unknown) {
    const dto = AgregarInsumoAConjuntoDTO.parse(payload);

    const inventario = await this.prisma.inventario.findUnique({
      where: { conjuntoId: dto.conjuntoId },
    });
    if (!inventario)
      throw new Error(
        `Ã¢ÂÅ’ No se encontrÃƒÂ³ inventario para el conjunto ${dto.conjuntoId}`,
      );

    return this.prisma.$transaction(async (tx) => {
      const existente = await tx.inventarioInsumo.findUnique({
        where: {
          inventarioId_insumoId: {
            inventarioId: inventario.id,
            insumoId: dto.insumoId,
          },
        },
      });

      const inventarioInsumo = existente
        ? await tx.inventarioInsumo.update({
            where: { id: existente.id },
            data: { cantidad: { increment: dto.cantidad } },
          })
        : await tx.inventarioInsumo.create({
            data: {
              inventarioId: inventario.id,
              insumoId: dto.insumoId,
              cantidad: dto.cantidad,
            },
          });

      await tx.consumoInsumo.create({
        data: {
          inventarioId: inventario.id,
          insumoId: dto.insumoId,
          tipo: TipoMovimientoInsumo.ENTRADA,
          cantidad: dto.cantidad,
          fecha: new Date(),
        },
      });

      return inventarioInsumo;
    });
  }

  /** CatÃƒÂ¡logo corporativo: empresaId = null (ajusta si usas catÃƒÂ¡logo por empresa) */
  async agregarInsumoAlCatalogo(payload: unknown, empresaId: string) {
    const dto = CrearInsumoDTO.parse(payload);

    const existe = await this.prisma.insumo.findFirst({
      where: { empresaId, nombre: dto.nombre, unidad: dto.unidad },
      select: { id: true },
    });
    if (existe)
      throw new Error(
        "Ã°Å¸Å¡Â« Ya existe un insumo con ese nombre y unidad en el catÃƒÂ¡logo.",
      );

    return this.prisma.insumo.create({
      data: {
        nombre: dto.nombre,
        unidad: dto.unidad,
        empresaId, // Ã¢Å“â€¦ ya no null
        categoria: dto.categoria,
        umbralBajo: dto.umbralBajo ?? null,
      },
      select: insumoPublicSelect,
    });
  }

  async listarCatalogo(empresaId: string) {
    return this.prisma.insumo.findMany({
      where: { empresaId },
      select: insumoPublicSelect,
    });
  }

  async listarSupervisores() {
    const empresaId = await this.resolverEmpresaNit();
    const supervisores = await this.prisma.usuario.findMany({
      where: {
        rol: Rol.supervisor,
        supervisor: { empresaId },
      },
      select: usuarioPublicSelect,
      orderBy: { nombre: "asc" },
    });

    return supervisores.map(toUsuarioPublico);
  }

  /* ===================== TAREAS ===================== */

  private prioridadesPreventivaReemplazables(prioridadCorrectiva: number): number[] {
    if (prioridadCorrectiva <= 1) return [1, 2, 3];
    if (prioridadCorrectiva === 2) return [2, 3];
    return [3];
  }

  private tipoOpcionReemplazo(
    prioridadCorrectiva: number,
    prioridadPreventiva: number,
  ): "AUTO" | "CONFIRM_WARN" | "CONFIRM_DANGER" | null {
    const permitidas =
      this.prioridadesPreventivaReemplazables(prioridadCorrectiva);
    if (!permitidas.includes(prioridadPreventiva)) return null;
    if (prioridadPreventiva === 3) return "AUTO";
    if (prioridadPreventiva === 2) return "CONFIRM_WARN";
    if (prioridadPreventiva === 1) return "CONFIRM_DANGER";
    return null;
  }

  private dateAtMinute(base: Date, minute: number) {
    const d = new Date(base);
    d.setHours(0, 0, 0, 0);
    d.setMinutes(Math.max(0, Math.min(1440, minute)));
    return d;
  }

  private isSameDay(a: Date, b: Date) {
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }

  private buildReemplazoMotivo(params: {
    prioridadCorrectiva: number;
    prioridadPreventiva: number;
    resultado:
      | "CANCELADA_AUTO"
      | "CANCELADA_MANUAL"
      | "CANCELADA_SIN_CUPO"
      | "REPROGRAMADA";
    motivoUsuario?: string | null;
    accion?: "CANCELAR" | "REPROGRAMAR";
  }) {
    const { prioridadCorrectiva, prioridadPreventiva, resultado, motivoUsuario, accion } =
      params;
    const motivo = (motivoUsuario ?? "").trim();
    const parts = [
      `REEMPLAZO_CORRECTIVA_P${prioridadCorrectiva}`,
      `PREVENTIVA_P${prioridadPreventiva}`,
      `RESULTADO:${resultado}`,
      `ACCION:${accion ?? (resultado === "REPROGRAMADA" ? "REPROGRAMAR" : "CANCELAR")}`,
    ];
    if (motivo) parts.push(`MOTIVO_USUARIO:${motivo}`);
    return parts.join("; ");
  }

  private buildBloqueoNoReemplazableMessage(params: {
    prioridadCorrectiva: number;
    tarea: {
      id: number;
      tipo: string;
      prioridad: number | null;
      descripcion: string | null;
    } | null;
    hasSuggested: boolean;
  }) {
    const { prioridadCorrectiva, tarea, hasSuggested } = params;
    if (!tarea) {
      return hasSuggested
        ? "A esa hora ya hay una tarea que no se puede reemplazar con esta prioridad. Puedes mover la correctiva al siguiente hueco disponible."
        : "A esa hora ya hay una tarea que no se puede reemplazar con esta prioridad y no se encontro hueco en el mismo dia.";
    }

    const tipo = String(tarea.tipo ?? "TAREA").toUpperCase();
    const tipoLabel = tipo === "PREVENTIVA" ? "preventiva" : "correctiva";
    const prioridad = Number(tarea.prioridad ?? 0);
    const descripcion = String(tarea.descripcion ?? "").trim();
    const ref = descripcion.length > 0
      ? `${tipoLabel} \"${descripcion}\"`
      : `${tipoLabel} #${tarea.id}`;

    return hasSuggested
      ? `A esta hora hay ${ref} prioridad ${prioridad}. La correctiva prioridad ${prioridadCorrectiva} no la puede reemplazar. Puedes moverla al siguiente hueco disponible.`
      : `A esta hora hay ${ref} prioridad ${prioridad}. La correctiva prioridad ${prioridadCorrectiva} no la puede reemplazar y no se encontro hueco en el mismo dia.`;
  }

  private async buscarSugerenciaMismoDia(params: {
    prisma: PrismaClient | Prisma.TransactionClient;
    conjuntoId: string;
    inicio: Date;
    durMin: number;
    operariosIds: string[];
  }): Promise<{ suggestedInicio: Date; suggestedFin: Date } | null> {
    const { prisma, conjuntoId, inicio, durMin, operariosIds } = params;
    const ds = dateToDiaSemana(inicio);
    const horario = await prisma.conjuntoHorario.findFirst({
      where: { conjuntoId, dia: ds as any },
    });

    if (!horario) return null;

    const startMin = toMin(horario.horaApertura);
    const endMin = toMin(horario.horaCierre);

    const bloqueosDescanso = buildBloqueosPorDescanso({
      startMin,
      endMin,
      descansoStartMin: horario.descansoInicio
        ? toMin(horario.descansoInicio)
        : undefined,
      descansoEndMin: horario.descansoFin
        ? toMin(horario.descansoFin)
        : undefined,
    } as any);

      const bloqueosPatron = await buildBloqueosPorPatronJornada({
        prisma: prisma as any,
        conjuntoId,
        fechaDia: inicio,
        horarioDia: {
          startMin,
          endMin,
          descansoStartMin: horario.descansoInicio
            ? toMin(horario.descansoInicio)
            : undefined,
          descansoEndMin: horario.descansoFin
            ? toMin(horario.descansoFin)
            : undefined,
        } as any,
        operariosIds,
      });

    const bloqueos = [...bloqueosDescanso, ...bloqueosPatron];

    const agenda = await buildAgendaPorOperarioDia({
      prisma: prisma as any,
      conjuntoId,
      fechaDia: inicio,
      operariosIds,
      incluirBorrador: false,
      bloqueosGlobales: bloqueos,
      excluirEstados: ESTADOS_NO_BLOQUEAN_AGENDA as any,
    });

    const all: Intervalo[] = [];
    for (const opId of Object.keys(agenda)) all.push(...agenda[opId]);
    const ocupadosGlobal = mergeIntervalos(all);

    const bloques = buscarHuecoDiaConSplitEarliest({
      startMin,
      endMin,
      durMin,
      ocupados: ocupadosGlobal,
      bloqueos,
      desiredStartMin: toMinOfDaySafe(inicio),
      maxBloques: 2,
    });

    if (!bloques) return null;

    const sugStart = bloques[0].i;
    const sugEnd = bloques[bloques.length - 1].f;

    const suggestedInicio = new Date(inicio);
    suggestedInicio.setHours(0, 0, 0, 0);
    suggestedInicio.setMinutes(sugStart);

    const suggestedFin = new Date(inicio);
    suggestedFin.setHours(0, 0, 0, 0);
    suggestedFin.setMinutes(sugEnd);

    return { suggestedInicio, suggestedFin };
  }

  private async buscarOpcionesReemplazoParaCorrectiva(params: {
    prisma: PrismaClient;
    conjuntoId: string;
    inicio: Date;
    fin: Date;
    prioridadCorrectiva: number;
    operariosIds: string[];
  }): Promise<{
    autoOptions: Array<{
      reemplazarIds: number[];
      prioridadObjetivo: number;
      resumen: string;
      tareas: Array<{
        id: number;
        tipo: string;
        prioridad: number;
        descripcion: string;
        fechaInicio: Date;
        fechaFin: Date;
      }>;
    }>;
    confirmOptions: Array<{
      reemplazarIds: number[];
      prioridadObjetivo: number;
      tipoConfirmacion: "CONFIRM_WARN" | "CONFIRM_DANGER";
      resumen: string;
      tareas: Array<{
        id: number;
        tipo: string;
        prioridad: number;
        descripcion: string;
        fechaInicio: Date;
        fechaFin: Date;
      }>;
    }>;
  }> {
    const {
      prisma,
      conjuntoId,
      inicio,
      fin,
      prioridadCorrectiva,
      operariosIds,
    } = params;

    const prioridadesPermitidas =
      this.prioridadesPreventivaReemplazables(prioridadCorrectiva);

    const candidatas = await prisma.tarea.findMany({
      where: {
        conjuntoId,
        borrador: false,
        tipo: "PREVENTIVA" as any,
        prioridad: { in: prioridadesPermitidas },
        fechaInicio: { lt: fin },
        fechaFin: { gt: inicio },
        estado: { in: ESTADOS_REEMPLAZABLES as any },
        ...(operariosIds.length
          ? { operarios: { some: { id: { in: operariosIds } } } }
          : {}),
      },
      select: {
        id: true,
        tipo: true,
        prioridad: true,
        descripcion: true,
        fechaInicio: true,
        fechaFin: true,
        grupoPlanId: true,
      },
      orderBy: [{ prioridad: "desc" }, { fechaInicio: "asc" }],
    });

    const autoOptions: Array<{
      reemplazarIds: number[];
      prioridadObjetivo: number;
      resumen: string;
      tareas: Array<{
        id: number;
        tipo: string;
        prioridad: number;
        descripcion: string;
        fechaInicio: Date;
        fechaFin: Date;
      }>;
    }> = [];

    const confirmOptions: Array<{
      reemplazarIds: number[];
      prioridadObjetivo: number;
      tipoConfirmacion: "CONFIRM_WARN" | "CONFIRM_DANGER";
      resumen: string;
      tareas: Array<{
        id: number;
        tipo: string;
        prioridad: number;
        descripcion: string;
        fechaInicio: Date;
        fechaFin: Date;
      }>;
    }> = [];

    const seen = new Set<string>();
    const gruposElegibles: Array<{
      ids: number[];
      tareas: Array<{
        id: number;
        tipo: string;
        prioridad: number;
        descripcion: string;
        fechaInicio: Date;
        fechaFin: Date;
      }>;
      prioridadObjetivo: number;
      tipoOpcion: "AUTO" | "CONFIRM_WARN" | "CONFIRM_DANGER";
    }> = [];

    for (const cand of candidatas) {
      const idsAExcluir = cand.grupoPlanId
        ? (
            await prisma.tarea.findMany({
              where: {
                grupoPlanId: cand.grupoPlanId,
                fechaInicio: { lt: fin },
                fechaFin: { gt: inicio },
                estado: { in: ESTADOS_REEMPLAZABLES as any },
              },
              select: { id: true },
            })
          ).map((x) => x.id)
        : [cand.id];

      const key = idsAExcluir.slice().sort((a, b) => a - b).join(",");
      if (seen.has(key)) continue;
      seen.add(key);

      const tareas = await prisma.tarea.findMany({
        where: { id: { in: idsAExcluir } },
        select: {
          id: true,
          tipo: true,
          prioridad: true,
          descripcion: true,
          fechaInicio: true,
          fechaFin: true,
        },
        orderBy: [{ fechaInicio: "asc" }, { id: "asc" }],
      });

      if (!tareas.length) continue;
      if (
        !tareas.every(
          (t) =>
            t.tipo === "PREVENTIVA" &&
            prioridadesPermitidas.includes(t.prioridad ?? 2),
        )
      ) {
        continue;
      }

      const prioridadObjetivo = Math.min(...tareas.map((t) => t.prioridad ?? 2));
      const tipoOpcion = this.tipoOpcionReemplazo(
        prioridadCorrectiva,
        prioridadObjetivo,
      );
      if (!tipoOpcion) continue;
      gruposElegibles.push({
        ids: idsAExcluir,
        tareas,
        prioridadObjetivo,
        tipoOpcion,
      });

      const conflictoRestante = await prisma.tarea.findFirst({
        where: {
          conjuntoId,
          id: { notIn: idsAExcluir },
          fechaInicio: { lt: fin },
          fechaFin: { gt: inicio },
          estado: { notIn: ESTADOS_NO_BLOQUEAN_AGENDA as any },
          ...(operariosIds.length
            ? { operarios: { some: { id: { in: operariosIds } } } }
            : {}),
        },
        select: { id: true },
      });
      if (conflictoRestante) continue;

      const first = tareas[0];
      const resumen =
        tareas.length === 1
          ? `Reemplazar [P${prioridadObjetivo}] ${first.descripcion} (${first.fechaInicio.toISOString()} - ${first.fechaFin.toISOString()})`
          : `Reemplazar grupo (${tareas.length} tareas) - Ej: ${first.descripcion}`;

      if (tipoOpcion === "AUTO") {
        autoOptions.push({
          reemplazarIds: idsAExcluir,
          prioridadObjetivo,
          resumen,
          tareas,
        });
      } else {
        confirmOptions.push({
          reemplazarIds: idsAExcluir,
          prioridadObjetivo,
          tipoConfirmacion: tipoOpcion,
          resumen,
          tareas,
        });
      }

      if (autoOptions.length + confirmOptions.length >= 20) break;
    }

    // Si ninguna opcion individual libera completamente el horario,
    // probar la combinacion de todas las preventivas bloqueantes elegibles.
    if (!autoOptions.length && !confirmOptions.length && gruposElegibles.length >= 2) {
      const idsCombinados = Array.from(
        new Set(gruposElegibles.flatMap((g) => g.ids)),
      ).sort((a, b) => a - b);

      if (idsCombinados.length) {
        const keyCombo = idsCombinados.join(",");
        if (!seen.has(keyCombo)) {
          const tareasCombo = await prisma.tarea.findMany({
            where: { id: { in: idsCombinados } },
            select: {
              id: true,
              tipo: true,
              prioridad: true,
              descripcion: true,
              fechaInicio: true,
              fechaFin: true,
            },
            orderBy: [{ fechaInicio: "asc" }, { id: "asc" }],
          });

          const conflictoRestante = await prisma.tarea.findFirst({
            where: {
              conjuntoId,
              id: { notIn: idsCombinados },
              fechaInicio: { lt: fin },
              fechaFin: { gt: inicio },
              estado: { notIn: ESTADOS_NO_BLOQUEAN_AGENDA as any },
              ...(operariosIds.length
                ? { operarios: { some: { id: { in: operariosIds } } } }
                : {}),
            },
            select: { id: true },
          });

          if (!conflictoRestante && tareasCombo.length) {
            const prioridadObjetivo = Math.min(
              ...tareasCombo.map((t) => t.prioridad ?? 2),
            );
            const tipoOpcion = this.tipoOpcionReemplazo(
              prioridadCorrectiva,
              prioridadObjetivo,
            );

            if (tipoOpcion) {
              const listado = tareasCombo
                .map((t) => `#${t.id}(P${t.prioridad ?? 2})`)
                .join(", ");
              const resumen =
                `Reemplazar ${tareasCombo.length} preventivas que bloquean el horario: ` +
                listado;

              if (tipoOpcion === "AUTO") {
                autoOptions.push({
                  reemplazarIds: idsCombinados,
                  prioridadObjetivo,
                  resumen,
                  tareas: tareasCombo,
                });
              } else {
                confirmOptions.push({
                  reemplazarIds: idsCombinados,
                  prioridadObjetivo,
                  tipoConfirmacion: tipoOpcion,
                  resumen,
                  tareas: tareasCombo,
                });
              }
            }
          }
        }
      }
    }

    return { autoOptions, confirmOptions };
  }

  private async buscarHuecoReprogramacionEnMes(params: {
    tx: Prisma.TransactionClient;
    conjuntoId: string;
    tarea: {
      id: number;
      fechaInicio: Date;
      fechaFin: Date;
      duracionMinutos: number | null;
      operarios: Array<{ id: string }>;
    };
    fechaDesde: Date;
  }): Promise<{ fechaInicio: Date; fechaFin: Date } | null> {
    const { tx, conjuntoId, tarea, fechaDesde } = params;
    const durMin = Math.max(
      1,
      tarea.duracionMinutos ??
        Math.round((tarea.fechaFin.getTime() - tarea.fechaInicio.getTime()) / 60000),
    );

    const base = new Date(
      Math.max(tarea.fechaInicio.getTime(), fechaDesde.getTime()),
    );
    base.setHours(0, 0, 0, 0);

    const targetYear = tarea.fechaInicio.getFullYear();
    const targetMonth = tarea.fechaInicio.getMonth();

    const operariosIds = tarea.operarios.map((o) => String(o.id));
    const estadosNoBloqueantes = ESTADOS_NO_BLOQUEAN_AGENDA as any;

    for (let guard = 0; guard < 40; guard++) {
      if (
        base.getFullYear() !== targetYear ||
        base.getMonth() !== targetMonth
      ) {
        return null;
      }

      const dia = dateToDiaSemana(base);
      const horario = await tx.conjuntoHorario.findFirst({
        where: { conjuntoId, dia: dia as any },
      });
      if (horario) {
        const startMin = toMin(horario.horaApertura);
        const endMin = toMin(horario.horaCierre);
        const desiredStartMin = this.isSameDay(base, fechaDesde)
          ? Math.max(startMin, toMinOfDaySafe(fechaDesde))
          : startMin;

        if (desiredStartMin < endMin) {
          const bloqueosDescanso = buildBloqueosPorDescanso({
            startMin,
            endMin,
            descansoStartMin: horario.descansoInicio
              ? toMin(horario.descansoInicio)
              : undefined,
            descansoEndMin: horario.descansoFin
              ? toMin(horario.descansoFin)
              : undefined,
          } as any);

          const bloqueosPatron = await buildBloqueosPorPatronJornada({
            prisma: tx as any,
            conjuntoId,
            fechaDia: base,
            horarioDia: {
              startMin,
              endMin,
              descansoStartMin: horario.descansoInicio
                ? toMin(horario.descansoInicio)
                : undefined,
              descansoEndMin: horario.descansoFin
                ? toMin(horario.descansoFin)
                : undefined,
            } as any,
            operariosIds,
          });
          const bloqueos = [...bloqueosDescanso, ...bloqueosPatron];

          const iniDia = new Date(
            base.getFullYear(),
            base.getMonth(),
            base.getDate(),
            0,
            0,
            0,
            0,
          );
          const finDia = new Date(
            base.getFullYear(),
            base.getMonth(),
            base.getDate(),
            23,
            59,
            59,
            999,
          );

          const ocupadas = await tx.tarea.findMany({
            where: {
              conjuntoId,
              id: { not: tarea.id },
              fechaInicio: { lte: finDia },
              fechaFin: { gte: iniDia },
              estado: { notIn: estadosNoBloqueantes },
              ...(operariosIds.length
                ? { operarios: { some: { id: { in: operariosIds } } } }
                : {}),
            },
            select: { fechaInicio: true, fechaFin: true },
          });

          const ocupados = mergeIntervalos(
            ocupadas.map((t) => ({
              i: toMinOfDaySafe(t.fechaInicio),
              f: toMinOfDaySafe(t.fechaFin),
            })),
          );

          const bloque = buscarHuecoDiaConSplitEarliest({
            startMin,
            endMin,
            durMin,
            ocupados,
            bloqueos,
            desiredStartMin,
            maxBloques: 1,
          });

          if (bloque?.length) {
            return {
              fechaInicio: this.dateAtMinute(base, bloque[0].i),
              fechaFin: this.dateAtMinute(base, bloque[0].f),
            };
          }
        }
      }

      base.setDate(base.getDate() + 1);
      base.setHours(0, 0, 0, 0);
    }

    return null;
  }

  private async listarHuecosReprogramacionEnMes(params: {
    tx: Prisma.TransactionClient;
    conjuntoId: string;
    tarea: {
      id: number;
      fechaInicio: Date;
      fechaFin: Date;
      duracionMinutos: number | null;
      operarios: Array<{ id: string }>;
    };
    fechaDesde: Date;
    limit?: number;
  }): Promise<Array<{ fechaInicio: Date; fechaFin: Date }>> {
    const { tx, conjuntoId, tarea, fechaDesde, limit = 5 } = params;
    const out: Array<{ fechaInicio: Date; fechaFin: Date }> = [];
    let cursor = new Date(fechaDesde);

    for (let guard = 0; guard < Math.max(1, limit) * 3; guard++) {
      const slot = await this.buscarHuecoReprogramacionEnMes({
        tx,
        conjuntoId,
        tarea,
        fechaDesde: cursor,
      });
      if (!slot) break;

      const duplicate = out.some(
        (item) =>
          item.fechaInicio.getTime() === slot.fechaInicio.getTime() &&
          item.fechaFin.getTime() === slot.fechaFin.getTime(),
      );
      if (!duplicate) {
        out.push(slot);
        if (out.length >= limit) break;
      }

      cursor = new Date(slot.fechaFin.getTime() + 60000);
    }

    return out;
  }

  /**
   * Una tarea nueva solo se crea dentro del alcance de quien la pide: el
   * conjunto en su empresa y, si es administrador, uno de los suyos; la
   * ubicación y el elemento de ese conjunto; el supervisor y los operarios de
   * la empresa (los operarios, además, del conjunto). Si no, 404 igual que si
   * no existiera, antes de mirar la agenda del conjunto. Sin empresa es una
   * llamada interna (el cronograma) que ya parte de datos del conjunto.
   */
  private async exigirAltaDeTareaEnAlcance(
    dto: {
      conjuntoId?: string | null;
      ubicacionId: number;
      elementoId: number;
      supervisorId?: string | null;
      requiereTomaParametros?: boolean;
    },
    operariosIds: string[],
  ): Promise<void> {
    if (dto.requiereTomaParametros) await exigirLugarParaToma(this.prisma, dto.elementoId);
    const empresaId = String(this.empresaIdAutenticada ?? "").trim();
    if (!empresaId) return;
    if (!dto.conjuntoId) throw recursoFueraDeEmpresa();

    await exigirConjuntoDestinoEnAlcance(this.prisma, this.actor, empresaId, dto.conjuntoId);
    await validarRelacionesDeTarea({
      prisma: this.prisma,
      empresaId,
      conjuntoId: dto.conjuntoId,
      lugar: { ubicacionId: dto.ubicacionId, elementoId: dto.elementoId },
      supervisorId: dto.supervisorId,
      operariosIds,
    });
  }

  async asignarTarea(payload: unknown) {
    const asignadorId = this.extraerAsignadorId(payload);
    const dto = CrearTareaDTO.parse(payload);

    const inicio = dto.fechaInicio;
    const operariosIds =
      dto.operariosIds?.map(String) ??
      (dto.operarioId ? [String(dto.operarioId)] : []);
    await this.exigirAltaDeTareaEnAlcance(dto, operariosIds);
    const noLaborable = await this.validarFechaLaborable(inicio, {
      conjuntoId: dto.conjuntoId,
      operariosIds,
    });
    if (noLaborable) return noLaborable;

    const periodoAnio = inicio.getFullYear();
    const periodoMes = inicio.getMonth() + 1;

    const durMin =
      dto.duracionMinutos ??
      (dto.duracionHoras
        ? Math.max(1, Math.round(dto.duracionHoras * 60))
        : undefined) ??
      (dto.fechaFin
        ? Math.max(
            1,
            Math.round((dto.fechaFin.getTime() - inicio.getTime()) / 60000),
          )
        : undefined);

    if (!durMin) {
      return {
        ok: false,
        reason: "FALTA_DURACION",
        message: "Debe indicar duraciÃƒÂ³n.",
      };
    }

    const fin = dto.fechaFin ?? new Date(inicio.getTime() + durMin * 60000);

    if (operariosIds.length) {
      const disponibilidad = await validarOperariosDisponiblesEnFecha({
        prisma: this.prisma,
        fecha: inicio,
        operariosIds,
      });
      if (!disponibilidad.ok) {
        return {
          ok: false,
          reason: "OPERARIO_NO_DISPONIBLE",
          message: `Los operarios ${disponibilidad.noDisponibles.join(", ")} no tienen disponibilidad para ese dia.`,
        };
      }
      if (dto.conjuntoId) {
        const limite = await validarLimiteSemanalOperarios({
          prisma: this.prisma,
          conjuntoId: dto.conjuntoId,
          operariosIds,
          fechaInicio: inicio,
          duracionMinutos: durMin,
        });
        if (!limite.ok) {
          return {
            ok: false,
            reason: "LIMITE_SEMANAL_SUPERADO",
            message: await this.describirLimiteSemanal(limite.detalle, durMin),
          };
        }
      }
    }

    const tipo = (dto.tipo ?? "CORRECTIVA") as any;
    const prioridad = dto.prioridad ?? 2;

    const maquinariaIds: number[] = Array.isArray((dto as any).maquinariaIds)
      ? (dto as any).maquinariaIds
          .map((x: any) => Number(x))
          .filter((n: number) => Number.isFinite(n) && n > 0)
      : [];
    const herramientas = Array.isArray((dto as any).herramientas)
      ? (dto as any).herramientas
          .map((x: any) => ({
            herramientaId: Number(x?.herramientaId),
            cantidad: Number(x?.cantidad ?? 1),
          }))
          .filter(
            (x: { herramientaId: number; cantidad: number }) =>
              Number.isFinite(x.herramientaId) &&
              x.herramientaId > 0 &&
              Number.isFinite(x.cantidad) &&
              x.cantidad > 0,
          )
      : [];

    // =========================
    // Helpers de logÃƒÂ­stica (maquinaria)
    // =========================
    // TRANSACCIÃƒâ€œN
    // =========================
    // Dentro de un lote (MCP) el servicio ya trae el cliente de la
    // transacción del lote: las tareas anteriores del lote cuentan para el
    // solape y el límite semanal, y un fallo deshace todo el lote.
    return this.enTransaccion(async (tx) => {
      // Ã¢Å“â€¦ 0) Validar solape de operarios (bloque duro)
      if (dto.conjuntoId && operariosIds.length) {
        const choqueOperario = await tx.tarea.findFirst({
          where: {
            conjuntoId: dto.conjuntoId,
            borrador: false,
            estado: {
              notIn: ESTADOS_NO_BLOQUEAN_AGENDA as any,
            },
            // solape
            fechaInicio: { lt: fin },
            fechaFin: { gt: inicio },
            operarios: { some: { id: { in: operariosIds } } },
          },
          select: { id: true, fechaInicio: true, fechaFin: true },
        });

        if (choqueOperario) {
          const sugerencia = await this.buscarSugerenciaMismoDia({
            prisma: tx,
            conjuntoId: dto.conjuntoId,
            inicio,
            durMin,
            operariosIds,
          });

          if (sugerencia) {
            return {
              ok: false,
              reason: "HAY_SOLAPE_CON_TAREAS_EXISTENTES",
              message: "Ese horario ya esta ocupado por otra tarea.",
              suggestedInicio: sugerencia.suggestedInicio,
              suggestedFin: sugerencia.suggestedFin,
            };
          }

          // sin hueco sugerible
          return {
            ok: false,
            reason: "HAY_SOLAPE_CON_TAREAS_EXISTENTES",
            message:
              "Ese horario ya estÃƒÂ¡ ocupado y no se encontrÃƒÂ³ hueco en el dÃƒÂ­a.",
          };
        }
      }

      // 1Ã¯Â¸ÂÃ¢Æ’Â£ Crear la tarea
      const tarea = await tx.tarea.create({
        data: {
          descripcion: dto.descripcion,
          fechaInicio: inicio,
          fechaFin: fin,
          duracionMinutos: durMin,
          tipo,
          prioridad,
          estado: EstadoTarea.ASIGNADA,
          borrador: false,
          periodoAnio,
          periodoMes,
          ubicacionId: dto.ubicacionId,
          elementoId: dto.elementoId,
          conjuntoId: dto.conjuntoId ?? null,
          supervisorId:
            dto.supervisorId != null ? String(dto.supervisorId) : null,
          observaciones: dto.observaciones ?? null,
          requiereTomaParametros: dto.requiereTomaParametros === true,
          ...(operariosIds.length
            ? { operarios: { connect: operariosIds.map((id) => ({ id })) } }
            : {}),
        },
        select: { id: true },
      });

      // 2) Recursos elegidos: necesidad MANUAL + reserva de cada unidad con
      // la misma validación y protección de solape que la agenda de recursos.
      const herramientaItemIds = dto.herramientaItemIds ?? [];
      if (dto.conjuntoId && (maquinariaIds.length || herramientaItemIds.length || herramientas.length)) {
        await reservarRecursosDeTareaManual(tx, {
          empresaId: await this.resolverEmpresaNit(),
          tareaId: tarea.id,
          maquinariaIds,
          herramientaItemIds,
          herramientasPorTipo: herramientas,
          actor: { id: asignadorId },
        });
      }

      if (operariosIds.length) {
        const notificaciones = new NotificacionService(tx as any);
        await notificaciones.notificarAsignacionTareaOperarios({
          tareaId: tarea.id,
          descripcionTarea: dto.descripcion,
          conjuntoId: dto.conjuntoId ?? null,
          operariosIds,
          asignadorId,
        });
      }

      await new AuditoriaService(tx).registrar({
        modulo: ModuloAuditoria.TAREA,
        entidad: EntidadAuditoria.TAREA,
        entidadId: tarea.id,
        accion: AccionAuditoria.CREAR,
        conjuntoId: dto.conjuntoId ?? null,
        actor: { id: asignadorId },
        descripcion: `Se creo la tarea '${dto.descripcion}'.`,
        datosDespues: {
          fechaInicio: dto.fechaInicio,
          fechaFin: dto.fechaFin,
          tipo: dto.tipo,
          operariosIds,
        },
      });

      return {
        ok: true,
        message: "Tarea creada correctamente",
        tareaId: tarea.id,
      };
    });
  }

  async crearCorrectivaConReglas(payload: unknown): Promise<any> {
    const dto = CrearTareaDTO.parse(payload);
    const tipo = String(dto.tipo ?? "CORRECTIVA").toUpperCase();
    const prioridad = Number(dto.prioridad ?? 2);

    if (tipo !== "CORRECTIVA") {
      return {
        ok: false,
        reason: "NO_ES_CORRECTIVA",
        message: "Solo aplica para tareas correctivas.",
      };
    }
    if (!dto.conjuntoId) {
      return {
        ok: false,
        reason: "SIN_CONJUNTO",
        message: "conjuntoId es obligatorio.",
      };
    }

    const inicio = dto.fechaInicio;
    const operariosIds =
      dto.operariosIds?.map(String) ??
      (dto.operarioId ? [String(dto.operarioId)] : []);
    await this.exigirAltaDeTareaEnAlcance(dto, operariosIds);
    const noLaborable = await this.validarFechaLaborable(inicio, {
      conjuntoId: dto.conjuntoId,
      operariosIds,
    });
    if (noLaborable) return noLaborable;

    const durMin =
      dto.duracionMinutos ??
      (dto.duracionHoras
        ? Math.max(1, Math.round(dto.duracionHoras * 60))
        : undefined) ??
      (dto.fechaFin
        ? Math.max(
            1,
            Math.round((dto.fechaFin.getTime() - inicio.getTime()) / 60000),
          )
        : undefined);
    if (!durMin) {
      return {
        ok: false,
        reason: "FALTA_DURACION",
        message: "Debe indicar duraciÃƒÂ³n.",
      };
    }
    const fin = dto.fechaFin ?? new Date(inicio.getTime() + durMin * 60000);

    if (operariosIds.length) {
      const disponibilidad = await validarOperariosDisponiblesEnFecha({
        prisma: this.prisma,
        fecha: inicio,
        operariosIds,
      });
      if (!disponibilidad.ok) {
        return {
          ok: false,
          reason: "OPERARIO_NO_DISPONIBLE",
          message: `Los operarios ${disponibilidad.noDisponibles.join(", ")} no tienen disponibilidad para ese dia.`,
        };
      }
      if (dto.conjuntoId) {
        const limite = await validarLimiteSemanalOperarios({
          prisma: this.prisma,
          conjuntoId: dto.conjuntoId,
          operariosIds,
          fechaInicio: inicio,
          duracionMinutos: durMin,
        });
        if (!limite.ok) {
          return {
            ok: false,
            reason: "LIMITE_SEMANAL_SUPERADO",
            message: await this.describirLimiteSemanal(limite.detalle, durMin),
          };
        }
      }
    }

    // 1) Intentar creaciÃ³n normal exacta en el horario solicitado.
    let intento: any = await this.asignarTarea(dto);
    if (intento?.ok === true) {
      // ValidaciÃ³n defensiva: no dejar superposiciones reales por operario.
      const createdId = Number(intento?.tareaId ?? 0);
      if (createdId > 0 && dto.conjuntoId && operariosIds.length) {
        const solapeInconsistente = await this.prisma.tarea.findFirst({
          where: {
            id: { not: createdId },
            conjuntoId: dto.conjuntoId,
            borrador: false,
            fechaInicio: { lt: fin },
            fechaFin: { gt: inicio },
            estado: {
              notIn: ESTADOS_NO_BLOQUEAN_AGENDA as any,
            },
            operarios: { some: { id: { in: operariosIds } } },
          },
          select: { id: true },
        });

        if (solapeInconsistente) {
          try {
            // Reversión interna, sin actor: la tarea recién creada se borra
            // aunque quede fuera de su alcance de modificación (p. ej. un
            // supervisor que la dejó a cargo de otro).
            await new GerenteService(this.prisma, this.empresaIdAutenticada).eliminarTarea(
              this.prisma as any,
              createdId,
            );
          } catch {
            return {
              ok: false,
              reason: "SOLAPE_POST_CREACION",
              message:
                "Se detecto superposicion despues de crear la tarea y no fue posible revertirla automaticamente.",
            };
          }

          intento = {
            ok: false,
            reason: "HAY_SOLAPE_CON_TAREAS_EXISTENTES",
            message:
              "Ese horario ya esta ocupado por otra tarea del operario seleccionado.",
          };
        }
      }
    }

    if (intento?.ok === true) {
      return {
        ok: true,
        mode: "CREADA_SIN_REEMPLAZO",
        createdId: intento.tareaId,
        message: intento.message ?? "Tarea creada correctamente.",
      };
    }

    // 2) Si no fallÃ³ por solape, devolver error normal.
    if (intento?.reason !== "HAY_SOLAPE_CON_TAREAS_EXISTENTES") {
      return {
        ok: false,
        reason: intento?.reason ?? "SIN_HUECO",
        message: intento?.message ?? "No se pudo crear la tarea.",
      };
    }

    // 3) Buscar opciones de reemplazo permitidas por prioridad.
    const opciones = await this.buscarOpcionesReemplazoParaCorrectiva({
      prisma: this.prisma,
      conjuntoId: dto.conjuntoId,
      inicio,
      fin,
      prioridadCorrectiva: prioridad,
      operariosIds,
    });

    let suggestedInicio = intento?.suggestedInicio ?? null;
    let suggestedFin = intento?.suggestedFin ?? null;

    if (!suggestedInicio || !suggestedFin) {
      const sugerencia = await this.buscarSugerenciaMismoDia({
        prisma: this.prisma,
        conjuntoId: dto.conjuntoId,
        inicio,
        durMin,
        operariosIds,
      });
      suggestedInicio = sugerencia?.suggestedInicio ?? suggestedInicio;
      suggestedFin = sugerencia?.suggestedFin ?? suggestedFin;
    }

    const hasSuggested = Boolean(suggestedInicio && suggestedFin);

    const conflictoNoReemplazable = await this.prisma.tarea.findFirst({
      where: {
        conjuntoId: dto.conjuntoId,
        borrador: false,
        fechaInicio: { lt: fin },
        fechaFin: { gt: inicio },
        estado: { notIn: ESTADOS_NO_BLOQUEAN_AGENDA as any },
        ...(operariosIds.length
          ? { operarios: { some: { id: { in: operariosIds } } } }
          : {}),
        OR: [
          { tipo: { not: "PREVENTIVA" as any } },
          { prioridad: { notIn: this.prioridadesPreventivaReemplazables(prioridad) } },
        ],
      },
      select: {
        id: true,
        tipo: true,
        prioridad: true,
        descripcion: true,
      },
      orderBy: [
        { prioridad: "asc" },
        { fechaInicio: "asc" },
      ],
    });

    if (!opciones.autoOptions.length && !opciones.confirmOptions.length) {
      return {
        ok: false,
        reason: intento?.reason ?? "SIN_HUECO",
        message: conflictoNoReemplazable
          ? this.buildBloqueoNoReemplazableMessage({
              prioridadCorrectiva: prioridad,
              tarea: conflictoNoReemplazable,
              hasSuggested,
            })
          : hasSuggested
            ? "No hay reemplazos permitidos para esta correctiva, pero puedes moverla a un hueco disponible del mismo dia."
            : prioridad === 3
              ? "No hay hueco disponible en el mismo dia y esta correctiva prioridad 3 no tiene una preventiva prioridad 3 para reemplazar."
              : "No hay hueco disponible en el mismo dia y no existe una opcion de reemplazo valida.",
        suggestedInicio,
        suggestedFin,
      };
    }

    const soloAvisoAuto =
      opciones.autoOptions.length > 0 && opciones.confirmOptions.length === 0;

    const esCritica = opciones.confirmOptions.some(
      (o) => o.tipoConfirmacion === "CONFIRM_DANGER",
    );
    const prioridadObjetivo =
      opciones.confirmOptions
        .map((o) => o.prioridadObjetivo)
        .sort((a, b) => a - b)[0] ??
      opciones.autoOptions.map((o) => o.prioridadObjetivo).sort((a, b) => a - b)[0] ??
      prioridad;
    const requiereMotivo = opciones.confirmOptions.some(
      (o) => o.prioridadObjetivo <= 2,
    );

    return {
      ok: true,
      mode: "REQUIERE_DECISION_REEMPLAZO",
      message: hasSuggested
        ? soloAvisoAuto
          ? "No hay espacio a esa hora. Puedes mover la correctiva al siguiente hueco o revisar el reemplazo automatico de preventivas P3."
          : "No hay espacio a esa hora. Puedes mover la correctiva al siguiente hueco o reemplazar una preventiva."
        : soloAvisoAuto
          ? "No hay espacio a esa hora. Se requiere avisar el reemplazo automatico de preventivas prioridad 3 antes de crear la correctiva."
          : "No hay espacio a esa hora. Puedes reemplazar una preventiva segÃƒÂºn prioridad.",
      decisionMode: hasSuggested ? "MOVER_O_REEMPLAZAR" : "REEMPLAZAR",
      prioridadCorrectiva: prioridad,
      prioridadObjetivo,
      replacementNoticeOnly: soloAvisoAuto,
      criticalConfirmation: esCritica,
      confirmationVariant: soloAvisoAuto
        ? "info"
        : esCritica
          ? "danger"
          : "warning",
      confirmationColor: soloAvisoAuto ? "blue" : esCritica ? "red" : "amber",
      confirmationTitle: soloAvisoAuto
        ? "Aviso: reemplazo automatico sobre preventivas prioridad 3"
        : esCritica
          ? "Alerta crÃƒÂ­tica: reemplazo sobre preventiva prioridad 1"
          : "ConfirmaciÃƒÂ³n de reemplazo por prioridad",
      confirmationRequiresReason: soloAvisoAuto ? false : requiereMotivo,
      requiresReplacementAction: soloAvisoAuto ? false : true,
      suggestedInicio,
      suggestedFin,
      opcionesAuto: opciones.autoOptions,
      opcionesConfirmacion: opciones.confirmOptions,
      opciones: [...opciones.confirmOptions, ...opciones.autoOptions],
    };
  }

  async asignarTareaConReemplazoV2(payload: unknown): Promise<any> {
    const asignadorId = this.extraerAsignadorId(payload);
    const parsed = AsignarConReemplazoV2DTO.safeParse(payload);
    if (!parsed.success) {
      return {
        ok: false,
        reason: "PAYLOAD_INVALIDO",
        message: parsed.error.issues[0]?.message ?? "Payload invÃƒÂ¡lido.",
      };
    }

    const {
      tarea: dto,
      reemplazarIds,
      accionReemplazadas,
      motivoReemplazo,
      motivo,
      reprogramaciones,
    } = parsed.data;
    const motivoUsuario = (motivoReemplazo ?? motivo ?? "").trim() || null;
    const reprogramacionesMap = new Map(
      (reprogramaciones ?? []).map((item) => [item.tareaId, item]),
    );

    const tipo = String(dto.tipo ?? "CORRECTIVA").toUpperCase();
    const prioridad = Number(dto.prioridad ?? 2);

    if (tipo !== "CORRECTIVA") {
      return {
        ok: false,
        reason: "NO_ES_CORRECTIVA",
        message: "Solo se permite reemplazo para tareas correctivas.",
      };
    }
    if (!dto.conjuntoId) {
      return {
        ok: false,
        reason: "SIN_CONJUNTO",
        message: "conjuntoId es obligatorio para reemplazo.",
      };
    }

    const inicio = dto.fechaInicio;
    const operariosIds =
      dto.operariosIds?.map(String) ??
      (dto.operarioId ? [String(dto.operarioId)] : []);
    // También acota `reemplazarIds`: solo se buscan en este conjunto.
    await this.exigirAltaDeTareaEnAlcance(dto, operariosIds);
    const noLaborable = await this.validarFechaLaborable(inicio, {
      conjuntoId: dto.conjuntoId,
      operariosIds,
    });
    if (noLaborable) return noLaborable;

    const durMin =
      dto.duracionMinutos ??
      (dto.duracionHoras
        ? Math.max(1, Math.round(dto.duracionHoras * 60))
        : undefined) ??
      (dto.fechaFin
        ? Math.max(
            1,
            Math.round((dto.fechaFin.getTime() - inicio.getTime()) / 60000),
          )
        : undefined);
    if (!durMin) {
      return {
        ok: false,
        reason: "FALTA_DURACION",
        message: "Debe indicar duraciÃƒÂ³n.",
      };
    }
    const fin = dto.fechaFin ?? new Date(inicio.getTime() + durMin * 60000);

    if (operariosIds.length) {
      const disponibilidad = await validarOperariosDisponiblesEnFecha({
        prisma: this.prisma,
        fecha: inicio,
        operariosIds,
      });
      if (!disponibilidad.ok) {
        return {
          ok: false,
          reason: "OPERARIO_NO_DISPONIBLE",
          message: `Los operarios ${disponibilidad.noDisponibles.join(", ")} no tienen disponibilidad para ese dia.`,
        };
      }
      if (dto.conjuntoId) {
        const limite = await validarLimiteSemanalOperarios({
          prisma: this.prisma,
          conjuntoId: dto.conjuntoId,
          operariosIds,
          fechaInicio: inicio,
          duracionMinutos: durMin,
          // Las horas de las preventivas que se reemplazan se liberan.
          excluirTareaIds: reemplazarIds,
        });
        if (!limite.ok) {
          return {
            ok: false,
            reason: "LIMITE_SEMANAL_SUPERADO",
            message: await this.describirLimiteSemanal(limite.detalle, durMin),
          };
        }
      }
    }

    const maquinariaIds: number[] = Array.isArray((dto as any).maquinariaIds)
      ? (dto as any).maquinariaIds
          .map((x: any) => Number(x))
          .filter((n: number) => Number.isFinite(n) && n > 0)
      : [];
    const herramientas = Array.isArray((dto as any).herramientas)
      ? (dto as any).herramientas
          .map((x: any) => ({
            herramientaId: Number(x?.herramientaId),
            cantidad: Number(x?.cantidad ?? 1),
          }))
          .filter(
            (x: { herramientaId: number; cantidad: number }) =>
              Number.isFinite(x.herramientaId) &&
              x.herramientaId > 0 &&
              Number.isFinite(x.cantidad) &&
              x.cantidad > 0,
          )
      : [];

    const herramientaItemIds: number[] = Array.isArray((dto as any).herramientaItemIds)
      ? (dto as any).herramientaItemIds
          .map((x: any) => Number(x))
          .filter((n: number) => Number.isFinite(n) && n > 0)
      : [];

    const prioridadesPermitidas =
      this.prioridadesPreventivaReemplazables(prioridad);

    return this.prisma.$transaction(async (tx) => {
      const tareasReemplazar = await tx.tarea.findMany({
        where: {
          id: { in: reemplazarIds },
          conjuntoId: dto.conjuntoId!,
        },
        select: {
          id: true,
          tipo: true,
          prioridad: true,
          estado: true,
          fechaInicio: true,
          fechaFin: true,
          duracionMinutos: true,
          descripcion: true,
          fechaInicioOriginal: true,
          fechaFinOriginal: true,
          operarios: { select: { id: true } },
        },
      });

      if (tareasReemplazar.length !== reemplazarIds.length) {
        return {
          ok: false,
          reason: "REEMPLAZOS_INVALIDOS",
          message:
            "Una o mÃƒÂ¡s tareas a reemplazar no pertenecen al conjunto indicado.",
        };
      }

      for (const t of tareasReemplazar) {
        if (t.tipo !== "PREVENTIVA") {
          return {
            ok: false,
            reason: "REEMPLAZO_SOLO_PREVENTIVA",
            message: "Solo se pueden reemplazar tareas preventivas.",
          };
        }
        if (
          (ESTADOS_BLOQUEADOS_PARA_REEMPLAZO as readonly string[]).includes(
            t.estado as any,
          )
        ) {
          return {
            ok: false,
            reason: "NO_REEMPLAZAR_NO_ACTIVA",
            message:
              "No se pueden reemplazar tareas preventivas en estado APROBADA o PENDIENTE_REPROGRAMACION.",
          };
        }
        if (!prioridadesPermitidas.includes(t.prioridad ?? 2)) {
          return {
            ok: false,
            reason: "PRIORIDAD_NO_PERMITE_REEMPLAZO",
            message:
              "La prioridad de esta correctiva no permite reemplazar una preventiva con esa prioridad.",
          };
        }
        if (!(ESTADOS_REEMPLAZABLES as readonly string[]).includes(t.estado)) {
          return {
            ok: false,
            reason: "NO_REEMPLAZAR_NO_ACTIVA",
            message:
              "Solo se pueden reemplazar tareas preventivas en estado ASIGNADA o EN_PROCESO.",
          };
        }
      }

      const tiposDecision = tareasReemplazar.map((t) =>
        this.tipoOpcionReemplazo(prioridad, t.prioridad ?? 2),
      );
      if (tiposDecision.some((x) => x == null)) {
        return {
          ok: false,
          reason: "REEMPLAZO_NO_VALIDO",
          message: "La selecciÃƒÂ³n contiene tareas no reemplazables para esa prioridad.",
        };
      }

      const requiereConfirmacion = tiposDecision.some((x) => x !== "AUTO");
      if (requiereConfirmacion && !accionReemplazadas) {
        return {
          ok: false,
          reason: "ACCION_REEMPLAZO_REQUERIDA",
          message:
            "Debe indicar si las preventivas reemplazadas se reprograman o se marcan como no completadas.",
          };
        }

      if (accionReemplazadas === "REPROGRAMAR") {
        const opcionesReprogramacion = await Promise.all(
          tareasReemplazar.map(async (t) => {
            const slots = await this.listarHuecosReprogramacionEnMes({
              tx,
              conjuntoId: dto.conjuntoId!,
              tarea: {
                id: t.id,
                fechaInicio: t.fechaInicio,
                fechaFin: t.fechaFin,
                duracionMinutos: t.duracionMinutos,
                operarios: t.operarios,
              },
              fechaDesde: fin,
              limit: 5,
            });

            return {
              tareaId: t.id,
              descripcion: t.descripcion,
              prioridad: t.prioridad ?? 2,
              tipo: t.tipo,
              slots,
            };
          }),
        );

        const faltanSelecciones = tareasReemplazar.some(
          (t) => !reprogramacionesMap.has(t.id),
        );

        if (faltanSelecciones) {
          return {
            ok: false,
            needsReprogrammingSelection: true,
            message:
              "Selecciona una nueva franja horaria para cada preventiva reemplazada.",
            opcionesReprogramacion,
          };
        }

        for (const t of tareasReemplazar) {
          const seleccion = reprogramacionesMap.get(t.id);
          if (!seleccion) continue;

          const coincide = opcionesReprogramacion
            .find((item) => item.tareaId === t.id)
            ?.slots.some(
              (slot) =>
                slot.fechaInicio.getTime() === seleccion.fechaInicio.getTime() &&
                slot.fechaFin.getTime() === seleccion.fechaFin.getTime(),
            );

          if (!coincide) {
            return {
              ok: false,
              needsReprogrammingSelection: true,
              message:
                "Una de las franjas elegidas ya no esta disponible. Selecciona nuevamente el horario de reprogramacion.",
              opcionesReprogramacion,
            };
          }
        }
      }

      // Solo cuenta la agenda publicada: un borrador (p. ej. el del mes
      // siguiente) todavía no ocupa a nadie.
      const conflictosRestantes = await tx.tarea.findMany({
        where: {
          conjuntoId: dto.conjuntoId!,
          borrador: false,
          id: { notIn: reemplazarIds },
          fechaInicio: { lt: fin },
          fechaFin: { gt: inicio },
          estado: { notIn: ESTADOS_NO_BLOQUEAN_AGENDA as any },
          ...(operariosIds.length
            ? { operarios: { some: { id: { in: operariosIds } } } }
            : {}),
        },
        select: {
          id: true,
          descripcion: true,
          tipo: true,
          prioridad: true,
          fechaInicio: true,
          fechaFin: true,
        },
        orderBy: [{ fechaInicio: "asc" }, { id: "asc" }],
        take: 20,
      });

      if (conflictosRestantes.length) {
        const primera = conflictosRestantes[0];
        return {
          ok: false,
          reason: "REEMPLAZOS_NO_LIBERAN_ESPACIO",
          message:
            conflictosRestantes.length === 1
              ? `A esa hora todavía está "${primera.descripcion}" y no está entre las tareas a reemplazar. Vuelve a ubicar la actividad para revisar el reemplazo.`
              : `A esa hora todavía hay ${conflictosRestantes.length} tareas que no están entre las que se reemplazan (por ejemplo "${primera.descripcion}"). Vuelve a ubicar la actividad para revisar el reemplazo.`,
          conflictosRestantes,
        };
      }

      const periodoAnio = inicio.getFullYear();
      const periodoMes = inicio.getMonth() + 1;

      const nuevaCorrectiva = await tx.tarea.create({
        data: {
          descripcion: dto.descripcion,
          fechaInicio: inicio,
          fechaFin: fin,
          duracionMinutos: durMin,
          tipo: "CORRECTIVA",
          prioridad,
          estado: EstadoTarea.ASIGNADA,
          borrador: false,
          periodoAnio,
          periodoMes,
          ubicacionId: dto.ubicacionId,
          elementoId: dto.elementoId,
          conjuntoId: dto.conjuntoId!,
          supervisorId:
            dto.supervisorId != null ? String(dto.supervisorId) : null,
          observaciones: dto.observaciones ?? null,
          requiereTomaParametros: dto.requiereTomaParametros === true,
          ...(operariosIds.length
            ? { operarios: { connect: operariosIds.map((id) => ({ id })) } }
            : {}),
        },
        select: { id: true },
      });

      const reprogramadasIds: number[] = [];
      const canceladasIds: number[] = [];
      const canceladasSinCupoIds: number[] = [];
      const reemplazosDetalle: Array<{
        id: number;
        prioridad: number;
        tipo: string;
        resultado: string;
      }> = [];

      for (const t of tareasReemplazar) {
        const tipoDecision = this.tipoOpcionReemplazo(prioridad, t.prioridad ?? 2);
        const accionFinal = accionReemplazadas ?? "CANCELAR";

        if (accionFinal === "REPROGRAMAR") {
          const seleccion = reprogramacionesMap.get(t.id);
          if (!seleccion) {
            throw new Error(`REPROGRAMACION_FALTANTE_${t.id}`);
          }

          const motivoRegistro = this.buildReemplazoMotivo({
            prioridadCorrectiva: prioridad,
            prioridadPreventiva: t.prioridad ?? 2,
            resultado: "REPROGRAMADA",
            motivoUsuario,
            accion: "REPROGRAMAR",
          });

          await tx.tarea.update({
            where: { id: t.id },
            data: {
              estado: EstadoTarea.ASIGNADA,
              fechaInicio: seleccion.fechaInicio,
              fechaFin: seleccion.fechaFin,
              duracionMinutos: Math.max(
                1,
                Math.round(
                  (seleccion.fechaFin.getTime() - seleccion.fechaInicio.getTime()) /
                    60000,
                ),
              ),
              reprogramada: true,
              reprogramadaEn: new Date(),
              reprogramadaMotivo: motivoRegistro,
              reprogramadaPorTareaId: nuevaCorrectiva.id,
              fechaInicioOriginal: t.fechaInicioOriginal ?? t.fechaInicio,
              fechaFinOriginal: t.fechaFinOriginal ?? t.fechaFin,
            } as any,
          });
          // Sus recursos reservados se mueven con ella; si alguno no está
          // libre en la nueva franja, se bloquea todo el reemplazo (409).
          await reubicarReservasDeTarea(tx, {
            tareaId: t.id,
            fechaInicio: seleccion.fechaInicio,
            fechaFin: seleccion.fechaFin,
            conjuntoId: dto.conjuntoId!,
            actor: { id: asignadorId },
          });
          reprogramadasIds.push(t.id);
          reemplazosDetalle.push({
            id: t.id,
            prioridad: t.prioridad ?? 2,
            tipo: t.tipo,
            resultado: "REPROGRAMADA",
          });
          continue;
        }

        const motivoCancelacion = this.buildReemplazoMotivo({
          prioridadCorrectiva: prioridad,
          prioridadPreventiva: t.prioridad ?? 2,
          resultado:
            tipoDecision === "AUTO" ? "CANCELADA_AUTO" : "CANCELADA_MANUAL",
          motivoUsuario,
          accion: "CANCELAR",
        });

        await tx.tarea.update({
          where: { id: t.id },
          data: {
            estado: EstadoTarea.NO_COMPLETADA,
            reprogramada: true,
            reprogramadaEn: new Date(),
            reprogramadaMotivo: motivoCancelacion,
            reprogramadaPorTareaId: nuevaCorrectiva.id,
            fechaInicioOriginal: t.fechaInicioOriginal ?? t.fechaInicio,
            fechaFinOriginal: t.fechaFinOriginal ?? t.fechaFin,
          } as any,
        });
        canceladasIds.push(t.id);
        reemplazosDetalle.push({
          id: t.id,
          prioridad: t.prioridad ?? 2,
          tipo: t.tipo,
          resultado: tipoDecision === "AUTO" ? "CANCELADA_AUTO" : "CANCELADA_MANUAL",
        });
      }

      const noCompletadasIds = Array.from(
        new Set([...canceladasIds, ...canceladasSinCupoIds]),
      );

      // Recursos elegidos para la correctiva: necesidad MANUAL + reserva de
      // cada unidad con la misma validación y protección de solape que la
      // agenda de recursos.
      if (dto.conjuntoId && (maquinariaIds.length || herramientaItemIds.length || herramientas.length)) {
        await reservarRecursosDeTareaManual(tx, {
          empresaId: await this.resolverEmpresaNit(),
          tareaId: nuevaCorrectiva.id,
          maquinariaIds,
          herramientaItemIds,
          herramientasPorTipo: herramientas,
          actor: { id: asignadorId },
        });
      }

      if (operariosIds.length) {
        const notificaciones = new NotificacionService(tx as any);
        await notificaciones.notificarAsignacionTareaOperarios({
          tareaId: nuevaCorrectiva.id,
          descripcionTarea: dto.descripcion,
          conjuntoId: dto.conjuntoId,
          operariosIds,
          asignadorId,
        });
      }

      const auditoria = new AuditoriaService(tx);
      await auditoria.registrar({
        modulo: ModuloAuditoria.TAREA,
        entidad: EntidadAuditoria.TAREA,
        entidadId: nuevaCorrectiva.id,
        accion: AccionAuditoria.CREAR,
        conjuntoId: dto.conjuntoId ?? null,
        actor: { id: asignadorId },
        descripcion: `Se creo la correctiva '${dto.descripcion}' desplazando ${reemplazarIds.length} tarea(s).`,
        metadataJson: { reemplazadasIds: reemplazarIds, reprogramadasIds, canceladasIds },
      });
      await auditoria.registrarLote(
        reemplazarIds.map((id) => ({
          modulo: ModuloAuditoria.TAREA,
          entidad: EntidadAuditoria.TAREA,
          entidadId: id,
          accion: AccionAuditoria.REEMPLAZAR,
          conjuntoId: dto.conjuntoId ?? null,
          actor: { id: asignadorId },
          descripcion: `Tarea desplazada para dar espacio a '${dto.descripcion}'.`,
          metadataJson: {
            correctivaId: nuevaCorrectiva.id,
            accion: reprogramadasIds.includes(id) ? "REPROGRAMADA" : "CANCELADA",
          },
        })),
      );

      return {
        ok: true,
        message: "Correctiva creada y reemplazos procesados.",
        createdCorrectivaId: nuevaCorrectiva.id,
        reemplazadasIds: reemplazarIds,
        reprogramadasIds,
        canceladasIds,
        canceladasSinCupoIds,
        noCompletadasIds,
        reemplazos: reemplazosDetalle,
      };
    });
  }

  async asignarTareaConReemplazo(payload: unknown) {
    return this.asignarTareaConReemplazoV2(payload);
  }

  /**
   * Previsualiza, sin escribir nada, programar una correctiva (actividad
   * especial) en el horario pedido: qué tareas de sus operarios se
   * reemplazarían, cuáles lo impiden, qué huecos les quedan (también a quien
   * comparte una tarea reemplazada), las reglas que lo bloquean (festivo,
   * límite semanal) y avisos de jornada. Si hay choques sugiere el primer
   * horario del día libre para todos. Las ids de `reemplazarIds` son las que
   * luego se envían a POST /tareas/reemplazo.
   */
  async previsualizarImpactoCorrectiva(payload: unknown): Promise<any> {
    const parsed = z
      .object({
        tarea: CrearTareaDTO,
        // Al editar una correctiva ya programada: se descuenta ella misma.
        tareaId: z.coerce.number().int().positive().optional(),
      })
      .safeParse(payload);
    if (!parsed.success) {
      return {
        ok: false,
        reason: "PAYLOAD_INVALIDO",
        message: parsed.error.issues[0]?.message ?? "Datos inválidos.",
      };
    }
    const dto = parsed.data.tarea;
    const tareaId = parsed.data.tareaId ?? null;
    if (!dto.conjuntoId) {
      return {
        ok: false,
        reason: "SIN_CONJUNTO",
        message: "conjuntoId es obligatorio.",
      };
    }
    const conjuntoId = dto.conjuntoId;
    const prioridad = Number(dto.prioridad ?? 2);
    const inicio = dto.fechaInicio;
    const operariosIds = Array.from(
      new Set(
        dto.operariosIds?.map(String) ??
          (dto.operarioId ? [String(dto.operarioId)] : []),
      ),
    );
    if (tareaId != null) {
      // Editar: la tarea debe estar en el alcance de quien edita; si no
      // cambia de conjunto, sus datos ya fueron validados al crearla (y la
      // edición revisa lo que cambie).
      const actual = await this.prisma.tarea.findFirst({
        where: {
          AND: [
            { id: tareaId },
            alcanceMutacionTareasDeServicio(this.actor, this.empresaIdAutenticada),
          ],
        },
        select: { conjuntoId: true },
      });
      if (!actual) throw recursoFueraDeEmpresa();
      if (actual.conjuntoId !== conjuntoId) {
        await this.exigirAltaDeTareaEnAlcance(dto, operariosIds);
      }
    } else {
      await this.exigirAltaDeTareaEnAlcance(dto, operariosIds);
    }
    const sinEstaTarea = tareaId != null ? { id: { not: tareaId } } : {};

    const durMin =
      dto.duracionMinutos ??
      (dto.duracionHoras
        ? Math.max(1, Math.round(dto.duracionHoras * 60))
        : undefined) ??
      (dto.fechaFin
        ? Math.max(
            1,
            Math.round((dto.fechaFin.getTime() - inicio.getTime()) / 60000),
          )
        : undefined);
    if (!durMin) {
      return {
        ok: false,
        reason: "FALTA_DURACION",
        message: "Debe indicar duración.",
      };
    }
    const fin = dto.fechaFin ?? new Date(inicio.getTime() + durMin * 60000);

    const agendaSelect = {
      id: true,
      descripcion: true,
      tipo: true,
      estado: true,
      prioridad: true,
      fechaInicio: true,
      fechaFin: true,
      operarios: {
        select: { id: true, usuario: { select: { nombre: true } } },
      },
    } as const;
    const agendaPublicada = {
      conjuntoId,
      borrador: false,
      estado: { in: [...ESTADOS_TAREA_ACTIVOS] },
      ...sinEstaTarea,
    };

    const choques = operariosIds.length
      ? await this.prisma.tarea.findMany({
          where: {
            ...agendaPublicada,
            fechaInicio: { lt: fin },
            fechaFin: { gt: inicio },
            operarios: { some: { id: { in: operariosIds } } },
          },
          select: agendaSelect,
        })
      : [];

    // Agenda del día de los operarios de la actividad y de quienes comparten
    // con ellos una tarea que choca: con ella se calculan los huecos.
    const afectadosIds = Array.from(
      new Set([
        ...operariosIds,
        ...choques.flatMap((t) => t.operarios.map((o) => String(o.id))),
      ]),
    );
    const diaInicio = new Date(inicio);
    diaInicio.setHours(0, 0, 0, 0);
    const diaFin = new Date(diaInicio);
    diaFin.setDate(diaFin.getDate() + 1);
    const agendaDia = afectadosIds.length
      ? await this.prisma.tarea.findMany({
          where: {
            ...agendaPublicada,
            fechaInicio: { lt: diaFin },
            fechaFin: { gt: diaInicio },
            operarios: { some: { id: { in: afectadosIds } } },
          },
          select: agendaSelect,
        })
      : [];

    const operariosRows = operariosIds.length
      ? await this.prisma.operario.findMany({
          where: { id: { in: operariosIds } },
          select: { id: true, usuario: { select: { nombre: true } } },
        })
      : [];
    const nombrePorId = new Map(
      operariosRows.map((o) => [String(o.id), o.usuario?.nombre ?? String(o.id)]),
    );

    const aAgenda = (t: (typeof choques)[number]): TareaAgendaImpacto => ({
      id: t.id,
      descripcion: t.descripcion,
      tipo: String(t.tipo),
      estado: String(t.estado),
      prioridad: t.prioridad,
      fechaInicio: t.fechaInicio,
      fechaFin: t.fechaFin,
      operarios: t.operarios.map((o) => ({
        id: String(o.id),
        nombre: o.usuario?.nombre ?? String(o.id),
      })),
    });

    const impacto = calcularImpactoCorrectiva({
      inicio,
      fin,
      prioridad,
      operarios: operariosIds.map((id) => ({
        id,
        nombre: nombrePorId.get(id) ?? id,
      })),
      tareas: [...choques, ...agendaDia].map(aAgenda),
    });

    const bloqueosGenerales: Array<{ codigo: string; mensaje: string }> = [];
    const avisos: Array<{ codigo: string; mensaje: string }> = [];

    const noLaborable = await this.validarFechaLaborable(inicio, {
      conjuntoId,
      operariosIds,
    });
    if (noLaborable) {
      bloqueosGenerales.push({
        codigo: "FECHA_NO_LABORABLE",
        mensaje: operariosIds.length
          ? "Ese día es festivo y no todos los operarios elegidos ocupan una plaza que trabaje festivos."
          : "Ese día es festivo: asigna operarios cuya plaza trabaje festivos o elige otro día.",
      });
    }

    if (operariosIds.length) {
      const limite = await validarLimiteSemanalOperarios({
        prisma: this.prisma,
        conjuntoId,
        operariosIds,
        fechaInicio: inicio,
        duracionMinutos: durMin,
        excluirTareaIds: [
          ...impacto.reemplazarIds,
          ...(tareaId != null ? [tareaId] : []),
        ],
      });
      if (!limite.ok) {
        bloqueosGenerales.push({
          codigo: "LIMITE_SEMANAL_SUPERADO",
          mensaje: await this.describirLimiteSemanal(limite.detalle, durMin),
        });
      }
    }

    let sugerencia: { fechaInicio: Date; fechaFin: Date } | null = null;
    try {
      const disponibilidad = await obtenerIntervalosEfectivosProgramacion({
        prisma: this.prisma,
        conjuntoId,
        fecha: inicio,
        operariosIds,
      });
      // La jornada es un aviso: la creación tampoco la exige (una plaza con
      // horario especial puede trabajar fuera del horario del conjunto).
      const jornada = evaluarIntervaloEnDisponibilidad({
        disponibilidad,
        fechaInicio: inicio,
        fechaFin: fin,
      });
      // En un festivo no laborable el bloqueo ya lo explica.
      if (!jornada.ok && !noLaborable) {
        avisos.push({ codigo: jornada.motivo, mensaje: jornada.mensaje });
      }

      if (!impacto.libre) {
        const minutoDelDia = (fecha: Date) =>
          Math.max(
            0,
            Math.min(1440, Math.round((fecha.getTime() - diaInicio.getTime()) / 60000)),
          );
        const ventanas = disponibilidad.intervalosEfectivos.length
          ? disponibilidad.intervalosEfectivos
          : disponibilidad.intervalosConjunto;
        const ocupados = agendaDia
          .filter((t) => t.operarios.some((o) => operariosIds.includes(String(o.id))))
          .map((t) => ({ i: minutoDelDia(t.fechaInicio), f: minutoDelDia(t.fechaFin) }));
        const inicioLibre = buscarHuecoLibreDia({
          ventanas,
          ocupados,
          duracionMin: durMin,
          desdeMin: minutoDelDia(inicio),
        });
        if (inicioLibre != null) {
          sugerencia = {
            fechaInicio: this.dateAtMinute(inicio, inicioLibre),
            fechaFin: this.dateAtMinute(inicio, inicioLibre + durMin),
          };
        }
      }
    } catch {
      // Avisos de jornada y sugerencia son ayudas: si fallan, la
      // previsualización igual responde con el impacto.
    }

    // Al editar, sus reservas se mueven con ella (y si un recurso no queda
    // libre, la edición lo avisa y ofrece liberarlo): no se prueban aquí.
    const recursoOcupado = tareaId != null ? null : await this.probarReservaRecursosCorrectiva({
      dto,
      conjuntoId,
      inicio,
      fin,
      durMin,
      prioridad,
      reemplazarIds: impacto.reemplazarIds,
    });
    if (recursoOcupado) {
      bloqueosGenerales.push({ codigo: "RECURSO_OCUPADO", mensaje: recursoOcupado });
    }

    return {
      ok: true,
      fechaInicio: inicio,
      fechaFin: fin,
      duracionMinutos: durMin,
      prioridad,
      ...impacto,
      puedeProgramar: impacto.puedeProgramar && bloqueosGenerales.length === 0,
      bloqueosGenerales,
      avisos,
      sugerencia,
    };
  }

  /**
   * Con máquinas o herramientas por código, prueba la reserva tal como se
   * hará al guardar (mismas ventanas y reglas) en una transacción que
   * siempre se deshace, para avisar del recurso ocupado antes de confirmar.
   * Las preventivas a reemplazar se cancelan primero, como al guardar (el
   * trigger libera sus reservas). Devuelve el motivo si una unidad no está
   * libre; ante cualquier otro error calla (la creación lo validará igual).
   */
  private async probarReservaRecursosCorrectiva(params: {
    dto: {
      descripcion: string;
      ubicacionId: number;
      elementoId: number;
      maquinariaIds?: number[];
      herramientaItemIds?: number[];
    };
    conjuntoId: string;
    inicio: Date;
    fin: Date;
    durMin: number;
    prioridad: number;
    reemplazarIds: number[];
  }): Promise<string | null> {
    const { dto, conjuntoId, inicio, fin, durMin, prioridad, reemplazarIds } = params;
    const positivos = (ids?: number[]) =>
      (ids ?? []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    const maquinariaIds = positivos(dto.maquinariaIds);
    const herramientaItemIds = positivos(dto.herramientaItemIds);
    if (!maquinariaIds.length && !herramientaItemIds.length) return null;

    const deshacer = new Error("PREVISUALIZACION_RECURSOS");
    try {
      const empresaId = await this.resolverEmpresaNit();
      await this.prisma.$transaction(async (tx) => {
        if (reemplazarIds.length) {
          await tx.tarea.updateMany({
            where: { id: { in: reemplazarIds }, conjuntoId },
            data: { estado: EstadoTarea.NO_COMPLETADA },
          });
        }
        const prueba = await tx.tarea.create({
          data: {
            descripcion: dto.descripcion,
            fechaInicio: inicio,
            fechaFin: fin,
            duracionMinutos: durMin,
            tipo: "CORRECTIVA",
            prioridad,
            estado: EstadoTarea.ASIGNADA,
            borrador: false,
            periodoAnio: inicio.getFullYear(),
            periodoMes: inicio.getMonth() + 1,
            ubicacionId: dto.ubicacionId,
            elementoId: dto.elementoId,
            conjuntoId,
          },
          select: { id: true },
        });
        await reservarRecursosDeTareaManual(tx, {
          empresaId,
          tareaId: prueba.id,
          maquinariaIds,
          herramientaItemIds,
        });
        throw deshacer;
      });
    } catch (e: any) {
      if (e === deshacer) return null;
      const status = Number(e?.status);
      if (status >= 400 && status < 500 && e?.message) return String(e.message);
    }
    return null;
  }

  /**
   * Mensaje del límite semanal con el nombre de cada operario, las horas que
   * ya tiene y su tope (antes salían solo las cédulas).
   */
  private async describirLimiteSemanal(
    detalle: Array<{ operarioId: string; capacidadMinutos: number; usadosMinutos: number }>,
    duracionMinutos: number,
  ): Promise<string> {
    if (!detalle.length) {
      return "Los operarios superan su límite semanal de horas con esta tarea.";
    }
    const filas = await this.prisma.operario.findMany({
      where: { id: { in: detalle.map((d) => d.operarioId) } },
      select: { id: true, usuario: { select: { nombre: true } } },
    });
    const nombre = new Map(
      filas.map((f) => [String(f.id), f.usuario?.nombre ?? String(f.id)]),
    );
    const partes = detalle.map(
      (d) =>
        `${nombre.get(d.operarioId) ?? d.operarioId} ya tiene ${formatoHoras(d.usadosMinutos)} de ${formatoHoras(d.capacidadMinutos)} esta semana`,
    );
    return `Supera el límite semanal de horas (la tarea suma ${formatoHoras(duracionMinutos)}): ${partes.join("; ")}.`;
  }

  async sugerirReemplazoParaCorrectivaP1(params: {
    prisma: PrismaClient;
    conjuntoId: string;
    fechaDia: Date;

    // intervalos jornada
    startMin: number;
    endMin: number;

    // bloqueos (descanso, patrÃƒÂ³n, etc)
    bloqueos: Bloqueo[];

    // nueva tarea P1
    durMin: number;
    operariosIds: string[];
  }): Promise<{
    huecoNormal?: Intervalo[];
    autoP3?: { reemplazarIds: number[]; bloques: Intervalo[]; tareas: any[] };
    opcionesP2?: Array<{
      reemplazarIds: number[];
      bloques: Intervalo[];
      tareas: any[];
    }>;
    opcionesP1?: Array<{
      reemplazarIds: number[];
      bloques: Intervalo[];
      tareas: any[];
    }>;
  }> {
    const {
      prisma,
      conjuntoId,
      fechaDia,
      startMin,
      endMin,
      bloqueos,
      durMin,
      operariosIds,
    } = params;

    const ini = new Date(
      fechaDia.getFullYear(),
      fechaDia.getMonth(),
      fechaDia.getDate(),
      0,
      0,
      0,
      0,
    );
    const fin = new Date(
      fechaDia.getFullYear(),
      fechaDia.getMonth(),
      fechaDia.getDate(),
      23,
      59,
      59,
      999,
    );

    // 1) Agenda actual (incluye bloqueos)
    const agenda = operariosIds.length
      ? await buildAgendaPorOperarioDia({
          prisma,
          conjuntoId,
          fechaDia,
          operariosIds,
          incluirBorrador: false,
          bloqueosGlobales: bloqueos,
          excluirEstados: ESTADOS_NO_BLOQUEAN_AGENDA as any,
        })
      : null;

    let ocupadosGlobal: Intervalo[] = [];
    if (agenda) {
      const all: Intervalo[] = [];
      for (const opId of Object.keys(agenda)) all.push(...agenda[opId]);
      ocupadosGlobal = mergeIntervalos(all);
    } else {
      ocupadosGlobal = mergeIntervalos(
        bloqueos.map((b) => ({ i: b.startMin, f: b.endMin })),
      );
    }

    // 2) Intento normal
    const normal = buscarHuecoDiaConSplitEarliest({
      startMin,
      endMin,
      durMin,
      ocupados: ocupadosGlobal,
      bloqueos,
      desiredStartMin: startMin,
      maxBloques: 2,
    });
    if (normal) return { huecoNormal: normal };

    // 3) Candidatas del dÃƒÂ­a P2/P3 (NO cerradas, NO ya reprogramadas)
    const candidatas = await prisma.tarea.findMany({
      where: {
        conjuntoId,
        fechaInicio: { lte: fin },
        fechaFin: { gte: ini },
        estado: { in: ESTADOS_REEMPLAZABLES as any },
        OR: [
          { prioridad: { in: [2, 3] } },
          { prioridad: 1, tipo: "PREVENTIVA" as any },
        ],
        // MUY IMPORTANTE: que afecten a los operarios de la P1 (si tu reemplazo es por agenda/operario)
        ...(operariosIds.length
          ? { operarios: { some: { id: { in: operariosIds } } } }
          : {}),
      },
      select: {
        id: true,
        tipo: true,
        prioridad: true,
        descripcion: true,
        fechaInicio: true,
        fechaFin: true,
        grupoPlanId: true,
      },
      orderBy: [{ prioridad: "desc" }, { fechaInicio: "asc" }], // primero P3
    });

    if (!candidatas.length) return {};

    const excluyeIds = async (t: (typeof candidatas)[number]) => {
      if (!t.grupoPlanId) return new Set([t.id]);
      const grupo = await prisma.tarea.findMany({
        where: {
          grupoPlanId: t.grupoPlanId,
          conjuntoId,
          estado: { in: ESTADOS_REEMPLAZABLES as any },
        },
        select: {
          id: true,
          tipo: true,
          prioridad: true,
          descripcion: true,
          fechaInicio: true,
          fechaFin: true,
        },
      });
      return new Set(grupo.map((x) => x.id));
    };

    // helper: recalcular ocupados SIN ciertas ids
    const buildOcupadosSin = async (idsAExcluir: Set<number>) => {
      const tareasDia = await prisma.tarea.findMany({
        where: {
          conjuntoId,
          fechaInicio: { lte: fin },
          fechaFin: { gte: ini },
          id: { notIn: Array.from(idsAExcluir) },
          estado: { notIn: ESTADOS_NO_BLOQUEAN_AGENDA as any },
          ...(operariosIds.length
            ? { operarios: { some: { id: { in: operariosIds } } } }
            : {}),
        },
        select: { fechaInicio: true, fechaFin: true },
      });

      const all: Intervalo[] = tareasDia.map((t) => ({
        i: toMinOfDaySafe(t.fechaInicio),
        f: toMinOfDaySafe(t.fechaFin),
      }));
      for (const b of bloqueos) all.push({ i: b.startMin, f: b.endMin });
      return mergeIntervalos(all);
    };

    // 4) Primero probar P3 (auto)
    for (const cand of candidatas.filter((x) => x.prioridad === 3)) {
      const idsAExcluir = await excluyeIds(cand);
      const ocup = await buildOcupadosSin(idsAExcluir);

      const bloques = buscarHuecoDiaConSplitEarliest({
        startMin,
        endMin,
        durMin,
        ocupados: ocup,
        bloqueos,
        desiredStartMin: startMin,
        maxBloques: 2,
      });

      if (bloques) {
        // capturamos info de tareas que se reemplazarÃƒÂ­an (para informar)
        const tareas = await prisma.tarea.findMany({
          where: { id: { in: Array.from(idsAExcluir) } },
          select: {
            id: true,
            tipo: true,
            prioridad: true,
            descripcion: true,
            fechaInicio: true,
            fechaFin: true,
          },
        });

        return {
          autoP3: { reemplazarIds: Array.from(idsAExcluir), bloques, tareas },
        };
      }
    }

    // 5) Si no hubo P3, armar opciones P2 (para que el usuario escoja)
    const opcionesP2: Array<{
      reemplazarIds: number[];
      bloques: Intervalo[];
      tareas: any[];
    }> = [];

    for (const cand of candidatas.filter((x) => x.prioridad === 2)) {
      const idsAExcluir = await excluyeIds(cand);
      const ocup = await buildOcupadosSin(idsAExcluir);

      const bloques = buscarHuecoDiaConSplitEarliest({
        startMin,
        endMin,
        durMin,
        ocupados: ocup,
        bloqueos,
        desiredStartMin: startMin,
        maxBloques: 2,
      });

      if (!bloques) continue;

      const tareas = await prisma.tarea.findMany({
        where: { id: { in: Array.from(idsAExcluir) } },
        select: {
          id: true,
          tipo: true,
          prioridad: true,
          descripcion: true,
          fechaInicio: true,
          fechaFin: true,
        },
      });

      opcionesP2.push({
        reemplazarIds: Array.from(idsAExcluir),
        bloques,
        tareas,
      });

      // Si te preocupa rendimiento, puedes cortar a 10 opciones
      if (opcionesP2.length >= 10) break;
    }

    const opcionesP1: Array<{
      reemplazarIds: number[];
      bloques: Intervalo[];
      tareas: any[];
    }> = [];

    for (const cand of candidatas.filter(
      (x) => x.prioridad === 1 && x.tipo === "PREVENTIVA",
    )) {
      const idsAExcluir = await excluyeIds(cand);
      const ocup = await buildOcupadosSin(idsAExcluir);

      const bloques = buscarHuecoDiaConSplitEarliest({
        startMin,
        endMin,
        durMin,
        ocupados: ocup,
        bloqueos,
        desiredStartMin: startMin,
        maxBloques: 2,
      });

      if (!bloques) continue;

      const tareas = await prisma.tarea.findMany({
        where: { id: { in: Array.from(idsAExcluir) } },
        select: {
          id: true,
          tipo: true,
          prioridad: true,
          descripcion: true,
          fechaInicio: true,
          fechaFin: true,
        },
      });

      const todasPreventivasP1 = tareas.every(
        (t) => t.tipo === "PREVENTIVA" && (t.prioridad ?? 2) === 1,
      );
      if (!todasPreventivasP1) continue;

      opcionesP1.push({
        reemplazarIds: Array.from(idsAExcluir),
        bloques,
        tareas,
      });

      if (opcionesP1.length >= 10) break;
    }

    return {
      opcionesP2: opcionesP2.length ? opcionesP2 : undefined,
      opcionesP1: opcionesP1.length ? opcionesP1 : undefined,
    };
  }

  async crearCorrectivaP1ConReglas(
    payload: unknown,
  ): Promise<ReemplazoPropuesta> {
    return this.crearCorrectivaConReglas(payload);
  }

  async editarTarea(tareaId: number, payload: unknown) {
    // Solo tareas dentro del alcance de modificación del actor (el mismo de
    // lectura de /tarea; supervisor: las que tiene a cargo). Fuera: 404.
    const alcance = alcanceMutacionTareasDeServicio(this.actor, this.empresaIdAutenticada);
    const asignadorId = this.extraerAsignadorId(payload);
    const dto = EditarTareaDTO.parse(payload);
    const data: Prisma.TareaUpdateInput = {};

    const tareaAntes = await this.prisma.tarea.findFirst({
      where: { AND: [{ id: tareaId }, alcance] },
      select: {
        id: true,
        descripcion: true,
        conjuntoId: true,
        fechaInicio: true,
        fechaFin: true,
        duracionMinutos: true,
        prioridad: true,
        tipo: true,
        ubicacionId: true,
        elementoId: true,
        observaciones: true,
        supervisorId: true,
        estado: true,
        requiereTomaParametros: true,
        operarios: { select: { id: true } },
      },
    });

    if (!tareaAntes) throw recursoFueraDeEmpresa();
    // Toma de parámetros: el lugar efectivo debe ser una piscina.
    if (
      (dto.requiereTomaParametros ?? tareaAntes.requiereTomaParametros) &&
      (dto.requiereTomaParametros === true || (dto.elementoId !== undefined && dto.elementoId !== tareaAntes.elementoId))
    ) {
      await exigirLugarParaToma(this.prisma, dto.elementoId ?? tareaAntes.elementoId);
    }
    if (dto.requiereTomaParametros !== undefined) data.requiereTomaParametros = dto.requiereTomaParametros;
    // Sin conjunto la tarea saldría de la empresa (y del alcance de todos).
    if (dto.conjuntoId === null) throw recursoFueraDeEmpresa();

    // Moverla de conjunto: el destino también debe estar en su alcance.
    const cambiaConjunto =
      dto.conjuntoId !== undefined && dto.conjuntoId !== tareaAntes.conjuntoId;
    if (dto.conjuntoId && cambiaConjunto) {
      await exigirConjuntoDestinoEnAlcance(
        this.prisma,
        this.actor,
        this.empresaIdAutenticada,
        dto.conjuntoId,
      );
    }

    // Los ids que cambian deben ser de la tarea (ver validarRelacionesDeTarea).
    // Lo que no cambia no se revisa, así una tarea con datos antiguos se
    // sigue moviendo de horario; si cambia el conjunto, todo lo que queda en
    // ella debe ser del nuevo.
    const empresaId = String(this.empresaIdAutenticada ?? "").trim();
    const conjuntoFinal = dto.conjuntoId ?? tareaAntes.conjuntoId;
    if (empresaId && conjuntoFinal) {
      const ubicacionFinal = dto.ubicacionId ?? tareaAntes.ubicacionId;
      const elementoFinal = dto.elementoId ?? tareaAntes.elementoId;
      const cambiaLugar =
        cambiaConjunto ||
        ubicacionFinal !== tareaAntes.ubicacionId ||
        elementoFinal !== tareaAntes.elementoId;
      const operariosAntes = new Set(tareaAntes.operarios.map((o) => o.id));
      const operariosFinales =
        dto.operariosIds ?? tareaAntes.operarios.map((o) => o.id);

      await validarRelacionesDeTarea({
        prisma: this.prisma,
        empresaId,
        conjuntoId: conjuntoFinal,
        lugar: cambiaLugar
          ? { ubicacionId: ubicacionFinal, elementoId: elementoFinal }
          : null,
        // El supervisor es de la empresa, no del conjunto: basta si cambia.
        supervisorId:
          dto.supervisorId !== tareaAntes.supervisorId ? dto.supervisorId : null,
        operariosIds: cambiaConjunto
          ? operariosFinales
          : operariosFinales.filter((id) => !operariosAntes.has(id)),
      });
    }

    const mergedInicio = dto.fechaInicio ?? tareaAntes.fechaInicio;
    const mergedFin = dto.fechaFin ?? tareaAntes.fechaFin;
    const mergedDuracion =
      dto.duracionMinutos ??
      (dto.duracionHoras
        ? Math.max(1, Math.round(dto.duracionHoras * 60))
        : tareaAntes.duracionMinutos);
    const mergedConjuntoId = dto.conjuntoId ?? tareaAntes.conjuntoId;
    const mergedTipo = String(dto.tipo ?? tareaAntes.tipo ?? "CORRECTIVA").toUpperCase();
    const mergedOperariosIds =
      dto.operariosIds?.map((id) => id.toString()) ??
      tareaAntes.operarios.map((o) => o.id.toString());

    const duracionCalculada = mergedFin
      ? Math.max(1, Math.round((mergedFin.getTime() - mergedInicio.getTime()) / 60000))
      : mergedDuracion;
    const finValidado = mergedFin ?? new Date(mergedInicio.getTime() + duracionCalculada * 60000);

    // Preventivas que se reemplazan al alargar/mover la correctiva o sumarle
    // operarios: mismas reglas que al crearla con reemplazo.
    const reemplazarIds = Array.from(new Set(dto.reemplazarIds ?? [])).filter(
      (id) => id !== tareaId,
    );
    const mergedPrioridad = Number(dto.prioridad ?? tareaAntes.prioridad ?? 2);
    let tareasReemplazar: Array<{
      id: number;
      descripcion: string;
      prioridad: number | null;
      fechaInicio: Date;
      fechaFin: Date;
      fechaInicioOriginal: Date | null;
      fechaFinOriginal: Date | null;
    }> = [];
    if (reemplazarIds.length) {
      if (mergedTipo !== "CORRECTIVA") {
        return {
          ok: false,
          reason: "NO_ES_CORRECTIVA",
          message: "Solo una correctiva puede reemplazar otras tareas.",
        };
      }
      const candidatas = await this.prisma.tarea.findMany({
        where: { id: { in: reemplazarIds }, conjuntoId: mergedConjuntoId ?? undefined },
        select: {
          id: true,
          tipo: true,
          estado: true,
          descripcion: true,
          prioridad: true,
          fechaInicio: true,
          fechaFin: true,
          fechaInicioOriginal: true,
          fechaFinOriginal: true,
        },
      });
      const permitidas = this.prioridadesPreventivaReemplazables(mergedPrioridad);
      const invalida =
        candidatas.length !== reemplazarIds.length ||
        candidatas.some(
          (t) =>
            t.tipo !== "PREVENTIVA" ||
            !(ESTADOS_REEMPLAZABLES as readonly string[]).includes(t.estado) ||
            !permitidas.includes(t.prioridad ?? 2),
        );
      if (invalida) {
        return {
          ok: false,
          reason: "REEMPLAZO_NO_VALIDO",
          message:
            "Alguna de las tareas a reemplazar ya no se puede reemplazar (cambió de estado o su prioridad es más alta). Vuelve a revisar el cambio.",
        };
      }
      tareasReemplazar = candidatas;
    }
    const excluidasDelChoque = [tareaId, ...reemplazarIds];

    if (mergedTipo === "CORRECTIVA") {
      const noLaborable = await this.validarFechaLaborable(mergedInicio, {
        conjuntoId: mergedConjuntoId,
        operariosIds: mergedOperariosIds,
      });
      if (noLaborable) return noLaborable;

      if (mergedOperariosIds.length) {
        const disponibilidad = await validarOperariosDisponiblesEnFecha({
          prisma: this.prisma,
          fecha: mergedInicio,
          operariosIds: mergedOperariosIds,
        });
        if (!disponibilidad.ok) {
          return {
            ok: false,
            reason: "OPERARIO_NO_DISPONIBLE",
            message: `Los operarios ${disponibilidad.noDisponibles.join(", ")} no tienen disponibilidad para ese dia.`,
          };
        }
      }

      if (mergedConjuntoId && mergedOperariosIds.length) {
        const limite = await validarLimiteSemanalOperarios({
          prisma: this.prisma,
          conjuntoId: mergedConjuntoId,
          operariosIds: mergedOperariosIds,
          fechaInicio: mergedInicio,
          duracionMinutos: duracionCalculada,
          excluirTareaIds: excluidasDelChoque,
        });
        if (!limite.ok) {
          return {
            ok: false,
            reason: "LIMITE_SEMANAL_SUPERADO",
            message: await this.describirLimiteSemanal(limite.detalle, duracionCalculada),
          };
        }
      }

      if (mergedConjuntoId && mergedOperariosIds.length) {
        const choqueOperario = await this.prisma.tarea.findFirst({
          where: {
            id: { notIn: excluidasDelChoque },
            conjuntoId: mergedConjuntoId,
            borrador: false,
            estado: { notIn: ESTADOS_NO_BLOQUEAN_AGENDA as any },
            fechaInicio: { lt: finValidado },
            fechaFin: { gt: mergedInicio },
            operarios: { some: { id: { in: mergedOperariosIds } } },
          },
          select: { id: true, descripcion: true },
        });

        if (choqueOperario) {
          return {
            ok: false,
            reason: "HAY_SOLAPE_CON_TAREAS_EXISTENTES",
            message: `Ese horario choca con "${choqueOperario.descripcion}" de un operario de la tarea. Revisa el cambio para ver qué se reemplaza.`,
          };
        }
      }
    }

    if (dto.descripcion !== undefined) data.descripcion = dto.descripcion;
    if (dto.fechaInicio !== undefined)
      data.fechaInicio = dto.fechaInicio as any;
    if (dto.fechaFin !== undefined) data.fechaFin = dto.fechaFin as any;
    if (dto.duracionMinutos !== undefined)
      data.duracionMinutos = dto.duracionMinutos;
    if (dto.prioridad !== undefined) data.prioridad = dto.prioridad;
    if (dto.tipo !== undefined) data.tipo = dto.tipo as any;
    if (dto.estado !== undefined) data.estado = dto.estado as any;
    if (dto.evidencias !== undefined) data.evidencias = dto.evidencias as any;
    if (dto.insumosUsados !== undefined)
      data.insumosUsados = dto.insumosUsados as any;
    if (dto.observacionesRechazo !== undefined)
      data.observacionesRechazo = dto.observacionesRechazo;
    if (dto.observaciones !== undefined) data.observaciones = dto.observaciones;

    // supervisorId ahora se guarda como String en la relaciÃƒÂ³n
    if (dto.supervisorId !== undefined) {
      data.supervisor =
        dto.supervisorId === null
          ? { disconnect: true }
          : { connect: { id: dto.supervisorId.toString() } };
    }

    if (dto.ubicacionId !== undefined) {
      data.ubicacion = { connect: { id: dto.ubicacionId } };
    }

    if (dto.elementoId !== undefined) {
      data.elemento = { connect: { id: dto.elementoId } };
    }

    if (dto.conjuntoId !== undefined) {
      data.conjunto =
        dto.conjuntoId === null
          ? { disconnect: true }
          : { connect: { nit: dto.conjuntoId } };
    }

    // Reemplazar operarios por los que lleguen en el arreglo
    if (dto.operariosIds !== undefined) {
      data.operarios = {
        set: dto.operariosIds.map((id) => ({ id: id.toString() })),
      };
    }

    // Tarea y reservas de recursos cambian juntas: si un recurso reservado
    // no está libre en el nuevo horario, no se mueve nada (409
    // RECURSO_OCUPADO), salvo que el usuario pida liberarlos.
    const updated = await this.prisma.$transaction(async (tx) => {
      // Primero se cancelan las reemplazadas: el trigger libera sus reservas
      // y la correctiva puede quedarse con esos recursos en su nuevo horario.
      for (const r of tareasReemplazar) {
        await tx.tarea.update({
          where: { id: r.id },
          data: {
            estado: EstadoTarea.NO_COMPLETADA,
            reprogramada: true,
            reprogramadaEn: new Date(),
            reprogramadaMotivo: this.buildReemplazoMotivo({
              prioridadCorrectiva: mergedPrioridad,
              prioridadPreventiva: r.prioridad ?? 2,
              resultado: (r.prioridad ?? 2) === 3 ? "CANCELADA_AUTO" : "CANCELADA_MANUAL",
              motivoUsuario: dto.motivoReemplazo ?? null,
              accion: "CANCELAR",
            }),
            reprogramadaPorTareaId: tareaId,
            fechaInicioOriginal: r.fechaInicioOriginal ?? r.fechaInicio,
            fechaFinOriginal: r.fechaFinOriginal ?? r.fechaFin,
          } as any,
        });
      }
      if (tareasReemplazar.length) {
        await new AuditoriaService(tx).registrarLote(
          tareasReemplazar.map((r) => ({
            modulo: ModuloAuditoria.TAREA,
            entidad: EntidadAuditoria.TAREA,
            entidadId: r.id,
            accion: AccionAuditoria.REEMPLAZAR,
            conjuntoId: mergedConjuntoId ?? null,
            actor: { id: asignadorId },
            descripcion: `Tarea desplazada al editar '${dto.descripcion ?? tareaAntes.descripcion}'.`,
            metadataJson: { correctivaId: tareaId, accion: "CANCELADA" },
          })),
        );
      }

      const t = await tx.tarea.update({
        where: { id: tareaId },
        data,
      });
      await aplicarCambioTareaEnRecursos(tx, {
        tareaId,
        antes: {
          fechaInicio: tareaAntes.fechaInicio,
          fechaFin: tareaAntes.fechaFin,
          conjuntoId: tareaAntes.conjuntoId,
          estado: tareaAntes.estado,
        },
        despues: {
          fechaInicio: t.fechaInicio,
          fechaFin: t.fechaFin,
          conjuntoId: t.conjuntoId,
          estado: t.estado,
        },
        liberarOcupadas: dto.liberarRecursosOcupados === true,
      });
      return t;
    });

    if (dto.operariosIds !== undefined) {
      const anteriores = new Set(
        (tareaAntes?.operarios ?? []).map((o) => o.id.toString()),
      );
      const actuales = dto.operariosIds.map((id) => id.toString());
      const nuevosAsignados = actuales.filter((id) => !anteriores.has(id));

      if (nuevosAsignados.length > 0) {
        try {
          const notificaciones = new NotificacionService(this.prisma);
          await notificaciones.notificarAsignacionTareaOperarios({
            tareaId,
            descripcionTarea:
              updated.descripcion ?? tareaAntes?.descripcion ?? `Tarea ${tareaId}`,
            conjuntoId: updated.conjuntoId ?? tareaAntes?.conjuntoId ?? null,
            operariosIds: nuevosAsignados,
            asignadorId,
          });
        } catch (e) {
          console.error(
            "No se pudo notificar asignacion de tarea en edicion:",
            e,
          );
        }
      }
    }

    return {
      ok: true,
      tarea: updated,
      ...(tareasReemplazar.length
        ? { reemplazadasIds: tareasReemplazar.map((r) => r.id) }
        : {}),
    };
  }

  async listarTareasPorConjunto(conjuntoId: string) {
    const tareas = await this.prisma.tarea.findMany({
      where: { conjuntoId, borrador: false },
      include: {
        supervisor: { select: supervisorResumenSelect },
        operarios: { select: operarioResumenSelect },

        ubicacion: true,
        elemento: { include: elementoParentChainInclude },

        usoHerramientas: {
          include: { herramienta: { select: { id: true, nombre: true } } },
        },
        usoMaquinarias: {
          include: { maquinaria: { select: { id: true, nombre: true } } },
        },

        insumoPrincipal: true,
      },
      orderBy: { fechaInicio: "desc" },
    });

    return tareas.map((t) => {
      const operariosNombres =
        t.operarios
          ?.map((o) => o.usuario?.nombre)
          .filter((n): n is string => !!n) ?? [];

      // NO convertir a Number (cÃƒÂ©dulas)
      const operariosIds = t.operarios?.map((o) => o.id) ?? [];
      const supervisorNombre = t.supervisor?.usuario?.nombre ?? null;

      const herramientasAsignadas =
        t.usoHerramientas?.map((u) => ({
          herramientaId: u.herramientaId,
          nombre: u.herramienta?.nombre ?? "",
          cantidad: Number(u.cantidad ?? 1),
          estado: u.estado ?? null,
        })) ?? [];

      const maquinariasAsignadas =
        t.usoMaquinarias?.map((u) => ({
          maquinariaId: u.maquinariaId,
          nombre: u.maquinaria?.nombre ?? "",
        })) ?? [];

      return {
        id: t.id,
        descripcion: t.descripcion,
        fechaInicio: t.fechaInicio,
        fechaFin: t.fechaFin,
        duracionMinutos: t.duracionMinutos,
        prioridad: t.prioridad,
        estado: t.estado,

        evidencias: t.evidencias ?? [],
        insumosUsados: t.insumosUsados ?? null,

        observaciones: t.observaciones,
        observacionesRechazo: t.observacionesRechazo,
        tipo: t.tipo,
        frecuencia: t.frecuencia,

        conjuntoId: t.conjuntoId,

        supervisorId: t.supervisorId ?? null,
        supervisorNombre,

        ubicacionId: t.ubicacionId,
        ubicacionNombre: t.ubicacion?.nombre ?? null,

        elementoId: t.elementoId,
        elementoNombre: construirRutaElemento(t.elemento) ?? null,

        operariosIds,
        operariosNombres,

        // USO/ASIGNACIÃƒâ€œN
        herramientasAsignadas,
        maquinariasAsignadas,

        // PLANIFICACIÃƒâ€œN (JSON)
        herramientasPlanJson: t.herramientasPlanJson ?? null,
        maquinariaPlanJson: t.maquinariaPlanJson ?? null,
        insumosPlanJson: t.insumosPlanJson ?? null,

        // Opcional
        insumoPrincipalId: t.insumoPrincipalId ?? null,
        insumoPrincipalNombre: t.insumoPrincipal?.nombre ?? null,
        consumoPrincipalPorUnidad: t.consumoPrincipalPorUnidad ?? null,
        consumoTotalEstimado: t.consumoTotalEstimado ?? null,
      };
    });
  }

  /* ===================== ELIMINACIONES con REGLAS ===================== */

  async eliminarAdministrador(adminId: string) {
    const objetivo = await this.prepararEliminacionUsuario(
      adminId.toString(),
      Rol.administrador,
    );
    const asignaciones = await this.prisma.conjunto.findMany({
      where: { administradorId: adminId.toString() },
    });
    if (asignaciones.length > 0) {
      throw new Error("Ã¢ÂÅ’ El administrador tiene conjuntos asignados.");
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.usuario.delete({ where: { id: adminId.toString() } });
      await this.auditarEliminacionUsuario(tx, objetivo);
    });
  }

  /**
   * Cambia el administrador de varios conjuntos en una sola transaccion: o se
   * aplican todos o ninguno. Los conjuntos deben ser de la empresa autenticada y
   * cada administrador nuevo debe existir, tener rol de administrador y estar
   * activo. Si aún no tiene perfil se crea; sus conjuntos actuales, si hay,
   * deben pertenecer a esta empresa.
   */
  async reemplazarAdminEnVariosConjuntos(payload: unknown) {
    const { reemplazos } = ReemplazarAdministradoresDTO.parse(payload);
    if (reemplazos.length === 0) return;

    const adminIds = [...new Set(reemplazos.map((r) => r.nuevoAdminId.toString()))];
    for (const usuarioId of adminIds) {
      await this.asegurarJerarquia({
        operacion: "asignar conjuntos al administrador",
        usuarioId,
        rolActual: Rol.administrador,
      });
    }

    const empresaId = await this.resolverEmpresaNit();
    await this.enTransaccion(async (tx) => {
      const [conjuntos, admins] = await Promise.all([
        tx.conjunto.findMany({
          where: { nit: { in: reemplazos.map((r) => r.conjuntoId) }, empresaId },
          select: {
            nit: true,
            nombre: true,
            administradorId: true,
            administrador: { select: { usuario: { select: { nombre: true } } } },
          },
        }),
        tx.usuario.findMany({
          where: { id: { in: adminIds } },
          select: {
            id: true,
            nombre: true,
            rol: true,
            activo: true,
            administrador: { select: { conjuntos: { select: { empresaId: true } } } },
          },
        }),
      ]);
      const conjuntoPorNit = new Map(conjuntos.map((c) => [c.nit, c]));
      const adminPorId = new Map(admins.map((a) => [a.id, a]));

      for (const { conjuntoId } of reemplazos) {
        if (!conjuntoPorNit.has(conjuntoId)) {
          throw errorConEstado(404, `Conjunto ${conjuntoId} no encontrado en la empresa.`);
        }
      }
      for (const id of adminIds) {
        const admin = adminPorId.get(id);
        // Sin conjuntos todavia no tiene empresa; con conjuntos, todos deben ser de esta.
        const esAdministradorDeLaEmpresa =
          admin != null &&
          normalizarRol(admin.rol) === Rol.administrador &&
          (admin.administrador == null ||
            admin.administrador.conjuntos.every((c) => c.empresaId === empresaId));
        if (!admin || !esAdministradorDeLaEmpresa) {
          throw errorConEstado(404, `No hay un administrador con id ${id} en la empresa.`);
        }
        if (!admin.activo) {
          throw errorConEstado(
            400,
            `El administrador ${describirUsuario(admin)} está inactivo; actívalo antes de asignarle conjuntos.`,
          );
        }
      }

      const quien = describirActor(this.actor);
      const perfilesCreados = new Set<string>();
      for (const { conjuntoId, nuevoAdminId } of reemplazos) {
        const conjunto = conjuntoPorNit.get(conjuntoId)!;
        const admin = adminPorId.get(nuevoAdminId.toString())!;
        if (conjunto.administradorId === admin.id) continue;

        // El formulario de creación guarda primero Usuario y luego asigna el
        // conjunto. Si ese usuario no tenía todavía fila Administrador, se
        // crea aquí para permitir asignar o reemplazar en una sola operación.
        // Una sola vez aunque reciba varios conjuntos en este mismo cambio.
        if (!admin.administrador && !perfilesCreados.has(admin.id)) {
          await tx.administrador.create({ data: { id: admin.id } });
          perfilesCreados.add(admin.id);
        }

        await tx.conjunto.update({
          where: { nit: conjuntoId },
          data: { administradorId: admin.id },
        });
        const anterior = conjunto.administradorId
          ? ` en reemplazo de ${describirUsuario({
              id: conjunto.administradorId,
              nombre: conjunto.administrador?.usuario.nombre,
            })}`
          : "";
        await this.auditarUsuarios(tx, {
          modulo: ModuloAuditoria.PERSONAL,
          entidad: EntidadAuditoria.USUARIO,
          entidadId: admin.id,
          accion: AccionAuditoria.REEMPLAZAR,
          conjuntoId,
          descripcion: `${quien} asignó a ${describirUsuario(admin)} como administrador del conjunto ${conjunto.nombre} (${conjuntoId})${anterior}.`,
          datosAntes: { administradorId: conjunto.administradorId },
          datosDespues: { administradorId: admin.id },
        });
      }
    });
  }

  async eliminarOperario(operarioId: string) {
    const objetivo = await this.prepararEliminacionUsuario(operarioId, Rol.operario);
    const tareasActivas = await this.prisma.tarea.findMany({
      where: {
        operarios: { some: { id: operarioId } },
        borrador: false,
        estado: {
          in: ["ASIGNADA", "EN_PROCESO"],
        },
      },
      select: {
        id: true,
        descripcion: true,
        estado: true,
        borrador: true,
        fechaInicio: true,
        fechaFin: true,
        conjuntoId: true,
        conjunto: {
          select: {
            nombre: true,
          },
        },
      },
    });

    if (tareasActivas.length > 0) {
      const resumenPorConjunto = new Map<string, number>();
      const formatoFecha = (fecha: Date | null) => {
        if (!fecha) return "sin fecha";
        const day = String(fecha.getDate()).padStart(2, "0");
        const month = String(fecha.getMonth() + 1).padStart(2, "0");
        const year = String(fecha.getFullYear());
        const hour = String(fecha.getHours()).padStart(2, "0");
        const minute = String(fecha.getMinutes()).padStart(2, "0");
        return `${day}/${month}/${year} ${hour}:${minute}`;
      };

      for (const tarea of tareasActivas) {
        const nombreConjunto =
          (tarea.conjunto?.nombre ?? "").trim() || String(tarea.conjuntoId);
        resumenPorConjunto.set(
          nombreConjunto,
          (resumenPorConjunto.get(nombreConjunto) ?? 0) + 1,
        );
      }

      const detalleConjuntos = Array.from(resumenPorConjunto.entries())
        .map(([nombre, cantidad]) => `${nombre} (${cantidad})`)
        .join(", ");
      const detalleTareas = tareasActivas
        .slice(0, 5)
        .map((tarea) => {
          const nombreConjunto =
            (tarea.conjunto?.nombre ?? "").trim() || String(tarea.conjuntoId);
          const origen = tarea.borrador ? "borrador" : "publicada";
          return `#${tarea.id} ${tarea.descripcion} - ${nombreConjunto} - ${origen} - ${tarea.estado} - ${formatoFecha(tarea.fechaInicio)}`;
        })
        .join("; ");
      const sufijoTareas =
        tareasActivas.length > 5
          ? ` Se muestran 5 de ${tareasActivas.length} tareas: ${detalleTareas}.`
          : ` Tareas: ${detalleTareas}.`;

      throw new Error(
        `No se puede eliminar el operario porque tiene ${tareasActivas.length} tarea(s) activa(s) en los conjunto(s): ${detalleConjuntos}.${sufijoTareas}`,
      );
    }

    // 2) Borrar operario + usuario dentro de una misma transacciÃƒÂ³n
    await this.prisma.$transaction(async (tx) => {
      // Borramos el operario (si existe). deleteMany evita P2025 si ya no estÃƒÂ¡.
      await tx.operario.deleteMany({
        where: { id: operarioId },
      });

      // Borramos el usuario asociado (obligatorio que exista, si no Ã¢â€ â€™ error lÃƒÂ³gico)
      await tx.usuario.delete({
        where: { id: operarioId },
      });
      await this.auditarEliminacionUsuario(tx, objetivo);
    });
  }

  async eliminarSupervisor(supervisorId: string) {
    const objetivo = await this.prepararEliminacionUsuario(supervisorId, Rol.supervisor);
    await this.prisma.$transaction(async (tx) => {
      // 1) Borrar el JefeOperaciones (si existe)
      await tx.supervisor.deleteMany({
        where: { id: supervisorId },
      }); // deleteMany NO lanza P2025 si no hay registro

      // 2) Borrar siempre el usuario asociado
      await tx.usuario.delete({
        where: { id: supervisorId },
      });
      await this.auditarEliminacionUsuario(tx, objetivo);
    });
  }

  async reemplazarSupervisorYEliminar(supervisorId: string, payload: unknown) {
    const { supervisorDestinoId } = z
      .object({ supervisorDestinoId: z.string().trim().min(5) })
      .parse(payload);
    if (supervisorId === supervisorDestinoId) {
      throw new Error("Selecciona un supervisor diferente.");
    }
    const objetivo = await this.prepararEliminacionUsuario(supervisorId, Rol.supervisor);

    const empresaId = await this.resolverEmpresaNit();
    return this.prisma.$transaction(async (tx) => {
      const [origen, destino] = await Promise.all([
        tx.supervisor.findFirst({
          where: { id: supervisorId, empresaId },
          select: { id: true },
        }),
        tx.supervisor.findFirst({
          where: { id: supervisorDestinoId, empresaId },
          select: { id: true, usuario: { select: { nombre: true } } },
        }),
      ]);
      if (!origen) throw new Error("Supervisor de origen no encontrado en la empresa.");
      if (!destino) throw new Error("Supervisor de destino no encontrado en la empresa.");

      const [tareas, preventivas, visitas, borradores] = await Promise.all([
        tx.tarea.updateMany({
          where: { supervisorId },
          data: { supervisorId: supervisorDestinoId },
        }),
        tx.definicionTareaPreventiva.updateMany({
          where: { supervisorId },
          data: { supervisorId: supervisorDestinoId },
        }),
        tx.visitaSupervisor.updateMany({
          where: { supervisorId },
          data: { supervisorId: supervisorDestinoId },
        }),
        tx.preventivaExcluidaBorrador.updateMany({
          where: { supervisorId },
          data: {
            supervisorId: supervisorDestinoId,
            supervisorNombre: destino.usuario.nombre,
          },
        }),
      ]);

      await tx.supervisor.delete({ where: { id: supervisorId } });
      await tx.usuario.delete({ where: { id: supervisorId } });

      const reasignadas = {
        tareas: tareas.count,
        preventivas: preventivas.count,
        visitas: visitas.count,
        borradores: borradores.count,
      };
      await this.auditarEliminacionUsuario(tx, objetivo, {
        supervisorDestinoId,
        reasignadas,
      });

      return reasignadas;
    }, { isolationLevel: "Serializable" });
  }

  async eliminarJefeOperaciones(jefeOperacionesId: string) {
    const objetivo = await this.prepararEliminacionUsuario(
      jefeOperacionesId,
      Rol.jefe_operaciones,
    );
    await this.prisma.$transaction(async (tx) => {
      // 1) Borrar el JefeOperaciones (si existe)
      await tx.jefeOperaciones.deleteMany({
        where: { id: jefeOperacionesId },
      }); // deleteMany NO lanza P2025 si no hay registro

      // 2) Borrar siempre el usuario asociado
      await tx.usuario.delete({
        where: { id: jefeOperacionesId },
      });
      await this.auditarEliminacionUsuario(tx, objetivo);
    });
  }

  /**
   * Sin regla de jerarquia propia: tambien la usa la gestion de residentes del
   * administrador. `eliminarUsuario` valida la jerarquia y pasa `objetivo` para auditar.
   */
  async eliminarResidente(residenteId: string, objetivo: UsuarioAuditable | null = null) {
    await this.prisma.$transaction(async (tx) => {
      await tx.residente.deleteMany({
        where: { id: residenteId },
      });
      await tx.usuario.delete({
        where: { id: residenteId },
      });
      await this.auditarEliminacionUsuario(tx, objetivo);
    });
  }

  async eliminarUsuario(id: string): Promise<void> {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id },
      select: { id: true, rol: true },
    });
    if (!usuario) return;

    // Cada eliminacion por rol valida la jerarquia y audita dentro de su transaccion.
    switch (usuario.rol as Rol) {
      case Rol.administrador:
        await this.eliminarAdministrador(id);
        break;
      case Rol.operario:
        await this.eliminarOperario(id);
        break;
      case Rol.supervisor:
        await this.eliminarSupervisor(id);
        break;
      case Rol.jefe_operaciones:
        await this.eliminarJefeOperaciones(id);
        break;
      case Rol.residente: {
        const objetivo = await this.prepararEliminacionUsuario(id, Rol.residente);
        await this.eliminarResidente(id, objetivo);
        break;
      }
      default: {
        const objetivo = await this.prepararEliminacionUsuario(id, Rol.gerente);
        await this.prisma.$transaction(async (tx) => {
          await tx.usuario.delete({ where: { id } });
          await this.auditarEliminacionUsuario(tx, objetivo);
        });
        break;
      }
    }
    await invalidarEstadoSesion(id);
    await invalidarEstadoMcp({ usuarioId: id });
  }

  async eliminarMaquinaria(maquinariaId: number) {
    const existente = await this.prisma.maquinaria.findUnique({
      where: { id: maquinariaId },
      select: { id: true },
    });
    if (!existente) {
      throw Object.assign(new Error("Maquinaria no encontrada."), {
        status: 404,
      });
    }
    throw Object.assign(
      new Error(
        "La maquinaria no se elimina porque debe conservar su historial. Cámbiala a estado Retirada desde Inventario.",
      ),
      { status: 409 },
    );
  }

  async eliminarTarea(prisma: PrismaClient, id: number) {
    // Mismo alcance de modificación que editarTarea; fuera de él, 404.
    const tarea = await prisma.tarea.findFirst({
      where: {
        AND: [{ id }, alcanceMutacionTareasDeServicio(this.actor, this.empresaIdAutenticada)],
      },
      select: {
        id: true,
        estado: true,
        borrador: true,
      },
    });

    if (!tarea) throw recursoFueraDeEmpresa();

    // Ã°Å¸â€â€™ Reglas de negocio (ajÃƒÂºstalas a tu gusto)
    if (
      tarea.estado === EstadoTarea.COMPLETADA ||
      tarea.estado === EstadoTarea.PENDIENTE_APROBACION ||
      tarea.estado === EstadoTarea.APROBADA
    ) {
      throw new Error(
        "No se puede eliminar una tarea que ya fue ejecutada o estÃƒÂ¡ en aprobaciÃƒÂ³n.",
      );
    }

    await prisma.$transaction(async (tx) => {
      // 1) Liberar maquinaria asignada al conjunto por esta tarea (si existiera)
      // (tu relaciÃƒÂ³n tiene onDelete: SetNull, pero igual lo hacemos explÃƒÂ­cito)
      await tx.maquinariaConjunto.updateMany({
        where: { tareaId: id },
        data: { tareaId: null },
      });

      // Reservas de recursos: se cancelan (no se borran) para conservar el
      // histórico de cada unidad.
      await cancelarReservasDeTareas(tx, {
        tareaIds: [id],
        motivo: "La tarea fue eliminada.",
      });

      // 2) Borrar usos de maquinaria/herramienta ligados a la tarea (FK dura)
      await tx.usoMaquinaria.deleteMany({
        where: { tareaId: id },
      });

      await tx.usoHerramienta.deleteMany({
        where: { tareaId: id },
      });

      // 3) Borrar consumos ligados a la tarea (si aplica en tu schema real)
      await tx.consumoInsumo.deleteMany({
        where: { tareaId: id },
      });

      // 4) (Opcional) Desconectar relaciÃƒÂ³n M:N de operarios (normalmente Prisma lo limpia,
      // pero lo dejo por si tu DB tiene restricciones raras)
      await tx.tarea.update({
        where: { id },
        data: { operarios: { set: [] } },
      });

      // 5) Ahora sÃƒÂ­, borrar la tarea
      await tx.tarea.delete({ where: { id } });
    });

    return { ok: true, message: "Tarea eliminada correctamente." };
  }

  /* ===================== EDICIONES RÃƒÂPIDAS (compat) ===================== */

  async editarAdministrador(adminId: number, payload: unknown) {
    // Solo datos personales: rol, activo, contrasena o empresaId hacen fallar la validacion.
    const data = EditarAdministradorDTO.parse(payload);
    const id = adminId.toString();
    const actual = await this.prisma.usuario.findUnique({
      where: { id },
      select: usuarioAuditoriaSelect,
    });
    await this.asegurarJerarquia({
      operacion: "editar el usuario",
      usuarioId: id,
      rolActual: actual?.rol ?? Rol.administrador,
    });
    if (Object.keys(data).length === 0) return;

    await this.prisma.$transaction(async (tx) => {
      const despues = await tx.usuario.update({
        where: { id },
        data,
        select: usuarioAuditoriaSelect,
      });
      if (actual) {
        await this.auditarEdicionUsuario(tx, actual, despues);
      }
    });
  }

  async editarOperario(operarioId: number, payload: unknown) {
    const dto = EditarOperarioDTO.parse(payload);
    const idOperario = operarioId.toString();
    const actual = await this.prisma.usuario.findUnique({
      where: { id: idOperario },
      select: {
        ...usuarioAuditoriaSelect,
        operario: {
          select: {
            funciones: true,
            cursoSalvamentoAcuatico: true,
            cursoAlturas: true,
            examenIngreso: true,
            fechaIngreso: true,
            fechaSalida: true,
            fechaUltimasVacaciones: true,
            observaciones: true,
          },
        },
      },
    });
    await this.asegurarJerarquia({
      operacion: "editar al operario",
      usuarioId: idOperario,
      rolActual: actual?.rol ?? Rol.operario,
    });

    const data: any = {};
    if (dto.funciones) {
      // No se puede quitar un rol que una plaza ocupada actualmente exige:
      // dejaría una ConjuntoNecesidadOperario "ocupada" por alguien que ya
      // no cumple todos sus roles (una plaza puede exigir una combinación,
      // p.ej. "Todero-Salvavidas"). Primero hay que liberar esa plaza (o
      // reasignarle otros roles desde ConjuntoNecesidadService). Se filtra
      // en memoria porque Prisma no tiene un "NOT hasEvery" para arrays.
      const funcionesNuevas = dto.funciones as TipoFuncion[];
      const plazasOcupadas = await this.prisma.conjuntoNecesidadOperario.findMany({
        where: { operarioId: idOperario, activo: true },
        select: { etiqueta: true, roles: true },
      });
      const plazaIncompatible = plazasOcupadas.find((p) =>
        p.roles.some((r) => !funcionesNuevas.includes(r)),
      );
      if (plazaIncompatible) {
        throw new Error(
          `El operario ocupa la plaza "${plazaIncompatible.etiqueta}" (${plazaIncompatible.roles.join("-")}); libérala antes de quitarle ese rol.`,
        );
      }
      data.funciones = funcionesNuevas;
    }

    // Cursos, examen, fechas y observaciones: antes se ignoraban en silencio y
    // no habia forma de cambiarlos despues de crear al operario. Las
    // urlEvidencia* heredadas no se tocan (el soporte va en el expediente).
    const interruptores = {
      cursoSalvamentoAcuatico: dto.cursoSalvamentoAcuatico,
      cursoAlturas: dto.cursoAlturas,
      examenIngreso: dto.examenIngreso,
    };
    for (const [campo, valor] of Object.entries(interruptores)) {
      if (valor !== undefined) data[campo] = valor;
    }
    if (dto.fechaIngreso !== undefined) data.fechaIngreso = dto.fechaIngreso;
    if (dto.fechaSalida !== undefined) data.fechaSalida = dto.fechaSalida;
    if (dto.fechaUltimasVacaciones !== undefined) data.fechaUltimasVacaciones = dto.fechaUltimasVacaciones;
    if (dto.observaciones !== undefined) data.observaciones = dto.observaciones?.trim() || null;

    const uData: any = {};
    if (dto.nombre) uData.nombre = dto.nombre;
    if (dto.correo) uData.correo = dto.correo;
    if (Object.keys(uData).length === 0 && Object.keys(data).length === 0) return;

    if (Object.keys(data).length && !actual?.operario) {
      throw errorConEstado(404, "Operario no encontrado.");
    }
    const ingreso: Date | undefined = data.fechaIngreso ?? actual?.operario?.fechaIngreso;
    const salida: Date | null | undefined =
      data.fechaSalida !== undefined ? data.fechaSalida : actual?.operario?.fechaSalida;
    if (ingreso && salida && salida.getTime() < ingreso.getTime()) {
      throw errorConEstado(400, "La fecha de retiro no puede ser anterior a la de ingreso.");
    }
    // Un curso o examen con soporte vigente en el expediente no se apaga aquí.
    await asegurarPuedeApagarInterruptores(this.prisma, idOperario, interruptores);

    await this.prisma.$transaction(async (tx) => {
      const despues = Object.keys(uData).length
        ? await tx.usuario.update({
            where: { id: idOperario },
            data: uData,
            select: usuarioAuditoriaSelect,
          })
        : actual;

      if (Object.keys(data).length) {
        await tx.operario.update({
          where: { id: idOperario },
          data,
        });
      }

      if (!actual) return;
      const funcionesAntes = [...(actual.operario?.funciones ?? [])].sort();
      const funcionesDespues = data.funciones ? [...data.funciones].sort() : funcionesAntes;
      const cambiosPerfil: Record<string, { antes: unknown; despues: unknown }> =
        funcionesAntes.join() !== funcionesDespues.join()
          ? { funciones: { antes: funcionesAntes, despues: funcionesDespues } }
          : {};
      const comparable = (valor: unknown) =>
        valor instanceof Date ? valor.toISOString().slice(0, 10) : (valor ?? null);
      for (const campo of [
        "cursoSalvamentoAcuatico",
        "cursoAlturas",
        "examenIngreso",
        "fechaIngreso",
        "fechaSalida",
        "fechaUltimasVacaciones",
        "observaciones",
      ] as const) {
        if (!(campo in data)) continue;
        const antes = comparable(actual.operario?.[campo]);
        const despuesValor = comparable(data[campo]);
        if (antes !== despuesValor) cambiosPerfil[campo] = { antes, despues: despuesValor };
      }
      await this.auditarEdicionUsuario(tx, actual, despues, {}, cambiosPerfil);
    });
  }

  async editarSupervisor(supervisorId: number, payload: unknown) {
    const dto = EditarSupervisorDTO.parse(payload);
    const id = supervisorId.toString();
    const actual = await this.prisma.usuario.findUnique({
      where: { id },
      select: usuarioAuditoriaSelect,
    });
    await this.asegurarJerarquia({
      operacion: "editar al supervisor",
      usuarioId: id,
      rolActual: actual?.rol ?? Rol.supervisor,
    });

    const uData: { nombre?: string; correo?: string } = {};
    if (dto.nombre) uData.nombre = dto.nombre;
    if (dto.correo) uData.correo = dto.correo;
    if (Object.keys(uData).length === 0) return;

    await this.prisma.$transaction(async (tx) => {
      const despues = await tx.usuario.update({
        where: { id },
        data: uData,
        select: usuarioAuditoriaSelect,
      });
      if (actual) {
        await this.auditarEdicionUsuario(tx, actual, despues);
      }
    });
  }
}
