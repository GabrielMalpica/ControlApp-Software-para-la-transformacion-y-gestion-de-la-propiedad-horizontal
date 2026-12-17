// src/services/piscinas/CatalogoPiscinasService.ts
//
// Catálogo técnico del módulo Piscinas: parámetros del agua, rangos
// versionados, productos químicos (sobre Insumo), fórmulas de dosificación
// versionadas e incompatibilidades. Todo lo carga un usuario con
// `piscinas.configurar`; nada de esto vive en el código (docs/piscinas.md).
import { Prisma, type PrismaClient } from "@prisma/client";
import type { z } from "zod";

import { errorAplicacion } from "../../aplicacion/contexto";
import { actorAuditoriaDe, type ActorModulo } from "../../controller/actorModulo";
import { AccionAuditoria, ModuloAuditoria } from "../../model/Auditoria";
import type {
  EditarParametroAguaDTO,
  EditarProductoQuimicoDTO,
  FormulaDosificacionDTO,
  IncompatibilidadDTO,
  ParametroAguaDTO,
  ProductoQuimicoDTO,
  RangoParametroDTO,
} from "../../model/Piscinas";
import { AuditoriaService } from "../AuditoriaService";
import { claveReserva, disponibilidad } from "../insumos/reservasInsumo";

const decimal = (v: number | null | undefined) => (v === null || v === undefined ? null : new Prisma.Decimal(v));

export class CatalogoPiscinasService {
  private auditoria: AuditoriaService;

  constructor(private prisma: PrismaClient) {
    this.auditoria = new AuditoriaService(prisma);
  }

  // ---------------------------------------------------------------- parámetros

  async listarParametros(actor: ActorModulo, incluirInactivos = false) {
    const parametros = await this.prisma.parametroAgua.findMany({
      where: { empresaId: actor.empresaId, ...(incluirInactivos ? {} : { activo: true }) },
      include: { rangos: { where: { vigenteHasta: null }, orderBy: { version: "desc" } } },
      orderBy: [{ orden: "asc" }, { nombre: "asc" }],
    });
    return parametros.map((p) => ({ ...p, rangosVigentes: p.rangos.map(serializarRango), rangos: undefined }));
  }

  async crearParametro(actor: ActorModulo, dto: z.infer<typeof ParametroAguaDTO>) {
    const existente = await this.prisma.parametroAgua.findUnique({
      where: { empresaId_codigo: { empresaId: actor.empresaId, codigo: dto.codigo } },
      select: { id: true },
    });
    if (existente) throw errorAplicacion(409, "Ya existe un parámetro con ese código.", "DUPLICADO");
    const parametro = await this.prisma.parametroAgua.create({ data: { ...dto, empresaId: actor.empresaId } });
    await this.auditar(actor, "ParametroAgua", parametro.id, AccionAuditoria.CREAR, `Parámetro ${dto.nombre} creado`, null, parametro);
    return parametro;
  }

  async editarParametro(actor: ActorModulo, id: number, dto: z.infer<typeof EditarParametroAguaDTO>) {
    const antes = await this.exigirParametro(actor, id);
    const despues = await this.prisma.parametroAgua.update({ where: { id }, data: dto });
    await this.auditar(actor, "ParametroAgua", id, AccionAuditoria.EDITAR, `Parámetro ${despues.nombre} editado`, antes, despues);
    return despues;
  }

  async listarRangos(actor: ActorModulo, parametroId: number) {
    await this.exigirParametro(actor, parametroId);
    const rangos = await this.prisma.rangoParametroVersion.findMany({
      where: { parametroId },
      orderBy: [{ tipoEstanque: "asc" }, { version: "desc" }],
    });
    return rangos.map(serializarRango);
  }

