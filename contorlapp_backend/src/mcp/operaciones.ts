// src/mcp/operaciones.ts
//
// Operaciones que se ejecutan con confirmar_operacion. Cada una delega en un
// caso de uso de src/aplicacion (las mismas reglas que la app). Los
// parametros guardados usan ids internos: nunca vuelven a la IA.
import { loteEsSensible, type AccionDeLote } from "../aplicacion/accionesLote";
import * as cargaConjuntos from "../aplicacion/cargaConjuntos";
import * as comercial from "../aplicacion/comercial";
import * as compromisos from "../aplicacion/compromisos";
import * as conjuntos from "../aplicacion/conjuntos";
import * as conjuntosLote from "../aplicacion/conjuntosLote";
import * as correctivas from "../aplicacion/correctivas";
import * as hojaVida from "../aplicacion/hojaVida";
import * as operacion from "../aplicacion/operacion";
import * as personal from "../aplicacion/personal";
import * as personalLote from "../aplicacion/personalLote";
import * as piscinas from "../aplicacion/piscinas";
import * as planEsperanza from "../aplicacion/planEsperanza";
import * as preventivas from "../aplicacion/preventivas";
import type { OperacionConfirmable } from "./confirmaciones";

/** A partir de este tamano, un lote de operarios necesita aprobacion en ControlApp. */
export const LOTE_OPERARIOS_SIN_APROBACION = 10;

/**
 * Lotes grandes: por encima de estos tamanos la operacion espera la
 * aprobacion del gerente DENTRO de ControlApp (docs/mcp/arquitectura.md).
 */
export const UMBRALES_APROBACION = {
  conjuntos: 3,
  operariosNuevosEnCarga: 10,
  /** Por conjunto: montar uno grande lleva más de cien rutinas. */
  preventivasPorConjunto: preventivas.PREVENTIVAS_POR_CONJUNTO_SIN_APROBACION,
  correctivas: 10,
  compromisosNuevos: 20,
  avancesCompromisos: 10,
  administradores: 10,
  supervisores: 10,
  asignacionesAdministrador: 10,
  /** Acciones de Cotizaciones/órdenes o Piscinas en un lote (las sensibles siempre piden aprobación). */
  accionesModulo: 25,
  /** Acciones sobre conjuntos existentes (inactivar y más de 150 preventivas de un conjunto siempre la piden). */
  accionesConjuntos: 40,
  /** Filas de hoja de vida (un retiro siempre pide aprobación). */
  hojaVida: 10,
} as const;

const trasladarOperario: OperacionConfirmable<{ operarioId: string; conjuntoDestinoId: string }> = {
  nombre: "trasladar_operario",
  titulo: "Trasladar operario de conjunto",
  scope: "personal:write",
  requiereAprobacionHumana: () => false,
  previsualizar: personal.previsualizarTraslado,
  ejecutar: personal.trasladarOperario,
  entidades: (p) => [
    { tipo: "Operario", id: p.operarioId },
    { tipo: "Conjunto", id: p.conjuntoDestinoId },
  ],
};

const asignarPlaza: OperacionConfirmable<{
  conjuntoId: string;
  plazaId: number;
  operarioId: string;
  reemplazar: boolean;
}> = {
  nombre: "asignar_plaza",
  titulo: "Asignar titular de plaza",
  scope: "personal:write",
  requiereAprobacionHumana: () => false,
  previsualizar: personal.previsualizarAsignacionPlaza,
  ejecutar: personal.asignarPlaza,
  entidades: (p) => [
    { tipo: "ConjuntoNecesidadOperario", id: p.plazaId },
    { tipo: "Operario", id: p.operarioId },
  ],
};

const liberarPlaza: OperacionConfirmable<{ conjuntoId: string; plazaId: number; desvincularDelConjunto?: boolean }> = {
  nombre: "liberar_plaza",
  titulo: "Dejar plaza vacante",
  scope: "personal:write",
  requiereAprobacionHumana: () => false,
  previsualizar: personal.previsualizarLiberarPlaza,
  ejecutar: personal.liberarPlaza,
  entidades: (p) => [{ tipo: "ConjuntoNecesidadOperario", id: p.plazaId }],
};

const crearOperarios: OperacionConfirmable<{ filas: personal.NuevoOperarioMcp[] }> = {
  nombre: "crear_operarios",
  titulo: "Crear operarios",
  scope: "personal:write",
  requiereAprobacionHumana: (p) => p.filas.length > LOTE_OPERARIOS_SIN_APROBACION,
  previsualizar: (prisma, ctx, p) => personal.previsualizarCrearOperarios(prisma, ctx, p.filas),
  ejecutar: (prisma, ctx, p) => personal.crearOperarios(prisma, ctx, p.filas),
  entidades: (p) => p.filas.map((f) => ({ tipo: "Usuario", id: f.cedula })),
};

