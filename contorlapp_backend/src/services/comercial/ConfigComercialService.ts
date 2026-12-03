// src/services/comercial/ConfigComercialService.ts
//
// Configuración del módulo comercial: líneas de negocio (CI, CH, CS),
// tratamientos tributarios (los define y valida contabilidad) y catálogo de
// servicios. Cambiar un precio o un tratamiento no altera cotizaciones ya
// emitidas: cada versión guarda su copia.
import { Prisma, type PrismaClient } from "@prisma/client";
import type { z } from "zod";

import { errorAplicacion } from "../../aplicacion/contexto";
import { actorAuditoriaDe, type ActorModulo } from "../../controller/actorModulo";
import { AccionAuditoria, ModuloAuditoria } from "../../model/Auditoria";
import type {
  ConceptoCatalogoDTO,
  EditarConceptoCatalogoDTO,
  EditarLineaNegocioDTO,
  LineaNegocioDTO,
  TratamientoTributarioDTO,
} from "../../model/Comercial";
import { validarTratamiento } from "../../utils/comercial/calculo";
import { AuditoriaService } from "../AuditoriaService";

/** Líneas del documento maestro (y del prototipo); se crean la primera vez. */
export const LINEAS_INICIALES = [
  { codigo: "CI", nombre: "Control Instalo" },
  { codigo: "CH", nombre: "Control Hogar" },
  { codigo: "CS", nombre: "Control SAS Institucional" },
] as const;

const MIME_LOGO = new Set(["image/png", "image/jpeg"]);

export class ConfigComercialService {
  private auditoria: AuditoriaService;

  constructor(private prisma: PrismaClient) {
    this.auditoria = new AuditoriaService(prisma);
  }

  async listarLineas(actor: ActorModulo) {
    await this.prisma.lineaNegocio.createMany({
      data: LINEAS_INICIALES.map((l) => ({ ...l, empresaId: actor.empresaId })),
      skipDuplicates: true,
    });
    const lineas = await this.prisma.lineaNegocio.findMany({
      where: { empresaId: actor.empresaId },
      orderBy: { codigo: "asc" },
      select: {
        id: true,
        codigo: true,
        nombre: true,
        colorPrincipal: true,
        colorAcento: true,
        logoMimeType: true,
        vigenciaDias: true,
        condicionesPorDefecto: true,
        requiereAutorizacionInterna: true,
        activo: true,
      },
    });
    return lineas.map(({ logoMimeType, ...l }) => ({ ...l, tieneLogo: !!logoMimeType }));
  }

  async crearLinea(actor: ActorModulo, dto: z.infer<typeof LineaNegocioDTO>) {
    const existe = await this.prisma.lineaNegocio.findUnique({ where: { empresaId_codigo: { empresaId: actor.empresaId, codigo: dto.codigo } } });
    if (existe) throw errorAplicacion(409, "Ya existe una línea con ese código.", "DUPLICADO");
    const linea = await this.prisma.lineaNegocio.create({ data: { ...dto, empresaId: actor.empresaId } });
    await this.auditar(actor, "LineaNegocio", linea.id, AccionAuditoria.CREAR, `Línea ${dto.codigo} creada`, null, dto);
    return linea;
  }

  async editarLinea(actor: ActorModulo, id: number, dto: z.infer<typeof EditarLineaNegocioDTO>) {
    const antes = await this.exigirLinea(actor, id);
    const despues = await this.prisma.lineaNegocio.update({ where: { id }, data: dto });
    await this.auditar(actor, "LineaNegocio", id, AccionAuditoria.EDITAR, `Línea ${antes.codigo} editada`, sinLogo(antes), sinLogo(despues));
    return sinLogo(despues);
  }

