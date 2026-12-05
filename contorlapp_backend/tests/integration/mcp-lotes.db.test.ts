// Operaciones masivas del MCP contra una base REAL de PostgreSQL: la
// previsualizacion no deja nada escrito, la confirmacion es todo o nada y
// los services de la app reutilizan la transaccion del lote.
// Se omite si TEST_DATABASE_URL no esta definida. Solo corre contra bases
// cuyo nombre contenga "test" (nunca contra controlapp_bd).
//
//   TEST_DATABASE_URL=postgresql://...:55432/controlapp_test?schema=public \
//     npx jest tests/integration/mcp-lotes.db.test.ts --runInBand
const URL = process.env.TEST_DATABASE_URL;
const seguro = !!URL && /test/i.test(URL.split("/").pop() ?? "");
const suite = seguro ? describe : describe.skip;

// Todo lo que use el cliente compartido (notificaciones, auditoria...) va a
// la base de prueba, nunca a DATABASE_URL.
jest.mock("../../src/db/prisma", () => {
  const { PrismaClient } = jest.requireActual("@prisma/client");
  return {
    prisma: new PrismaClient({
      datasourceUrl: process.env.TEST_DATABASE_URL || "postgresql://nadie@127.0.0.1:1/sin_test",
    }),
  };
});

import type { PrismaClient } from "@prisma/client";

import { cargarConjuntos, ConjuntoCompletoMcpDTO, previsualizarCargaConjuntos, type ConjuntoCompletoLote } from "../../src/aplicacion/cargaConjuntos";
import {
  crearCompromisos,
  previsualizarCrearCompromisos,
  previsualizarSeguimientoCompromisos,
  registrarSeguimientoCompromisos,
  SeguimientoCompromisoMcpDTO,
} from "../../src/aplicacion/compromisos";
import type { ContextoAccion } from "../../src/aplicacion/contexto";
import { crearCorrectivas, NuevaCorrectivaMcpDTO, previsualizarCrearCorrectivas } from "../../src/aplicacion/correctivas";
import {
  asignarAdministradores,
  crearAdministradores,
  crearSupervisores,
  listarAdministradores,
  NuevoAdministradorMcpDTO,
  previsualizarAsignarAdministradores,
  previsualizarCrearAdministradores,
} from "../../src/aplicacion/personalLote";
import { crearPreventivas, NuevaPreventivaMcpDTO, previsualizarCrearPreventivas } from "../../src/aplicacion/preventivas";
import { prisma as prismaCompartido } from "../../src/db/prisma";

const S = String(Date.now()).slice(-6);
const EMPRESA = `TEST-LOTE-${S}`;
const GERENTE = `81${S}01`;
const SUPERVISOR = `81${S}02`;
const OP_A = `81${S}11`;
const OP_B = `81${S}12`;
const NIT_1 = `TL1-${S}`;
const NIT_2 = `TL2-${S}`;
const correo = (quien: string) => `test-lote-${S}-${quien}@controlapp.test`;

