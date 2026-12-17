// Cotizaciones/órdenes, Piscinas y hoja de vida por MCP contra una base REAL
// de PostgreSQL: la previsualización ejecuta los services de la app y no deja
// nada escrito (ni consecutivos), el impacto es el mismo al repetirla, los
// alias encadenan acciones del lote y confirmar es todo o nada.
// Se omite si TEST_DATABASE_URL no está definida. Solo corre contra bases
// cuyo nombre contenga "test" (nunca contra controlapp_bd).
//
//   TEST_DATABASE_URL=postgresql://...:55432/controlapp_test?schema=public \
//     npx jest tests/integration/mcp-modulos.db.test.ts --runInBand
const URL = process.env.TEST_DATABASE_URL;
const seguro = !!URL && /test/i.test(URL.split("/").pop() ?? "");
const suite = seguro ? describe : describe.skip;

jest.mock("../../src/db/prisma", () => {
  const { PrismaClient } = jest.requireActual("@prisma/client");
  return {
    prisma: new PrismaClient({
      datasourceUrl: process.env.TEST_DATABASE_URL || "postgresql://nadie@127.0.0.1:1/sin_test",
    }),
  };
});
jest.mock("../../src/utils/archivosModulo", () => ({ subirArchivosModulo: jest.fn().mockResolvedValue([]) }));

import { randomBytes } from "crypto";
import type { PrismaClient } from "@prisma/client";

import { consultarComercial, ejecutarComercial, previsualizarComercial } from "../../src/aplicacion/comercial";
import type { ContextoAccion } from "../../src/aplicacion/contexto";
import { aplicarHojaVida, previsualizarHojaVida, type FilaHojaVida } from "../../src/aplicacion/hojaVida";
import { consultarPiscinas, ejecutarPiscinas, previsualizarPiscinas } from "../../src/aplicacion/piscinas";
import { prisma as prismaCompartido } from "../../src/db/prisma";
import { minimizarSalida } from "../../src/mcp/minimizar";
import { Referencias } from "../../src/mcp/referencias";

const S = String(Date.now()).slice(-6);
const EMPRESA = `TEST-MOD-${S}`;
const GERENTE = `82${S}01`;
const OPERARIO = `82${S}11`;
const NUEVO = `82${S}12`;
const CONJUNTO = `TM-${S}`;
const correo = (quien: string) => `test-mod-${S}-${quien}@controlapp.test`;
const anio = new Date().getFullYear();

