// src/aplicacion/cargaConjuntos.ts
//
// Carga de conjuntos completos por MCP: datos del conjunto, ubicaciones ->
// zonas -> areas, horarios, operarios nuevos o existentes y preventivas con
// sus recursos. Cada conjunto pasa por ConjuntoCargaMasivaService, el mismo
// de la plantilla de Excel (mismas validaciones y la misma forma de crear),
// con las filas armadas aqui. Todos los conjuntos del lote van en UNA
// transaccion: la previsualizacion la deshace y la confirmacion la guarda
// solo si todos pasan.
//
// Datos personales: los operarios nuevos solo llevan lo necesario para
// existir (sin salud, tallas, direccion ni contrasena). La cedula la escribe
// el gerente; nunca vuelve completa en resumenes ni errores.
import {
  DiaSemana,
  Frecuencia,
  JornadaLaboral,
  PatronJornada,
  TipoFuncion,
  TipoMaquinaria,
  TipoServicio,
  UnidadCalculo,
  type Prisma,
  type PrismaClient,
} from "@prisma/client";
import { z } from "zod";

import { AccionAuditoria, EntidadAuditoria, ModuloAuditoria } from "../model/Auditoria";
import { AuditoriaService } from "../services/AuditoriaService";
import type { HojasCargaConjunto } from "../services/ConjuntoCargaMasivaService";
import { GerenteService } from "../services/GerenteServices";
import { normalizedLocationKey } from "../utils/excelParsing";
import { actorAuditoria, type ContextoAccion } from "./contexto";
import {
  clienteDeLote,
  ejecutarEnTransaccion,
  errorDeLote,
  esErrorDeBase,
  listaCorta,
  motivoDeError,
  normalizarTexto,
  simularEnTransaccion,
  sinCedulas,
  type ErrorFila,
} from "./lotes";
import { CamposProgramacionMcp, motivoProgramacion } from "./preventivas";
import { asegurarPermiso } from "./politicas";

const fechaYmd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato AAAA-MM-DD");
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Formato HH:mm (24 horas)");
const nombreLugar = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((v) => !v.includes("|"), "No uses el carácter |");
const textoLista = z.string().trim().min(1).max(300);
const cedula = z.string().trim().regex(/^\d{5,15}$/, "La cédula debe tener solo dígitos (5 a 15)");

/* ---------------------------------- DTO ---------------------------------- */

const OperarioNuevoCargaDTO = z
  .object({
    cedula,
    nombre: z.string().trim().min(3).max(120),
    correo: z.string().trim().toLowerCase().email(),
    telefono: z.string().trim().regex(/^\d{7,15}$/, "El teléfono debe tener solo dígitos (7 a 15)"),
    fechaNacimiento: fechaYmd,
    fechaIngreso: fechaYmd,
    funciones: z.array(z.nativeEnum(TipoFuncion)).min(1).max(5),
    jornadaLaboral: z.nativeEnum(JornadaLaboral).optional(),
    patronJornada: z.nativeEnum(PatronJornada).optional().describe("Obligatorio con MEDIO_TIEMPO."),
    trabajaDomingo: z.boolean().default(false),
    diaDescanso: z.nativeEnum(DiaSemana).optional().describe("Obligatorio si trabaja domingo."),
    cursoAlturas: z.boolean().default(false),
    cursoSalvamentoAcuatico: z.boolean().default(false),
    examenIngreso: z.boolean().default(false),
  })
  .strict();

const InsumoCargaDTO = z
  .object({
    insumoId: z.number().int().positive().optional().describe("Id del catálogo de insumos de la empresa."),
    nombre: z.string().trim().min(1).max(120).optional().describe("Nombre en el catálogo, si no das insumoId."),
    unidad: z.string().trim().min(1).max(30).optional().describe("Unidad, si hay dos insumos con el mismo nombre."),
    consumoPorUnidad: z.number().positive().max(1_000_000),
  })
  .strict()
  .refine((v) => v.insumoId != null || !!v.nombre, "Indica insumoId o nombre")
  .refine((v) => !v.nombre?.includes("|"), "No uses el carácter |");