  /** Nueva versión del rango: cierra la vigente del mismo tipo de estanque. */
  async nuevaVersionRango(actor: ActorModulo, parametroId: number, dto: z.infer<typeof RangoParametroDTO>) {
    await this.exigirParametro(actor, parametroId);
    const ahora = new Date();
    const creado = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rango-parametro:${parametroId}`})::bigint)`;
      const anterior = await tx.rangoParametroVersion.findFirst({
        where: { parametroId, tipoEstanque: dto.tipoEstanque ?? null, vigenteHasta: null },
        orderBy: { version: "desc" },
      });
      const ultima = await tx.rangoParametroVersion.aggregate({ where: { parametroId }, _max: { version: true } });
      if (anterior) {
        await tx.rangoParametroVersion.update({ where: { id: anterior.id }, data: { vigenteHasta: ahora } });
      }
      const rango = await tx.rangoParametroVersion.create({
        data: {
          parametroId,
          version: (ultima._max.version ?? 0) + 1,
          tipoEstanque: dto.tipoEstanque ?? null,
          minimo: decimal(dto.minimo),
          maximo: decimal(dto.maximo),
          objetivo: decimal(dto.objetivo),
          criticoMinimo: decimal(dto.criticoMinimo),
          criticoMaximo: decimal(dto.criticoMaximo),
          fuente: dto.fuente,
          causasPosibles: dto.causasPosibles,
          accionesRecomendadas: dto.accionesRecomendadas,
          restriccionesUso: dto.restriccionesUso,
          requiereRevisionTecnica: dto.requiereRevisionTecnica,
          vigenteDesde: ahora,
          creadoPorId: actor.id,
        },
      });
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PISCINAS,
        entidad: "RangoParametroVersion",
        entidadId: rango.id,
        accion: AccionAuditoria.CREAR,
        empresaId: actor.empresaId,
        actor: actorAuditoriaDe(actor),
        descripcion: `Rango v${rango.version} del parámetro ${parametroId}${dto.tipoEstanque ? ` (${dto.tipoEstanque})` : ""}`,
        datosAntes: anterior ? serializarRango(anterior) : null,
        datosDespues: serializarRango(rango),
      });
      return rango;
    });
    return serializarRango(creado);
  }

  // ----------------------------------------------------------------- productos

  async listarProductos(actor: ActorModulo, incluirInactivos = false) {
    const productos = await this.prisma.productoQuimico.findMany({
      where: { empresaId: actor.empresaId, ...(incluirInactivos ? {} : { activo: true }) },
      include: {
        insumo: { select: { id: true, nombre: true, unidad: true } },
        formulas: { include: { parametro: { select: { codigo: true, nombre: true, unidad: true } } }, orderBy: [{ parametroId: "asc" }, { version: "desc" }] },
        incompatibles: { include: { incompatibleCon: { select: { id: true, insumo: { select: { nombre: true } } } } } },
      },
      orderBy: { insumo: { nombre: "asc" } },
    });
    const existencias = await this.existenciasPorConjunto(
      actor,
      productos.map((p) => p.insumoId),
    );
    return productos.map((p) => ({
      ...p,
      nombre: p.insumo.nombre,
      unidadInventario: p.insumo.unidad,
      // Solo el equipo interno ve el inventario de todos los conjuntos.
      ...(existencias ? { existencias: existencias.get(p.insumoId) ?? [] } : {}),
      formulas: p.formulas.map(serializarFormula),
      incompatibles: p.incompatibles.map((i) => ({ id: i.id, productoId: i.incompatibleConId, nombre: i.incompatibleCon.insumo.nombre, motivo: i.motivo })),
    }));
  }

  /**
   * Cuánto hay de cada químico en el inventario de cada conjunto (con lo
   * reservado por tratamientos autorizados y órdenes). El producto es un
   * insumo del catálogo: lo que entra al conjunto y lo que gastan los cierres
   * se mueve en ese mismo inventario. `null` para quien no es del equipo
   * interno (el operario ve el inventario de su conjunto en otra pantalla).
   */
  private async existenciasPorConjunto(actor: ActorModulo, insumoIds: number[]) {
    if (!["gerente", "jefe_operaciones", "supervisor"].includes(actor.rol)) return null;
    const porInsumo = new Map<
      number,
      Array<{ conjuntoId: string; conjunto: string; cantidad: number; reservado: number; disponible: number }>
    >();
    if (!insumoIds.length) return porInsumo;
    const filas = await this.prisma.inventarioInsumo.findMany({
      where: {
        insumoId: { in: insumoIds },
        inventario: { conjunto: { empresaId: actor.empresaId } },
      },
      select: {
        insumoId: true,
        inventario: { select: { conjunto: { select: { nit: true, nombre: true } } } },
      },
    });
    const dispo = await disponibilidad(
      this.prisma,
      actor.empresaId,
      filas.map((f) => ({ conjuntoId: f.inventario.conjunto.nit, insumoId: f.insumoId })),
    );
    for (const f of filas) {
      const { nit, nombre } = f.inventario.conjunto;
      const d = dispo.get(claveReserva(nit, f.insumoId));
      if (!d) continue;
      const lista = porInsumo.get(f.insumoId) ?? [];
      lista.push({
        conjuntoId: nit,
        conjunto: nombre,
        cantidad: d.existencias.toNumber(),
        reservado: d.reservado.toNumber(),
        disponible: d.disponible.toNumber(),
      });
      porInsumo.set(f.insumoId, lista);
    }
    for (const lista of porInsumo.values()) lista.sort((a, b) => a.conjunto.localeCompare(b.conjunto, "es"));
    return porInsumo;
  }

  /**
   * Crea la ficha química de un insumo del catálogo. Si el insumo aún no
   * existe (`insumoNuevo`), lo crea en el catálogo de la empresa (categoría
   * Piscina) en la misma transacción; si ya hay uno con ese nombre y unidad,
   * usa ese en vez de duplicarlo.
   */
  async crearProducto(actor: ActorModulo, dto: z.infer<typeof ProductoQuimicoDTO>) {
    const { insumoId, insumoNuevo, ...ficha } = dto;
    const { producto, insumo, insumoCreado } = await this.prisma.$transaction(async (tx) => {
      let elegido: { id: number; nombre: string; unidad: string; productoQuimico: { id: number } | null } | null;
      let creado = false;
      if (insumoNuevo) {
        // Un solo creador a la vez por nombre en la empresa: sin duplicados en carrera.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`insumo-catalogo:${actor.empresaId}:${insumoNuevo.nombre.toLowerCase()}`})::bigint)`;
        elegido = await tx.insumo.findFirst({
          where: {
            empresaId: actor.empresaId,
            conjuntoId: "",
            nombre: { equals: insumoNuevo.nombre, mode: "insensitive" },
            unidad: { equals: insumoNuevo.unidad, mode: "insensitive" },
          },
          select: { id: true, nombre: true, unidad: true, productoQuimico: { select: { id: true } } },
        });
        if (!elegido) {
          elegido = await tx.insumo.create({
            data: {
              nombre: insumoNuevo.nombre,
              unidad: insumoNuevo.unidad,
              categoria: "PISCINA",
              empresaId: actor.empresaId,
              creadoPorId: actor.id,
            },
            select: { id: true, nombre: true, unidad: true, productoQuimico: { select: { id: true } } },
          });
          creado = true;
        }
      } else {
        elegido = await tx.insumo.findFirst({
          where: { id: insumoId, empresaId: actor.empresaId, conjuntoId: "" },
          select: { id: true, nombre: true, unidad: true, productoQuimico: { select: { id: true } } },
        });
      }
      if (!elegido) throw errorAplicacion(404, "El insumo no está en el catálogo de la empresa.", "NO_ENCONTRADO");
      if (elegido.productoQuimico) throw errorAplicacion(409, `${elegido.nombre} ya tiene ficha de producto químico.`, "DUPLICADO");
      const creadoProducto = await tx.productoQuimico.create({ data: { ...ficha, insumoId: elegido.id, empresaId: actor.empresaId } });
      return { producto: creadoProducto, insumo: elegido, insumoCreado: creado };
    });
    if (insumoCreado) {
      await this.auditar(actor, "Insumo", insumo.id, AccionAuditoria.CREAR, `Insumo ${insumo.nombre} (${insumo.unidad}) creado desde la ficha química`, null, insumo);
    }
    await this.auditar(actor, "ProductoQuimico", producto.id, AccionAuditoria.CREAR, `Ficha química de ${insumo.nombre}`, null, producto);
    return { ...producto, insumoCreado };
  }

  async editarProducto(actor: ActorModulo, id: number, dto: z.infer<typeof EditarProductoQuimicoDTO>) {
    const antes = await this.exigirProducto(actor, id);
    // Cambiar la ficha invalida su validación técnica.
    const despues = await this.prisma.productoQuimico.update({
      where: { id },
      data: { ...dto, validadoPorId: null, validadoEn: null },
    });
    await this.auditar(actor, "ProductoQuimico", id, AccionAuditoria.EDITAR, "Ficha química editada (requiere validar de nuevo)", antes, despues);
    return despues;
  }

  async validarProducto(actor: ActorModulo, id: number) {
    await this.exigirProducto(actor, id);
    const producto = await this.prisma.productoQuimico.update({
      where: { id },
      data: { validadoPorId: actor.id, validadoEn: new Date() },
    });
    await this.auditar(actor, "ProductoQuimico", id, "VALIDAR", "Ficha química validada", null, { validadoPorId: actor.id });
    return producto;
  }

  async agregarIncompatibilidad(actor: ActorModulo, id: number, dto: z.infer<typeof IncompatibilidadDTO>) {
    if (id === dto.incompatibleConId) throw errorAplicacion(400, "Un producto no es incompatible consigo mismo.", "INVALIDO");
    await this.exigirProducto(actor, id);
    await this.exigirProducto(actor, dto.incompatibleConId);
    // Se guarda en los dos sentidos: la incompatibilidad es simétrica.
    await this.prisma.$transaction([
      this.prisma.incompatibilidadQuimica.upsert({
        where: { productoId_incompatibleConId: { productoId: id, incompatibleConId: dto.incompatibleConId } },
        create: { productoId: id, incompatibleConId: dto.incompatibleConId, motivo: dto.motivo },
        update: { motivo: dto.motivo },
      }),
      this.prisma.incompatibilidadQuimica.upsert({
        where: { productoId_incompatibleConId: { productoId: dto.incompatibleConId, incompatibleConId: id } },
        create: { productoId: dto.incompatibleConId, incompatibleConId: id, motivo: dto.motivo },
        update: { motivo: dto.motivo },
      }),
    ]);
    await this.auditar(actor, "ProductoQuimico", id, "AGREGAR_INCOMPATIBILIDAD", dto.motivo, null, dto);
    return { ok: true };
  }

  async quitarIncompatibilidad(actor: ActorModulo, id: number, otroId: number) {
    await this.exigirProducto(actor, id);
    await this.prisma.incompatibilidadQuimica.deleteMany({
      where: { OR: [{ productoId: id, incompatibleConId: otroId }, { productoId: otroId, incompatibleConId: id }] },
    });
    await this.auditar(actor, "ProductoQuimico", id, "QUITAR_INCOMPATIBILIDAD", `Sin incompatibilidad con ${otroId}`, null, { otroId });
    return { ok: true };
  }

  // ------------------------------------------------------------------ fórmulas

  async crearFormula(actor: ActorModulo, productoId: number, dto: z.infer<typeof FormulaDosificacionDTO>) {
    await this.exigirProducto(actor, productoId);
    const parametro = await this.exigirParametro(actor, dto.parametroId);
    const formula = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`formula:${productoId}:${dto.parametroId}`})::bigint)`;
      const ultima = await tx.formulaDosificacion.aggregate({
        where: { productoId, parametroId: dto.parametroId },
        _max: { version: true },
      });
      return tx.formulaDosificacion.create({
        data: {
          productoId,
          parametroId: dto.parametroId,
          version: (ultima._max.version ?? 0) + 1,
          estado: "BORRADOR",
          direccion: dto.direccion,
          dosisReferencia: dto.dosisReferencia,
          unidadDosis: dto.unidadDosis,
          volumenReferenciaM3: dto.volumenReferenciaM3,
          cambioReferencia: dto.cambioReferencia,
          dosisMaximaPorM3: dto.dosisMaximaPorM3 ?? null,
          condicionesJson: dto.condiciones as unknown as Prisma.InputJsonValue,
          requiereAprobacion: dto.requiereAprobacion,
          tiempoEsperaHoras: dto.tiempoEsperaHoras ?? null,
          fuente: dto.fuente,
          creadoPorId: actor.id,
        },
      });
    });
    await this.auditar(
      actor,
      "FormulaDosificacion",
      formula.id,
      AccionAuditoria.CREAR,
      `Fórmula v${formula.version} (${parametro.codigo}) en borrador`,
      null,
      serializarFormula(formula),
    );
    return serializarFormula(formula);
  }

  /** Valida una fórmula: la anterior validada del mismo producto y parámetro queda retirada. */
  async validarFormula(actor: ActorModulo, formulaId: number) {
    const formula = await this.prisma.formulaDosificacion.findFirst({
      where: { id: formulaId, producto: { empresaId: actor.empresaId } },
    });
    if (!formula) throw errorAplicacion(404, "Fórmula no encontrada", "NO_ENCONTRADO");
    if (formula.estado !== "BORRADOR") throw errorAplicacion(409, "Solo se valida una fórmula en borrador.", "ESTADO_INVALIDO");
    const ahora = new Date();
    const validada = await this.prisma.$transaction(async (tx) => {
      await tx.formulaDosificacion.updateMany({
        where: { productoId: formula.productoId, parametroId: formula.parametroId, estado: "VALIDADA" },
        data: { estado: "RETIRADA" },
      });
      return tx.formulaDosificacion.update({
        where: { id: formulaId },
        data: { estado: "VALIDADA", validadoPorId: actor.id, validadoEn: ahora },
      });
    });
    await this.auditar(actor, "FormulaDosificacion", formulaId, "VALIDAR", `Fórmula v${validada.version} validada`, serializarFormula(formula), serializarFormula(validada));
    return serializarFormula(validada);
  }

  async retirarFormula(actor: ActorModulo, formulaId: number) {
    const formula = await this.prisma.formulaDosificacion.findFirst({
      where: { id: formulaId, producto: { empresaId: actor.empresaId } },
    });
    if (!formula) throw errorAplicacion(404, "Fórmula no encontrada", "NO_ENCONTRADO");
    const retirada = await this.prisma.formulaDosificacion.update({ where: { id: formulaId }, data: { estado: "RETIRADA" } });
    await this.auditar(actor, "FormulaDosificacion", formulaId, "RETIRAR", `Fórmula v${formula.version} retirada`, serializarFormula(formula), serializarFormula(retirada));
    return serializarFormula(retirada);
  }

  private async exigirParametro(actor: ActorModulo, id: number) {
    const parametro = await this.prisma.parametroAgua.findFirst({ where: { id, empresaId: actor.empresaId } });
    if (!parametro) throw errorAplicacion(404, "Parámetro no encontrado", "NO_ENCONTRADO");
    return parametro;
  }

  private async exigirProducto(actor: ActorModulo, id: number) {
    const producto = await this.prisma.productoQuimico.findFirst({ where: { id, empresaId: actor.empresaId } });
    if (!producto) throw errorAplicacion(404, "Producto no encontrado", "NO_ENCONTRADO");
    return producto;
  }

  private auditar(
    actor: ActorModulo,
    entidad: string,
    entidadId: number,
    accion: string,
    descripcion: string,
    antes: unknown,
    despues: unknown,
  ) {
    return this.auditoria.registrar({
      modulo: ModuloAuditoria.PISCINAS,
      entidad,
      entidadId,
      accion,
      empresaId: actor.empresaId,
      actor: actorAuditoriaDe(actor),
      descripcion,
      datosAntes: antes ?? undefined,
      datosDespues: despues ?? undefined,
    });
  }
}

type RangoFila = Prisma.RangoParametroVersionGetPayload<object>;
type FormulaFila = Prisma.FormulaDosificacionGetPayload<object> & {
  parametro?: { codigo: string; nombre: string; unidad: string };
};

const decTexto = (v: Prisma.Decimal | null) => (v === null ? null : v.toString());

export function serializarRango(r: RangoFila) {
  return {
    ...r,
    minimo: decTexto(r.minimo),
    maximo: decTexto(r.maximo),
    objetivo: decTexto(r.objetivo),
    criticoMinimo: decTexto(r.criticoMinimo),
    criticoMaximo: decTexto(r.criticoMaximo),
  };
}

export function serializarFormula(f: FormulaFila) {
  return {
    ...f,
    dosisReferencia: f.dosisReferencia.toString(),
    volumenReferenciaM3: f.volumenReferenciaM3.toString(),
    cambioReferencia: f.cambioReferencia.toString(),
    dosisMaximaPorM3: decTexto(f.dosisMaximaPorM3),
  };
}
