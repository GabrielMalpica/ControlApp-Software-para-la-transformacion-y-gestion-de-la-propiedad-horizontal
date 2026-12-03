// src/services/insumos/CostoInsumoService.ts
//
// Costo unitario de los insumos del catálogo (docs/comercial.md, "Costos de
// insumos"). Vive en su propia tabla (CostoInsumo) para que los listados de
// insumos —que ven administradores, operarios y el MCP— nunca lo incluyan.
// Solo lo leen y cambian quienes tienen `cotizaciones.costos_ver`; cada cambio
// queda en AuditoriaEvento con el valor anterior.
import { Prisma, type PrismaClient } from "@prisma/client";
import type { z } from "zod";

import { errorAplicacion } from "../../aplicacion/contexto";
import { actorAuditoriaDe, type ActorModulo } from "../../controller/actorModulo";
import type { DbClient } from "../../db/types";
import { AccionAuditoria, ModuloAuditoria } from "../../model/Auditoria";
import type { CostoInsumoDTO } from "../../model/Comercial";
import { AuditoriaService } from "../AuditoriaService";

/** Costos vigentes de unos insumos (solo los que tienen costo registrado). */
export async function costosDeInsumos(db: DbClient | PrismaClient, empresaId: string, insumoIds: number[]): Promise<Map<number, Prisma.Decimal>> {
  if (!insumoIds.length) return new Map();
  const filas = await db.costoInsumo.findMany({
    where: { empresaId, insumoId: { in: [...new Set(insumoIds)] } },
    select: { insumoId: true, costoUnitario: true },
  });
  return new Map(filas.map((f) => [f.insumoId, f.costoUnitario]));
}

export class CostoInsumoService {
  constructor(private prisma: PrismaClient) {}

  /** Insumos del catálogo de la empresa con su costo (o sin costo registrado). */
  async listar(actor: ActorModulo, buscar?: string) {
    const insumos = await this.prisma.insumo.findMany({
      where: {
        empresaId: actor.empresaId,
        conjuntoId: "",
        ...(buscar ? { nombre: { contains: buscar, mode: "insensitive" as const } } : {}),
      },
      select: {
        id: true,
        nombre: true,
        unidad: true,
        categoria: true,
        productoQuimico: { select: { id: true } },
        costo: { select: { costoUnitario: true, nota: true, actualizadoEn: true, actualizadoPorId: true } },
      },
      orderBy: { nombre: "asc" },
    });
    const ids = [...new Set(insumos.map((i) => i.costo?.actualizadoPorId).filter((x): x is string => !!x))];
    const usuarios = ids.length
      ? await this.prisma.usuario.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } })
      : [];
    const nombres = new Map(usuarios.map((u) => [u.id, u.nombre]));
    return insumos.map((i) => ({
      id: i.id,
      nombre: i.nombre,
      unidad: i.unidad,
      categoria: i.categoria,
      esQuimicoPiscina: !!i.productoQuimico,
      costoUnitario: i.costo?.costoUnitario.toString() ?? null,
      nota: i.costo?.nota ?? null,
      actualizadoEn: i.costo?.actualizadoEn ?? null,
      actualizadoPor: i.costo ? nombres.get(i.costo.actualizadoPorId) ?? i.costo.actualizadoPorId : null,
    }));
  }

  /** Registra o cambia el costo; con `costoUnitario: null` lo quita. */
  async fijar(actor: ActorModulo, insumoId: number, dto: z.infer<typeof CostoInsumoDTO>) {
    const insumo = await this.prisma.insumo.findFirst({
      where: { id: insumoId, empresaId: actor.empresaId, conjuntoId: "" },
      select: { id: true, nombre: true, unidad: true, costo: { select: { costoUnitario: true, nota: true } } },
    });
    if (!insumo) throw errorAplicacion(404, "Insumo no encontrado en el catálogo de la empresa.", "NO_ENCONTRADO");
    const antes = insumo.costo ? { costoUnitario: insumo.costo.costoUnitario.toString(), nota: insumo.costo.nota } : null;

    let despues: { costoUnitario: string; nota: string | null } | null = null;
    if (dto.costoUnitario === null) {
      if (!insumo.costo) throw errorAplicacion(409, "Ese insumo no tenía costo registrado.", "SIN_CAMBIO");
      await this.prisma.costoInsumo.delete({ where: { insumoId } });
    } else {
      const costo = new Prisma.Decimal(dto.costoUnitario).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
      const guardado = await this.prisma.costoInsumo.upsert({
        where: { insumoId },
        create: { insumoId, empresaId: actor.empresaId, costoUnitario: costo, nota: dto.nota ?? null, actualizadoPorId: actor.id },
        update: { costoUnitario: costo, nota: dto.nota ?? null, actualizadoPorId: actor.id },
      });
      despues = { costoUnitario: guardado.costoUnitario.toString(), nota: guardado.nota };
    }

    await new AuditoriaService(this.prisma).registrar({
      modulo: ModuloAuditoria.INVENTARIO,
      entidad: "CostoInsumo",
      entidadId: insumoId,
      accion: !antes ? AccionAuditoria.CREAR : despues ? AccionAuditoria.EDITAR : AccionAuditoria.ELIMINAR,
      empresaId: actor.empresaId,
      actor: actorAuditoriaDe(actor),
      descripcion: `Costo de ${insumo.nombre} (${insumo.unidad}): ${antes?.costoUnitario ?? "sin costo"} → ${despues?.costoUnitario ?? "sin costo"}`,
      datosAntes: antes ?? undefined,
      datosDespues: despues ?? undefined,
    });
    return (await this.listar(actor)).find((i) => i.id === insumoId)!;
  }
}
