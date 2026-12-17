// src/aplicacion/piscinas.ts
//
// Módulo 01 (Piscinas) para el MCP: consultas y lotes de acciones que
// llaman a los mismos services que las rutas /piscinas de la app
// (docs/piscinas.md). Los rangos, fórmulas y productos los da la empresa
// (ficha técnica, norma, protocolo): el agente nunca los inventa y lo que
// valida una regla sanitaria pasa por la aprobación del gerente en ControlApp.
// Lo que el MCP no hace aquí: informes PDF, fotos y soportes de laboratorio,
// quitar incompatibilidades (afloja una regla de seguridad).
// Tomas de parámetros de las tareas marcadas: `tomas_pendientes` lista lo que
// falta y `registrar_toma_parametros` lo completa en bloque (como la toma
// tardía de la app: queda "registrada después", con quién midió y por qué).
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

import {
  AprobarTratamientoDTO,
  CambiarActivoPiscinaDTO,
  CambiarEstadoPiscinaDTO,
  CambiarLugarPiscinaDTO,
  ConfigParametrosDTO,
  ConfirmarVolumenDTO,
  CorregirMedicionDTO,
  CrearPiscinaDTO,
  EditarParametroAguaDTO,
  EditarPiscinaDTO,
  EditarProductoQuimicoDTO,
  FormulaDosificacionDTO,
  IncompatibilidadDTO,
  LaboratorioDTO,
  MedicionDTO,
  ParametroAguaDTO,
  PeriodoDTO,
  PlantillaPreventivasDTO,
  ProductoQuimicoDTO,
  RangoParametroDTO,
  RevisarLaboratorioDTO,
  SolicitudQuimicosDTO,
  TomaTardiaDTO,
  VerificarTratamientoDTO,
} from "../model/Piscinas";
import { DefinicionTareaPreventivaService } from "../services/DefinicionTareaPreventivaService";
import { CatalogoPiscinasService } from "../services/piscinas/CatalogoPiscinasService";
import { MotorPiscinasService } from "../services/piscinas/MotorPiscinasService";
import { PanelPiscinasService } from "../services/piscinas/PanelPiscinasService";
import { ACTIVIDADES_PREVENTIVAS_SUGERIDAS, PiscinaService } from "../services/piscinas/PiscinaService";
import { ResumenPiscinaService } from "../services/piscinas/ResumenPiscinaService";
import { TomaParametrosService } from "../services/piscinas/TomaParametrosService";
import {
  actorDeContexto,
  aliasDeLote,
  camposDe,
  ejecutarAcciones,
  idOAlias,
  previsualizarAcciones,
  type AccionDeLote,
  type CatalogoAcciones,
  type ContextoLoteAcciones,
} from "./accionesLote";
import { actorAuditoria, errorAplicacion, noEncontrado, type ContextoAccion } from "./contexto";
import { asegurarPermiso } from "./politicas";

function servicios(lote: ContextoLoteAcciones) {
  return {
    fichas: lote.servicio("fichas", (p) => new PiscinaService(p)),
    catalogo: lote.servicio("catalogo", (p) => new CatalogoPiscinasService(p)),
    motor: lote.servicio("motor", (p) => new MotorPiscinasService(p)),
    panel: lote.servicio("panel", (p) => new PanelPiscinasService(p)),
    tomas: lote.servicio("tomas", (p) => new TomaParametrosService(p)),
  };
}