const crearConjunto: OperacionConfirmable<conjuntos.NuevoConjuntoMcp> = {
  nombre: "crear_conjunto",
  titulo: "Crear conjunto",
  scope: "conjuntos:write",
  requiereAprobacionHumana: () => false,
  previsualizar: conjuntos.previsualizarCrearConjunto,
  ejecutar: conjuntos.crearConjunto,
  entidades: (p) => [{ tipo: "Conjunto", id: p.nit }],
};

const publicarCronograma: OperacionConfirmable<{ conjuntoId: string; anio: number; mes: number }> = {
  nombre: "publicar_cronograma",
  titulo: "Publicar cronograma",
  scope: "cronograma:publicar",
  // Lo que ven todos los operarios del conjunto durante un mes: siempre con
  // aprobacion del gerente dentro de ControlApp.
  requiereAprobacionHumana: () => true,
  previsualizar: operacion.previsualizarPublicacion,
  ejecutar: operacion.publicarCronograma,
  entidades: (p) => [{ tipo: "CronogramaPeriodo", id: `${p.conjuntoId}:${p.anio}-${p.mes}` }],
};

const guardarPlanEsperanza: OperacionConfirmable<{ lotes: planEsperanza.LotePlanEsperanza[] }> = {
  nombre: "guardar_plan_esperanza",
  titulo: "Guardar fases del Plan Esperanza",
  scope: "plan_esperanza:write",
  requiereAprobacionHumana: (p) => new Set(p.lotes.map((lote) => lote.conjuntoId)).size > 10,
  previsualizar: (prisma, ctx, p) => planEsperanza.previsualizarGuardadoPlanEsperanza(prisma, ctx, p.lotes),
  ejecutar: (prisma, ctx, p) => planEsperanza.guardarPlanEsperanza(prisma, ctx, p.lotes),
  entidades: (p) => [...new Set(p.lotes.map((lote) => lote.conjuntoId))].map((id) => ({ tipo: "PlanEsperanzaCiclo", id })),
};

const cargarConjuntos: OperacionConfirmable<{ conjuntos: cargaConjuntos.ConjuntoCompletoLote[] }> = {
  nombre: "cargar_conjuntos",
  titulo: "Cargar conjuntos completos",
  scope: "conjuntos:write",
  requiereAprobacionHumana: (p) => cargaConjuntos.cargaRequiereAprobacion(p.conjuntos),
  previsualizar: (prisma, ctx, p) => cargaConjuntos.previsualizarCargaConjuntos(prisma, ctx, p.conjuntos),
  ejecutar: (prisma, ctx, p) => cargaConjuntos.cargarConjuntos(prisma, ctx, p.conjuntos),
  entidades: (p) => p.conjuntos.map((c) => ({ tipo: "Conjunto", id: c.nit })),
};

const crearPreventivas: OperacionConfirmable<{ filas: preventivas.PreventivaLote[] }> = {
  nombre: "crear_preventivas",
  titulo: "Crear preventivas",
  scope: "tareas:write",
  requiereAprobacionHumana: (p) => preventivas.preventivasRequierenAprobacion(p.filas),
  previsualizar: (prisma, ctx, p) => preventivas.previsualizarCrearPreventivas(prisma, ctx, p.filas),
  ejecutar: (prisma, ctx, p) => preventivas.crearPreventivas(prisma, ctx, p.filas),
  entidades: (p) => [...new Set(p.filas.map((f) => f.conjuntoId))].map((id) => ({ tipo: "Conjunto", id })),
};

const crearCorrectivas: OperacionConfirmable<{ filas: correctivas.CorrectivaLote[] }> = {
  nombre: "crear_correctivas",
  titulo: "Programar actividades correctivas",
  scope: "tareas:write",
  requiereAprobacionHumana: (p) => p.filas.length > UMBRALES_APROBACION.correctivas,
  previsualizar: (prisma, ctx, p) => correctivas.previsualizarCrearCorrectivas(prisma, ctx, p.filas),
  ejecutar: (prisma, ctx, p) => correctivas.crearCorrectivas(prisma, ctx, p.filas),
  entidades: (p) => [...new Set(p.filas.map((f) => f.conjuntoId))].map((id) => ({ tipo: "Conjunto", id })),
};