suite("Operaciones masivas MCP (PostgreSQL real)", () => {
  const prisma = prismaCompartido as unknown as PrismaClient;
  const ctx: ContextoAccion = {
    actor: { id: GERENTE, rol: "gerente", nombre: "Gerente lote" },
    empresaId: EMPRESA,
    canal: "MCP",
  } as ContextoAccion;

  const operarioNuevo = (cedula: string, nombre: string) => ({
    cedula,
    nombre,
    correo: correo(cedula),
    telefono: "3001234567",
    fechaNacimiento: "1990-05-01",
    fechaIngreso: "2026-11-01",
    funciones: ["ASEO"],
  });

  function conjunto(nit: string, extra: Record<string, unknown> = {}): ConjuntoCompletoLote {
    const dto = ConjuntoCompletoMcpDTO.parse({
      nit,
      nombre: `Conjunto ${nit}`,
      direccion: "Calle 1 # 2-3",
      correo: correo(nit),
      servicios: ["ASEO", "PISCINA"],
      consignasEspeciales: ["Barrer, trapear y sacar basura"],
      ubicaciones: [
        { nombre: "Piscina", zonas: [{ nombre: "Borde", areas: ["Norte", "Sur"] }] },
        { nombre: "Torre 1", zonas: [{ nombre: "Hall", areas: ["Entrada"] }] },
      ],
      operariosNuevos: nit === NIT_1 ? [operarioNuevo(OP_A, "Ana Lote"), operarioNuevo(OP_B, "Beto Lote")] : [],
      preventivas: [
        {
          ubicacion: "Piscina",
          zona: "Borde",
          area: "Norte",
          descripcion: "Barrer el borde de la piscina",
          frecuencia: "SEMANAL",
          diasSemana: ["LUNES", "JUEVES"],
          duracionMinutos: 30,
          // En NIT_2, OP_A es un operario nuevo del conjunto anterior del lote.
          operarioCedulas: [OP_A],
          insumoPrincipal: { nombre: `Cloro ${S}`, unidad: "kg", consumoPorUnidad: 0.5 },
          maquinaria: [{ tipo: "SOPLADORA", cantidad: 1 }],
        },
      ],
      ...extra,
    });
    const { administradorRef, supervisorRef, operariosExistentesRefs, preventivas, ...resto } = dto;
    return {
      ...resto,
      administradorId: null,
      supervisorId: SUPERVISOR,
      operariosExistentesIds: [],
      preventivas: preventivas.map(({ operarioRefs, supervisorRef: _s, ...p }) => ({
        ...p,
        operariosExistentesIds: [],
        supervisorId: null,
      })),
    };
  }

  async function limpiar() {
    const conjuntos = { conjunto: { empresaId: EMPRESA } };
    const pasos: Array<() => Promise<unknown>> = [
      () => prisma.tarea.deleteMany({ where: conjuntos }),
      () => prisma.definicionTareaPreventiva.deleteMany({ where: conjuntos }),
      () => prisma.compromisoConjunto.deleteMany({ where: conjuntos }),
      () => prisma.conjuntoHorario.deleteMany({ where: conjuntos }),
      () => prisma.elemento.deleteMany({ where: { ubicacion: conjuntos, padreId: { not: null } } }),
      () => prisma.elemento.deleteMany({ where: { ubicacion: conjuntos } }),
      () => prisma.ubicacion.deleteMany({ where: conjuntos }),
      () => prisma.inventarioInsumo.deleteMany({ where: { inventario: conjuntos } }),
      () => prisma.inventario.deleteMany({ where: conjuntos }),
      () => prisma.conjunto.deleteMany({ where: { empresaId: EMPRESA } }),
      () => prisma.operario.deleteMany({ where: { empresaId: EMPRESA } }),
      () => prisma.administrador.deleteMany({ where: { usuario: { correo: { startsWith: `test-lote-${S}` } } } }),
      () => prisma.supervisor.deleteMany({ where: { empresaId: EMPRESA } }),
      () => prisma.gerente.deleteMany({ where: { empresaId: EMPRESA } }),
      () => prisma.notificacion.deleteMany({ where: { usuario: { correo: { startsWith: `test-lote-${S}` } } } }),
      () => prisma.usuario.deleteMany({ where: { correo: { startsWith: `test-lote-${S}` } } }),
      () => prisma.insumo.deleteMany({ where: { empresaId: EMPRESA } }),
      () => prisma.empresa.deleteMany({ where: { nit: EMPRESA } }),
    ];
    for (const paso of pasos) await paso().catch(() => undefined);
  }

  beforeAll(async () => {
    await limpiar();
    await prisma.empresa.create({ data: { nombre: "Empresa lotes", nit: EMPRESA } });
    for (const [id, rol] of [
      [GERENTE, "gerente"],
      [SUPERVISOR, "supervisor"],
    ] as const) {
      await prisma.usuario.create({
        data: {
          id,
          nombre: `${rol} lote`,
          correo: correo(rol),
          contrasena: "x",
          rol,
          telefono: BigInt(3000000000),
          fechaNacimiento: new Date(1985, 0, 1),
        },
      });
    }
    await prisma.gerente.create({ data: { id: GERENTE, empresaId: EMPRESA } });
    await prisma.supervisor.create({ data: { id: SUPERVISOR, empresaId: EMPRESA } });
    await prisma.insumo.create({
      data: { nombre: `Cloro ${S}`, unidad: "kg", categoria: "PISCINA", empresaId: EMPRESA, conjuntoId: "" },
    });
  }, 60_000);

  afterAll(async () => {
    await limpiar();
    await prisma.$disconnect();
  });

  it("la previsualizacion de la carga no deja nada escrito", async () => {
    const vista = await previsualizarCargaConjuntos(prisma, ctx, [conjunto(NIT_1)]);
    expect(vista.impacto).toEqual({
      conjuntos: [
        expect.objectContaining({
          nit: NIT_1,
          ubicaciones: 2,
          zonas: 2,
          areas: 3,
          operariosNuevos: ["Ana Lote", "Beto Lote"],
          preventivas: 1,
          definiciones: 2,
        }),
      ],
    });
    expect(await prisma.conjunto.count({ where: { empresaId: EMPRESA } })).toBe(0);
    expect(await prisma.usuario.count({ where: { id: { in: [OP_A, OP_B] } } })).toBe(0);
    // Mismo lote, mismo impacto: la confirmacion no se invalida sola.
    const otra = await previsualizarCargaConjuntos(prisma, ctx, [conjunto(NIT_1)]);
    expect(otra.impacto).toEqual(vista.impacto);
  }, 120_000);

  it("si un conjunto del lote falla no se crea ninguno", async () => {
    const malo = conjunto(NIT_2, {
      preventivas: [
        {
          ubicacion: "Sótano",
          zona: "Rampa",
          area: "Entrada",
          descripcion: "Lavar la rampa",
          frecuencia: "MENSUAL",
          diaMes: 5,
          duracionMinutos: 45,
        },
      ],
    });
    await expect(cargarConjuntos(prisma, ctx, [conjunto(NIT_1), malo])).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("Sótano / Rampa / Entrada"),
    });
    expect(await prisma.conjunto.count({ where: { empresaId: EMPRESA } })).toBe(0);
  }, 120_000);

  it("la carga crea conjuntos completos en una transaccion", async () => {
    const out = await cargarConjuntos(prisma, ctx, [conjunto(NIT_1), conjunto(NIT_2)]);
    expect(out.conjuntos).toEqual([
      { conjuntoId: NIT_1, nombre: `Conjunto ${NIT_1}`, preventivas: 1 },
      { conjuntoId: NIT_2, nombre: `Conjunto ${NIT_2}`, preventivas: 1 },
    ]);
    const creado = await prisma.conjunto.findUniqueOrThrow({
      where: { nit: NIT_1 },
      select: {
        consignasEspeciales: true,
        operarios: { select: { id: true } },
        ubicaciones: { select: { nombre: true, elementos: { select: { nombre: true, padreId: true } } } },
        horarios: { select: { dia: true } },
      },
    });
    expect(creado.consignasEspeciales).toEqual(["Barrer, trapear y sacar basura"]);
    expect(creado.operarios.map((o) => o.id).sort()).toEqual([OP_A, OP_B]);
    expect(creado.horarios).toHaveLength(6);
    const piscina = creado.ubicaciones.find((u) => u.nombre === "Piscina")!;
    expect(piscina.elementos.map((e) => e.nombre).sort()).toEqual(["Borde", "Norte", "Sur"]);
    const defs = await prisma.definicionTareaPreventiva.findMany({
      where: { conjuntoId: NIT_1 },
      select: { diaSemanaProgramado: true, insumoPrincipalId: true, supervisorId: true, operarios: { select: { id: true } } },
    });
    expect(defs.map((d) => d.diaSemanaProgramado).sort()).toEqual(["JUEVES", "LUNES"]);
    expect(defs.every((d) => d.insumoPrincipalId != null && d.supervisorId === SUPERVISOR)).toBe(true);
    expect(defs[0].operarios.map((o) => o.id)).toEqual([OP_A]);
    // El operario de NIT_1 trabaja tambien en NIT_2 (referencia en su preventiva).
    expect(await prisma.conjunto.count({ where: { nit: NIT_2, operarios: { some: { id: OP_A } } } })).toBe(1);
    const usuario = await prisma.usuario.findUniqueOrThrow({ where: { id: OP_A }, select: { contrasena: true, rol: true } });
    expect(usuario.rol).toBe("operario");
    expect(usuario.contrasena).not.toBe(OP_A);
    expect(usuario.contrasena.startsWith("$2")).toBe(true);
    expect(await prisma.auditoriaEvento.count({ where: { entidadId: OP_A, accion: "CREAR" } })).toBeGreaterThan(0);

    await expect(previsualizarCargaConjuntos(prisma, ctx, [conjunto(NIT_1)])).rejects.toThrow(
      "Ya existe un conjunto con ese NIT",
    );
  }, 180_000);

  it("preventivas en lote: simula, crea y rechaza duplicados", async () => {
    const fila = NuevaPreventivaMcpDTO.parse({
      conjuntoId: NIT_1,
      ubicacion: "torre 1",
      zona: "HALL",
      descripcion: "Trapear el hall",
      frecuencia: "SEMANAL",
      diasSemana: ["MARTES", "VIERNES"],
      duracionMinutos: 40,
    });
    const lote = [{ ...fila, operariosIds: [OP_B], plazaIds: [], supervisorId: SUPERVISOR }];
    const vista = await previsualizarCrearPreventivas(prisma, ctx, lote);
    expect(vista.resumen).toContain("1 preventiva");
    expect(await prisma.definicionTareaPreventiva.count({ where: { conjuntoId: NIT_1, descripcion: "Trapear el hall" } })).toBe(0);
    await crearPreventivas(prisma, ctx, lote);
    expect(await prisma.definicionTareaPreventiva.count({ where: { conjuntoId: NIT_1, descripcion: "Trapear el hall" } })).toBe(2);
    await expect(previsualizarCrearPreventivas(prisma, ctx, lote)).rejects.toMatchObject({ status: 400 });
  }, 120_000);

  it("correctivas en lote: los choques dentro del mismo lote cuentan", async () => {
    const base = {
      conjuntoId: NIT_1,
      ubicacion: "Piscina",
      zona: "Borde",
      area: "Sur",
      fecha: "2027-02-10",
      duracionMinutos: 60,
      operarioRefs: [],
    };
    const a = { ...NuevaCorrectivaMcpDTO.parse({ ...base, descripcion: "Cambiar baldosa", horaInicio: "08:00" }), operariosIds: [OP_A], supervisorId: SUPERVISOR };
    const b = { ...NuevaCorrectivaMcpDTO.parse({ ...base, descripcion: "Sellar junta", horaInicio: "08:30" }), operariosIds: [OP_A], supervisorId: SUPERVISOR };
    await expect(previsualizarCrearCorrectivas(prisma, ctx, [a, b])).rejects.toThrow(/fila 2 .*Choca con otra tarea/);
    expect(await prisma.tarea.count({ where: { conjuntoId: NIT_1, tipo: "CORRECTIVA" } })).toBe(0);

    const c = { ...b, horaInicio: "10:00" };
    const vista = await previsualizarCrearCorrectivas(prisma, ctx, [a, c]);
    expect(vista.impacto).toMatchObject({ correctivas: 2, operarios: 1 });
    await crearCorrectivas(prisma, ctx, [a, c]);
    const tareas = await prisma.tarea.findMany({
      where: { conjuntoId: NIT_1, tipo: "CORRECTIVA" },
      select: { fechaInicio: true, borrador: true, operarios: { select: { id: true } } },
      orderBy: { fechaInicio: "asc" },
    });
    expect(tareas.map((t) => t.fechaInicio.toISOString())).toEqual(["2027-02-10T13:00:00.000Z", "2027-02-10T15:00:00.000Z"]);
    expect(tareas.every((t) => !t.borrador && t.operarios[0]?.id === OP_A)).toBe(true);
  }, 120_000);

  it("compromisos: crea en lote, registra avances y cierra", async () => {
    const nuevos = [
      { conjuntoId: NIT_1, titulo: "Revisar bomba de la piscina" },
      { conjuntoId: NIT_2, titulo: "Pintar el hall" },
    ];
    await previsualizarCrearCompromisos(prisma, ctx, nuevos);
    expect(await prisma.compromisoConjunto.count({ where: { conjunto: { empresaId: EMPRESA } } })).toBe(0);
    const creados = await crearCompromisos(prisma, ctx, nuevos);
    expect(creados.compromisos).toBe(2);
    await expect(previsualizarCrearCompromisos(prisma, ctx, [nuevos[0]])).rejects.toThrow("mismo título");

    const [id1, id2] = creados.compromisoIds;
    const avances = [
      SeguimientoCompromisoMcpDTO.parse({ compromisoId: id1, observacion: "Se cambió el sello de la bomba" }),
      SeguimientoCompromisoMcpDTO.parse({ compromisoId: id2, estado: "EN_PROCESO", observacion: "Comprada la pintura" }),
    ];
    await previsualizarSeguimientoCompromisos(prisma, ctx, avances);
    const out = await registrarSeguimientoCompromisos(prisma, ctx, avances);
    expect(out).toEqual({ actualizados: 2, fallidos: [] });
    const estados = await prisma.compromisoConjunto.findMany({
      where: { id: { in: [id1, id2] } },
      select: { id: true, estado: true, completado: true, _count: { select: { actualizaciones: true } } },
      orderBy: { id: "asc" },
    });
    expect(estados).toEqual([
      { id: id1, estado: "CERRADO", completado: true, _count: { actualizaciones: 2 } },
      { id: id2, estado: "EN_PROCESO", completado: false, _count: { actualizaciones: 2 } },
    ]);
    await expect(previsualizarSeguimientoCompromisos(prisma, ctx, [avances[0]])).rejects.toThrow("Ya está cerrado");
  }, 120_000);

  it("administradores y supervisores en lote", async () => {
    const admin = NuevoAdministradorMcpDTO.parse({
      cedula: `81${S}21`,
      nombre: "Admin Lote",
      correo: correo("admin"),
      telefono: "3109876543",
      fechaNacimiento: "1980-03-03",
      conjuntoIds: [NIT_1, NIT_2],
    });
    await previsualizarCrearAdministradores(prisma, ctx, [admin]);
    expect(await prisma.usuario.count({ where: { id: admin.cedula } })).toBe(0);
    await crearAdministradores(prisma, ctx, [admin]);
    expect(
      await prisma.conjunto.count({ where: { nit: { in: [NIT_1, NIT_2] }, administradorId: admin.cedula } }),
    ).toBe(2);
    const listados = await listarAdministradores(prisma, ctx, {});
    expect(listados.map((a) => a.nombre)).toContain("Admin Lote");

    const segundo = NuevoAdministradorMcpDTO.parse({
      ...admin,
      cedula: `81${S}22`,
      nombre: "Admin Dos",
      correo: correo("admin2"),
      conjuntoIds: [NIT_2],
      reemplazar: true,
    });
    await crearAdministradores(prisma, ctx, [segundo]);
    expect((await prisma.conjunto.findUniqueOrThrow({ where: { nit: NIT_2 } })).administradorId).toBe(segundo.cedula);

    // Devolver NIT_2 al primero exige reemplazar.
    await expect(
      previsualizarAsignarAdministradores(prisma, ctx, [{ conjuntoId: NIT_2, administradorId: admin.cedula, reemplazar: false }]),
    ).rejects.toThrow("reemplazar: true");
    await asignarAdministradores(prisma, ctx, [{ conjuntoId: NIT_2, administradorId: admin.cedula, reemplazar: true }]);
    expect((await prisma.conjunto.findUniqueOrThrow({ where: { nit: NIT_2 } })).administradorId).toBe(admin.cedula);

    await crearSupervisores(prisma, ctx, [
      { cedula: `81${S}31`, nombre: "Sup Lote", correo: correo("sup2"), telefono: "3201112233", fechaNacimiento: "1988-08-08" },
    ]);
    expect(await prisma.supervisor.count({ where: { id: `81${S}31`, empresaId: EMPRESA } })).toBe(1);
  }, 120_000);
});
