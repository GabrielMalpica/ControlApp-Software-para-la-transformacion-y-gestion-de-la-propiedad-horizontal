// src/services/comercial/ClienteComercialService.ts
//
// Directorio comercial sin duplicar clientes (docs/comercial.md):
//  - Un conjunto de la empresa ya es cliente: su ficha comercial se enlaza con
//    `conjuntoId` y nombre, NIT y dirección se leen del conjunto.
//  - Prospectos, empresas y personas naturales viven solo aquí.
//  - Antes de crear se buscan posibles duplicados por documento, correo,
//    teléfono y nombre.
import type { Prisma, PrismaClient } from "@prisma/client";
import type { z } from "zod";

import { errorAplicacion } from "../../aplicacion/contexto";
import { actorAuditoriaDe, type ActorModulo } from "../../controller/actorModulo";
import { AccionAuditoria, ModuloAuditoria } from "../../model/Auditoria";
import type { ClienteComercialDTO, EditarClienteComercialDTO } from "../../model/Comercial";
import { normalizarDocumento } from "../../utils/documentoIdentidad";
import { AuditoriaService } from "../AuditoriaService";
import { normalizarTelefono } from "../pagos/SaldoServicioService";

export type ClienteVista = {
  id: number | null;
  conjuntoId: string | null;
  tipo: string;
  estado: string;
  nombre: string;
  tipoDocumento: string | null;
  documento: string | null;
  correo: string | null;
  telefono: string | null;
  direccion: string | null;
  ciudad: string | null;
  contactoNombre: string | null;
  contactoCargo: string | null;
  observaciones: string | null;
  lineasNegocio: string[];
  /** true si es un conjunto sin ficha comercial todavía (se crea al usarlo). */
  sinFicha: boolean;
};

const fichaInclude = {
  conjunto: {
    select: {
      nit: true,
      nombre: true,
      direccion: true,
      correo: true,
      administrador: { select: { usuario: { select: { nombre: true, telefono: true } } } },
    },
  },
} satisfies Prisma.ClienteComercialInclude;

type FichaCliente = Prisma.ClienteComercialGetPayload<{ include: typeof fichaInclude }>;

