// src/services/ExpedienteLaboralService.ts
//
// Expediente laboral digital (docs/expediente-laboral.md): documentos de cada
// persona del equipo interno con versiones, anulación lógica, catálogo de
// tipos por empresa y archivo en Drive servido solo por esta API.
//
// Alcance: la empresa de quien consulta y la jerarquía de roles
// (src/utils/jerarquiaRoles.ts). Fuera de alcance → 404 sin decir si existe.
// Quien no es gerente ve su propio expediente pero no lo modifica.
import crypto from "crypto";
import path from "path";

import {
  EstadoDocumentoLaboral,
  OrigenDocumentoLaboral,
  Rol,
  type CategoriaDocumentoLaboral,
  type DocumentoLaboral,
  type Prisma,
  type PrismaClient,
  type TipoDocumentoLaboral,
} from "@prisma/client";

import { errorAplicacion, noEncontrado } from "../aplicacion/contexto";
import { actorAuditoriaDe, actorTienePermiso, type ActorModulo } from "../controller/actorModulo";
import { sha256DeArchivo } from "../middlewares/web-archivos-hmac.middleware";
import { AccionAuditoria, EntidadAuditoria, ModuloAuditoria } from "../model/Auditoria";
import {
  AFILIACION_POR_CODIGO,
  CATALOGO_BASE,
  ETIQUETA_CATEGORIA,
  rolTieneExpediente,
  type CrearTipoDocumentoInput,
  type EditarDocumentoInput,
  type EditarTipoDocumentoInput,
  type ReemplazarDocumentoInput,
  type SubirDocumentoInput,
  ListarExpedientesDTO,
  RequisitosDTO,
} from "../model/ExpedienteLaboral";
import { describirActor } from "../utils/auditoria";
import {
  eliminarDocumentoExpediente,
  leerDocumentoExpediente,
  papeleraDocumentoExpediente,
  subirDocumentoExpediente,
} from "../utils/drive_expedientes";
import { etiquetaRol, motivoRechazoGestionUsuario } from "../utils/jerarquiaRoles";
import { AuditoriaService } from "./AuditoriaService";
import {
  calcularEstadoExpediente,
  estadoDeDocumento,
  tipoObligatorioPara,
  type DocumentoParaEstado,
  type PersonaParaEstado,
  type ResumenExpediente,
  type TipoParaEstado,
} from "./expediente/estadoExpediente";
import { encenderInterruptorPorCodigo } from "./expediente/integracionUsuarios";
import { hoyYmdBogota } from "./PlanillaPersonalService";

/** Archivo recibido por multer (en disco). */
export type ArchivoSubido = Pick<Express.Multer.File, "path" | "originalname" | "mimetype" | "size">;

const personaSelect = {
  id: true,
  nombre: true,
  rol: true,
  activo: true,
  eps: true,
  arl: true,
  fondoPensiones: true,
  cajaCompensacion: true,
  gerente: { select: { empresaId: true } },
  jefeOperaciones: { select: { empresaId: true } },
  supervisor: { select: { empresaId: true } },
  operario: {
    select: {
      empresaId: true,
      funciones: true,
      cursoSalvamentoAcuatico: true,
      cursoAlturas: true,
      examenIngreso: true,
      fechaIngreso: true,
      fechaSalida: true,
      conjuntos: { select: { nit: true, nombre: true }, orderBy: { nombre: "asc" } },
    },
  },
} satisfies Prisma.UsuarioSelect;

type PersonaRow = Prisma.UsuarioGetPayload<{ select: typeof personaSelect }>;

const docEstadoSelect = {
  id: true,
  usuarioId: true,
  tipoDocumentoId: true,
  estado: true,
  fechaVencimiento: true,
  requiereActualizacion: true,
  creadoEn: true,
} satisfies Prisma.DocumentoLaboralSelect;

type Alcance = "ninguno" | "lectura" | "total";

type ErrorConEstado = Error & { status: number; code?: string };

const conflicto = (mensaje: string, codigo: string): ErrorConEstado =>
  errorAplicacion(409, mensaje, codigo) as ErrorConEstado;

/** Empresas cuyo catálogo base ya se aseguró en este proceso. */
const catalogosAsegurados = new Set<string>();

/** Solo pruebas: vuelve a crear el catálogo en la próxima consulta. */
export function olvidarCatalogosAsegurados(): void {
  catalogosAsegurados.clear();
}

/**
 * Crea los tipos base de la empresa que falten (idempotente; nunca toca los
 * existentes). Sirve dentro de una transacción (carga masiva, migración).
 */
export async function asegurarCatalogoEmpresa(
  cliente: PrismaClient | Prisma.TransactionClient,
  empresaId: string,
): Promise<void> {
  if (catalogosAsegurados.has(empresaId)) return;
  await cliente.tipoDocumentoLaboral.createMany({
    data: CATALOGO_BASE.map((tipo, i) => ({
      empresaId,
      codigo: tipo.codigo,
      nombre: tipo.nombre,
      categoria: tipo.categoria,
      descripcion: tipo.descripcion,
      permiteVarios: tipo.permiteVarios ?? false,
      manejaVencimiento: tipo.manejaVencimiento ?? false,
      diasAvisoVencimiento: tipo.diasAvisoVencimiento ?? 30,
      requeridoParaRoles: tipo.requeridoParaRoles ?? [],
      requeridoParaFunciones: tipo.requeridoParaFunciones ?? [],
      sistema: tipo.sistema ?? false,
      orden: (i + 1) * 10,
    })),
    skipDuplicates: true,
  });
  // Dentro de una transacción el catálogo solo existe si esta termina bien:
  // ahí no se recuerda (la próxima vez se vuelve a asegurar, sin costo).
  if (typeof (cliente as PrismaClient).$transaction === "function") catalogosAsegurados.add(empresaId);
}

function ymd(fecha: Date | null | undefined): string | null {
  return fecha ? fecha.toISOString().slice(0, 10) : null;
}

function empresaDeRol(persona: PersonaRow): string | null {
  return (
    persona.gerente?.empresaId ??
    persona.jefeOperaciones?.empresaId ??
    persona.supervisor?.empresaId ??
    persona.operario?.empresaId ??
    null
  );
}

