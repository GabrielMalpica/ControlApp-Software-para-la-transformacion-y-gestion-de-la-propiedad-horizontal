// Caso de prueba 71 del documento maestro: una falla en la bomba de una
// piscina se reporta como novedad, se cotiza como trabajo adicional, se
// ejecuta con una orden y la novedad queda resuelta, sin duplicar clientes ni
// tareas. También: una novedad de seguridad restringe la piscina de inmediato.
// Contra PostgreSQL real; se omite sin TEST_DATABASE_URL ("test" en el nombre).
//
//   TEST_DATABASE_URL=postgresql://...:55432/controlapp_test?schema=public \
//     npx jest tests/integration/integracion-modulos.db.test.ts --runInBand
import { PrismaClient } from "@prisma/client";

import type { ActorModulo } from "../../src/controller/actorModulo";
import { ConfigComercialService } from "../../src/services/comercial/ConfigComercialService";
import { CotizacionService } from "../../src/services/comercial/CotizacionService";
import { OrdenServicioService } from "../../src/services/comercial/OrdenServicioService";
import { NovedadOperativaService } from "../../src/services/NovedadOperativaService";
import { PiscinaService } from "../../src/services/piscinas/PiscinaService";
import { ejecutarTareasModulos } from "../../src/services/TareasProgramadasModulos";

jest.mock("../../src/utils/archivosModulo", () => ({ subirArchivosModulo: jest.fn().mockResolvedValue([]) }));

const URL = process.env.TEST_DATABASE_URL;
const seguro = !!URL && /test/i.test(URL.split("/").pop() ?? "");
const suite = seguro ? describe : describe.skip;

const EMPRESA = "TEST-INT-EMPRESA";
const CONJUNTO = "TEST-INT-CONJ";
const OPERARIO = "TEST-INT-OPE";
const SUPERVISOR = "TEST-INT-SUP";

