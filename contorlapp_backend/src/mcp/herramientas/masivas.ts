// src/mcp/herramientas/masivas.ts
//
// Operaciones masivas para gerentes: cargar conjuntos completos, crear
// preventivas, correctivas, compromisos, administradores y supervisores, y
// registrar avances o cierres de compromisos, muchos a la vez.
// Mismo modelo que el resto del MCP:
// - `previsualizar_*` ejecuta el lote con las reglas de la app y lo deshace:
//   no escribe nada y devuelve un confirmacionId;
// - `confirmar_operacion` lo ejecuta en una transaccion (todo o nada);
// - los lotes grandes esperan la aprobacion del gerente dentro de ControlApp;
// - las personas van por referencia (op_, sup_, adm_), nunca por cedula, salvo
//   las cedulas de personas NUEVAS que el gerente escribe.
// Nada elimina informacion.
import { z } from "zod";

import { ConjuntoCompletoMcpDTO, type ConjuntoCompletoLote } from "../../aplicacion/cargaConjuntos";
import { NuevoCompromisoMcpDTO, SeguimientoCompromisoMcpDTO } from "../../aplicacion/compromisos";
import { NuevaCorrectivaMcpDTO, type CorrectivaLote } from "../../aplicacion/correctivas";
import * as inventario from "../../aplicacion/inventario";
import * as lugares from "../../aplicacion/lugares";
import * as personalLote from "../../aplicacion/personalLote";
import { listarPreventivas, NuevaPreventivaMcpDTO, type PreventivaLote } from "../../aplicacion/preventivas";
import { UMBRALES_APROBACION } from "../operaciones";
import { previsualizar } from "./cambios";
import { definirHerramienta, type ContextoHerramienta } from "./tipos";

const conjuntoId = z.string().trim().min(1).max(40).describe("NIT del conjunto (de listar_conjuntos).");
const AVISO_LOTE =
  "No cambia nada: valida TODO el lote con las reglas de ControlApp y devuelve un confirmacionId. Si una fila falla no se guarda ninguna; corrige y vuelve a previsualizar.";

function refsOperarios(ctx: ContextoHerramienta, refs: string[] | undefined): string[] {
  return [...new Set((refs ?? []).map((r) => ctx.refs.resolver(r, "op")))];
}

function refSupervisor(ctx: ContextoHerramienta, ref: string | undefined): string | null {
  return ref ? ctx.refs.resolver(ref, "sup") : null;
}

