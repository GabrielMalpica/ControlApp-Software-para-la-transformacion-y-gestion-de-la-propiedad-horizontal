// Ingreso de stock al inventario de un conjunto (POST /inventario/conjunto/:nit/agregar-stock
// y el MCP): solo entra un insumo del catálogo de la empresa del conjunto o
// uno personalizado de ese mismo conjunto. Así un químico de piscina creado en
// el catálogo se puede ingresar a cualquier conjunto de la empresa, pero nunca
// un insumo de otra empresa o el personalizado de otro conjunto.
import type { PrismaClient } from "@prisma/client";

import { ConjuntoService } from "../../src/services/ConjuntoServices";

function prismaFalso(insumo: { id: number } | null) {
  const llamadas = {
    insumoWhere: undefined as unknown,
    upserts: 0,
    movimientos: [] as Array<Record<string, unknown>>,
  };
  const prisma = {
    conjunto: { findUnique: jest.fn(async () => ({ empresaId: "EMP-1" })) },
    insumo: {
      findFirst: jest.fn(async (args: { where: unknown }) => {
        llamadas.insumoWhere = args.where;
        return insumo;
      }),
    },
    inventario: { upsert: jest.fn(async () => ({ id: 7 })) },
    inventarioInsumo: {
      upsert: jest.fn(async () => {
        llamadas.upserts += 1;
        return { id: 1, insumoId: insumo?.id ?? 0, cantidad: 20 };
      }),
    },
    consumoInsumo: {
      create: jest.fn(async (args: { data: Record<string, unknown> }) => {
        llamadas.movimientos.push(args.data);
        return { id: 1 };
      }),
    },
  };
  return { prisma: prisma as unknown as PrismaClient, llamadas };
}

describe("Ingreso de stock al inventario del conjunto", () => {
  const actor = { id: "GER-1", rol: "gerente", nombre: "Gerente" };

  test("un insumo del catálogo de la empresa entra y queda como ENTRADA con quién la registró", async () => {
    const { prisma, llamadas } = prismaFalso({ id: 31 });
    const servicio = new ConjuntoService(prisma, "C-1", actor);

    await servicio.agregarStock({ insumoId: 31, cantidad: 20, observacion: "Factura 001" });

    expect(llamadas.insumoWhere).toEqual({
      id: 31,
      empresaId: "EMP-1",
      conjuntoId: { in: ["", "C-1"] },
    });
    expect(llamadas.upserts).toBe(1);
    expect(llamadas.movimientos).toHaveLength(1);
    expect(llamadas.movimientos[0]).toMatchObject({
      inventarioId: 7,
      insumoId: 31,
      tipo: "ENTRADA",
      observacion: "Factura 001",
      registradoPorId: "GER-1",
    });
  });

  test("un insumo ajeno (otra empresa u otro conjunto) responde 404 y no mueve el inventario", async () => {
    const { prisma, llamadas } = prismaFalso(null);
    const servicio = new ConjuntoService(prisma, "C-1", actor);

    await expect(servicio.agregarStock({ insumoId: 99, cantidad: 5 })).rejects.toMatchObject({
      status: 404,
      code: "NO_ENCONTRADO",
    });
    expect(llamadas.upserts).toBe(0);
    expect(llamadas.movimientos).toHaveLength(0);
  });

  test("un cuerpo sin insumo válido no llega a la base", async () => {
    const { prisma, llamadas } = prismaFalso({ id: 31 });
    const servicio = new ConjuntoService(prisma, "C-1", actor);

    await expect(servicio.agregarStock({ insumoId: "x", cantidad: 5 })).rejects.toThrow();
    expect(llamadas.insumoWhere).toBeUndefined();
    expect(llamadas.upserts).toBe(0);
  });
});
