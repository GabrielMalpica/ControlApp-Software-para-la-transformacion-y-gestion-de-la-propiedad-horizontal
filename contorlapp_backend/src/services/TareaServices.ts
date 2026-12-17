// src/services/TareaService.ts
import {
  PrismaClient,
  Prisma,
  EstadoTarea,
  Rol,
  TipoTarea,
  TipoMovimientoInsumo,
} from "@prisma/client";
import { z } from "zod";
import fs from "fs";
import {
  CrearTareaDTO,
  CorregirCierreDTO,
  EditarTareaDTO,
  FiltroTareaDTO,
  tareaPublicSelect,
  toTareaPublica,
} from "../model/Tarea";
import { isFestivoDate } from "../utils/schedulerUtils";
import {
  aplicarCambioTareaEnRecursos,
  cancelarReservasDeTareas,
} from "./ReservaRecursoService";
import {
  validarIntervaloProgramacion,
  validarOperariosDisponiblesEnFecha,
  validarLimiteSemanalOperarios,
  operariosPuedenTrabajarFestivo,
} from "../utils/operarioAvailability";
import {
  buildEvidenciaFileName,
  eliminarEvidenciaDeDrive,
  extraerDriveId,
  uploadEvidenciaToDrive,
} from "../utils/drive_evidencias";
import { subirEvidenciasConMarca } from "../utils/marca_agua_evidencia";
import { AuditoriaService } from "./AuditoriaService";
import { AccionAuditoria, EntidadAuditoria, ModuloAuditoria } from "../model/Auditoria";
import { exigirLugarParaToma } from "./piscinas/tomaParametros";

const EvidenciaDTO = z.object({ imagen: z.string().min(1) });

const ConsumoItemDTO = z.object({
  insumoId: z.number().int().positive(),
  cantidad: z.number().int().positive(),
});

async function validarOperariosEnHorarioTarea(params: {
  prisma: PrismaClient;
  conjuntoId?: string | null;
  fechaInicio: Date;
  fechaFin: Date;
  operariosIds: string[];
}) {
  const { prisma, conjuntoId, fechaInicio, fechaFin, operariosIds } = params;
  if (!conjuntoId) return;
  const result = await validarIntervaloProgramacion({
    prisma,
    conjuntoId,
    fechaInicio,
    fechaFin,
    operariosIds,
  });
  if (!result.ok) throw new Error(result.mensaje);
}

const CompletarConInsumosDTO = z.object({
  insumosUsados: z.array(ConsumoItemDTO).default([]),
});

const SupervisorIdDTO = z.object({ supervisorId: z.number().int().positive() });

const RechazarDTO = z.object({
  supervisorId: z.number().int().positive(),
  observacion: z.string().min(3).max(500),
});

export function recursoFueraDeEmpresa(): Error & { status: number } {
  const error = new Error("Recurso no encontrado") as Error & {
    status: number;
  };
  error.status = 404;
  return error;
}

/** Quien consulta por la ruta genérica /tarea (el controller lo toma de `req.user`). */
export type ActorConsultaTareas = { id: string; rol: string };

/**
 * Tope de filas de `GET /tarea` y `GET /tarea-correctiva/conjuntos/:nit/tareas`:
 * sin él, una sola llamada sacaba todas las tareas.
 */
export const LIMITE_MAX_TAREAS = 500;

const ListarTareasDTO = FiltroTareaDTO.extend({
  limite: z.coerce.number().int().min(1).max(LIMITE_MAX_TAREAS).optional(),
});

/** Query de `GET /tarea-correctiva/conjuntos/:nit/tareas` (todo llega como texto). */
const RangoTareasConjuntoDTO = z.object({
  desde: z.coerce.date().optional(),
  hasta: z.coerce.date().optional(),
  tipo: z.nativeEnum(TipoTarea).optional(),
  limite: z.coerce.number().int().min(1).max(LIMITE_MAX_TAREAS).optional(),
});

/**
 * Qué tareas puede leer cada rol por `GET /tarea` y `GET /tarea/:id`, siempre
 * dentro de la empresa autenticada:
 * - gerente y jefe de operaciones: toda la empresa;
 * - administrador: solo las de sus conjuntos (`Conjunto.administradorId`);
 * - supervisor: las que tiene a cargo (`Tarea.supervisorId`), la misma regla
 *   de `/supervisor/tareas` y de su cierre; el modelo no le asigna conjuntos;
 * - operario: las publicadas donde está asignado (`Tarea.operarios`), como
 *   `/operario/operarios/:id/tareas`.
 * Otro rol no lee tareas aunque le hayan dado el permiso.
 */
