// src/services/ConjuntoService.ts
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { CrearUbicacionDTO, FiltroUbicacionDTO } from "../model/Ubicacion";
import { InventarioService } from "./InventarioServices";
import {
  elementoTreeInclude,
  usuarioSinContrasenaSelect,
} from "../utils/elementoHierarchy";
import type { ActorAuditoria } from "../model/Auditoria";
import { AuditoriaService } from "./AuditoriaService";
import { noEncontrado } from "../aplicacion/contexto";

// DTOs locales
const AsignarOperarioDTO = z.object({
  operarioId: z.number().int().positive(),
});

const AsignarAdministradorDTO = z.object({
  administradorId: z.number().int().positive(),
});

const AgregarMaquinariaDTO = z.object({
  maquinariaId: z.number().int().positive(),
});

const TareaIdDTO = z.object({
  tareaId: z.number().int().positive(),
});

const FechaDTO = z.object({
  fecha: z.coerce.date(),
});

const TareasPorOperarioDTO = z.object({
  operarioId: z.number().int().positive(),
});

const TareasPorUbicacionDTO = z.object({
  nombreUbicacion: z.string().min(1),
});

export class ConjuntoService {
  constructor(
    private prisma: PrismaClient,
    private conjuntoId: string, // nit
    private actor?: ActorAuditoria,
  ) {}

  private async empresaIdDelConjunto(): Promise<string> {
    const conjunto = await this.prisma.conjunto.findUnique({
      where: { nit: this.conjuntoId },
      select: { empresaId: true },
    });
    if (!conjunto?.empresaId) throw new Error("Conjunto no encontrado.");
    return conjunto.empresaId;
  }

  private async getOrCreateInventarioId(): Promise<number> {
    const inv = await this.prisma.inventario.upsert({
      where: { conjuntoId: this.conjuntoId },
      update: {},
      create: { conjuntoId: this.conjuntoId },
      select: { id: true },
    });
    return inv.id;
  }

  async listarInventario(filtro?: { nombre?: string; categoria?: string }) {
    const inventarioId = await this.getOrCreateInventarioId();
    const invService = new InventarioService(this.prisma, inventarioId, this.actor);
    return invService.listarInsumosDetallado(filtro);
  }

  async listarInsumosBajos(filtro?: { umbral?: number; nombre?: string; categoria?: string }) {
    const inventarioId = await this.getOrCreateInventarioId();
    const invService = new InventarioService(this.prisma, inventarioId);
    return invService.listarInsumosBajos(filtro);
  }

  async agregarStock(payload: unknown) {
    // Solo entra al inventario un insumo del catálogo de la empresa del
    // conjunto (conjuntoId "") o uno personalizado de este mismo conjunto.
    const { insumoId } = z
      .object({ insumoId: z.number().int().positive() })
      .passthrough()
      .parse(payload);
    const empresaId = await this.empresaIdDelConjunto();
    const insumo = await this.prisma.insumo.findFirst({
      where: { id: insumoId, empresaId, conjuntoId: { in: ["", this.conjuntoId] } },
      select: { id: true },
    });
    if (!insumo) throw noEncontrado("Insumo no encontrado.");

    const inventarioId = await this.getOrCreateInventarioId();
    const invService = new InventarioService(this.prisma, inventarioId, this.actor);
    return invService.agregarStock(payload);
  }

  async crearInsumoPersonalizado(payload: unknown) {
    const empresaId = await this.empresaIdDelConjunto();
    const inventarioId = await this.getOrCreateInventarioId();
    const invService = new InventarioService(this.prisma, inventarioId, this.actor);
    return invService.crearInsumoPersonalizado(payload, {
      empresaId,
      conjuntoId: this.conjuntoId,
    });
  }

  async editarInsumoPersonalizado(insumoId: number, payload: unknown) {
    const empresaId = await this.empresaIdDelConjunto();
    const inventarioId = await this.getOrCreateInventarioId();
    const invService = new InventarioService(this.prisma, inventarioId);
    return invService.editarInsumoPersonalizado(insumoId, payload, {
      empresaId,
      conjuntoId: this.conjuntoId,
    });
  }