/** Fecha y hora de Colombia para las descripciones ("2026-12-14 08:30"). */
function horaColombia(fecha: Date): string {
  return new Date(fecha.getTime() - 5 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}

async function etiquetaPiscina(prisma: PrismaClient, empresaId: string, id: number) {
  const p = await prisma.piscina.findFirst({
    where: { id, empresaId },
    select: { nombre: true, conjuntoId: true, version: true, conjunto: { select: { nombre: true } } },
  });
  if (!p) throw noEncontrado("Piscina no encontrada.");
  return { ...p, texto: `"${p.nombre}" (${p.conjunto.nombre})` };
}

async function codigosDeParametros(prisma: PrismaClient, empresaId: string, ids: number[]) {
  const filas = await prisma.parametroAgua.findMany({ where: { empresaId, id: { in: ids } }, select: { id: true, codigo: true } });
  return new Map(filas.map((f) => [f.id, f.codigo]));
}

async function nombreProducto(prisma: PrismaClient, empresaId: string, id: number) {
  const p = await prisma.productoQuimico.findFirst({ where: { id, empresaId }, select: { insumo: { select: { nombre: true } } } });
  if (!p) throw noEncontrado("Producto químico no encontrado.");
  return p.insumo.nombre;
}

// El impacto se compara al confirmar: nombra lo que puede haber creado el
// mismo lote por sus datos, nunca por el id (la secuencia de la base no
// retrocede al deshacer la previsualización).
async function etiquetaFormula(prisma: PrismaClient, empresaId: string, id: number) {
  const f = await prisma.formulaDosificacion.findFirst({
    where: { id, producto: { empresaId } },
    select: { version: true, direccion: true, parametro: { select: { codigo: true } }, producto: { select: { insumo: { select: { nombre: true } } } } },
  });
  if (!f) throw noEncontrado("Fórmula de dosificación no encontrada.");
  return `la fórmula de ${f.producto.insumo.nombre} para ${f.direccion === "SUBIR" ? "subir" : "bajar"} ${f.parametro.codigo} (versión ${f.version})`;
}

async function etiquetaPorTabla(
  prisma: PrismaClient,
  empresaId: string,
  tabla: "alertaPiscina" | "tratamientoPiscina" | "resultadoLaboratorio" | "medicionPiscina",
  id: number,
) {
  const fila = await (prisma[tabla] as any).findFirst({
    where: { id, empresaId },
    select: { piscinaId: true, conjuntoId: true },
  });
  if (!fila) throw noEncontrado("Registro de piscina no encontrado.");
  const piscina = await etiquetaPiscina(prisma, empresaId, fila.piscinaId);
  return { ...piscina, conjuntoId: fila.conjuntoId as string };
}

/* ------------------------------ esquemas de acción ------------------------------ */
// DTO de la app con ids que aceptan "@alias" y sin los campos de la app sin
// señal ni de archivos. Los ids de personas los cambia la herramienta MCP por
// referencias op_/sup_.

const accion = <T extends string>(nombre: T) => ({ accion: z.literal(nombre), alias: aliasDeLote });
const idPiscina = { piscinaId: idOAlias.describe("Id de la piscina o @alias.") };
const motivo = z.string().trim().min(5).max(1000);

export const ESQUEMAS_CONFIG_PISCINAS = [
  ParametroAguaDTO.extend(accion("crear_parametro")),
  EditarParametroAguaDTO.extend({ ...accion("editar_parametro"), parametroId: idOAlias }),
  z.object({ ...camposDe(RangoParametroDTO), ...accion("nueva_version_rango"), parametroId: idOAlias }).strict(),
  z.object({ ...camposDe(ProductoQuimicoDTO), ...accion("crear_producto") }).strict(),
  EditarProductoQuimicoDTO.extend({ ...accion("editar_producto"), productoId: idOAlias }),
  z.object({ ...accion("validar_producto"), productoId: idOAlias }).strict(),
  IncompatibilidadDTO.extend({ ...accion("agregar_incompatibilidad"), productoId: idOAlias, incompatibleConId: idOAlias }),
  FormulaDosificacionDTO.extend({ ...accion("crear_formula"), productoId: idOAlias, parametroId: idOAlias }),
  z.object({ ...accion("validar_formula"), formulaId: idOAlias }).strict(),
  z.object({ ...accion("retirar_formula"), formulaId: idOAlias }).strict(),
  z.object({ ...camposDe(CrearPiscinaDTO), ...accion("crear_piscina") }).strict(),
  z
    .object({
      ...camposDe(EditarPiscinaDTO, "version"),
      ...accion("editar_piscina"),
      ...idPiscina,
      version: z.number().int().positive().optional().describe("Versión de control que leíste; si falta se usa la actual."),
    })
    .strict(),
  ConfirmarVolumenDTO.extend({ ...accion("confirmar_volumen"), ...idPiscina }),
  z
    .object({
      ...accion("configurar_parametros"),
      ...idPiscina,
      items: z
        .array(
          z
            .object({
              parametroId: idOAlias,
              frecuenciaHoras: z.number().int().min(1).max(24 * 31),
              obligatorio: z.boolean().default(true),
              activo: z.boolean().default(true),
            })
            .strict(),
        )
        .max(60),
    })
    .strict(),
  CambiarActivoPiscinaDTO.extend({ ...accion("cambiar_activo"), ...idPiscina }),
  PlantillaPreventivasDTO.extend({ ...accion("crear_preventivas"), ...idPiscina }),
  z
    .object({
      ...camposDe(CambiarLugarPiscinaDTO, "version"),
      ...accion("cambiar_lugar"),
      ...idPiscina,
      version: z.number().int().positive().optional().describe("Versión de control que leíste; si falta se usa la actual."),
    })
    .strict(),
  z
    .object({
      ...accion("marcar_toma_preventiva"),
      preventivaId: z
        .number()
        .int()
        .positive()
        .describe("Preventiva que ya existe (consultar_piscinas que=\"piscina\" → preventivas, o listar_preventivas)."),
      requiereTomaParametros: z.boolean().describe("true: al cerrar sus tareas se pide la toma de parámetros de la piscina."),
    })
    .strict(),
] as const;

export const ESQUEMAS_OPERACION_PISCINAS = [
  z
    .object({
      ...camposDe(MedicionDTO, "clienteMedicionId", "sinConexion", "horaEstimada", "horaDispositivoEnvio", "piscinaId", "resultados"),
      ...accion("registrar_medicion"),
      ...idPiscina,
      resultados: z
        .array(
          z
            .object({
              parametroId: idOAlias,
              estadoDato: z.enum(["MEDIDO", "NO_MEDIDO", "INVALIDO"]),
              valor: z.number().finite().min(0).optional().nullable(),
            })
            .strict(),
        )
        .min(1)
        .max(60),
    })
    .strict(),
  z
    .object({
      ...camposDe(TomaTardiaDTO, "tareaId", "piscinaId", "resultados", "cerrarTarea", "insumosUsados"),
      ...accion("registrar_toma_parametros"),
      tareaId: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Tarea marcada \"Requiere toma de parámetros\" (de consultar_piscinas que=\"tomas_pendientes\"). Sin tarea, es una toma suelta registrada después."),
      ...idPiscina,
      resultados: z
        .array(
          z
            .object({
              parametroId: idOAlias,
              estadoDato: z.enum(["MEDIDO", "NO_MEDIDO", "INVALIDO"]),
              valor: z.number().finite().min(0).optional().nullable(),
              motivo: z.string().trim().max(300).optional().describe("Por qué no se pudo medir (obligatorio si no es MEDIDO)."),
            })
            .strict(),
        )
        .min(1)
        .max(60),
      cerrarTarea: z.boolean().default(true).describe("Si la tarea sigue abierta, cerrarla como completada (por defecto sí)."),
      insumosUsados: z
        .array(z.object({ insumoId: idOAlias, cantidad: z.number().finite().positive() }).strict())
        .max(30)
        .optional()
        .describe(
          "Químicos usados ese día, en la unidad del insumo (insumoId de que=\"productos\"). Se descuentan del inventario del conjunto al cerrar la tarea; si la tarea ya estaba cerrada no se aceptan aquí.",
        ),
    })
    .strict(),
  z.object({ ...accion("anular_medicion"), medicionId: z.number().int().positive(), motivo }).strict(),
  z
    .object({
      ...camposDe(CorregirMedicionDTO, "resultados"),
      ...accion("corregir_medicion"),
      medicionId: z.number().int().positive().describe("Medición mal anotada, de que=\"mediciones\" o que=\"resumen\"."),
      resultados: z
        .array(
          z
            .object({
              parametroId: idOAlias,
              estadoDato: z.enum(["MEDIDO", "NO_MEDIDO", "INVALIDO"]),
              valor: z.number().finite().min(0).optional().nullable(),
              motivo: z.string().trim().max(300).optional().describe("Por qué no se pudo medir (obligatorio si no es MEDIDO)."),
            })
            .strict(),
        )
        .min(1)
        .max(60)
        .describe("Todos los parámetros como debieron quedar, no solo el que cambia."),
    })
    .strict(),
  z.object({ ...accion("recalcular_alerta"), alertaId: z.number().int().positive() }).strict(),
  z.object({ ...accion("descartar_alerta"), alertaId: z.number().int().positive(), motivo }).strict(),
  AprobarTratamientoDTO.extend({ ...accion("aprobar_tratamiento"), tratamientoId: z.number().int().positive() }),
  VerificarTratamientoDTO.extend({ ...accion("verificar_tratamiento"), tratamientoId: z.number().int().positive() }),
  LaboratorioDTO.extend({ ...accion("registrar_laboratorio"), ...idPiscina }),
  RevisarLaboratorioDTO.extend({ ...accion("revisar_laboratorio"), laboratorioId: idOAlias }),
  CambiarEstadoPiscinaDTO.extend({ ...accion("cambiar_estado"), ...idPiscina }),
  SolicitudQuimicosDTO.extend(accion("solicitar_quimicos")),
] as const;

/* ------------------------------ acciones: configuración ------------------------------ */

