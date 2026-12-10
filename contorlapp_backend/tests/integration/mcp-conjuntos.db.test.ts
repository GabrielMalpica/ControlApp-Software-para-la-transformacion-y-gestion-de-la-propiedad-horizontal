// Conjuntos YA creados por MCP contra una base REAL de PostgreSQL: el lote
// de acciones (datos, horarios, mapa, lugares, operarios, plazas,
// preventivas, inactivar) se previsualiza sin dejar nada y se confirma todo o
// nada; liberar plaza puede quitar del conjunto; búsqueda de personal y plano.
// Se omite si TEST_DATABASE_URL no esta definida. Solo corre contra bases
// cuyo nombre contenga "test" (nunca contra la base de desarrollo).
//
//   TEST_DATABASE_URL=postgresql://...:55432/controlapp_test?schema=public \
//     npx jest tests/integration/mcp-conjuntos.db.test.ts --runInBand
const URL = process.env.TEST_DATABASE_URL;
const seguro = !!URL && /test/i.test(URL.split("/").pop()?.split("?")[0] ?? "");
const suite = seguro ? describe : describe.skip;

jest.mock("../../src/db/prisma", () => {
  const { PrismaClient } = jest.requireActual("@prisma/client");
  return {
    prisma: new PrismaClient({
      datasourceUrl: process.env.TEST_DATABASE_URL || "postgresql://nadie@127.0.0.1:1/sin_test",
    }),
  };
});

import type { PrismaClient } from "@prisma/client";

import { crearConjunto, NuevoConjuntoMcpDTO, previsualizarCrearConjunto } from "../../src/aplicacion/conjuntos";
import { ejecutarGestionConjuntos, previsualizarGestionConjuntos } from "../../src/aplicacion/conjuntosLote";
import type { ContextoAccion } from "../../src/aplicacion/contexto";
import { liberarPlaza, listarPersonal, previsualizarLiberarPlaza } from "../../src/aplicacion/personal";
import { guardarPlanoConjunto } from "../../src/aplicacion/planoConjunto";
import { prisma as prismaCompartido } from "../../src/db/prisma";

const S = String(Date.now()).slice(-6);
const EMPRESA = `TEST-CJG-${S}`;
const GERENTE = `82${S}01`;
const OP_A = `82${S}11`;
const OP_B = `82${S}12`;
const NIT = `TCG-${S}`;
const correo = (quien: string) => `test-cjg-${S}-${quien}@controlapp.test`;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(128, 7)]);

