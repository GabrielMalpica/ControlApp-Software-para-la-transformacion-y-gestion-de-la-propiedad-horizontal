// src/aplicacion/conjuntosLote.ts
//
// Conjuntos YA creados, por lote de acciones (motor de accionesLote.ts): datos
// y contrato, horarios, punto del mapa, lugares (agregar y renombrar, nunca
// borrar), operarios del conjunto, plazas, preventivas e inactivación. Todo
// con los services de la app dentro de una transacción: la previsualización
// la deshace y confirmar es todo o nada. Así un ajuste al conjunto (la
// "Oficina de administración" que faltó, el horario de 42 h) no obliga a
// borrarlo y recrearlo.
import { DiaSemana, EstadoTarea, TipoFuncion, TipoServicio, type PrismaClient } from "@prisma/client";
import { z } from "zod";

import { AccionAuditoria, EntidadAuditoria, ModuloAuditoria } from "../model/Auditoria";
import { CrearNecesidadDTO } from "../model/ConjuntoNecesidad";
import { AuditoriaService } from "../services/AuditoriaService";
import { ConjuntoNecesidadService } from "../services/ConjuntoNecesidadService";
import { EstructuraConjuntoService } from "../services/EstructuraConjuntoService";
import { GerenteService } from "../services/GerenteServices";

import {
  aliasDeLote,
  camposDe,
  ejecutarAcciones,
  idOAlias,
  previsualizarAcciones,
  type AccionDeLote,
  type CatalogoAcciones,
  type ContextoLoteAcciones,
} from "./accionesLote";
import { actorAuditoria, errorAplicacion, noEncontrado, type ContextoAccion } from "./contexto";
import { listaCorta } from "./lotes";
import { conjuntoAccesible, operarioDeEmpresa } from "./politicas";
import {
  NuevaPreventivaMcpDTO,
  PERMISO_PREVENTIVAS,
  PREVENTIVAS_POR_CONJUNTO_SIN_APROBACION,
  procesarPreventivas,
  type PreventivaLote,
} from "./preventivas";

const QUE = "Conjuntos";
const GESTIONAR = ["conjuntos.gestionar"];

const ESTADOS_PENDIENTES = [EstadoTarea.ASIGNADA, EstadoTarea.PENDIENTE_REPROGRAMACION, EstadoTarea.EN_PROCESO];

/* --------------------------------- esquemas --------------------------------- */

const accion = <T extends string>(nombre: T) => ({ accion: z.literal(nombre), alias: aliasDeLote });
const conjunto = { conjuntoId: z.string().trim().min(1).max(40).describe("NIT del conjunto (listar_conjuntos).") };
const fechaYmd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato AAAA-MM-DD");
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora HH:mm (24 h)");
const nombreLugar = z.string().trim().min(1).max(80);
const operarioId = z.string().trim().min(1).max(40);

const HorarioMcp = z
  .object({
    dia: z.nativeEnum(DiaSemana),
    horaApertura: hora,
    horaCierre: hora,
    descansoInicio: hora.optional(),
    descansoFin: hora.optional(),
  })
  .strict();

const LugaresMcp = z
  .array(
    z
      .object({
        nombre: nombreLugar.describe("Ubicación (p. ej. \"Oficina de administración\")."),
        zonas: z
          .array(
            z
              .object({
                nombre: nombreLugar.describe("Zona dentro de la ubicación."),
                areas: z.array(nombreLugar).max(60).default([]).describe("Áreas dentro de la zona."),
              })
              .strict(),
          )
          .max(60)
          .default([]),
      })
      .strict(),
  )
  .min(1)
  .max(80);

const camposPlaza = camposDe(CrearNecesidadDTO, "orden", "operarioId");