const ACCIONES_CONFIG: CatalogoAcciones = {
  crear_parametro: {
    titulo: "Crear parámetro del agua",
    permisos: ["piscinas.configurar"],
    ejecutar: async (lote, d) => {
      const dto = ParametroAguaDTO.parse(d);
      const p = await servicios(lote).catalogo.crearParametro(lote.actor, dto);
      return { id: p.id, descripcion: `Crear el parámetro ${dto.codigo} "${dto.nombre}" (${dto.unidad}).` };
    },
  },
  editar_parametro: {
    titulo: "Editar parámetro del agua",
    permisos: ["piscinas.configurar"],
    ejecutar: async (lote, d) => {
      const { parametroId, ...resto } = d;
      const dto = EditarParametroAguaDTO.parse(resto);
      const p = await servicios(lote).catalogo.editarParametro(lote.actor, parametroId, dto);
      return { id: parametroId, descripcion: `Editar el parámetro ${(p as { codigo: string }).codigo}: ${Object.keys(dto).join(", ")}.` };
    },
  },
  nueva_version_rango: {
    titulo: "Nueva versión del rango aceptable",
    permisos: ["piscinas.configurar"],
    // Un rango decide alertas, restricciones y dosis: lo aprueba el gerente.
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const { parametroId, ...resto } = d;
      const dto = RangoParametroDTO.parse(resto);
      const codigos = await codigosDeParametros(lote.prisma, lote.actor.empresaId, [parametroId]);
      const r = await servicios(lote).catalogo.nuevaVersionRango(lote.actor, parametroId, dto);
      const limites = [
        dto.criticoMinimo != null ? `crítico mín ${dto.criticoMinimo}` : null,
        dto.minimo != null ? `mín ${dto.minimo}` : null,
        dto.objetivo != null ? `objetivo ${dto.objetivo}` : null,
        dto.maximo != null ? `máx ${dto.maximo}` : null,
        dto.criticoMaximo != null ? `crítico máx ${dto.criticoMaximo}` : null,
      ].filter(Boolean);
      return {
        id: (r as { id: number }).id,
        descripcion: `Nuevo rango de ${codigos.get(parametroId) ?? parametroId}${dto.tipoEstanque ? ` para ${dto.tipoEstanque}` : ""}: ${limites.join(", ")} (fuente: ${dto.fuente}). Reemplaza al vigente desde ahora.`,
      };
    },
  },
  crear_producto: {
    titulo: "Crear ficha de producto químico",
    permisos: ["piscinas.configurar"],
    ejecutar: async (lote, d) => {
      const dto = ProductoQuimicoDTO.parse(d);
      const nombre = dto.insumoNuevo?.nombre ?? (await lote.prisma.insumo.findFirst({ where: { id: dto.insumoId, empresaId: lote.actor.empresaId }, select: { nombre: true } }))?.nombre;
      const p = await servicios(lote).catalogo.crearProducto(lote.actor, dto);
      return {
        id: p.id,
        descripcion: `Crear la ficha química de ${nombre ?? `insumo ${dto.insumoId}`} (${dto.categoria})${dto.insumoNuevo ? ", creando el insumo en el catálogo" : ""}. Queda sin validar.`,
      };
    },
  },
  editar_producto: {
    titulo: "Editar ficha de producto químico",
    permisos: ["piscinas.configurar"],
    ejecutar: async (lote, d) => {
      const { productoId, ...resto } = d;
      const dto = EditarProductoQuimicoDTO.parse(resto);
      const nombre = await nombreProducto(lote.prisma, lote.actor.empresaId, productoId);
      await servicios(lote).catalogo.editarProducto(lote.actor, productoId, dto);
      return { id: productoId, descripcion: `Editar la ficha de ${nombre}: ${Object.keys(dto).join(", ")}.` };
    },
  },
  validar_producto: {
    titulo: "Validar producto químico",
    permisos: ["piscinas.configurar"],
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const nombre = await nombreProducto(lote.prisma, lote.actor.empresaId, d.productoId);
      await servicios(lote).catalogo.validarProducto(lote.actor, d.productoId);
      return { id: d.productoId, descripcion: `Validar técnicamente el producto ${nombre}: queda disponible para tratamientos.` };
    },
  },
  agregar_incompatibilidad: {
    titulo: "Registrar incompatibilidad química",
    permisos: ["piscinas.configurar"],
    ejecutar: async (lote, d) => {
      const { productoId, ...resto } = d;
      const dto = IncompatibilidadDTO.parse(resto);
      const [a, b] = await Promise.all([
        nombreProducto(lote.prisma, lote.actor.empresaId, productoId),
        nombreProducto(lote.prisma, lote.actor.empresaId, dto.incompatibleConId),
      ]);
      await servicios(lote).catalogo.agregarIncompatibilidad(lote.actor, productoId, dto);
      return { id: productoId, descripcion: `Registrar que ${a} es incompatible con ${b}.` };
    },
  },
  crear_formula: {
    titulo: "Crear fórmula de dosificación",
    permisos: ["piscinas.configurar"],
    ejecutar: async (lote, d) => {
      const { productoId, ...resto } = d;
      const dto = FormulaDosificacionDTO.parse(resto);
      const nombre = await nombreProducto(lote.prisma, lote.actor.empresaId, productoId);
      const codigos = await codigosDeParametros(lote.prisma, lote.actor.empresaId, [dto.parametroId]);
      const f = await servicios(lote).catalogo.crearFormula(lote.actor, productoId, dto);
      return {
        id: (f as { id: number }).id,
        descripcion: `Crear la fórmula de ${nombre} para ${dto.direccion === "SUBIR" ? "subir" : "bajar"} ${codigos.get(dto.parametroId) ?? dto.parametroId}: ${dto.dosisReferencia} ${dto.unidadDosis} por ${dto.volumenReferenciaM3} m³ cambian ${dto.cambioReferencia} (fuente: ${dto.fuente}). Queda en borrador hasta validarla.`,
      };
    },
  },
  validar_formula: {
    titulo: "Validar fórmula de dosificación",
    permisos: ["piscinas.configurar"],
    // Desde aquí el sistema calcula dosis con ella.
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const formula = await etiquetaFormula(lote.prisma, lote.actor.empresaId, d.formulaId);
      await servicios(lote).catalogo.validarFormula(lote.actor, d.formulaId);
      return { id: d.formulaId, descripcion: `Validar ${formula}: el sistema calculará dosis con ella.` };
    },
  },
  retirar_formula: {
    titulo: "Retirar fórmula de dosificación",
    permisos: ["piscinas.configurar"],
    ejecutar: async (lote, d) => {
      const formula = await etiquetaFormula(lote.prisma, lote.actor.empresaId, d.formulaId);
      await servicios(lote).catalogo.retirarFormula(lote.actor, d.formulaId);
      return { id: d.formulaId, descripcion: `Retirar ${formula}: deja de usarse para calcular dosis.` };
    },
  },
  crear_piscina: {
    titulo: "Crear ficha de piscina",
    permisos: ["piscinas.gestionar"],
    ejecutar: async (lote, d) => {
      const dto = CrearPiscinaDTO.parse(d);
      const conjunto = await lote.prisma.conjunto.findFirst({ where: { nit: dto.conjuntoId, empresaId: lote.actor.empresaId }, select: { nombre: true } });
      const r = await servicios(lote).fichas.crear(lote.actor, dto);
      const volumen = r.piscina.volumenEstimadoM3 ? `, volumen estimado ${r.piscina.volumenEstimadoM3} m³ (falta confirmarlo)` : ", sin volumen calculado";
      // El lugar por su ruta de nombres (nunca por ids: pudo crearse en este lote).
      const lugar = (r.piscina as { lugar?: string }).lugar;
      return {
        id: r.piscina.id,
        conjuntoId: dto.conjuntoId,
        descripcion: `Crear la ${dto.tipo.toLowerCase().replace(/_/g, " ")} "${dto.nombre}" en ${conjunto?.nombre ?? dto.conjuntoId}${lugar ? `, lugar ${dto.lugar ? "(se crea lo que falte) " : ""}"${lugar}"` : ""}${volumen}${dto.operariosIds?.length ? `, ${dto.operariosIds.length} trabajador(es)` : ""}.`,
        resultado: { advertencias: r.advertencias },
      };
    },
  },
  editar_piscina: {
    titulo: "Editar ficha de piscina",
    permisos: ["piscinas.gestionar"],
    ejecutar: async (lote, d) => {
      const { piscinaId, version, ...resto } = d;
      const p = await etiquetaPiscina(lote.prisma, lote.actor.empresaId, piscinaId);
      const dto = EditarPiscinaDTO.parse({ ...resto, version: version ?? p.version });
      const r = await servicios(lote).fichas.actualizar(lote.actor, piscinaId, dto);
      const campos = Object.keys(resto).filter((k) => (resto as Record<string, unknown>)[k] !== undefined);
      return { id: piscinaId, conjuntoId: p.conjuntoId, descripcion: `Editar la piscina ${p.texto}: ${campos.join(", ") || "sin cambios"}.`, resultado: { advertencias: r.advertencias } };
    },
  },
  confirmar_volumen: {
    titulo: "Confirmar volumen de la piscina",
    permisos: ["piscinas.gestionar"],
    // Las dosis se calculan con este volumen.
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const { piscinaId, ...resto } = d;
      const p = await etiquetaPiscina(lote.prisma, lote.actor.empresaId, piscinaId);
      const dto = ConfirmarVolumenDTO.parse(resto);
      await servicios(lote).fichas.confirmarVolumen(lote.actor, piscinaId, dto);
      return { id: piscinaId, conjuntoId: p.conjuntoId, descripcion: `Confirmar ${dto.volumenM3} m³ como volumen de ${p.texto}: las dosis se calcularán con él.` };
    },
  },
  configurar_parametros: {
    titulo: "Configurar parámetros a medir",
    permisos: ["piscinas.gestionar"],
    ejecutar: async (lote, d) => {
      const { piscinaId, ...resto } = d;
      const p = await etiquetaPiscina(lote.prisma, lote.actor.empresaId, piscinaId);
      const dto = ConfigParametrosDTO.parse(resto);
      const codigos = await codigosDeParametros(lote.prisma, lote.actor.empresaId, dto.items.map((i) => i.parametroId));
      await servicios(lote).fichas.configurarParametros(lote.actor, piscinaId, dto);
      const detalle = dto.items.map((i) => `${codigos.get(i.parametroId) ?? i.parametroId} cada ${i.frecuenciaHoras} h${i.activo ? "" : " (inactivo)"}`);
      return { id: piscinaId, conjuntoId: p.conjuntoId, descripcion: `Medir en ${p.texto}: ${detalle.join(", ") || "ningún parámetro"}.` };
    },
  },
  cambiar_activo: {
    titulo: "Activar o desactivar piscina",
    permisos: ["piscinas.gestionar"],
    ejecutar: async (lote, d) => {
      const { piscinaId, ...resto } = d;
      const p = await etiquetaPiscina(lote.prisma, lote.actor.empresaId, piscinaId);
      const dto = CambiarActivoPiscinaDTO.parse(resto);
      await servicios(lote).fichas.cambiarActivo(lote.actor, piscinaId, dto);
      return { id: piscinaId, conjuntoId: p.conjuntoId, descripcion: `${dto.activo ? "Activar" : "Desactivar"} la piscina ${p.texto}.` };
    },
  },
  crear_preventivas: {
    titulo: "Crear preventivas de la piscina",
    permisos: ["piscinas.gestionar"],
    ejecutar: async (lote, d) => {
      const { piscinaId, ...resto } = d;
      const p = await etiquetaPiscina(lote.prisma, lote.actor.empresaId, piscinaId);
      const dto = PlantillaPreventivasDTO.parse(resto);
      await servicios(lote).fichas.crearPreventivas(lote.actor, piscinaId, dto);
      return {
        id: piscinaId,
        conjuntoId: p.conjuntoId,
        descripcion: `Crear ${dto.actividades.length} preventiva(s) para ${p.texto}: ${dto.actividades.map((a) => `${a.descripcion} (${a.frecuencia.toLowerCase()}${a.requiereTomaParametros ? ", pide toma de parámetros" : ""})`).join("; ")}. Entran al cronograma con el próximo borrador.`,
      };
    },
  },
  marcar_toma_preventiva: {
    titulo: "Marcar si una preventiva pide toma de parámetros",
    permisos: ["piscinas.gestionar"],
    ejecutar: async (lote, d) => {
      const def = await lote.prisma.definicionTareaPreventiva.findFirst({
        where: { id: d.preventivaId, conjunto: { empresaId: lote.actor.empresaId } },
        select: { conjuntoId: true, descripcion: true, conjunto: { select: { nombre: true } } },
      });
      if (!def) throw noEncontrado("Preventiva no encontrada.");
      // Mismo camino que editar la preventiva en la app: valida que el lugar
      // tenga piscina y lleva el check a sus tareas abiertas.
      await lote
        .servicio("preventivas", (p) => new DefinicionTareaPreventivaService(p, actorAuditoria(lote.ctx)))
        .actualizar(def.conjuntoId, d.preventivaId, { requiereTomaParametros: d.requiereTomaParametros });
      return {
        id: d.preventivaId,
        conjuntoId: def.conjuntoId,
        descripcion: `${d.requiereTomaParametros ? "Pedir" : "Dejar de pedir"} la toma de parámetros al cerrar "${def.descripcion}" (${def.conjunto.nombre}) y sus tareas abiertas.`,
      };
    },
  },
  cambiar_lugar: {
    titulo: "Cambiar el lugar de la piscina",
    permisos: ["piscinas.gestionar"],
    ejecutar: async (lote, d) => {
      const { piscinaId, version, ...resto } = d;
      const p = await etiquetaPiscina(lote.prisma, lote.actor.empresaId, piscinaId);
      const dto = CambiarLugarPiscinaDTO.parse({ ...resto, version: version ?? p.version });
      const r = await servicios(lote).fichas.cambiarLugar(lote.actor, piscinaId, dto);
      const movidas = r.preventivasMovidas || r.tareasMovidas ? `; pasan ${r.preventivasMovidas} preventiva(s) y ${r.tareasMovidas} tarea(s) abiertas` : "";
      return {
        id: piscinaId,
        conjuntoId: p.conjuntoId,
        descripcion: `Ubicar ${p.texto} en "${(r.piscina as { lugar?: string }).lugar ?? "el lugar elegido"}"${movidas}${r.lugarAnteriorBorrado ? "; se borra el lugar automático que quedó vacío" : ""}.`,
      };
    },
  },
};

