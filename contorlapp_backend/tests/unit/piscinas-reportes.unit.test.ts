// Reportes de piscinas: cobertura de las tomas previstas (registrar no es lo
// mismo que cumplir), períodos y la generación del libro y el cartel.
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";

import {
  ReportesPiscinasService,
  calcularCalendario,
  claveDia,
  diasDelPeriodo,
  estadoDia,
  periodoReporte,
  rangoMes,
} from "../../src/services/piscinas/ReportesPiscinasService";

const vacio = { previstas: 0, hechas: 0, tardias: 0, faltantes: 0, pendientes: 0, mediciones: 0, rojos: 0, amarillos: 0 };

describe("períodos", () => {
  it("el mes y los días van en hora de Colombia", () => {
    const { desde, hasta } = rangoMes("2026-12");
    expect(desde.toISOString()).toBe("2026-12-01T05:00:00.000Z");
    expect(hasta.toISOString()).toBe("2027-01-01T05:00:00.000Z");
    expect(diasDelPeriodo(desde, hasta)).toHaveLength(31);
    expect(claveDia(new Date("2026-12-02T04:59:00Z"))).toBe("2026-12-01");
    expect(() => rangoMes("2026-13")).toThrow(/AAAA-MM/);
  });

  it("sin filtros es el mes en curso y no pasa de un trimestre", () => {
    const { desde } = periodoReporte({}, new Date("2026-12-14T12:00:00Z"));
    expect(desde.toISOString()).toBe("2026-12-01T05:00:00.000Z");
    expect(() => periodoReporte({ desde: new Date("2026-01-01"), hasta: new Date("2026-12-01") })).toThrow(/93 días/);
    expect(() => periodoReporte({ desde: new Date("2026-02-01"), hasta: new Date("2026-01-01") })).toThrow(/anterior/);
  });
});

describe("estado del día", () => {
  it("distingue cumplido, tardía, parcial, faltó, en curso y sin previstas", () => {
    expect(estadoDia({ ...vacio, previstas: 2, hechas: 2 })).toBe("CUMPLIDO");
    expect(estadoDia({ ...vacio, previstas: 2, hechas: 1, tardias: 1 })).toBe("TARDIA");
    expect(estadoDia({ ...vacio, previstas: 2, hechas: 1, faltantes: 1 })).toBe("PARCIAL");
    expect(estadoDia({ ...vacio, previstas: 1, faltantes: 1, mediciones: 3 })).toBe("FALTO");
    expect(estadoDia({ ...vacio, previstas: 2, hechas: 1, pendientes: 1 })).toBe("EN_CURSO");
    expect(estadoDia({ ...vacio, previstas: 1, pendientes: 1 })).toBe("PENDIENTE");
    expect(estadoDia({ ...vacio, mediciones: 1 })).toBe("SOLO_MEDICIONES");
    expect(estadoDia(vacio)).toBe("SIN_PREVISTA");
  });
});