const PreventivaCargaDTO = z
  .object({
    ubicacion: nombreLugar,
    zona: nombreLugar,
    area: nombreLugar.describe("Área de la zona (la plantilla de carga trabaja a nivel de área)."),
    ...CamposProgramacionMcp,
    operarioCedulas: z
      .array(cedula)
      .max(10)
      .default([])
      .describe(
        "Cédulas de operarios NUEVOS de este conjunto (operariosNuevos) o de un conjunto anterior de este mismo lote (así un operario nuevo trabaja en varios conjuntos).",
      ),
    operarioRefs: z.array(z.string().max(200)).max(10).default([]).describe("Operarios existentes (op_...)."),
    supervisorRef: z.string().max(200).optional().describe("Supervisor (sup_...). Si falta, el del conjunto."),
    insumoPrincipal: InsumoCargaDTO.optional(),
    insumos: z.array(InsumoCargaDTO).max(10).default([]),
    maquinaria: z
      .array(z.object({ tipo: z.nativeEnum(TipoMaquinaria), cantidad: z.number().int().positive().max(50) }).strict())
      .max(10)
      .default([]),
    herramientas: z
      .array(
        z
          .object({
            nombre: z
              .string()
              .trim()
              .min(1)
              .max(120)
              .refine((v) => !v.includes("|"), "No uses el carácter |"),
            unidad: z.string().trim().max(30).optional(),
            cantidad: z.number().positive().max(1_000),
          })
          .strict(),
      )
      .max(10)
      .default([]),
  })
  .strict();

export const ConjuntoCompletoMcpDTO = z
  .object({
    nit: z.string().trim().min(3).max(30).regex(/^[0-9A-Za-z-]+$/, "Solo dígitos, letras y guion"),
    nombre: z.string().trim().min(2).max(120),
    direccion: z.string().trim().min(3).max(200),
    correo: z.string().trim().toLowerCase().email(),
    servicios: z.array(z.nativeEnum(TipoServicio)).min(1).max(5),
    fechaInicioContrato: fechaYmd.optional(),
    consignasEspeciales: z.array(textoLista).max(30).default([]),
    valorAgregado: z.array(textoLista).max(30).default([]),
    administradorRef: z.string().max(200).optional().describe("Administrador existente (adm_...)."),
    supervisorRef: z
      .string()
      .max(200)
      .optional()
      .describe("Supervisor (sup_...) por defecto de las preventivas del conjunto."),
    horarios: z
      .array(
        z
          .object({
            dia: z.nativeEnum(DiaSemana),
            horaApertura: hora,
            horaCierre: hora,
            descansoInicio: hora.optional(),
            descansoFin: hora.optional(),
          })
          .strict(),
      )
      .max(7)
      .default([])
      .describe("Sin horarios: lunes a viernes 07:00–15:40 (descanso 12–13) y sábado 07:20–11:00."),
    ubicaciones: z
      .array(
        z
          .object({
            nombre: nombreLugar,
            zonas: z
              .array(
                z
                  .object({ nombre: nombreLugar, areas: z.array(nombreLugar).min(1).max(60) })
                  .strict(),
              )
              .min(1)
              .max(60),
          })
          .strict(),
      )
      .min(1)
      .max(80),
    operariosNuevos: z.array(OperarioNuevoCargaDTO).max(60).default([]),
    operariosExistentesRefs: z
      .array(z.string().max(200))
      .max(100)
      .default([])
      .describe("Operarios ya creados (op_...) que también trabajarán en este conjunto."),
    preventivas: z.array(PreventivaCargaDTO).max(300).default([]),
  })
  .strict();

export type ConjuntoCompletoMcp = z.infer<typeof ConjuntoCompletoMcpDTO>;

/** Lo que se guarda en la confirmacion: referencias ya resueltas a ids internos. */
export type ConjuntoCompletoLote = Omit<
  ConjuntoCompletoMcp,
  "administradorRef" | "supervisorRef" | "operariosExistentesRefs" | "preventivas"