const crearCompromisos: OperacionConfirmable<{ filas: compromisos.NuevoCompromisoMcp[] }> = {
  nombre: "crear_compromisos",
  titulo: "Crear compromisos",
  scope: "compromisos:write",
  requiereAprobacionHumana: (p) => p.filas.length > UMBRALES_APROBACION.compromisosNuevos,
  previsualizar: (prisma, ctx, p) => compromisos.previsualizarCrearCompromisos(prisma, ctx, p.filas),
  ejecutar: (prisma, ctx, p) => compromisos.crearCompromisos(prisma, ctx, p.filas),
  entidades: (_p, r) =>
    ((r as { compromisoIds?: number[] } | null)?.compromisoIds ?? []).map((id) => ({ tipo: "CompromisoConjunto", id })),
};

const seguimientoCompromisos: OperacionConfirmable<{ filas: compromisos.SeguimientoCompromisoMcp[] }> = {
  nombre: "seguimiento_compromisos",
  titulo: "Registrar avance o cerrar compromisos",
  scope: "compromisos:write",
  // Cerrar no se deshace: muchos cierres a la vez, con aprobacion en la app.
  requiereAprobacionHumana: (p) => p.filas.length > UMBRALES_APROBACION.avancesCompromisos,
  previsualizar: (prisma, ctx, p) => compromisos.previsualizarSeguimientoCompromisos(prisma, ctx, p.filas),
  ejecutar: (prisma, ctx, p) => compromisos.registrarSeguimientoCompromisos(prisma, ctx, p.filas),
  entidades: (p) => p.filas.map((f) => ({ tipo: "CompromisoConjunto", id: f.compromisoId })),
};

const crearAdministradores: OperacionConfirmable<{ filas: personalLote.NuevoAdministradorMcp[] }> = {
  nombre: "crear_administradores",
  titulo: "Crear administradores",
  scope: "personal:write",
  requiereAprobacionHumana: (p) =>
    p.filas.length > UMBRALES_APROBACION.administradores || p.filas.some((f) => f.reemplazar),
  previsualizar: (prisma, ctx, p) => personalLote.previsualizarCrearAdministradores(prisma, ctx, p.filas),
  ejecutar: (prisma, ctx, p) => personalLote.crearAdministradores(prisma, ctx, p.filas),
  entidades: (p) => p.filas.map((f) => ({ tipo: "Usuario", id: f.cedula })),
};

const asignarAdministradores: OperacionConfirmable<{ filas: personalLote.AsignacionAdministrador[] }> = {
  nombre: "asignar_administradores",
  titulo: "Asignar administradores a conjuntos",
  scope: "personal:write",
  // Reemplazar deja al administrador anterior sin ver el conjunto.
  requiereAprobacionHumana: (p) =>
    p.filas.length > UMBRALES_APROBACION.asignacionesAdministrador || p.filas.some((f) => f.reemplazar),
  previsualizar: (prisma, ctx, p) => personalLote.previsualizarAsignarAdministradores(prisma, ctx, p.filas),
  ejecutar: (prisma, ctx, p) => personalLote.asignarAdministradores(prisma, ctx, p.filas),
  entidades: (p) => p.filas.map((f) => ({ tipo: "Conjunto", id: f.conjuntoId })),
};

const crearSupervisores: OperacionConfirmable<{ filas: personalLote.NuevoSupervisorMcp[] }> = {
  nombre: "crear_supervisores",
  titulo: "Crear supervisores",
  scope: "personal:write",
  requiereAprobacionHumana: (p) => p.filas.length > UMBRALES_APROBACION.supervisores,
  previsualizar: (prisma, ctx, p) => personalLote.previsualizarCrearSupervisores(prisma, ctx, p.filas),
  ejecutar: (prisma, ctx, p) => personalLote.crearSupervisores(prisma, ctx, p.filas),
  entidades: (p) => p.filas.map((f) => ({ tipo: "Usuario", id: f.cedula })),
};

/* --------------------- Cotizaciones, órdenes y Piscinas ---------------------- */

type LoteAcciones = { acciones: AccionDeLote[] };

function entidadesDeLote(tipo: string) {
  return (_p: LoteAcciones, resultado: unknown) =>
    ((resultado as { resultados?: Array<{ accion: string; id?: number | string }> })?.resultados ?? [])
      .filter((r) => r.id !== undefined)
      .map((r) => ({ tipo: `${tipo}:${r.accion}`, id: r.id as number | string }));
}

