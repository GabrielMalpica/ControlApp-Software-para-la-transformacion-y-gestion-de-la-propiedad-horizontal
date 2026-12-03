// src/services/evidenciasModulos.ts
//
// Dueños de archivos de Drive de los módulos Piscinas y Comercial, para
// `EvidenciaAccesoService`. Cada fuente devuelve los ids de Drive que guarda
// y la regla de acceso (permisos y conjunto). Un módulo nuevo que guarde
// enlaces de Drive se agrega aquí; si no, `GET /evidencias/:fileId` responde 404.
import type { PrismaClient } from "@prisma/client";

import { idsDriveEnTexto, type DuenoModulo } from "./EvidenciaAccesoService";

export type CoincidenciaModulo = { ids: string[]; dueno: DuenoModulo };

function urlDrive(fileId: string) {
  return `https://drive.google.com/file/d/${fileId}/view`;
}

function ids(valores: Array<string | null | undefined>): string[] {
  return [...new Set(valores.flatMap((v) => idsDriveEnTexto(v)))];
}

export async function buscarDuenosModulos(
  prisma: PrismaClient,
  fileIds: string[],
  limite: number,
): Promise<CoincidenciaModulo[]> {
  if (!fileIds.length) return [];
  const conUrl = fileIds.map(urlDrive);

  const [mediciones, laboratorios, novedades, solicitudes, envios, decisiones, entregas] = await Promise.all([
    prisma.medicionPiscina.findMany({
      where: { evidencias: { hasSome: conUrl } },
      select: { id: true, empresaId: true, conjuntoId: true, piscinaId: true, evidencias: true },
      take: limite,
    }),
    prisma.resultadoLaboratorio.findMany({
      where: { OR: fileIds.map((fileId) => ({ archivoUrl: { contains: fileId } })) },
      select: { id: true, empresaId: true, conjuntoId: true, piscinaId: true, archivoUrl: true },
      take: limite,
    }),
    prisma.novedadOperativa.findMany({
      where: { evidencias: { hasSome: conUrl } },
      select: { id: true, empresaId: true, conjuntoId: true, evidencias: true },
      take: limite,
    }),
    prisma.solicitudCotizacion.findMany({
      where: { evidencias: { hasSome: conUrl } },
      select: { id: true, empresaId: true, evidencias: true, cliente: { select: { conjuntoId: true } } },
      take: limite,
    }),
    prisma.cotizacionEnvio.findMany({
      where: { evidencias: { hasSome: conUrl } },
      select: { id: true, evidencias: true, version: { select: { cotizacion: { select: { empresaId: true, cliente: { select: { conjuntoId: true } } } } } } },
      take: limite,
    }),
    prisma.cotizacionDecision.findMany({
      where: { evidencias: { hasSome: conUrl } },
      select: { id: true, evidencias: true, version: { select: { cotizacion: { select: { empresaId: true, cliente: { select: { conjuntoId: true } } } } } } },
      take: limite,
    }),
    prisma.ordenServicioEntrega.findMany({
      where: { evidencias: { hasSome: conUrl } },
      select: { id: true, evidencias: true, orden: { select: { empresaId: true, conjuntoId: true } } },
      take: limite,
    }),
  ]);

  const resultado: CoincidenciaModulo[] = [];
  for (const m of mediciones) {
    resultado.push({
      ids: ids(m.evidencias),
      dueno: { entidad: "MedicionPiscina", id: m.id, empresaId: m.empresaId, conjuntoId: m.conjuntoId, piscinaId: m.piscinaId, permisos: ["piscinas.ver"] },
    });
  }
  for (const l of laboratorios) {
    resultado.push({
      ids: ids([l.archivoUrl]),
      dueno: {
        entidad: "ResultadoLaboratorio",
        id: l.id,
        empresaId: l.empresaId,
        conjuntoId: l.conjuntoId,
        piscinaId: l.piscinaId,
        permisos: ["piscinas.ver"],
      },
    });
  }
  for (const n of novedades) {
    resultado.push({
      ids: ids(n.evidencias),
      dueno: {
        entidad: "NovedadOperativa",
        id: n.id,
        empresaId: n.empresaId,
        conjuntoId: n.conjuntoId,
        piscinaId: null,
        permisos: ["novedades.ver", "cotizaciones.ver"],
      },
    });
  }
  // Soportes comerciales: los ve quien ve cotizaciones de la empresa (el
  // conjunto no limita: muchos clientes comerciales no son conjuntos).
  const comercial = (entidad: string, id: number, empresaId: string, evidencias: string[], permisos: string[]) =>
    resultado.push({ ids: ids(evidencias), dueno: { entidad, id, empresaId, conjuntoId: null, piscinaId: null, permisos } });
  for (const s of solicitudes) comercial("SolicitudCotizacion", s.id, s.empresaId, s.evidencias, ["cotizaciones.ver"]);
  for (const e of envios) comercial("CotizacionEnvio", e.id, e.version.cotizacion.empresaId, e.evidencias, ["cotizaciones.ver"]);
  for (const d of decisiones) comercial("CotizacionDecision", d.id, d.version.cotizacion.empresaId, d.evidencias, ["cotizaciones.ver"]);
  for (const e of entregas) comercial("OrdenServicioEntrega", e.id, e.orden.empresaId, e.evidencias, ["ordenes_servicio.ver"]);
  return resultado;
}