> & {
  administradorId: string | null;
  supervisorId: string | null;
  operariosExistentesIds: string[];
  preventivas: Array<
    Omit<z.infer<typeof PreventivaCargaDTO>, "operarioRefs" | "supervisorRef"> & {
      operariosExistentesIds: string[];
      supervisorId: string | null;
    }
  >;
};

/* ------------------------- validaciones previas -------------------------- */

function ultimosDigitos(valor: string): string {
  return `…${valor.slice(-4)}`;
}

type EtiquetaFila = { seccion: string; etiqueta: string };

/**
 * Lo que la plantilla no ve o veria con un mensaje que filtra datos: se
 * revisa antes. Devuelve los motivos (sin cedulas completas).
 */
async function validarConjunto(
  prisma: Prisma.TransactionClient | PrismaClient,
  ctx: ContextoAccion,
  dto: ConjuntoCompletoLote,
  usuariosExistentes: { cedulas: Set<string>; correos: Set<string> },
  operariosEmpresa: Set<string>,
  supervisoresEmpresa: Set<string>,
  /** Operarios nuevos de conjuntos ANTERIORES del mismo lote (ya creados al llegar aqui). */
  nuevosDeConjuntosAnteriores: Set<string> = new Set(),
): Promise<string[]> {
  const motivos: string[] = [];
  const cedulasNuevas = new Set(dto.operariosNuevos.map((o) => o.cedula));

  // Estructura: nombres unicos y rutas existentes para las preventivas.
  const rutas = new Set<string>();
  const ubicacionesVistas = new Set<string>();
  for (const u of dto.ubicaciones) {
    if (ubicacionesVistas.has(normalizarTexto(u.nombre))) motivos.push(`La ubicación "${u.nombre}" está repetida.`);
    ubicacionesVistas.add(normalizarTexto(u.nombre));
    const zonas = new Set<string>();
    for (const z of u.zonas) {
      if (zonas.has(normalizarTexto(z.nombre))) motivos.push(`La zona "${u.nombre} / ${z.nombre}" está repetida.`);
      zonas.add(normalizarTexto(z.nombre));
      const areas = new Set<string>();
      for (const a of z.areas) {
        if (areas.has(normalizarTexto(a))) motivos.push(`El área "${u.nombre} / ${z.nombre} / ${a}" está repetida.`);
        areas.add(normalizarTexto(a));
        rutas.add(normalizedLocationKey(u.nombre, z.nombre, a));
      }
    }
  }

  // Operarios nuevos: ni la cedula ni el correo pueden existir (si ya es
  // operario de la empresa, se vincula con su referencia).
  const correos = new Set<string>();
  dto.operariosNuevos.forEach((o, i) => {
    const etiqueta = `operario nuevo ${i + 1} (${o.nombre})`;
    if (usuariosExistentes.cedulas.has(o.cedula)) {
      motivos.push(
        `${etiqueta}: ya existe un usuario con la cédula ${ultimosDigitos(o.cedula)}; si es operario de la empresa, pásalo en operariosExistentesRefs.`,
      );
    } else if (usuariosExistentes.correos.has(o.correo)) {
      motivos.push(`${etiqueta}: ya existe un usuario con el correo ${o.correo}.`);
    } else if (correos.has(o.correo)) {
      motivos.push(`${etiqueta}: correo repetido.`);
    }
    correos.add(o.correo);
    if (o.trabajaDomingo && (!o.diaDescanso || o.diaDescanso === DiaSemana.DOMINGO)) {
      motivos.push(`${etiqueta}: si trabaja domingo indica un día de descanso entre semana.`);
    }
  });
  if (cedulasNuevas.size !== dto.operariosNuevos.length) motivos.push("Hay cédulas repetidas en operariosNuevos.");

  // Existentes: de la empresa (la referencia ya garantiza el origen).
  for (const id of dto.operariosExistentesIds) {
    if (!operariosEmpresa.has(id)) motivos.push("Un operario de operariosExistentesRefs ya no es de la empresa.");
  }
  if (dto.supervisorId && !supervisoresEmpresa.has(dto.supervisorId)) {
    motivos.push("El supervisor del conjunto ya no es de la empresa.");
  }

  dto.preventivas.forEach((p, i) => {
    const etiqueta = `preventiva ${i + 1} (${p.descripcion.slice(0, 40)})`;
    const prog = motivoProgramacion(p);
    if (prog) motivos.push(`${etiqueta}: ${prog}`);
    if (p.diasSemana?.includes("FESTIVO")) {
      motivos.push(`${etiqueta}: FESTIVO no se admite en la carga del conjunto; agrégala después con previsualizar_crear_preventivas.`);
    }
    if (p.frecuencia === Frecuencia.DIARIA && p.diasSemana?.length) {
      motivos.push(`${etiqueta}: en la carga del conjunto la DIARIA no admite días; para limitarla a ciertos días agrégala después con previsualizar_crear_preventivas.`);
    }
    if (!rutas.has(normalizedLocationKey(p.ubicacion, p.zona, p.area))) {
      motivos.push(`${etiqueta}: el lugar "${p.ubicacion} / ${p.zona} / ${p.area}" no está en las ubicaciones del conjunto.`);
    }
    const ajenas = p.operarioCedulas.filter((c) => !cedulasNuevas.has(c) && !nuevosDeConjuntosAnteriores.has(c));
    if (ajenas.length) {
      motivos.push(
        `${etiqueta}: operarioCedulas solo admite operarios nuevos de este conjunto o de un conjunto anterior del lote; para los que ya existen usa operarioRefs.`,
      );
    }
    if (p.operariosExistentesIds.some((id) => !operariosEmpresa.has(id))) {
      motivos.push(`${etiqueta}: un operario de operarioRefs ya no es de la empresa.`);
    }
    if (!p.operarioCedulas.length && !p.operariosExistentesIds.length) {
      motivos.push(`${etiqueta}: indica al menos un operario.`);
    }
    const supervisor = p.supervisorId ?? dto.supervisorId;
    if (!supervisor) motivos.push(`${etiqueta}: indica el supervisor (en la preventiva o en el conjunto).`);
    else if (!supervisoresEmpresa.has(supervisor)) motivos.push(`${etiqueta}: el supervisor ya no es de la empresa.`);
  });
  return motivos;
}

