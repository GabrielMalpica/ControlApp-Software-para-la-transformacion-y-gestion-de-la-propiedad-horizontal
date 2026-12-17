// src/mcp/herramientas/modulos.ts
//
// Cotizaciones y órdenes de servicio (módulo 02), Piscinas (módulo 01) y hoja
// de vida de operarios. Cada módulo tiene:
// - una consulta con `que` (incluye "guia": cómo se configura el módulo y lo
//   que le falta a la empresa) que devuelve lo mismo que la app, minimizado;
// - herramientas `previsualizar_*` que reciben un LOTE de acciones (las mismas
//   de la app), lo ejecutan y lo deshacen, y devuelven un confirmacionId;
//   `confirmar_operacion` lo ejecuta todo o nada. Lo contable, contractual o
//   sanitario espera además la aprobación del gerente en ControlApp.
// Las personas van por referencia (op_, sup_), nunca por cédula, salvo las de
// operarios NUEVOS que el gerente escribe en la hoja de vida.
import { z } from "zod";

import * as comercial from "../../aplicacion/comercial";
import { errorAplicacion } from "../../aplicacion/contexto";
import * as hojaVida from "../../aplicacion/hojaVida";
import * as piscinas from "../../aplicacion/piscinas";
import { fechaIsoMcp, paraMcp } from "../esquemaJson";
import { minimizarSalida } from "../minimizar";
import { UMBRALES_APROBACION } from "../operaciones";
import { previsualizar } from "./cambios";
import { definirHerramienta, type ContextoHerramienta } from "./tipos";

const MAX_ACCIONES = 100;
const AVISO_LOTE =
  "No cambia nada: ejecuta TODO el lote con las reglas de ControlApp, lo deshace y devuelve un confirmacionId con lo que hará cada acción. Si una acción falla no se guarda ninguna; corrige y vuelve a previsualizar. Usa \"alias\" para encadenar: lo que crea una acción se usa en las siguientes con \"@alias\" en el campo de id.";
const AVISO_FILAS =
  "No cambia nada: valida todas las filas, ejecuta el lote con las reglas de ControlApp, lo deshace y devuelve un confirmacionId. Si una fila falla no se guarda ninguna; corrige y vuelve a previsualizar.";
const APROBACION_MODULO = `Más de ${UMBRALES_APROBACION.accionesModulo} acciones, o cualquier acción marcada como sensible, esperan además la aprobación del gerente en ControlApp.`;

const operarioRef = z.string().regex(/^op_[A-Za-z0-9_-]+$/, "Referencia op_ de listar_personal.");
const supervisorRef = z.string().regex(/^sup_[A-Za-z0-9_-]+$/, "Referencia sup_ de listar_personal.");
const personaRef = z.string().regex(/^(op|sup)_[A-Za-z0-9_-]+$/, "Referencia op_ o sup_ de listar_personal.");

/** Cambia los ids de personas de una acción por referencias op_/sup_. */
function conReferencias(esquema: z.ZodObject<any>): z.ZodObject<any> {
  const forma: Record<string, z.ZodType> = { ...esquema.shape };
  let cambia = false;
  if ("operariosIds" in forma) {
    delete forma.operariosIds;
    forma.operarioRefs = z.array(operarioRef).max(30).optional().describe("Trabajadores (op_ de listar_personal).");
    cambia = true;
  }
  if ("responsableOperarioId" in forma) {
    delete forma.responsableOperarioId;
    forma.responsableOperarioRef = operarioRef.nullable().optional().describe("Trabajador responsable en sitio (op_).");
    cambia = true;
  }
  if ("supervisorId" in forma) {
    delete forma.supervisorId;
    forma.supervisorRef = supervisorRef.nullable().optional().describe("Supervisor (sup_ de listar_personal).");
    cambia = true;
  }
  if ("medidaPorId" in forma) {
    delete forma.medidaPorId;
    forma.medidaPorRef = personaRef
      .optional()
      .describe("Quién midió de verdad (op_ o sup_; los operarios de la tarea salen en tomas_pendientes). Si falta, queda quien registra.");
    cambia = true;
  }
  return cambia ? z.object(forma).strict() : esquema;
}