/* ------------------------------ acciones: operación ------------------------------ */

const ACCIONES_OPERACION: CatalogoAcciones = {
  registrar_medicion: {
    titulo: "Registrar medición del agua",
    permisos: ["piscinas.medir"],
    // Cambia el estado sanitario: abre alertas, puede restringir y propone tratamientos.
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const dto = MedicionDTO.parse(d);
      const p = await etiquetaPiscina(lote.prisma, lote.actor.empresaId, dto.piscinaId);
      const codigos = await codigosDeParametros(lote.prisma, lote.actor.empresaId, dto.resultados.map((r) => r.parametroId));
      const r = await servicios(lote).motor.registrarMedicion(lote.actor, dto, []);
      const valores = dto.resultados.map((x) => `${codigos.get(x.parametroId) ?? x.parametroId} ${x.estadoDato === "MEDIDO" ? x.valor : x.estadoDato.toLowerCase()}`);
      const alertas = (r as { alertasAbiertas?: unknown[] }).alertasAbiertas?.length ?? 0;
      return {
        id: (r as { medicion: { id: number } }).medicion.id,
        conjuntoId: p.conjuntoId,
        descripcion: `Registrar en ${p.texto}${dto.fechaHora ? ` (${dto.fechaHora.toISOString().slice(0, 16)})` : ""}: ${valores.join(", ")}. Quedan ${alertas} alerta(s) abierta(s).`,
      };
    },
  },
  registrar_toma_parametros: {
    titulo: "Registrar la toma de parámetros de una tarea (después)",
    permisos: ["piscinas.medir"],
    // Igual que una medición: cambia el estado sanitario y la cobertura.
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const { cerrarTarea, ...resto } = d;
      const p = await etiquetaPiscina(lote.prisma, lote.actor.empresaId, d.piscinaId);
      const codigos = await codigosDeParametros(
        lote.prisma,
        lote.actor.empresaId,
        (d.resultados as Array<{ parametroId: number }>).map((r) => r.parametroId),
      );
      const r = (await servicios(lote).tomas.registrarTomaTardia(lote.actor, { ...resto, cerrarTarea: cerrarTarea ?? true })) as {
        medicion: { id: number };
        alertasAbiertas?: unknown[];
        tareaCerrada: boolean;
      };
      const dto = TomaTardiaDTO.parse({ ...resto, cerrarTarea });
      const tarea = dto.tareaId
        ? await lote.prisma.tarea.findUnique({ where: { id: dto.tareaId }, select: { descripcion: true, fechaInicio: true } })
        : null;
      const valores = dto.resultados.map(
        (x) => `${codigos.get(x.parametroId) ?? x.parametroId} ${x.estadoDato === "MEDIDO" ? x.valor : x.estadoDato.toLowerCase()}`,
      );
      const usados = dto.insumosUsados ?? [];
      const insumos = new Map(
        (usados.length
          ? await lote.prisma.insumo.findMany({
              where: { id: { in: usados.map((i) => i.insumoId) } },
              select: { id: true, nombre: true, unidad: true },
            })
          : []
        ).map((i) => [i.id, i]),
      );
      const quimicos = usados
        .map((i) => `${i.cantidad} ${insumos.get(i.insumoId)?.unidad ?? ""} de ${insumos.get(i.insumoId)?.nombre ?? i.insumoId}`.replace("  ", " "))
        .join(", ");
      return {
        id: r.medicion.id,
        conjuntoId: p.conjuntoId,
        descripcion: `Registrar después la toma de ${p.texto}${tarea ? ` de la tarea ${dto.tareaId} "${tarea.descripcion}" (${horaColombia(tarea.fechaInicio)})` : ""}, medida el ${horaColombia(dto.fechaHora)}${dto.medidaPorId ? " por la persona indicada" : ""}: ${valores.join(", ")}${dto.operacion ? ", con bitácora del día" : ""}${r.tareaCerrada ? "; cierra la tarea como completada" : ""}${quimicos ? ` y descuenta del inventario ${quimicos}` : ""}. Quedan ${r.alertasAbiertas?.length ?? 0} alerta(s) abierta(s).`,
      };
    },
  },
  anular_medicion: {
    titulo: "Anular medición",
    permisos: ["piscinas.gestionar", "piscinas.verificar"],
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const p = await etiquetaPorTabla(lote.prisma, lote.actor.empresaId, "medicionPiscina", d.medicionId);
      await servicios(lote).motor.anularMedicion(lote.actor, d.medicionId, d.motivo);
      return { id: d.medicionId, conjuntoId: p.conjuntoId, descripcion: `Anular la medición ${d.medicionId} de ${p.texto}.` };
    },
  },
  corregir_medicion: {
    titulo: "Corregir medición",
    permisos: ["piscinas.gestionar", "piscinas.verificar"],
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const { medicionId, ...resto } = d;
      const dto = CorregirMedicionDTO.parse(resto);
      const p = await etiquetaPorTabla(lote.prisma, lote.actor.empresaId, "medicionPiscina", medicionId);
      const codigos = await codigosDeParametros(lote.prisma, lote.actor.empresaId, dto.resultados.map((r) => r.parametroId));
      const r = await servicios(lote).motor.corregirMedicion(lote.actor, medicionId, dto);
      if (r.duplicada) throw errorAplicacion(409, `La medición ${medicionId} ya se había corregido.`, "SIN_CAMBIO");
      const valores = dto.resultados.map((x) => `${codigos.get(x.parametroId) ?? x.parametroId} ${x.estadoDato === "MEDIDO" ? x.valor : x.estadoDato.toLowerCase()}`);
      return {
        id: r.medicion.id,
        conjuntoId: p.conjuntoId,
        descripcion: `Corregir la medición ${medicionId} de ${p.texto}: queda anulada y se registra otra con su misma fecha: ${valores.join(", ")}.`,
      };
    },
  },
  recalcular_alerta: {
    titulo: "Recalcular tratamiento de una alerta",
    permisos: ["piscinas.aprobar_tratamiento", "piscinas.configurar"],
    ejecutar: async (lote, d) => {
      const p = await etiquetaPorTabla(lote.prisma, lote.actor.empresaId, "alertaPiscina", d.alertaId);
      await servicios(lote).motor.recalcularAlerta(lote.actor, d.alertaId);
      return { id: d.alertaId, conjuntoId: p.conjuntoId, descripcion: `Recalcular la propuesta de tratamiento de la alerta ${d.alertaId} de ${p.texto}.` };
    },
  },
  descartar_alerta: {
    titulo: "Descartar alerta",
    permisos: ["piscinas.verificar"],
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const p = await etiquetaPorTabla(lote.prisma, lote.actor.empresaId, "alertaPiscina", d.alertaId);
      await servicios(lote).motor.descartarAlerta(lote.actor, d.alertaId, d.motivo);
      return { id: d.alertaId, conjuntoId: p.conjuntoId, descripcion: `Descartar la alerta ${d.alertaId} de ${p.texto}.` };
    },
  },
  aprobar_tratamiento: {
    titulo: "Aprobar tratamiento químico",
    permisos: ["piscinas.aprobar_tratamiento"],
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const { tratamientoId, ...resto } = d;
      const p = await etiquetaPorTabla(lote.prisma, lote.actor.empresaId, "tratamientoPiscina", tratamientoId);
      const dto = AprobarTratamientoDTO.parse(resto);
      await servicios(lote).motor.aprobarTratamiento(lote.actor, tratamientoId, dto);
      return {
        id: tratamientoId,
        conjuntoId: p.conjuntoId,
        descripcion: `Aprobar el tratamiento ${tratamientoId} de ${p.texto}${dto.cantidadAutorizada ? ` por ${dto.cantidadAutorizada}` : " con la dosis propuesta"}: crea la tarea de aplicación y reserva el químico.`,
      };
    },
  },
  verificar_tratamiento: {
    titulo: "Verificar tratamiento químico",
    permisos: ["piscinas.verificar"],
    sensible: () => true,
    ejecutar: async (lote, d) => {
      const { tratamientoId, ...resto } = d;
      const p = await etiquetaPorTabla(lote.prisma, lote.actor.empresaId, "tratamientoPiscina", tratamientoId);
      const dto = VerificarTratamientoDTO.parse(resto);
      await servicios(lote).motor.verificarTratamiento(lote.actor, tratamientoId, dto);
      return { id: tratamientoId, conjuntoId: p.conjuntoId, descripcion: `Verificar el tratamiento ${tratamientoId} de ${p.texto}: ${dto.efectivo ? "efectivo" : "no efectivo"}.` };
    },
  },
  registrar_laboratorio: {
    titulo: "Registrar resultado de laboratorio",
    permisos: ["piscinas.laboratorio"],
    sensible: (d) => d.concepto === "FAVORABLE",
    ejecutar: async (lote, d) => {
      const { piscinaId, ...resto } = d;
      const p = await etiquetaPiscina(lote.prisma, lote.actor.empresaId, piscinaId);
      const dto = LaboratorioDTO.parse(resto);
      const r = await servicios(lote).motor.registrarLaboratorio(lote.actor, piscinaId, dto);
      return {
        id: (r as { id: number }).id,
        conjuntoId: p.conjuntoId,
        descripcion: `Registrar el análisis ${dto.tipo.toLowerCase()} de ${dto.laboratorio} para ${p.texto} (muestra del ${dto.fechaMuestra.toISOString().slice(0, 10)}): concepto ${dto.concepto}, ${dto.resultados.length} resultado(s).`,
      };
    },
  },
  revisar_laboratorio: {
    titulo: "Revisar resultado de laboratorio",
    permisos: ["piscinas.laboratorio"],
    sensible: (d) => d.concepto === "FAVORABLE",
    ejecutar: async (lote, d) => {
      const { laboratorioId, ...resto } = d;
      const p = await etiquetaPorTabla(lote.prisma, lote.actor.empresaId, "resultadoLaboratorio", laboratorioId);
      const dto = RevisarLaboratorioDTO.parse(resto);
      const lab = await lote.prisma.resultadoLaboratorio.findUnique({ where: { id: laboratorioId }, select: { tipo: true, laboratorio: true, fechaMuestra: true } });
      await servicios(lote).motor.revisarLaboratorio(lote.actor, laboratorioId, dto);
      const analisis = lab ? `el análisis ${lab.tipo.toLowerCase()} de ${lab.laboratorio} (muestra del ${lab.fechaMuestra.toISOString().slice(0, 10)})` : "el análisis de laboratorio";
      return { id: laboratorioId, conjuntoId: p.conjuntoId, descripcion: `Revisar ${analisis} de ${p.texto}${dto.concepto ? `: concepto ${dto.concepto}` : ""}.` };
    },
  },
  cambiar_estado: {
    titulo: "Cambiar estado operativo de la piscina",
    permisos: ["piscinas.restringir"],
    // Habilitar es reabrir al público.
    sensible: (d) => d.estado === "HABILITADA",
    ejecutar: async (lote, d) => {
      const { piscinaId, ...resto } = d;
      const p = await etiquetaPiscina(lote.prisma, lote.actor.empresaId, piscinaId);
      const dto = CambiarEstadoPiscinaDTO.parse(resto);
      await servicios(lote).fichas.cambiarEstado(lote.actor, piscinaId, dto);
      return { id: piscinaId, conjuntoId: p.conjuntoId, descripcion: `Poner ${p.texto} en estado ${dto.estado}.` };
    },
  },
  solicitar_quimicos: {
    titulo: "Solicitar químicos",
    permisos: ["piscinas.gestionar"],
    ejecutar: async (lote, d) => {
      const dto = SolicitudQuimicosDTO.parse(d);
      const conjunto = await lote.prisma.conjunto.findFirst({ where: { nit: dto.conjuntoId, empresaId: lote.actor.empresaId }, select: { nombre: true } });
      const insumos = new Map(
        (
          await lote.prisma.insumo.findMany({ where: { id: { in: dto.items.map((i) => i.insumoId) } }, select: { id: true, nombre: true, unidad: true } })
        ).map((i) => [i.id, i]),
      );
      const s = await servicios(lote).panel.generarSolicitud(lote.actor, dto);
      const detalle = dto.items.map((i) => `${i.cantidad} ${insumos.get(i.insumoId)?.unidad ?? ""} de ${insumos.get(i.insumoId)?.nombre ?? i.insumoId}`.replace("  ", " "));
      return { id: (s as { id?: number })?.id, conjuntoId: dto.conjuntoId, descripcion: `Solicitar para ${conjunto?.nombre ?? dto.conjuntoId}: ${detalle.join(", ")}.` };
    },
  },
};