suite("Conjuntos existentes por MCP (PostgreSQL real)", () => {
  const prisma = prismaCompartido as unknown as PrismaClient;
  const ctx: ContextoAccion = {
    actor: { id: GERENTE, rol: "gerente", nombre: "Gerente conjuntos" },
    empresaId: EMPRESA,
    canal: "MCP",
  };

  async function limpiar() {
    const delConjunto = { conjunto: { empresaId: EMPRESA } };
    const pasos: Array<() => Promise<unknown>> = [
      () => prisma.tarea.deleteMany({ where: delConjunto }),
      () => prisma.definicionTareaPreventiva.deleteMany({ where: delConjunto }),
      () => prisma.conjuntoNecesidadHorario.deleteMany({ where: { necesidad: delConjunto } }),
      () => prisma.conjuntoNecesidadOperario.deleteMany({ where: delConjunto }),
      () => prisma.conjuntoHorario.deleteMany({ where: delConjunto }),
      () => prisma.elemento.deleteMany({ where: { ubicacion: delConjunto, padreId: { not: null } } }),
      () => prisma.elemento.deleteMany({ where: { ubicacion: delConjunto } }),
      () => prisma.ubicacion.deleteMany({ where: delConjunto }),
      () => prisma.inventario.deleteMany({ where: delConjunto }),
      () => prisma.conjunto.deleteMany({ where: { empresaId: EMPRESA } }),
      () => prisma.perfilOperativoCategoria.deleteMany({ where: { perfil: { empresaId: EMPRESA } } }),
      () => prisma.perfilOperativo.deleteMany({ where: { empresaId: EMPRESA } }),
      () => prisma.categoriaTarea.deleteMany({ where: { empresaId: EMPRESA } }),
      () => prisma.operario.deleteMany({ where: { empresaId: EMPRESA } }),
      () => prisma.gerente.deleteMany({ where: { empresaId: EMPRESA } }),
      () => prisma.auditoriaEvento.deleteMany({ where: { empresaId: EMPRESA } }),
      () => prisma.notificacion.deleteMany({ where: { usuario: { correo: { startsWith: `test-cjg-${S}` } } } }),
      () => prisma.usuario.deleteMany({ where: { correo: { startsWith: `test-cjg-${S}` } } }),
      () => prisma.empresa.deleteMany({ where: { nit: EMPRESA } }),
    ];
    for (const paso of pasos) await paso().catch(() => undefined);
  }

  beforeAll(async () => {
    await limpiar();
    await prisma.empresa.create({ data: { nombre: "Empresa conjuntos", nit: EMPRESA } });
    const personas: Array<[string, string, string]> = [
      [GERENTE, "gerente", "Gerente conjuntos"],
      [OP_A, "operario", "Liz Johana González Ruiz"],
      [OP_B, "operario", "Pedro Gutiérrez"],
    ];
    for (const [id, rol, nombre] of personas) {
      await prisma.usuario.create({
        data: {
          id,
          nombre,
          correo: correo(id),
          contrasena: "x",
          rol,
          telefono: BigInt(3000000000),
          fechaNacimiento: new Date(1985, 0, 1),
        },
      });
    }
    await prisma.gerente.create({ data: { id: GERENTE, empresaId: EMPRESA } });
    for (const id of [OP_A, OP_B]) {
      await prisma.operario.create({
        data: {
          id,
          funciones: ["ASEO"],
          cursoSalvamentoAcuatico: false,
          cursoAlturas: false,
          examenIngreso: true,
          fechaIngreso: new Date("2025-01-01"),
          empresaId: EMPRESA,
        },
      });
    }
  }, 60_000);

  afterAll(async () => {
    await limpiar();
    await prisma.$disconnect();
  });

  it("crear conjunto usa ubicación → zonas → áreas", async () => {
    const dto = NuevoConjuntoMcpDTO.parse({
      nit: NIT,
      nombre: "Pasollano prueba",
      direccion: "Calle 1 # 2-3",
      correo: correo("conjunto"),
      servicios: ["ASEO"],
      horarios: [{ dia: "LUNES", horaApertura: "07:00", horaCierre: "15:00" }],
      ubicaciones: [{ nombre: "Torre 1", zonas: [{ nombre: "Hall", areas: ["Entrada", "Ascensores"] }] }],
    });
    const vista = await previsualizarCrearConjunto(prisma, ctx, dto);
    expect(vista.impacto).toMatchObject({ ubicaciones: 1, zonas: 1, areas: 2 });
    await crearConjunto(prisma, ctx, dto);
    const lugares = await prisma.elemento.findMany({
      where: { ubicacion: { conjuntoId: NIT } },
      select: { nombre: true, padre: { select: { nombre: true } } },
      orderBy: { id: "asc" },
    });
    expect(lugares).toEqual([
      { nombre: "Hall", padre: null },
      { nombre: "Entrada", padre: { nombre: "Hall" } },
      { nombre: "Ascensores", padre: { nombre: "Hall" } },
    ]);
    await expect(previsualizarCrearConjunto(prisma, ctx, dto)).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("previsualizar_gestionar_conjuntos"),
    });
  }, 60_000);

  const loteMontaje = () => [
    {
      accion: "editar_datos",
      conjuntoId: NIT,
      correo: correo("nuevo"),
      consignasEspeciales: ["Barrer, trapear y sacar basura"],
      fechaInicioContrato: "2026-12-01",
    },
    {
      accion: "fijar_horarios",
      conjuntoId: NIT,
      horarios: [
        { dia: "LUNES", horaApertura: "07:00", horaCierre: "15:40", descansoInicio: "12:00", descansoFin: "13:00" },
        { dia: "SABADO", horaApertura: "07:00", horaCierre: "12:00" },
      ],
    },
    { accion: "fijar_ubicacion_mapa", conjuntoId: NIT, latitud: 4.7110, longitud: -74.0721, radioAsistenciaMetros: 200 },
    {
      accion: "agregar_lugares",
      conjuntoId: NIT,
      ubicaciones: [
        { nombre: "torre 1", zonas: [{ nombre: "HALL", areas: ["entrada", "Buzones"] }] },
        {
          nombre: "Oficina de administración",
          zonas: [{ nombre: "Zonas internas", areas: ["Pisos, puertas, ventanas y mobiliario", "Baño"] }],
        },
      ],
    },
    { accion: "crear_plaza", alias: "p1", conjuntoId: NIT, etiqueta: "Aseo 1", roles: ["ASEO"], operarioId: OP_A },
    { accion: "vincular_operario", conjuntoId: NIT, operarioId: OP_B },
    {
      accion: "crear_preventivas",
      conjuntoId: NIT,
      preventivas: [
        {
          ubicacion: "Oficina de administración",
          zona: "Zonas internas",
          area: "Baño",
          descripcion: "Lavar el baño de la oficina",
          frecuencia: "SEMANAL",
          diasSemana: ["LUNES"],
          duracionMinutos: 30,
          prioridad: 2,
          activa: true,
          plazaIds: ["@p1"],
        },
      ],
    },
  ];

  it("la previsualización no deja nada escrito y su impacto se repite igual", async () => {
    const vista = await previsualizarGestionConjuntos(prisma, ctx, loteMontaje());
    expect(vista.impacto.total).toBe(7);
    expect(vista.impacto.acciones.map((a) => a.accion)).toEqual([
      "editar_datos",
      "fijar_horarios",
      "fijar_ubicacion_mapa",
      "agregar_lugares",
      "crear_plaza",
      "vincular_operario",
      "crear_preventivas",
    ]);
    const lugares = vista.impacto.acciones.find((a) => a.accion === "agregar_lugares")!.descripcion;
    expect(lugares).toContain("1 ubicación(es) (Oficina de administración)");
    expect(lugares).toContain("Torre 1 / Hall / Buzones");
    expect(lugares).not.toContain("Entrada");
    expect(vista.impacto.acciones[1].descripcion).toContain("12.67 h a la semana");

    expect(await prisma.ubicacion.count({ where: { conjuntoId: NIT } })).toBe(1);
    expect(await prisma.conjuntoNecesidadOperario.count({ where: { conjuntoId: NIT } })).toBe(0);
    expect(await prisma.definicionTareaPreventiva.count({ where: { conjuntoId: NIT } })).toBe(0);
    const conjunto = await prisma.conjunto.findUnique({ where: { nit: NIT }, select: { correo: true, latitud: true } });
    expect(conjunto).toEqual({ correo: correo("conjunto"), latitud: null });

    // Sin ids de lo que crea el mismo lote: la confirmación no se invalida sola.
    const otra = await previsualizarGestionConjuntos(prisma, ctx, loteMontaje());
    expect(otra.impacto).toEqual(vista.impacto);
  }, 120_000);

  it("confirmar aplica todo el lote", async () => {
    await ejecutarGestionConjuntos(prisma, ctx, loteMontaje());
    const conjunto = await prisma.conjunto.findUnique({
      where: { nit: NIT },
      select: {
        correo: true,
        consignasEspeciales: true,
        latitud: true,
        radioAsistenciaMetros: true,
        horarios: { select: { dia: true }, orderBy: { dia: "asc" } },
        operarios: { select: { id: true }, orderBy: { id: "asc" } },
        ubicaciones: { select: { nombre: true }, orderBy: { id: "asc" } },
      },
    });
    expect(conjunto).toMatchObject({
      correo: correo("nuevo"),
      consignasEspeciales: ["Barrer, trapear y sacar basura"],
      radioAsistenciaMetros: 200,
      operarios: [{ id: OP_A }, { id: OP_B }],
      ubicaciones: [{ nombre: "Torre 1" }, { nombre: "Oficina de administración" }],
    });
    expect(Number(conjunto?.latitud)).toBeCloseTo(4.711, 3);
    expect(conjunto?.horarios.map((h) => h.dia).sort()).toEqual(["LUNES", "SABADO"]);

    const plaza = await prisma.conjuntoNecesidadOperario.findFirstOrThrow({
      where: { conjuntoId: NIT, etiqueta: "Aseo 1" },
      select: { id: true, operarioId: true },
    });
    expect(plaza.operarioId).toBe(OP_A);
    const preventiva = await prisma.definicionTareaPreventiva.findFirstOrThrow({
      where: { conjuntoId: NIT, descripcion: "Lavar el baño de la oficina" },
      select: { necesidades: { select: { id: true } } },
    });
    expect(preventiva.necesidades).toEqual([{ id: plaza.id }]);
    expect(await prisma.auditoriaEvento.count({ where: { empresaId: EMPRESA, conjuntoId: NIT, modulo: "OPERACION" } })).toBeGreaterThanOrEqual(6);
  }, 120_000);

  it("si una acción falla no se aplica ninguna", async () => {
    await expect(
      ejecutarGestionConjuntos(prisma, ctx, [
        { accion: "editar_datos", conjuntoId: NIT, direccion: "Otra dirección 45" },
        { accion: "renombrar_lugar", conjuntoId: NIT, ubicacion: "Torre 1", zona: "No existe", nuevoNombre: "X" },
      ]),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("No existe") });
    const conjunto = await prisma.conjunto.findUnique({ where: { nit: NIT }, select: { direccion: true } });
    expect(conjunto?.direccion).toBe("Calle 1 # 2-3");
  }, 60_000);

  it("liberar plaza puede quitar al titular del conjunto", async () => {
    const plaza = await prisma.conjuntoNecesidadOperario.findFirstOrThrow({ where: { conjuntoId: NIT, etiqueta: "Aseo 1" } });
    const vista = await previsualizarLiberarPlaza(prisma, ctx, { conjuntoId: NIT, plazaId: plaza.id, desvincularDelConjunto: true });
    expect(vista.impacto).toMatchObject({ quitaDelConjunto: true, titularQueSale: "Liz Johana González Ruiz" });
    const hecho = await liberarPlaza(prisma, ctx, { conjuntoId: NIT, plazaId: plaza.id, desvincularDelConjunto: true });
    expect(hecho).toMatchObject({ liberada: true, quitadoDelConjunto: true });
    const despues = await prisma.conjunto.findUnique({
      where: { nit: NIT },
      select: { operarios: { select: { id: true } }, necesidades: { select: { operarioId: true } } },
    });
    expect(despues?.operarios).toEqual([{ id: OP_B }]);
    expect(despues?.necesidades).toEqual([{ operarioId: null }]);
  }, 60_000);

  it("desvincular deja vacantes sus plazas, y renombrar e inactivar", async () => {
    await ejecutarGestionConjuntos(prisma, ctx, [
      { accion: "asignar_plaza", conjuntoId: NIT, plazaId: (await prisma.conjuntoNecesidadOperario.findFirstOrThrow({ where: { conjuntoId: NIT } })).id, operarioId: OP_B, reemplazar: false },
    ]);
    const vista = await previsualizarGestionConjuntos(prisma, ctx, [
      { accion: "desvincular_operario", conjuntoId: NIT, operarioId: OP_B },
      { accion: "renombrar_lugar", conjuntoId: NIT, ubicacion: "Oficina de administración", zona: "Zonas internas", nuevoNombre: "Interior" },
      { accion: "inactivar_conjunto", conjuntoId: NIT, fechaFinContrato: "2026-12-31" },
    ]);
    expect(vista.impacto.acciones[0].descripcion).toContain('dejando vacante(s) "Aseo 1"');
    expect(vista.impacto.acciones[2].descripcion).toContain("fin de contrato el 2026-12-31");
    await ejecutarGestionConjuntos(prisma, ctx, [
      { accion: "desvincular_operario", conjuntoId: NIT, operarioId: OP_B },
      { accion: "renombrar_lugar", conjuntoId: NIT, ubicacion: "Oficina de administración", zona: "Zonas internas", nuevoNombre: "Interior" },
      { accion: "inactivar_conjunto", conjuntoId: NIT, fechaFinContrato: "2026-12-31" },
    ]);
    const conjunto = await prisma.conjunto.findUnique({
      where: { nit: NIT },
      select: { activo: true, fechaFinContrato: true, operarios: { select: { id: true } }, necesidades: { select: { operarioId: true } } },
    });
    expect(conjunto).toMatchObject({ activo: false, operarios: [], necesidades: [{ operarioId: null }] });
    expect(conjunto?.fechaFinContrato?.toISOString().slice(0, 10)).toBe("2026-12-31");
    expect(await prisma.elemento.count({ where: { ubicacion: { conjuntoId: NIT }, nombre: "Interior" } })).toBe(1);

    await ejecutarGestionConjuntos(prisma, ctx, [{ accion: "reactivar_conjunto", conjuntoId: NIT }]);
    expect((await prisma.conjunto.findUnique({ where: { nit: NIT }, select: { activo: true } }))?.activo).toBe(true);
  }, 120_000);

  it("busca personal sin tildes, por partes y por cédula exacta", async () => {
    const porNombre = await listarPersonal(prisma, ctx, { rol: "operario", texto: "liz gonzalez", incluirContacto: false });
    expect(porNombre.map((p) => [p.id, p.coincidencia])).toEqual([[OP_A, "completa"]]);
    const parcial = await listarPersonal(prisma, ctx, { rol: "operario", texto: "Liz Gutiérrez", incluirContacto: false });
    expect(parcial.map((p) => [p.id, p.coincidencia])).toEqual([
      [OP_A, "parcial"],
      [OP_B, "parcial"],
    ]);
    const porCedula = await listarPersonal(prisma, ctx, { rol: "operario", cedula: OP_B, incluirContacto: false });
    expect(porCedula.map((p) => p.nombre)).toEqual(["Pedro Gutiérrez"]);
    await expect(listarPersonal(prisma, ctx, { rol: "operario", cedula: "12-ab", incluirContacto: false })).rejects.toMatchObject({
      status: 400,
    });
  }, 60_000);

  it("guarda el plano del conjunto (solo imagen)", async () => {
    const hecho = await guardarPlanoConjunto(prisma, ctx, { conjuntoId: NIT, bytes: PNG, nombreArchivo: "plano pasollano" });
    expect(hecho).toMatchObject({ formato: "PNG", archivo: "plano pasollano.png", reemplazoUnPlanoAnterior: false });
    const conjunto = await prisma.conjunto.findUnique({
      where: { nit: NIT },
      select: { mapaConjuntoMimeType: true, mapaConjuntoBytes: true },
    });
    expect(conjunto?.mapaConjuntoMimeType).toBe("image/png");
    expect(Buffer.from(conjunto!.mapaConjuntoBytes!).equals(PNG)).toBe(true);
    await expect(
      guardarPlanoConjunto(prisma, ctx, { conjuntoId: NIT, bytes: Buffer.from("%PDF-1.4 x"), nombreArchivo: "plano.pdf" }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(guardarPlanoConjunto(prisma, ctx, { conjuntoId: "NO-EXISTE", bytes: PNG })).rejects.toMatchObject({ status: 404 });
  }, 60_000);
});
