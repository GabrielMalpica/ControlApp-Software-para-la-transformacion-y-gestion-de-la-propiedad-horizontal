// src/mcp/herramientas/conjuntosGestion.ts
//
// Conjuntos YA creados: un lote de acciones (datos y contrato, horarios,
// punto del mapa, agregar o renombrar lugares, operarios del conjunto,
// plazas, preventivas, inactivar) que se previsualiza y se confirma todo o
// nada, y el plano del conjunto (imagen en Base64 o enlace de un solo uso).
// Las personas van por referencia (op_, sup_), nunca por cédula.
import { z } from "zod";

import { errorAplicacion } from "../../aplicacion/contexto";
import { ESQUEMAS_CONJUNTOS } from "../../aplicacion/conjuntosLote";
import { guardarPlanoConjunto } from "../../aplicacion/planoConjunto";
import { PREVENTIVAS_POR_CONJUNTO_SIN_APROBACION } from "../../aplicacion/preventivas";
import { paraMcp } from "../esquemaJson";
import { UMBRALES_APROBACION } from "../operaciones";
import { crearEnlacePlano } from "../planoPublico";
import { previsualizar } from "./cambios";
import { definirHerramienta, type ContextoHerramienta } from "./tipos";

const MAX_ACCIONES = 100;
const conjuntoId = z.string().trim().min(1).max(40).describe("NIT del conjunto (de listar_conjuntos).");
const operarioRef = z.string().regex(/^op_[A-Za-z0-9_-]+$/, "Referencia op_ de listar_personal.");
const supervisorRef = z.string().regex(/^sup_[A-Za-z0-9_-]+$/, "Referencia sup_ de listar_personal.");

/** Cambia los ids de personas por referencias (también dentro de las preventivas). */
function conReferencias(esquema: z.ZodObject<any>): z.ZodObject<any> {
  const forma: Record<string, z.ZodType> = { ...esquema.shape };
  if ("operarioId" in forma) {
    const opcional = forma.operarioId instanceof z.ZodOptional;
    delete forma.operarioId;
    forma.operarioRef = opcional
      ? operarioRef.optional().describe("Titular (op_ de listar_personal); opcional.")
      : operarioRef.describe("Trabajador (op_ de listar_personal).");
  }
  if ("operariosIds" in forma) {
    delete forma.operariosIds;
    forma.operarioRefs = z.array(operarioRef).max(10).optional().describe("Trabajadores (op_ de listar_personal).");
  }
  if ("supervisorId" in forma) {
    delete forma.supervisorId;
    forma.supervisorRef = supervisorRef.nullable().optional().describe("Supervisor (sup_ de listar_personal).");
  }
  if (forma.preventivas instanceof z.ZodArray) {
    forma.preventivas = z
      .array(conReferencias(forma.preventivas.element as z.ZodObject<any>))
      .min(1)
      .max(300)
      .describe("Preventivas de este conjunto (mismos campos que previsualizar_crear_preventivas, sin conjuntoId).");
  }
  return z.object(forma).strict();
}

function resolverPersonas(ctx: ContextoHerramienta, datos: Record<string, unknown>): Record<string, unknown> {
  const { operarioRef: op, operarioRefs, supervisorRef: sup, preventivas, ...resto } = datos;
  const salida: Record<string, unknown> = { ...resto };
  if (op !== undefined) salida.operarioId = ctx.refs.resolver(String(op), "op");
  if (Array.isArray(operarioRefs)) salida.operariosIds = [...new Set(operarioRefs.map((r) => ctx.refs.resolver(String(r), "op")))];
  if (sup !== undefined) salida.supervisorId = sup ? ctx.refs.resolver(String(sup), "sup") : null;
  if (Array.isArray(preventivas)) salida.preventivas = preventivas.map((p) => resolverPersonas(ctx, p as Record<string, unknown>));
  return salida;
}

const entradaConjuntos = paraMcp(
  z
    .object({
      acciones: z
        .array(
          z.discriminatedUnion(
            "accion",
            ESQUEMAS_CONJUNTOS.map(conReferencias) as unknown as [z.ZodObject<any>, ...z.ZodObject<any>[]],
          ),
        )
        .min(1)
        .max(MAX_ACCIONES)
        .describe("Acciones en orden; cada una con su campo \"accion\"."),
    })
    .strict(),
);

