// src/mcp/esquemaJson.ts
//
// El SDK del MCP publica la entrada de cada herramienta como JSON Schema, y
// zod no puede representar fechas (`z.coerce.date()` de los DTO de la app).
// `paraMcp` copia un esquema cambiando cada fecha por un texto ISO 8601 y
// quitando las reglas de objeto (refine/superRefine), que suelen leer esas
// fechas como Date: el caso de uso vuelve a validar con el DTO de la app
// (fechas, reglas y todo) antes de llamar al service, así que no se pierde
// ninguna regla. Lo demás (strict, mínimos, máximos, enums) se conserva.
import { z } from "zod";

const ISO_8601 = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

export const fechaIsoMcp = z
  .string()
  .trim()
  .regex(ISO_8601, "Fecha ISO 8601: AAAA-MM-DD o AAAA-MM-DDTHH:mm con zona (p. ej. 2026-12-15T08:00:00-05:00).")
  .describe("Fecha ISO 8601 (hora de Colombia: -05:00).");

type Esquema = z.ZodType;
type DefZod = Record<string, unknown> & { type: string };

const COPIAS = new WeakMap<object, Esquema>();

function def(esquema: Esquema): DefZod {
  return (esquema as unknown as { _zod: { def: DefZod } })._zod.def;
}

function clonar(esquema: Esquema, nuevo: DefZod): Esquema {
  return (esquema as unknown as { clone(d: DefZod): Esquema }).clone(nuevo);
}

function convertir(esquema: Esquema): Esquema {
  const previa = COPIAS.get(esquema);
  if (previa) return previa;
  const d = def(esquema);
  let salida: Esquema = esquema;
  switch (d.type) {
    case "date":
      salida = fechaIsoMcp;
      break;
    case "optional":
    case "nullable":
    case "default":
    case "prefault":
    case "nonoptional":
    case "readonly":
    case "catch": {
      const interno = convertir(d.innerType as Esquema);
      if (interno !== d.innerType) salida = clonar(esquema, { ...d, innerType: interno });
      break;
    }
    case "array": {
      const elemento = convertir(d.element as Esquema);
      if (elemento !== d.element) salida = clonar(esquema, { ...d, element: elemento });
      break;
    }
    case "object": {
      const forma = d.shape as Record<string, Esquema>;
      const nueva: Record<string, Esquema> = {};
      let cambio = Array.isArray(d.checks) && d.checks.length > 0;
      for (const [clave, campo] of Object.entries(forma)) {
        nueva[clave] = convertir(campo);
        if (nueva[clave] !== campo) cambio = true;
      }
      if (cambio) salida = clonar(esquema, { ...d, shape: nueva, checks: [] });
      break;
    }
    case "union": {
      const opciones = (d.options as Esquema[]).map(convertir);
      if (opciones.some((o, i) => o !== (d.options as Esquema[])[i])) salida = clonar(esquema, { ...d, options: opciones });
      break;
    }
    case "pipe": {
      const entrada = convertir(d.in as Esquema);
      const salidaPipe = convertir(d.out as Esquema);
      if (entrada !== d.in || salidaPipe !== d.out) salida = clonar(esquema, { ...d, in: entrada, out: salidaPipe });
      break;
    }
    case "record": {
      const valor = convertir(d.valueType as Esquema);
      if (valor !== d.valueType) salida = clonar(esquema, { ...d, valueType: valor });
      break;
    }
    default:
      break;
  }
  COPIAS.set(esquema, salida);
  return salida;
}

/** Copia del esquema que el SDK puede publicar como JSON Schema (ver arriba). */
export function paraMcp<T extends z.ZodObject<any>>(esquema: T): T {
  return convertir(esquema) as T;
}