export const CATALOGOS_PISCINAS = {
  configuracion: ACCIONES_CONFIG,
  operacion: ACCIONES_OPERACION,
} as const;

export type FamiliaPiscinas = keyof typeof CATALOGOS_PISCINAS;

const NOMBRE_FAMILIA: Record<FamiliaPiscinas, string> = {
  configuracion: "Configuración de piscinas",
  operacion: "Operación de piscinas",
};

export function previsualizarPiscinas(prisma: PrismaClient, ctx: ContextoAccion, familia: FamiliaPiscinas, acciones: AccionDeLote[]) {
  return previsualizarAcciones(prisma, ctx, CATALOGOS_PISCINAS[familia], acciones, NOMBRE_FAMILIA[familia]);
}

export function ejecutarPiscinas(prisma: PrismaClient, ctx: ContextoAccion, familia: FamiliaPiscinas, acciones: AccionDeLote[]) {
  return ejecutarAcciones(prisma, ctx, CATALOGOS_PISCINAS[familia], acciones, NOMBRE_FAMILIA[familia]);
}

/* ---------------------------------- consultas ---------------------------------- */

export const CONSULTAS_PISCINAS = [
  "guia",
  "panel",
  "indicadores",
  "piscinas",
  "piscina",
  "resumen",
  "historial",
  "formulario_medicion",
  "mediciones",
  "alertas",
  "tratamientos",
  "laboratorios",
  "parametros",
  "rangos",
  "productos",
  "necesidades_quimicos",
  "actividades_sugeridas",
  "tomas_pendientes",
  "lugares",
  "conjuntos",
] as const;