/** Filas de preventivas de UN conjunto (el conjunto va en la acción). */
const { conjuntoId: _c, operarioRefs: _o, supervisorRef: _s, plazaIds: _p, ...camposPreventiva } = NuevaPreventivaMcpDTO.shape;
const FilaPreventivaMcp = z
  .object({
    ...camposPreventiva,
    operariosIds: z.array(operarioId).max(10).optional(),
    plazaIds: z.array(idOAlias).max(10).optional().describe("Plazas del conjunto (id o @alias de crear_plaza)."),
    supervisorId: z.string().trim().min(1).max(40).nullable().optional(),
  })
  .strict();

export const ESQUEMAS_CONJUNTOS = [
  z
    .object({
      ...accion("editar_datos"),
      ...conjunto,
      nombre: z.string().trim().min(2).max(120).optional(),
      direccion: z.string().trim().min(3).max(200).optional(),
      correo: z.string().trim().toLowerCase().email().optional(),
      servicios: z.array(z.nativeEnum(TipoServicio)).min(1).max(5).optional().describe("Reemplaza la lista de servicios."),
      consignasEspeciales: z.array(z.string().trim().min(1).max(500)).max(30).optional().describe("Reemplaza la lista."),
      valorAgregado: z.array(z.string().trim().min(1).max(500)).max(30).optional().describe("Reemplaza la lista."),
      fechaInicioContrato: fechaYmd.optional(),
      fechaFinContrato: fechaYmd.nullable().optional(),
    })
    .strict(),
  z
    .object({
      ...accion("fijar_horarios"),
      ...conjunto,
      horarios: z.array(HorarioMcp).min(1).max(7).describe("Reemplaza el horario de la semana (un día por fila)."),
    })
    .strict(),
  z
    .object({
      ...accion("fijar_ubicacion_mapa"),
      ...conjunto,
      enlaceMaps: z.string().trim().min(3).max(1000).optional().describe("Enlace de Google Maps del conjunto."),
      latitud: z.number().min(-90).max(90).optional(),
      longitud: z.number().min(-180).max(180).optional(),
      radioAsistenciaMetros: z.number().int().min(30).max(2000).optional().describe("Distancia máxima para marcar asistencia por QR."),
    })
    .strict(),
  z
    .object({
      ...accion("agregar_lugares"),
      ...conjunto,
      ubicaciones: LugaresMcp.describe("Ubicación → zonas → áreas. Lo que ya exista (mismo nombre) se reutiliza; nada se borra."),
    })
    .strict(),
  z
    .object({
      ...accion("renombrar_lugar"),
      ...conjunto,
      ubicacion: nombreLugar,
      zona: nombreLugar.optional().describe("Sin zona se renombra la ubicación."),
      area: nombreLugar.optional().describe("Con zona y área se renombra el área."),
      nuevoNombre: nombreLugar,
    })
    .strict(),
  z.object({ ...accion("vincular_operario"), ...conjunto, operarioId }).strict(),
  z.object({ ...accion("desvincular_operario"), ...conjunto, operarioId }).strict(),
  z
    .object({
      ...accion("crear_plaza"),
      ...conjunto,
      ...camposPlaza,
      roles: z.array(z.nativeEnum(TipoFuncion)).min(1).max(5).optional(),
      operarioId: operarioId.optional().describe("Titular de la plaza (opcional)."),
    })
    .strict(),
  z
    .object({
      ...accion("asignar_plaza"),
      ...conjunto,
      plazaId: idOAlias.describe("Plaza (consultar_plazas) o @alias de crear_plaza."),
      operarioId,
      reemplazar: z.boolean().default(false).describe("Si la plaza ya tiene titular, cambiarlo."),
    })
    .strict(),
  z
    .object({
      ...accion("liberar_plaza"),
      ...conjunto,
      plazaId: idOAlias,
      desvincularDelConjunto: z.boolean().default(false).describe("Además quita al titular del conjunto."),
    })
    .strict(),
  z
    .object({
      ...accion("crear_preventivas"),
      ...conjunto,
      preventivas: z.array(FilaPreventivaMcp).min(1).max(300),
    })
    .strict(),
  z
    .object({
      ...accion("inactivar_conjunto"),
      ...conjunto,
      fechaFinContrato: fechaYmd.optional().describe("Fin del contrato; sin fecha, hoy."),
    })
    .strict(),
  z.object({ ...accion("reactivar_conjunto"), ...conjunto }).strict(),
] as const;

