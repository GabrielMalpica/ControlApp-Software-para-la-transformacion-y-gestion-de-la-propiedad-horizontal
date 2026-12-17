// src/services/piscinas/PiscinaService.ts
//
// Fichas técnicas de piscinas, volumen, parámetros por piscina, estado
// operativo, evaluación de seguridad y mantenimiento preventivo
// (docs/piscinas.md). Cada piscina es 1:1 con un Elemento del conjunto.
import { Prisma, type PrismaClient } from "@prisma/client";
import type { z } from "zod";

import { errorAplicacion } from "../../aplicacion/contexto";
import { actorAuditoriaDe, type ActorModulo } from "../../controller/actorModulo";
import { AccionAuditoria, ModuloAuditoria } from "../../model/Auditoria";
import type {
  CambiarActivoPiscinaDTO,
  CambiarEstadoPiscinaDTO,
  CambiarLugarPiscinaDTO,
  ConfigParametrosDTO,
  ConfirmarVolumenDTO,
  CrearPiscinaDTO,
  EditarPiscinaDTO,
  PlantillaPreventivasDTO,
} from "../../model/Piscinas";
import { calcularVolumen, type DatosVolumen } from "../../utils/piscinas/volumen";
import { filtroConjuntosOperativos } from "../../utils/sedeTecnica";
import { AuditoriaService } from "../AuditoriaService";
import { exigirConjuntoDeEmpresa, exigirPiscinaVisible, filtroPiscinasVisibles } from "./alcance";
import { medicionesPendientes, tareaAplicada, ultimasLecturas } from "./lecturas";
import { arbolLugares, ESTADOS_TAREA_ABIERTA, NOMBRE_UBICACION_AUTOMATICA, resolverLugarPiscina } from "./lugares";
import { quimicosBajosDe } from "./quimicosBajos";

export const ENTIDAD_PISCINA = "Piscina";

/** Actividades del documento maestro; la frecuencia la elige CONTROL SAS. */
export const ACTIVIDADES_PREVENTIVAS_SUGERIDAS = [
  "Aspirado",
  "Cepillado",
  "Limpieza de fondo",
  "Limpieza de paredes",
  "Limpieza de línea de flotación",
  "Retiro de residuos",
  "Limpieza de canastillas",
  "Retrolavado",
  "Enjuague de filtros",
  "Revisión de bombas",
  "Revisión de válvulas",
  "Revisión de presión",
  "Inspección de fugas",
  "Limpieza del cuarto de máquinas",
  "Limpieza de jacuzzi",
  "Inspección de elementos de seguridad",
] as const;

const ESTADOS_CERRADOS_O_RESTRINGIDOS = ["RESTRINGIDA", "CERRADA_TEMPORALMENTE", "INACTIVA"];

const fichaSelect = {
  id: true,
  empresaId: true,
  conjuntoId: true,
  elementoId: true,
  nombre: true,
  tipo: true,
  forma: true,
  largoM: true,
  anchoM: true,
  diametroM: true,
  profundidadMinM: true,
  profundidadMaxM: true,
  profundidadPromedioM: true,
  metodoVolumen: true,
  volumenEstimadoM3: true,
  volumenEsAproximado: true,
  volumenConfirmadoM3: true,
  volumenConfirmadoPor: true,
  volumenConfirmadoEn: true,
  volumenConfirmadoNota: true,
  revestimiento: true,
  sistemaFiltracion: true,
  bombas: true,
  capacidadFiltracion: true,
  sistemaDesinfeccion: true,
  horarioFuncionamiento: true,
  supervisorId: true,
  estadoOperativo: true,
  activo: true,
  fotos: true,
  observaciones: true,
  version: true,
  creadoEn: true,
  actualizadoEn: true,
  conjunto: { select: { nit: true, nombre: true } },
  elemento: {
    select: {
      id: true,
      nombre: true,
      ubicacionId: true,
      padreId: true,
      padre: { select: { nombre: true } },
      ubicacion: { select: { nombre: true } },
    },
  },
  supervisor: { select: { id: true, usuario: { select: { nombre: true } } } },
  operarios: { select: { id: true, usuario: { select: { nombre: true } } } },
  zonas: { orderBy: { orden: "asc" as const } },
} satisfies Prisma.PiscinaSelect;

type FichaPiscina = Prisma.PiscinaGetPayload<{ select: typeof fichaSelect }>;

export type NivelSeguridad = "SEGURA" | "CON_OBSERVACIONES" | "NO_SEGURA" | "SIN_INFORMACION";
export type EstadoSeguridad = { nivel: NivelSeguridad; motivos: string[]; bloqueos: string[] };

export class PiscinaService {
  private auditoria: AuditoriaService;

  constructor(private prisma: PrismaClient) {
    this.auditoria = new AuditoriaService(prisma);
  }