suite("Integración Piscinas + Comercial (PostgreSQL real) — caso 71", () => {
  const prisma = new PrismaClient({ datasourceUrl: URL });
  const gerente: ActorModulo = { id: "TEST-INT-GER", rol: "gerente", empresaId: EMPRESA, nombre: "Gerente" };
  const operario: ActorModulo = { id: OPERARIO, rol: "operario", empresaId: EMPRESA, nombre: "Operario" };
  const novedades = new NovedadOperativaService(prisma);
  const cotizaciones = new CotizacionService(prisma);
  const ordenes = new OrdenServicioService(prisma);
  let piscinaId = 0;
  let jacuzziId = 0;

  async function limpiar() {
    await prisma.notificacion.deleteMany({ where: { usuarioId: { in: [OPERARIO, SUPERVISOR] } } });
    await prisma.solicitudFacturacion.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.ordenServicio.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.tarea.deleteMany({ where: { conjunto: { empresaId: EMPRESA } } });
    await prisma.cotizacion.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.solicitudCotizacion.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.novedadOperativa.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.clienteComercial.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.tratamientoTributario.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.lineaNegocio.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.consecutivoDocumento.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.piscina.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.conjunto.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.operario.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.supervisor.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.usuario.deleteMany({ where: { id: { in: [OPERARIO, SUPERVISOR] } } });
    await prisma.auditoriaEvento.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.empresa.deleteMany({ where: { nit: EMPRESA } });
  }

  beforeAll(async () => {
    await limpiar();
    await prisma.empresa.create({ data: { nombre: "Empresa integración", nit: EMPRESA } });
    await prisma.conjunto.create({ data: { nit: CONJUNTO, nombre: "Condominio B", direccion: "Calle 3", correo: "b@test.local", empresaId: EMPRESA } });
    for (const [id, rol, correo] of [
      [OPERARIO, "operario", "test-int-ope@test.local"],
      [SUPERVISOR, "supervisor", "test-int-sup@test.local"],
    ] as const) {
      await prisma.usuario.create({ data: { id, nombre: id, correo, contrasena: "x", rol, telefono: BigInt(3000000002), fechaNacimiento: new Date("1990-01-01") } });
    }
    await prisma.operario.create({
      data: { id: OPERARIO, funciones: ["PISCINERO"], cursoSalvamentoAcuatico: false, cursoAlturas: false, examenIngreso: true, fechaIngreso: new Date("2025-01-01"), empresaId: EMPRESA, conjuntos: { connect: { nit: CONJUNTO } } },
    });
    await prisma.supervisor.create({ data: { id: SUPERVISOR, empresaId: EMPRESA } });
    const fichas = new PiscinaService(prisma);
    piscinaId = (await fichas.crear(gerente, { conjuntoId: CONJUNTO, lugar: { ubicacion: "Zonas comunes", zona: "Piscina principal" }, nombre: "Piscina principal", tipo: "PISCINA", forma: "RECTANGULAR", largoM: 20, anchoM: 8, profundidadPromedioM: 1.4, supervisorId: SUPERVISOR } as never)).piscina.id;
    jacuzziId = (await fichas.crear(gerente, { conjuntoId: CONJUNTO, lugar: { ubicacion: "Zonas comunes", zona: "Jacuzzi" }, nombre: "Jacuzzi", tipo: "JACUZZI", forma: "CIRCULAR", diametroM: 2, profundidadPromedioM: 0.9 } as never)).piscina.id;
    const config = new ConfigComercialService(prisma);
    await config.listarLineas(gerente);
    const t = await config.crearTratamiento(gerente, { codigo: "REP", nombre: "Reparación", modoAiu: "NO_APLICA", administracionPct: 0, imprevistosPct: 0, utilidadPct: 0, baseIva: "SUBTOTAL", tarifaIvaPct: 19, activo: true } as never);
    await config.validarTratamientoContable(gerente, t.id, null);
  });

  afterAll(async () => {
    await limpiar();
    await prisma.$disconnect();
  });

  it("falla de bomba: novedad → adicional → cotización → orden → cierre → novedad resuelta", async () => {
    const novedad = await novedades.reportar(operario, { conjuntoId: CONJUNTO, piscinaId, titulo: "Bomba con ruido y fuga", descripcion: "La bomba principal hace ruido y gotea." } as never);
    expect(novedad.origenTipo).toBe("PISCINA");

    await novedades.clasificar(gerente, novedad.id, { clasificacion: "ADICIONAL", observacion: "No está en el contrato." });
    const solicitud = await novedades.solicitarCotizacion(gerente, novedad.id, { lineaCodigo: "CI", prioridad: 1 } as never);
    expect(solicitud.origen).toBe("PISCINA");
    await expect(novedades.solicitarCotizacion(gerente, novedad.id, { prioridad: 2 } as never)).rejects.toMatchObject({ code: "SOLICITUD_DUPLICADA" });

    const tratamiento = await prisma.tratamientoTributario.findFirstOrThrow({ where: { empresaId: EMPRESA } });
    const c = await cotizaciones.crear(
      gerente,
      { lineaCodigo: "CI", clienteId: solicitud.clienteId, solicitudId: solicitud.id, titulo: "Reparación de bomba", items: [{ descripcion: "Cambio de sello mecánico", unidad: "UND", cantidad: 1, precioUnitario: 350000, descuento: 0, tratamientoId: tratamiento.id }] } as never,
      false,
    );
    await cotizaciones.emitir(gerente, c.id);
    await cotizaciones.registrarDecision(gerente, c.id, { decision: "APROBADA", nombre: "Administradora", medio: "Correo", confirmacion: true } as never);
    const orden = await ordenes.crear(gerente, { cotizacionId: c.id, direccionServicio: null });
    const inicio = new Date(Date.now() + 3600_000);
    await ordenes.programar(gerente, orden.id, {
      version: orden.version,
      fechaInicio: inicio,
      fechaFin: new Date(inicio.getTime() + 7200_000),
      operariosIds: [OPERARIO],
      supervisorId: SUPERVISOR,
      actividades: [{ descripcion: "Cambiar sello de la bomba", fechaInicio: inicio, fechaFin: new Date(inicio.getTime() + 7200_000), duracionMinutos: 120 }],
    } as never);
    await ordenes.emitir(gerente, orden.id, true);
    await prisma.tarea.updateMany({ where: { origenTipo: "ORDEN_SERVICIO", origenId: orden.id }, data: { estado: "APROBADA", evidencias: ["https://drive.google.com/file/d/foto-bomba-000000000000/view"] } });
    await ordenes.verificar(gerente, orden.id, { aprobado: true, conceptoSupervision: "Bomba reparada y sin fuga.", observaciones: null });
    await ordenes.cerrar(gerente, orden.id);

    const resuelta = await prisma.novedadOperativa.findUniqueOrThrow({ where: { id: novedad.id } });
    expect(resuelta.estado).toBe("RESUELTA");
    expect(resuelta.resolucion).toContain(orden.codigo);
    // Un solo cliente comercial para el conjunto (sin duplicados).
    expect(await prisma.clienteComercial.count({ where: { empresaId: EMPRESA, conjuntoId: CONJUNTO } })).toBe(1);
    // La orden quedó en el conjunto del cliente, no en la sede técnica.
    expect((await prisma.ordenServicio.findUniqueOrThrow({ where: { id: orden.id } })).conjuntoId).toBe(CONJUNTO);
  });

  it("una novedad de seguridad restringe la piscina sin esperar ninguna cotización", async () => {
    const novedad = await novedades.reportar(operario, { conjuntoId: CONJUNTO, piscinaId: jacuzziId, titulo: "Rejilla de succión suelta", descripcion: "Riesgo de atrapamiento." } as never);
    await novedades.clasificar(gerente, novedad.id, { clasificacion: "SEGURIDAD", observacion: null });
    const jacuzzi = await prisma.piscina.findUniqueOrThrow({ where: { id: jacuzziId } });
    expect(jacuzzi.estadoOperativo).toBe("RESTRINGIDA");
    expect(await prisma.piscinaEstadoHistorial.count({ where: { piscinaId: jacuzziId, estadoNuevo: "RESTRINGIDA" } })).toBe(1);
    await expect(novedades.solicitarCotizacion(gerente, novedad.id, { prioridad: 2 } as never)).rejects.toMatchObject({ code: "NO_ADICIONAL" });
  });

  it("el operario solo ve las novedades que reportó y no reporta en conjuntos ajenos", async () => {
    const propias = await novedades.listar(operario, {});
    expect(propias.every((n) => n.reportadaPorId === OPERARIO)).toBe(true);
    await expect(
      novedades.reportar({ ...operario, id: "TEST-INT-OTRO" }, { conjuntoId: CONJUNTO, titulo: "X", descripcion: "Prueba ajena" } as never),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("los avisos periódicos no se repiten", async () => {
    await prisma.piscinaParametroConfig.deleteMany({ where: { piscinaId } });
    const parametro = await prisma.parametroAgua.upsert({
      where: { empresaId_codigo: { empresaId: EMPRESA, codigo: "PH" } },
      create: { empresaId: EMPRESA, codigo: "PH", nombre: "pH", unidad: "pH" },
      update: {},
    });
    await prisma.piscinaParametroConfig.create({ data: { piscinaId, parametroId: parametro.id, frecuenciaHoras: 1 } });
    await prisma.piscina.update({ where: { id: piscinaId }, data: { creadoEn: new Date(Date.now() - 5 * 3600_000) } });
    await ejecutarTareasModulos(prisma);
    await ejecutarTareasModulos(prisma);
    expect(await prisma.notificacion.count({ where: { usuarioId: SUPERVISOR, tipo: "PISCINA_MEDICIONES_PENDIENTES" } })).toBe(1);
    await prisma.piscinaParametroConfig.deleteMany({ where: { piscinaId } });
    await prisma.parametroAgua.deleteMany({ where: { empresaId: EMPRESA } });
  });
});