/* --------------------------------- auxiliares -------------------------------- */

function gerente(lote: ContextoLoteAcciones) {
  return lote.servicio("gerente", (p) => new GerenteService(p, lote.ctx.empresaId, actorAuditoria(lote.ctx)));
}

function plazas(lote: ContextoLoteAcciones, nit: string) {
  return lote.servicio(`plazas:${nit}`, (p) => new ConjuntoNecesidadService(p, nit, actorAuditoria(lote.ctx)));
}

function conjuntoDe(lote: ContextoLoteAcciones, nit: string) {
  return conjuntoAccesible(lote.prisma, lote.ctx, nit);
}

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** "lunes 07:00–15:40 (descanso 12:00–13:00)", y el total de horas de la semana. */
export function describirHorarios(horarios: Array<z.infer<typeof HorarioMcp>>) {
  let total = 0;
  const partes = horarios.map((h) => {
    const descanso = h.descansoInicio && h.descansoFin ? minutos(h.descansoFin) - minutos(h.descansoInicio) : 0;
    total += minutos(h.horaCierre) - minutos(h.horaApertura) - descanso;
    const dia = h.dia.toLowerCase().replace("miercoles", "miércoles").replace("sabado", "sábado");
    return `${dia} ${h.horaApertura}–${h.horaCierre}${descanso ? ` (descanso ${h.descansoInicio}–${h.descansoFin})` : ""}`;
  });
  const horas = Math.round((total / 60) * 100) / 100;
  return { texto: partes.join("; "), horas };
}

async function plazaDelConjunto(lote: ContextoLoteAcciones, nit: string, plazaId: number) {
  const plaza = await lote.prisma.conjuntoNecesidadOperario.findFirst({
    where: { id: plazaId, conjuntoId: nit },
    select: { id: true, etiqueta: true, operarioId: true, activo: true },
  });
  if (!plaza) throw noEncontrado("Plaza no encontrada en ese conjunto.");
  return plaza;
}

function tareasPendientes(lote: ContextoLoteAcciones, where: Record<string, unknown>) {
  return lote.prisma.tarea.count({
    where: { ...where, borrador: false, estado: { in: ESTADOS_PENDIENTES }, fechaInicio: { gte: new Date(new Date().toDateString()) } },
  });
}

/* ---------------------------------- acciones ---------------------------------- */