  async listar(actor: ActorModulo, filtros: { conjuntoId?: string; incluirInactivas?: boolean } = {}) {
    const piscinas = await this.prisma.piscina.findMany({
      where: {
        AND: [
          filtroPiscinasVisibles(actor),
          filtros.conjuntoId ? { conjuntoId: filtros.conjuntoId } : {},
          filtros.incluirInactivas ? {} : { activo: true },
        ],
      },
      select: {
        id: true,
        nombre: true,
        tipo: true,
        conjuntoId: true,
        elementoId: true,
        estadoOperativo: true,
        activo: true,
        volumenConfirmadoM3: true,
        volumenEstimadoM3: true,
        conjunto: { select: { nombre: true } },
        elemento: { select: { nombre: true, padreId: true, padre: { select: { nombre: true } }, ubicacion: { select: { nombre: true } } } },
        alertas: { where: { estado: { in: ["ABIERTA", "EN_TRATAMIENTO"] } }, select: { nivel: true } },
      },
      orderBy: [{ conjunto: { nombre: "asc" } }, { nombre: "asc" }],
    });
    const pendientes = await medicionesPendientes(
      this.prisma,
      piscinas.map((p) => p.id),
    );
    return piscinas.map((p) => ({
      id: p.id,
      nombre: p.nombre,
      tipo: p.tipo,
      conjuntoId: p.conjuntoId,
      conjuntoNombre: p.conjunto.nombre,
      elementoId: p.elementoId,
      // Zona que contiene el área de la piscina (una tarea de la zona cubre todas sus piscinas).
      zonaId: p.elemento.padreId,
      lugar: rutaLugar(p.elemento),
      estadoOperativo: p.estadoOperativo,
      activo: p.activo,
      volumenConfirmado: p.volumenConfirmadoM3 !== null,
      volumenM3: (p.volumenConfirmadoM3 ?? p.volumenEstimadoM3)?.toString() ?? null,
      alertasRojas: p.alertas.filter((a) => a.nivel === "ROJO").length,
      alertasAmarillas: p.alertas.filter((a) => a.nivel === "AMARILLO").length,
      medicionesPendientes: pendientes.filter((x) => x.piscinaId === p.id).length,
    }));
  }

  async obtener(actor: ActorModulo, id: number) {
    await exigirPiscinaVisible(this.prisma, actor, id);
    const ficha = await this.prisma.piscina.findUniqueOrThrow({ where: { id }, select: fichaSelect });
    const [config, lecturas, seguridad, preventivas] = await Promise.all([
      this.prisma.piscinaParametroConfig.findMany({
        where: { piscinaId: id },
        include: { parametro: { select: { id: true, codigo: true, nombre: true, unidad: true, decimales: true, activo: true } } },
        orderBy: { parametro: { orden: "asc" } },
      }),
      ultimasLecturas(this.prisma, [id]),
      this.estadoSeguridad(id),
      // Las del lugar de la piscina y las "toma de parámetros" de su zona,
      // que también la cubren (ver lugares.ts).
      this.prisma.definicionTareaPreventiva.findMany({
        where: {
          activo: true,
          OR: [
            { elementoId: ficha.elementoId },
            ...(ficha.elemento.padreId ? [{ elementoId: ficha.elemento.padreId, requiereTomaParametros: true }] : []),
          ],
        },
        select: {
          id: true,
          descripcion: true,
          frecuencia: true,
          duracionMinutosFija: true,
          requiereTomaParametros: true,
          elementoId: true,
        },
        orderBy: [{ requiereTomaParametros: "desc" }, { descripcion: "asc" }],
      }),
    ]);
    const porParametro = lecturas.get(id) ?? new Map();
    return {
      ...serializarFicha(ficha),
      configuracion: config.map((c) => ({
        parametroId: c.parametroId,
        codigo: c.parametro.codigo,
        nombre: c.parametro.nombre,
        unidad: c.parametro.unidad,
        decimales: c.parametro.decimales,
        frecuenciaHoras: c.frecuenciaHoras,
        obligatorio: c.obligatorio,
        activo: c.activo && c.parametro.activo,
        ultimaLectura: porParametro.get(c.parametroId) ?? null,
      })),
      seguridad,
      preventivas,
    };
  }