  async guardarLogo(actor: ActorModulo, id: number, archivo: { buffer: Buffer; mimetype: string } | undefined) {
    await this.exigirLinea(actor, id);
    if (!archivo || !MIME_LOGO.has(archivo.mimetype)) throw errorAplicacion(400, "El logo debe ser PNG o JPG.", "LOGO_INVALIDO");
    await this.prisma.lineaNegocio.update({ where: { id }, data: { logoBytes: archivo.buffer, logoMimeType: archivo.mimetype } });
    await this.auditar(actor, "LineaNegocio", id, "CAMBIAR_LOGO", "Logo de la línea actualizado", null, { mimeType: archivo.mimetype });
    return { ok: true };
  }

  async logo(actor: ActorModulo, id: number) {
    const linea = await this.exigirLinea(actor, id);
    if (!linea.logoBytes || !linea.logoMimeType) throw errorAplicacion(404, "La línea no tiene logo.", "NO_ENCONTRADO");
    return { bytes: Buffer.from(linea.logoBytes), mimeType: linea.logoMimeType };
  }

  async listarTratamientos(actor: ActorModulo) {
    const tratamientos = await this.prisma.tratamientoTributario.findMany({
      where: { empresaId: actor.empresaId },
      orderBy: [{ activo: "desc" }, { nombre: "asc" }],
    });
    return tratamientos.map(serializarTratamiento);
  }

  async crearTratamiento(actor: ActorModulo, dto: z.infer<typeof TratamientoTributarioDTO>) {
    validarTratamiento({ ...dto, id: null });
    const existe = await this.prisma.tratamientoTributario.findUnique({
      where: { empresaId_codigo: { empresaId: actor.empresaId, codigo: dto.codigo } },
    });
    if (existe) throw errorAplicacion(409, "Ya existe un tratamiento con ese código.", "DUPLICADO");
    const creado = await this.prisma.tratamientoTributario.create({ data: { ...dto, empresaId: actor.empresaId } });
    await this.auditar(actor, "TratamientoTributario", creado.id, AccionAuditoria.CREAR, `Tratamiento ${dto.codigo} creado (sin validar)`, null, serializarTratamiento(creado));
    return serializarTratamiento(creado);
  }

  /** Editar deja el tratamiento sin validación: contabilidad debe revisarlo otra vez. */
  async editarTratamiento(actor: ActorModulo, id: number, dto: z.infer<typeof TratamientoTributarioDTO>) {
    const antes = await this.exigirTratamiento(actor, id);
    if (dto.codigo !== antes.codigo) throw errorAplicacion(400, "El código de un tratamiento no cambia.", "CODIGO_INMUTABLE");
    validarTratamiento({ ...dto, id });
    const despues = await this.prisma.tratamientoTributario.update({
      where: { id },
      data: { ...dto, validadoPorId: null, validadoEn: null },
    });
    await this.auditar(actor, "TratamientoTributario", id, AccionAuditoria.EDITAR, "Tratamiento tributario editado (requiere validar)", serializarTratamiento(antes), serializarTratamiento(despues));
    return serializarTratamiento(despues);
  }

  async validarTratamientoContable(actor: ActorModulo, id: number, nota: string | null) {
    const antes = await this.exigirTratamiento(actor, id);
    validarTratamiento({ ...antes, id });
    const despues = await this.prisma.tratamientoTributario.update({
      where: { id },
      data: { validadoPorId: actor.id, validadoEn: new Date(), notaContable: nota ?? antes.notaContable },
    });
    await this.auditar(actor, "TratamientoTributario", id, "VALIDAR", `Tratamiento ${antes.codigo} validado por contabilidad`, null, { nota });
    return serializarTratamiento(despues);
  }

  async listarConceptos(actor: ActorModulo, filtros: { lineaId?: number; incluirInactivos?: boolean }) {
    const conceptos = await this.prisma.conceptoCatalogo.findMany({
      where: {
        empresaId: actor.empresaId,
        ...(filtros.lineaId ? { OR: [{ lineaId: filtros.lineaId }, { lineaId: null }] } : {}),
        ...(filtros.incluirInactivos ? {} : { activo: true }),
      },
      include: { linea: { select: { codigo: true } }, tratamiento: { select: { codigo: true, nombre: true } } },
      orderBy: { nombre: "asc" },
    });
    return conceptos.map((c) => ({
      ...c,
      precioReferencia: c.precioReferencia.toString(),
      costoReferencia: c.costoReferencia?.toString() ?? null,
    }));
  }

