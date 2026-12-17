// Caso de prueba 69 del documento maestro, contra una base REAL de PostgreSQL
// con las migraciones aplicadas. Se omite si TEST_DATABASE_URL no está
// definida y solo corre contra bases cuyo nombre contenga "test".
//
//   TEST_DATABASE_URL=postgresql://...:55432/controlapp_test?schema=public \
//     npx jest tests/integration/piscinas.db.test.ts --runInBand
//
// Los rangos y la fórmula son datos de ejemplo para ejercitar el flujo.
import { PrismaClient } from "@prisma/client";

import type { ActorModulo } from "../../src/controller/actorModulo";
import { CatalogoPiscinasService } from "../../src/services/piscinas/CatalogoPiscinasService";
import { InformePiscinasService } from "../../src/services/piscinas/InformePiscinasService";
import { MotorPiscinasService } from "../../src/services/piscinas/MotorPiscinasService";
import { PiscinaService } from "../../src/services/piscinas/PiscinaService";
import { PanelPiscinasService } from "../../src/services/piscinas/PanelPiscinasService";
import { CostoInsumoService } from "../../src/services/insumos/CostoInsumoService";
import { ResumenPiscinaService } from "../../src/services/piscinas/ResumenPiscinaService";
import { CorregirMedicionDTO } from "../../src/model/Piscinas";
import { PortalClientePiscinasService } from "../../src/services/piscinas/PortalClientePiscinasService";

jest.mock("../../src/utils/archivosModulo", () => ({ subirArchivosModulo: jest.fn().mockResolvedValue([]) }));

const URL = process.env.TEST_DATABASE_URL;
const seguro = !!URL && /test/i.test(URL.split("/").pop() ?? "");
const suite = seguro ? describe : describe.skip;

const EMPRESA = "TEST-PIS-EMPRESA";
const CONJUNTO = "TEST-PIS-CONJ";
const OPERARIO = "TEST-PIS-OPE";
const ADMIN = "TEST-PIS-ADM";