export function alcanceTareasPorRol(
  actor: ActorConsultaTareas,
  empresaId: string,
): Prisma.TareaWhereInput {
  switch (actor.rol) {
    case Rol.gerente:
    case Rol.jefe_operaciones:
      return { conjunto: { empresaId } };
    case Rol.administrador:
      return { conjunto: { empresaId, administradorId: actor.id } };
    case Rol.supervisor:
      return { conjunto: { empresaId }, supervisorId: actor.id };
    case Rol.operario:
      return {
        conjunto: { empresaId },
        borrador: false,
        operarios: { some: { id: actor.id } },
      };
    default: {
      const error = new Error("No tiene acceso a las tareas.") as Error & {
        status: number;
      };
      error.status = 403;
      throw error;
    }
  }
}

/**
 * Qué tareas puede modificar cada rol (editar, eliminar, corregir cierre)
 * por `/tarea/:id`, `/gerente/tareas/:tareaId` y `/tarea-correctiva/tareas/:id`:
 * las mismas que puede leer por `alcanceTareasPorRol`, nunca más, así nadie
 * cambia una tarea que no ve. Fuera de alcance responde 404, igual que si no
 * existiera.
 * - gerente y jefe de operaciones: toda la empresa;
 * - administrador: las de sus conjuntos;
 * - supervisor: solo las que tiene a cargo (`Tarea.supervisorId`);
 * - operario: nunca por estas rutas (las inicia y cierra por las suyas): 403
 *   antes de buscar la tarea.
 * El permiso (`tareas.crear`, `cronograma.correctivas_programar`,
 * `tareas.editar_cierre`) lo sigue exigiendo la ruta; esto solo acota sobre
 * qué tareas se usa.
 */
export function alcanceMutacionTareasPorRol(
  actor: ActorConsultaTareas,
  empresaId: string,
): Prisma.TareaWhereInput {
  if (actor.rol === Rol.operario) {
    const error = new Error("No tiene permiso para modificar tareas.") as Error & {
      status: number;
    };
    error.status = 403;
    throw error;
  }
  return alcanceTareasPorRol(actor, empresaId);
}

/**
 * Para servicios que también se llaman sin actor (`GerenteService`): con
 * actor aplica `alcanceMutacionTareasPorRol`; sin actor es una llamada
 * interna (p. ej. revertir una tarea recién creada) y solo cuenta la empresa.
 * Las rutas HTTP siempre pasan el actor.
 */
export function alcanceMutacionTareasDeServicio(
  actor: { id?: string | null; rol?: string | null } | null | undefined,
  empresaId: string | null | undefined,
): Prisma.TareaWhereInput {
  if (actor) {
    return alcanceMutacionTareasPorRol(
      { id: String(actor.id ?? "").trim(), rol: String(actor.rol ?? "").trim() },
      String(empresaId ?? "").trim(),
    );
  }
  return empresaId ? { conjunto: { empresaId } } : {};
}

/**
 * Si una edición cambia el conjunto de la tarea, el destino también debe
 * quedar en el alcance de quien edita: existir en su empresa y, para el
 * administrador, ser uno de sus conjuntos (lo mismo que exige crear por
 * `POST /tarea`). Si no, 404.
 */
export async function exigirConjuntoDestinoEnAlcance(
  prisma: PrismaClient,
  actor: { id?: string | null; rol?: string | null } | null | undefined,
  empresaId: string | null | undefined,
  conjuntoId: string,
): Promise<void> {
  const conjunto = await prisma.conjunto.findFirst({
    where: {
      nit: conjuntoId,
      ...(empresaId ? { empresaId } : {}),
      ...(actor?.rol === Rol.administrador
        ? { administradorId: String(actor.id ?? "").trim() }
        : {}),
    },
    select: { nit: true },
  });
  if (!conjunto) throw recursoFueraDeEmpresa();
}

/**
 * Al crear una tarea, el supervisor que no elige supervisor queda a cargo de
 * ella. Si no, la tarea nacería fuera de su alcance de modificación y no
 * podría moverla ni editarla en su cronograma.
 */
export function conSupervisorPorDefecto<T>(actor: ActorConsultaTareas, payload: T): T {
  if (actor.rol !== Rol.supervisor || !actor.id) return payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  const actual = (payload as { supervisorId?: unknown }).supervisorId;
  if (actual != null && String(actual).trim() !== "") return payload;
  return { ...payload, supervisorId: actor.id };
}

/**
 * Los ids que trae un alta o una edición deben ser de la tarea: la ubicación
 * del conjunto y el elemento de esa ubicación (`lugar`), el supervisor de la
 * empresa y los operarios de la empresa asignados al conjunto (los mismos que
 * ofrece el formulario). Solo se revisa lo que se indica: una edición que no
 * cambia el lugar pasa `lugar: null`. Cualquier id ajeno responde 404, igual
 * que si no existiera.
 */