function resolverPersonas(ctx: ContextoHerramienta, accion: Record<string, unknown>): Record<string, unknown> {
  const { operarioRefs, responsableOperarioRef, supervisorRef: sup, medidaPorRef, ...resto } = accion;
  const salida: Record<string, unknown> = { ...resto };
  if (Array.isArray(operarioRefs)) salida.operariosIds = [...new Set(operarioRefs.map((r) => ctx.refs.resolver(String(r), "op")))];
  if (responsableOperarioRef !== undefined) {
    salida.responsableOperarioId = responsableOperarioRef ? ctx.refs.resolver(String(responsableOperarioRef), "op") : null;
  }
  if (sup !== undefined) salida.supervisorId = sup ? ctx.refs.resolver(String(sup), "sup") : null;
  if (typeof medidaPorRef === "string") {
    salida.medidaPorId = ctx.refs.resolver(medidaPorRef, medidaPorRef.startsWith("sup_") ? "sup" : "op");
  }
  return salida;
}

function entradaLote(esquemas: readonly z.ZodObject<any>[]) {
  const opciones = esquemas.map(conReferencias) as unknown as [z.ZodObject<any>, ...z.ZodObject<any>[]];
  return paraMcp(
    z
      .object({
        acciones: z
          .array(z.discriminatedUnion("accion", opciones))
          .min(1)
          .max(MAX_ACCIONES)
          .describe("Acciones en orden; cada una con su campo \"accion\"."),
      })
      .strict(),
  );
}

function prepararAcciones(ctx: ContextoHerramienta, acciones: Array<Record<string, unknown>>) {
  return acciones.map((a) => resolverPersonas(ctx, a)) as Array<{ accion: string } & Record<string, unknown>>;
}

const fechaFiltro = fechaIsoMcp.optional();

