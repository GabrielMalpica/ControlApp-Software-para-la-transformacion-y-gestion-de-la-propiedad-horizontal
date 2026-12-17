// src/services/piscinas/TomaParametrosService.ts
//
// Toma de parámetros ligada a las tareas de piscina (docs/piscinas.md,
// "Toma de parámetros en las tareas"):
//  - una tarea con el check "Requiere toma de parámetros" pide, al cerrarla,
//    los parámetros de cada piscina de su lugar (la del área o todas las de la
//    zona) y la bitácora del día (Res. 234 de 2026, art. 16);
//  - el cierre se valida ANTES de cerrar (si la toma está mal, no se cierra
//    nada) y se registra DESPUÉS, con un identificador fijo por cierre y
//    piscina: un reintento no duplica la medición;
//  - un cierre que llega sin toma (APK viejo, cola sin señal) no se rechaza:
//    la tarea queda como "toma faltante" para que el gerente la complete;
//  - el gerente, el jefe o el supervisor registran después lo olvidado
//    (toma tardía: fecha pasada hasta 45 días, quién midió y por qué).
import { EstadoTarea, Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";

import { errorAplicacion } from "../../aplicacion/contexto";
import type { ActorModulo } from "../../controller/actorModulo";
import { TomaCierreDTO, TomaTardiaDTO, TomasPendientesDTO, type TomaPiscinaDTO } from "../../model/Piscinas";
import { alcanceTareasPorRol } from "../TareaServices";
import { SupervisorService } from "../SupervisorServices";
import { MotorPiscinasService } from "./MotorPiscinasService";
import { anotarTomaParametros } from "./tomaParametros";
import type { PiscinaDeTarea } from "./lugares";

/** Igual que cierres y mediciones sin señal. */
const ANTIGUEDAD_MAXIMA_MS = 45 * 86_400_000;
const MARGEN_FUTURO_MS = 10 * 60_000;
const MAX_PENDIENTES = 500;

/** Estados en que la tarea se hizo (debe tener su toma). */
export const ESTADOS_TAREA_HECHA = [EstadoTarea.COMPLETADA, EstadoTarea.APROBADA, EstadoTarea.PENDIENTE_APROBACION] as const;
/** Estados en que la tarea todavía no se cierra. */
const ESTADOS_TAREA_SIN_CERRAR = [EstadoTarea.ASIGNADA, EstadoTarea.EN_PROCESO, EstadoTarea.PENDIENTE_REPROGRAMACION] as const;

/** Roles que registran tomas tardías (completan lo olvidado). */
const ROLES_TOMA_TARDIA = new Set(["gerente", "jefe_operaciones", "supervisor"]);

type TomaPiscina = z.infer<typeof TomaPiscinaDTO>;

export type TomaRegistrada = {
  piscinaId: number;
  medicionId: number | null;
  duplicada: boolean;
  alertasAbiertas: number;
  recomendaciones: string[];
};

export type ResultadoTomaCierre =
  | { registrada: true; tomas: TomaRegistrada[] }
  | { registrada: false; faltante: true; mensaje: string };

const tareaSelect = {
  id: true,
  descripcion: true,
  estado: true,
  borrador: true,
  fechaInicio: true,
  fechaFin: true,
  fechaFinalizarTarea: true,
  elementoId: true,
  definicionId: true,
  requiereTomaParametros: true,
  conjuntoId: true,
  supervisorId: true,
  evidencias: true,
  conjunto: { select: { nit: true, nombre: true } },
  ubicacion: { select: { nombre: true } },
  elemento: { select: { nombre: true } },
  operarios: { select: { id: true, usuario: { select: { nombre: true } } } },
} satisfies Prisma.TareaSelect;

type TareaToma = Prisma.TareaGetPayload<{ select: typeof tareaSelect }> & {
  requiereTomaParametros: boolean;
  piscinasToma: PiscinaDeTarea[];
};

function rolCierre(rol: string): "SUPERVISOR" | "GERENTE" | "JEFE_OPERACIONES" {
  if (rol === "gerente") return "GERENTE";
  if (rol === "jefe_operaciones") return "JEFE_OPERACIONES";
  return "SUPERVISOR";
}

/** El campo `tomaParametros` del multipart (texto JSON) o un arreglo ya armado. */
export function leerTomaCierre(raw: unknown): TomaPiscina[] | null {
  if (raw === undefined || raw === null || raw === "") return null;
  let valor: unknown = raw;
  if (typeof raw === "string") {
    try {
      valor = JSON.parse(raw);
    } catch {
      throw errorAplicacion(400, "La toma de parámetros llegó dañada. Vuelve a llenarla.", "TOMA_INVALIDA");
    }
  }
  const r = TomaCierreDTO.safeParse(valor);
  if (!r.success) {
    const mensaje = r.error.issues[0]?.message ?? "Revisa la toma de parámetros.";
    throw errorAplicacion(400, mensaje, "TOMA_INVALIDA");
  }
  return r.data;
}

export class TomaParametrosService {
  private motor: MotorPiscinasService;

  constructor(private prisma: PrismaClient) {
    this.motor = new MotorPiscinasService(prisma);
  }

  /** La tarea dentro del alcance de lectura del actor, con su check y sus piscinas. */
  private async tareaVisible(actor: ActorModulo, tareaId: number): Promise<TareaToma> {
    const tarea = await this.prisma.tarea.findFirst({
      where: { AND: [{ id: tareaId }, alcanceTareasPorRol({ id: actor.id, rol: actor.rol }, actor.empresaId)] },
      select: tareaSelect,
    });
    if (!tarea) throw errorAplicacion(404, "Tarea no encontrada", "NO_ENCONTRADO");
    const [anotada] = await anotarTomaParametros(this.prisma, [tarea]);
    return anotada;
  }

  /** Lo que la app necesita para la toma de esta tarea (una ficha por piscina). */
  async formularioTarea(actor: ActorModulo, tareaId: number) {
    const tarea = await this.tareaVisible(actor, tareaId);
    if (!tarea.requiereTomaParametros) {
      throw errorAplicacion(409, "Esta tarea no pide toma de parámetros.", "TAREA_SIN_TOMA");
    }
    const registradas = await this.medicionesDeTarea(tarea.id);
    const piscinas: Array<Awaited<ReturnType<MotorPiscinasService["formularioMedicion"]>> & { yaRegistrada: boolean }> = [];
    for (const p of tarea.piscinasToma) {
      const formulario = await this.motor.formularioMedicion({ ...actor }, p.id).catch(() => null);
      if (!formulario) continue;
      piscinas.push({ ...formulario, yaRegistrada: registradas.has(p.id) });
    }
    return {
      tarea: {
        id: tarea.id,
        descripcion: tarea.descripcion,
        estado: tarea.estado,
        fechaInicio: tarea.fechaInicio,
        fechaFin: tarea.fechaFin,
        conjunto: tarea.conjunto,
        lugar: [tarea.ubicacion?.nombre, tarea.elemento?.nombre].filter(Boolean).join(" › "),
      },
      piscinas,
    };
  }

  /**
   * Registra la toma que llegó con el cierre de la tarea, DESPUÉS de cerrarla.
   * Nunca deshace ni bloquea el cierre (la cola sin señal no debe trabarse):
   * si la toma no llegó o algo falla, la tarea queda con la toma faltante y
   * el gerente la completa. Devuelve null si la tarea no pide toma.
   */
  async registrarDesdeCierre(
    actor: ActorModulo,
    tareaId: number,
    raw: unknown,
    opciones: {
      accion?: string | null;
      /** Identificador estable del cierre (la cola de la app) para no duplicar. */
      clienteCierreId?: string | null;
    } = {},
  ): Promise<ResultadoTomaCierre | null> {
    if ((opciones.accion ?? "COMPLETADA") !== "COMPLETADA") return null;
    try {
      const tarea = await this.tareaVisible(actor, tareaId);
      if (!tarea.requiereTomaParametros) return null;
      const tomas = leerTomaCierre(raw);
      if (!tomas) {
        return {
          registrada: false,
          faltante: true,
          mensaje: "La tarea pedía la toma de parámetros y no llegó. Queda pendiente para registrarla después.",
        };
      }
      const permitidas = new Set(tarea.piscinasToma.map((p) => p.id));
      if (tomas.some((t) => !permitidas.has(t.piscinaId))) {
        throw errorAplicacion(400, "Una de las piscinas de la toma no corresponde al lugar de esta tarea.", "PISCINA_FUERA_DE_TAREA");
      }
      await this.validarParametros(actor.empresaId, tomas);

      const fechaHora = tarea.fechaFinalizarTarea ?? new Date();
      const base = opciones.clienteCierreId
        ? `cierre-${opciones.clienteCierreId}`
        : `cierre-t${tareaId}-${fechaHora.getTime()}`;
      const resultado: TomaRegistrada[] = [];
      for (const t of tomas) {
        const r = await this.motor.registrarMedicion(
          actor,
          {
            piscinaId: t.piscinaId,
            resultados: t.resultados,
            operacion: t.operacion ?? null,
            metodo: t.metodo,
            equipo: t.equipo,
            observaciones: t.observaciones,
            // La hora es la del cierre (ya resuelta si se cerró sin señal).
            fechaHora,
            clienteMedicionId: `${base}-${t.piscinaId}`.slice(0, 100),
          } as Parameters<MotorPiscinasService["registrarMedicion"]>[1],
          [],
          { tareaId, evidenciasExistentes: tarea.evidencias ?? [], alcanceVerificado: true },
        );
        resultado.push(resumenToma(t.piscinaId, r));
      }
      return { registrada: true, tomas: resultado };
    } catch (err) {
      console.error(`[toma-parametros] tarea #${tareaId}: no se registró la toma del cierre`, err);
      const status = (err as { status?: number })?.status;
      const mensaje =
        err instanceof Error && typeof status === "number" && status < 500
          ? `La tarea se cerró, pero la toma no se guardó: ${err.message}`
          : "La tarea se cerró, pero la toma de parámetros no se pudo guardar. Queda pendiente para registrarla después.";
      return { registrada: false, faltante: true, mensaje };
    }
  }

  /** Tareas marcadas sin su toma: cerradas sin medición o vencidas sin cerrar. */
  async tomasPendientes(actor: ActorModulo, query: unknown) {
    const f = TomasPendientesDTO.parse(query ?? {});
    const ahora = new Date();
    const desde = f.desde ?? new Date(ahora.getTime() - ANTIGUEDAD_MAXIMA_MS);
    const hasta = f.hasta && f.hasta < ahora ? f.hasta : ahora;

    const tareas = await this.prisma.tarea.findMany({
      where: {
        AND: [
          alcanceTareasPorRol({ id: actor.id, rol: actor.rol }, actor.empresaId),
          { requiereTomaParametros: true, borrador: false },
          f.conjuntoId ? { conjuntoId: f.conjuntoId } : {},
          {
            OR: [
              { estado: { in: [...ESTADOS_TAREA_HECHA] }, fechaInicio: { gte: desde, lte: hasta } },
              { estado: { in: [...ESTADOS_TAREA_SIN_CERRAR] }, fechaFin: { gte: desde, lt: ahora } },
            ],
          },
        ],
      },
      select: tareaSelect,
      orderBy: [{ fechaInicio: "desc" }, { id: "desc" }],
      take: MAX_PENDIENTES,
    });
    const anotadas = await anotarTomaParametros(this.prisma, tareas);
    const registradas = await this.medicionesPorTarea(anotadas.map((t) => t.id));

    const pendientes: Array<Record<string, unknown>> = [];
    for (const t of anotadas) {
      const hechas = registradas.get(t.id) ?? new Set<number>();
      const faltantes = t.piscinasToma.filter((p) => !hechas.has(p.id) && (!f.piscinaId || p.id === f.piscinaId));
      if (faltantes.length === 0) continue;
      const cerrada = (ESTADOS_TAREA_HECHA as readonly EstadoTarea[]).includes(t.estado);
      pendientes.push({
        tareaId: t.id,
        descripcion: t.descripcion,
        estado: t.estado,
        motivo: cerrada ? ("CERRADA_SIN_TOMA" as const) : ("VENCIDA_SIN_CERRAR" as const),
        fechaInicio: t.fechaInicio,
        fechaFin: t.fechaFin,
        fechaCierre: t.fechaFinalizarTarea,
        conjunto: t.conjunto,
        lugar: [t.ubicacion?.nombre, t.elemento?.nombre].filter(Boolean).join(" › "),
        operarios: t.operarios.map((o) => ({ id: o.id, nombre: o.usuario?.nombre ?? null })),
        piscinasFaltantes: faltantes,
        tomasRegistradas: hechas.size,
      });
    }
    return { desde, hasta, total: pendientes.length, pendientes };
  }

  /** El gerente (o jefe o supervisor) completa una toma olvidada. */
  async registrarTomaTardia(actor: ActorModulo, payload: unknown) {
    if (!ROLES_TOMA_TARDIA.has(actor.rol)) {
      throw errorAplicacion(403, "Solo el gerente, el jefe de operaciones o el supervisor registran tomas atrasadas.", "SIN_PERMISO");
    }
    const dto = TomaTardiaDTO.parse(payload);
    const ahora = Date.now();
    if (dto.fechaHora.getTime() > ahora + MARGEN_FUTURO_MS) {
      throw errorAplicacion(400, "La fecha de la toma no puede estar en el futuro.", "FECHA_FUTURA");
    }
    if (ahora - dto.fechaHora.getTime() > ANTIGUEDAD_MAXIMA_MS) {
      throw errorAplicacion(400, "Solo se pueden registrar tomas de los últimos 45 días.", "FECHA_MEDICION_ANTIGUA");
    }

    let tarea: TareaToma | null = null;
    if (dto.tareaId) {
      tarea = await this.tareaVisible(actor, dto.tareaId);
      if (!tarea.requiereTomaParametros) {
        throw errorAplicacion(409, "Esta tarea no pide toma de parámetros.", "TAREA_SIN_TOMA");
      }
      if (!tarea.piscinasToma.some((p) => p.id === dto.piscinaId)) {
        throw errorAplicacion(400, "Esa piscina no corresponde al lugar de la tarea.", "PISCINA_FUERA_DE_TAREA");
      }
      const ya = await this.prisma.medicionPiscina.findFirst({
        where: { tareaId: tarea.id, piscinaId: dto.piscinaId, anulada: false },
        select: { id: true },
      });
      if (ya) {
        throw errorAplicacion(409, "Esta tarea ya tiene la toma de esa piscina. Si está mal, anúlela y registre otra.", "TOMA_YA_REGISTRADA");
      }
    }
    if (dto.medidaPorId) await this.exigirPersonaDeEmpresa(actor.empresaId, dto.medidaPorId);
    await this.validarParametros(actor.empresaId, [dto]);

    const cierraTarea =
      tarea !== null &&
      dto.cerrarTarea === true &&
      (ESTADOS_TAREA_SIN_CERRAR as readonly EstadoTarea[]).includes(tarea.estado);
    const insumosUsados = dto.insumosUsados ?? [];
    if (insumosUsados.length > 0) {
      // Salen del inventario con el cierre: sin cerrar la tarea aquí no hay
      // dónde anotarlos, y en una ya cerrada se contarían dos veces.
      if (!tarea || !cierraTarea) {
        throw errorAplicacion(
          409,
          "Los químicos usados se registran al cerrar la tarea. Si ya está cerrada, corrígelos en el cierre de la tarea.",
          "INSUMOS_EN_CIERRE",
        );
      }
      await this.exigirExistencias(tarea.conjuntoId, insumosUsados);
    }

    // Primero se cierra la tarea (si se pidió): si luego fallara el registro,
    // queda como "cerrada sin toma" en las pendientes y se puede repetir.
    let tareaCerrada = false;
    if (tarea && cierraTarea) {
      // Se cierra como la cerraría quien registra (mismas reglas de inventario y estado).
      await new SupervisorService(this.prisma, actor.id, rolCierre(actor.rol)).cerrarTareaConEvidencias(
        tarea.id,
        {
          accion: "COMPLETADA",
          observaciones: `Cerrada al registrar la toma de parámetros después: ${dto.motivoTardia}`,
          fechaFinalizarTarea: dto.fechaHora.toISOString(),
          ...(insumosUsados.length > 0 ? { insumosUsados: JSON.stringify(insumosUsados) } : {}),
        },
        [],
      );
      tareaCerrada = true;
    }

    const r = await this.motor.registrarMedicion(
      actor,
      {
        piscinaId: dto.piscinaId,
        resultados: dto.resultados,
        operacion: dto.operacion ?? null,
        metodo: dto.metodo,
        equipo: dto.equipo,
        observaciones: dto.observaciones,
        fechaHora: dto.fechaHora,
      } as Parameters<MotorPiscinasService["registrarMedicion"]>[1],
      [],
      {
        tareaId: tarea?.id ?? null,
        tardia: true,
        motivoTardia: dto.motivoTardia,
        medidaPorId: dto.medidaPorId ?? null,
        alcanceVerificado: tarea !== null,
      },
    );

    return { ...r, tareaCerrada };
  }

  /* ------------------------------ internos ------------------------------ */

  /** Los parámetros deben ser de la empresa y estar activos (antes de cerrar). */
  private async validarParametros(empresaId: string, tomas: Array<{ resultados: Array<{ parametroId: number }> }>) {
    const ids = [...new Set(tomas.flatMap((t) => t.resultados.map((r) => r.parametroId)))];
    const validos = await this.prisma.parametroAgua.count({ where: { id: { in: ids }, empresaId, activo: true } });
    if (validos !== ids.length) {
      throw errorAplicacion(400, "Uno de los parámetros de la toma ya no existe o está inactivo. Actualiza el formulario.", "PARAMETRO_INVALIDO");
    }
  }

  /** Antes de cerrar: el químico está en el inventario del conjunto y alcanza. */
  private async exigirExistencias(conjuntoId: string | null, items: Array<{ insumoId: number; cantidad: number }>) {
    const filas = conjuntoId
      ? await this.prisma.inventarioInsumo.findMany({
          where: { inventario: { conjuntoId }, insumoId: { in: items.map((i) => i.insumoId) } },
          select: { insumoId: true, cantidad: true, insumo: { select: { nombre: true, unidad: true } } },
        })
      : [];
    const porInsumo = new Map(filas.map((f) => [f.insumoId, f]));
    for (const item of items) {
      const fila = porInsumo.get(item.insumoId);
      if (!fila) {
        throw errorAplicacion(
          409,
          "Uno de los insumos no está en el inventario de este conjunto. Ingrésalo primero.",
          "INSUMO_NO_EN_INVENTARIO",
        );
      }
      if (fila.cantidad.lt(item.cantidad)) {
        throw errorAplicacion(
          409,
          `No alcanza ${fila.insumo.nombre}: hay ${fila.cantidad.toString()} ${fila.insumo.unidad} y se pidieron ${item.cantidad}.`,
          "STOCK_INSUFICIENTE",
        );
      }
    }
  }

  private async exigirPersonaDeEmpresa(empresaId: string, usuarioId: string) {
    const [operario, supervisor] = await Promise.all([
      this.prisma.operario.findFirst({ where: { id: usuarioId, empresaId }, select: { id: true } }),
      this.prisma.supervisor.findFirst({ where: { id: usuarioId, empresaId }, select: { id: true } }),
    ]);
    if (!operario && !supervisor) {
      throw errorAplicacion(404, "La persona que midió no es un operario ni un supervisor de la empresa.", "PERSONA_NO_ENCONTRADA");
    }
  }

  private async medicionesDeTarea(tareaId: number): Promise<Set<number>> {
    return (await this.medicionesPorTarea([tareaId])).get(tareaId) ?? new Set();
  }

  private async medicionesPorTarea(tareaIds: number[]): Promise<Map<number, Set<number>>> {
    const mapa = new Map<number, Set<number>>();
    if (tareaIds.length === 0) return mapa;
    const filas = await this.prisma.medicionPiscina.findMany({
      where: { tareaId: { in: tareaIds }, anulada: false },
      select: { tareaId: true, piscinaId: true },
    });
    for (const f of filas) {
      if (f.tareaId == null) continue;
      const set = mapa.get(f.tareaId) ?? new Set<number>();
      set.add(f.piscinaId);
      mapa.set(f.tareaId, set);
    }
    return mapa;
  }
}

function resumenToma(piscinaId: number, r: unknown): TomaRegistrada {
  const x = r as {
    medicion?: { id: number };
    duplicada?: boolean;
    alertasAbiertas?: unknown[];
    recomendaciones?: string[];
  };
  return {
    piscinaId,
    medicionId: x.medicion?.id ?? null,
    duplicada: x.duplicada === true,
    alertasAbiertas: x.alertasAbiertas?.length ?? 0,
    recomendaciones: x.recomendaciones ?? [],
  };
}