const ACCIONES_BASE: CatalogoAcciones = {
  editar_datos: {
    titulo: "Editar datos del conjunto",
    permisos: GESTIONAR,
    ejecutar: async (lote, d) => {
      const { conjuntoId, servicios, ...resto } = d;
      const c = await conjuntoDe(lote, conjuntoId);
      const payload: Record<string, unknown> = { ...resto };
      if (servicios) payload.tipoServicio = servicios;
      if (!Object.keys(payload).length) throw errorAplicacion(400, "No trae ningún dato para cambiar.", "VALIDACION");
      await gerente(lote).editarConjunto(c.nit, payload);
      const cambios = Object.entries({ ...resto, ...(servicios ? { servicios } : {}) }).map(([k, v]) =>
        Array.isArray(v) ? `${k} (${v.length})` : `${k} = ${v ?? "sin fecha"}`,
      );
      return { conjuntoId: c.nit, descripcion: `Cambiar en ${c.nombre}: ${cambios.join(", ")}.` };
    },
  },
  fijar_horarios: {
    titulo: "Fijar horario del conjunto",
    permisos: GESTIONAR,
    ejecutar: async (lote, d) => {
      const c = await conjuntoDe(lote, d.conjuntoId);
      await gerente(lote).editarConjunto(c.nit, { horarios: d.horarios });
      const { texto, horas } = describirHorarios(d.horarios);
      return { conjuntoId: c.nit, descripcion: `Reemplazar el horario de ${c.nombre} (${horas} h a la semana): ${texto}.` };
    },
  },
  fijar_ubicacion_mapa: {
    titulo: "Fijar el punto del conjunto en el mapa",
    permisos: GESTIONAR,
    ejecutar: async (lote, d) => {
      const c = await conjuntoDe(lote, d.conjuntoId);
      const tieneCoordenadas = d.latitud !== undefined || d.longitud !== undefined;
      if (tieneCoordenadas && (d.latitud === undefined || d.longitud === undefined)) {
        throw errorAplicacion(400, "Indica latitud y longitud juntas.", "VALIDACION");
      }
      if (!d.enlaceMaps && !tieneCoordenadas && d.radioAsistenciaMetros === undefined) {
        throw errorAplicacion(400, "Indica el enlace de Google Maps, las coordenadas o el radio.", "VALIDACION");
      }
      const payload: Record<string, unknown> = {};
      // El servicio de la app acepta "lat,lng" en el mismo campo que el enlace.
      if (tieneCoordenadas) payload.ubicacionMapsUrl = `${d.latitud},${d.longitud}`;
      else if (d.enlaceMaps) payload.ubicacionMapsUrl = d.enlaceMaps;
      if (d.radioAsistenciaMetros !== undefined) payload.radioAsistenciaMetros = d.radioAsistenciaMetros;
      await gerente(lote).editarConjunto(c.nit, payload);
      const guardado = await lote.prisma.conjunto.findUnique({
        where: { nit: c.nit },
        select: { latitud: true, longitud: true, radioAsistenciaMetros: true },
      });
      const punto = guardado?.latitud != null ? `${guardado.latitud.toString()}, ${guardado.longitud?.toString()}` : "sin punto";
      return {
        conjuntoId: c.nit,
        descripcion: `Ubicar ${c.nombre} en el mapa en ${punto} (radio de ${guardado?.radioAsistenciaMetros ?? "—"} m para la asistencia por QR).`,
      };
    },
  },
  agregar_lugares: {
    titulo: "Agregar ubicaciones, zonas y áreas",
    permisos: ["conjuntos.gestionar", "mapa_areas.gestionar"],
    ejecutar: async (lote, d) => {
      const c = await conjuntoDe(lote, d.conjuntoId);
      const creados = await new EstructuraConjuntoService(lote.prisma, c.nit).completar(d.ubicaciones);
      const total = creados.ubicaciones.length + creados.zonas.length + creados.areas.length;
      const detalle = total
        ? [
            creados.ubicaciones.length ? `${creados.ubicaciones.length} ubicación(es) (${listaCorta(creados.ubicaciones)})` : null,
            creados.zonas.length ? `${creados.zonas.length} zona(s) (${listaCorta(creados.zonas)})` : null,
            creados.areas.length ? `${creados.areas.length} área(s) (${listaCorta(creados.areas)})` : null,
          ]
            .filter(Boolean)
            .join(", ")
        : "nada nuevo: todos esos lugares ya existían";
      return { conjuntoId: c.nit, descripcion: `Agregar a ${c.nombre}: ${detalle}.`, resultado: { creados } };
    },
  },
  renombrar_lugar: {
    titulo: "Renombrar un lugar",
    permisos: ["conjuntos.gestionar", "mapa_areas.gestionar"],
    ejecutar: async (lote, d) => {
      const c = await conjuntoDe(lote, d.conjuntoId);
      const r = await new EstructuraConjuntoService(lote.prisma, c.nit).renombrar(
        { ubicacion: d.ubicacion, zona: d.zona, area: d.area },
        d.nuevoNombre,
      );
      return { conjuntoId: c.nit, descripcion: `Renombrar en ${c.nombre} "${r.antes}" → "${r.despues}". Las tareas y preventivas de ese lugar lo siguen usando.` };
    },
  },
  vincular_operario: {
    titulo: "Vincular operario al conjunto",
    permisos: GESTIONAR,
    ejecutar: async (lote, d) => {
      const c = await conjuntoDe(lote, d.conjuntoId);
      const o = await operarioDeEmpresa(lote.prisma, lote.ctx, d.operarioId);
      if (o.conjuntos.some((x) => x.nit === c.nit)) {
        return { conjuntoId: c.nit, descripcion: `${o.usuario.nombre} ya trabaja en ${c.nombre}: no cambia nada.` };
      }
      await gerente(lote).asignarOperarioAConjunto({ conjuntoId: c.nit, operarioId: o.id });
      return { conjuntoId: c.nit, descripcion: `Vincular a ${o.usuario.nombre} a ${c.nombre} (sin plaza; para el cronograma por plaza usa crear_plaza o asignar_plaza).` };
    },
  },
  desvincular_operario: {
    titulo: "Quitar operario del conjunto",
    permisos: GESTIONAR,
    ejecutar: async (lote, d) => {
      const c = await conjuntoDe(lote, d.conjuntoId);
      const o = await operarioDeEmpresa(lote.prisma, lote.ctx, d.operarioId);
      if (!o.conjuntos.some((x) => x.nit === c.nit)) {
        throw errorAplicacion(409, `${o.usuario.nombre} no está vinculado a ${c.nombre}.`, "CONFLICTO");
      }
      const ocupadas = await lote.prisma.conjuntoNecesidadOperario.findMany({
        where: { conjuntoId: c.nit, operarioId: o.id, activo: true },
        select: { id: true, etiqueta: true },
        orderBy: { id: "asc" },
      });
      for (const plaza of ocupadas) await plazas(lote, c.nit).liberarOperario(plaza.id);
      await gerente(lote).quitarOperarioDeConjunto({ conjuntoId: c.nit, operarioId: o.id });
      const propias = await tareasPendientes(lote, { conjuntoId: c.nit, operarios: { some: { id: o.id } } });
      return {
        conjuntoId: c.nit,
        descripcion: `Quitar a ${o.usuario.nombre} de ${c.nombre}${
          ocupadas.length ? `, dejando vacante(s) ${ocupadas.map((p) => `"${p.etiqueta}"`).join(", ")}` : ""
        }.${propias ? ` Le quedan ${propias} tarea(s) pendiente(s) en ese conjunto asignadas a su nombre: reasígnalas en ControlApp.` : ""}`,
      };
    },
  },
  crear_plaza: {
    titulo: "Crear plaza",
    permisos: GESTIONAR,
    ejecutar: async (lote, d) => {
      const { conjuntoId, ...datos } = d;
      const c = await conjuntoDe(lote, conjuntoId);
      const titular = datos.operarioId ? await operarioDeEmpresa(lote.prisma, lote.ctx, datos.operarioId) : null;
      const plaza: any = await plazas(lote, c.nit).crear(datos);
      const roles: string[] = plaza?.roles ?? datos.roles ?? [];
      return {
        id: plaza.id,
        conjuntoId: c.nit,
        descripcion: `Crear la plaza "${datos.etiqueta}"${roles.length ? ` (${roles.join(", ")})` : ""} en ${c.nombre}${
          titular ? `, ocupada por ${titular.usuario.nombre}` : ", vacante"
        }${datos.horarioEspecial ? ", con horario propio" : ""}.`,
      };
    },
  },
  asignar_plaza: {
    titulo: "Asignar titular a una plaza",
    permisos: GESTIONAR,
    ejecutar: async (lote, d) => {
      const c = await conjuntoDe(lote, d.conjuntoId);
      const plaza = await plazaDelConjunto(lote, c.nit, d.plazaId);
      const o = await operarioDeEmpresa(lote.prisma, lote.ctx, d.operarioId);
      await plazas(lote, c.nit).asignarOperario(plaza.id, { operarioId: o.id, reemplazar: d.reemplazar });
      return {
        id: plaza.id,
        conjuntoId: c.nit,
        descripcion: `${o.usuario.nombre} queda como titular de "${plaza.etiqueta}" en ${c.nombre}; las actividades pendientes de la plaza pasan a su nombre.`,
      };
    },
  },
  liberar_plaza: {
    titulo: "Liberar plaza",
    permisos: GESTIONAR,
    ejecutar: async (lote, d) => {
      const c = await conjuntoDe(lote, d.conjuntoId);
      const plaza = await plazaDelConjunto(lote, c.nit, d.plazaId);
      if (!plaza.operarioId) throw errorAplicacion(409, `La plaza "${plaza.etiqueta}" ya está vacante.`, "CONFLICTO");
      const titular = await operarioDeEmpresa(lote.prisma, lote.ctx, plaza.operarioId);
      await plazas(lote, c.nit).liberarOperario(plaza.id);
      let quitado = false;
      if (d.desvincularDelConjunto) {
        const otras = await lote.prisma.conjuntoNecesidadOperario.count({
          where: { conjuntoId: c.nit, operarioId: titular.id, activo: true },
        });
        if (otras) throw errorAplicacion(409, `${titular.usuario.nombre} ocupa otra plaza en ${c.nombre}; libérala también.`, "CONFLICTO");
        await gerente(lote).quitarOperarioDeConjunto({ conjuntoId: c.nit, operarioId: titular.id });
        quitado = true;
      }
      return {
        id: plaza.id,
        conjuntoId: c.nit,
        descripcion: `La plaza "${plaza.etiqueta}" de ${c.nombre} queda vacante${
          quitado ? ` y ${titular.usuario.nombre} deja de estar vinculado al conjunto` : `; ${titular.usuario.nombre} sigue vinculado al conjunto`
        }.`,
      };
    },
  },
  crear_preventivas: {
    titulo: "Crear preventivas",
    permisos: [PERMISO_PREVENTIVAS],
    sensible: (d) => Array.isArray(d.preventivas) && d.preventivas.length > PREVENTIVAS_POR_CONJUNTO_SIN_APROBACION,
    ejecutar: async (lote, d) => {
      const c = await conjuntoDe(lote, d.conjuntoId);
      const filas: PreventivaLote[] = d.preventivas.map((p: any) => ({
        ...p,
        conjuntoId: c.nit,
        operariosIds: [...new Set<string>(p.operariosIds ?? [])],
        plazaIds: [...new Set<number>(p.plazaIds ?? [])],
        supervisorId: p.supervisorId ?? null,
      }));
      const tx = lote.prisma as any;
      const { errores, hechas } = await procesarPreventivas(lote.prisma, tx, lote.ctx, filas);
      if (errores.length) {
        const detalle = errores.slice(0, 8).map((e) => `preventiva ${e.fila}${e.etiqueta ? ` (${e.etiqueta})` : ""}: ${e.motivo}`);
        throw errorAplicacion(400, detalle.join(" / ") + (errores.length > 8 ? ` / y ${errores.length - 8} más` : ""), "VALIDACION");
      }
      const definiciones = hechas.reduce((n, h) => n + h.definiciones, 0);
      const lugares = [...new Set(hechas.map((h) => h.lugar.split(" / ")[0]))];
      return {
        conjuntoId: c.nit,
        descripcion: `Crear ${hechas.length} preventiva(s) en ${c.nombre} (${definiciones} definición(es) del cronograma) en ${listaCorta(lugares)}. Entran desde el próximo borrador del cronograma.`,
        resultado: { preventivas: hechas.length, definiciones },
      };
    },
  },
  inactivar_conjunto: {
    titulo: "Inactivar conjunto",
    permisos: GESTIONAR,
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const c = await conjuntoDe(lote, d.conjuntoId);
      if (!c.activo) throw errorAplicacion(409, `${c.nombre} ya está inactivo.`, "CONFLICTO");
      const fin = d.fechaFinContrato ?? new Date().toISOString().slice(0, 10);
      await gerente(lote).editarConjunto(c.nit, { activo: false, fechaFinContrato: fin });
      const [pendientes, operarios, ocupadas] = await Promise.all([
        tareasPendientes(lote, { conjuntoId: c.nit }),
        lote.prisma.operario.count({ where: { conjuntos: { some: { nit: c.nit } } } }),
        lote.prisma.conjuntoNecesidadOperario.count({ where: { conjuntoId: c.nit, activo: true, operarioId: { not: null } } }),
      ]);
      const avisos = [
        pendientes ? `${pendientes} tarea(s) pendiente(s)` : null,
        operarios ? `${operarios} operario(s) vinculado(s)` : null,
        ocupadas ? `${ocupadas} plaza(s) ocupada(s)` : null,
      ].filter(Boolean);
      return {
        conjuntoId: c.nit,
        descripcion: `Inactivar ${c.nombre} con fin de contrato el ${fin}.${
          avisos.length ? ` Siguen ahí ${avisos.join(", ")}: libéralos o reasígnalos (desvincular_operario, liberar_plaza).` : ""
        }`,
      };
    },
  },
  reactivar_conjunto: {
    titulo: "Reactivar conjunto",
    permisos: GESTIONAR,
    ejecutar: async (lote, d) => {
      const c = await conjuntoDe(lote, d.conjuntoId);
      if (c.activo) throw errorAplicacion(409, `${c.nombre} ya está activo.`, "CONFLICTO");
      await gerente(lote).editarConjunto(c.nit, { activo: true, fechaFinContrato: null });
      return { conjuntoId: c.nit, descripcion: `Reactivar ${c.nombre} (se borra la fecha de fin de contrato).` };
    },
  },
};