export async function validarRelacionesDeTarea(params: {
  prisma: PrismaClient;
  empresaId: string;
  conjuntoId: string;
  lugar: { ubicacionId: number; elementoId: number } | null;
  supervisorId?: string | null;
  operariosIds: string[];
}): Promise<void> {
  const { prisma, empresaId, conjuntoId, lugar, supervisorId } = params;
  const operariosIds = [...new Set(params.operariosIds)];

  const [conjunto, supervisor, operariosValidos] = await Promise.all([
    lugar
      ? prisma.conjunto.findFirst({
          where: {
            nit: conjuntoId,
            empresaId,
            ubicaciones: {
              some: {
                id: lugar.ubicacionId,
                elementos: { some: { id: lugar.elementoId } },
              },
            },
          },
          select: { nit: true },
        })
      : Promise.resolve({ nit: conjuntoId }),
    supervisorId
      ? prisma.supervisor.findFirst({
          where: { id: supervisorId, empresaId },
          select: { id: true },
        })
      : Promise.resolve({ id: "sin-supervisor" }),
    operariosIds.length
      ? prisma.operario.count({
          where: {
            id: { in: operariosIds },
            empresaId,
            conjuntos: { some: { nit: conjuntoId } },
          },
        })
      : Promise.resolve(0),
  ]);

  if (!conjunto || !supervisor || operariosValidos !== operariosIds.length) {
    throw recursoFueraDeEmpresa();
  }
}

export class TareaService {
  constructor(
    private prisma: PrismaClient,
    private tareaId: number,
  ) {}

  /* =====================================================
   *       CRUD GENERAL (CORRECTIVAS POR DEFECTO)
   * ===================================================== */

  // ✅ Crear tarea (correctiva por defecto)

  async iniciarTarea(): Promise<void> {
    const tarea = await this.prisma.tarea.findUnique({
      where: { id: this.tareaId },
      select: { estado: true },
    });

    if (!tarea) throw new Error("Tarea no encontrada.");
    if (tarea.estado !== EstadoTarea.ASIGNADA) {
      throw new Error("Solo se puede iniciar una tarea que esté ASIGNADA.");
    }

    await this.prisma.tarea.update({
      where: { id: this.tareaId },
      data: {
        estado: EstadoTarea.EN_PROCESO,
        fechaIniciarTarea: new Date(),
      },
    });
  }

  async marcarComoCompletadaConInsumos(
    payload: unknown,
    inventarioService: {
      consumirInsumoPorId: (payload: unknown) => Promise<void>;
    },
  ): Promise<void> {
    const { insumosUsados } = CompletarConInsumosDTO.parse(payload);

    await this.prisma.$transaction(async () => {
      // 1) Consumir insumos (si falla, aborta la transacción)
      for (const { insumoId, cantidad } of insumosUsados) {
        await inventarioService.consumirInsumoPorId({ insumoId, cantidad });
      }

      // 2) Cambiar estado -> APROBADA (cierre directo, sin paso de aprobación) y guardar snapshot de insumosUsados
      const ahora = new Date();
      await this.prisma.tarea.update({
        where: { id: this.tareaId },
        data: {
          insumosUsados, // Json
          estado: EstadoTarea.APROBADA,
          fechaFinalizarTarea: ahora,
          fechaVerificacion: ahora,
        },
      });
    });
  }

  async marcarNoCompletada(): Promise<void> {
    await this.prisma.tarea.update({
      where: { id: this.tareaId },
      data: { estado: EstadoTarea.NO_COMPLETADA },
    });
  }