async function validarAdministrador(
  cliente: Prisma.TransactionClient | PrismaClient,
  ctx: ContextoAccion,
  administradorId: string,
): Promise<string | null> {
  const admin = await cliente.usuario.findUnique({
    where: { id: administradorId },
    select: {
      rol: true,
      activo: true,
      administrador: { select: { conjuntos: { select: { empresaId: true } } } },
    },
  });
  const conjuntos = admin?.administrador?.conjuntos ?? [];
  const deLaEmpresa =
    admin?.rol === "administrador" &&
    admin.administrador != null &&
    conjuntos.length > 0 &&
    conjuntos.every((c) => c.empresaId === ctx.empresaId);
  if (!deLaEmpresa) return "El administrador indicado no es de la empresa.";
  if (!admin!.activo) return "El administrador indicado está inactivo; actívalo en ControlApp.";
  return null;
}

/* ------------------------------ filas Excel ------------------------------ */

const siNo = (v: boolean) => (v ? "SI" : "NO");

function referenciaInsumo(i: z.infer<typeof InsumoCargaDTO>): { ref: string; unidad?: string } {
  if (i.insumoId != null) return { ref: String(i.insumoId) };
  return { ref: i.nombre!, unidad: i.unidad };
}

/**
 * Filas con las columnas canonicas de la plantilla y, por cada hoja, de que
 * parte de la entrada salio cada fila (para traducir los errores).
 */