export const herramientasMasivas = [
  /* -------------------------------- lecturas -------------------------------- */

  definirHerramienta({
    nombre: "consultar_estructura_conjunto",
    titulo: "Ubicaciones, zonas y áreas de un conjunto",
    descripcion:
      "Árbol de lugares de un conjunto (ubicación → zona → área) con los nombres exactos que aceptan las preventivas y correctivas en lote.",
    modulo: "conjuntos",
    version: 1,
    scope: "conjuntos:read",
    riesgo: "LECTURA",
    entrada: z.object({ conjuntoId }).strict(),
    ejecutar: async (ctx, args) => ({ datos: await lugares.estructuraConjunto(ctx.prisma, ctx.accion, args.conjuntoId) }),
  }),

  definirHerramienta({
    nombre: "listar_catalogo_recursos",
    titulo: "Catálogo de insumos, herramientas y maquinaria",
    descripcion:
      "Insumos (insumoId, nombre, unidad), herramientas y tipos de maquinaria de la empresa, para indicar los recursos de las preventivas en la carga de conjuntos. Sin existencias ni costos.",
    modulo: "inventario",
    version: 1,
    scope: "inventario:read",
    riesgo: "LECTURA",
    entrada: z.object({ texto: z.string().trim().max(80).optional().describe("Parte del nombre.") }).strict(),
    ejecutar: async (ctx, args) => ({ datos: await inventario.catalogoRecursos(ctx.prisma, ctx.accion, args) }),
  }),

  definirHerramienta({
    nombre: "listar_administradores",
    titulo: "Listar administradores",
    descripcion:
      "Administradores (clientes) de los conjuntos de la empresa con sus conjuntos. Devuelve administradorRef (adm_...) para asignarlos a conjuntos; nunca la cédula.",
    modulo: "personal",
    version: 1,
    scope: "personal:read",
    riesgo: "LECTURA",
    entrada: z
      .object({ conjuntoId: conjuntoId.optional(), texto: z.string().trim().max(80).optional().describe("Parte del nombre.") })
      .strict(),
    ejecutar: async (ctx, args) => {
      const lista = await personalLote.listarAdministradores(ctx.prisma, ctx.accion, args);
      return {
        datos: {
          administradores: lista.map(({ administradorId, ...resto }) => ({
            administradorRef: ctx.refs.crear("adm", administradorId),
            ...resto,
          })),
        },
      };
    },
  }),

  definirHerramienta({
    nombre: "listar_preventivas",
    titulo: "Preventivas de un conjunto",
    descripcion:
      "Definiciones de tareas preventivas de un conjunto (lugar, frecuencia, día, duración, responsables). Úsala antes de crear preventivas para no duplicarlas.",
    modulo: "tareas",
    version: 1,
    scope: "tareas:read",
    riesgo: "LECTURA",
    entrada: z.object({ conjuntoId, texto: z.string().trim().max(80).optional().describe("Parte de la descripción.") }).strict(),
    ejecutar: async (ctx, args) => {
      const out = await listarPreventivas(ctx.prisma, ctx.accion, args);
      return {
        datos: {
          ...out,
          preventivas: out.preventivas.map(({ operariosIds, supervisorId, ...p }) => ({
            ...p,
            operarioRefs: operariosIds.map((id) => ctx.refs.crear("op", id)),
            supervisorRef: supervisorId ? ctx.refs.crear("sup", supervisorId) : null,
          })),
        },
      };
    },
  }),

  /* ----------------------------- previsualizar ----------------------------- */

  definirHerramienta({
    nombre: "previsualizar_cargar_conjuntos",
    titulo: "Previsualizar carga de conjuntos completos",
    descripcion: `Crea de una vez uno o varios conjuntos (máximo 10) con sus ubicaciones → zonas → áreas, horarios, operarios nuevos o existentes y preventivas con insumos, maquinaria y herramientas (las mismas reglas de la plantilla de Excel). ${AVISO_LOTE} Más de ${UMBRALES_APROBACION.conjuntos} conjuntos o más de ${UMBRALES_APROBACION.operariosNuevosEnCarga} operarios nuevos requieren la aprobación del gerente en ControlApp. Un operario nuevo se escribe en operariosNuevos de un solo conjunto; si también trabaja en conjuntos posteriores del lote, pon su cédula en operarioCedulas de las preventivas de esos conjuntos. Los operarios que ya existen van por operarioRef. Los administradores se asignan después con previsualizar_crear_administradores o previsualizar_asignar_administradores si aún no existen. Valor del contrato y ubicación en el mapa se completan en ControlApp.`,
    modulo: "conjuntos",
    version: 1,
    scope: "conjuntos:write",
    riesgo: "ESCRITURA",
    entrada: z.object({ conjuntos: z.array(ConjuntoCompletoMcpDTO).min(1).max(10) }).strict(),
    ejecutar: (ctx, args) => {
      const lote: ConjuntoCompletoLote[] = args.conjuntos.map(
        ({ administradorRef, supervisorRef, operariosExistentesRefs, preventivas, ...c }) => ({
          ...c,
          administradorId: administradorRef ? ctx.refs.resolver(administradorRef, "adm") : null,
          supervisorId: refSupervisor(ctx, supervisorRef),
          operariosExistentesIds: refsOperarios(ctx, operariosExistentesRefs),
          preventivas: preventivas.map(({ operarioRefs, supervisorRef: sup, ...p }) => ({
            ...p,
            operariosExistentesIds: refsOperarios(ctx, operarioRefs),
            supervisorId: refSupervisor(ctx, sup),
          })),
        }),
      );
      return previsualizar(ctx, "cargar_conjuntos", { conjuntos: lote });
    },
  }),

  definirHerramienta({
    nombre: "previsualizar_crear_preventivas",
    titulo: "Previsualizar creación de preventivas",
    descripcion: `Crea tareas preventivas (rutinas) en uno o varios conjuntos existentes, máximo 300 por lote. El lugar va por nombre (consultar_estructura_conjunto); responsables por operarioRefs, plazaIds o supervisorRef. ${AVISO_LOTE} Más de ${UMBRALES_APROBACION.preventivasPorConjunto} en un mismo conjunto requieren la aprobación del gerente en ControlApp (al aprobarlas allá se crean solas). Entran al cronograma desde el próximo borrador que se genere.`,
    modulo: "tareas",
    version: 1,
    scope: "tareas:write",
    riesgo: "ESCRITURA",
    entrada: z.object({ preventivas: z.array(NuevaPreventivaMcpDTO).min(1).max(300) }).strict(),
    ejecutar: (ctx, args) => {
      const filas: PreventivaLote[] = args.preventivas.map(({ operarioRefs, plazaIds, supervisorRef, ...p }) => ({
        ...p,
        operariosIds: refsOperarios(ctx, operarioRefs),
        plazaIds: [...new Set(plazaIds ?? [])],
        supervisorId: refSupervisor(ctx, supervisorRef),
      }));
      return previsualizar(ctx, "crear_preventivas", { filas });
    },
  }),

  definirHerramienta({
    nombre: "previsualizar_crear_correctivas",
    titulo: "Previsualizar actividades correctivas",
    descripcion: `Programa actividades correctivas (puntuales) con fecha y hora en el cronograma publicado, máximo 100 por lote, con las reglas de la app: festivos, disponibilidad, límite semanal y choques con otras tareas (incluidas las del mismo lote). No reemplaza tareas existentes: si choca, la fila falla y sugiere un hueco libre; los reemplazos se hacen en ControlApp. ${AVISO_LOTE} Más de ${UMBRALES_APROBACION.correctivas} requieren la aprobación del gerente en ControlApp.`,
    modulo: "tareas",
    version: 1,
    scope: "tareas:write",
    riesgo: "ESCRITURA",
    entrada: z.object({ correctivas: z.array(NuevaCorrectivaMcpDTO).min(1).max(100) }).strict(),
    ejecutar: (ctx, args) => {
      const filas: CorrectivaLote[] = args.correctivas.map(({ operarioRefs, supervisorRef, ...c }) => ({
        ...c,
        operariosIds: refsOperarios(ctx, operarioRefs),
        supervisorId: refSupervisor(ctx, supervisorRef),
      }));
      return previsualizar(ctx, "crear_correctivas", { filas });
    },
  }),

  definirHerramienta({
    nombre: "previsualizar_crear_compromisos",
    titulo: "Previsualizar creación de compromisos",
    descripcion: `Crea varios compromisos (PQRS) en uno o varios conjuntos, máximo 200. Rechaza títulos repetidos con uno abierto del mismo conjunto. ${AVISO_LOTE} Más de ${UMBRALES_APROBACION.compromisosNuevos} requieren la aprobación del gerente en ControlApp.`,
    modulo: "compromisos",
    version: 1,
    scope: "compromisos:write",
    riesgo: "ESCRITURA",
    entrada: z.object({ compromisos: z.array(NuevoCompromisoMcpDTO).min(1).max(200) }).strict(),
    ejecutar: (ctx, args) => previsualizar(ctx, "crear_compromisos", { filas: args.compromisos }),
  }),

  definirHerramienta({
    nombre: "previsualizar_seguimiento_compromisos",
    titulo: "Previsualizar avance o cierre de compromisos",
    descripcion: `Registra el avance (cambio de estado con observación) o el cierre de varios compromisos, máximo 200 (compromisoId de listar_compromisos). Cerrar exige observación y no se deshace. Cada avance queda en el historial del compromiso y avisa al administrador del conjunto; las fotos de evidencia se suben en ControlApp. Valida todo sin cambiar nada y devuelve un confirmacionId. Más de ${UMBRALES_APROBACION.avancesCompromisos} requieren la aprobación del gerente en ControlApp.`,
    modulo: "compromisos",
    version: 1,
    scope: "compromisos:write",
    riesgo: "ESCRITURA",
    entrada: z.object({ avances: z.array(SeguimientoCompromisoMcpDTO).min(1).max(200) }).strict(),
    ejecutar: (ctx, args) => previsualizar(ctx, "seguimiento_compromisos", { filas: args.avances }),
  }),

  definirHerramienta({
    nombre: "previsualizar_crear_administradores",
    titulo: "Previsualizar creación de administradores",
    descripcion: `Crea administradores (clientes) y los deja a cargo de sus conjuntos, máximo 50. Cada uno necesita al menos un conjunto; si el conjunto ya tiene administrador, indica reemplazar: true. ${AVISO_LOTE} Reemplazos o más de ${UMBRALES_APROBACION.administradores} requieren la aprobación del gerente en ControlApp. Quedan sin contraseña utilizable: el gerente la restablece en la app.`,
    modulo: "personal",
    version: 1,
    scope: "personal:write",
    riesgo: "ESCRITURA",
    entrada: z.object({ administradores: z.array(personalLote.NuevoAdministradorMcpDTO).min(1).max(50) }).strict(),
    ejecutar: (ctx, args) => previsualizar(ctx, "crear_administradores", { filas: args.administradores }),
  }),

  definirHerramienta({
    nombre: "previsualizar_asignar_administradores",
    titulo: "Previsualizar asignación de administradores",
    descripcion: `Pone administradores existentes (administradorRef de listar_administradores) a cargo de conjuntos, máximo 100. Si el conjunto ya tiene otro, indica reemplazar: true (el anterior deja de verlo). ${AVISO_LOTE} Reemplazos o más de ${UMBRALES_APROBACION.asignacionesAdministrador} requieren la aprobación del gerente en ControlApp.`,
    modulo: "personal",
    version: 1,
    scope: "personal:write",
    riesgo: "ESCRITURA",
    entrada: z
      .object({
        asignaciones: z
          .array(
            z
              .object({
                conjuntoId,
                administradorRef: z.string().max(200).describe("adm_... de listar_administradores."),
                reemplazar: z.boolean().default(false),
              })
              .strict(),
          )
          .min(1)
          .max(100),
      })
      .strict(),
    ejecutar: (ctx, args) =>
      previsualizar(ctx, "asignar_administradores", {
        filas: args.asignaciones.map((a) => ({
          conjuntoId: a.conjuntoId,
          administradorId: ctx.refs.resolver(a.administradorRef, "adm"),
          reemplazar: a.reemplazar,
        })),
      }),
  }),

  definirHerramienta({
    nombre: "previsualizar_crear_supervisores",
    titulo: "Previsualizar creación de supervisores",
    descripcion: `Crea supervisores de la empresa, máximo 50. ${AVISO_LOTE} Más de ${UMBRALES_APROBACION.supervisores} requieren la aprobación del gerente en ControlApp. Quedan sin contraseña utilizable: el gerente la restablece en la app.`,
    modulo: "personal",
    version: 1,
    scope: "personal:write",
    riesgo: "ESCRITURA",
    entrada: z.object({ supervisores: z.array(personalLote.NuevoSupervisorMcpDTO).min(1).max(50) }).strict(),
    ejecutar: (ctx, args) => previsualizar(ctx, "crear_supervisores", { filas: args.supervisores }),
  }),
];