  async eliminarInsumoPersonalizado(insumoId: number) {
    const inventarioId = await this.getOrCreateInventarioId();
    const invService = new InventarioService(this.prisma, inventarioId);
    return invService.eliminarInsumoPersonalizado(insumoId, {
      conjuntoId: this.conjuntoId,
    });
  }

  async listarMovimientosInsumo(insumoId: number) {
    const inventarioId = await this.getOrCreateInventarioId();
    const invService = new InventarioService(this.prisma, inventarioId);
    return invService.listarMovimientos(insumoId);
  }

  async consumirStock(payload: unknown) {
    const inventarioId = await this.getOrCreateInventarioId();
    const invService = new InventarioService(this.prisma, inventarioId, this.actor);
    return invService.consumirStock(payload);
  }

  async buscarInsumoPorId(payload: unknown) {
    const inventarioId = await this.getOrCreateInventarioId();
    const invService = new InventarioService(this.prisma, inventarioId);
    return invService.buscarInsumoPorId(payload);
  }

  async setUmbralMinimo(payload: unknown) {
    const inventarioId = await this.getOrCreateInventarioId();
    const invService = new InventarioService(this.prisma, inventarioId);
    return invService.setUmbralMinimo(payload);
  }

  async unsetUmbralMinimo(payload: unknown) {
    const inventarioId = await this.getOrCreateInventarioId();
    const invService = new InventarioService(this.prisma, inventarioId);
    return invService.unsetUmbralMinimo(payload);
  }

  /** Activa/Inactiva el conjunto y retorna el valor actualizado */
  async setActivo(activo: boolean): Promise<boolean> {
    const existe = await this.prisma.conjunto.findUnique({
      where: { nit: this.conjuntoId },
      select: { nit: true },
    });
    if (!existe) throw new Error("Conjunto no encontrado.");

    const updated = await this.prisma.conjunto.update({
      where: { nit: this.conjuntoId },
      data: { activo },
      select: { activo: true },
    });
    return updated.activo;
  }

  async listarMaquinariaDelConjunto() {
    const [propia, prestada] = await Promise.all([
      this.prisma.maquinaria.findMany({
        where: {
          propietarioTipo: "CONJUNTO",
          conjuntoPropietarioId: this.conjuntoId,
          estadoAprobacion: "APROBADA",
        },
        select: {
          id: true,
          nombre: true,
          marca: true,
          tipo: true,
          estado: true,
          propietarioTipo: true,
          conjuntoPropietarioId: true,
        },
      }),

      // 2️⃣ Maquinaria prestada (asignación ACTIVA)
      this.prisma.maquinariaConjunto.findMany({
        where: {
          conjuntoId: this.conjuntoId,
          estado: "ACTIVA",
          maquinaria: { estadoAprobacion: "APROBADA" },
        },
        select: {
          tipoTenencia: true,
          fechaDevolucionEstimada: true,
          maquinaria: {
            select: {
              id: true,
              nombre: true,
              marca: true,
              tipo: true,
              estado: true,
              propietarioTipo: true,
              empresaId: true,
            },
          },
        },
      }),
    ]);

    // 🔄 Normalizamos a un solo formato
    return [
      ...propia.map((m) => ({
        ...m,
        origen: "PROPIA",
      })),
      ...prestada.map((p) => ({
        ...p.maquinaria,
        origen: "PRESTADA",
        tipoTenencia: p.tipoTenencia,
        fechaDevolucionEstimada: p.fechaDevolucionEstimada,
      })),
    ];
  }