export function armarHojas(dto: ConjuntoCompletoLote): {
  hojas: HojasCargaConjunto;
  origen: Record<string, EtiquetaFila[]>;
} {
  const origen: Record<string, EtiquetaFila[]> = {};
  const anotar = (hoja: string, etiqueta: string) => {
    (origen[hoja] ??= []).push({ seccion: hoja, etiqueta });
  };

  const conjunto = [
    {
      nit: dto.nit,
      nombre: dto.nombre,
      direccion: dto.direccion,
      correo: dto.correo,
      fechaInicioContrato: dto.fechaInicioContrato ?? "",
      tipoServicio: dto.servicios.join(";"),
      valorMensual: "",
      // Las consignas pueden llevar comas: se guardan despues, intactas.
      consignasEspeciales: "",
      valorAgregado: "",
      administradorCedula: dto.administradorId ?? "",
    },
  ];
  anotar("Conjunto", "datos del conjunto");

  const horarios = dto.horarios.map((h) => {
    anotar("Horarios", `horario ${h.dia}`);
    return {
      dia: h.dia,
      horaApertura: h.horaApertura,
      horaCierre: h.horaCierre,
      descansoInicio: h.descansoInicio ?? "",
      descansoFin: h.descansoFin ?? "",
    };
  });

  const ubicaciones = dto.ubicaciones.flatMap((u) =>
    u.zonas.flatMap((z) =>
      z.areas.map((area) => {
        anotar("Ubicaciones", `${u.nombre} / ${z.nombre} / ${area}`);
        return { ubicacion: u.nombre, zona: z.nombre, area };
      }),
    ),
  );

  const operarios = dto.operariosNuevos.map((o, i) => {
    anotar("Operarios", `operario nuevo ${i + 1} (${o.nombre})`);
    return {
      cedula: o.cedula,
      nombre: o.nombre,
      correo: o.correo,
      telefono: o.telefono,
      fechaNacimiento: o.fechaNacimiento,
      jornadaLaboral: o.jornadaLaboral ?? "",
      patronJornada: o.patronJornada ?? "",
      activo: "SI",
      funciones: o.funciones.join(";"),
      cursoSalvamentoAcuatico: siNo(o.cursoSalvamentoAcuatico),
      cursoAlturas: siNo(o.cursoAlturas),
      examenIngreso: siNo(o.examenIngreso),
      fechaIngreso: o.fechaIngreso,
      trabajaDomingo: siNo(o.trabajaDomingo),
      diaDescanso: o.diaDescanso ?? "",
      contrasena: "",
    };
  });

  const preventivas: Array<Record<string, unknown>> = [];
  const insumos: Array<Record<string, unknown>> = [];
  const maquinaria: Array<Record<string, unknown>> = [];
  const herramientas: Array<Record<string, unknown>> = [];
  dto.preventivas.forEach((p, i) => {
    const codigo = `MCP-${i + 1}`;
    const etiqueta = `preventiva ${i + 1} (${p.descripcion.slice(0, 40)})`;
    anotar("Preventivas", etiqueta);
    const principal = p.insumoPrincipal ? referenciaInsumo(p.insumoPrincipal) : null;
    preventivas.push({
      codigo,
      ubicacion: p.ubicacion,
      zona: p.zona,
      area: p.area,
      descripcion: p.descripcion,
      frecuencia: p.frecuencia,
      diasSemana: (p.diasSemana ?? []).join(";"),
      diaMes: p.diaMes ?? "",
      fechasProgramadas: (p.fechasProgramadas ?? []).join(";"),
      prioridad: p.prioridad,
      metodoDuracion: p.rendimiento ? "RENDIMIENTO" : "DURACION_FIJA",
      unidadCalculo: p.rendimiento?.unidad ?? "",
      areaNumerica: p.rendimiento?.cantidad ?? "",
      rendimientoBase: p.rendimiento?.porTiempo ?? "",
      rendimientoTiempoBase: p.rendimiento?.base ?? "",
      duracionMinutosFija: p.duracionMinutos ?? "",
      diasParaCompletar: p.diasParaCompletar ?? "",
      // "nombre||unidad": el formato de la plantilla para nombre + unidad.
      insumoPrincipal: principal ? (principal.unidad ? `${principal.ref}||${principal.unidad}` : principal.ref) : "",
      consumoPrincipalPorUnidad: p.insumoPrincipal?.consumoPorUnidad ?? "",
      operarioCedulas: [...p.operarioCedulas, ...p.operariosExistentesIds].join(";"),
      supervisorCedula: p.supervisorId ?? dto.supervisorId ?? "",
      activo: siNo(p.activa),
    });
    for (const insumo of p.insumos) {
      anotar("Insumos preventivas", `${etiqueta}, insumo`);
      const r = referenciaInsumo(insumo);
      insumos.push({ preventivaCodigo: codigo, insumo: r.ref, unidad: r.unidad ?? "", consumoPorUnidad: insumo.consumoPorUnidad });
    }
    for (const m of p.maquinaria) {
      anotar("Maquinaria preventivas", `${etiqueta}, maquinaria ${m.tipo}`);
      maquinaria.push({ preventivaCodigo: codigo, tipoMaquinaria: m.tipo, cantidad: m.cantidad });
    }
    for (const h of p.herramientas) {
      anotar("Herramientas preventivas", `${etiqueta}, herramienta ${h.nombre}`);
      herramientas.push({ preventivaCodigo: codigo, herramienta: h.nombre, unidad: h.unidad ?? "", cantidad: h.cantidad });
    }
  });

  return {
    hojas: {
      Conjunto: conjunto,
      ...(horarios.length ? { Horarios: horarios } : {}),
      Ubicaciones: ubicaciones,
      Operarios: operarios,
      Preventivas: preventivas,
      "Insumos preventivas": insumos,
      "Maquinaria preventivas": maquinaria,
      "Herramientas preventivas": herramientas,
    },
    origen,
  };
}

