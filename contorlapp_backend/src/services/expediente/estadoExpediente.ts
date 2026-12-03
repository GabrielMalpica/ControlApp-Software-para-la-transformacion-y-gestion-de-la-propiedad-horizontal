// src/services/expediente/estadoExpediente.ts
//
// Estado del expediente laboral de una persona: qué documentos le aplican,
// cuáles faltan, vencen o hay que actualizar, y el semáforo. Función pura: la
// usan la API, la lista de expedientes y (después) la planilla y los avisos,
// así todos dicen lo mismo. Reglas en docs/expediente-laboral.md.
import { CategoriaDocumentoLaboral, EstadoDocumentoLaboral } from "@prisma/client";

import { INTERRUPTOR_POR_CODIGO, type InterruptorOperario } from "../../model/ExpedienteLaboral";

export type TipoParaEstado = {
  id: number;
  codigo: string;
  nombre: string;
  categoria: CategoriaDocumentoLaboral;
  permiteVarios: boolean;
  manejaVencimiento: boolean;
  diasAvisoVencimiento: number;
  requeridoParaRoles: readonly string[];
  requeridoParaFunciones: readonly string[];
  activo: boolean;
  orden: number;
};

export type DocumentoParaEstado = {
  id: number;
  tipoDocumentoId: number;
  estado: EstadoDocumentoLaboral;
  fechaVencimiento: Date | null;
  requiereActualizacion: boolean;
  creadoEn: Date;
};

export type PersonaParaEstado = {
  rol: string;
  activo: boolean;
  /** Funciones del operario (vacío si no es operario). */
  funciones: readonly string[];
  /** Interruptores del operario; null si no es operario. */
  interruptores: Partial<Record<InterruptorOperario, boolean>> | null;
};

export type EstadoDocumento = "CARGADO" | "POR_VENCER" | "VENCIDO" | "ACTUALIZAR";
export type EstadoRequisito = EstadoDocumento | "PENDIENTE" | "PENDIENTE_SOPORTE";
export type Semaforo = "VERDE" | "AMARILLO" | "ROJO";

export type ItemExpediente = {
  tipoDocumentoId: number;
  codigo: string;
  obligatorio: boolean;
  estado: EstadoRequisito;
  /** Versiones vigentes de este tipo (varias solo si el tipo lo permite). */
  documentoIds: number[];
  /** Del documento que decide el estado; negativo si ya venció. */
  diasParaVencer: number | null;
};

export type ResumenExpediente = {
  obligatoriosTotal: number;
  obligatoriosCumplidos: number;
  pendientes: number;
  vencidos: number;
  porVencer: number;
  porActualizar: number;
  semaforo: Semaforo;
  completo: boolean;
};

const GRAVEDAD_DOCUMENTO: Record<EstadoDocumento, number> = {
  CARGADO: 0,
  POR_VENCER: 1,
  ACTUALIZAR: 2,
  VENCIDO: 3,
};

function ymd(fecha: Date): string {
  return fecha.toISOString().slice(0, 10);
}