describe("calendario de cobertura", () => {
  const piscinas = [
    { id: 3, nombre: "Adultos", tipo: "PISCINA", conjuntoId: "900", conjuntoNombre: "Sol" },
    { id: 4, nombre: "Niños", tipo: "PISCINA_INFANTIL", conjuntoId: "900", conjuntoNombre: "Sol" },
  ];
  // Zona 10 cubre las dos; el área 11 solo la de adultos.
  const cubiertas = new Map([
    [10, [{ id: 3 }, { id: 4 }]],
    [11, [{ id: 3 }]],
  ]);
  const h = (iso: string) => new Date(iso);

  it("una toma por actividad y piscina; repetir una medición no suma; las desviaciones van aparte", () => {
    const r = calcularCalendario({
      piscinas,
      cubiertas,
      desde: h("2026-12-01T05:00:00Z"),
      hasta: h("2026-12-04T05:00:00Z"),
      ahora: h("2026-12-03T18:00:00Z"),
      tareas: [
        // Día 1, zona: adultos con toma (dos veces), niños sin toma → faltó.
        { id: 1, elementoId: 10, estado: "COMPLETADA", fechaInicio: h("2026-12-01T13:00:00Z"), fechaFin: h("2026-12-01T14:00:00Z") },
        // Día 2, área de adultos: registrada después.
        { id: 2, elementoId: 11, estado: "COMPLETADA", fechaInicio: h("2026-12-02T13:00:00Z"), fechaFin: h("2026-12-02T14:00:00Z") },
        // Día 3, área de adultos: aún a tiempo.
        { id: 3, elementoId: 11, estado: "ASIGNADA", fechaInicio: h("2026-12-03T20:00:00Z"), fechaFin: h("2026-12-03T21:00:00Z") },
        // Otro lugar: no cuenta.
        { id: 4, elementoId: 99, estado: "ASIGNADA", fechaInicio: h("2026-12-02T13:00:00Z"), fechaFin: h("2026-12-02T14:00:00Z") },
      ],
      mediciones: [
        { piscinaId: 3, tareaId: 1, tardia: false, fechaHora: h("2026-12-01T13:30:00Z"), resultados: [{ parametro: "pH", semaforo: "ROJO" }] },
        { piscinaId: 3, tareaId: 1, tardia: false, fechaHora: h("2026-12-01T13:40:00Z"), resultados: [{ parametro: "pH", semaforo: "VERDE" }] },
        { piscinaId: 3, tareaId: 2, tardia: true, fechaHora: h("2026-12-02T13:30:00Z"), resultados: [{ parametro: "Cloro libre", semaforo: "AMARILLO" }] },
        // Medición suelta sin tarea: cuenta como medición, no como toma prevista.
        { piscinaId: 4, tareaId: null, tardia: false, fechaHora: h("2026-12-02T15:00:00Z"), resultados: [] },
      ],
    });
    expect(r.dias).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
    const adultos = r.piscinas[0];
    expect(adultos.dias.map((d) => d.estado)).toEqual(["CUMPLIDO", "TARDIA", "PENDIENTE"]);
    expect(adultos.dias[0]).toMatchObject({ previstas: 1, hechas: 1, mediciones: 2, rojos: 1 });
    expect(adultos.totales).toMatchObject({ previstas: 3, hechas: 1, tardias: 1, faltantes: 0, pendientes: 1, cobertura: 100, aTiempo: 50 });
    expect(adultos.desviacionesPorParametro).toEqual([
      { parametro: "pH", rojos: 1, amarillos: 0 },
      { parametro: "Cloro libre", rojos: 0, amarillos: 1 },
    ]);
    const ninos = r.piscinas[1];
    expect(ninos.dias.map((d) => d.estado)).toEqual(["FALTO", "SOLO_MEDICIONES", "SIN_PREVISTA"]);
    expect(ninos.totales).toMatchObject({ previstas: 1, faltantes: 1, cobertura: 0 });
    expect(r.totales).toMatchObject({ previstas: 4, hechas: 1, tardias: 1, faltantes: 1, pendientes: 1 });
  });

  it("una actividad que no se hizo es una toma faltante aunque no haya vencido", () => {
    const r = calcularCalendario({
      piscinas: [piscinas[0]],
      cubiertas,
      desde: h("2026-12-01T05:00:00Z"),
      hasta: h("2026-12-02T05:00:00Z"),
      ahora: h("2026-12-01T12:00:00Z"),
      tareas: [{ id: 9, elementoId: 11, estado: "NO_COMPLETADA", fechaInicio: h("2026-12-01T20:00:00Z"), fechaFin: h("2026-12-01T21:00:00Z") }],
      mediciones: [],
    });
    expect(r.piscinas[0].dias[0].estado).toBe("FALTO");
  });
});

