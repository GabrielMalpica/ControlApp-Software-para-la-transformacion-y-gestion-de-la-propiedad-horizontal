// Caso de prueba 70 del documento maestro (cotización → orden → ejecución →
// entrega → facturación) contra una base REAL de PostgreSQL. Se omite si
// TEST_DATABASE_URL no está definida y solo corre contra bases "test".
//
//   TEST_DATABASE_URL=postgresql://...:55432/controlapp_test?schema=public \
//     npx jest tests/integration/comercial.db.test.ts --runInBand
//
// El tratamiento tributario es un ejemplo para ejercitar el flujo.
import { PrismaClient } from "@prisma/client";

import type { ActorModulo } from "../../src/controller/actorModulo";
import { ReprogramarOrdenDTO } from "../../src/model/Comercial";
import { ClienteComercialService } from "../../src/services/comercial/ClienteComercialService";
import { ConfigComercialService } from "../../src/services/comercial/ConfigComercialService";
import { CotizacionService } from "../../src/services/comercial/CotizacionService";
import { EnlaceCotizacionService } from "../../src/services/comercial/EnlaceCotizacionService";
import { OrdenServicioService } from "../../src/services/comercial/OrdenServicioService";
import { PanelComercialService } from "../../src/services/comercial/PanelComercialService";
import { CostoInsumoService } from "../../src/services/insumos/CostoInsumoService";
import { reservasActivas } from "../../src/services/insumos/reservasInsumo";

jest.mock("../../src/utils/archivosModulo", () => ({ subirArchivosModulo: jest.fn().mockResolvedValue(["https://drive.google.com/file/d/evidencia-prueba-0000000000/view"]) }));

const URL = process.env.TEST_DATABASE_URL;
const seguro = !!URL && /test/i.test(URL.split("/").pop() ?? "");
const suite = seguro ? describe : describe.skip;

const EMPRESA = "TEST-COM-EMPRESA";
const CONJUNTO = "TEST-COM-CONJ";
const OPERARIO = "TEST-COM-OPE";