/**
 * Cada acción deja su evento de auditoría (con origen MCP si viene del
 * conector). Las preventivas ya los registran una por una.
 */
const CON_AUDITORIA_PROPIA = new Set(["crear_preventivas"]);

export const ACCIONES_CONJUNTOS: CatalogoAcciones = Object.fromEntries(
  Object.entries(ACCIONES_BASE).map(([nombre, definicion]) => [
    nombre,
    CON_AUDITORIA_PROPIA.has(nombre)
      ? definicion
      : {
          ...definicion,
          ejecutar: async (lote: ContextoLoteAcciones, datos: any) => {
            const hecho = await definicion.ejecutar(lote, datos);
            await new AuditoriaService(lote.prisma).registrar({
              modulo: ModuloAuditoria.OPERACION,
              entidad: EntidadAuditoria.CONJUNTO,
              entidadId: hecho.conjuntoId ?? String(datos.conjuntoId ?? ""),
              accion: AccionAuditoria.EDITAR,
              conjuntoId: hecho.conjuntoId ?? null,
              empresaId: lote.ctx.empresaId,
              actor: actorAuditoria(lote.ctx),
              descripcion: hecho.descripcion.slice(0, 500),
              metadataJson: { accion: nombre },
            });
            return hecho;
          },
        },
  ]),
);

export function previsualizarGestionConjuntos(prisma: PrismaClient, ctx: ContextoAccion, acciones: AccionDeLote[]) {
  return previsualizarAcciones(prisma, ctx, ACCIONES_CONJUNTOS, acciones, QUE);
}

export function ejecutarGestionConjuntos(prisma: PrismaClient, ctx: ContextoAccion, acciones: AccionDeLote[]) {
  return ejecutarAcciones(prisma, ctx, ACCIONES_CONJUNTOS, acciones, QUE);
}