function operacionComercial(nombre: string, titulo: string, familia: comercial.FamiliaComercial): OperacionConfirmable<LoteAcciones> {
  return {
    nombre,
    titulo,
    scope: "comercial:write",
    requiereAprobacionHumana: (p) =>
      p.acciones.length > UMBRALES_APROBACION.accionesModulo || loteEsSensible(comercial.CATALOGOS_COMERCIAL[familia], p.acciones),
    previsualizar: (prisma, ctx, p) => comercial.previsualizarComercial(prisma, ctx, familia, p.acciones),
    ejecutar: (prisma, ctx, p) => comercial.ejecutarComercial(prisma, ctx, familia, p.acciones),
    entidades: entidadesDeLote("Comercial"),
  };
}

function operacionPiscinas(nombre: string, titulo: string, familia: piscinas.FamiliaPiscinas): OperacionConfirmable<LoteAcciones> {
  return {
    nombre,
    titulo,
    scope: "piscinas:write",
    requiereAprobacionHumana: (p) =>
      p.acciones.length > UMBRALES_APROBACION.accionesModulo || loteEsSensible(piscinas.CATALOGOS_PISCINAS[familia], p.acciones),
    previsualizar: (prisma, ctx, p) => piscinas.previsualizarPiscinas(prisma, ctx, familia, p.acciones),
    ejecutar: (prisma, ctx, p) => piscinas.ejecutarPiscinas(prisma, ctx, familia, p.acciones),
    entidades: entidadesDeLote("Piscinas"),
  };
}

const configurarComercial = operacionComercial("configurar_comercial", "Configurar el módulo comercial", "configuracion");
const gestionarCotizaciones = operacionComercial("gestionar_cotizaciones", "Gestionar cotizaciones", "cotizaciones");
const gestionarOrdenes = operacionComercial("gestionar_ordenes_servicio", "Gestionar órdenes de servicio", "ordenes");
const configurarPiscinas = operacionPiscinas("configurar_piscinas", "Configurar piscinas y catálogo químico", "configuracion");
const operarPiscinas = operacionPiscinas("operar_piscinas", "Operación de piscinas", "operacion");

const gestionarConjuntos: OperacionConfirmable<LoteAcciones> = {
  nombre: "gestionar_conjuntos",
  titulo: "Cambios en conjuntos existentes",
  scope: "conjuntos:write",
  requiereAprobacionHumana: (p) =>
    p.acciones.length > UMBRALES_APROBACION.accionesConjuntos || loteEsSensible(conjuntosLote.ACCIONES_CONJUNTOS, p.acciones),
  previsualizar: (prisma, ctx, p) => conjuntosLote.previsualizarGestionConjuntos(prisma, ctx, p.acciones),
  ejecutar: (prisma, ctx, p) => conjuntosLote.ejecutarGestionConjuntos(prisma, ctx, p.acciones),
  entidades: (p, resultado) => [
    ...new Set([
      ...((resultado as { conjuntos?: string[] })?.conjuntos ?? []),
      ...p.acciones.map((a) => String(a.conjuntoId ?? "")).filter(Boolean),
    ]),
  ].map((id) => ({ tipo: "Conjunto", id })),
};

const hojaVidaOperarios: OperacionConfirmable<{ filas: hojaVida.FilaHojaVida[] }> = {
  nombre: "hoja_vida_operarios",
  titulo: "Hoja de vida de operarios",
  scope: "personal:hoja_vida",
  requiereAprobacionHumana: (p) => p.filas.length > UMBRALES_APROBACION.hojaVida || hojaVida.registraRetiros(p.filas),
  previsualizar: (prisma, ctx, p) => hojaVida.previsualizarHojaVida(prisma, ctx, p.filas),
  ejecutar: (prisma, ctx, p) => hojaVida.aplicarHojaVida(prisma, ctx, p.filas),
  entidades: (_p, resultado) =>
    ((resultado as { personas?: Array<{ operarioId: string }> })?.personas ?? []).map((x) => ({ tipo: "Usuario", id: x.operarioId })),
};

export const OPERACIONES_CONFIRMABLES: ReadonlyMap<string, OperacionConfirmable> = new Map(
  [
    trasladarOperario,
    asignarPlaza,
    liberarPlaza,
    crearOperarios,
    crearConjunto,
    publicarCronograma,
    guardarPlanEsperanza,
    cargarConjuntos,
    crearPreventivas,
    crearCorrectivas,
    crearCompromisos,
    seguimientoCompromisos,
    crearAdministradores,
    asignarAdministradores,
    crearSupervisores,
    configurarComercial,
    gestionarCotizaciones,
    gestionarOrdenes,
    configurarPiscinas,
    operarPiscinas,
    hojaVidaOperarios,
    gestionarConjuntos,
  ].map((op) => [op.nombre, op as OperacionConfirmable]),
);