  static async crearTareaCorrectiva(
    prisma: PrismaClient,
    payload: unknown,
    empresaId: string,
  ) {
    const dto = CrearTareaDTO.parse(payload);
    if (!dto.conjuntoId) throw recursoFueraDeEmpresa();
    if (dto.requiereTomaParametros) await exigirLugarParaToma(prisma, dto.elementoId);

    const operarios = dto.operariosIds?.length
      ? dto.operariosIds.map(String)
      : dto.operarioId
        ? [String(dto.operarioId)]
        : [];

    await validarRelacionesDeTarea({
      prisma,
      empresaId,
      conjuntoId: dto.conjuntoId,
      lugar: { ubicacionId: dto.ubicacionId, elementoId: dto.elementoId },
      supervisorId: dto.supervisorId,
      operariosIds: operarios,
    });

    const esFestivo = await isFestivoDate({
      prisma,
      fecha: dto.fechaInicio,
      pais: "CO",
    });
    if (esFestivo) {
      // La plaza (necesidad operativa) que ocupa cada operario decide si
      // trabaja festivos, con su propio horario festivo -no depende del rol,
      // ver ConjuntoNecesidadOperario.trabajaFestivos-. Se valida el horario
      // exacto más abajo igual que cualquier otro día.
      const puedenTrabajarFestivo =
        operarios.length > 0 &&
        (await operariosPuedenTrabajarFestivo({
          prisma,
          conjuntoId: dto.conjuntoId,
          operariosIds: operarios,
        }));
      if (!puedenTrabajarFestivo) {
        throw new Error(
          "No se permite programar tareas en festivos.",
        );
      }
    }

    await validarOperariosEnHorarioTarea({
      prisma,
      conjuntoId: dto.conjuntoId ?? null,
      fechaInicio: dto.fechaInicio,
      fechaFin:
        dto.fechaFin ??
        new Date(
          dto.fechaInicio.getTime() +
            (dto.duracionMinutos ?? Math.round((dto.duracionHoras ?? 1) * 60)) *
              60000,
        ),
      operariosIds: operarios,
    });

    if (operarios.length) {
      const disponibilidad = await validarOperariosDisponiblesEnFecha({
        prisma,
        fecha: dto.fechaInicio,
        operariosIds: operarios,
      });
      if (!disponibilidad.ok) {
        throw new Error(
          `Los operarios ${disponibilidad.noDisponibles.join(", ")} no tienen disponibilidad para ese dia.`,
        );
      }
      if (dto.conjuntoId) {
        const duracionMinutos =
          dto.duracionMinutos ??
          (dto.fechaFin
            ? Math.max(1, Math.round((dto.fechaFin.getTime() - dto.fechaInicio.getTime()) / 60000))
            : Math.max(1, Math.round((dto.duracionHoras ?? 1) * 60)));
        const limite = await validarLimiteSemanalOperarios({
          prisma,
          conjuntoId: dto.conjuntoId,
          operariosIds: operarios,
          fechaInicio: dto.fechaInicio,
          duracionMinutos,
        });
        if (!limite.ok) {
          throw new Error(
            `Los operarios ${limite.excedidos.join(", ")} superan su limite semanal con esta tarea.`,
          );
        }
      }
    }

    // Operarios (M:N)
    const operariosConnect =
      dto.operariosIds && dto.operariosIds.length
        ? dto.operariosIds.map((id) => ({ id: id }))
        : dto.operarioId
          ? [{ id: dto.operarioId }]
          : [];

    const data: any = {
      descripcion: dto.descripcion,
      fechaInicio: dto.fechaInicio,
      fechaFin: dto.fechaFin,
      duracionMinutos: dto.duracionMinutos,

      tipo: dto.tipo ?? TipoTarea.CORRECTIVA,
      estado: dto.estado ?? EstadoTarea.ASIGNADA,
      frecuencia: dto.frecuencia ?? null,

      evidencias: dto.evidencias ?? [],
      insumosUsados: dto.insumosUsados ?? undefined,
      observaciones: dto.observaciones ?? null,
      observacionesRechazo: dto.observacionesRechazo ?? null,

      ubicacion: { connect: { id: dto.ubicacionId } },
      elemento: { connect: { id: dto.elementoId } },
      requiereTomaParametros: dto.requiereTomaParametros === true,
    };

    // Conjunto (por NIT)
    if (dto.conjuntoId) {
      data.conjunto = { connect: { nit: dto.conjuntoId } };
    }

    // Supervisor (id numérico → string)
    if (dto.supervisorId != null) {
      data.supervisor = { connect: { id: dto.supervisorId } };
    }

    // Operarios
    if (operariosConnect.length) {
      data.operarios = { connect: operariosConnect };
    }

    const creada = await prisma.tarea.create({
      data,
      select: tareaPublicSelect,
    });

    return toTareaPublica(creada);
  }