  async asignarOperario(payload: unknown) {
    const { operarioId } = AsignarOperarioDTO.parse(payload);
    try {
      const empresaId = await this.empresaIdDelConjunto();
      const existeOperario = await this.prisma.operario.findFirst({
        where: { id: operarioId.toString(), empresaId },
        select: { id: true },
      });
      if (!existeOperario) throw new Error("Operario no encontrado.");

      await this.prisma.conjunto.update({
        where: { nit: this.conjuntoId },
        data: { operarios: { connect: { id: operarioId.toString() } } },
      });
    } catch (error) {
      console.error("Error al asignar operario:", error);
      throw new Error("No se pudo asignar el operario.");
    }
  }

  async asignarAdministrador(payload: unknown) {
    const { administradorId } = AsignarAdministradorDTO.parse(payload);
    try {
      const existeAdmin = await this.prisma.administrador.findUnique({
        where: { id: administradorId.toString() },
        select: { id: true },
      });
      if (!existeAdmin) throw new Error("Administrador no encontrado.");

      await this.prisma.conjunto.update({
        where: { nit: this.conjuntoId },
        data: {
          administrador: { connect: { id: administradorId.toString() } },
        },
      });
    } catch (error) {
      console.error("Error al asignar administrador:", error);
      throw new Error("No se pudo asignar el administrador.");
    }
  }