function diasEntre(desdeYmd: string, hastaYmd: string): number {
  const a = Date.parse(`${desdeYmd}T00:00:00Z`);
  const b = Date.parse(`${hastaYmd}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/**
 * Estado de una versión vigente. Un documento que vence hoy todavía sirve hoy;
 * desde mañana está vencido. Vencido pesa más que "por actualizar", y este
 * más que "por vencer".
 */
export function estadoDeDocumento(
  doc: Pick<DocumentoParaEstado, "fechaVencimiento" | "requiereActualizacion">,
  tipo: Pick<TipoParaEstado, "manejaVencimiento" | "diasAvisoVencimiento">,
  hoyYmd: string,
): { estado: EstadoDocumento; diasParaVencer: number | null } {
  const diasParaVencer =
    tipo.manejaVencimiento && doc.fechaVencimiento ? diasEntre(hoyYmd, ymd(doc.fechaVencimiento)) : null;
  if (diasParaVencer != null && diasParaVencer < 0) return { estado: "VENCIDO", diasParaVencer };
  if (doc.requiereActualizacion) return { estado: "ACTUALIZAR", diasParaVencer };
  if (diasParaVencer != null && diasParaVencer <= tipo.diasAvisoVencimiento) {
    return { estado: "POR_VENCER", diasParaVencer };
  }
  return { estado: "CARGADO", diasParaVencer };
}

/**
 * ¿El tipo es obligatorio para la persona? Por rol o por alguna función del
 * operario. Los de retiro solo se exigen a personas inactivas; un tipo
 * desactivado no se exige a nadie.
 */
export function tipoObligatorioPara(
  tipo: Pick<TipoParaEstado, "activo" | "categoria" | "requeridoParaRoles" | "requeridoParaFunciones">,
  persona: Pick<PersonaParaEstado, "rol" | "activo" | "funciones">,
): boolean {
  if (!tipo.activo) return false;
  if (tipo.categoria === CategoriaDocumentoLaboral.RETIRO && persona.activo) return false;
  const rol = String(persona.rol ?? "").trim().toLowerCase();
  if (tipo.requeridoParaRoles.includes(rol)) return true;
  return persona.funciones.some((f) => tipo.requeridoParaFunciones.includes(f));
}

/**
 * Requisitos y documentos de una persona. Salen los tipos obligatorios, los
 * que tienen alguna versión vigente y los cursos/examen marcados en el
 * operario sin soporte. Las versiones reemplazadas y anuladas no cuentan.
 */
export function calcularEstadoExpediente(params: {
  tipos: readonly TipoParaEstado[];
  documentos: readonly DocumentoParaEstado[];
  persona: PersonaParaEstado;
  hoyYmd: string;
}): { items: ItemExpediente[]; resumen: ResumenExpediente } {
  const { tipos, persona, hoyYmd } = params;
  const vigentesPorTipo = new Map<number, DocumentoParaEstado[]>();
  for (const doc of params.documentos) {
    if (doc.estado !== EstadoDocumentoLaboral.VIGENTE) continue;
    const lista = vigentesPorTipo.get(doc.tipoDocumentoId) ?? [];
    lista.push(doc);
    vigentesPorTipo.set(doc.tipoDocumentoId, lista);
  }

  const ordenados = [...tipos].sort((a, b) => a.orden - b.orden || a.id - b.id);
  const items: ItemExpediente[] = [];

  for (const tipo of ordenados) {
    const vigentes = (vigentesPorTipo.get(tipo.id) ?? []).sort(
      (a, b) => b.creadoEn.getTime() - a.creadoEn.getTime() || b.id - a.id,
    );
    const obligatorio = tipoObligatorioPara(tipo, persona);
    const interruptor = INTERRUPTOR_POR_CODIGO[tipo.codigo];
    const marcadoSinSoporte =
      Boolean(interruptor && persona.interruptores?.[interruptor]) && vigentes.length === 0;

    if (!obligatorio && vigentes.length === 0 && !marcadoSinSoporte) continue;

    if (vigentes.length === 0) {
      items.push({
        tipoDocumentoId: tipo.id,
        codigo: tipo.codigo,
        obligatorio,
        estado: marcadoSinSoporte ? "PENDIENTE_SOPORTE" : "PENDIENTE",
        documentoIds: [],
        diasParaVencer: null,
      });
      continue;
    }

    // Con varias versiones vigentes (tipos que lo permiten) manda la mejor:
    // basta un documento al día para cumplir el requisito.
    let mejor: { estado: EstadoDocumento; diasParaVencer: number | null } | null = null;
    for (const doc of vigentes) {
      const actual = estadoDeDocumento(doc, tipo, hoyYmd);
      if (
        !mejor ||
        GRAVEDAD_DOCUMENTO[actual.estado] < GRAVEDAD_DOCUMENTO[mejor.estado] ||
        (GRAVEDAD_DOCUMENTO[actual.estado] === GRAVEDAD_DOCUMENTO[mejor.estado] &&
          (actual.diasParaVencer ?? Infinity) > (mejor.diasParaVencer ?? Infinity))
      ) {
        mejor = actual;
      }
    }

    items.push({
      tipoDocumentoId: tipo.id,
      codigo: tipo.codigo,
      obligatorio,
      estado: mejor!.estado,
      documentoIds: vigentes.map((d) => d.id),
      diasParaVencer: mejor!.diasParaVencer,
    });
  }

  return { items, resumen: resumirItems(items) };
}

export function resumirItems(items: readonly ItemExpediente[]): ResumenExpediente {
  const obligatorios = items.filter((i) => i.obligatorio);
  const cumplidos = obligatorios.filter((i) =>
    i.estado === "CARGADO" || i.estado === "POR_VENCER" || i.estado === "ACTUALIZAR",
  );
  const contar = (estado: EstadoRequisito) => items.filter((i) => i.estado === estado).length;
  const pendientes =
    items.filter((i) => i.estado === "PENDIENTE" && i.obligatorio).length + contar("PENDIENTE_SOPORTE");

  const rojo = obligatorios.some(
    (i) => i.estado === "PENDIENTE" || i.estado === "PENDIENTE_SOPORTE" || i.estado === "VENCIDO",
  );
  const amarillo = items.some(
    (i) =>
      i.estado === "POR_VENCER" ||
      i.estado === "ACTUALIZAR" ||
      i.estado === "VENCIDO" ||
      i.estado === "PENDIENTE_SOPORTE",
  );

  return {
    obligatoriosTotal: obligatorios.length,
    obligatoriosCumplidos: cumplidos.length,
    pendientes,
    vencidos: contar("VENCIDO"),
    porVencer: contar("POR_VENCER"),
    porActualizar: contar("ACTUALIZAR"),
    semaforo: rojo ? "ROJO" : amarillo ? "AMARILLO" : "VERDE",
    completo: cumplidos.length === obligatorios.length,
  };
}