  // ✏️ Editar tarea (solo dentro del alcance de modificación del rol)
  static async editarTarea(
    prisma: PrismaClient,
    id: number,
    payload: unknown,
    empresaId: string,
    actor: ActorConsultaTareas,
  ) {
    const alcance = alcanceMutacionTareasPorRol(actor, empresaId);
    const dto = EditarTareaDTO.parse(payload);

    if (dto.conjuntoId === null) throw recursoFueraDeEmpresa();

    const actual = await prisma.tarea.findFirst({
      where: { AND: [{ id }, alcance] },
      select: {
        conjuntoId: true,
        ubicacionId: true,
        elementoId: true,
        supervisorId: true,
        fechaInicio: true,
        fechaFin: true,
        estado: true,
        requiereTomaParametros: true,
        operarios: { select: { id: true } },
      },
    });
    if (!actual?.conjuntoId) throw recursoFueraDeEmpresa();
    if (
      (dto.requiereTomaParametros ?? actual.requiereTomaParametros) &&
      (dto.requiereTomaParametros === true || (dto.elementoId != null && dto.elementoId !== actual.elementoId))
    ) {
      await exigirLugarParaToma(prisma, dto.elementoId ?? actual.elementoId);
    }

    if (dto.conjuntoId && dto.conjuntoId !== actual.conjuntoId) {
      await exigirConjuntoDestinoEnAlcance(prisma, actor, empresaId, dto.conjuntoId);
    }

    const conjuntoIdFinal = dto.conjuntoId ?? actual.conjuntoId;
    const operariosFinal =
      dto.operariosIds?.map(String) ?? actual.operarios.map((o) => o.id);

    await validarRelacionesDeTarea({
      prisma,
      empresaId,
      conjuntoId: conjuntoIdFinal,
      lugar: {
        ubicacionId: dto.ubicacionId ?? actual.ubicacionId,
        elementoId: dto.elementoId ?? actual.elementoId,
      },
      supervisorId:
        dto.supervisorId !== undefined
          ? dto.supervisorId
          : actual.supervisorId,
      operariosIds: operariosFinal,
    });

    const data: any = {
      descripcion: dto.descripcion ?? undefined,
      fechaInicio: dto.fechaInicio ?? undefined,
      fechaFin: dto.fechaFin ?? undefined,
      duracionHoras: dto.duracionHoras ?? undefined,

      tipo: dto.tipo ?? undefined,
      estado: dto.estado ?? undefined,
      frecuencia: dto.frecuencia ?? undefined,

      evidencias: dto.evidencias ?? undefined,
      insumosUsados: dto.insumosUsados ?? undefined,
      observaciones:
        dto.observaciones !== undefined ? dto.observaciones : undefined,
      observacionesRechazo:
        dto.observacionesRechazo !== undefined
          ? dto.observacionesRechazo
          : undefined,
      requiereTomaParametros: dto.requiereTomaParametros,
    };

    if (dto.ubicacionId != null) {
      data.ubicacion = { connect: { id: dto.ubicacionId } };
    }
    if (dto.elementoId != null) {
      data.elemento = { connect: { id: dto.elementoId } };
    }

    if (dto.conjuntoId !== undefined) {
      data.conjunto = dto.conjuntoId
        ? { connect: { nit: dto.conjuntoId } }
        : { disconnect: true };
    }

    if (dto.supervisorId !== undefined) {
      data.supervisor =
        dto.supervisorId != null
          ? { connect: { id: dto.supervisorId } }
          : { disconnect: true };
    }

    // Reemplazar operarios si viene el array
    if (dto.operariosIds) {
      data.operarios = {
        set: dto.operariosIds.map((id) => ({ id: id })),
      };
    }

    const fechaInicioFinal = dto.fechaInicio ?? actual?.fechaInicio;
    const fechaFinFinal = dto.fechaFin ?? actual?.fechaFin;

    if (fechaInicioFinal && fechaFinFinal) {
      await validarOperariosEnHorarioTarea({
        prisma,
        conjuntoId: conjuntoIdFinal ?? null,
        fechaInicio: fechaInicioFinal,
        fechaFin: fechaFinFinal,
        operariosIds: operariosFinal,
      });
    }

    if (fechaInicioFinal && fechaFinFinal && operariosFinal.length) {
      const disponibilidad = await validarOperariosDisponiblesEnFecha({
        prisma,
        fecha: fechaInicioFinal,
        operariosIds: operariosFinal,
      });
      if (!disponibilidad.ok) {
        throw new Error(
          `Los operarios ${disponibilidad.noDisponibles.join(", ")} no tienen disponibilidad para ese dia.`,
        );
      }
      if (conjuntoIdFinal) {
        const duracionMinutos = Math.max(
          1,
          Math.round((fechaFinFinal.getTime() - fechaInicioFinal.getTime()) / 60000),
        );
        const limite = await validarLimiteSemanalOperarios({
          prisma,
          conjuntoId: conjuntoIdFinal,
          operariosIds: operariosFinal,
          fechaInicio: fechaInicioFinal,
          duracionMinutos,
          excluirTareaId: id,
        });
        if (!limite.ok) {
          throw new Error(
            `Los operarios ${limite.excedidos.join(", ")} superan su limite semanal con esta tarea.`,
          );
        }
      }
    }

    // Tarea y reservas de recursos cambian juntas: si un recurso reservado
    // no está libre en el nuevo horario, no se mueve nada (409).
    const actualizada = await prisma.$transaction(async (tx) => {
      const t = await tx.tarea.update({
        where: { id },
        data,
        select: tareaPublicSelect,
      });
      await aplicarCambioTareaEnRecursos(tx, {
        tareaId: id,
        antes: {
          fechaInicio: actual.fechaInicio,
          fechaFin: actual.fechaFin,
          conjuntoId: actual.conjuntoId,
          estado: actual.estado,
        },
        despues: {
          fechaInicio: fechaInicioFinal ?? actual.fechaInicio,
          fechaFin: fechaFinFinal ?? actual.fechaFin,
          conjuntoId: conjuntoIdFinal ?? null,
          estado: dto.estado ?? actual.estado,
        },
        liberarOcupadas: dto.liberarRecursosOcupados === true,
      });
      return t;
    });

    return toTareaPublica(actualizada);
  }

  // 🔍 Obtener una tarea (fuera del alcance del rol responde igual que si no
  // existiera: 404)
  static async obtenerTarea(
    prisma: PrismaClient,
    id: number,
    empresaId: string,
    actor: ActorConsultaTareas,
  ) {
    const tarea = await prisma.tarea.findFirst({
      where: { AND: [{ id }, alcanceTareasPorRol(actor, empresaId)] },
      select: tareaPublicSelect,
    });
    if (!tarea) throw recursoFueraDeEmpresa();
    return toTareaPublica(tarea);
  }