  async crear(actor: ActorModulo, dto: z.infer<typeof CrearPiscinaDTO>) {
    const conjunto = await exigirConjuntoDeEmpresa(this.prisma, actor, dto.conjuntoId);
    if (conjunto.esSedeTecnica) {
      throw errorAplicacion(400, "La sede técnica no tiene piscinas: elija el conjunto del cliente.", "SEDE_TECNICA");
    }
    await this.validarPersonas(actor.empresaId, dto.operariosIds, dto.supervisorId);
    const volumen = this.calcularVolumen(dto);

    const creada = await this.prisma.$transaction(async (tx) => {
      const { elementoId } = await resolverLugarPiscina(tx, dto.conjuntoId, dto);
      const piscina = await tx.piscina.create({
        data: {
          empresaId: actor.empresaId,
          conjuntoId: dto.conjuntoId,
          elementoId,
          nombre: dto.nombre,
          tipo: dto.tipo,
          forma: dto.forma,
          largoM: dto.largoM ?? null,
          anchoM: dto.anchoM ?? null,
          diametroM: dto.diametroM ?? null,
          profundidadMinM: dto.profundidadMinM ?? null,
          profundidadMaxM: dto.profundidadMaxM ?? null,
          profundidadPromedioM: dto.profundidadPromedioM ?? null,
          ...volumen.datos,
          revestimiento: dto.revestimiento,
          sistemaFiltracion: dto.sistemaFiltracion,
          bombas: dto.bombas,
          capacidadFiltracion: dto.capacidadFiltracion,
          sistemaDesinfeccion: dto.sistemaDesinfeccion,
          horarioFuncionamiento: dto.horarioFuncionamiento,
          supervisorId: dto.supervisorId,
          observaciones: dto.observaciones,
          operarios: dto.operariosIds?.length ? { connect: dto.operariosIds.map((id) => ({ id })) } : undefined,
          zonas: dto.zonas?.length
            ? {
                create: dto.zonas.map((z, orden) => ({
                  orden,
                  nombre: z.nombre,
                  areaM2: z.areaM2 ?? null,
                  profundidadPromedioM: z.profundidadPromedioM,
                })),
              }
            : undefined,
        },
        select: fichaSelect,
      });
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PISCINAS,
        entidad: ENTIDAD_PISCINA,
        entidadId: piscina.id,
        accion: AccionAuditoria.CREAR,
        empresaId: actor.empresaId,
        conjuntoId: piscina.conjuntoId,
        actor: actorAuditoriaDe(actor),
        descripcion: `Piscina "${piscina.nombre}" creada`,
        datosDespues: serializarFicha(piscina),
      });
      return piscina;
    });

    return { piscina: serializarFicha(creada), advertencias: volumen.advertencias };
  }

  async actualizar(actor: ActorModulo, id: number, dto: z.infer<typeof EditarPiscinaDTO>) {
    await exigirPiscinaVisible(this.prisma, actor, id);
    const antes = await this.prisma.piscina.findUniqueOrThrow({ where: { id }, select: fichaSelect });
    if (antes.version !== dto.version) {
      throw errorAplicacion(409, "Otra persona cambió esta ficha. Recárguela antes de guardar.", "VERSION_DESACTUALIZADA");
    }
    await this.validarPersonas(actor.empresaId, dto.operariosIds, dto.supervisorId ?? undefined);

    const fusion = {
      forma: dto.forma ?? antes.forma,
      largoM: valorOAnterior(dto.largoM, antes.largoM),
      anchoM: valorOAnterior(dto.anchoM, antes.anchoM),
      diametroM: valorOAnterior(dto.diametroM, antes.diametroM),
      profundidadMinM: valorOAnterior(dto.profundidadMinM, antes.profundidadMinM),
      profundidadMaxM: valorOAnterior(dto.profundidadMaxM, antes.profundidadMaxM),
      profundidadPromedioM: valorOAnterior(dto.profundidadPromedioM, antes.profundidadPromedioM),
      zonas:
        dto.zonas ??
        antes.zonas.map((z) => ({ nombre: z.nombre, areaM2: z.areaM2, profundidadPromedioM: z.profundidadPromedioM })),
    };
    const volumen = this.calcularVolumen(fusion as never);
    const advertencias = [...volumen.advertencias];
    if (antes.volumenConfirmadoM3 && cambiaronMedidas(dto)) {
      advertencias.push(
        "Cambiaron las medidas: el volumen confirmado sigue siendo el que usa la dosificación. Confírmelo de nuevo si cambió.",
      );
    }

    const despues = await this.prisma.$transaction(async (tx) => {
      const actualizada = await tx.piscina.updateMany({
        where: { id, version: dto.version },
        data: {
          nombre: dto.nombre,
          tipo: dto.tipo,
          forma: dto.forma,
          largoM: dto.largoM,
          anchoM: dto.anchoM,
          diametroM: dto.diametroM,
          profundidadMinM: dto.profundidadMinM,
          profundidadMaxM: dto.profundidadMaxM,
          profundidadPromedioM: dto.profundidadPromedioM,
          ...volumen.datos,
          revestimiento: dto.revestimiento,
          sistemaFiltracion: dto.sistemaFiltracion,
          bombas: dto.bombas,
          capacidadFiltracion: dto.capacidadFiltracion,
          sistemaDesinfeccion: dto.sistemaDesinfeccion,
          horarioFuncionamiento: dto.horarioFuncionamiento,
          supervisorId: dto.supervisorId === undefined ? undefined : dto.supervisorId,
          observaciones: dto.observaciones,
          version: { increment: 1 },
        },
      });
      if (actualizada.count !== 1) {
        throw errorAplicacion(409, "Otra persona cambió esta ficha. Recárguela antes de guardar.", "VERSION_DESACTUALIZADA");
      }
      if (dto.operariosIds) {
        await tx.piscina.update({
          where: { id },
          data: { operarios: { set: dto.operariosIds.map((operarioId) => ({ id: operarioId })) } },
        });
      }
      if (dto.zonas) {
        await tx.piscinaZona.deleteMany({ where: { piscinaId: id } });
        if (dto.zonas.length) {
          await tx.piscinaZona.createMany({
            data: dto.zonas.map((z, orden) => ({
              piscinaId: id,
              orden,
              nombre: z.nombre,
              areaM2: z.areaM2 ?? null,
              profundidadPromedioM: z.profundidadPromedioM,
            })),
          });
        }
      }
      if (dto.nombre && dto.nombre !== antes.nombre) {
        await tx.elemento.update({ where: { id: antes.elementoId }, data: { nombre: dto.nombre } });
      }
      const nueva = await tx.piscina.findUniqueOrThrow({ where: { id }, select: fichaSelect });
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PISCINAS,
        entidad: ENTIDAD_PISCINA,
        entidadId: id,
        accion: AccionAuditoria.EDITAR,
        empresaId: actor.empresaId,
        conjuntoId: antes.conjuntoId,
        actor: actorAuditoriaDe(actor),
        descripcion: dto.motivo ? `Ficha editada: ${dto.motivo}` : "Ficha técnica editada",
        datosAntes: serializarFicha(antes),
        datosDespues: serializarFicha(nueva),
      });
      return nueva;
    });

    return { piscina: serializarFicha(despues), advertencias };
  }

  async confirmarVolumen(actor: ActorModulo, id: number, dto: z.infer<typeof ConfirmarVolumenDTO>) {
    await exigirPiscinaVisible(this.prisma, actor, id);
    const antes = await this.prisma.piscina.findUniqueOrThrow({
      where: { id },
      select: { volumenConfirmadoM3: true, volumenConfirmadoNota: true, metodoVolumen: true, forma: true, conjuntoId: true },
    });
    const ahora = new Date();
    const piscina = await this.prisma.piscina.update({
      where: { id },
      data: {
        volumenConfirmadoM3: new Prisma.Decimal(dto.volumenM3).toDecimalPlaces(3),
        volumenConfirmadoPor: actor.id,
        volumenConfirmadoEn: ahora,
        volumenConfirmadoNota: dto.nota,
        metodoVolumen: antes.metodoVolumen ?? "MEDICION_TECNICA",
        version: { increment: 1 },
      },
      select: fichaSelect,
    });
    await this.auditoria.registrar({
      modulo: ModuloAuditoria.PISCINAS,
      entidad: ENTIDAD_PISCINA,
      entidadId: id,
      accion: "CONFIRMAR_VOLUMEN",
      empresaId: actor.empresaId,
      conjuntoId: antes.conjuntoId,
      actor: actorAuditoriaDe(actor),
      descripcion: `Volumen confirmado: ${dto.volumenM3} m³`,
      datosAntes: { volumenConfirmadoM3: antes.volumenConfirmadoM3?.toString() ?? null, nota: antes.volumenConfirmadoNota },
      datosDespues: { volumenConfirmadoM3: String(dto.volumenM3), nota: dto.nota },
    });
    return serializarFicha(piscina);
  }

  async cambiarActivo(actor: ActorModulo, id: number, dto: z.infer<typeof CambiarActivoPiscinaDTO>) {
    const visible = await exigirPiscinaVisible(this.prisma, actor, id);
    const piscina = await this.prisma.piscina.update({
      where: { id },
      data: { activo: dto.activo, version: { increment: 1 } },
      select: fichaSelect,
    });
    await this.auditoria.registrar({
      modulo: ModuloAuditoria.PISCINAS,
      entidad: ENTIDAD_PISCINA,
      entidadId: id,
      accion: dto.activo ? AccionAuditoria.ACTIVAR : AccionAuditoria.DESACTIVAR,
      empresaId: actor.empresaId,
      conjuntoId: visible.conjuntoId,
      actor: actorAuditoriaDe(actor),
      descripcion: dto.motivo,
      datosAntes: { activo: visible.activo },
      datosDespues: { activo: dto.activo },
    });
    return serializarFicha(piscina);
  }

  async configurarParametros(actor: ActorModulo, id: number, dto: z.infer<typeof ConfigParametrosDTO>) {
    const visible = await exigirPiscinaVisible(this.prisma, actor, id);
    const ids = dto.items.map((i) => i.parametroId);
    const validos = await this.prisma.parametroAgua.count({ where: { id: { in: ids }, empresaId: actor.empresaId } });
    if (validos !== new Set(ids).size) throw errorAplicacion(400, "Hay parámetros que no son de la empresa.", "PARAMETRO_INVALIDO");

    const antes = await this.prisma.piscinaParametroConfig.findMany({ where: { piscinaId: id } });
    await this.prisma.$transaction(async (tx) => {
      // Los que ya no vienen quedan inactivos (no se borran: su historial importa).
      await tx.piscinaParametroConfig.updateMany({
        where: { piscinaId: id, parametroId: { notIn: ids } },
        data: { activo: false },
      });
      for (const item of dto.items) {
        await tx.piscinaParametroConfig.upsert({
          where: { piscinaId_parametroId: { piscinaId: id, parametroId: item.parametroId } },
          create: { piscinaId: id, ...item },
          update: { frecuenciaHoras: item.frecuenciaHoras, obligatorio: item.obligatorio, activo: item.activo },
        });
      }
    });
    await this.auditoria.registrar({
      modulo: ModuloAuditoria.PISCINAS,
      entidad: ENTIDAD_PISCINA,
      entidadId: id,
      accion: "CONFIGURAR_PARAMETROS",
      empresaId: actor.empresaId,
      conjuntoId: visible.conjuntoId,
      actor: actorAuditoriaDe(actor),
      descripcion: "Parámetros y frecuencias de medición actualizados",
      datosAntes: antes.map(({ parametroId, frecuenciaHoras, obligatorio, activo }) => ({ parametroId, frecuenciaHoras, obligatorio, activo })),
      datosDespues: dto.items,
    });
    return this.obtener(actor, id);
  }

  /**
   * No basta con "no tener alertas" (docs/piscinas.md): se revisan el estado
   * operativo, alertas rojas, laboratorio desfavorable abierto, mediciones
   * obligatorias vencidas y tratamientos aplicados sin verificar.
   */
  async estadoSeguridad(piscinaId: number): Promise<EstadoSeguridad> {
    const [piscina, alertas, tratamientos, configs, pendientes] = await Promise.all([
      this.prisma.piscina.findUniqueOrThrow({ where: { id: piscinaId }, select: { estadoOperativo: true, activo: true } }),
      this.prisma.alertaPiscina.findMany({
        where: { piscinaId, estado: { in: ["ABIERTA", "EN_TRATAMIENTO"] } },
        select: { tipo: true, nivel: true, mensaje: true, parametro: { select: { nombre: true } } },
      }),
      this.prisma.tratamientoPiscina.findMany({
        where: { piscinaId, estado: { in: ["AUTORIZADO", "PENDIENTE_APROBACION", "REVISION_TECNICA"] } },
        select: { estado: true, tarea: { select: { estado: true } }, parametro: { select: { nombre: true } } },
      }),
      this.prisma.piscinaParametroConfig.count({ where: { piscinaId, activo: true, obligatorio: true } }),
      medicionesPendientes(this.prisma, [piscinaId]),
    ]);

    // `motivosGraves` (menos el propio estado restringido) son los bloqueos de
    // una reapertura; `observaciones` informan pero no bloquean.
    const motivosGraves: string[] = [];
    const observaciones: string[] = [];
    const estadoTexto: string[] = [];
    if (!piscina.activo) motivosGraves.push("La piscina está inactiva.");
    if (ESTADOS_CERRADOS_O_RESTRINGIDOS.includes(piscina.estadoOperativo)) {
      estadoTexto.push(`Estado operativo: ${piscina.estadoOperativo.replace(/_/g, " ").toLowerCase()}.`);
    }
    for (const alerta of alertas) {
      const nombre = alerta.tipo === "LABORATORIO" ? "Laboratorio" : alerta.parametro?.nombre ?? "Parámetro";
      // Los mensajes de alerta ya suelen empezar por el nombre del parámetro.
      const motivo = alerta.mensaje.startsWith(nombre) ? alerta.mensaje : `${nombre}: ${alerta.mensaje}`;
      if (alerta.nivel === "ROJO" || alerta.tipo === "LABORATORIO") motivosGraves.push(motivo);
      else observaciones.push(motivo);
    }
    for (const t of tratamientos) {
      const nombre = t.parametro?.nombre ?? "Tratamiento";
      if (t.estado === "AUTORIZADO" && tareaAplicada(t.tarea?.estado)) {
        observaciones.push(`${nombre}: tratamiento aplicado pendiente de verificación.`);
      } else if (t.estado === "REVISION_TECNICA") {
        observaciones.push(`${nombre}: pendiente de revisión técnica.`);
      } else if (t.estado === "PENDIENTE_APROBACION") {
        observaciones.push(`${nombre}: tratamiento pendiente de aprobación.`);
      }
    }
    for (const p of pendientes) {
      motivosGraves.push(`Sin medición vigente de ${p.parametro} (cada ${p.frecuenciaHoras} h).`);
    }

    const bloqueos = [...motivosGraves];
    if (configs === 0) {
      bloqueos.push("No hay parámetros obligatorios configurados: no se puede afirmar que la piscina sea segura.");
    }
    const motivos = [...estadoTexto, ...bloqueos, ...observaciones];
    if (estadoTexto.length || motivosGraves.length) return { nivel: "NO_SEGURA", motivos, bloqueos };
    if (configs === 0) return { nivel: "SIN_INFORMACION", motivos, bloqueos };
    if (observaciones.length) return { nivel: "CON_OBSERVACIONES", motivos, bloqueos };
    return { nivel: "SEGURA", motivos, bloqueos };
  }

  async cambiarEstado(actor: ActorModulo, id: number, dto: z.infer<typeof CambiarEstadoPiscinaDTO>) {
    const visible = await exigirPiscinaVisible(this.prisma, actor, id);
    const actual = await this.prisma.piscina.findUniqueOrThrow({ where: { id }, select: { estadoOperativo: true } });
    if (actual.estadoOperativo === dto.estado) {
      throw errorAplicacion(409, "La piscina ya está en ese estado.", "SIN_CAMBIO");
    }

    const reapertura = dto.estado === "HABILITADA" && ESTADOS_CERRADOS_O_RESTRINGIDOS.includes(actual.estadoOperativo);
    const contexto = await this.estadoSeguridad(id);
    if (reapertura) {
      if (!dto.condicionesReapertura) {
        throw errorAplicacion(400, "Para reabrir indique las condiciones técnicas verificadas.", "CONDICIONES_REQUERIDAS");
      }
      if (contexto.bloqueos.length) {
        throw Object.assign(
          errorAplicacion(
            409,
            `No se puede reabrir: ${contexto.bloqueos.join(" ")}`,
            "REAPERTURA_BLOQUEADA",
          ),
          { detalles: contexto.bloqueos },
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.piscina.update({ where: { id }, data: { estadoOperativo: dto.estado, version: { increment: 1 } } });
      await tx.piscinaEstadoHistorial.create({
        data: {
          piscinaId: id,
          estadoAnterior: actual.estadoOperativo,
          estadoNuevo: dto.estado,
          motivo: dto.motivo,
          condicionesReapertura: dto.condicionesReapertura,
          contextoJson: contexto as unknown as Prisma.InputJsonValue,
          actorId: actor.id,
          actorRol: actor.rol,
        },
      });
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PISCINAS,
        entidad: ENTIDAD_PISCINA,
        entidadId: id,
        accion: reapertura ? "REABRIR" : "CAMBIAR_ESTADO",
        empresaId: actor.empresaId,
        conjuntoId: visible.conjuntoId,
        actor: actorAuditoriaDe(actor),
        descripcion: dto.motivo,
        datosAntes: { estadoOperativo: actual.estadoOperativo },
        datosDespues: { estadoOperativo: dto.estado, condicionesReapertura: dto.condicionesReapertura },
      });
    });
    return { estadoOperativo: dto.estado, seguridad: await this.estadoSeguridad(id) };
  }

  async historial(actor: ActorModulo, id: number) {
    await exigirPiscinaVisible(this.prisma, actor, id);
    const [estados, cambios] = await Promise.all([
      this.prisma.piscinaEstadoHistorial.findMany({ where: { piscinaId: id }, orderBy: { creadoEn: "desc" }, take: 200 }),
      this.prisma.auditoriaEvento.findMany({
        where: { modulo: ModuloAuditoria.PISCINAS, entidad: ENTIDAD_PISCINA, entidadId: String(id) },
        orderBy: { creadoEn: "desc" },
        take: 200,
        select: { accion: true, descripcion: true, actorNombre: true, actorRol: true, datosAntes: true, datosDespues: true, creadoEn: true },
      }),
    ]);
    return { estados, cambios };
  }

  async crearPreventivas(actor: ActorModulo, id: number, dto: z.infer<typeof PlantillaPreventivasDTO>) {
    await exigirPiscinaVisible(this.prisma, actor, id);
    const piscina = await this.prisma.piscina.findUniqueOrThrow({
      where: { id },
      select: {
        conjuntoId: true,
        elementoId: true,
        supervisorId: true,
        nombre: true,
        elemento: { select: { ubicacionId: true } },
        operarios: { select: { id: true } },
      },
    });
    const operariosIds = dto.operariosIds ?? piscina.operarios.map((o) => o.id);
    await this.validarPersonas(actor.empresaId, operariosIds, dto.supervisorId ?? undefined);
    const categoria = await this.prisma.categoriaTarea.findFirst({
      where: { empresaId: actor.empresaId, activa: true, nombre: { contains: "piscina", mode: "insensitive" } },
      select: { id: true },
    });

    const creadas = await this.prisma.$transaction(async (tx) => {
      const ids: number[] = [];
      for (const actividad of dto.actividades) {
        const definicion = await tx.definicionTareaPreventiva.create({
          data: {
            conjuntoId: piscina.conjuntoId,
            ubicacionId: piscina.elemento.ubicacionId,
            elementoId: piscina.elementoId,
            descripcion: `${actividad.descripcion} — ${piscina.nombre}`,
            frecuencia: actividad.frecuencia,
            diaSemanaProgramado: actividad.diaSemanaProgramado ?? null,
            diaMesProgramado: actividad.diaMesProgramado ?? null,
            duracionMinutosFija: actividad.duracionMinutos,
            // El lugar es la piscina misma: el check siempre es válido aquí.
            requiereTomaParametros: actividad.requiereTomaParametros === true,
            categoriaId: categoria?.id ?? null,
            supervisorId: dto.supervisorId ?? piscina.supervisorId ?? null,
            operarios: operariosIds.length ? { connect: operariosIds.map((operarioId) => ({ id: operarioId })) } : undefined,
          },
          select: { id: true },
        });
        ids.push(definicion.id);
      }
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PISCINAS,
        entidad: ENTIDAD_PISCINA,
        entidadId: id,
        accion: "CREAR_PREVENTIVAS",
        empresaId: actor.empresaId,
        conjuntoId: piscina.conjuntoId,
        actor: actorAuditoriaDe(actor),
        descripcion: `${dto.actividades.length} actividad(es) preventiva(s) creadas para ${piscina.nombre}`,
        datosDespues: { definiciones: ids, actividades: dto.actividades },
      });
      return ids;
    });
    return {
      definicionesIds: creadas,
      nota: "Las actividades entran al cronograma cuando se genere y publique el borrador del mes del conjunto.",
    };
  }

  /**
   * Conjuntos con sus piscinas para el inicio del módulo: cuántas tiene cada
   * uno, cuáles tienen el servicio PISCINA sin piscina registrada y cuáles
   * tienen piscinas sin el servicio marcado. La sede técnica no aparece.
   */
  async resumenConjuntos(actor: ActorModulo) {
    const verTodos = ["gerente", "jefe_operaciones", "supervisor"].includes(actor.rol);
    const conjuntos = await this.prisma.conjunto.findMany({
      where: {
        empresaId: actor.empresaId,
        activo: true,
        ...filtroConjuntosOperativos,
        ...(verTodos ? {} : actor.rol === "administrador" ? { administradorId: actor.id } : { nit: "__ninguno__" }),
      },
      select: { nit: true, nombre: true, tipoServicio: true },
      orderBy: { nombre: "asc" },
    });
    const piscinas = await this.prisma.piscina.findMany({
      where: { AND: [filtroPiscinasVisibles(actor), { conjuntoId: { in: conjuntos.map((c) => c.nit) } }] },
      select: { id: true, nombre: true, tipo: true, conjuntoId: true, estadoOperativo: true, activo: true },
      orderBy: { nombre: "asc" },
    });
    const bajos = await quimicosBajosDe(this.prisma, actor, [...new Set(piscinas.filter((p) => p.activo).map((p) => p.conjuntoId))]);
    return conjuntos.map((c) => {
      const propias = piscinas.filter((p) => p.conjuntoId === c.nit);
      const servicioPiscina = c.tipoServicio.includes("PISCINA");
      return {
        nit: c.nit,
        nombre: c.nombre,
        servicioPiscina,
        piscinas: propias,
        /** Químicos de piscina por acabarse (solo conjuntos con piscina activa). */
        quimicosBajos: bajos.get(c.nit) ?? [],
        aviso:
          servicioPiscina && !propias.some((p) => p.activo)
            ? "Tiene el servicio de piscina, pero no hay piscinas registradas."
            : !servicioPiscina && propias.length
              ? "Tiene piscinas, pero el conjunto no tiene marcado el servicio PISCINA."
              : null,
      };
    });
  }

  /** Lugares del conjunto (ubicación → zona → área) con su piscina y sugerencias. */
  async lugaresConjunto(actor: ActorModulo, conjuntoId: string) {
    const conjunto = await exigirConjuntoDeEmpresa(this.prisma, actor, conjuntoId);
    const servicio = await this.prisma.conjunto.findUniqueOrThrow({ where: { nit: conjuntoId }, select: { tipoServicio: true } });
    return {
      conjunto: { nit: conjunto.nit, nombre: conjunto.nombre, esSedeTecnica: conjunto.esSedeTecnica },
      servicioPiscina: servicio.tipoServicio.includes("PISCINA"),
      ubicaciones: await arbolLugares(this.prisma, conjuntoId),
    };
  }

  /** Volumen que resultaría con esas medidas (no guarda nada): el asistente lo muestra en vivo. */
  vistaPreviaVolumen(datos: Partial<DatosVolumen> & { forma: DatosVolumen["forma"] }) {
    const calculo = calcularVolumen(datos as DatosVolumen);
    if (!calculo.ok) return { ok: false as const, motivo: calculo.motivo };
    return {
      ok: true as const,
      volumenM3: calculo.volumenM3.toString(),
      litros: calculo.litros.toString(),
      aproximado: calculo.aproximado,
      metodo: calculo.metodo,
      detalle: calculo.detalle,
    };
  }

  /**
   * Re-liga la piscina a otro lugar del conjunto (p. ej. una creada antes en
   * la "Zona húmeda" automática que debía ser el área "Piscina" real).
   * Por defecto, si el lugar anterior era el automático, sus preventivas
   * activas y sus tareas abiertas pasan al nuevo (eran de la piscina); el
   * historial cerrado no se toca. El lugar automático que queda vacío se borra.
   */
  async cambiarLugar(actor: ActorModulo, id: number, dto: z.infer<typeof CambiarLugarPiscinaDTO>) {
    await exigirPiscinaVisible(this.prisma, actor, id);
    const antes = await this.prisma.piscina.findUniqueOrThrow({ where: { id }, select: fichaSelect });
    if (antes.version !== dto.version) {
      throw errorAplicacion(409, "Otra persona cambió esta ficha. Recárguela antes de guardar.", "VERSION_DESACTUALIZADA");
    }
    const viejo = antes.elementoId;
    const lugarViejo = rutaLugar(antes.elemento);
    const eraAutomatico = esUbicacionAutomatica(antes.elemento.ubicacion.nombre);
    const mover = dto.moverActividades ?? eraAutomatico;

    const despues = await this.prisma.$transaction(async (tx) => {
      const destino = await resolverLugarPiscina(tx, antes.conjuntoId, dto, id);
      if (destino.elementoId === viejo) throw errorAplicacion(409, "La piscina ya está en ese lugar.", "SIN_CAMBIO");
      const actualizada = await tx.piscina.updateMany({
        where: { id, version: dto.version },
        data: { elementoId: destino.elementoId, version: { increment: 1 } },
      });
      if (actualizada.count !== 1) {
        throw errorAplicacion(409, "Otra persona cambió esta ficha. Recárguela antes de guardar.", "VERSION_DESACTUALIZADA");
      }
      let preventivas = 0;
      let tareas = 0;
      if (mover) {
        preventivas = (
          await tx.definicionTareaPreventiva.updateMany({
            where: { elementoId: viejo, activo: true },
            data: { elementoId: destino.elementoId, ubicacionId: destino.ubicacionId },
          })
        ).count;
        tareas = (
          await tx.tarea.updateMany({
            where: { elementoId: viejo, estado: { in: [...ESTADOS_TAREA_ABIERTA] } },
            data: { elementoId: destino.elementoId, ubicacionId: destino.ubicacionId },
          })
        ).count;
      }
      const borrado = eraAutomatico ? await borrarLugarAutomaticoVacio(tx, viejo) : false;
      const nueva = await tx.piscina.findUniqueOrThrow({ where: { id }, select: fichaSelect });
      const lugarNuevo = rutaLugar(nueva.elemento);
      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.PISCINAS,
        entidad: ENTIDAD_PISCINA,
        entidadId: id,
        accion: "CAMBIAR_LUGAR",
        empresaId: actor.empresaId,
        conjuntoId: antes.conjuntoId,
        actor: actorAuditoriaDe(actor),
        descripcion: dto.motivo ? `Lugar cambiado: ${dto.motivo}` : `Lugar cambiado de "${lugarViejo}" a "${lugarNuevo}"`,
        datosAntes: { elementoId: viejo, lugar: lugarViejo },
        datosDespues: { elementoId: nueva.elementoId, lugar: lugarNuevo, preventivasMovidas: preventivas, tareasMovidas: tareas, lugarAnteriorBorrado: borrado },
      });
      return { nueva, preventivas, tareas, borrado };
    });

    return {
      piscina: serializarFicha(despues.nueva),
      preventivasMovidas: despues.preventivas,
      tareasMovidas: despues.tareas,
      lugarAnteriorBorrado: despues.borrado,
    };
  }

  private calcularVolumen(datos: Partial<DatosVolumen> & { forma: DatosVolumen["forma"] }) {
    const calculo = calcularVolumen(datos as DatosVolumen);
    if (!calculo.ok) {
      return {
        datos: { metodoVolumen: null, volumenEstimadoM3: null, volumenEsAproximado: false },
        advertencias: [`Volumen no calculado: ${calculo.motivo}`],
      };
    }
    return {
      datos: {
        metodoVolumen: calculo.metodo,
        volumenEstimadoM3: calculo.volumenM3,
        volumenEsAproximado: calculo.aproximado,
      },
      advertencias: calculo.aproximado ? [`Volumen estimado: ${calculo.detalle}`] : [],
    };
  }

  private async validarPersonas(empresaId: string, operariosIds?: string[], supervisorId?: string | null) {
    if (operariosIds?.length) {
      const total = await this.prisma.operario.count({ where: { id: { in: operariosIds }, empresaId } });
      if (total !== new Set(operariosIds).size) {
        throw errorAplicacion(400, "Hay operarios que no son de la empresa.", "OPERARIO_INVALIDO");
      }
    }
    if (supervisorId) {
      const existe = await this.prisma.supervisor.count({ where: { id: supervisorId, empresaId } });
      if (!existe) throw errorAplicacion(400, "El supervisor no es de la empresa.", "SUPERVISOR_INVALIDO");
    }
  }
}

