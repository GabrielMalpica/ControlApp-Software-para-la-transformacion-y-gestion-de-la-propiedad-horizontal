// src/services/TareasProgramadasModulos.ts
//
// Trabajos periódicos de los módulos Piscinas y Comercial. Corren cada hora
// bajo un candado transaccional de PostgreSQL (si hay varias réplicas del
// backend, solo una los ejecuta) y nunca repiten un aviso dentro de su ventana:
//   - Cotización enviada o emitida que vence en las próximas 48 h.
//   - Cotización enviada sin respuesta tras 3 días (seguimiento comercial).
//   - Piscina con mediciones obligatorias vencidas (un aviso por día).
//   - Documento del expediente laboral por vencer o vencido (un aviso por
//     documento y estado; src/services/expediente/avisosVencimiento.ts).
// Desactivable con MODULOS_TAREAS_ENABLED=false.
import type { PrismaClient } from "@prisma/client";

import { avisarVencimientosExpediente } from "./expediente/avisosVencimiento";
import { NotificacionService } from "./NotificacionService";
import { medicionesPendientes } from "./piscinas/lecturas";

const INTERVALO_MS = 60 * 60 * 1000;
const HORAS_AVISO_VENCIMIENTO = 48;
const DIAS_SEGUIMIENTO = 3;

async function yaAvisado(prisma: PrismaClient, usuarioId: string, tipo: string, referenciaId: number, desde: Date) {
  const existe = await prisma.notificacion.findFirst({
    where: { usuarioId, tipo, referenciaId, creadaEn: { gte: desde } },
    select: { id: true },
  });
  return !!existe;
}

export async function ejecutarTareasModulos(prisma: PrismaClient, ahora = new Date()): Promise<{ avisos: number } | null> {
  return prisma.$transaction(
    async (tx) => {
      const [candado] = await tx.$queryRaw<Array<{ ok: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtext('tareas-modulos')::bigint) AS ok`;
      if (!candado?.ok) return null;
      const notificaciones = new NotificacionService(prisma);
      let avisos = 0;

      // 1 y 2. Cotizaciones esperando respuesta.
      const versiones = await prisma.cotizacionVersion.findMany({
        where: {
          estado: "EMITIDA",
          decision: null,
          fechaVencimiento: { gt: ahora },
          cotizacion: { estado: { in: ["AUTORIZADA", "ENVIADA"] } },
        },
        select: {
          fechaVencimiento: true,
          fechaEmision: true,
          numero: true,
          envios: { orderBy: { fecha: "desc" }, take: 1, select: { fecha: true } },
          cotizacion: { select: { id: true, codigo: true, estado: true, responsableId: true, versionActual: true } },
        },
      });
      for (const v of versiones) {
        if (v.cotizacion.versionActual !== v.numero) continue;
        const desde = v.fechaEmision ?? new Date(0);
        const responsable = v.cotizacion.responsableId;
        const horasRestantes = (v.fechaVencimiento!.getTime() - ahora.getTime()) / 3_600_000;
        if (horasRestantes <= HORAS_AVISO_VENCIMIENTO && !(await yaAvisado(prisma, responsable, "COTIZACION_POR_VENCER", v.cotizacion.id, desde))) {
          avisos += await notificaciones.crearParaUsuarios({
            usuarioIds: [responsable],
            tipo: "COTIZACION_POR_VENCER",
            titulo: `${v.cotizacion.codigo} vence pronto`,
            mensaje: `La versión ${v.numero} vence en ${Math.max(1, Math.round(horasRestantes))} h sin respuesta del cliente.`,
            referenciaTipo: "Cotizacion",
            referenciaId: v.cotizacion.id,
          });
        }
        const ultimoEnvio = v.envios[0]?.fecha;
        if (
          v.cotizacion.estado === "ENVIADA" &&
          ultimoEnvio &&
          ahora.getTime() - ultimoEnvio.getTime() >= DIAS_SEGUIMIENTO * 86_400_000 &&
          !(await yaAvisado(prisma, responsable, "COTIZACION_SEGUIMIENTO", v.cotizacion.id, ultimoEnvio))
        ) {
          avisos += await notificaciones.crearParaUsuarios({
            usuarioIds: [responsable],
            tipo: "COTIZACION_SEGUIMIENTO",
            titulo: `Seguimiento: ${v.cotizacion.codigo}`,
            mensaje: `Enviada hace ${DIAS_SEGUIMIENTO} días o más y sin respuesta. Haga seguimiento con el cliente.`,
            referenciaTipo: "Cotizacion",
            referenciaId: v.cotizacion.id,
          });
        }
      }

      // 3. Piscinas con mediciones obligatorias vencidas.
      const piscinas = await prisma.piscina.findMany({
        where: { activo: true, estadoOperativo: { notIn: ["INACTIVA", "CERRADA_TEMPORALMENTE"] } },
        select: { id: true, nombre: true, supervisorId: true, empresaId: true, conjunto: { select: { nombre: true } } },
      });
      const pendientes = await medicionesPendientes(
        prisma,
        piscinas.map((p) => p.id),
        ahora,
      );
      const haceUnDia = new Date(ahora.getTime() - 86_400_000);
      for (const piscina of piscinas) {
        const propias = pendientes.filter((p) => p.piscinaId === piscina.id);
        if (!propias.length || !piscina.supervisorId) continue;
        if (await yaAvisado(prisma, piscina.supervisorId, "PISCINA_MEDICIONES_PENDIENTES", piscina.id, haceUnDia)) continue;
        avisos += await notificaciones.crearParaUsuarios({
          usuarioIds: [piscina.supervisorId],
          tipo: "PISCINA_MEDICIONES_PENDIENTES",
          titulo: `Mediciones pendientes: ${piscina.nombre}`,
          mensaje: `${piscina.conjunto.nombre}: falta medir ${propias.map((p) => p.parametro).join(", ")}.`.slice(0, 480),
          referenciaTipo: "Piscina",
          referenciaId: piscina.id,
          data: { piscinaId: piscina.id },
        });
      }

      // 4. Expediente laboral: documentos por vencer y vencidos.
      avisos += await avisarVencimientosExpediente(prisma, notificaciones, ahora);
      return { avisos };
    },
    { timeout: 120_000 },
  );
}

let temporizador: NodeJS.Timeout | null = null;

export function iniciarTareasProgramadasModulos(prisma: PrismaClient) {
  if (process.env.MODULOS_TAREAS_ENABLED === "false" || temporizador) return;
  const correr = () =>
    ejecutarTareasModulos(prisma).catch((error) => console.error("[tareas-modulos] Falló una ejecución:", (error as Error)?.message));
  setTimeout(correr, 60_000).unref();
  temporizador = setInterval(correr, INTERVALO_MS);
  temporizador.unref();
}
