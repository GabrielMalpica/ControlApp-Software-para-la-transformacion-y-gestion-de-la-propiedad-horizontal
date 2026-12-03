// Prueba contra una base REAL de PostgreSQL con la migración
// 20261201120000_base_modulos_piscinas_comercial aplicada. Se omite si
// TEST_DATABASE_URL no está definida. Por seguridad solo corre contra bases
// cuyo nombre contenga "test" (nunca contra la base de desarrollo).
//
//   TEST_DATABASE_URL=postgresql://...:55432/controlapp_test?schema=public \
//     npx jest tests/integration/consecutivos.db.test.ts --runInBand
import { PrismaClient } from "@prisma/client";

import { siguienteConsecutivo } from "../../src/utils/consecutivos";

const URL = process.env.TEST_DATABASE_URL;
const seguro = !!URL && /test/i.test(URL.split("/").pop() ?? "");
const suite = seguro ? describe : describe.skip;

const EMPRESA = "TEST-CONSEC-EMPRESA";
const EMPRESA_B = "TEST-CONSEC-EMPRESA-B";

suite("siguienteConsecutivo (PostgreSQL real)", () => {
  // Varias conexiones para que las 50 transacciones compitan de verdad.
  const prisma = new PrismaClient({ datasourceUrl: `${URL}${URL?.includes("?") ? "&" : "?"}connection_limit=10` });

  async function limpiar() {
    await prisma.consecutivoDocumento.deleteMany({ where: { empresaId: { in: [EMPRESA, EMPRESA_B] } } });
    await prisma.empresa.deleteMany({ where: { nit: { in: [EMPRESA, EMPRESA_B] } } });
  }

  beforeAll(async () => {
    await limpiar();
    await prisma.empresa.create({ data: { nombre: "Empresa consecutivos", nit: EMPRESA } });
    await prisma.empresa.create({ data: { nombre: "Empresa consecutivos B", nit: EMPRESA_B } });
  });

  afterAll(async () => {
    await limpiar();
    await prisma.$disconnect();
  });

  it("50 transacciones simultáneas reciben 50 números distintos y seguidos", async () => {
    const solicitud = { empresaId: EMPRESA, tipoDocumento: "COT" as const, serie: "CI", anio: 2026 };
    const resultados = await Promise.all(
      Array.from({ length: 50 }, () => prisma.$transaction((tx) => siguienteConsecutivo(tx, solicitud))),
    );

    const numeros = resultados.map((r) => r.numero).sort((a, b) => a - b);
    expect(numeros).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(new Set(resultados.map((r) => r.codigo)).size).toBe(50);
    expect(resultados.map((r) => r.codigo)).toContain("CI-COT-2026-0050");
  });

  it("cada serie, tipo, año y empresa lleva su propia cuenta", async () => {
    const os = await siguienteConsecutivo(prisma, { empresaId: EMPRESA, tipoDocumento: "OS", serie: "CI", anio: 2026 });
    const ch = await siguienteConsecutivo(prisma, { empresaId: EMPRESA, tipoDocumento: "COT", serie: "CH", anio: 2026 });
    const otroAnio = await siguienteConsecutivo(prisma, { empresaId: EMPRESA, tipoDocumento: "COT", serie: "CI", anio: 2027 });
    const otraEmpresa = await siguienteConsecutivo(prisma, {
      empresaId: EMPRESA_B,
      tipoDocumento: "COT",
      serie: "CI",
      anio: 2026,
    });

    expect([os.codigo, ch.codigo, otroAnio.codigo, otraEmpresa.codigo]).toEqual([
      "CI-OS-2026-0001",
      "CH-COT-2026-0001",
      "CI-COT-2027-0001",
      "CI-COT-2026-0001",
    ]);
  });

  it("si la transacción del documento falla, el número no se consume", async () => {
    const solicitud = { empresaId: EMPRESA, tipoDocumento: "OS" as const, serie: "CS", anio: 2026 };
    await expect(
      prisma.$transaction(async (tx) => {
        await siguienteConsecutivo(tx, solicitud);
        throw new Error("falla al crear el documento");
      }),
    ).rejects.toThrow("falla al crear el documento");

    const siguiente = await prisma.$transaction((tx) => siguienteConsecutivo(tx, solicitud));
    expect(siguiente.codigo).toBe("CS-OS-2026-0001");
  });
});