function normalizarNombre(nombre: string): string {
  return nombre
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\b(s\.?a\.?s|ltda|s\.?a|conjunto|residencial|edificio|propiedad horizontal|ph)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function vistaCliente(c: FichaCliente): ClienteVista {
  const conjunto = c.conjunto;
  return {
    id: c.id,
    conjuntoId: c.conjuntoId,
    tipo: c.tipo,
    estado: c.estado,
    nombre: conjunto?.nombre ?? c.nombre,
    tipoDocumento: conjunto ? "NIT" : c.tipoDocumento,
    documento: conjunto?.nit ?? c.documento,
    correo: c.correo ?? conjunto?.correo ?? null,
    telefono: c.telefono ?? (conjunto?.administrador?.usuario.telefono ? String(conjunto.administrador.usuario.telefono) : null),
    direccion: conjunto?.direccion ?? c.direccion,
    ciudad: c.ciudad,
    contactoNombre: c.contactoNombre ?? conjunto?.administrador?.usuario.nombre ?? null,
    contactoCargo: c.contactoCargo ?? (conjunto?.administrador ? "Administrador(a)" : null),
    observaciones: c.observaciones,
    lineasNegocio: c.lineasNegocio,
    sinFicha: false,
  };
}

export class ClienteComercialService {
  private auditoria: AuditoriaService;

  constructor(private prisma: PrismaClient) {
    this.auditoria = new AuditoriaService(prisma);
  }

  /** Fichas comerciales + conjuntos de la empresa que aún no tienen ficha. */
  async listar(actor: ActorModulo, filtros: { buscar?: string; estado?: string; incluirConjuntos?: boolean }): Promise<ClienteVista[]> {
    const buscar = filtros.buscar?.trim();
    const fichas = await this.prisma.clienteComercial.findMany({
      where: {
        empresaId: actor.empresaId,
        ...(filtros.estado ? { estado: filtros.estado as never } : {}),
        ...(buscar
          ? {
              OR: [
                { nombre: { contains: buscar, mode: "insensitive" } },
                { documento: { contains: buscar } },
                { conjunto: { nombre: { contains: buscar, mode: "insensitive" } } },
              ],
            }
          : {}),
      },
      include: fichaInclude,
      orderBy: { nombre: "asc" },
      take: 500,
    });
    const vistas = fichas.map(vistaCliente);
    if (filtros.incluirConjuntos === false || filtros.estado) return vistas;

    const conjuntos = await this.prisma.conjunto.findMany({
      where: {
        empresaId: actor.empresaId,
        esSedeTecnica: false,
        clienteComercial: null,
        ...(buscar ? { OR: [{ nombre: { contains: buscar, mode: "insensitive" } }, { nit: { contains: buscar } }] } : {}),
      },
      select: { nit: true, nombre: true, direccion: true, correo: true, activo: true },
      orderBy: { nombre: "asc" },
      take: 500,
    });
    return [
      ...vistas,
      ...conjuntos.map<ClienteVista>((c) => ({
        id: null,
        conjuntoId: c.nit,
        tipo: "PROPIEDAD_HORIZONTAL",
        estado: c.activo ? "CLIENTE" : "INACTIVO",
        nombre: c.nombre,
        tipoDocumento: "NIT",
        documento: c.nit,
        correo: c.correo,
        telefono: null,
        direccion: c.direccion,
        ciudad: null,
        contactoNombre: null,
        contactoCargo: null,
        observaciones: null,
        lineasNegocio: [],
        sinFicha: true,
      })),
    ].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  }

  async obtener(actor: ActorModulo, id: number): Promise<ClienteVista> {
    const ficha = await this.prisma.clienteComercial.findFirst({ where: { id, empresaId: actor.empresaId }, include: fichaInclude });
    if (!ficha) throw errorAplicacion(404, "Cliente no encontrado", "NO_ENCONTRADO");
    return vistaCliente(ficha);
  }

  /** Ficha comercial de un conjunto de la empresa (la crea si no existe). */
  async fichaDeConjunto(actor: ActorModulo, conjuntoId: string): Promise<ClienteVista> {
    const conjunto = await this.prisma.conjunto.findFirst({
      where: { nit: conjuntoId, empresaId: actor.empresaId, esSedeTecnica: false },
      select: { nit: true, nombre: true, activo: true },
    });
    if (!conjunto) throw errorAplicacion(404, "Conjunto no encontrado", "NO_ENCONTRADO");
    const ficha = await this.prisma.clienteComercial.upsert({
      where: { conjuntoId },
      create: {
        empresaId: actor.empresaId,
        conjuntoId,
        tipo: "PROPIEDAD_HORIZONTAL",
        estado: conjunto.activo ? "CLIENTE" : "INACTIVO",
        nombre: conjunto.nombre,
        tipoDocumento: "NIT",
        documento: conjunto.nit,
        documentoNormalizado: null,
        creadoPorId: actor.id,
      },
      update: {},
      include: fichaInclude,
    });
    return vistaCliente(ficha);
  }

  async posiblesDuplicados(
    actor: ActorModulo,
    datos: { nombre?: string | null; documento?: string | null; tipoDocumento?: string | null; correo?: string | null; telefono?: string | null },
    excluirId?: number,
  ) {
    const documento = normalizarDocumento(datos.documento, datos.tipoDocumento);
    const telefono = normalizarTelefono(datos.telefono);
    const correo = datos.correo?.trim().toLowerCase() || null;
    const nombre = datos.nombre ? normalizarNombre(datos.nombre) : "";

    const candidatos = await this.prisma.clienteComercial.findMany({
      where: {
        empresaId: actor.empresaId,
        ...(excluirId ? { id: { not: excluirId } } : {}),
        OR: [
          ...(documento ? [{ documentoNormalizado: documento }] : []),
          ...(correo ? [{ correo: { equals: correo, mode: "insensitive" as const } }] : []),
          ...(telefono ? [{ telefono: { contains: telefono.slice(-7) } }] : []),
          ...(nombre.length >= 4 ? [{ nombre: { contains: nombre.split(" ")[0], mode: "insensitive" as const } }] : []),
        ],
      },
      include: fichaInclude,
      take: 50,
    });
    const conjuntos = documento
      ? await this.prisma.conjunto.findMany({
          where: { empresaId: actor.empresaId, OR: [{ nit: { contains: documento } }, { nombre: { contains: datos.nombre ?? "", mode: "insensitive" } }] },
          select: { nit: true, nombre: true },
          take: 10,
        })
      : [];

    const coincidencias = candidatos
      .map((c) => {
        const motivos: string[] = [];
        if (documento && c.documentoNormalizado === documento) motivos.push("mismo documento");
        if (correo && c.correo?.toLowerCase() === correo) motivos.push("mismo correo");
        if (telefono && normalizarTelefono(c.telefono) === telefono) motivos.push("mismo teléfono");
        if (nombre.length >= 4 && normalizarNombre(c.nombre) === nombre) motivos.push("mismo nombre");
        return { cliente: vistaCliente(c), motivos };
      })
      .filter((c) => c.motivos.length);
    for (const conjunto of conjuntos) {
      if (normalizarDocumento(conjunto.nit, "NIT") === documento) {
        coincidencias.push({
          cliente: { ...(await this.vistaConjunto(conjunto.nit)) },
          motivos: ["es un conjunto de la empresa"],
        });
      }
    }
    return coincidencias;
  }

  async crear(actor: ActorModulo, dto: z.infer<typeof ClienteComercialDTO>) {
    const documentoNormalizado = normalizarDocumento(dto.documento, dto.tipoDocumento);
    const duplicados = await this.posiblesDuplicados(actor, dto);
    if (duplicados.some((d) => d.motivos.includes("mismo documento") || d.motivos.includes("es un conjunto de la empresa"))) {
      throw Object.assign(errorAplicacion(409, "Ya existe un cliente con ese documento.", "CLIENTE_DUPLICADO"), { detalles: duplicados });
    }
    if (duplicados.length && !dto.ignorarDuplicados) {
      throw Object.assign(
        errorAplicacion(409, `Posible cliente duplicado: ${duplicados.map((d) => `${d.cliente.nombre} (${d.motivos.join(", ")})`).join("; ")}.`, "POSIBLE_DUPLICADO"),
        { detalles: duplicados },
      );
    }
    const { ignorarDuplicados: _ignorar, ...datos } = dto;
    const ficha = await this.prisma.clienteComercial.create({
      data: {
        ...datos,
        empresaId: actor.empresaId,
        documentoNormalizado,
        correo: datos.correo?.toLowerCase() ?? null,
        convertidoEn: datos.estado === "CLIENTE" ? new Date() : null,
        creadoPorId: actor.id,
      },
      include: fichaInclude,
    });
    await this.auditar(actor, ficha.id, AccionAuditoria.CREAR, `Cliente comercial ${ficha.nombre} (${ficha.estado})`, null, datos);
    return vistaCliente(ficha);
  }

  async editar(actor: ActorModulo, id: number, dto: z.infer<typeof EditarClienteComercialDTO>) {
    const antes = await this.prisma.clienteComercial.findFirst({ where: { id, empresaId: actor.empresaId } });
    if (!antes) throw errorAplicacion(404, "Cliente no encontrado", "NO_ENCONTRADO");
    if (antes.conjuntoId && (dto.nombre || dto.documento || dto.direccion)) {
      throw errorAplicacion(400, "Nombre, NIT y dirección de un conjunto se editan en el conjunto.", "DATO_DEL_CONJUNTO");
    }
    const documentoNormalizado =
      dto.documento !== undefined ? normalizarDocumento(dto.documento, dto.tipoDocumento ?? antes.tipoDocumento) : undefined;
    if (documentoNormalizado) {
      const otro = await this.prisma.clienteComercial.findFirst({
        where: { empresaId: actor.empresaId, documentoNormalizado, id: { not: id } },
        select: { nombre: true },
      });
      if (otro) throw errorAplicacion(409, `Ese documento ya es de ${otro.nombre}.`, "CLIENTE_DUPLICADO");
    }
    const convertido = dto.estado === "CLIENTE" && antes.estado === "PROSPECTO";
    const despues = await this.prisma.clienteComercial.update({
      where: { id },
      data: {
        ...dto,
        ...(documentoNormalizado !== undefined ? { documentoNormalizado } : {}),
        ...(dto.correo !== undefined ? { correo: dto.correo?.toLowerCase() ?? null } : {}),
        ...(convertido ? { convertidoEn: new Date() } : {}),
      },
      include: fichaInclude,
    });
    await this.auditar(
      actor,
      id,
      convertido ? "CONVERTIR_PROSPECTO" : AccionAuditoria.EDITAR,
      convertido ? `Prospecto ${despues.nombre} convertido en cliente` : `Cliente ${despues.nombre} editado`,
      antes,
      dto,
    );
    return vistaCliente(despues);
  }

  /** Resuelve el cliente de una operación: por id o por conjunto (crea la ficha). */
  async resolver(actor: ActorModulo, entrada: { clienteId?: number | null; conjuntoId?: string | null }): Promise<ClienteVista> {
    if (entrada.clienteId) return this.obtener(actor, entrada.clienteId);
    if (entrada.conjuntoId) return this.fichaDeConjunto(actor, entrada.conjuntoId);
    throw errorAplicacion(400, "Indique el cliente.", "CLIENTE_REQUERIDO");
  }

  private async vistaConjunto(nit: string): Promise<ClienteVista> {
    const conjunto = await this.prisma.conjunto.findUniqueOrThrow({ where: { nit }, select: { nit: true, nombre: true, direccion: true, correo: true, activo: true } });
    return {
      id: null,
      conjuntoId: conjunto.nit,
      tipo: "PROPIEDAD_HORIZONTAL",
      estado: conjunto.activo ? "CLIENTE" : "INACTIVO",
      nombre: conjunto.nombre,
      tipoDocumento: "NIT",
      documento: conjunto.nit,
      correo: conjunto.correo,
      telefono: null,
      direccion: conjunto.direccion,
      ciudad: null,
      contactoNombre: null,
      contactoCargo: null,
      observaciones: null,
      lineasNegocio: [],
      sinFicha: true,
    };
  }

  private auditar(actor: ActorModulo, id: number, accion: string, descripcion: string, antes: unknown, despues: unknown) {
    return this.auditoria.registrar({
      modulo: ModuloAuditoria.COMERCIAL,
      entidad: "ClienteComercial",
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