  // 📋 Listar tareas con filtros, dentro del alcance del rol y con tope
  static async listarTareas(
    prisma: PrismaClient,
    payloadFiltro: unknown | undefined,
    empresaId: string,
    actor: ActorConsultaTareas,
  ) {
    const alcance = alcanceTareasPorRol(actor, empresaId);
    const filtro = ListarTareasDTO.parse(payloadFiltro ?? {});

    // Los filtros van aparte del alcance: un `operarioId` o `conjuntoId`
    // pedido solo puede acotar, nunca reemplazar la regla del rol.
    const where: any = {};

    if (filtro.conjuntoId) where.conjuntoId = filtro.conjuntoId;
    if (filtro.ubicacionId) where.ubicacionId = filtro.ubicacionId;
    if (filtro.elementoId) where.elementoId = filtro.elementoId;

    if (filtro.operarioId) {
      where.operarios = {
        some: { id: filtro.operarioId },
      };
    }

    if (filtro.supervisorId) {
      where.supervisorId = filtro.supervisorId;
    }

    if (filtro.tipo) where.tipo = filtro.tipo;
    if (filtro.frecuencia) where.frecuencia = filtro.frecuencia;
    if (filtro.estado) where.estado = filtro.estado;
    if (filtro.borrador !== undefined) where.borrador = filtro.borrador;

    if (filtro.periodoAnio) where.periodoAnio = filtro.periodoAnio;
    if (filtro.periodoMes) where.periodoMes = filtro.periodoMes;
    if (filtro.grupoPlanId) where.grupoPlanId = filtro.grupoPlanId;

    if (filtro.fechaInicio || filtro.fechaFin) {
      where.fechaInicio = {};
      if (filtro.fechaInicio) where.fechaInicio.gte = filtro.fechaInicio;
      if (filtro.fechaFin) where.fechaInicio.lte = filtro.fechaFin;
    }

    const tareas = await prisma.tarea.findMany({
      where: { AND: [alcance, where] },
      select: tareaPublicSelect,
      orderBy: [{ fechaInicio: "desc" }, { id: "desc" }],
      take: filtro.limite ?? LIMITE_MAX_TAREAS,
    });

    return tareas.map(toTareaPublica);
  }

  // 📅 Tareas de un conjunto que se cruzan con un rango (opcional), dentro
  // del alcance de lectura del rol y con el mismo tope de `GET /tarea`. Antes
  // vivía con Prisma directo en el router de /tarea-correctiva.
  static async listarTareasDeConjuntoPorRango(
    prisma: PrismaClient,
    conjuntoId: string,
    payloadFiltro: unknown | undefined,
    empresaId: string,
    actor: ActorConsultaTareas,
  ) {
    const alcance = alcanceTareasPorRol(actor, empresaId);
    const filtro = RangoTareasConjuntoDTO.parse(payloadFiltro ?? {});

    const where: Prisma.TareaWhereInput = {
      conjuntoId,
      ...(filtro.tipo ? { tipo: filtro.tipo } : {}),
      // Se cruza con el rango: termina después de `desde` y empieza antes de `hasta`.
      ...(filtro.desde ? { fechaFin: { gte: filtro.desde } } : {}),
      ...(filtro.hasta ? { fechaInicio: { lte: filtro.hasta } } : {}),
    };

    return prisma.tarea.findMany({
      where: { AND: [alcance, where] },
      orderBy: [{ fechaInicio: "asc" }, { id: "asc" }],
      take: filtro.limite ?? LIMITE_MAX_TAREAS,
    });
  }

  // 🗑️ Eliminar tarea (con regla de negocio, dentro del alcance del rol)
  static async eliminarTarea(
    prisma: PrismaClient,
    id: number,
    empresaId: string,
    actor: ActorConsultaTareas,
  ) {
    const tarea = await prisma.tarea.findFirst({
      where: { AND: [{ id }, alcanceMutacionTareasPorRol(actor, empresaId)] },
      select: {
        id: true,
        estado: true,
        borrador: true,
      },
    });

    if (!tarea) throw recursoFueraDeEmpresa();

    // 🔒 Reglas de negocio (ajústalas a tu gusto)
    if (
      tarea.estado === EstadoTarea.COMPLETADA ||
      tarea.estado === EstadoTarea.PENDIENTE_APROBACION ||
      tarea.estado === EstadoTarea.APROBADA
    ) {
      throw new Error(
        "No se puede eliminar una tarea que ya fue ejecutada o está en aprobación.",
      );
    }

    // ✅ Recomendación: si NO es borrador, mejor CANCELAR en vez de borrar
    // (si quieres permitir borrado igual, comenta este bloque)
    if (!tarea.borrador) {
      throw new Error(
        "No se permite eliminar tareas publicadas. Cáncelala (estado CANCELADA) o elimine solo borradores.",
      );
    }

    await prisma.$transaction(async (tx) => {
      // 1) Liberar maquinaria asignada al conjunto por esta tarea (si existiera)
      // (tu relación tiene onDelete: SetNull, pero igual lo hacemos explícito)
      await tx.maquinariaConjunto.updateMany({
        where: { tareaId: id },
        data: { tareaId: null },
      });

      // Las reservas de recursos se cancelan (no se borran): el histórico de
      // la unidad conserva el registro aunque la tarea desaparezca.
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

      // 4) (Opcional) Desconectar relación M:N de operarios (normalmente Prisma lo limpia,
      // pero lo dejo por si tu DB tiene restricciones raras)
      await tx.tarea.update({
        where: { id },
        data: { operarios: { set: [] } },
      });

      // 5) Ahora sí, borrar la tarea
      await tx.tarea.delete({ where: { id } });
    });

    return { ok: true, message: "Tarea eliminada correctamente." };
  }