export const herramientasConjuntosGestion = [
  definirHerramienta({
    nombre: "previsualizar_gestionar_conjuntos",
    titulo: "Previsualizar cambios en conjuntos existentes",
    descripcion: [
      "Cambia conjuntos YA creados sin borrarlos ni recrearlos; acciones:",
      "editar_datos (nombre, dirección, correo, servicios, consignas especiales, valor agregado, fechas de contrato),",
      "fijar_horarios (reemplaza el horario de la semana),",
      "fijar_ubicacion_mapa (enlace de Google Maps o latitud/longitud, y radio para la asistencia por QR),",
      "agregar_lugares (ubicación → zonas → áreas; lo que ya existe se reutiliza y nada se borra),",
      "renombrar_lugar (ubicación, zona o área; sus tareas siguen igual),",
      "vincular_operario y desvincular_operario (desvincular también deja vacantes sus plazas en ese conjunto),",
      "crear_plaza (con titular opcional), asignar_plaza, liberar_plaza (con desvincularDelConjunto opcional),",
      "crear_preventivas (las de un conjunto; pueden usar plazaIds \"@alias\" de crear_plaza del mismo lote),",
      "inactivar_conjunto (con fecha de fin de contrato) y reactivar_conjunto.",
      "Para encadenar, pon \"alias\" en crear_plaza y usa \"@alias\" en plazaId/plazaIds.",
      "No cambia nada: ejecuta TODO el lote con las reglas de ControlApp, lo deshace y devuelve un confirmacionId; si una acción falla no se guarda ninguna.",
      `Inactivar un conjunto, más de ${PREVENTIVAS_POR_CONJUNTO_SIN_APROBACION} preventivas de un conjunto o más de ${UMBRALES_APROBACION.accionesConjuntos} acciones esperan la aprobación del gerente en ControlApp (al aprobarlas allá se ejecutan solas).`,
      "Mover lugares de una ubicación a otra o borrarlos queda en la app.",
    ].join(" "),
    modulo: "conjuntos",
    version: 1,
    scope: "conjuntos:write",
    riesgo: "ESCRITURA",
    entrada: entradaConjuntos,
    ejecutar: (ctx, args) =>
      previsualizar(ctx, "gestionar_conjuntos", {
        acciones: (args.acciones as Array<Record<string, unknown>>).map((a) => resolverPersonas(ctx, a)),
      }),
  }),

  definirHerramienta({
    nombre: "subir_plano_conjunto",
    titulo: "Subir el plano de un conjunto",
    descripcion:
      "Plano (mapa) del conjunto en ControlApp; reemplaza el anterior. Sin imagenBase64 devuelve un ENLACE de un solo uso (30 minutos) para que el gerente abra en su navegador o celular y escoja la imagen: úsalo cuando el gerente te adjunta la imagen en el chat, porque no puedes enviar sus bytes. Dale el enlace tal cual y, cuando diga que la subió, revisa con estado_confirmacion. Con imagenBase64 (JPG o PNG, máximo 4 MB) la guarda de una vez: confirma antes con el gerente. Un PDF no sirve: debe exportarse como imagen.",
    modulo: "mapa_areas",
    version: 1,
    scope: "conjuntos:write",
    riesgo: "ESCRITURA",
    destructiva: true,
    entrada: z
      .object({
        conjuntoId,
        imagenBase64: z
          .string()
          .min(1)
          .max(5_600_000)
          .optional()
          .describe("Imagen JPG o PNG en Base64 (sin el prefijo data:). Omítela para recibir el enlace."),
        nombreArchivo: z.string().trim().min(1).max(80).optional(),
      })
      .strict(),
    ejecutar: async (ctx, args) => {
      if (!args.imagenBase64) {
        if (!ctx.urlPublica) throw errorAplicacion(503, "El enlace de subida no está disponible en este servidor.", "NO_DISPONIBLE");
        const enlace = await crearEnlacePlano(
          ctx.prisma,
          { accion: ctx.accion, conexionId: ctx.conexionId, urlPublica: ctx.urlPublica },
          args.conjuntoId,
        );
        return {
          datos: {
            ...enlace,
            siguientePaso:
              "Dale este enlace al gerente para que suba la imagen del plano (JPG o PNG). Sirve una sola vez y vence en 30 minutos. Cuando diga que la subió, consulta estado_confirmacion con el confirmacionId.",
          },
          entidades: [{ tipo: "Conjunto", id: args.conjuntoId }],
        };
      }
      const limpio = args.imagenBase64.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(limpio)) throw errorAplicacion(400, "imagenBase64 no es Base64 válido.", "VALIDACION");
      const hecho = await guardarPlanoConjunto(ctx.prisma, ctx.accion, {
        conjuntoId: args.conjuntoId,
        bytes: Buffer.from(limpio, "base64"),
        nombreArchivo: args.nombreArchivo,
      });
      return { datos: hecho, entidades: [{ tipo: "Conjunto", id: args.conjuntoId }] };
    },
  }),
];