/** "fila 5 de Preventivas" -> "preventiva 4 (Barrer...)", sin cedulas. */
export function traducirErrorCarga(
  error: { fila: number; seccion: string; motivo: string },
  origen: Record<string, EtiquetaFila[]>,
): string {
  const etiqueta = origen[error.seccion]?.[error.fila - 2]?.etiqueta ?? error.seccion;
  return `${etiqueta}: ${sinCedulas(error.motivo)}`;
}

/* ------------------------------- proceso -------------------------------- */

type ConjuntoHecho = {
  nit: string;
  nombre: string;
  ubicaciones: number;
  zonas: number;
  areas: number;
  horarios: string;
  operariosNuevos: string[];
  operariosExistentes: number;
  preventivas: number;
  definiciones: number;
  administrador: boolean;
};

async function procesarCarga(
  prisma: PrismaClient,
  tx: Prisma.TransactionClient,
  ctx: ContextoAccion,
  lote: ConjuntoCompletoLote[],
  simulacion: boolean,
) {
  const errores: ErrorFila[] = [];
  const hechos: ConjuntoHecho[] = [];

  // Repetidos entre conjuntos del lote.
  const nits = new Map<string, number>();
  const cedulas = new Map<string, number>();
  const correos = new Map<string, number>();
  lote.forEach((c, i) => {
    const falla = (motivo: string) => errores.push({ fila: i + 1, etiqueta: c.nombre, motivo });
    if (nits.has(c.nit)) falla(`NIT repetido con el conjunto ${nits.get(c.nit)! + 1} del lote.`);
    nits.set(c.nit, i);
    for (const o of c.operariosNuevos) {
      const otro = cedulas.get(o.cedula) ?? correos.get(o.correo);
      if (otro != null && otro !== i) {
        falla(
          `El operario nuevo ${o.nombre} también está en el conjunto ${otro + 1}: créalo una sola vez y en los demás conjuntos del lote ponlo en operarioCedulas de sus preventivas.`,
        );
      }
      cedulas.set(o.cedula, i);
      correos.set(o.correo, i);
    }
  });
  if (errores.length) return { errores, hechos };

  const todasCedulas = lote.flatMap((c) => c.operariosNuevos.map((o) => o.cedula));
  const todosCorreos = lote.flatMap((c) => c.operariosNuevos.map((o) => o.correo));
  const [porCedula, porCorreo, nitsExistentes, operarios, supervisores] = await Promise.all([
    tx.usuario.findMany({ where: { id: { in: todasCedulas } }, select: { id: true } }),
    tx.usuario.findMany({ where: { correo: { in: todosCorreos } }, select: { correo: true } }),
    tx.conjunto.findMany({ where: { nit: { in: [...nits.keys()] } }, select: { nit: true } }),
    tx.operario.findMany({
      where: {
        empresaId: ctx.empresaId,
        id: { in: lote.flatMap((c) => [...c.operariosExistentesIds, ...c.preventivas.flatMap((p) => p.operariosExistentesIds)]) },
      },
      select: { id: true },
    }),
    tx.supervisor.findMany({ where: { empresaId: ctx.empresaId }, select: { id: true } }),
  ]);
  const usuariosExistentes = {
    cedulas: new Set(porCedula.map((u) => u.id)),
    correos: new Set(porCorreo.map((u) => u.correo.trim().toLowerCase())),
  };
  const nitsTomados = new Set(nitsExistentes.map((c) => c.nit));
  const operariosEmpresa = new Set(operarios.map((o) => o.id));
  const supervisoresEmpresa = new Set(supervisores.map((s) => s.id));

  const nuevosAnteriores = new Set<string>();
  for (const [i, c] of lote.entries()) {
    const falla = (motivo: string) => errores.push({ fila: i + 1, etiqueta: c.nombre, motivo });
    const anteriores = new Set(nuevosAnteriores);
    for (const o of c.operariosNuevos) nuevosAnteriores.add(o.cedula);
    if (nitsTomados.has(c.nit)) {
      falla("Ya existe un conjunto con ese NIT: la carga solo crea conjuntos nuevos. Para completarlo (lugares, horarios, plazas, operarios, preventivas) usa previsualizar_gestionar_conjuntos.");
      continue;
    }
    const motivos = await validarConjunto(
      tx,
      ctx,
      c,
      usuariosExistentes,
      operariosEmpresa,
      supervisoresEmpresa,
      anteriores,
    );
    if (c.administradorId) {
      const motivoAdmin = await validarAdministrador(tx, ctx, c.administradorId);
      if (motivoAdmin) motivos.push(motivoAdmin);
    }
    if (motivos.length) {
      falla(motivos.slice(0, 10).join(" / ") + (motivos.length > 10 ? ` / y ${motivos.length - 10} más` : ""));
      continue;
    }
  }
  if (errores.length) return { errores, hechos };

  const servicio = new GerenteService(clienteDeLote(tx), ctx.empresaId, actorAuditoria(ctx));
  const eventos: Parameters<AuditoriaService["registrarLote"]>[0] = [];
  for (const [i, c] of lote.entries()) {
    const falla = (motivo: string) => errores.push({ fila: i + 1, etiqueta: c.nombre, motivo });
    const { hojas, origen } = armarHojas(c);
    let out: any;
    try {
      out = await servicio.cargarConjuntoDesdeFilas(hojas, {
        contrasenaAleatoria: true,
        estricto: true,
        simulacion,
        operariosExistentesIds: c.operariosExistentesIds,
      });
    } catch (error) {
      falla(sinCedulas(motivoDeError(error)));
      if (esErrorDeBase(error)) break;
      continue;
    }
    const fallos: Array<{ fila: number; seccion: string; motivo: string }> = out?.errores ?? [];
    if (!out?.creado || fallos.length) {
      const detalle = fallos.slice(0, 10).map((e) => traducirErrorCarga(e, origen));
      falla(detalle.join(" / ") + (fallos.length > 10 ? ` / y ${fallos.length - 10} error(es) más` : "") || "No se pudo cargar.");
      // Un fallo al crear una preventiva pudo dejar la transaccion abortada.
      if (out?.creado) break;
      continue;
    }
    if (c.consignasEspeciales.length || c.valorAgregado.length) {
      await tx.conjunto.update({
        where: { nit: c.nit },
        data: { consignasEspeciales: c.consignasEspeciales, valorAgregado: c.valorAgregado },
      });
    }
    for (const o of c.operariosNuevos) {
      eventos.push({
        modulo: ModuloAuditoria.PERSONAL,
        entidad: EntidadAuditoria.USUARIO,
        entidadId: o.cedula,
        accion: AccionAuditoria.CREAR,
        conjuntoId: c.nit,
        empresaId: ctx.empresaId,
        actor: actorAuditoria(ctx),
        descripcion: `Se creó al operario ${o.nombre} en la carga del conjunto ${c.nombre} (${c.nit}).`,
        datosDespues: { nombre: o.nombre, funciones: o.funciones, conjuntoId: c.nit },
      });
    }
    const zonas = c.ubicaciones.reduce((n, u) => n + u.zonas.length, 0);
    hechos.push({
      nit: c.nit,
      nombre: c.nombre,
      ubicaciones: c.ubicaciones.length,
      zonas,
      areas: c.ubicaciones.reduce((n, u) => n + u.zonas.reduce((m, z) => m + z.areas.length, 0), 0),
      horarios: c.horarios.length ? `${c.horarios.length} día(s)` : "horario por defecto",
      operariosNuevos: c.operariosNuevos.map((o) => o.nombre),
      operariosExistentes: Number(out.resumen?.operariosReutilizados ?? 0),
      preventivas: Number(out.resumen?.preventivasCreadas ?? 0),
      definiciones: Number(out.resumen?.definicionesCreadas ?? 0),
      administrador: Boolean(c.administradorId),
    });
  }
  if (!errores.length && eventos.length) await new AuditoriaService(clienteDeLote(tx)).registrarLote(eventos);
  return { errores, hechos };
}

