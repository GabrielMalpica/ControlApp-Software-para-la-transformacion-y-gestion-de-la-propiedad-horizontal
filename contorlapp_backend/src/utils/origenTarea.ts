// src/utils/origenTarea.ts
//
// Origen funcional de una Tarea creada por otro módulo (`Tarea.origenTipo` +
// `Tarea.origenId`). También lo usa NovedadOperativa. Las preventivas no lo
// usan (tienen `definicionId`) y las tareas creadas a mano lo dejan vacío.
// Diseño: docs/modulos/piscinas-comercial.md (secciones F y G).

export const ORIGENES_TAREA = {
  /** Correctiva por un parámetro de piscina fuera de rango (origenId = AlertaPiscina). */
  PISCINA_ALERTA: "PISCINA_ALERTA",
  /** Revisión técnica: falta volumen validado, fórmula o datos para dosificar. */
  PISCINA_REVISION: "PISCINA_REVISION",
  /** Resultado de laboratorio desfavorable (origenId = ResultadoLaboratorio). */
  PISCINA_LABORATORIO: "PISCINA_LABORATORIO",
  /** Actividad de una orden de servicio emitida (origenId = OrdenServicio). */
  ORDEN_SERVICIO: "ORDEN_SERVICIO",
  /** Seguimiento comercial de una cotización sin respuesta (origenId = Cotizacion). */
  SEGUIMIENTO_COTIZACION: "SEGUIMIENTO_COTIZACION",
  /** Atención de una novedad operativa (origenId = NovedadOperativa). */
  NOVEDAD: "NOVEDAD",
} as const;

export type OrigenTarea = (typeof ORIGENES_TAREA)[keyof typeof ORIGENES_TAREA];

const VALORES = new Set<string>(Object.values(ORIGENES_TAREA));

export function esOrigenTarea(valor: unknown): valor is OrigenTarea {
  return typeof valor === "string" && VALORES.has(valor);
}

/** Etiqueta corta para la app del operario y el supervisor. */
export function etiquetaOrigenTarea(origen: string | null | undefined): string | null {
  switch (origen) {
    case ORIGENES_TAREA.PISCINA_ALERTA:
      return "Corrección de piscina";
    case ORIGENES_TAREA.PISCINA_REVISION:
      return "Revisión técnica de piscina";
    case ORIGENES_TAREA.PISCINA_LABORATORIO:
      return "Laboratorio de piscina";
    case ORIGENES_TAREA.ORDEN_SERVICIO:
      return "Orden de servicio";
    case ORIGENES_TAREA.SEGUIMIENTO_COTIZACION:
      return "Seguimiento de cotización";
    case ORIGENES_TAREA.NOVEDAD:
      return "Novedad";
    default:
      return null;
  }
}