  async recuperarAdministradorSinConjunto(administradorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const conjunto = await tx.conjunto.findUnique({
        where: { nit: this.conjuntoId },
        select: { administradorId: true },
      });
      if (!conjunto) throw new Error("Conjunto no encontrado.");
      if (conjunto.administradorId) {
        throw new Error("El conjunto ya tiene un administrador asignado.");
      }

      const usuario = await tx.usuario.findUnique({
        where: { id: administradorId },
        select: { id: true, rol: true },
      });
      if (!usuario || usuario.rol !== "administrador") {
        throw new Error("No existe una cuenta de administrador con esa cédula.");
      }
      const administrador = await tx.administrador.findUnique({
        where: { id: administradorId },
        select: { id: true, conjuntos: { select: { nit: true } } },
      });
      if (administrador && administrador.conjuntos.length > 0) {
        throw new Error(
          "La cuenta ya está asignada a un conjunto y no se puede recuperar desde aquí.",
        );
      }

      if (administrador) {
        await tx.conjunto.update({
          where: { nit: this.conjuntoId },
          data: { administrador: { connect: { id: administradorId } } },
        });
      } else {
        await tx.administrador.create({
          data: {
            id: administradorId,
            conjuntos: { connect: { nit: this.conjuntoId } },
          },
        });
      }
      return { ok: true };
    }, { isolationLevel: "Serializable" });
  }

  async eliminarAdministrador() {
    try {
      await this.prisma.conjunto.update({
        where: { nit: this.conjuntoId },
        data: { administradorId: null },
      });
    } catch (error) {
      console.error("Error al eliminar administrador:", error);
      throw new Error("No se pudo eliminar el administrador.");
    }
  }

  async agregarMaquinaria(payload: unknown) {
    const { maquinariaId } = AgregarMaquinariaDTO.parse(payload);
    const empresaId = await this.empresaIdDelConjunto();
    return this.prisma.$transaction(async (tx) => {
      // 1) validar que la maquinaria exista
      const maq = await tx.maquinaria.findFirst({
        where: {
          id: maquinariaId,
          propietarioTipo: "EMPRESA",
          estado: "OPERATIVA",
          estadoAprobacion: "APROBADA",
          OR: [{ empresaId }, { conjuntoPropietario: { empresaId } }],
        },
        select: { id: true },
      });
      if (!maq) throw new Error("Maquinaria no encontrada.");

      // 2) validar que no esté ACTIVA en otro conjunto
      const asignacionActiva = await tx.maquinariaConjunto.findFirst({
        where: { maquinariaId, estado: { in: ["RESERVADA", "ACTIVA"] } },
        select: { id: true, conjuntoId: true },
      });

      if (asignacionActiva) {
        if (asignacionActiva.conjuntoId === this.conjuntoId) {
          throw new Error("La maquinaria ya está asignada a este conjunto.");
        }
        throw new Error("La maquinaria ya está asignada a otro conjunto.");
      }

      // 3) crear asignación (inventario de maquinaria del conjunto)
      const asignacion = await tx.maquinariaConjunto.create({
        data: {
          conjunto: { connect: { nit: this.conjuntoId } },
          maquinaria: { connect: { id: maquinariaId } },
          tipoTenencia: "PRESTADA",
          estado: "ACTIVA",
          fechaInicio: new Date(),
        },
      });
      if (this.actor) {
        await new AuditoriaService(tx).registrarEstricto({
          modulo: "INVENTARIO_MAQUINARIA",
          entidad: "Maquinaria",
          entidadId: maquinariaId,
          accion: "PRESTAR",
          empresaId,
          conjuntoId: this.conjuntoId,
          actor: this.actor,
          datosDespues: asignacion,
          metadataJson: { origen: "ENDPOINT_LEGACY_COMPATIBLE" },
        });
      }
      return asignacion;
    });
  }

  async entregarMaquinaria(payload: unknown) {
    const { maquinariaId } = AgregarMaquinariaDTO.parse(payload);
    const empresaId = await this.empresaIdDelConjunto();
    return this.prisma.$transaction(async (tx) => {
      const asignacion = await tx.maquinariaConjunto.findFirst({
        where: {
          maquinariaId,
          conjuntoId: this.conjuntoId,
          estado: "ACTIVA",
        },
        select: { id: true },
      });

      if (!asignacion) {
        throw new Error(
          "No hay una asignación ACTIVA de esa maquinaria en este conjunto."
        );
      }

      const cerrada = await tx.maquinariaConjunto.update({
        where: { id: asignacion.id },
        data: {
          estado: "DEVUELTA",
          fechaFin: new Date(),
        },
      });
      if (this.actor) {
        await new AuditoriaService(tx).registrarEstricto({
          modulo: "INVENTARIO_MAQUINARIA",
          entidad: "Maquinaria",
          entidadId: maquinariaId,
          accion: "DEVOLVER",
          empresaId,
          conjuntoId: this.conjuntoId,
          actor: this.actor,
          datosAntes: asignacion,
          datosDespues: cerrada,
          metadataJson: { origen: "ENDPOINT_LEGACY_COMPATIBLE" },
        });
      }
      return cerrada;
    });
  }

  async agregarUbicacion(payload: unknown) {
    const dto = CrearUbicacionDTO.parse({
      ...(payload as any),
      conjuntoId: this.conjuntoId,
    });
    try {
      const yaExiste = await this.prisma.ubicacion.findFirst({
        where: { nombre: dto.nombre, conjuntoId: this.conjuntoId },
        select: { id: true },
      });

      if (!yaExiste) {
        await this.prisma.ubicacion.create({
          data: {
            nombre: dto.nombre,
            conjunto: { connect: { nit: this.conjuntoId } },
          },
        });
      }
    } catch (error) {
      console.error("Error al agregar ubicación:", error);
      throw new Error("No se pudo agregar la ubicación.");
    }
  }

  async buscarUbicacion(payload: unknown) {
    const dto = FiltroUbicacionDTO.parse({
      ...(payload as any),
      conjuntoId: this.conjuntoId,
    });
    return this.prisma.ubicacion.findFirst({
      where: { conjuntoId: this.conjuntoId, nombre: dto.nombre },
      select: { id: true, nombre: true },
    });
  }

  async agregarTareaACronograma(payload: unknown) {
    const { tareaId } = TareaIdDTO.parse(payload);
    try {
      const empresaId = await this.empresaIdDelConjunto();
      const tarea = await this.prisma.tarea.findFirst({
        where: { id: tareaId, conjunto: { empresaId } },
        select: { id: true },
      });
      if (!tarea) throw new Error("Tarea no encontrada.");

      await this.prisma.tarea.update({
        where: { id: tareaId },
        data: { conjunto: { connect: { nit: this.conjuntoId } } },
      });
    } catch (error) {
      console.error("Error al agregar tarea al cronograma:", error);
      throw new Error("No se pudo agregar la tarea al cronograma.");
    }
  }

  async tareasPorFecha(payload: unknown) {
    const { fecha } = FechaDTO.parse(payload);
    return this.prisma.tarea.findMany({
      where: {
        conjuntoId: this.conjuntoId,
        borrador: false,
        fechaInicio: { lte: fecha },
        fechaFin: { gte: fecha },
      },
    });
  }

  async tareasPorOperario(payload: unknown) {
    const { operarioId } = TareasPorOperarioDTO.parse(payload);
    return this.prisma.tarea.findMany({
      where: {
        conjuntoId: this.conjuntoId,
        borrador: false,
        operarios: { some: { id: operarioId.toString() } },
      },
    });
  }

  async obtenerDetalleMapa() {
    const conjunto = await this.prisma.conjunto.findUnique({
      where: { nit: this.conjuntoId },
      select: {
        nit: true,
        nombre: true,
        direccion: true,
        correo: true,
        activo: true,
        tipoServicio: true,
        valorMensual: true,
        fechaInicioContrato: true,
        fechaFinContrato: true,
        consignasEspeciales: true,
        valorAgregado: true,
        administrador: {
          select: { id: true, usuario: { select: usuarioSinContrasenaSelect } },
        },
        operarios: {
          select: { id: true, usuario: { select: usuarioSinContrasenaSelect } },
        },
        horarios: true,
        ubicaciones: {
          include: {
            elementos: {
              where: { padreId: null },
              include: elementoTreeInclude,
              orderBy: { nombre: "asc" },
            },
          },
        },
        mapaConjuntoNombreArchivo: true,
        mapaConjuntoMimeType: true,
        mapaConjuntoActualizadoEn: true,
      },
    });

    if (!conjunto) throw new Error("Conjunto no encontrado.");
    return conjunto;
  }

  async obtenerMapaArchivo() {
    const conjunto = await this.prisma.conjunto.findUnique({
      where: { nit: this.conjuntoId },
      select: {
        nit: true,
        mapaConjuntoBytes: true,
        mapaConjuntoMimeType: true,
        mapaConjuntoNombreArchivo: true,
      },
    });

    if (!conjunto) throw new Error("Conjunto no encontrado.");
    if (!conjunto.mapaConjuntoBytes || !conjunto.mapaConjuntoMimeType) {
      const error: Error & { status?: number } = new Error(
        "Este conjunto todavia no tiene un mapa cargado.",
      );
      error.status = 404;
      throw error;
    }

    return {
      bytes: conjunto.mapaConjuntoBytes,
      mimeType: conjunto.mapaConjuntoMimeType,
      nombreArchivo: conjunto.mapaConjuntoNombreArchivo ?? "mapa_conjunto",
    };
  }

  async actualizarMapaArchivo(file: Express.Multer.File) {
    if (!file?.buffer?.length) {
      throw new Error("Debes adjuntar una imagen del mapa del conjunto.");
    }

    const mimeType = String(file.mimetype ?? "").toLowerCase();
    if (!mimeType.startsWith("image/")) {
      throw new Error("Solo se permiten archivos de imagen para el mapa.");
    }

    await this.prisma.conjunto.update({
      where: { nit: this.conjuntoId },
      data: {
        mapaConjuntoNombreArchivo: file.originalname?.trim() || "mapa_conjunto",
        mapaConjuntoMimeType: mimeType,
        mapaConjuntoBytes: file.buffer,
        mapaConjuntoActualizadoEn: new Date(),
      },
      select: { nit: true },
    });

    return this.obtenerDetalleMapa();
  }

  async tareasPorUbicacion(payload: unknown) {
    const { nombreUbicacion } = TareasPorUbicacionDTO.parse(payload);
    return this.prisma.tarea.findMany({
      where: {
        conjuntoId: this.conjuntoId,
        borrador: false,
        ubicacion: { nombre: { equals: nombreUbicacion, mode: "insensitive" } },
      },
    });
  }
}