export type ConsultaPiscinas = {
  que: (typeof CONSULTAS_PISCINAS)[number];
  id?: number;
  conjuntoId?: string;
  piscinaId?: number;
  estado?: string;
  desde?: string;
  hasta?: string;
  soloAbiertas?: boolean;
  incluirInactivas?: boolean;
};

const PERMISOS_CONSULTA: Record<ConsultaPiscinas["que"], string[]> = {
  guia: ["piscinas.ver", "piscinas.configurar"],
  panel: ["piscinas.ver"],
  indicadores: ["piscinas.ver"],
  piscinas: ["piscinas.ver"],
  piscina: ["piscinas.ver"],
  resumen: ["piscinas.ver"],
  historial: ["piscinas.ver"],
  formulario_medicion: ["piscinas.medir"],
  mediciones: ["piscinas.ver"],
  alertas: ["piscinas.ver"],
  tratamientos: ["piscinas.ver"],
  laboratorios: ["piscinas.ver"],
  parametros: ["piscinas.ver"],
  rangos: ["piscinas.ver"],
  productos: ["piscinas.ver"],
  necesidades_quimicos: ["piscinas.ver"],
  actividades_sugeridas: ["piscinas.ver"],
  tomas_pendientes: ["piscinas.medir"],
  lugares: ["piscinas.gestionar"],
  conjuntos: ["piscinas.ver"],
};