suite("MCP de módulos (PostgreSQL real)", () => {
  const prisma = prismaCompartido as unknown as PrismaClient;
  const ctx: ContextoAccion = {
    actor: { id: GERENTE, rol: "gerente", nombre: "Gerente módulos" },
    empresaId: EMPRESA,
    canal: "MCP",
  } as ContextoAccion;
  let insumoId = 0;
  let tratamientoId = 0;
  let cotizacionId = 0;
  let piscinaId = 0;
  let phId = 0;

  async function limpiar() {
    const empresa = { empresaId: EMPRESA };
    const conjuntos = { conjunto: empresa };
    const pasos: Array<() => Promise<unknown>> = [
      () => prisma.solicitudFacturacion.deleteMany({ where: empresa }),
      () => prisma.ordenServicio.deleteMany({ where: empresa }),
      () => prisma.tarea.deleteMany({ where: conjuntos }),
      () => prisma.definicionTareaPreventiva.deleteMany({ where: conjuntos }),
      () => prisma.cotizacion.deleteMany({ where: empresa }),
      () => prisma.solicitudCotizacion.deleteMany({ where: empresa }),
      () => prisma.clienteComercial.deleteMany({ where: empresa }),
      () => prisma.conceptoCatalogo.deleteMany({ where: empresa }),
      () => prisma.tratamientoTributario.deleteMany({ where: empresa }),
      () => prisma.lineaNegocio.deleteMany({ where: empresa }),
      () => prisma.consecutivoDocumento.deleteMany({ where: empresa }),
      () => prisma.piscina.deleteMany({ where: empresa }),
      () => prisma.formulaDosificacion.deleteMany({ where: { producto: empresa } }),
      () => prisma.incompatibilidadQuimica.deleteMany({ where: { producto: empresa } }),
      () => prisma.productoQuimico.deleteMany({ where: empresa }),
      () => prisma.rangoParametroVersion.deleteMany({ where: { parametro: empresa } }),
      () => prisma.parametroAgua.deleteMany({ where: empresa }),
      () => prisma.consumoInsumo.deleteMany({ where: { insumo: empresa } }),
      () => prisma.inventarioInsumo.deleteMany({ where: { insumo: empresa } }),
      () => prisma.inventario.deleteMany({ where: conjuntos }),
      () => prisma.elemento.deleteMany({ where: { ubicacion: conjuntos, padreId: { not: null } } }),
      () => prisma.elemento.deleteMany({ where: { ubicacion: conjuntos } }),
      () => prisma.ubicacion.deleteMany({ where: conjuntos }),
      () => prisma.insumo.deleteMany({ where: empresa }),
      () => prisma.conjunto.deleteMany({ where: empresa }),
      () => prisma.operario.deleteMany({ where: empresa }),
      () => prisma.gerente.deleteMany({ where: empresa }),
      () => prisma.notificacion.deleteMany({ where: { usuario: { correo: { startsWith: `test-mod-${S}` } } } }),
      () => prisma.usuario.deleteMany({ where: { correo: { startsWith: `test-mod-${S}` } } }),
      () => prisma.auditoriaEvento.deleteMany({ where: empresa }),
      () => prisma.empresa.deleteMany({ where: { nit: EMPRESA } }),
    ];
    for (const paso of pasos) await paso().catch(() => undefined);
  }

  beforeAll(async () => {
    await limpiar();
    await prisma.empresa.create({ data: { nombre: "Empresa módulos", nit: EMPRESA } });
    await prisma.conjunto.create({
      data: { nit: CONJUNTO, nombre: "Conjunto Módulos", direccion: "Calle 3", correo: correo("conjunto"), empresaId: EMPRESA, tipoServicio: ["PISCINA"] },
    });
    for (const [id, rol] of [
      [GERENTE, "gerente"],
      [OPERARIO, "operario"],
    ] as const) {
      await prisma.usuario.create({
        data: { id, nombre: `${rol} módulos`, correo: correo(rol), contrasena: "x", rol, telefono: BigInt(3000000000), fechaNacimiento: new Date(1988, 0, 1) },
      });
    }
    await prisma.gerente.create({ data: { id: GERENTE, empresaId: EMPRESA } });
    await prisma.operario.create({
      data: {
        id: OPERARIO,
        funciones: ["PISCINERO", "TODERO"],
        cursoSalvamentoAcuatico: false,
        cursoAlturas: false,
        examenIngreso: true,
        fechaIngreso: new Date("2025-01-01"),
        empresaId: EMPRESA,
        conjuntos: { connect: { nit: CONJUNTO } },
      },
    });
    const inventario = await prisma.inventario.create({ data: { conjuntoId: CONJUNTO } });
    const insumo = await prisma.insumo.create({ data: { nombre: `Incrementador pH ${S}`, unidad: "kg", categoria: "PISCINA", empresaId: EMPRESA } });
    insumoId = insumo.id;
    await prisma.inventarioInsumo.create({ data: { inventarioId: inventario.id, insumoId, cantidad: 50 } });
  }, 60_000);

  afterAll(async () => {
    await limpiar();
    await prisma.$disconnect();
  });

  /* ------------------------------- Comercial ------------------------------- */

  it("configura el módulo comercial en un lote con alias; la previsualización no escribe", async () => {
    // Las líneas base se crean al consultarlas la primera vez (como en la app).
    const lineas = (await consultarComercial(prisma, ctx, { que: "lineas" })) as Array<{ codigo: string }>;
    expect(lineas.map((l) => l.codigo)).toEqual(["CH", "CI", "CS"]);

    const acciones = [
      {
        accion: "crear_tratamiento",
        alias: "t",
        codigo: "SERV_AIU",
        nombre: "Servicio con AIU",
        modoAiu: "ADICIONADO",
        administracionPct: 10,
        imprevistosPct: 0,
        utilidadPct: 0,
        baseIva: "AIU",
        tarifaIvaPct: 19,
      },
      { accion: "crear_concepto", codigo: "CERR", nombre: "Instalación de cerradura", unidad: "UND", precioReferencia: 125878, lineaCodigo: "CI", tratamientoId: "@t" },
      { accion: "validar_tratamiento", tratamientoId: "@t", nota: "Validado por contabilidad (prueba)" },
    ];
    const vista = await previsualizarComercial(prisma, ctx, "configuracion", acciones);
    expect(vista.impacto.acciones.map((a) => a.descripcion)).toEqual([
      expect.stringContaining('Crear el tratamiento SERV_AIU "Servicio con AIU"'),
      expect.stringContaining("Crear el concepto CERR"),
      expect.stringContaining("Validar por contabilidad el tratamiento SERV_AIU"),
    ]);
    expect(await prisma.tratamientoTributario.count({ where: { empresaId: EMPRESA } })).toBe(0);
    expect((await previsualizarComercial(prisma, ctx, "configuracion", acciones)).impacto).toEqual(vista.impacto);

    const hecho = await ejecutarComercial(prisma, ctx, "configuracion", acciones);
    tratamientoId = Number(hecho.resultados[0].id);
    const tratamiento = await prisma.tratamientoTributario.findUniqueOrThrow({ where: { id: tratamientoId } });
    expect(tratamiento.validadoEn).not.toBeNull();
    const concepto = await prisma.conceptoCatalogo.findFirstOrThrow({ where: { empresaId: EMPRESA, codigo: "CERR" } });
    expect(concepto.tratamientoId).toBe(tratamientoId);
  }, 120_000);

  it("crea, emite y aprueba una cotización en un lote; la previsualización no gasta el consecutivo", async () => {
    const acciones = [
      {
        accion: "crear_cotizacion",
        alias: "c",
        lineaCodigo: "CI",
        conjuntoId: CONJUNTO,
        titulo: "Instalación de cerradura",
        alcance: "Retiro de la cerradura existente e instalación de la nueva.",
        items: [{ descripcion: "Suministro e instalación de cerradura", unidad: "UND", cantidad: 1, precioUnitario: 125878, descuento: 0, tratamientoId }],
      },
      { accion: "emitir_cotizacion", cotizacionId: "@c" },
      { accion: "registrar_envio", cotizacionId: "@c", canal: "CORREO", destinatario: "Administración" },
      { accion: "registrar_decision", cotizacionId: "@c", decision: "APROBADA", nombre: "Administradora", medio: "Correo", confirmacion: true },
    ];
    const vista = await previsualizarComercial(prisma, ctx, "cotizaciones", acciones);
    const [crear, emitir] = vista.impacto.acciones.map((a) => a.descripcion);
    expect(crear).toMatch(/total \$\s?140\.858/);
    expect(emitir).toMatch(/Emitir CI-COT-\d{4}-0001/);
    expect(await prisma.cotizacion.count({ where: { empresaId: EMPRESA } })).toBe(0);
    expect((await previsualizarComercial(prisma, ctx, "cotizaciones", acciones)).impacto).toEqual(vista.impacto);

    const hecho = await ejecutarComercial(prisma, ctx, "cotizaciones", acciones);
    cotizacionId = Number(hecho.resultados[0].id);
    expect(hecho.resultados[0]).toMatchObject({ codigo: `CI-COT-${anio}-0001`, total: "140858" });
    const cotizacion = await prisma.cotizacion.findUniqueOrThrow({ where: { id: cotizacionId } });
    expect(cotizacion.estado).toBe("APROBADA");
  }, 120_000);

  it("si una acción falla no queda nada del lote y se dice cuál fue", async () => {
    const antes = await prisma.cotizacion.count({ where: { empresaId: EMPRESA } });
    await expect(
      ejecutarComercial(prisma, ctx, "cotizaciones", [
        {
          accion: "crear_cotizacion",
          alias: "c2",
          lineaCodigo: "CI",
          conjuntoId: CONJUNTO,
          titulo: "Otra",
          items: [{ descripcion: "X", unidad: "UND", cantidad: 1, precioUnitario: 1000, descuento: 0, tratamientoId }],
        },
        // En borrador no se puede registrar la respuesta del cliente.
        { accion: "registrar_decision", cotizacionId: "@c2", decision: "APROBADA", nombre: "Administradora", medio: "Correo", confirmacion: true },
      ]),
    ).rejects.toMatchObject({ message: expect.stringContaining("fila 2") });
    expect(await prisma.cotizacion.count({ where: { empresaId: EMPRESA } })).toBe(antes);
  }, 120_000);

  it("crea, programa y emite la orden de servicio en un lote (crea las tareas)", async () => {
    const inicio = new Date(Date.now() + 2 * 24 * 3600_000);
    inicio.setUTCHours(13, 0, 0, 0);
    const mitad = new Date(inicio.getTime() + 3600_000);
    const fin = new Date(inicio.getTime() + 2 * 3600_000);
    const acciones = [
      { accion: "crear_orden", alias: "o", cotizacionId },
      {
        accion: "programar_orden",
        ordenId: "@o",
        fechaInicio: inicio.toISOString(),
        fechaFin: fin.toISOString(),
        operariosIds: [OPERARIO],
        actividades: [
          { descripcion: "Retirar cerradura existente", fechaInicio: inicio.toISOString(), fechaFin: mitad.toISOString(), duracionMinutos: 60 },
          { descripcion: "Instalar cerradura nueva", fechaInicio: mitad.toISOString(), fechaFin: fin.toISOString(), duracionMinutos: 60 },
        ],
      },
      { accion: "emitir_orden", ordenId: "@o" },
    ];
    const vista = await previsualizarComercial(prisma, ctx, "ordenes", acciones);
    expect(vista.impacto.acciones[1].descripcion).toContain("1 trabajador(es), 2 actividad(es)");
    expect(await prisma.ordenServicio.count({ where: { empresaId: EMPRESA } })).toBe(0);

    const hecho = await ejecutarComercial(prisma, ctx, "ordenes", acciones);
    const ordenId = Number(hecho.resultados[0].id);
    expect(hecho.conjuntos).toEqual([CONJUNTO]);
    expect(await prisma.tarea.count({ where: { origenTipo: "ORDEN_SERVICIO", origenId: ordenId } })).toBe(2);
  }, 120_000);

  it("la consulta sale minimizada: sin ids de personas y con el texto marcado", async () => {
    const refs = new Referencias(randomBytes(32), "conexion-db");
    const vista = minimizarSalida(await consultarComercial(prisma, ctx, { que: "cotizacion", id: cotizacionId }), refs);
    const texto = JSON.stringify(vista);
    expect(texto).not.toContain(GERENTE);
    expect(texto).toContain("textoLibre_alcance");
    expect(texto).not.toMatch(/"costos"|rentabilidad/);
    const guia = (await consultarComercial(prisma, ctx, { que: "guia" })) as { estado: Record<string, number> };
    expect(guia.estado).toMatchObject({ tratamientosSinValidar: 0, conceptosActivos: 1, aprobadasSinOrden: 0 });
    await expect(consultarComercial(prisma, ctx, { que: "costos_insumos" })).rejects.toMatchObject({ status: 403 });
  }, 60_000);

  /* -------------------------------- Piscinas -------------------------------- */

  it("configura el catálogo químico y una piscina en un lote; la previsualización no escribe", async () => {
    const acciones = [
      { accion: "crear_parametro", alias: "ph", codigo: "PH", nombre: "pH", unidad: "pH", decimales: 2, orden: 1 },
      { accion: "nueva_version_rango", parametroId: "@ph", minimo: 7.2, maximo: 7.8, objetivo: 7.4, criticoMinimo: 6.8, criticoMaximo: 8.2, fuente: "Protocolo de prueba" },
      { accion: "crear_producto", alias: "prod", insumoId, categoria: "INCREMENTADOR_PH", epp: ["Guantes"] },
      { accion: "validar_producto", productoId: "@prod" },
      {
        accion: "crear_formula",
        alias: "f",
        productoId: "@prod",
        parametroId: "@ph",
        direccion: "SUBIR",
        dosisReferencia: 100,
        unidadDosis: "g",
        volumenReferenciaM3: 10,
        cambioReferencia: 0.1,
        fuente: "Ficha técnica de prueba",
      },
      { accion: "validar_formula", formulaId: "@f" },
      {
        accion: "crear_piscina",
        alias: "p",
        conjuntoId: CONJUNTO,
        lugar: { ubicacion: "Zonas comunes", zona: "Piscina" },
        nombre: "Piscina adultos",
        tipo: "PISCINA",
        forma: "RECTANGULAR",
        largoM: 10,
        anchoM: 5,
        profundidadPromedioM: 1,
        operariosIds: [OPERARIO],
      },
      { accion: "confirmar_volumen", piscinaId: "@p", volumenM3: 50, nota: "Medido en sitio" },
      { accion: "configurar_parametros", piscinaId: "@p", items: [{ parametroId: "@ph", frecuenciaHoras: 24 }] },
    ];
    const vista = await previsualizarPiscinas(prisma, ctx, "configuracion", acciones);
    expect(vista.impacto.acciones).toHaveLength(9);
    expect(vista.impacto.acciones[5].descripcion).toBe(`Validar la fórmula de Incrementador pH ${S} para subir PH (versión 1): el sistema calculará dosis con ella.`);
    expect(vista.impacto.acciones[6].descripcion).toContain("volumen estimado 50 m³");
    expect(vista.impacto.acciones[8].descripcion).toContain("PH cada 24 h");
    expect(await prisma.parametroAgua.count({ where: { empresaId: EMPRESA } })).toBe(0);
    expect(await prisma.piscina.count({ where: { empresaId: EMPRESA } })).toBe(0);
    expect((await previsualizarPiscinas(prisma, ctx, "configuracion", acciones)).impacto).toEqual(vista.impacto);

    const hecho = await ejecutarPiscinas(prisma, ctx, "configuracion", acciones);
    phId = Number(hecho.resultados[0].id);
    piscinaId = Number(hecho.resultados[6].id);
    const piscina = await prisma.piscina.findUniqueOrThrow({ where: { id: piscinaId } });
    expect(piscina.volumenConfirmadoM3?.toString()).toBe("50");
    expect(await prisma.formulaDosificacion.count({ where: { producto: { empresaId: EMPRESA }, estado: "VALIDADA" } })).toBe(1);
    const guia = (await consultarPiscinas(prisma, ctx, { que: "guia" })) as { estado: Record<string, number> };
    expect(guia.estado).toMatchObject({ parametrosSinRango: 0, productosSinValidar: 0, formulasValidadas: 1, piscinasSinVolumenConfirmado: 0, piscinasSinParametros: 0 });
  }, 120_000);

  it("una medición fuera de rango en lote abre la alerta y autoriza la dosis con la fórmula", async () => {
    const acciones = [{ accion: "registrar_medicion", piscinaId, resultados: [{ parametroId: phId, estadoDato: "MEDIDO", valor: 7.0 }] }];
    const vista = await previsualizarPiscinas(prisma, ctx, "operacion", acciones);
    expect(vista.impacto.acciones[0].descripcion).toContain("PH 7");
    expect(await prisma.medicionPiscina.count({ where: { piscinaId } })).toBe(0);

    await ejecutarPiscinas(prisma, ctx, "operacion", acciones);
    const alerta = await prisma.alertaPiscina.findFirstOrThrow({ where: { piscinaId } });
    const tratamiento = await prisma.tratamientoPiscina.findFirstOrThrow({ where: { piscinaId } });
    expect(alerta.estado).not.toBe("RESUELTA");
    // 100 g × (50/10) × (0,4/0,1) = 2 000 g
    expect(tratamiento.estado).toBe("AUTORIZADO");
    expect(tratamiento.cantidadAutorizada?.toString()).toBe("2000");
    const refs = new Referencias(randomBytes(32), "conexion-db");
    const ficha = JSON.stringify(minimizarSalida(await consultarPiscinas(prisma, ctx, { que: "piscina", piscinaId }), refs));
    expect(ficha).not.toContain(OPERARIO);
  }, 120_000);

  it("completa en un lote las tomas de parámetros que faltan en tareas marcadas", async () => {
    const piscina = await prisma.piscina.findUniqueOrThrow({ where: { id: piscinaId }, select: { elementoId: true, elemento: { select: { ubicacionId: true } } } });
    const hora = (diasAtras: number, h: number) => {
      const d = new Date(Date.now() - diasAtras * 86_400_000);
      d.setUTCHours(h + 5, 0, 0, 0);
      return d;
    };
    const tarea = (descripcion: string, diasAtras: number, estado: "COMPLETADA" | "ASIGNADA", definicionId?: number) =>
      prisma.tarea.create({
        data: {
          descripcion,
          fechaInicio: hora(diasAtras, 8),
          fechaFin: hora(diasAtras, 9),
          duracionMinutos: 60,
          tipo: "PREVENTIVA",
          estado,
          borrador: false,
          requiereTomaParametros: definicionId ? false : true,
          definicionId: definicionId ?? null,
          conjuntoId: CONJUNTO,
          ubicacionId: piscina.elemento.ubicacionId,
          elementoId: piscina.elementoId,
          periodoAnio: anio,
          periodoMes: new Date().getMonth() + 1,
          operarios: { connect: { id: OPERARIO } },
        },
      });
    const cerradas = [await tarea("Toma de parámetros", 3, "COMPLETADA"), await tarea("Toma de parámetros", 2, "COMPLETADA")];
    const abierta = await tarea("Toma de parámetros", 1, "ASIGNADA");

    const pendientes = (await consultarPiscinas(prisma, ctx, { que: "tomas_pendientes", conjuntoId: CONJUNTO })) as unknown as {
      total: number;
      pendientes: Array<{ tareaId: number; motivo: string }>;
      parametrosPorPiscina: Array<{ piscinaId: number; parametros: Array<{ codigo: string }> }>;
    };
    expect(pendientes.total).toBe(3);
    expect(pendientes.pendientes.find((p) => p.tareaId === abierta.id)?.motivo).toBe("VENCIDA_SIN_CERRAR");
    expect(pendientes.parametrosPorPiscina).toEqual([expect.objectContaining({ piscinaId, parametros: [expect.objectContaining({ codigo: "PH" })] })]);

    const acciones = [...cerradas, abierta].map((t, i) => ({
      accion: "registrar_toma_parametros",
      tareaId: t.id,
      piscinaId,
      fechaHora: new Date(t.fechaInicio.getTime() + 20 * 60_000).toISOString(),
      medidaPorId: OPERARIO,
      motivoTardia: "Planilla en papel del fin de semana",
      resultados: [{ parametroId: phId, estadoDato: "MEDIDO", valor: 7.4 + i / 10 }],
      operacion: { banistas: 10 + i, retrolavado: i === 0 },
      // Solo la tarea que sigue abierta: sus químicos salen del inventario al cerrarla.
      ...(t.id === abierta.id ? { insumosUsados: [{ insumoId, cantidad: 1.5 }] } : {}),
    }));
    const existencias = async () =>
      (await prisma.inventarioInsumo.findFirstOrThrow({ where: { insumoId, inventario: { conjuntoId: CONJUNTO } } })).cantidad.toNumber();
    const antes = await existencias();
    // En una tarea ya cerrada los químicos van en su cierre; y nunca más de lo que hay.
    await expect(
      previsualizarPiscinas(prisma, ctx, "operacion", [{ ...acciones[0], insumosUsados: [{ insumoId, cantidad: 1 }] }]),
    ).rejects.toThrow(/al cerrar la tarea/);
    await expect(
      previsualizarPiscinas(prisma, ctx, "operacion", [{ ...acciones[2], insumosUsados: [{ insumoId, cantidad: antes + 1 }] }]),
    ).rejects.toThrow(/No alcanza/);
    const vista = await previsualizarPiscinas(prisma, ctx, "operacion", acciones);
    expect(vista.impacto.acciones).toHaveLength(3);
    expect(vista.impacto.acciones[0].descripcion).toContain("Registrar después la toma de \"Piscina adultos\"");
    expect(vista.impacto.acciones[0].descripcion).toContain("PH 7.4, con bitácora del día");
    expect(vista.impacto.acciones[0].descripcion).not.toContain("cierra la tarea");
    expect(vista.impacto.acciones[2].descripcion).toContain("cierra la tarea como completada y descuenta del inventario 1.5 kg de Incrementador pH");
    expect(await existencias()).toBe(antes);
    expect(await prisma.medicionPiscina.count({ where: { tareaId: { in: [...cerradas, abierta].map((t) => t.id) } } })).toBe(0);
    expect((await prisma.tarea.findUniqueOrThrow({ where: { id: abierta.id } })).estado).toBe("ASIGNADA");
    expect((await previsualizarPiscinas(prisma, ctx, "operacion", acciones)).impacto).toEqual(vista.impacto);

    await ejecutarPiscinas(prisma, ctx, "operacion", acciones);
    const tomas = await prisma.medicionPiscina.findMany({
      where: { tareaId: { in: [...cerradas, abierta].map((t) => t.id) } },
      select: { tardia: true, medidaPorId: true, motivoTardia: true, operacion: { select: { banistas: true } } },
    });
    expect(tomas).toHaveLength(3);
    expect(tomas.every((t) => t.tardia && t.medidaPorId === OPERARIO && t.motivoTardia?.includes("Planilla"))).toBe(true);
    expect(tomas.map((t) => t.operacion?.banistas).sort()).toEqual([10, 11, 12]);
    expect(await existencias()).toBeCloseTo(antes - 1.5, 4);
    const salida = await prisma.consumoInsumo.findFirstOrThrow({ where: { tareaId: abierta.id } });
    expect(salida).toMatchObject({ tipo: "SALIDA", insumoId });
    expect(salida.cantidad.toNumber()).toBe(1.5);
    expect((await prisma.tarea.findUniqueOrThrow({ where: { id: abierta.id } })).estado).not.toBe("ASIGNADA");
    expect(((await consultarPiscinas(prisma, ctx, { que: "tomas_pendientes", conjuntoId: CONJUNTO })) as unknown as { total: number }).total).toBe(0);

    // Repetir la misma toma de una tarea no la duplica: el lote entero falla y no escribe.
    await expect(previsualizarPiscinas(prisma, ctx, "operacion", [acciones[0]])).rejects.toThrow(/ya tiene la toma/);

    // El check en una preventiva que ya existe llega a sus tareas abiertas.
    const hechoPrev = await ejecutarPiscinas(prisma, ctx, "configuracion", [
      { accion: "crear_preventivas", piscinaId, actividades: [{ descripcion: "Limpieza de canastillas", frecuencia: "SEMANAL", diaSemanaProgramado: "LUNES", duracionMinutos: 30 }] },
    ]);
    expect(hechoPrev.resultados).toHaveLength(1);
    const def = await prisma.definicionTareaPreventiva.findFirstOrThrow({ where: { conjuntoId: CONJUNTO, descripcion: { startsWith: "Limpieza de canastillas" } } });
    expect(def.requiereTomaParametros).toBe(false);
    const deLaDefinicion = await tarea("Limpieza de canastillas", -1, "ASIGNADA", def.id);
    expect(deLaDefinicion.requiereTomaParametros).toBe(false);
    const marcar = [{ accion: "marcar_toma_preventiva", preventivaId: def.id, requiereTomaParametros: true }];
    expect((await previsualizarPiscinas(prisma, ctx, "configuracion", marcar)).impacto.acciones[0].descripcion).toBe(
      "Pedir la toma de parámetros al cerrar \"Limpieza de canastillas — Piscina adultos\" (Conjunto Módulos) y sus tareas abiertas.",
    );
    await ejecutarPiscinas(prisma, ctx, "configuracion", marcar);
    expect((await prisma.definicionTareaPreventiva.findUniqueOrThrow({ where: { id: def.id } })).requiereTomaParametros).toBe(true);
    expect((await prisma.tarea.findUniqueOrThrow({ where: { id: deLaDefinicion.id } })).requiereTomaParametros).toBe(true);
  }, 180_000);

  /* ------------------------------ Hoja de vida ------------------------------ */

  it("crea y actualiza hojas de vida en un lote sin mostrar valores; la previsualización no escribe", async () => {
    const filas = [
      {
        accion: "crear",
        cedula: NUEVO,
        nombre: "Nuevo Hoja Vida",
        correo: correo("nuevo"),
        telefono: "3001234567",
        fechaNacimiento: "1995-03-04",
        fechaIngreso: "2026-12-01",
        funciones: ["ASEO"],
        conjuntoId: CONJUNTO,
        eps: "SURA",
        arl: "POSITIVA",
        tallaCamisa: "M",
        contactoEmergenciaNombre: "Marta Pérez",
        contactoEmergenciaTelefono: "3109876543",
      },
      {
        accion: "actualizar",
        cedula: OPERARIO,
        eps: "COMPENSAR",
        tipoContrato: "TERMINO_FIJO",
        tallaCamisa: "L",
        cursoAlturas: true,
        fechaUltimasVacaciones: "2026-06-15",
      },
    ] as FilaHojaVida[];
    const vista = await previsualizarHojaVida(prisma, ctx, filas);
    const texto = JSON.stringify(vista);
    for (const valor of ["SURA", "POSITIVA", "COMPENSAR", "Marta", "3109876543", NUEVO, OPERARIO]) expect(texto).not.toContain(valor);
    expect(vista.impacto.filas[0].descripcion).toMatch(/EPS, ARL, .*talla de camisa/);
    expect(vista.impacto.filas[1].descripcion).toContain("curso de alturas");
    expect(await prisma.usuario.count({ where: { id: NUEVO } })).toBe(0);
    expect((await prisma.usuario.findUniqueOrThrow({ where: { id: OPERARIO } })).eps).toBeNull();

    const hecho = await aplicarHojaVida(prisma, ctx, filas);
    expect(hecho.personas.map((p) => p.accion)).toEqual(["creado", "actualizado"]);
    const nuevo = await prisma.usuario.findUniqueOrThrow({ where: { id: NUEVO }, include: { operario: { include: { conjuntos: true } } } });
    expect(nuevo).toMatchObject({ eps: "SURA", arl: "POSITIVA", tallaCamisa: "M", contactoEmergenciaTelefono: "3109876543" });
    expect(nuevo.operario?.conjuntos.map((c) => c.nit)).toEqual([CONJUNTO]);
    const existente = await prisma.usuario.findUniqueOrThrow({ where: { id: OPERARIO }, include: { operario: true } });
    expect(existente).toMatchObject({ eps: "COMPENSAR", tipoContrato: "TERMINO_FIJO", tallaCamisa: "L" });
    expect(existente.operario?.cursoAlturas).toBe(true);
    const refs = new Referencias(randomBytes(32), "conexion-db");
    expect(JSON.stringify(minimizarSalida(hecho, refs))).not.toContain(NUEVO);
  }, 120_000);

  it("informa todas las filas malas a la vez y no escribe nada", async () => {
    await expect(
      aplicarHojaVida(prisma, ctx, [
        { accion: "actualizar", cedula: "99999999", eps: "SURA" },
        { accion: "actualizar", cedula: OPERARIO, correo: correo("nuevo") },
        { accion: "actualizar", cedula: NUEVO },
      ] as FilaHojaVida[]),
    ).rejects.toMatchObject({ message: expect.stringMatching(/fila 1.*fila 2.*fila 3/s) });
    expect((await prisma.usuario.findUniqueOrThrow({ where: { id: OPERARIO } })).correo).toBe(correo("operario"));
  }, 60_000);
});
