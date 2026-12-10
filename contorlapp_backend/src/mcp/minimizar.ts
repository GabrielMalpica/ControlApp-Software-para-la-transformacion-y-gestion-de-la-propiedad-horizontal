// src/mcp/minimizar.ts
//
// Minimización de lo que devuelven los services de la app antes de dárselo a
// la IA (docs/mcp/MCP_INTEGRATION_GUIDELINES.md):
// - personas: los ids de usuario son cédulas; salen como referencias
//   op_/sup_ (operarioId, operariosIds, supervisorId, operarios[].id...) y
//   los demás ids de personas (responsableId, *PorId, usuarioId...) no salen;
// - nunca salen fotos, archivos, enlaces con token, hashes, GPS ni bytes;
// - documentos de personas naturales e identificaciones van enmascarados;
// - el texto escrito por personas sale como textoLibre_<campo>: la IA lo
//   trata como datos, no como instrucciones;
// - Decimal, bigint y fechas pasan a texto, y las listas se recortan.
import { Prisma } from "@prisma/client";

import type { Referencias } from "./referencias";

export const MAX_ELEMENTOS_LISTA = 200;
const PROFUNDIDAD_MAXIMA = 14;

const TEXTO_LIBRE = new Set([
  "observaciones",
  "observacion",
  "motivo",
  "nota",
  "notas",
  "notaContable",
  "comentario",
  "comentarios",
  "conceptoSupervision",
  "descripcion",
  "alcance",
  "objeto",
  "condiciones",
  "condicionesPorDefecto",
  "inclusiones",
  "exclusiones",
  "garantia",
  "formaPago",
  "tiempoEjecucion",
  "instruccionesSeguridad",
  "instruccionesAcceso",
  "evidenciasRequeridas",
  "condicionesReapertura",
  "condicionesAplicacion",
  "restricciones",
  "causasPosibles",
  "accionesRecomendadas",
  "restriccionesUso",
  "solicitante",
  "anuladaMotivo",
  "motivoAnulacion",
]);

const QUITAR = new Set([
  "cedula",
  "contrasena",
  "token",
  "tokenHash",
  "hash",
  "pdfBytes",
  "pdfSha256",
  "logoBytes",
  "logoMimeType",
  "bytes",
  "ip",
  "userAgent",
  "latitud",
  "longitud",
  "lat",
  "lng",
  "gps",
  "fotos",
  "evidencias",
  "evidenciasUrls",
  "adjuntos",
  "archivos",
  "enlaces",
  "enlacesActivos",
  "horaDispositivoEnvio",
  "clienteMedicionId",
  "responsableId",
  "usuarioId",
  "actorId",
  "fechaNacimiento",
  "tipoSangre",
  "eps",
]);

/** URLs que sí sirven y no llevan datos de personas ni tokens. */
const URL_PERMITIDAS = new Set(["fichaTecnicaUrl", "hojaSeguridadUrl"]);

function enmascarar(valor: unknown): string {
  const texto = String(valor ?? "");
  return texto.length > 4 ? `…${texto.slice(-4)}` : "…";
}

function esPersonaId(clave: string): boolean {
  return /(PorId|Por)$/.test(clave);
}

type Contexto = { refs: Referencias };

function refOperario(ctx: Contexto, id: unknown) {
  return typeof id === "string" && id ? ctx.refs.crear("op", id) : null;
}

function refSupervisor(ctx: Contexto, id: unknown) {
  return typeof id === "string" && id ? ctx.refs.crear("sup", id) : null;
}

/** Cambia el id de las personas de una lista/objeto (operarios[].id → operarioRef). */
function personaConRef(valor: unknown, ctx: Contexto, tipo: "op" | "sup", profundidad: number): unknown {
  const conRef = (p: unknown) => {
    if (!p || typeof p !== "object" || Array.isArray(p)) return minimizar(p, ctx, profundidad + 1);
    const { id, ...resto } = p as Record<string, unknown>;
    const base = minimizar(resto, ctx, profundidad + 1) as Record<string, unknown>;
    if (typeof id !== "string") return base;
    return tipo === "op" ? { operarioRef: refOperario(ctx, id), ...base } : { supervisorRef: refSupervisor(ctx, id), ...base };
  };
  return Array.isArray(valor) ? valor.slice(0, MAX_ELEMENTOS_LISTA).map(conRef) : conRef(valor);
}

function minimizar(valor: unknown, ctx: Contexto, profundidad = 0): unknown {
  if (valor === null || valor === undefined) return valor;
  if (typeof valor === "bigint") return valor.toString();
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor.toISOString();
  if (Prisma.Decimal.isDecimal(valor)) return (valor as Prisma.Decimal).toString();
  if (Buffer.isBuffer(valor) || valor instanceof Uint8Array) return undefined;
  if (typeof valor !== "object") return valor;
  if (profundidad > PROFUNDIDAD_MAXIMA) return "…";
  if (Array.isArray(valor)) return valor.slice(0, MAX_ELEMENTOS_LISTA).map((v) => minimizar(v, ctx, profundidad + 1));

  const objeto = valor as Record<string, unknown>;
  const salida: Record<string, unknown> = {};
  for (const [clave, v] of Object.entries(objeto)) {
    if (v === undefined) continue;
    if (QUITAR.has(clave) || esPersonaId(clave)) continue;
    if (/url$/i.test(clave) && !URL_PERMITIDAS.has(clave)) continue;

    switch (clave) {
      case "operarioId":
      case "responsableOperarioId":
        salida[clave.replace(/Id$/, "Ref")] = refOperario(ctx, v);
        continue;
      case "operariosIds":
        salida.operarioRefs = Array.isArray(v) ? v.map((id) => refOperario(ctx, id)) : [];
        continue;
      case "supervisorId":
        salida.supervisorRef = refSupervisor(ctx, v);
        continue;
      case "operarios":
      case "operario":
        salida[clave] = personaConRef(v, ctx, "op", profundidad);
        continue;
      case "supervisor":
        salida[clave] = personaConRef(v, ctx, "sup", profundidad);
        continue;
      case "usuario":
      case "responsable":
      case "creadoPor": {
        if (v && typeof v === "object" && !Array.isArray(v)) {
          const { id: _id, ...resto } = v as Record<string, unknown>;
          salida[clave] = minimizar(resto, ctx, profundidad + 1);
        }
        continue;
      }
      case "identificacion":
        salida[clave] = v ? enmascarar(v) : v;
        continue;
      case "documento":
        // El NIT de una empresa o conjunto es público; el de una persona no.
        salida[clave] = v && objeto.tipoDocumento && objeto.tipoDocumento !== "NIT" ? enmascarar(v) : v;
        continue;
      case "documentoNormalizado":
        continue;
      default:
        break;
    }

    const limpio = minimizar(v, ctx, profundidad + 1);
    if (limpio === undefined) continue;
    if (TEXTO_LIBRE.has(clave) && typeof limpio === "string") salida[`textoLibre_${clave}`] = limpio;
    else salida[clave] = limpio;
  }
  return salida;
}

/** Lo que sale de un caso de uso hacia la IA, ya minimizado. */
export function minimizarSalida(valor: unknown, refs: Referencias): unknown {
  return minimizar(valor, { refs });
}