/** Piscinas por formulario en las tomas pendientes (para no repetir el formulario por tarea). */
const MAX_FORMULARIOS_TOMAS = 40;

/** Cómo se configura y opera el módulo, con lo que le falta a esta empresa. */
async function guiaPiscinas(prisma: PrismaClient, ctx: ContextoAccion) {
  const empresaId = ctx.empresaId;
  const [parametros, sinRango, productosSinValidar, formulasBorrador, formulasValidadas, piscinas, sinVolumen, sinParametros, alertas, porAprobar, porVerificar] =
    await Promise.all([
      prisma.parametroAgua.count({ where: { empresaId, activo: true } }),
      prisma.parametroAgua.findMany({
        where: { empresaId, activo: true, rangos: { none: { vigenteHasta: null } } },
        select: { codigo: true },
        take: 30,
      }),
      prisma.productoQuimico.count({ where: { empresaId, activo: true, validadoEn: null } }),
      prisma.formulaDosificacion.count({ where: { producto: { empresaId }, estado: "BORRADOR" } }),
      prisma.formulaDosificacion.count({ where: { producto: { empresaId }, estado: "VALIDADA" } }),
      prisma.piscina.count({ where: { empresaId, activo: true } }),
      prisma.piscina.findMany({ where: { empresaId, activo: true, volumenConfirmadoM3: null }, select: { nombre: true, conjunto: { select: { nombre: true } } }, take: 30 }),
      prisma.piscina.findMany({
        where: { empresaId, activo: true, configuracion: { none: { activo: true } } },
        select: { nombre: true, conjunto: { select: { nombre: true } } },
        take: 30,
      }),
      prisma.alertaPiscina.count({ where: { empresaId, estado: { in: ["ABIERTA", "EN_TRATAMIENTO"] } } }),
      prisma.tratamientoPiscina.count({ where: { empresaId, estado: "PENDIENTE_APROBACION" } }),
      prisma.tratamientoPiscina.count({ where: { empresaId, estado: "AUTORIZADO" } }),
    ]);
  const pendientes: string[] = [];
  if (!parametros) pendientes.push("No hay parámetros del agua: créalos con su unidad (crear_parametro: CLORO_LIBRE, PH, ALCALINIDAD...).");
  if (sinRango.length) pendientes.push(`Parámetros sin rango vigente (sin rango no hay alertas): ${sinRango.map((p) => p.codigo).join(", ")} → nueva_version_rango con la fuente (norma o protocolo que entregue la empresa).`);
  if (productosSinValidar) pendientes.push(`${productosSinValidar} producto(s) químico(s) sin validar: no se usan en tratamientos (validar_producto).`);
  if (formulasBorrador) pendientes.push(`${formulasBorrador} fórmula(s) en borrador: sin validarlas no hay dosis calculadas (validar_formula).`);
  if (!formulasValidadas) pendientes.push("No hay fórmulas de dosificación validadas: los tratamientos quedarán en revisión técnica sin dosis.");
  if (sinVolumen.length) pendientes.push(`Piscinas sin volumen confirmado (no se calculan dosis): ${sinVolumen.map((p) => `"${p.nombre}" (${p.conjunto.nombre})`).join(", ")} → confirmar_volumen.`);
  if (sinParametros.length) pendientes.push(`Piscinas sin parámetros a medir: ${sinParametros.map((p) => `"${p.nombre}" (${p.conjunto.nombre})`).join(", ")} → configurar_parametros.`);
  if (porAprobar) pendientes.push(`${porAprobar} tratamiento(s) esperando aprobación (aprobar_tratamiento).`);
  if (porVerificar) pendientes.push(`${porVerificar} tratamiento(s) autorizados por verificar cuando se apliquen (verificar_tratamiento).`);
  return {
    estado: {
      parametrosActivos: parametros,
      parametrosSinRango: sinRango.length,
      productosSinValidar,
      formulasEnBorrador: formulasBorrador,
      formulasValidadas,
      piscinasActivas: piscinas,
      piscinasSinVolumenConfirmado: sinVolumen.length,
      piscinasSinParametros: sinParametros.length,
      alertasAbiertas: alertas,
      tratamientosPorAprobar: porAprobar,
      tratamientosPorVerificar: porVerificar,
    },
    pendientes,
    flujo: [
      "1. Catálogo químico (previsualizar_configuracion_piscinas): parámetros del agua → un rango por parámetro (nueva_version_rango, con fuente) → fichas de productos (crear_producto, con insumo existente o insumoNuevo) → validar_producto → incompatibilidades → fórmulas de dosificación por producto y parámetro (crear_formula, con fuente) → validar_formula.",
      "2. Piscinas (misma herramienta): crear_piscina en un conjunto y en su lugar (que=\"lugares\": elementoId del área que es la piscina, o lugar por nombres; cada piscina o jacuzzi por separado; que=\"conjuntos\" muestra los que tienen el servicio y ninguna piscina) con sus medidas (el servidor estima el volumen) → confirmar_volumen → configurar_parametros (qué medir y cada cuántas horas) → crear_preventivas (consulta actividades_sugeridas) → trabajadores por referencia op_/sup_ de listar_personal.",
      "3. Toma de parámetros en las tareas: la actividad de la piscina con requiereTomaParametros=true (crear_preventivas, o el check en la app) pide al cerrarla los parámetros de cada piscina de su lugar y la bitácora del día (Res. 234 de 2026, art. 16). Lo que quedó sin tomar sale en que=\"tomas_pendientes\" y se completa con registrar_toma_parametros (queda como registrada después).",
      "4. Operación (previsualizar_operacion_piscinas): registrar_medicion → el sistema abre alertas y propone tratamientos → aprobar_tratamiento (crea la tarea y reserva el químico) → el operario aplica → verificar_tratamiento; cambiar_estado restringe o reabre; registrar_laboratorio y revisar_laboratorio; solicitar_quimicos con necesidades_quimicos.",
    ],
    reglas: [
      "Nunca inventes rangos, dosis, fórmulas, tiempos de espera ni concentraciones: pídeselos al gerente (ficha técnica, hoja de seguridad, norma o protocolo) y ponlos como fuente.",
      "Necesitan aprobación en ControlApp: rangos, validar productos y fórmulas, confirmar volumen, mediciones y su anulación, aprobar y verificar tratamientos, descartar alertas, reabrir una piscina (HABILITADA) y conceptos FAVORABLE de laboratorio.",
      "En un mismo lote usa alias: \"alias\": \"ph\" en crear_parametro y luego \"parametroId\": \"@ph\".",
      "Nunca inventes valores de una toma: vienen de la planilla, la foto del registro o lo que diga el gerente; lo que no se midió va como NO_MEDIDO con su motivo.",
      "Fotos de mediciones, informes PDF, el libro de registro y el cartel del mes se manejan en ControlApp.",
    ],
  };
}