describe("libro y cartel", () => {
  function dbFalsa() {
    const medicion = (id: number, dia: number, extra: Record<string, unknown> = {}) => ({
      id,
      fechaHora: new Date(`2026-12-${String(dia).padStart(2, "0")}T13:00:00Z`),
      tareaId: 40 + id,
      tardia: id === 2,
      sinConexion: id === 3,
      medidaPorId: null,
      registradaPorId: "u1",
      observaciones: "Agua turbia en la mañana",
      resultados: [
        { estadoDato: "MEDIDO", valor: { toString: () => "7.4" }, semaforo: "VERDE", evaluacionJson: { minimo: 7.2, maximo: 7.8 }, parametro: { id: 1, nombre: "pH", codigo: "PH", unidad: "", orden: 1 } },
        { estadoDato: "MEDIDO", valor: { toString: () => "0.4" }, semaforo: "ROJO", evaluacionJson: { minimo: 1, maximo: 3 }, parametro: { id: 2, nombre: "Cloro libre", codigo: "CLORO_LIBRE", unidad: "mg/L", orden: 2 } },
      ],
      operacion: {
        banistas: 12,
        retrolavado: true,
        retrolavadoMin: 5,
        horasBomba: { toString: () => "8" },
        aguaReposicionM3: null,
        presionFiltro: null,
        fondoVisible: true,
        averias: null,
        mantenimientos: "Limpieza de canastillas",
      },
      ...extra,
    });
    return {
      piscina: {
        findFirst: jest.fn(async () => ({ id: 3, conjuntoId: "900", empresaId: "e1", activo: true })),
        findUniqueOrThrow: jest.fn(async () => ({
          id: 3,
          nombre: "Piscina adultos",
          tipo: "PISCINA",
          estadoOperativo: "HABILITADA",
          volumenConfirmadoM3: { toString: () => "120" },
          conjunto: { nombre: "Conjunto Sol" },
          elemento: { nombre: "Piscina adultos", padreId: 10, padre: { nombre: "Zona húmeda" }, ubicacion: { nombre: "Zonas comunes" } },
        })),
      },
      medicionPiscina: { findMany: jest.fn(async () => [medicion(1, 2), medicion(2, 3), medicion(3, 4)]) },
      usuario: { findMany: jest.fn(async () => [{ id: "u1", nombre: "Ana Pérez" }]) },
      consumoInsumo: {
        findMany: jest.fn(async () => [{ tareaId: 41, cantidad: { toString: () => "2" }, insumo: { nombre: "Hipoclorito", unidad: "kg" } }]),
      },
      piscinaEstadoHistorial: { findMany: jest.fn(async () => [{ estadoNuevo: "RESTRINGIDA", creadoEn: new Date("2026-12-03T15:00:00Z") }]) },
    } as any;
  }
  const actor = { id: "g1", rol: "gerente", empresaId: "e1" } as any;

  it("arma el libro en PDF y en Excel con quién midió y los químicos del cierre", async () => {
    const db = dbFalsa();
    const s = new ReportesPiscinasService(db);
    const pdf = await s.libro(actor, 3, { mes: "2026-12", formato: "pdf" });
    expect(pdf.archivo.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.nombre).toBe("libro_Piscina_adultos_2026-12.pdf");
    const xlsx = await s.libro(actor, 3, { mes: "2026-12", formato: "xlsx" });
    expect(xlsx.archivo.subarray(0, 2).toString()).toBe("PK");
    expect(db.usuario.findMany).toHaveBeenCalled();
    expect(db.consumoInsumo.findMany).toHaveBeenCalled();
  });

  it("el libro del administrador no busca nombres ni químicos; el cartel sale en PDF", async () => {
    const db = dbFalsa();
    const s = new ReportesPiscinasService(db);
    const libro = await s.libro(actor, 3, { mes: "2026-12", formato: "pdf", cliente: true });
    expect(libro.archivo.subarray(0, 4).toString()).toBe("%PDF");
    expect(db.usuario.findMany).not.toHaveBeenCalled();
    expect(db.consumoInsumo.findMany).not.toHaveBeenCalled();
    const cartel = await s.cartel(actor, 3, "2026-12");
    expect(cartel.archivo.subarray(0, 4).toString()).toBe("%PDF");
    // PDF_SALIDA=<carpeta> guarda muestras para revisarlas a ojo.
    const salida = process.env.PDF_SALIDA;
    if (salida) {
      mkdirSync(salida, { recursive: true });
      const interno = await s.libro(actor, 3, { mes: "2026-12", formato: "pdf" });
      writeFileSync(join(salida, interno.nombre), interno.archivo);
      writeFileSync(join(salida, cartel.nombre), cartel.archivo);
    }
    expect(cartel.nombre).toBe("cartel_Piscina_adultos_2026-12.pdf");
  });
});