export const herramientasModulos = [
  /* ------------------------- Cotizaciones y órdenes ------------------------- */

  definirHerramienta({
    nombre: "consultar_comercial",
    titulo: "Cotizaciones, órdenes y configuración comercial",
    descripcion:
      "Consulta el módulo de Cotizaciones y órdenes de servicio con las reglas de la app. EMPIEZA con que=\"guia\": explica el flujo completo, qué falta configurar en la empresa y las reglas. Otras consultas: panel, lineas, tratamientos (AIU/IVA y si están validados), catalogo (conceptos con precio; filtro lineaCodigo), clientes (buscar), cliente (id), solicitudes (estado), cotizaciones (estado, lineaCodigo, clienteId, buscar, desde, hasta), cotizacion (id: versiones, ítems y totales calculados), ordenes, orden (id), aprobadas_sin_orden, facturacion (estado), costos_insumos (solo con el permiso de costos). Los textos escritos por personas salen como textoLibre_*.",
    modulo: "cotizaciones",
    version: 1,
    scope: "comercial:read",
    riesgo: "LECTURA",
    entrada: paraMcp(
      z
        .object({
          que: z.enum(comercial.CONSULTAS_COMERCIAL),
          id: z.number().int().positive().optional(),
          estado: z.string().trim().min(1).max(40).optional(),
          lineaCodigo: z.string().trim().toUpperCase().max(6).optional(),
          clienteId: z.number().int().positive().optional(),
          buscar: z.string().trim().max(120).optional(),
          desde: fechaFiltro,
          hasta: fechaFiltro,
          incluirInactivos: z.boolean().optional(),
        })
        .strict(),
    ),
    ejecutar: async (ctx, args) => ({
      datos: minimizarSalida(
        await comercial.consultarComercial(ctx.prisma, ctx.accion, args, { costos: ctx.scopes.has("comercial:costos") }),
        ctx.refs,
      ),
    }),
  }),

  definirHerramienta({
    nombre: "previsualizar_configuracion_comercial",
    titulo: "Configurar el módulo comercial (lote)",
    descripcion: `Configura Cotizaciones en lote: crear_linea / editar_linea (código de 2-6 letras, vigencia, revisión interna), crear_tratamiento / editar_tratamiento (modo AIU, porcentajes, base y tarifa de IVA: los da contabilidad, nunca los inventes), validar_tratamiento (firma contable, sensible), crear_concepto / editar_concepto (catálogo con precio de referencia, unidad, línea y tratamiento), fijar_costo_insumo (requiere el permiso de costos), crear_cliente / editar_cliente / cliente_de_conjunto. ${AVISO_LOTE} ${APROBACION_MODULO}`,
    modulo: "comercial",
    version: 1,
    scope: "comercial:write",
    riesgo: "ESCRITURA",
    entrada: entradaLote(comercial.ESQUEMAS_CONFIG_COMERCIAL),
    ejecutar: async (ctx, args) => {
      if (args.acciones.some((a: Record<string, unknown>) => a.accion === "fijar_costo_insumo") && !ctx.scopes.has("comercial:costos")) {
        throw errorAplicacion(403, "Fijar costos necesita el permiso \"Ver costos y márgenes\" de la conexión.", "DENEGADO");
      }
      return previsualizar(ctx, "configurar_comercial", { acciones: prepararAcciones(ctx, args.acciones) });
    },
  }),

  definirHerramienta({
    nombre: "previsualizar_cotizaciones",
    titulo: "Crear y tramitar cotizaciones (lote)",
    descripcion: `Cotizaciones en lote: crear_solicitud, descartar_solicitud, crear_cotizacion (clienteId o conjuntoId, lineaCodigo, título, alcance, condiciones e ítems con cantidad, precio, descuento y tratamiento: el servidor calcula AIU, IVA y total), editar_cotizacion (borrador), duplicar_cotizacion, enviar_revision, autorizar_cotizacion, emitir_cotizacion (congela la versión), registrar_envio, registrar_decision (APROBADA, RECHAZADA o MODIFICACION_SOLICITADA, con quién respondió y por qué medio; sensible), nueva_version, anular_cotizacion (sensible). Ejemplo: [{"accion":"crear_cotizacion","alias":"c1",...},{"accion":"emitir_cotizacion","cotizacionId":"@c1"}]. El enlace público y el PDF se sacan en ControlApp. ${AVISO_LOTE} ${APROBACION_MODULO}`,
    modulo: "cotizaciones",
    version: 1,
    scope: "comercial:write",
    riesgo: "ESCRITURA",
    entrada: entradaLote(comercial.ESQUEMAS_COTIZACIONES),
    ejecutar: (ctx, args) => previsualizar(ctx, "gestionar_cotizaciones", { acciones: prepararAcciones(ctx, args.acciones) }),
  }),

  definirHerramienta({
    nombre: "previsualizar_ordenes_servicio",
    titulo: "Programar y cerrar órdenes de servicio (lote)",
    descripcion: `Órdenes de servicio en lote: crear_orden (de una cotización APROBADA), agregar_recurso, estado_recurso, programar_orden (fechas, trabajadores op_/sup_, actividades con fecha y hora, instrucciones), emitir_orden (crea las tareas en el cronograma; aceptarConflictos=true es sensible), reprogramar_orden, suspender_orden, reanudar_orden, cancelar_orden (sensible), verificar_orden (concepto de supervisión, sensible), registrar_entrega, cerrar_orden (sensible), solicitar_facturacion, registrar_factura (número de la factura externa, sensible). Fechas ISO con zona de Colombia (-05:00). ${AVISO_LOTE} ${APROBACION_MODULO}`,
    modulo: "ordenes_servicio",
    version: 1,
    scope: "comercial:write",
    riesgo: "ESCRITURA",
    entrada: entradaLote(comercial.ESQUEMAS_ORDENES),
    ejecutar: (ctx, args) => previsualizar(ctx, "gestionar_ordenes_servicio", { acciones: prepararAcciones(ctx, args.acciones) }),
  }),

  /* -------------------------------- Piscinas -------------------------------- */

  definirHerramienta({
    nombre: "consultar_piscinas",
    titulo: "Piscinas, química del agua y operación",
    descripcion:
      "Consulta el módulo Piscinas con las reglas de la app. EMPIEZA con que=\"guia\": explica cómo se configura el catálogo químico y las piscinas, qué le falta a la empresa (parámetros sin rango, productos y fórmulas sin validar, piscinas sin volumen o sin parámetros) y las reglas. Otras: panel (conjuntoId, piscinaId), indicadores (desde, hasta), conjuntos (cuántas piscinas tiene cada conjunto y cuáles tienen el servicio sin piscina), lugares (conjuntoId: ubicación → zona → área, con las que ya son piscina; para crear_piscina o cambiar_lugar), piscinas (conjuntoId), piscina, resumen (piscinaId: cómo está hoy el agua de una piscina: última lectura de cada parámetro contra su rango, alertas abiertas con su valor y límite, químicos con existencias bajas en el conjunto y últimas mediciones), historial, formulario_medicion y mediciones (piscinaId), tomas_pendientes (conjuntoId, piscinaId, desde, hasta: tareas marcadas \"Requiere toma de parámetros\" cerradas sin toma o vencidas, con sus operarios y los parámetros a medir de cada piscina), alertas (soloAbiertas), tratamientos (estado), laboratorios, parametros, rangos (id del parámetro), productos, necesidades_quimicos, actividades_sugeridas.",
    modulo: "piscinas",
    version: 1,
    scope: "piscinas:read",
    riesgo: "LECTURA",
    entrada: paraMcp(
      z
        .object({
          que: z.enum(piscinas.CONSULTAS_PISCINAS),
          id: z.number().int().positive().optional(),
          piscinaId: z.number().int().positive().optional(),
          conjuntoId: z.string().trim().min(1).max(40).optional(),
          estado: z.string().trim().min(1).max(40).optional(),
          desde: fechaFiltro,
          hasta: fechaFiltro,
          soloAbiertas: z.boolean().optional(),
          incluirInactivas: z.boolean().optional(),
        })
        .strict(),
    ),
    ejecutar: async (ctx, args) => ({
      datos: minimizarSalida(await piscinas.consultarPiscinas(ctx.prisma, ctx.accion, args), ctx.refs),
    }),
  }),

  definirHerramienta({
    nombre: "previsualizar_configuracion_piscinas",
    titulo: "Configurar piscinas y catálogo químico (lote)",
    descripcion: `Catálogo químico y fichas en lote: crear_parametro / editar_parametro, nueva_version_rango (mínimo, máximo, objetivo, críticos y fuente; sensible), crear_producto (insumoId o insumoNuevo) / editar_producto, validar_producto (sensible), agregar_incompatibilidad, crear_formula (dosis de referencia, volumen, cambio, condiciones y fuente) / validar_formula (sensible) / retirar_formula, crear_piscina (conjunto y su lugar: elementoId de un área o zona de consultar_piscinas que=\"lugares\", o lugar {ubicacion, zona, area} por nombres, que crea lo que falte; tipo, forma y medidas: el servidor estima el volumen) / editar_piscina, cambiar_lugar (pasa las preventivas y tareas abiertas con moverActividades), confirmar_volumen (sensible), configurar_parametros (qué medir y cada cuántas horas), cambiar_activo, crear_preventivas (DIARIA, SEMANAL o QUINCENAL con diaSemanaProgramado, MENSUAL con diaMesProgramado; las de varios meses van por previsualizar_crear_preventivas con sus fechas; requiereTomaParametros=true en la actividad que pide el formulario de parámetros al cerrarla, como \"Toma de parámetros\"), marcar_toma_preventiva (pone o quita ese check en una preventiva que ya existe; el lugar debe tener piscina). Nunca inventes rangos, dosis ni fórmulas: vienen de la ficha técnica, la norma o el protocolo que dé el gerente. ${AVISO_LOTE} ${APROBACION_MODULO}`,
    modulo: "piscinas",
    version: 1,
    scope: "piscinas:write",
    riesgo: "ESCRITURA",
    entrada: entradaLote(piscinas.ESQUEMAS_CONFIG_PISCINAS),
    ejecutar: (ctx, args) => previsualizar(ctx, "configurar_piscinas", { acciones: prepararAcciones(ctx, args.acciones) }),
  }),

  definirHerramienta({
    nombre: "previsualizar_operacion_piscinas",
    titulo: "Mediciones, tratamientos y estados de piscinas (lote)",
    descripcion: `Operación de piscinas en lote: registrar_toma_parametros (completa en bloque las tomas que faltan en tareas marcadas, de consultar_piscinas que=\"tomas_pendientes\": tareaId, piscinaId, fechaHora real, medidaPorRef, motivoTardia, resultados y bitácora del día en operacion; queda \"registrada después\" y cierra la tarea si sigue abierta; sensible), registrar_medicion (resultados por parámetro; abre alertas y propone tratamientos; sensible), anular_medicion (sensible), corregir_medicion (medicionId mal anotada: queda anulada y se registra otra con la misma fecha, tarea y persona; resultados completos; sensible), recalcular_alerta, descartar_alerta (sensible), aprobar_tratamiento (crea la tarea y reserva el químico; sensible), verificar_tratamiento (sensible), registrar_laboratorio y revisar_laboratorio (concepto FAVORABLE es sensible), cambiar_estado (HABILITADA reabre: sensible), solicitar_quimicos. Las fotos de las mediciones y los soportes de laboratorio se agregan en ControlApp. ${AVISO_LOTE} ${APROBACION_MODULO}`,
    modulo: "piscinas",
    version: 1,
    scope: "piscinas:write",
    riesgo: "ESCRITURA",
    entrada: entradaLote(piscinas.ESQUEMAS_OPERACION_PISCINAS),
    ejecutar: (ctx, args) => previsualizar(ctx, "operar_piscinas", { acciones: prepararAcciones(ctx, args.acciones) }),
  }),

  /* ------------------------------ Hoja de vida ------------------------------ */

  definirHerramienta({
    nombre: "previsualizar_hoja_vida_operarios",
    titulo: "Crear o actualizar hojas de vida de operarios (lote)",
    descripcion: `Hoja de vida en lote, hasta 200 filas. accion="crear": operario nuevo (cédula, nombre, correo, teléfono, nacimiento, ingreso, funciones, cursos, conjunto y plaza opcionales) con su hoja de vida. accion="actualizar": un operario existente por operarioRef (op_ de listar_personal) o por cédula, solo con los campos que cambian: nombre, correo, teléfono, nacimiento, jornada, dirección, estado civil, hijos, padres vivos, tipo de sangre, EPS, fondo de pensiones, ARL, caja de compensación, contacto de emergencia, tallas, tipo de contrato, patrón de jornada, funciones, cursos, examen de ingreso, fechas de ingreso, retiro y últimas vacaciones, observaciones. Los valores van con los nombres exactos de las listas de la app (p. ej. eps="SURA"). Nunca devuelve valores guardados: solo qué campos cambian. No cambia rol, estado activo, contraseña ni conjunto (para trasladar usa previsualizar_traslado_operario). ${AVISO_FILAS} Más de ${UMBRALES_APROBACION.hojaVida} filas, o un retiro, esperan la aprobación del gerente en ControlApp.`,
    modulo: "usuarios",
    version: 1,
    scope: "personal:hoja_vida",
    riesgo: "ESCRITURA",
    entrada: paraMcp(
      z
        .object({
          filas: z
            .array(
              z.discriminatedUnion("accion", [
                hojaVida.CrearOperarioHojaVidaDTO,
                hojaVida.ActualizarHojaVidaDTO.omit({ operarioId: true }).extend({
                  operarioRef: operarioRef.optional().describe("Operario existente (op_). O usa cedula."),
                }),
              ]),
            )
            .min(1)
            .max(200),
        })
        .strict(),
    ),
    ejecutar: (ctx, args) =>
      previsualizar(ctx, "hoja_vida_operarios", {
        filas: args.filas.map((f: Record<string, unknown>) => {
          if (f.accion !== "actualizar") return f;
          const { operarioRef: ref, ...resto } = f;
          return ref ? { ...resto, operarioId: ctx.refs.resolver(String(ref), "op") } : resto;
        }),
      }),
  }),
];