export async function consultarPiscinas(prisma: PrismaClient, ctx: ContextoAccion, q: ConsultaPiscinas) {
  await asegurarPermiso(prisma, ctx, ...PERMISOS_CONSULTA[q.que]);
  const actor = actorDeContexto(ctx);
  const piscinaId = q.piscinaId ?? q.id;
  const requierePiscina = () => {
    if (!piscinaId) throw errorAplicacion(400, `Para "${q.que}" indica piscinaId.`, "VALIDACION");
    return piscinaId;
  };
  const periodo = () => PeriodoDTO.parse({ desde: q.desde, hasta: q.hasta, conjuntoId: q.conjuntoId, piscinaId: q.piscinaId });

  switch (q.que) {
    case "guia":
      return guiaPiscinas(prisma, ctx);
    case "panel":
      return new PanelPiscinasService(prisma).panel(actor, { conjuntoId: q.conjuntoId, piscinaId: q.piscinaId });
    case "indicadores":
      return new PanelPiscinasService(prisma).indicadores(actor, periodo());
    case "piscinas":
      return new PiscinaService(prisma).listar(actor, { conjuntoId: q.conjuntoId, incluirInactivas: q.incluirInactivas });
    case "piscina":
      return new PiscinaService(prisma).obtener(actor, requierePiscina());
    case "resumen":
      return new ResumenPiscinaService(prisma).resumen(actor, requierePiscina());
    case "historial":
      return new PiscinaService(prisma).historial(actor, requierePiscina());
    case "formulario_medicion":
      return new MotorPiscinasService(prisma).formularioMedicion(actor, requierePiscina());
    case "mediciones": {
      const p = periodo();
      return new MotorPiscinasService(prisma).listarMediciones(actor, requierePiscina(), { desde: p.desde, hasta: p.hasta });
    }
    case "alertas":
      return new MotorPiscinasService(prisma).listarAlertas(actor, { piscinaId: q.piscinaId, conjuntoId: q.conjuntoId, soloAbiertas: q.soloAbiertas ?? true });
    case "tratamientos":
      return new MotorPiscinasService(prisma).listarTratamientos(actor, { piscinaId: q.piscinaId, estado: q.estado });
    case "laboratorios":
      return new MotorPiscinasService(prisma).listarLaboratorios(actor, { piscinaId: q.piscinaId, conjuntoId: q.conjuntoId });
    case "parametros":
      return new CatalogoPiscinasService(prisma).listarParametros(actor, q.incluirInactivas ?? false);
    case "rangos": {
      if (!q.id) throw errorAplicacion(400, "Para \"rangos\" indica el id del parámetro.", "VALIDACION");
      return new CatalogoPiscinasService(prisma).listarRangos(actor, q.id);
    }
    case "productos":
      return new CatalogoPiscinasService(prisma).listarProductos(actor, q.incluirInactivas ?? false);
    case "necesidades_quimicos":
      return new PanelPiscinasService(prisma).necesidadesQuimicos(actor);
    case "actividades_sugeridas":
      return ACTIVIDADES_PREVENTIVAS_SUGERIDAS;
    case "conjuntos":
      return new PiscinaService(prisma).resumenConjuntos(actor);
    case "lugares": {
      if (!q.conjuntoId) throw errorAplicacion(400, "Para \"lugares\" indica conjuntoId.", "VALIDACION");
      return new PiscinaService(prisma).lugaresConjunto(actor, q.conjuntoId);
    }
    case "tomas_pendientes": {
      const r = await new TomaParametrosService(prisma).tomasPendientes(actor, {
        conjuntoId: q.conjuntoId,
        piscinaId: q.piscinaId,
        desde: q.desde,
        hasta: q.hasta,
      });
      // Qué se mide en cada piscina, una sola vez (el formulario de la app).
      const ids = [...new Set(r.pendientes.flatMap((t) => (t.piscinasFaltantes as Array<{ id: number }>).map((x) => x.id)))];
      const motor = new MotorPiscinasService(prisma);
      const parametrosPorPiscina: Array<Record<string, unknown>> = [];
      for (const id of ids.slice(0, MAX_FORMULARIOS_TOMAS)) {
        const f = await motor.formularioMedicion(actor, id);
        parametrosPorPiscina.push({
          piscinaId: id,
          piscina: f.piscina.nombre,
          parametros: f.parametros.map((x) => ({
            parametroId: x.id,
            codigo: x.codigo,
            nombre: x.nombre,
            unidad: x.unidad,
            obligatorio: x.obligatorio,
            rango: x.rango,
          })),
        });
      }
      return {
        ...r,
        parametrosPorPiscina,
        comoCompletar:
          "Por cada tarea y piscina faltante: registrar_toma_parametros (previsualizar_operacion_piscinas) con tareaId, piscinaId, fechaHora en que se midió de verdad (máximo 45 días atrás), medidaPorRef (op_ de operarios de la tarea o sup_), motivoTardia, resultados por parámetro (NO_MEDIDO con motivo), la bitácora del día en operacion y los químicos usados en insumosUsados si se tienen. Nunca inventes valores: pídelos al gerente (planilla, foto del registro). Si la tarea sigue abierta, se cierra como completada.",
      };
    }
  }
}