  /**
   * Corrige el cierre de una tarea ya cerrada (APROBADA / NO_COMPLETADA /
   * RECHAZADA): permite quitar/agregar evidencias y reemplazar por completo
   * los insumos usados, revirtiendo el consumo anterior y aplicando el
   * nuevo. No toca el veredicto ni quién cerró la tarea originalmente
   * (finalizadaPorId/finalizadaPorRol) — solo deja constancia de la
   * corrección en AuditoriaEvento.
   */
  static async corregirCierre(
    prisma: PrismaClient,
    tareaId: number,
    payload: unknown,
    files: Express.Multer.File[],
    empresaId: string,
    actor: { id: string; rol: string; nombre?: string | null },
  ) {
    const alcance = alcanceMutacionTareasPorRol(actor, empresaId);
    const dto = CorregirCierreDTO.parse(payload ?? {});

    const tarea = await prisma.tarea.findFirst({
      where: { AND: [{ id: tareaId }, alcance] },
      select: {
        id: true,
        estado: true,
        evidencias: true,
        insumosUsados: true,
        conjuntoId: true,
        fechaFinalizarTarea: true,
        fechaFin: true,
        conjunto: {
          select: { nit: true, nombre: true, direccion: true, latitud: true, longitud: true },
        },
      },
    });

    if (!tarea) throw recursoFueraDeEmpresa();

    const estadosCorregibles = new Set<EstadoTarea>([
      EstadoTarea.APROBADA,
      EstadoTarea.NO_COMPLETADA,
      EstadoTarea.RECHAZADA,
    ]);
    if (!estadosCorregibles.has(tarea.estado)) {
      throw new Error(
        `No se puede corregir el cierre de una tarea en estado ${tarea.estado}.`,
      );
    }

    const actuales = tarea.evidencias ?? [];
    const eliminarSet = new Set(dto.evidenciasEliminar);
    const restantes = actuales.filter((url) => !eliminarSet.has(url));

    // Subir evidencias nuevas a Drive: mismo patrón que el cierre directo.
    let urlsNuevas: string[] = [];
    try {
      urlsNuevas = await subirEvidenciasConMarca(
        { files: files ?? [], capturas: dto.evidenciasCaptura, conjunto: tarea.conjunto },
        (f, indice) =>
          uploadEvidenciaToDrive({
            filePath: f.path,
            fileName: buildEvidenciaFileName({
              subidoPor: actor.nombre ?? actor.id,
              rol: actor.rol,
              fecha: new Date(),
              originalName: f.originalname,
              indice,
            }),
            mimeType: f.mimetype,
            conjuntoNit: tarea.conjunto?.nit ?? tarea.conjuntoId ?? "SIN_CONJUNTO",
            conjuntoNombre: tarea.conjunto?.nombre ?? undefined,
            fecha: new Date(),
          }),
      );
    } finally {
      for (const f of files ?? []) {
        try {
          if (fs.existsSync(f.path)) fs.unlinkSync(f.path);
        } catch {}
      }
    }

    const evidenciasFinal = Array.from(
      new Set(
        [...restantes, ...urlsNuevas]
          .map((x) => x.trim())
          .filter((x) => x.length > 0),
      ),
    );

    const insumosAntes = (tarea.insumosUsados as unknown) ?? null;
    const insumosNuevos = dto.insumosUsados; // undefined => no se toca el consumo

    const tareaActualizada = await prisma.$transaction(async (tx) => {
      if (insumosNuevos !== undefined) {
        if (!tarea.conjuntoId) {
          throw new Error(
            "La tarea no tiene conjunto asignado, no puedo ajustar el inventario.",
          );
        }

        const inventario = await tx.inventario.findUnique({
          where: { conjuntoId: tarea.conjuntoId },
          select: { id: true },
        });
        if (!inventario) {
          throw new Error("No existe inventario para este conjunto.");
        }

        // Se conserva la fecha del cierre original: los informes filtran el
        // consumo por rango de fechas y una corrección no debe "mover" la
        // tarea al informe del mes en que se corrige.
        const fechaConsumo = tarea.fechaFinalizarTarea ?? tarea.fechaFin;

        // 1) Revertir el consumo que dejó el cierre original (agrupado por
        // insumo, por si hubiera varias filas para el mismo insumo).
        const consumosPrevios = await tx.consumoInsumo.findMany({
          where: { tareaId, tipo: TipoMovimientoInsumo.SALIDA },
          select: { id: true, insumoId: true, cantidad: true },
        });

        const reversionPorInsumo = new Map<number, Prisma.Decimal>();
        for (const c of consumosPrevios) {
          const previo = reversionPorInsumo.get(c.insumoId) ?? new Prisma.Decimal(0);
          reversionPorInsumo.set(c.insumoId, previo.plus(c.cantidad));
        }

        for (const [insumoId, cantidad] of reversionPorInsumo) {
          await tx.inventarioInsumo.updateMany({
            where: { inventarioId: inventario.id, insumoId },
            data: { cantidad: { increment: cantidad } },
          });
        }

        if (consumosPrevios.length > 0) {
          await tx.consumoInsumo.deleteMany({
            where: { id: { in: consumosPrevios.map((c) => c.id) } },
          });
        }

        // 2) Aplicar la lista corregida (mismo patrón de descuento del cierre).
        for (const item of insumosNuevos) {
          const invItem = await tx.inventarioInsumo.findUnique({
            where: {
              inventarioId_insumoId: {
                inventarioId: inventario.id,
                insumoId: item.insumoId,
              },
            },
            select: { id: true, cantidad: true },
          });

          if (!invItem) {
            throw new Error(
              `El insumo ${item.insumoId} no existe en inventario del conjunto.`,
            );
          }

          const actual = invItem.cantidad;
          const usar = new Prisma.Decimal(item.cantidad);
          if (usar.lte(0)) continue;
          if (actual.lt(usar)) {
            throw new Error(
              `Stock insuficiente para insumo ${item.insumoId}. Stock=${actual.toString()} / Usar=${usar.toString()}`,
            );
          }

          await tx.inventarioInsumo.update({
            where: { id: invItem.id },
            data: { cantidad: actual.minus(usar) },
          });

          await tx.consumoInsumo.create({
            data: {
              inventario: { connect: { id: inventario.id } },
              insumo: { connect: { id: item.insumoId } },
              tipo: TipoMovimientoInsumo.SALIDA,
              tarea: { connect: { id: tareaId } },
              cantidad: usar,
              fecha: fechaConsumo,
              observacion: `Corrección de cierre de tarea #${tareaId} por ${actor.rol} ${actor.id}: ${dto.motivo}`,
              registradoPorId: actor.id,
            },
          });
        }
      }

      const actualizada = await tx.tarea.update({
        where: { id: tareaId },
        data: {
          evidencias: evidenciasFinal,
          insumosUsados:
            insumosNuevos !== undefined ? (insumosNuevos as any) : undefined,
          observaciones: dto.observaciones ?? undefined,
        },
        select: tareaPublicSelect,
      });

      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.TAREA,
        entidad: EntidadAuditoria.TAREA,
        entidadId: tareaId,
        accion: AccionAuditoria.CORREGIR_CIERRE,
        conjuntoId: tarea.conjuntoId,
        empresaId,
        actor,
        descripcion: dto.motivo,
        datosAntes: { evidencias: actuales, insumosUsados: insumosAntes },
        datosDespues: {
          evidencias: evidenciasFinal,
          insumosUsados: insumosNuevos ?? insumosAntes,
        },
      });

      return actualizada;
    });

    // Las evidencias quitadas tambien se borran de Drive. Va despues de la
    // transaccion: si Drive falla, la tarea ya quedo bien y solo se avisa en
    // el log (el archivo huerfano no afecta al informe).
    const quitadas = actuales.filter(
      (url) => eliminarSet.has(url) && !evidenciasFinal.includes(url.trim()),
    );
    await TareaService.borrarEvidenciasDeDrive(prisma, tareaId, quitadas);

    return toTareaPublica(tareaActualizada);
  }

  /**
   * Borra de Drive las evidencias que se quitaron de una tarea. Solo toca
   * archivos que estaban en esa tarea (nunca ids arbitrarios del cliente) y
   * conserva los que otra tarea siga usando.
   */
  private static async borrarEvidenciasDeDrive(
    prisma: PrismaClient,
    tareaId: number,
    urls: string[],
  ) {
    for (const url of urls) {
      const fileId = extraerDriveId(url);
      if (!fileId) continue;
      try {
        const otrasTareas = await prisma.tarea.count({
          where: { id: { not: tareaId }, evidencias: { has: url } },
        });
        if (otrasTareas > 0) continue;
        await eliminarEvidenciaDeDrive(fileId);
      } catch (err) {
        console.error(
          `[corregir-cierre] no se pudo borrar de Drive la evidencia ${fileId} (tarea ${tareaId}):`,
          err instanceof Error ? err.message : err,
        );
      }
    }
  }

  /* =====================================================
   *  A PARTIR DE AQUÍ, DEJA TUS MÉTODOS EXISTENTES IGUAL:
   *  agregarEvidencia, iniciarTarea, marcarComoCompletadaConInsumos,
   *  marcarNoCompletada, aprobarTarea, rechazarTarea, resumen, etc.
   * ===================================================== */
}