function personaParaEstado(persona: PersonaRow): PersonaParaEstado {
  return {
    rol: persona.rol,
    activo: persona.activo,
    funciones: persona.operario?.funciones ?? [],
    interruptores: persona.operario
      ? {
          cursoSalvamentoAcuatico: persona.operario.cursoSalvamentoAcuatico,
          cursoAlturas: persona.operario.cursoAlturas,
          examenIngreso: persona.operario.examenIngreso,
        }
      : null,
  };
}

function nombreArchivoSeguro(nombre: string): string {
  const base = path.basename(String(nombre ?? "")).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").trim();
  return base.slice(0, 200) || "documento";
}

function extensionDe(nombre: string, mime: string): string {
  const ext = path.extname(nombre).toLowerCase();
  if ([".pdf", ".jpg", ".jpeg", ".png"].includes(ext)) return ext === ".jpeg" ? ".jpg" : ext;
  if (mime === "application/pdf") return ".pdf";
  if (mime === "image/png") return ".png";
  return ".jpg";
}

const SEMAFORO_ORDEN: Record<ResumenExpediente["semaforo"], number> = { ROJO: 0, AMARILLO: 1, VERDE: 2 };

export class ExpedienteLaboralService {
  private readonly auditoria: AuditoriaService;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly actor: ActorModulo,
  ) {
    this.auditoria = new AuditoriaService(prisma);
  }

  /* ===================== Catálogo ===================== */

  /** Crea los tipos base que falten (idempotente; nunca toca los existentes). */
  async asegurarCatalogo(empresaId = this.actor.empresaId): Promise<void> {
    await asegurarCatalogoEmpresa(this.prisma, empresaId);
  }

  private async tiposDeEmpresa(): Promise<TipoDocumentoLaboral[]> {
    await this.asegurarCatalogo();
    return this.prisma.tipoDocumentoLaboral.findMany({
      where: { empresaId: this.actor.empresaId },
      orderBy: [{ orden: "asc" }, { id: "asc" }],
    });
  }

  private tipoPublico(tipo: TipoDocumentoLaboral) {
    return {
      id: tipo.id,
      codigo: tipo.codigo,
      nombre: tipo.nombre,
      categoria: tipo.categoria,
      categoriaEtiqueta: ETIQUETA_CATEGORIA[tipo.categoria],
      descripcion: tipo.descripcion,
      permiteVarios: tipo.permiteVarios,
      manejaVencimiento: tipo.manejaVencimiento,
      diasAvisoVencimiento: tipo.diasAvisoVencimiento,
      requeridoParaRoles: tipo.requeridoParaRoles,
      requeridoParaFunciones: tipo.requeridoParaFunciones,
      sistema: tipo.sistema,
      activo: tipo.activo,
      orden: tipo.orden,
    };
  }

  async listarTipos() {
    const tipos = await this.tiposDeEmpresa();
    const vigentes = await this.prisma.documentoLaboral.groupBy({
      by: ["tipoDocumentoId"],
      where: { empresaId: this.actor.empresaId, estado: EstadoDocumentoLaboral.VIGENTE },
      _count: { _all: true },
    });
    const porTipo = new Map(vigentes.map((v) => [v.tipoDocumentoId, v._count._all]));
    return tipos.map((tipo) => ({ ...this.tipoPublico(tipo), documentosVigentes: porTipo.get(tipo.id) ?? 0 }));
  }

  /** Tipos obligatorios para un rol y funciones (formulario de crear trabajador). */
  async requisitos(payload: unknown) {
    const dto = RequisitosDTO.parse(payload);
    const tipos = await this.tiposDeEmpresa();
    const persona = { rol: dto.rol, activo: true, funciones: dto.funciones };
    return tipos
      .filter((tipo) => tipo.activo)
      .map((tipo) => ({ ...this.tipoPublico(tipo), obligatorio: tipoObligatorioPara(tipo, persona) }));
  }

  async crearTipo(dto: CrearTipoDocumentoInput) {
    await this.asegurarCatalogo();
    const base = dto.nombre
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40);
    const codigo = `P_${base || "TIPO"}_${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    const creado = await this.prisma.$transaction(async (tx) => {
      const tipo = await tx.tipoDocumentoLaboral.create({
        data: {
          empresaId: this.actor.empresaId,
          codigo,
          nombre: dto.nombre,
          categoria: dto.categoria,
          descripcion: dto.descripcion ?? null,
          permiteVarios: dto.permiteVarios,
          manejaVencimiento: dto.manejaVencimiento,
          diasAvisoVencimiento: dto.diasAvisoVencimiento,
          requeridoParaRoles: dto.requeridoParaRoles,
          requeridoParaFunciones: dto.requeridoParaFunciones,
          orden: dto.orden ?? 1000,
        },
      });
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PERSONAL,
        entidad: EntidadAuditoria.TIPO_DOCUMENTO_LABORAL,
        entidadId: tipo.id,
        accion: AccionAuditoria.CREAR,
        empresaId: this.actor.empresaId,
        actor: actorAuditoriaDe(this.actor),
        descripcion: `${describirActor(actorAuditoriaDe(this.actor))} creó el tipo de documento laboral "${tipo.nombre}".`,
        datosDespues: this.tipoPublico(tipo),
      });
      return tipo;
    });
    return this.tipoPublico(creado);
  }

  async editarTipo(id: number, dto: EditarTipoDocumentoInput) {
    const tipo = await this.prisma.tipoDocumentoLaboral.findFirst({
      where: { id, empresaId: this.actor.empresaId },
    });
    if (!tipo) throw noEncontrado("Tipo de documento no encontrado.");
    if (tipo.sistema && dto.categoria && dto.categoria !== tipo.categoria) {
      throw errorAplicacion(400, "Los tipos del sistema no cambian de categoría.");
    }

    if (dto.permiteVarios === false && tipo.permiteVarios) {
      const repetidos = await this.prisma.documentoLaboral.groupBy({
        by: ["usuarioId"],
        where: { tipoDocumentoId: id, estado: EstadoDocumentoLaboral.VIGENTE },
        _count: { _all: true },
        having: { usuarioId: { _count: { gt: 1 } } },
      });
      if (repetidos.length) {
        throw conflicto(
          `Hay ${repetidos.length} persona(s) con varios documentos vigentes de este tipo; no se puede pasar a "uno solo".`,
          "TIPO_CON_VARIOS_VIGENTES",
        );
      }
    }

    const actualizado = await this.prisma.$transaction(async (tx) => {
      const nuevo = await tx.tipoDocumentoLaboral.update({ where: { id }, data: dto });
      const antes = this.tipoPublico(tipo) as Record<string, unknown>;
      const despues = this.tipoPublico(nuevo) as Record<string, unknown>;
      const campos = Object.keys(dto).filter(
        (campo) => JSON.stringify(antes[campo]) !== JSON.stringify(despues[campo]),
      );
      if (campos.length) {
        await new AuditoriaService(tx).registrarEstricto({
          modulo: ModuloAuditoria.PERSONAL,
          entidad: EntidadAuditoria.TIPO_DOCUMENTO_LABORAL,
          entidadId: id,
          accion: AccionAuditoria.EDITAR,
          empresaId: this.actor.empresaId,
          actor: actorAuditoriaDe(this.actor),
          descripcion: `${describirActor(actorAuditoriaDe(this.actor))} editó el tipo de documento laboral "${nuevo.nombre}".`,
          datosAntes: Object.fromEntries(campos.map((c) => [c, antes[c]])),
          datosDespues: Object.fromEntries(campos.map((c) => [c, despues[c]])),
          metadataJson: { campos },
        });
      }
      return nuevo;
    });
    return this.tipoPublico(actualizado);
  }

  /* ===================== Alcance ===================== */

  private alcanceSobre(persona: Pick<PersonaRow, "id" | "rol">): Alcance {
    if (persona.id === this.actor.id) return this.actor.rol === Rol.gerente ? "total" : "lectura";
    const motivo = motivoRechazoGestionUsuario({
      actor: { id: this.actor.id, rol: this.actor.rol },
      objetivoId: persona.id,
      rolActual: persona.rol,
    });
    return motivo ? "ninguno" : "total";
  }

  /** Persona de la empresa con expediente y dentro de la jerarquía; si no, 404. */
  private async personaVisible(usuarioId: string): Promise<{ persona: PersonaRow; alcance: Alcance }> {
    const persona = await this.prisma.usuario.findUnique({ where: { id: usuarioId }, select: personaSelect });
    if (!persona) throw noEncontrado("Expediente no encontrado.");

    // Personal interno de la empresa, o alguien con documentos en ella aunque
    // hoy tenga otro rol (los documentos no se pierden al cambiar de rol).
    const deLaEmpresaPorRol = empresaDeRol(persona) === this.actor.empresaId && rolTieneExpediente(persona.rol);
    if (!deLaEmpresaPorRol) {
      const documentosAqui = await this.prisma.documentoLaboral.count({
        where: { usuarioId, empresaId: this.actor.empresaId },
      });
      if (documentosAqui === 0) throw noEncontrado("Expediente no encontrado.");
    }

    const alcance = this.alcanceSobre(persona);
    if (alcance === "ninguno") throw noEncontrado("Expediente no encontrado.");
    return { persona, alcance };
  }

  private async personaModificable(usuarioId: string): Promise<PersonaRow> {
    const { persona, alcance } = await this.personaVisible(usuarioId);
    if (alcance !== "total") {
      throw errorAplicacion(
        403,
        "No puedes modificar tu propio expediente laboral: lo hace alguien de un rol superior.",
        "EXPEDIENTE_PROPIO",
      );
    }
    return persona;
  }

  private async documentoDeEmpresa(documentoId: number) {
    const doc = await this.prisma.documentoLaboral.findFirst({
      where: { id: documentoId, empresaId: this.actor.empresaId },
      include: { tipoDocumento: true },
    });
    if (!doc) throw noEncontrado("Documento no encontrado.");
    return doc;
  }

  private puedeAnular(): Promise<boolean> {
    return actorTienePermiso(this.actor, "expedientes.anular");
  }

  /* ===================== Lectura ===================== */

  private documentoPublico(
    doc: DocumentoLaboral,
    tipo: Pick<TipoDocumentoLaboral, "manejaVencimiento" | "diasAvisoVencimiento">,
    hoy = hoyYmdBogota(),
  ) {
    const estadoActual =
      doc.estado === EstadoDocumentoLaboral.VIGENTE ? estadoDeDocumento(doc, tipo, hoy) : null;
    return {
      id: doc.id,
      tipoDocumentoId: doc.tipoDocumentoId,
      cadenaId: doc.cadenaId,
      version: doc.version,
      reemplazaAId: doc.reemplazaAId,
      estado: doc.estado,
      origen: doc.origen,
      estadoDocumento: estadoActual?.estado ?? null,
      diasParaVencer: estadoActual?.diasParaVencer ?? null,
      nombreArchivo: doc.nombreArchivo,
      mimeType: doc.mimeType,
      tamanoBytes: doc.tamanoBytes,
      esEnlaceExterno: doc.driveFileId == null,
      urlExterna: doc.urlExterna,
      archivoUrl: `/expedientes/documentos/${doc.id}/archivo`,
      fechaExpedicion: ymd(doc.fechaExpedicion),
      fechaVencimiento: ymd(doc.fechaVencimiento),
      observaciones: doc.observaciones,
      requiereActualizacion: doc.requiereActualizacion,
      motivoActualizacion: doc.motivoActualizacion,
      subidoPor: { id: doc.subidoPorId, nombre: doc.subidoPorNombre },
      creadoEn: doc.creadoEn,
      actualizadoEn: doc.actualizadoEn,
      anulacion:
        doc.estado === EstadoDocumentoLaboral.ANULADO
          ? {
              por: { id: doc.anuladoPorId, nombre: doc.anuladoPorNombre },
              en: doc.anuladoEn,
              motivo: doc.motivoAnulacion,
            }
          : null,
    };
  }

  async listar(payload: unknown) {
    const dto = ListarExpedientesDTO.parse(payload ?? {});
    const empresaId = this.actor.empresaId;
    const tipos = await this.tiposDeEmpresa();

    const filtroTexto = dto.q
      ? {
          OR: [
            { nombre: { contains: dto.q, mode: "insensitive" as const } },
            { id: { contains: dto.q } },
          ],
        }
      : {};
    const filtroEstado = dto.estado === "todos" ? {} : { activo: dto.estado === "activos" };

    const personas = await this.prisma.usuario.findMany({
      where: {
        AND: [
          {
            OR: [
              { gerente: { empresaId } },
              { jefeOperaciones: { empresaId } },
              { supervisor: { empresaId } },
              { operario: { empresaId } },
              { documentosLaborales: { some: { empresaId } } },
            ],
          },
          filtroTexto,
          filtroEstado,
        ],
      },
      select: personaSelect,
      orderBy: { nombre: "asc" },
    });

    // La consulta ya trae solo personal interno de la empresa o personas con
    // documentos en ella (p. ej. quien pasó a otro rol); falta la jerarquía.
    const visibles = personas.filter((p) => this.alcanceSobre(p) !== "ninguno");
    const resumenes = await this.resumirPersonas(visibles, tipos);

    const filas = visibles.map((persona) => {
      const resumen = resumenes.get(persona.id)!;
      return {
        id: persona.id,
        nombre: persona.nombre,
        rol: persona.rol,
        rolEtiqueta: etiquetaRol(persona.rol),
        activo: persona.activo,
        funciones: persona.operario?.funciones ?? [],
        conjuntos: (persona.operario?.conjuntos ?? []).map((c) => c.nombre),
        resumen,
      };
    });

    const contadores = {
      total: filas.length,
      incompletos: filas.filter((f) => !f.resumen.completo || f.resumen.pendientes > 0).length,
      porVencer: filas.filter((f) => f.resumen.porVencer > 0).length,
      vencidos: filas.filter((f) => f.resumen.vencidos > 0).length,
      porActualizar: filas.filter((f) => f.resumen.porActualizar > 0).length,
      alDia: filas.filter((f) => f.resumen.semaforo === "VERDE").length,
    };

    const filtradas = filas.filter((f) => {
      switch (dto.filtro) {
        case "incompletos":
          return !f.resumen.completo || f.resumen.pendientes > 0;
        case "por_vencer":
          return f.resumen.porVencer > 0;
        case "vencidos":
          return f.resumen.vencidos > 0;
        case "por_actualizar":
          return f.resumen.porActualizar > 0;
        case "al_dia":
          return f.resumen.semaforo === "VERDE";
        default:
          return true;
      }
    });
    filtradas.sort(
      (a, b) =>
        SEMAFORO_ORDEN[a.resumen.semaforo] - SEMAFORO_ORDEN[b.resumen.semaforo] ||
        a.nombre.localeCompare(b.nombre, "es"),
    );

    return { contadores, personas: filtradas };
  }

  /** Resumen de cada persona a partir de sus documentos vigentes en la empresa. */
  private async resumirPersonas(
    personas: PersonaRow[],
    tipos: TipoParaEstado[],
  ): Promise<Map<string, ResumenExpediente>> {
    const documentos = personas.length
      ? await this.prisma.documentoLaboral.findMany({
          where: {
            empresaId: this.actor.empresaId,
            estado: EstadoDocumentoLaboral.VIGENTE,
            usuarioId: { in: personas.map((p) => p.id) },
          },
          select: docEstadoSelect,
        })
      : [];
    const docsPorPersona = new Map<string, DocumentoParaEstado[]>();
    for (const doc of documentos) {
      const lista = docsPorPersona.get(doc.usuarioId) ?? [];
      lista.push(doc);
      docsPorPersona.set(doc.usuarioId, lista);
    }
    const hoy = hoyYmdBogota();
    return new Map(
      personas.map((persona) => [
        persona.id,
        calcularEstadoExpediente({
          tipos,
          documentos: docsPorPersona.get(persona.id) ?? [],
          persona: personaParaEstado(persona),
          hoyYmd: hoy,
        }).resumen,
      ]),
    );
  }

  /**
   * Resumen del expediente de estas personas, solo de las que quien consulta
   * puede ver (empresa, personal interno o con documentos aquí, jerarquía).
   * Lo usa la columna "Expediente" de la planilla.
   */
  async resumenesPara(usuarioIds: string[]): Promise<Map<string, ResumenExpediente>> {
    const ids = [...new Set(usuarioIds.filter(Boolean))];
    if (!ids.length) return new Map();
    const empresaId = this.actor.empresaId;
    const personas = await this.prisma.usuario.findMany({
      where: {
        id: { in: ids },
        OR: [
          { gerente: { empresaId } },
          { jefeOperaciones: { empresaId } },
          { supervisor: { empresaId } },
          { operario: { empresaId } },
          { documentosLaborales: { some: { empresaId } } },
        ],
      },
      select: personaSelect,
    });
    const visibles = personas.filter((p) => this.alcanceSobre(p) !== "ninguno");
    return this.resumirPersonas(visibles, await this.tiposDeEmpresa());
  }

  async obtener(usuarioId: string) {
    const { persona, alcance } = await this.personaVisible(usuarioId);
    const tipos = await this.tiposDeEmpresa();
    const [puedeCargar, puedeAnular, puedeConfigurar] = await Promise.all([
      actorTienePermiso(this.actor, "expedientes.cargar"),
      this.puedeAnular(),
      actorTienePermiso(this.actor, "expedientes.configurar"),
    ]);

    const documentos = await this.prisma.documentoLaboral.findMany({
      where: {
        usuarioId,
        empresaId: this.actor.empresaId,
        estado: puedeAnular
          ? { in: [EstadoDocumentoLaboral.VIGENTE, EstadoDocumentoLaboral.ANULADO] }
          : EstadoDocumentoLaboral.VIGENTE,
      },
      orderBy: [{ creadoEn: "desc" }, { id: "desc" }],
    });

    const hoy = hoyYmdBogota();
    const { items, resumen } = calcularEstadoExpediente({
      tipos,
      documentos,
      persona: personaParaEstado(persona),
      hoyYmd: hoy,
    });
    const tipoPorId = new Map(tipos.map((t) => [t.id, t]));
    const docPorId = new Map(documentos.map((d) => [d.id, d]));

    const crearItem = (item: (typeof items)[number]) => {
      const tipo = tipoPorId.get(item.tipoDocumentoId)!;
      const afiliacion = AFILIACION_POR_CODIGO[tipo.codigo];
      return {
        tipo: this.tipoPublico(tipo),
        obligatorio: item.obligatorio,
        estado: item.estado,
        diasParaVencer: item.diasParaVencer,
        entidadActual: afiliacion ? (persona[afiliacion.campo] ?? null) : null,
        documentos: item.documentoIds.map((id) => this.documentoPublico(docPorId.get(id)!, tipo, hoy)),
      };
    };
    const categorias = new Map<CategoriaDocumentoLaboral, ReturnType<typeof crearItem>[]>();
    for (const item of items) {
      const tipo = tipoPorId.get(item.tipoDocumentoId)!;
      const lista = categorias.get(tipo.categoria) ?? [];
      lista.push(crearItem(item));
      categorias.set(tipo.categoria, lista);
    }

    const modificable = alcance === "total";
    const anulados = documentos
      .filter((d) => d.estado === EstadoDocumentoLaboral.ANULADO)
      .map((d) => ({ ...this.documentoPublico(d, tipoPorId.get(d.tipoDocumentoId)!, hoy), tipoNombre: tipoPorId.get(d.tipoDocumentoId)?.nombre ?? "" }));
    const vigentesPorTipo = new Set(
      documentos.filter((d) => d.estado === EstadoDocumentoLaboral.VIGENTE).map((d) => d.tipoDocumentoId),
    );

    return {
      persona: {
        id: persona.id,
        nombre: persona.nombre,
        rol: persona.rol,
        rolEtiqueta: etiquetaRol(persona.rol),
        activo: persona.activo,
        funciones: persona.operario?.funciones ?? [],
        conjuntos: persona.operario?.conjuntos ?? [],
        fechaIngreso: ymd(persona.operario?.fechaIngreso),
        fechaSalida: ymd(persona.operario?.fechaSalida),
        afiliaciones: {
          eps: persona.eps,
          arl: persona.arl,
          fondoPensiones: persona.fondoPensiones,
          cajaCompensacion: persona.cajaCompensacion,
        },
      },
      resumen,
      categorias: [...categorias.entries()].map(([categoria, lista]) => ({
        categoria,
        etiqueta: ETIQUETA_CATEGORIA[categoria],
        items: lista,
      })),
      anulados,
      tiposDisponibles: tipos
        .filter((t) => t.activo)
        .map((t) => ({ ...this.tipoPublico(t), tieneVigente: vigentesPorTipo.has(t.id) })),
      acciones: {
        cargar: modificable && puedeCargar,
        anular: modificable && puedeAnular,
        purgar: modificable && this.actor.rol === Rol.gerente,
        configurar: puedeConfigurar,
      },
    };
  }

  async versiones(documentoId: number) {
    const doc = await this.documentoDeEmpresa(documentoId);
    await this.personaVisible(doc.usuarioId);
    const puedeAnular = await this.puedeAnular();
    if (doc.estado === EstadoDocumentoLaboral.ANULADO && !puedeAnular) {
      throw noEncontrado("Documento no encontrado.");
    }
    const cadena = await this.prisma.documentoLaboral.findMany({
      where: { cadenaId: doc.cadenaId, empresaId: this.actor.empresaId },
      orderBy: [{ version: "desc" }, { id: "desc" }],
    });
    return {
      tipo: this.tipoPublico(doc.tipoDocumento),
      versiones: cadena
        .filter((v) => puedeAnular || v.estado !== EstadoDocumentoLaboral.ANULADO)
        .map((v) => this.documentoPublico(v, doc.tipoDocumento)),
    };
  }

  async historial(usuarioId: string) {
    await this.personaVisible(usuarioId);
    const puedeAnular = await this.puedeAnular();
    const eventos = await this.prisma.auditoriaEvento.findMany({
      where: {
        empresaId: this.actor.empresaId,
        modulo: ModuloAuditoria.PERSONAL,
        entidad: EntidadAuditoria.EXPEDIENTE_LABORAL,
        entidadId: usuarioId,
        ...(puedeAnular
          ? {}
          : { accion: { notIn: [AccionAuditoria.ANULAR, AccionAuditoria.PURGAR] } }),
      },
      select: {
        id: true,
        accion: true,
        actorId: true,
        actorRol: true,
        actorNombre: true,
        origen: true,
        descripcion: true,
        metadataJson: true,
        creadoEn: true,
      },
      orderBy: [{ creadoEn: "desc" }, { id: "desc" }],
      take: 300,
    });
    return eventos.map((e) => ({ ...e, id: e.id.toString() }));
  }

  /** Stream del archivo (con auditoría de consulta o descarga). */
  async archivo(documentoId: number, descarga: boolean) {
    const doc = await this.documentoDeEmpresa(documentoId);
    const { persona } = await this.personaVisible(doc.usuarioId);
    if (doc.estado === EstadoDocumentoLaboral.ANULADO && !(await this.puedeAnular())) {
      throw noEncontrado("Documento no encontrado.");
    }
    if (!doc.driveFileId) {
      throw noEncontrado("Este documento es un enlace externo heredado: ábrelo desde su enlace.");
    }

    const stream = await leerDocumentoExpediente(doc.driveFileId);
    const ext = extensionDe(doc.nombreArchivo, doc.mimeType ?? "");
    const nombre = `${doc.tipoDocumento.nombre} - ${persona.nombre} (v${doc.version})${ext}`
      .replace(/[\\/:*?"<>|]/g, "-");

    await this.auditoria.registrar({
      modulo: ModuloAuditoria.PERSONAL,
      entidad: EntidadAuditoria.EXPEDIENTE_LABORAL,
      entidadId: doc.usuarioId,
      accion: descarga ? AccionAuditoria.DESCARGAR_DOCUMENTO : AccionAuditoria.CONSULTAR_DOCUMENTO,
      empresaId: this.actor.empresaId,
      actor: actorAuditoriaDe(this.actor),
      descripcion: `${describirActor(actorAuditoriaDe(this.actor))} ${descarga ? "descargó" : "consultó"} "${doc.tipoDocumento.nombre}" (v${doc.version}) de ${persona.nombre}.`,
      metadataJson: { documentoId: doc.id, version: doc.version },
    });

    return { stream, nombre, mimeType: doc.mimeType || "application/octet-stream" };
  }

  /* ===================== Escritura ===================== */

  private validarFechas(
    tipo: Pick<TipoDocumentoLaboral, "manejaVencimiento" | "nombre">,
    fechas: { fechaExpedicion: Date | null; fechaVencimiento: Date | null },
  ) {
    const hoy = hoyYmdBogota();
    const expedicion = ymd(fechas.fechaExpedicion);
    const vencimiento = ymd(fechas.fechaVencimiento);
    if (expedicion && expedicion > hoy) {
      throw errorAplicacion(400, "La fecha de expedición no puede ser posterior a hoy.");
    }
    if (expedicion && vencimiento && vencimiento < expedicion) {
      throw errorAplicacion(400, "El vencimiento no puede ser anterior a la expedición.");
    }
    if (tipo.manejaVencimiento && !vencimiento) {
      throw errorAplicacion(400, `Indica la fecha de vencimiento de "${tipo.nombre}".`);
    }
  }

  /** El mismo archivo vigente en la misma persona o, sin confirmación, en otra. */
  private async revisarDuplicado(sha256: string, usuarioId: string, confirmado: boolean) {
    const iguales = await this.prisma.documentoLaboral.findMany({
      where: { empresaId: this.actor.empresaId, sha256, estado: EstadoDocumentoLaboral.VIGENTE },
      select: { usuarioId: true, tipoDocumento: { select: { nombre: true } } },
      take: 5,
    });
    const propio = iguales.find((d) => d.usuarioId === usuarioId);
    if (propio) {
      throw conflicto(
        `Este mismo archivo ya está cargado en este expediente como "${propio.tipoDocumento.nombre}".`,
        "DOCUMENTO_DUPLICADO",
      );
    }
    if (iguales.length && !confirmado) {
      throw conflicto(
        "Este mismo archivo ya está en el expediente de otra persona. Revisa que lo estés subiendo a quien corresponde; si es correcto, confírmalo.",
        "DOCUMENTO_DUPLICADO_OTRA_PERSONA",
      );
    }
  }

  private async bloquearExpediente(tx: Prisma.TransactionClient, usuarioId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`expediente:${this.actor.empresaId}:${usuarioId}`})::bigint)`;
  }

  private async asegurarUnicoVigente(
    cliente: PrismaClient | Prisma.TransactionClient,
    tipo: Pick<TipoDocumentoLaboral, "id" | "permiteVarios" | "nombre">,
    usuarioId: string,
  ) {
    if (tipo.permiteVarios) return;
    const vigente = await cliente.documentoLaboral.count({
      where: { usuarioId, tipoDocumentoId: tipo.id, estado: EstadoDocumentoLaboral.VIGENTE },
    });
    if (vigente > 0) {
      throw conflicto(
        `Ya hay un "${tipo.nombre}" vigente en este expediente: usa Reemplazar para subir una versión nueva.`,
        "TIPO_YA_CARGADO",
      );
    }
  }

  private nombreEnDrive(tipo: Pick<TipoDocumentoLaboral, "nombre">, version: number, archivo: ArchivoSubido) {
    return `${tipo.nombre} - ${hoyYmdBogota()} - v${version}${extensionDe(archivo.originalname, archivo.mimetype)}`;
  }

  /** Sube un documento nuevo (versión 1 de una cadena). */
  async subir(usuarioId: string, dto: SubirDocumentoInput, archivo: ArchivoSubido) {
    const persona = await this.personaModificable(usuarioId);
    await this.asegurarCatalogo();
    const tipo = await this.prisma.tipoDocumentoLaboral.findFirst({
      where: { id: dto.tipoDocumentoId, empresaId: this.actor.empresaId },
    });
    if (!tipo) throw noEncontrado("Tipo de documento no encontrado.");
    if (!tipo.activo) throw errorAplicacion(400, `"${tipo.nombre}" está desactivado en la configuración.`);

    const fechas = {
      fechaExpedicion: dto.fechaExpedicion ?? null,
      fechaVencimiento: dto.fechaVencimiento ?? null,
    };
    this.validarFechas(tipo, fechas);
    const sha256 = await sha256DeArchivo(archivo.path);
    await this.revisarDuplicado(sha256, usuarioId, dto.confirmarDuplicado === true);
    await this.asegurarUnicoVigente(this.prisma, tipo, usuarioId);

    let driveFileId: string | null = null;
    try {
      driveFileId = await subirDocumentoExpediente({
        filePath: archivo.path,
        nombreArchivo: this.nombreEnDrive(tipo, 1, archivo),
        mimeType: archivo.mimetype,
        empresaId: this.actor.empresaId,
        usuarioId,
      });
      const fileId = driveFileId;
      const actor = actorAuditoriaDe(this.actor);

      const creado = await this.prisma.$transaction(async (tx) => {
        await this.bloquearExpediente(tx, usuarioId);
        await this.asegurarUnicoVigente(tx, tipo, usuarioId);
        const doc = await tx.documentoLaboral.create({
          data: {
            empresaId: this.actor.empresaId,
            usuarioId,
            tipoDocumentoId: tipo.id,
            cadenaId: crypto.randomUUID(),
            version: 1,
            estado: EstadoDocumentoLaboral.VIGENTE,
            origen:
              dto.origen === "CREACION_USUARIO"
                ? OrigenDocumentoLaboral.CREACION_USUARIO
                : OrigenDocumentoLaboral.EXPEDIENTE,
            driveFileId: fileId,
            nombreArchivo: nombreArchivoSeguro(archivo.originalname),
            mimeType: archivo.mimetype,
            tamanoBytes: archivo.size,
            sha256,
            ...fechas,
            observaciones: dto.observaciones ?? null,
            subidoPorId: this.actor.id,
            subidoPorNombre: this.actor.nombre,
          },
        });
        const interruptor = await encenderInterruptorPorCodigo(tx, tipo.codigo, usuarioId);
        await new AuditoriaService(tx).registrarEstricto({
          modulo: ModuloAuditoria.PERSONAL,
          entidad: EntidadAuditoria.EXPEDIENTE_LABORAL,
          entidadId: usuarioId,
          accion: AccionAuditoria.CREAR,
          empresaId: this.actor.empresaId,
          actor,
          descripcion: `${describirActor(actor)} cargó "${tipo.nombre}" al expediente de ${persona.nombre}.`,
          datosDespues: this.resumenAuditable(doc),
          metadataJson: {
            documentoId: doc.id,
            tipoDocumentoId: tipo.id,
            codigo: tipo.codigo,
            ...(interruptor ? { interruptorEncendido: interruptor } : {}),
          },
        });
        return doc;
      });
      return this.documentoPublico(creado, tipo);
    } catch (error) {
      if (driveFileId) await eliminarDocumentoExpediente(driveFileId).catch(() => undefined);
      throw error;
    }
  }

  /** Nueva versión de un documento vigente; la anterior queda REEMPLAZADO con su archivo. */
  async reemplazar(documentoId: number, dto: ReemplazarDocumentoInput, archivo: ArchivoSubido) {
    const anterior = await this.documentoDeEmpresa(documentoId);
    const persona = await this.personaModificable(anterior.usuarioId);
    if (anterior.estado !== EstadoDocumentoLaboral.VIGENTE) {
      throw conflicto("Solo se reemplaza la versión vigente de un documento.", "DOCUMENTO_NO_VIGENTE");
    }
    const tipo = anterior.tipoDocumento;
    const fechas = {
      fechaExpedicion: dto.fechaExpedicion ?? null,
      fechaVencimiento: dto.fechaVencimiento ?? null,
    };
    this.validarFechas(tipo, fechas);
    const sha256 = await sha256DeArchivo(archivo.path);
    await this.revisarDuplicado(sha256, anterior.usuarioId, dto.confirmarDuplicado === true);

    let driveFileId: string | null = null;
    try {
      const { _max } = await this.prisma.documentoLaboral.aggregate({
        where: { cadenaId: anterior.cadenaId },
        _max: { version: true },
      });
      const versionPrevista = (_max.version ?? anterior.version) + 1;
      driveFileId = await subirDocumentoExpediente({
        filePath: archivo.path,
        nombreArchivo: this.nombreEnDrive(tipo, versionPrevista, archivo),
        mimeType: archivo.mimetype,
        empresaId: this.actor.empresaId,
        usuarioId: anterior.usuarioId,
      });
      const fileId = driveFileId;
      const actor = actorAuditoriaDe(this.actor);

      const nuevo = await this.prisma.$transaction(async (tx) => {
        await this.bloquearExpediente(tx, anterior.usuarioId);
        const { count } = await tx.documentoLaboral.updateMany({
          where: { id: anterior.id, estado: EstadoDocumentoLaboral.VIGENTE },
          data: { estado: EstadoDocumentoLaboral.REEMPLAZADO },
        });
        if (count === 0) {
          throw conflicto(
            "Alguien más acaba de cambiar este documento. Vuelve a abrir el expediente.",
            "DOCUMENTO_CAMBIADO",
          );
        }
        const max = await tx.documentoLaboral.aggregate({
          where: { cadenaId: anterior.cadenaId },
          _max: { version: true },
        });
        const doc = await tx.documentoLaboral.create({
          data: {
            empresaId: this.actor.empresaId,
            usuarioId: anterior.usuarioId,
            tipoDocumentoId: tipo.id,
            cadenaId: anterior.cadenaId,
            version: (max._max.version ?? anterior.version) + 1,
            reemplazaAId: anterior.id,
            estado: EstadoDocumentoLaboral.VIGENTE,
            origen: OrigenDocumentoLaboral.EXPEDIENTE,
            driveFileId: fileId,
            nombreArchivo: nombreArchivoSeguro(archivo.originalname),
            mimeType: archivo.mimetype,
            tamanoBytes: archivo.size,
            sha256,
            ...fechas,
            observaciones: dto.observaciones ?? null,
            subidoPorId: this.actor.id,
            subidoPorNombre: this.actor.nombre,
          },
        });
        await encenderInterruptorPorCodigo(tx, tipo.codigo, anterior.usuarioId);
        await new AuditoriaService(tx).registrarEstricto({
          modulo: ModuloAuditoria.PERSONAL,
          entidad: EntidadAuditoria.EXPEDIENTE_LABORAL,
          entidadId: anterior.usuarioId,
          accion: AccionAuditoria.REEMPLAZAR,
          empresaId: this.actor.empresaId,
          actor,
          descripcion: `${describirActor(actor)} reemplazó "${tipo.nombre}" de ${persona.nombre} (versión ${anterior.version} → ${doc.version}).`,
          datosAntes: this.resumenAuditable(anterior),
          datosDespues: this.resumenAuditable(doc),
          metadataJson: { documentoId: doc.id, reemplazaAId: anterior.id, codigo: tipo.codigo },
        });
        return doc;
      });
      return this.documentoPublico(nuevo, tipo);
    } catch (error) {
      if (driveFileId) await eliminarDocumentoExpediente(driveFileId).catch(() => undefined);
      throw error;
    }
  }

  /** Corrige fechas u observaciones de la versión vigente (el archivo no cambia). */
  async editar(documentoId: number, dto: EditarDocumentoInput) {
    const doc = await this.documentoDeEmpresa(documentoId);
    const persona = await this.personaModificable(doc.usuarioId);
    if (doc.estado !== EstadoDocumentoLaboral.VIGENTE) {
      throw conflicto("Solo se editan los datos de la versión vigente.", "DOCUMENTO_NO_VIGENTE");
    }
    const data = {
      fechaExpedicion: dto.fechaExpedicion !== undefined ? dto.fechaExpedicion : doc.fechaExpedicion,
      fechaVencimiento: dto.fechaVencimiento !== undefined ? dto.fechaVencimiento : doc.fechaVencimiento,
      observaciones: dto.observaciones !== undefined ? dto.observaciones || null : doc.observaciones,
    };
    this.validarFechas(doc.tipoDocumento, data);

    const antes = {
      fechaExpedicion: ymd(doc.fechaExpedicion),
      fechaVencimiento: ymd(doc.fechaVencimiento),
      observaciones: doc.observaciones,
    };
    const despues = {
      fechaExpedicion: ymd(data.fechaExpedicion),
      fechaVencimiento: ymd(data.fechaVencimiento),
      observaciones: data.observaciones,
    };
    const campos = (Object.keys(antes) as Array<keyof typeof antes>).filter((c) => antes[c] !== despues[c]);
    if (!campos.length) return this.documentoPublico(doc, doc.tipoDocumento);

    const actor = actorAuditoriaDe(this.actor);
    const actualizado = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.documentoLaboral.updateMany({
        where: { id: doc.id, estado: EstadoDocumentoLaboral.VIGENTE },
        data,
      });
      if (count === 0) {
        throw conflicto("Alguien más acaba de cambiar este documento. Vuelve a abrir el expediente.", "DOCUMENTO_CAMBIADO");
      }
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PERSONAL,
        entidad: EntidadAuditoria.EXPEDIENTE_LABORAL,
        entidadId: doc.usuarioId,
        accion: AccionAuditoria.EDITAR,
        empresaId: this.actor.empresaId,
        actor,
        descripcion: `${describirActor(actor)} corrigió los datos de "${doc.tipoDocumento.nombre}" de ${persona.nombre}.`,
        datosAntes: Object.fromEntries(campos.map((c) => [c, antes[c]])),
        datosDespues: Object.fromEntries(campos.map((c) => [c, despues[c]])),
        metadataJson: { documentoId: doc.id, version: doc.version, campos },
      });
      return tx.documentoLaboral.findUniqueOrThrow({ where: { id: doc.id } });
    });
    return this.documentoPublico(actualizado, doc.tipoDocumento);
  }

  /**
   * Anulación lógica de la versión vigente (el archivo se conserva). Si esa
   * versión había reemplazado a otra, la anterior vuelve a quedar vigente:
   * anular deshace un reemplazo hecho por error.
   */
  async anular(documentoId: number, motivo: string) {
    const doc = await this.documentoDeEmpresa(documentoId);
    const persona = await this.personaModificable(doc.usuarioId);
    if (doc.estado !== EstadoDocumentoLaboral.VIGENTE) {
      throw conflicto("Solo se anula la versión vigente de un documento.", "DOCUMENTO_NO_VIGENTE");
    }
    const actor = actorAuditoriaDe(this.actor);

    const restaurada = await this.prisma.$transaction(async (tx) => {
      await this.bloquearExpediente(tx, doc.usuarioId);
      const { count } = await tx.documentoLaboral.updateMany({
        where: { id: doc.id, estado: EstadoDocumentoLaboral.VIGENTE },
        data: {
          estado: EstadoDocumentoLaboral.ANULADO,
          anuladoPorId: this.actor.id,
          anuladoPorNombre: this.actor.nombre,
          anuladoEn: new Date(),
          motivoAnulacion: motivo,
        },
      });
      if (count === 0) {
        throw conflicto("Alguien más acaba de cambiar este documento. Vuelve a abrir el expediente.", "DOCUMENTO_CAMBIADO");
      }
      let versionRestaurada: number | null = null;
      if (doc.reemplazaAId) {
        const previa = await tx.documentoLaboral.updateMany({
          where: { id: doc.reemplazaAId, estado: EstadoDocumentoLaboral.REEMPLAZADO },
          data: { estado: EstadoDocumentoLaboral.VIGENTE },
        });
        if (previa.count > 0) {
          const fila = await tx.documentoLaboral.findUnique({
            where: { id: doc.reemplazaAId },
            select: { version: true },
          });
          versionRestaurada = fila?.version ?? null;
        }
      }
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PERSONAL,
        entidad: EntidadAuditoria.EXPEDIENTE_LABORAL,
        entidadId: doc.usuarioId,
        accion: AccionAuditoria.ANULAR,
        empresaId: this.actor.empresaId,
        actor,
        descripcion:
          `${describirActor(actor)} anuló "${doc.tipoDocumento.nombre}" (v${doc.version}) de ${persona.nombre}: ${motivo}` +
          (versionRestaurada != null ? ` La versión ${versionRestaurada} volvió a quedar vigente.` : ""),
        datosAntes: this.resumenAuditable(doc),
        metadataJson: {
          documentoId: doc.id,
          motivo,
          ...(versionRestaurada != null ? { versionRestaurada } : {}),
        },
      });
      return versionRestaurada;
    });

    return { anulado: true, versionRestaurada: restaurada };
  }

  /**
   * Purga (solo el rol gerente, solo anulados): borra la fila y manda el
   * archivo a la papelera de Drive (recuperable 30 días). Para documentos
   * subidos por error a quien no era; queda registro estricto.
   */
  async purgar(documentoId: number, motivo: string) {
    if (this.actor.rol !== Rol.gerente) {
      throw errorAplicacion(403, "Solo un gerente puede purgar documentos laborales.");
    }
    const doc = await this.documentoDeEmpresa(documentoId);
    const persona = await this.personaModificable(doc.usuarioId);
    if (doc.estado !== EstadoDocumentoLaboral.ANULADO) {
      throw conflicto("Solo se purga un documento anulado: anúlalo primero.", "DOCUMENTO_NO_ANULADO");
    }
    const actor = actorAuditoriaDe(this.actor);

    await this.prisma.$transaction(async (tx) => {
      await this.bloquearExpediente(tx, doc.usuarioId);
      const { count } = await tx.documentoLaboral.deleteMany({
        where: { id: doc.id, estado: EstadoDocumentoLaboral.ANULADO },
      });
      if (count === 0) throw noEncontrado("Documento no encontrado.");
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PERSONAL,
        entidad: EntidadAuditoria.EXPEDIENTE_LABORAL,
        entidadId: doc.usuarioId,
        accion: AccionAuditoria.PURGAR,
        empresaId: this.actor.empresaId,
        actor,
        descripcion: `${describirActor(actor)} purgó "${doc.tipoDocumento.nombre}" (v${doc.version}) de ${persona.nombre}: ${motivo}`,
        datosAntes: { ...this.resumenAuditable(doc), motivoAnulacion: doc.motivoAnulacion },
        metadataJson: { documentoId: doc.id, motivo },
      });
    });

    if (doc.driveFileId) {
      await papeleraDocumentoExpediente(doc.driveFileId).catch((error) => {
        console.error("[expediente] no se pudo enviar a la papelera el archivo purgado", {
          documentoId: doc.id,
          error: error?.message ?? String(error),
        });
      });
    }
    return { purgado: true };
  }

  /** Lo que se guarda en auditoría de un documento: nunca el id de Drive ni la huella. */
  private resumenAuditable(doc: DocumentoLaboral) {
    return {
      documentoId: doc.id,
      version: doc.version,
      nombreArchivo: doc.nombreArchivo,
      mimeType: doc.mimeType,
      tamanoBytes: doc.tamanoBytes,
      fechaExpedicion: ymd(doc.fechaExpedicion),
      fechaVencimiento: ymd(doc.fechaVencimiento),
      observaciones: doc.observaciones,
    };
  }
}