/** Lote grande: pide la aprobacion del gerente en ControlApp. */
export function cargaRequiereAprobacion(lote: ConjuntoCompletoLote[]): boolean {
  const operariosNuevos = lote.reduce((n, c) => n + c.operariosNuevos.length, 0);
  return lote.length > 3 || operariosNuevos > 10;
}

async function permisos(prisma: PrismaClient, ctx: ContextoAccion, lote: ConjuntoCompletoLote[]) {
  await asegurarPermiso(prisma, ctx, "conjuntos.gestionar");
  if (lote.some((c) => c.operariosNuevos.length)) await asegurarPermiso(prisma, ctx, "usuarios.gestionar");
}

export async function previsualizarCargaConjuntos(
  prisma: PrismaClient,
  ctx: ContextoAccion,
  lote: ConjuntoCompletoLote[],
) {
  await permisos(prisma, ctx, lote);
  const { errores, hechos } = await simularEnTransaccion(prisma, (tx) => procesarCarga(prisma, tx, ctx, lote, true));
  if (errores.length) throw errorDeLote(errores, "los conjuntos");
  const operariosNuevos = hechos.reduce((n, h) => n + h.operariosNuevos.length, 0);
  const preventivas = hechos.reduce((n, h) => n + h.preventivas, 0);
  return {
    resumen: `Se crearán ${hechos.length} conjunto(s) (${listaCorta(hechos.map((h) => h.nombre))}) con ${hechos.reduce(
      (n, h) => n + h.areas,
      0,
    )} área(s), ${operariosNuevos} operario(s) nuevo(s) y ${preventivas} preventiva(s). Los operarios nuevos quedan sin contraseña utilizable: restablécela en ControlApp para darles acceso.`,
    impacto: { conjuntos: hechos },
  };
}

export async function cargarConjuntos(prisma: PrismaClient, ctx: ContextoAccion, lote: ConjuntoCompletoLote[]) {
  await permisos(prisma, ctx, lote);
  const hechos = await ejecutarEnTransaccion(prisma, async (tx) => {
    const out = await procesarCarga(prisma, tx, ctx, lote, false);
    if (out.errores.length) throw errorDeLote(out.errores, "los conjuntos");
    return out.hechos;
  });
  return { conjuntos: hechos.map((h) => ({ conjuntoId: h.nit, nombre: h.nombre, preventivas: h.preventivas })) };
}