suite("Módulo Piscinas (PostgreSQL real) — caso 69", () => {
  const prisma = new PrismaClient({ datasourceUrl: `${URL}${URL?.includes("?") ? "&" : "?"}connection_limit=8` });
  const fichas = new PiscinaService(prisma);
  const catalogo = new CatalogoPiscinasService(prisma);
  const motor = new MotorPiscinasService(prisma);
  const gerente: ActorModulo = { id: "TEST-PIS-GER", rol: "gerente", empresaId: EMPRESA, nombre: "Gerente prueba" };
  const operario: ActorModulo = { id: OPERARIO, rol: "operario", empresaId: EMPRESA, nombre: "Operario prueba" };
  const medir = (dto: object) => motor.registrarMedicion(operario, dto as never);

  let adultos = 0;
  let infantil = 0;
  let jacuzzi = 0;
  let ph = 0;
  let alcalinidad = 0;
  let insumoId = 0;

  async function limpiar() {
    await prisma.tarea.deleteMany({ where: { conjunto: { empresaId: EMPRESA } } });
    await prisma.piscina.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.formulaDosificacion.deleteMany({ where: { producto: { empresaId: EMPRESA } } });
    await prisma.incompatibilidadQuimica.deleteMany({ where: { producto: { empresaId: EMPRESA } } });
    await prisma.productoQuimico.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.rangoParametroVersion.deleteMany({ where: { parametro: { empresaId: EMPRESA } } });
    await prisma.parametroAgua.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.consumoInsumo.deleteMany({ where: { insumo: { empresaId: EMPRESA } } });
    await prisma.inventarioInsumo.deleteMany({ where: { insumo: { empresaId: EMPRESA } } });
    await prisma.inventario.deleteMany({ where: { conjunto: { empresaId: EMPRESA } } });
    await prisma.insumo.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.conjunto.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.operario.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.usuario.deleteMany({ where: { id: { in: [OPERARIO, ADMIN] } } });
    await prisma.auditoriaEvento.deleteMany({ where: { empresaId: EMPRESA } });
    await prisma.empresa.deleteMany({ where: { nit: EMPRESA } });
  }

  beforeAll(async () => {
    await limpiar();
    await prisma.empresa.create({ data: { nombre: "Empresa piscinas", nit: EMPRESA } });
    await prisma.conjunto.create({
      data: { nit: CONJUNTO, nombre: "Condominio A", direccion: "Calle 1", correo: "a@test.local", empresaId: EMPRESA, tipoServicio: ["PISCINA"] },
    });
    await prisma.usuario.create({
      data: {
        id: OPERARIO,
        nombre: "Operario prueba",
        correo: "test-pis-operario@test.local",
        contrasena: "x",
        rol: "operario",
        telefono: BigInt(3000000000),
        fechaNacimiento: new Date("1990-01-01"),
      },
    });
    await prisma.operario.create({
      data: {
        id: OPERARIO,
        funciones: ["PISCINERO"],
        cursoSalvamentoAcuatico: false,
        cursoAlturas: false,
        examenIngreso: true,
        fechaIngreso: new Date("2025-01-01"),
        empresaId: EMPRESA,
        conjuntos: { connect: { nit: CONJUNTO } },
      },
    });
    const inventario = await prisma.inventario.create({ data: { conjuntoId: CONJUNTO } });
    const insumo = await prisma.insumo.create({
      data: { nombre: "Incrementador de pH (prueba)", unidad: "kg", categoria: "PISCINA", empresaId: EMPRESA },
    });
    insumoId = insumo.id;
    await prisma.inventarioInsumo.create({ data: { inventarioId: inventario.id, insumoId, cantidad: 50 } });
  });

  afterAll(async () => {
    await limpiar();
    await prisma.$disconnect();
  });

  it("crea tres estanques independientes con su volumen calculado", async () => {
    const a = await fichas.crear(gerente, {
      conjuntoId: CONJUNTO,
      lugar: { ubicacion: "Zonas comunes", zona: "Piscinas", area: "Piscina adultos" },
      nombre: "Piscina adultos",
      tipo: "PISCINA",
      forma: "RECTANGULAR",
      largoM: 25,
      anchoM: 10,
      profundidadPromedioM: 1.5,
      operariosIds: [OPERARIO],
    } as never);
    const i = await fichas.crear(gerente, { conjuntoId: CONJUNTO, lugar: { ubicacion: "Zonas comunes", zona: "Piscinas", area: "Piscina infantil" }, nombre: "Piscina infantil", tipo: "PISCINA_INFANTIL", forma: "RECTANGULAR", largoM: 6, anchoM: 4, profundidadPromedioM: 0.5 } as never);
    const j = await fichas.crear(gerente, { conjuntoId: CONJUNTO, lugar: { ubicacion: "Zonas comunes", zona: "Piscinas", area: "Jacuzzi" }, nombre: "Jacuzzi", tipo: "JACUZZI", forma: "CIRCULAR", diametroM: 2.5, profundidadPromedioM: 0.9 } as never);
    adultos = a.piscina.id;
    infantil = i.piscina.id;
    jacuzzi = j.piscina.id;
    expect(a.piscina.volumenEstimadoM3).toBe("375");
    expect(a.piscina.volumenConfirmadoM3).toBeNull();
    expect(new Set([a.piscina.elementoId, i.piscina.elementoId, j.piscina.elementoId]).size).toBe(3);
  });

  it("configura parámetros, rangos y una fórmula validada", async () => {
    ph = (await catalogo.crearParametro(gerente, { codigo: "PH", nombre: "pH", unidad: "pH", decimales: 2, orden: 1, activo: true } as never)).id;
    alcalinidad = (await catalogo.crearParametro(gerente, { codigo: "ALCALINIDAD", nombre: "Alcalinidad total", unidad: "mg/L", decimales: 0, orden: 2, activo: true } as never)).id;
    await catalogo.nuevaVersionRango(gerente, ph, { minimo: 7.2, maximo: 7.8, objetivo: 7.4, criticoMinimo: 6.8, criticoMaximo: 8.2, fuente: "Prueba", requiereRevisionTecnica: false } as never);
    await catalogo.nuevaVersionRango(gerente, alcalinidad, { minimo: 80, maximo: 120, objetivo: 100, fuente: "Prueba", requiereRevisionTecnica: false } as never);
    for (const id of [adultos, infantil]) {
      await fichas.configurarParametros(gerente, id, {
        items: [
          { parametroId: ph, frecuenciaHoras: 24, obligatorio: true, activo: true },
          { parametroId: alcalinidad, frecuenciaHoras: 24, obligatorio: true, activo: true },
        ],
      });
    }
    const producto = await catalogo.crearProducto(gerente, { insumoId, categoria: "INCREMENTADOR_PH", epp: ["Guantes"], activo: true } as never);
    const formula = await catalogo.crearFormula(gerente, producto.id, {
      parametroId: ph,
      direccion: "SUBIR",
      dosisReferencia: 100,
      unidadDosis: "g",
      volumenReferenciaM3: 10,
      cambioReferencia: 0.1,
      condiciones: [{ parametroCodigo: "ALCALINIDAD", minimo: 80, maximo: 120 }],
      requiereAprobacion: false,
      fuente: "Ficha técnica de prueba",
    } as never);
    const validada = await catalogo.validarFormula(gerente, formula.id);
    expect(validada.estado).toBe("VALIDADA");
  });

  it("sin volumen confirmado, la desviación va a revisión técnica (no hay dosis)", async () => {
    const r = await medir({
      piscinaId: adultos,
      clienteMedicionId: "test-pis-medicion-1",
      resultados: [
        { parametroId: ph, estadoDato: "MEDIDO", valor: 7.0 },
        { parametroId: alcalinidad, estadoDato: "MEDIDO", valor: 100 },
      ],
    });
    expect(r.duplicada).toBe(false);
    const alerta = r.alertasAbiertas.find((a) => a.parametro?.codigo === "PH")!;
    expect(alerta.nivel).toBe("AMARILLO");
    expect(alerta.tratamiento?.estado).toBe("REVISION_TECNICA");
    expect(alerta.tratamiento?.cantidadAutorizada).toBeNull();
    const revision = await prisma.tarea.count({ where: { origenTipo: "PISCINA_REVISION", origenId: alerta.id } });
    expect(revision).toBe(1);
  });

  it("el reenvío de la misma medición no la duplica", async () => {
    const r = await medir({
      piscinaId: adultos,
      clienteMedicionId: "test-pis-medicion-1",
      resultados: [{ parametroId: ph, estadoDato: "MEDIDO", valor: 7.0 }],
    });
    expect(r.duplicada).toBe(true);
    expect(await prisma.medicionPiscina.count({ where: { piscinaId: adultos } })).toBe(1);
  });

  it("al confirmar el volumen y recalcular, autoriza la dosis y crea la tarea correctiva", async () => {
    await fichas.confirmarVolumen(gerente, adultos, { volumenM3: 375, nota: "Medido en sitio" });
    const alerta = await prisma.alertaPiscina.findFirstOrThrow({ where: { piscinaId: adultos, estado: { in: ["ABIERTA", "EN_TRATAMIENTO"] } } });
    const recalculada = await motor.recalcularAlerta(gerente, alerta.id);
    expect(recalculada?.tratamiento?.estado).toBe("AUTORIZADO");
    // 100 g × (375/10) × (0,4/0,1) = 15 000 g
    expect(recalculada?.tratamiento?.cantidadAutorizada).toBe("15000");
    const tarea = await prisma.tarea.findFirstOrThrow({
      where: { origenTipo: "PISCINA_ALERTA", origenId: alerta.id },
      include: { operarios: { select: { id: true } } },
    });
    expect(tarea.operarios.map((o) => o.id)).toEqual([OPERARIO]);
    expect(tarea.descripcion).toContain("15000");
    expect(tarea.consumoTotalEstimado?.toString()).toBe("15");
    // La dosis autorizada queda reservada: 15 kg de los 50 en existencia.
    expect(await new PanelPiscinasService(prisma).necesidadesQuimicos(gerente)).toEqual([
      expect.objectContaining({ insumoId, reservadoTratamientos: "15", reservadoOrdenes: "0", existencias: "50", disponible: "35", faltante: "0" }),
    ]);
  });

  it("dos mediciones simultáneas fuera de rango dejan una sola alerta y una sola tarea", async () => {
    await Promise.all(
      ["a", "b"].map((s) =>
        medir({
          piscinaId: infantil,
          clienteMedicionId: `test-pis-concurrente-${s}`,
          resultados: [{ parametroId: ph, estadoDato: "MEDIDO", valor: 6.5 }],
        }),
      ),
    );
    const alertas = await prisma.alertaPiscina.findMany({ where: { piscinaId: infantil, estado: { in: ["ABIERTA", "EN_TRATAMIENTO"] } } });
    expect(alertas).toHaveLength(1);
    expect(alertas[0].nivel).toBe("ROJO");
    expect(await prisma.tarea.count({ where: { origenId: alertas[0].id, origenTipo: { startsWith: "PISCINA_" } } })).toBe(1);
  });

  it("tras ejecutar la tarea, la nueva medición en rango verifica el tratamiento y cierra la alerta", async () => {
    const tratamiento = await prisma.tratamientoPiscina.findFirstOrThrow({ where: { piscinaId: adultos, estado: "AUTORIZADO" } });
    const inventario = await prisma.inventario.findUniqueOrThrow({ where: { conjuntoId: CONJUNTO } });
    await prisma.tarea.update({ where: { id: tratamiento.tareaId! }, data: { estado: "APROBADA", fechaFinalizarTarea: new Date() } });
    await prisma.consumoInsumo.create({
      data: { inventarioId: inventario.id, insumoId, tipo: "SALIDA", cantidad: 15, tareaId: tratamiento.tareaId!, operarioId: OPERARIO, fecha: new Date() } as never,
    });

    await medir({
      piscinaId: adultos,
      resultados: [
        { parametroId: ph, estadoDato: "MEDIDO", valor: 7.4 },
        { parametroId: alcalinidad, estadoDato: "MEDIDO", valor: 100 },
      ],
    });
    const verificado = await prisma.tratamientoPiscina.findUniqueOrThrow({ where: { id: tratamiento.id } });
    expect(verificado.estado).toBe("VERIFICADO_EFECTIVO");
    expect(verificado.cantidadAplicada?.toString()).toBe("15000");
    const alerta = await prisma.alertaPiscina.findUniqueOrThrow({ where: { id: tratamiento.alertaId } });
    expect(alerta.estado).toBe("RESUELTA");
    expect(alerta.claveAbierta).toBeNull();

    // Aplicada la dosis ya no hay reserva; el consumo toma su costo del catálogo
    // y solo lo ve quien tiene permiso de costos.
    const panel = new PanelPiscinasService(prisma);
    expect(await panel.necesidadesQuimicos(gerente)).toEqual([]);
    await new CostoInsumoService(prisma).fijar(gerente, insumoId, { costoUnitario: 2500, nota: null });
    expect((await panel.indicadores(gerente, {})).consumoQuimico).toEqual([expect.objectContaining({ insumoId, cantidad: "15", costo: "37500" })]);
    expect((await panel.indicadores(operario, {})).consumoQuimico[0]?.costo ?? null).toBeNull();
  });

  it("una medición hecha sin señal guarda su hora, no reabre alertas con datos viejos y se corrige el reloj", async () => {
    const ahora = Date.now();
    const abiertasAntes = await prisma.alertaPiscina.count({ where: { piscinaId: adultos, estado: { in: ["ABIERTA", "EN_TRATAMIENTO"] } } });

    // Medida fuera de rango justo antes de la última (que estaba en rango) y
    // enviada después: ya hay una más reciente, así que no abre alerta.
    const ultima = await prisma.medicionPiscina.findFirstOrThrow({ where: { piscinaId: adultos, anulada: false }, orderBy: { fechaHora: "desc" } });
    const horaTarde = new Date(ultima.fechaHora.getTime() - 500);
    const tarde = await medir({
      piscinaId: adultos,
      clienteMedicionId: "test-pis-sin-senal-1",
      fechaHora: horaTarde,
      sinConexion: true,
      horaDispositivoEnvio: new Date(ahora).toISOString(),
      resultados: [{ parametroId: ph, estadoDato: "MEDIDO", valor: 6.6 }],
    });
    expect((tarde as { recomendaciones: string[] }).recomendaciones.join(" ")).toContain("llegó después de una más reciente");
    expect(await prisma.alertaPiscina.count({ where: { piscinaId: adultos, estado: { in: ["ABIERTA", "EN_TRATAMIENTO"] } } })).toBe(abiertasAntes);
    const guardada = await prisma.medicionPiscina.findUniqueOrThrow({ where: { clienteMedicionId: "test-pis-sin-senal-1" } });
    expect(guardada.sinConexion).toBe(true);
    expect(guardada.fechaHora.getTime()).toBe(horaTarde.getTime());

    // Celular 2 h atrasado: la hora se corrige con el desfase medido al enviar.
    await medir({
      piscinaId: jacuzzi,
      clienteMedicionId: "test-pis-sin-senal-2",
      fechaHora: new Date(ahora - 3 * 3600_000),
      sinConexion: true,
      horaDispositivoEnvio: new Date(ahora - 2 * 3600_000).toISOString(),
      resultados: [{ parametroId: ph, estadoDato: "NO_MEDIDO" }],
    });
    const corregida = await prisma.medicionPiscina.findUniqueOrThrow({ where: { clienteMedicionId: "test-pis-sin-senal-2" } });
    expect(Math.abs(corregida.fechaHora.getTime() - (ahora - 3600_000))).toBeLessThan(60_000);

    // De hace más de 45 días ya no se registra.
    await expect(
      medir({
        piscinaId: jacuzzi,
        clienteMedicionId: "test-pis-sin-senal-3",
        fechaHora: new Date(ahora - 50 * 86_400_000),
        sinConexion: true,
        resultados: [{ parametroId: ph, estadoDato: "NO_MEDIDO" }],
      }),
    ).rejects.toMatchObject({ code: "FECHA_MEDICION_ANTIGUA" });
  });

  it("las otras piscinas no se afectan y el operario no ve piscinas de conjuntos ajenos", async () => {
    expect(await prisma.alertaPiscina.count({ where: { piscinaId: jacuzzi } })).toBe(0);
    const ajeno: ActorModulo = { ...operario, id: "TEST-PIS-OTRO" };
    await expect(fichas.obtener(ajeno, adultos)).rejects.toMatchObject({ status: 404 });
  });

  it("el panel de la piscina trae calidad del agua, alertas, químicos bajos y mediciones", async () => {
    const resumenes = new ResumenPiscinaService(prisma);
    // Piscina propia para no mezclar el estado que dejaron los casos anteriores.
    const { piscina } = await fichas.crear(gerente, {
      conjuntoId: CONJUNTO,
      lugar: { ubicacion: "Zonas comunes", zona: "Piscinas", area: "Piscina panel" },
      nombre: "Piscina panel",
      tipo: "PISCINA",
      forma: "RECTANGULAR",
      largoM: 5,
      anchoM: 5,
      profundidadPromedioM: 1,
    } as never);
    await fichas.configurarParametros(gerente, piscina.id, {
      items: [
        { parametroId: ph, frecuenciaHoras: 24, obligatorio: true, activo: true },
        { parametroId: alcalinidad, frecuenciaHoras: 24, obligatorio: true, activo: true },
      ],
    });
    const vacio = await resumenes.resumen(gerente, piscina.id);
    expect(vacio.semaforo).toBe("SIN_DATOS");
    expect(vacio.ultimaMedicion).toBeNull();
    expect(vacio.parametros.map((p) => [p.codigo, p.valor, p.rango?.minimo, p.rango?.maximo])).toEqual([
      ["PH", null, 7.2, 7.8],
      ["ALCALINIDAD", null, 80, 120],
    ]);

    const inventario = await prisma.inventario.findUniqueOrThrow({ where: { conjuntoId: CONJUNTO } });
    const antes = await prisma.inventarioInsumo.findFirstOrThrow({ where: { inventarioId: inventario.id, insumoId } });
    await prisma.inventarioInsumo.update({ where: { id: antes.id }, data: { cantidad: 3, umbralMinimo: 4 } });

    const mala = await motor.registrarMedicion(gerente, {
      piscinaId: piscina.id,
      observaciones: "Se anotó 70 por 7,0",
      operacion: { banistas: 12, horasBomba: 6.5 },
      resultados: [
        { parametroId: ph, estadoDato: "MEDIDO", valor: 70 },
        { parametroId: alcalinidad, estadoDato: "MEDIDO", valor: 100 },
      ],
    } as never, [], { medidaPorId: OPERARIO });
    const alto = await resumenes.resumen(gerente, piscina.id);
    expect(alto.semaforo).toBe("ROJO");
    expect(alto.parametros[0]).toMatchObject({ codigo: "PH", valor: 70, semaforo: "ROJO", lado: "ALTO" });
    expect(alto.parametros[1]).toMatchObject({ valor: 100, semaforo: "VERDE", lado: null });
    expect(alto.alertas).toHaveLength(1);
    expect(alto.alertas[0]).toMatchObject({ parametro: "pH", valor: 70, maximo: 7.8, lado: "ALTO", nivel: "ROJO" });
    expect(alto.quimicosBajos).toEqual([expect.objectContaining({ insumoId, cantidad: 3, minimo: 4, unidad: "kg" })]);
    // El número del menú sale de aquí: debe contar los mismos químicos que el panel.
    const delConjunto = (await fichas.resumenConjuntos(gerente)).find((c) => c.nit === CONJUNTO);
    expect(delConjunto?.quimicosBajos).toEqual(alto.quimicosBajos);
    expect(alto.mediciones[0]).toMatchObject({ medidaPor: "Operario prueba", semaforo: "ROJO" });
    // El operario de la piscina no recibe existencias: no maneja el inventario.
    await prisma.piscina.update({ where: { id: piscina.id }, data: { operarios: { connect: { id: OPERARIO } } } });
    expect((await resumenes.resumen(operario, piscina.id)).quimicosBajos).toEqual([]);
    expect((await fichas.resumenConjuntos(operario)).flatMap((c) => c.quimicosBajos)).toEqual([]);
    await expect(resumenes.resumen({ ...gerente, empresaId: "OTRA" }, piscina.id)).rejects.toMatchObject({ status: 404 });

    // Corregir: la original queda anulada y la nueva conserva fecha, bitácora y quién midió.
    const dto = CorregirMedicionDTO.parse({
      motivo: "Se digitó 70 en vez de 7,4",
      resultados: [
        { parametroId: ph, estadoDato: "MEDIDO", valor: 7.4 },
        { parametroId: alcalinidad, estadoDato: "MEDIDO", valor: 100 },
      ],
    });
    const corregida = await motor.corregirMedicion(gerente, mala.medicion.id, dto);
    expect(corregida.duplicada).toBe(false);
    const original = await prisma.medicionPiscina.findUniqueOrThrow({ where: { id: mala.medicion.id } });
    expect(original).toMatchObject({ anulada: true, anuladaMotivo: "Corregida: Se digitó 70 en vez de 7,4" });
    const nueva = await prisma.medicionPiscina.findUniqueOrThrow({ where: { id: corregida.medicion.id }, include: { operacion: true } });
    expect(nueva.fechaHora).toEqual(original.fechaHora);
    expect(nueva.medidaPorId).toBe(OPERARIO);
    expect(nueva.observaciones).toBe("Se anotó 70 por 7,0");
    expect(nueva.operacion).toMatchObject({ banistas: 12 });
    const bien = await resumenes.resumen(gerente, piscina.id);
    expect(bien.semaforo).toBe("VERDE");
    expect(bien.alertas).toEqual([]);
    expect(bien.mediciones).toHaveLength(1);
    // El historial completo sí muestra la anulada.
    expect((await resumenes.mediciones(gerente, piscina.id, {})).map((m) => m.anulada).sort()).toEqual([false, true]);
    // Repetir el envío devuelve la misma corrección; una anulada sin corrección no se corrige.
    expect((await motor.corregirMedicion(gerente, mala.medicion.id, dto)).medicion.id).toBe(corregida.medicion.id);
    await motor.anularMedicion(gerente, corregida.medicion.id, "Prueba de anulación");
    await expect(motor.corregirMedicion(gerente, corregida.medicion.id, dto)).rejects.toMatchObject({ status: 409 });

    await prisma.inventarioInsumo.update({ where: { id: antes.id }, data: { cantidad: antes.cantidad, umbralMinimo: antes.umbralMinimo } });
    await prisma.tarea.deleteMany({ where: { elementoId: piscina.elementoId } });
    await prisma.piscina.delete({ where: { id: piscina.id } });
  });

  it("un laboratorio microbiológico desfavorable abre revisión técnica sin dosis", async () => {
    await motor.registrarLaboratorio(gerente, jacuzzi, {
      laboratorio: "Laboratorio prueba",
      tipo: "MICROBIOLOGICO",
      fechaMuestra: new Date(),
      resultados: [],
      concepto: "DESFAVORABLE",
    } as never);
    const alerta = await prisma.alertaPiscina.findFirstOrThrow({ where: { piscinaId: jacuzzi, tipo: "LABORATORIO" } });
    expect(alerta.nivel).toBe("ROJO");
    const tratamientos = await prisma.tratamientoPiscina.findMany({ where: { alertaId: alerta.id } });
    expect(tratamientos.every((t) => t.estado === "REVISION_TECNICA" && t.productoId === null)).toBe(true);
  });

  it("no deja reabrir una piscina con condiciones sin resolver", async () => {
    await fichas.cambiarEstado(gerente, jacuzzi, { estado: "RESTRINGIDA", motivo: "Laboratorio desfavorable" } as never);
    await expect(
      fichas.cambiarEstado(gerente, jacuzzi, { estado: "HABILITADA", motivo: "Prueba", condicionesReapertura: "Revisado" } as never),
    ).rejects.toMatchObject({ status: 409, code: "REAPERTURA_BLOQUEADA" });
  });

  it("genera el informe mensual consolidado del cliente", async () => {
    const ahora = new Date();
    const { archivo } = await new InformePiscinasService(prisma).generar(gerente, {
      alcance: "CLIENTE",
      anio: ahora.getFullYear(),
      mes: ahora.getMonth() + 1,
      conjuntoId: CONJUNTO,
    });
    expect(archivo.subarray(0, 4).toString()).toBe("%PDF");
  });
  it("la ficha química crea el insumo en el catálogo si no existe, sin duplicarlo", async () => {
    const ficha = await catalogo.crearProducto(gerente, {
      insumoNuevo: { nombre: "Cloro granulado 70% prueba", unidad: "kg" },
      categoria: "DESINFECTANTE",
      epp: [],
      activo: true,
    } as never);
    expect(ficha.insumoCreado).toBe(true);
    const insumo = await prisma.insumo.findUniqueOrThrow({ where: { id: ficha.insumoId } });
    expect(insumo).toMatchObject({ nombre: "Cloro granulado 70% prueba", unidad: "kg", categoria: "PISCINA", conjuntoId: "", empresaId: EMPRESA });
    // Mismo nombre y unidad (otras mayúsculas): usa el existente, que ya tiene ficha.
    await expect(
      catalogo.crearProducto(gerente, { insumoNuevo: { nombre: "CLORO GRANULADO 70% PRUEBA", unidad: "KG" }, categoria: "DESINFECTANTE", epp: [], activo: true } as never),
    ).rejects.toMatchObject({ code: "DUPLICADO" });
    expect(await prisma.insumo.count({ where: { empresaId: EMPRESA, nombre: { equals: "cloro granulado 70% prueba", mode: "insensitive" } } })).toBe(1);
  });
  it("el administrador ve sus piscinas sin datos internos y no ve las ajenas", async () => {
    await prisma.usuario.create({
      data: {
        id: ADMIN,
        nombre: "Administradora prueba",
        correo: "test-pis-admin@test.local",
        contrasena: "x",
        rol: "administrador",
        telefono: BigInt(3000000001),
        fechaNacimiento: new Date("1985-01-01"),
        administrador: { create: {} },
      },
    });
    await prisma.conjunto.update({ where: { nit: CONJUNTO }, data: { administradorId: ADMIN } });
    const portal = new PortalClientePiscinasService(prisma);
    const admin: ActorModulo = { id: ADMIN, rol: "administrador", empresaId: EMPRESA, nombre: "Administradora prueba" };

    const lista = await portal.listar(admin);
    expect(lista.map((p) => p.id).sort()).toEqual([adultos, infantil, jacuzzi].sort());
    const conLecturas = lista.find((p) => p.id === adultos)!;
    expect(conLecturas.lecturas.length).toBeGreaterThan(0);
    expect(conLecturas.lecturas[0]).toEqual(expect.objectContaining({ parametro: expect.any(String), semaforo: expect.any(String) }));

    const detalle = await portal.detalle(admin, adultos);
    expect(detalle.mediciones.length).toBeGreaterThan(0);
    // Nada interno: ni quién midió, fotos, observaciones, tratamientos ni dosis.
    const texto = JSON.stringify({ lista, detalle });
    for (const interno of ["registradaPorId", "evidencias", "observaciones", "tratamiento", "cantidadAutorizada", "producto", OPERARIO]) {
      expect(texto).not.toContain(interno);
    }

    // Otro administrador (sin estos conjuntos) no ve nada y recibe 404.
    const otro: ActorModulo = { ...admin, id: "TEST-PIS-ADM-OTRO" };
    expect(await portal.listar(otro)).toEqual([]);
    await expect(portal.detalle(otro, adultos)).rejects.toMatchObject({ status: 404 });
    await expect(portal.informe(otro, { anio: 2026, mes: 1, piscinaId: adultos })).rejects.toMatchObject({ status: 404 });
  });
});