  async crearConcepto(actor: ActorModulo, dto: z.infer<typeof ConceptoCatalogoDTO>) {
    await this.validarReferencias(actor, dto.lineaId, dto.tratamientoId);
    const existe = await this.prisma.conceptoCatalogo.findUnique({ where: { empresaId_codigo: { empresaId: actor.empresaId, codigo: dto.codigo } } });
    if (existe) throw errorAplicacion(409, "Ya existe un concepto con ese código.", "DUPLICADO");
    const creado = await this.prisma.conceptoCatalogo.create({ data: { ...dto, empresaId: actor.empresaId } });
    await this.auditar(actor, "ConceptoCatalogo", creado.id, AccionAuditoria.CREAR, `Concepto ${dto.codigo}`, null, dto);
    return creado;
  }

  async editarConcepto(actor: ActorModulo, id: number, dto: z.infer<typeof EditarConceptoCatalogoDTO>) {
    const antes = await this.prisma.conceptoCatalogo.findFirst({ where: { id, empresaId: actor.empresaId } });
    if (!antes) throw errorAplicacion(404, "Concepto no encontrado", "NO_ENCONTRADO");
    await this.validarReferencias(actor, dto.lineaId, dto.tratamientoId);
    const despues = await this.prisma.conceptoCatalogo.update({ where: { id }, data: dto });
    await this.auditar(actor, "ConceptoCatalogo", id, AccionAuditoria.EDITAR, `Concepto ${antes.codigo} editado`, antes, despues);
    return despues;
  }

  private async validarReferencias(actor: ActorModulo, lineaId?: number | null, tratamientoId?: number | null) {
    if (lineaId) await this.exigirLinea(actor, lineaId);
    if (tratamientoId) await this.exigirTratamiento(actor, tratamientoId);
  }

  async exigirLinea(actor: ActorModulo, id: number) {
    const linea = await this.prisma.lineaNegocio.findFirst({ where: { id, empresaId: actor.empresaId } });
    if (!linea) throw errorAplicacion(404, "Línea de negocio no encontrada", "NO_ENCONTRADO");
    return linea;
  }

  private async exigirTratamiento(actor: ActorModulo, id: number) {
    const tratamiento = await this.prisma.tratamientoTributario.findFirst({ where: { id, empresaId: actor.empresaId } });
    if (!tratamiento) throw errorAplicacion(404, "Tratamiento tributario no encontrado", "NO_ENCONTRADO");
    return tratamiento;
  }

  private auditar(actor: ActorModulo, entidad: string, id: number, accion: string, descripcion: string, antes: unknown, despues: unknown) {
    return this.auditoria.registrar({
      modulo: ModuloAuditoria.COMERCIAL,
      entidad,
      entidadId: id,
      accion,
      empresaId: actor.empresaId,
      actor: actorAuditoriaDe(actor),
      descripcion,
      datosAntes: antes ?? undefined,
      datosDespues: despues ?? undefined,
    });
  }
}

function sinLogo<T extends { logoBytes?: unknown }>(linea: T) {
  const { logoBytes, ...resto } = linea;
  return { ...resto, tieneLogo: !!logoBytes };
}

export function serializarTratamiento(t: Prisma.TratamientoTributarioGetPayload<object>) {
  return {
    ...t,
    administracionPct: t.administracionPct.toString(),
    imprevistosPct: t.imprevistosPct.toString(),
    utilidadPct: t.utilidadPct.toString(),
    tarifaIvaPct: t.tarifaIvaPct.toString(),
    validado: !!t.validadoEn,
  };
}