function valorOAnterior(nuevo: number | null | undefined, anterior: Prisma.Decimal | null) {
  return nuevo === undefined ? anterior : nuevo;
}

function cambiaronMedidas(dto: z.infer<typeof EditarPiscinaDTO>): boolean {
  return [dto.largoM, dto.anchoM, dto.diametroM, dto.profundidadMinM, dto.profundidadMaxM, dto.profundidadPromedioM, dto.zonas, dto.forma].some(
    (v) => v !== undefined,
  );
}

export function serializarFicha(p: FichaPiscina) {
  const dec = (v: Prisma.Decimal | null) => (v === null ? null : v.toString());
  return {
    id: p.id,
    empresaId: p.empresaId,
    conjuntoId: p.conjuntoId,
    conjuntoNombre: p.conjunto.nombre,
    elementoId: p.elementoId,
    ubicacionId: p.elemento.ubicacionId,
    ubicacionNombre: p.elemento.ubicacion.nombre,
    /** Ruta legible del lugar en el conjunto (ubicación / zona / área). */
    lugar: rutaLugar(p.elemento),
    /** El lugar es el que la versión anterior creaba sola: conviene moverla al área real. */
    lugarAutomatico: esUbicacionAutomatica(p.elemento.ubicacion.nombre),
    nombre: p.nombre,
    tipo: p.tipo,
    forma: p.forma,
    largoM: dec(p.largoM),
    anchoM: dec(p.anchoM),
    diametroM: dec(p.diametroM),
    profundidadMinM: dec(p.profundidadMinM),
    profundidadMaxM: dec(p.profundidadMaxM),
    profundidadPromedioM: dec(p.profundidadPromedioM),
    metodoVolumen: p.metodoVolumen,
    volumenEstimadoM3: dec(p.volumenEstimadoM3),
    volumenEstimadoLitros: p.volumenEstimadoM3 ? p.volumenEstimadoM3.mul(1000).toString() : null,
    volumenEsAproximado: p.volumenEsAproximado,
    volumenConfirmadoM3: dec(p.volumenConfirmadoM3),
    volumenConfirmadoLitros: p.volumenConfirmadoM3 ? p.volumenConfirmadoM3.mul(1000).toString() : null,
    volumenConfirmadoPor: p.volumenConfirmadoPor,
    volumenConfirmadoEn: p.volumenConfirmadoEn,
    volumenConfirmadoNota: p.volumenConfirmadoNota,
    revestimiento: p.revestimiento,
    sistemaFiltracion: p.sistemaFiltracion,
    bombas: p.bombas,
    capacidadFiltracion: p.capacidadFiltracion,
    sistemaDesinfeccion: p.sistemaDesinfeccion,
    horarioFuncionamiento: p.horarioFuncionamiento,
    supervisorId: p.supervisorId,
    supervisorNombre: p.supervisor?.usuario.nombre ?? null,
    operarios: p.operarios.map((o) => ({ id: o.id, nombre: o.usuario.nombre })),
    estadoOperativo: p.estadoOperativo,
    activo: p.activo,
    fotos: p.fotos,
    observaciones: p.observaciones,
    version: p.version,
    creadoEn: p.creadoEn,
    actualizadoEn: p.actualizadoEn,
    zonas: p.zonas.map((z) => ({
      id: z.id,
      orden: z.orden,
      nombre: z.nombre,
      areaM2: dec(z.areaM2),
      profundidadPromedioM: z.profundidadPromedioM.toString(),
    })),
  };
}