suite("Módulo Comercial (PostgreSQL real) — caso 70", () => {
  const prisma = new PrismaClient({ datasourceUrl: `${URL}${URL?.includes("?") ? "&" : "?"}connection_limit=8` });
  const config = new ConfigComercialService(prisma);
  const clientes = new ClienteComercialService(prisma);
  const cotizaciones = new CotizacionService(prisma);
  const enlaces = new EnlaceCotizacionService(prisma);
  const ordenes = new OrdenServicioService(prisma);
  const gerente: ActorModulo = { id: "TEST-COM-GER", rol: "gerente", empresaId: EMPRESA, nombre: "Gerente prueba" };

  let tratamientoId = 0;
  let clienteConjuntoId = 0;
  let cotizacionId = 0;
  let ordenId = 0;
  let token = "";
  const anio = new Date().getFullYear();

  async function limpiar() {
    await prisma.solicitudFacturacion.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.ordenServicio.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.tarea.deleteMany({ where: { conjunto: { empresaId: EMPRESA } } });
    await prisma.cotizacion.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.solicitudCotizacion.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.clienteComercial.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.conceptoCatalogo.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.tratamientoTributario.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.lineaNegocio.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.consecutivoDocumento.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.inventarioInsumo.deleteMany({ where: { insumo: { empresaId: EMPRESA } } });
    await prisma.inventario.deleteMany({ where: { conjunto: { empresaId: EMPRESA } } });
    await prisma.insumo.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.conjunto.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.operario.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.usuario.deleteMany({ where: { id: OPERARIO } });
    await prisma.auditoriaEvento.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.empresa.deleteMany({ where: { nit: EMPRESA } });
  }

  beforeAll(async () => {
    await limpiar();
    await prisma.empresa.create({ data: { nombre: "Empresa comercial", nit: EMPRESA } });
    await prisma.conjunto.create({ data: { nit: CONJUNTO, nombre: "Conjunto Cliente", direccion: "Calle 2", correo: "c@test.local", empresaId: EMPRESA } });
    await prisma.usuario.create({
      data: { id: OPERARIO, nombre: "Técnico prueba", correo: "test-com-operario@test.local", contrasena: "x", rol: "operario", telefono: BigInt(3000000001), fechaNacimiento: new Date("1990-01-01") },
    });
    await prisma.operario.create({
      data: { id: OPERARIO, funciones: ["TODERO"], cursoSalvamentoAcuatico: false, cursoAlturas: false, examenIngreso: true, fechaIngreso: new Date("2025-01-01"), empresaId: EMPRESA },
    });
  });

  afterAll(async () => {
    await limpiar();
    await prisma.$disconnect();
  });

  it("crea las líneas CI, CH y CS la primera vez", async () => {
    const lineas = await config.listarLineas(gerente);
    expect(lineas.map((l) => l.codigo)).toEqual(["CH", "CI", "CS"]);
  });

  it("crea la cotización con consecutivo y el cálculo del prototipo", async () => {
    const t = await config.crearTratamiento(gerente, {
      codigo: "SERV_AIU",
      nombre: "Servicio con AIU",
      modoAiu: "ADICIONADO",
      administracionPct: 10,
      imprevistosPct: 0,
      utilidadPct: 0,
      baseIva: "AIU",
      tarifaIvaPct: 19,
      activo: true,
    } as never);
    tratamientoId = t.id;
    clienteConjuntoId = (await clientes.fichaDeConjunto(gerente, CONJUNTO)).id!;
    const c = await cotizaciones.crear(
      gerente,
      {
        lineaCodigo: "CI",
        clienteId: clienteConjuntoId,
        titulo: "Instalación de cerradura",
        alcance: "Retiro de la cerradura existente e instalación de la nueva.",
        items: [{ descripcion: "Suministro e instalación de cerradura", unidad: "UND", cantidad: 1, precioUnitario: 125878, descuento: 0, tratamientoId }],
      } as never,
      true,
    );
    cotizacionId = c.id;
    expect(c.codigo).toBe(`CI-COT-${anio}-0001`);
    expect(c.actual.totales.total).toBe("140858");
    // Sin costos registrados no se inventa un margen del 100 %.
    expect(c.actual.rentabilidad).toMatchObject({ costoEstimado: null, utilidadEstimada: null, margenPct: null });
  });

  it("no emite con tributario sin validar; al emitir congela la versión y archiva el PDF", async () => {
    await expect(cotizaciones.emitir(gerente, cotizacionId)).rejects.toMatchObject({ code: "TRIBUTARIO_SIN_VALIDAR" });
    await config.validarTratamientoContable(gerente, tratamientoId, "Validado por contabilidad (prueba)");
    const emitida = await cotizaciones.emitir(gerente, cotizacionId);
    expect(emitida.estadoVisible).toBe("EMITIDA");
    const pdf = await cotizaciones.pdf(gerente, cotizacionId);
    expect(pdf.bytes.subarray(0, 4).toString()).toBe("%PDF");
    await expect(
      cotizaciones.editar(gerente, cotizacionId, { version: emitida.version, titulo: "Otro", items: [{ descripcion: "X", unidad: "UND", cantidad: 1, precioUnitario: 1, descuento: 0, tratamientoId }] } as never, true),
    ).rejects.toMatchObject({ status: 409 });
    const version = await prisma.cotizacionVersion.findFirstOrThrow({ where: { cotizacionId, numero: 1 } });
    await expect(prisma.cotizacionVersion.update({ where: { id: version.id }, data: { total: 1 } })).rejects.toThrow();
  });

  it("el enlace manipulado no abre nada y el válido muestra la cotización sin datos internos", async () => {
    token = (await enlaces.generar(gerente, cotizacionId)).token;
    expect(await enlaces.consultar(`${token.slice(0, -2)}xx`)).toMatchObject({ estado: "NO_DISPONIBLE" });
    const vista = await enlaces.consultar(token);
    expect(vista.estado).toBe("VIGENTE");
    if (vista.estado !== "NO_DISPONIBLE") {
      expect(vista.vista.total).toBe("$140.858");
      expect(JSON.stringify(vista.vista)).not.toMatch(/costo|margen|cotizacionId|empresaId/i);
    }
  });

  it("dos aprobaciones simultáneas (manual y por enlace) dejan una sola", async () => {
    await cotizaciones.registrarEnvio(gerente, cotizacionId, { canal: "WHATSAPP", destinatario: "Administración", entregaConfirmada: false } as never);
    const resultados = await Promise.allSettled([
      cotizaciones.registrarDecision(gerente, cotizacionId, { decision: "APROBADA", nombre: "Administradora", medio: "Correo", confirmacion: true } as never),
      enlaces.decidir(token, { decision: "APROBADA", nombre: "Administradora", acepto: "si" } as never, "127.0.0.1", "jest"),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.cotizacionDecision.count({ where: { version: { cotizacionId } } })).toBe(1);
    const aprobada = await cotizaciones.obtener(gerente, cotizacionId, false);
    expect(aprobada.estado).toBe("APROBADA");
    await expect(cotizaciones.nuevaVersion(gerente, cotizacionId, "Cambiar algo", false)).rejects.toMatchObject({ status: 409 });
    await expect(cotizaciones.anular(gerente, cotizacionId, "Ya no")).rejects.toMatchObject({ status: 409 });
    expect(await enlaces.consultar(token)).toMatchObject({ estado: "RESPONDIDA" });
  });

  it("una orden por cotización, emitida sin duplicar tareas", async () => {
    const orden = await ordenes.crear(gerente, { cotizacionId, direccionServicio: null });
    ordenId = orden.id;
    expect(orden.codigo).toBe(`CI-OS-${anio}-0001`);
    await expect(ordenes.crear(gerente, { cotizacionId, direccionServicio: null })).rejects.toMatchObject({ code: "ORDEN_DUPLICADA" });

    const inicio = new Date(Date.now() + 24 * 3600_000);
    const fin = new Date(inicio.getTime() + 2 * 3600_000);
    await ordenes.programar(gerente, ordenId, {
      version: orden.version,
      fechaInicio: inicio,
      fechaFin: fin,
      operariosIds: [OPERARIO],
      actividades: [
        { descripcion: "Retirar cerradura existente", fechaInicio: inicio, fechaFin: new Date(inicio.getTime() + 3600_000), duracionMinutos: 60 },
        { descripcion: "Instalar y probar cerradura nueva", fechaInicio: new Date(inicio.getTime() + 3600_000), fechaFin: fin, duracionMinutos: 60 },
      ],
    } as never);
    await expect(ordenes.cerrar(gerente, ordenId)).rejects.toMatchObject({ code: "NO_EJECUTADA" });
    await ordenes.emitir(gerente, ordenId, false);
    await ordenes.emitir(gerente, ordenId, false).catch(() => undefined);
    const tareas = await prisma.tarea.findMany({ where: { origenTipo: "ORDEN_SERVICIO", origenId: ordenId } });
    expect(tareas).toHaveLength(2);
    expect(tareas.every((t) => t.conjuntoId === CONJUNTO)).toBe(true);
  });

  it("reprogramar exige motivo", () => {
    expect(ReprogramarOrdenDTO.safeParse({ version: 1, fechaInicio: new Date(), fechaFin: new Date(), operariosIds: ["x"], actividades: [] }).success).toBe(false);
  });

  it("un material del inventario se reserva solo con existencias libres y toma su costo del catálogo", async () => {
    const insumo = await prisma.insumo.create({ data: { nombre: "Cerradura digital (prueba)", unidad: "UND", categoria: "FERRETERIA", empresaId: EMPRESA } });
    const inventario = await prisma.inventario.upsert({ where: { conjuntoId: CONJUNTO }, create: { conjuntoId: CONJUNTO }, update: {} });
    await prisma.inventarioInsumo.create({ data: { inventarioId: inventario.id, insumoId: insumo.id, cantidad: 3 } });
    const costos = new CostoInsumoService(prisma);
    await costos.fijar(gerente, insumo.id, { costoUnitario: 85000, nota: "Cotización proveedor" });

    const r1 = await ordenes.agregarRecurso(gerente, ordenId, { tipo: "MATERIAL", descripcion: "Cerradura", insumoId: insumo.id, cantidad: 2, unidad: "UND" } as never);
    const r2 = await ordenes.agregarRecurso(gerente, ordenId, { tipo: "MATERIAL", descripcion: "Cerradura de repuesto", insumoId: insumo.id, cantidad: 2, unidad: "UND" } as never);
    expect(r1.costoEstimado?.toString()).toBe("170000");

    // 3 en existencia: se reservan 2 y la segunda reserva (2 más) no cabe.
    await ordenes.cambiarEstadoRecurso(gerente, ordenId, r1.id, { estado: "RESERVADO" } as never);
    await expect(ordenes.cambiarEstadoRecurso(gerente, ordenId, r2.id, { estado: "RESERVADO" } as never)).rejects.toMatchObject({
      code: "INSUMO_INSUFICIENTE",
    });
    const reservas = (await reservasActivas(prisma, EMPRESA, { conjuntoIds: [CONJUNTO] })).reservas;
    expect(reservas.map((r) => [r.origen, r.cantidad.toString()])).toEqual([["ORDEN_SERVICIO", "2"]]);

    // Al consumirlo el costo real sale del catálogo y la reserva deja de contar.
    const consumida = await ordenes.cambiarEstadoRecurso(gerente, ordenId, r1.id, { estado: "CONSUMIDO" } as never);
    expect(consumida.recursos.find((r) => r.id === r1.id)?.costoReal).toBe("170000");
    expect((await reservasActivas(prisma, EMPRESA, { conjuntoIds: [CONJUNTO] })).reservas).toHaveLength(0);
    await ordenes.cambiarEstadoRecurso(gerente, ordenId, r2.id, { estado: "CANCELADO" } as never);

    expect((await costos.listar(gerente)).find((i) => i.id === insumo.id)?.costoUnitario).toBe("85000");
    await costos.fijar(gerente, insumo.id, { costoUnitario: null, nota: null });
    expect((await costos.listar(gerente)).find((i) => i.id === insumo.id)?.costoUnitario).toBeNull();
    expect(await prisma.auditoriaEvento.count({ where: { empresaId: EMPRESA, entidad: "CostoInsumo" } })).toBe(2);
  });

  it("ejecución → verificación con evidencia → entrega con acta → cierre → facturación", async () => {
    await prisma.tarea.updateMany({
      where: { origenTipo: "ORDEN_SERVICIO", origenId: ordenId },
      data: { estado: "APROBADA", fechaFinalizarTarea: new Date(), evidencias: ["https://drive.google.com/file/d/foto-prueba-00000000000/view"] },
    });
    expect((await ordenes.obtener(gerente, ordenId)).estado).toBe("PENDIENTE_VERIFICACION");
    await ordenes.verificar(gerente, ordenId, { aprobado: true, conceptoSupervision: "Cerradura instalada y probada con el cliente.", observaciones: null });
    const entregada = await ordenes.registrarEntrega(gerente, ordenId, { aceptadaPorCliente: true, nombreRecibe: "Administradora", medioAceptacion: "Presencial" } as never);
    expect(entregada.estado).toBe("ENTREGADA");
    expect((await ordenes.documento(gerente, ordenId, "ACTA")).bytes.subarray(0, 4).toString()).toBe("%PDF");
    expect((await ordenes.cerrar(gerente, ordenId)).estado).toBe("CERRADA");
    const conFactura = await ordenes.solicitarFacturacion(gerente, ordenId, null);
    expect(conFactura.facturacion?.valor).toBe("140858");
    await expect(ordenes.solicitarFacturacion(gerente, ordenId, null)).rejects.toMatchObject({ code: "FACTURACION_DUPLICADA" });
    await ordenes.registrarFactura(gerente, conFactura.facturacion!.id, { numeroFacturaExterna: "FE-1", sistemaExterno: "World Office", fechaFactura: new Date() } as never);
  });

  it("un cliente particular se atiende en la sede técnica, con su dirección como ubicación", async () => {
    const particular = await clientes.crear(gerente, { tipo: "PERSONA_NATURAL", estado: "PROSPECTO", nombre: "Ana Pérez", tipoDocumento: "CC", documento: "1.020.304.050", direccion: "Cra 7 # 1-2", lineasNegocio: ["CH"] } as never);
    await expect(clientes.crear(gerente, { tipo: "PERSONA_NATURAL", nombre: "Ana P.", tipoDocumento: "CC", documento: "1020304050", lineasNegocio: [] } as never)).rejects.toMatchObject({ code: "CLIENTE_DUPLICADO" });
    const c = await cotizaciones.crear(gerente, { lineaCodigo: "CH", clienteId: particular.id!, titulo: "Aseo por horas", items: [{ descripcion: "Aseo 4 horas", unidad: "H", cantidad: 4, precioUnitario: 20000, descuento: 0, tratamientoId }] } as never, false);
    expect(c.codigo).toBe(`CH-COT-${anio}-0001`);
    await cotizaciones.emitir(gerente, c.id);
    await cotizaciones.registrarDecision(gerente, c.id, { decision: "APROBADA", nombre: "Ana Pérez", medio: "WhatsApp", confirmacion: true } as never);
    const orden = await ordenes.crear(gerente, { cotizacionId: c.id, direccionServicio: null });
    const conjunto = await prisma.conjunto.findUniqueOrThrow({ where: { nit: orden.conjuntoId } });
    expect(conjunto.esSedeTecnica).toBe(true);
    expect(orden.ubicacion?.nombre).toContain("Ana Pérez");
  });

  it("el panel separa borradores, aprobadas y pendientes de facturación", async () => {
    const p = await new PanelComercialService(prisma).panel(gerente, {}, true);
    expect(p.cotizaciones.aprobadas.cantidad).toBe(2);
    expect(p.tasaConversion.denominador).toBe(2);
    expect(p.ordenes.cerradas).toBe(1);
  });
});