type ElementoConRuta = { nombre: string; padre: { nombre: string } | null; ubicacion: { nombre: string } };

/** "Zonas comunes / Piscinas / Piscina adultos": la ruta legible del lugar. */
export function rutaLugar(elemento: ElementoConRuta): string {
  return [elemento.ubicacion.nombre, elemento.padre?.nombre, elemento.nombre].filter(Boolean).join(" / ");
}

function esUbicacionAutomatica(nombre: string): boolean {
  const norma = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  return norma(nombre) === norma(NOMBRE_UBICACION_AUTOMATICA);
}

/**
 * Borra el lugar que la versión anterior creaba sola ("Zona húmeda" / nombre
 * de la piscina) si ya nada lo usa. Nunca toca un lugar con historial.
 */
async function borrarLugarAutomaticoVacio(tx: Prisma.TransactionClient, elementoId: number): Promise<boolean> {
  const elemento = await tx.elemento.findUnique({
    where: { id: elementoId },
    select: {
      ubicacionId: true,
      ubicacion: { select: { nombre: true } },
      piscina: { select: { id: true } },
      _count: {
        select: {
          hijos: true,
          tareas: true,
          solicitudesTareas: true,
          DefinicionTareaPreventiva: true,
          diagnosticosPlanEsperanza: true,
          novedadesOperativas: true,
        },
      },
    },
  });
  if (!elemento || elemento.piscina || !esUbicacionAutomatica(elemento.ubicacion.nombre)) return false;
  if (Object.values(elemento._count).some((n) => n > 0)) return false;
  await tx.elemento.delete({ where: { id: elementoId } });

  const ubicacion = await tx.ubicacion.findUnique({
    where: { id: elemento.ubicacionId },
    select: {
      _count: {
        select: {
          elementos: true,
          tareas: true,
          solicitudesTareas: true,
          DefinicionTareaPreventiva: true,
          novedadesOperativas: true,
          ordenesServicio: true,
        },
      },
    },
  });
  if (ubicacion && Object.values(ubicacion._count).every((n) => n === 0)) {
    await tx.ubicacion.delete({ where: { id: elemento.ubicacionId } });
  }
  return true;
}
