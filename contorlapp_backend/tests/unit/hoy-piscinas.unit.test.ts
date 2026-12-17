// Tarjeta "Hoy" del inicio de Piscinas: día en Colombia, semáforo general y
// cuántas tomas previstas del día van hechas, pendientes y vencidas.
import { HoyPiscinasService, diaColombia, peorSemaforo, semaforoGeneral } from "../../src/services/piscinas/HoyPiscinasService";

describe("día y semáforo", () => {
  it("el día va de medianoche a medianoche en Colombia (UTC−5)", () => {
    // 2026-12-14 03:00 UTC = 13 de diciembre, 10 p. m. en Colombia.
    const { inicio, fin } = diaColombia(new Date("2026-12-14T03:00:00Z"));
    expect(inicio.toISOString()).toBe("2026-12-13T05:00:00.000Z");
    expect(fin.toISOString()).toBe("2026-12-14T05:00:00.000Z");
    const manana = diaColombia(new Date("2026-12-14T05:00:00Z"));
    expect(manana.inicio.toISOString()).toBe("2026-12-14T05:00:00.000Z");
  });

  it("el peor semáforo gana y el gris no cuenta", () => {
    expect(peorSemaforo(["VERDE", "AMARILLO", "GRIS"])).toBe("AMARILLO");
    expect(peorSemaforo(["VERDE", "ROJO"])).toBe("ROJO");
    expect(peorSemaforo([])).toBeNull();
  });

  it("las alertas abiertas mandan; sin toma o sin nada evaluable no hay 'bien'", () => {
    expect(semaforoGeneral(1, 0, ["VERDE"])).toBe("ROJO");
    expect(semaforoGeneral(0, 2, ["VERDE"])).toBe("AMARILLO");
    expect(semaforoGeneral(0, 0, null)).toBe("SIN_DATOS");
    expect(semaforoGeneral(0, 0, [])).toBe("SIN_DATOS");
    expect(semaforoGeneral(0, 0, ["GRIS", "GRIS"])).toBe("GRIS");
    expect(semaforoGeneral(0, 0, ["VERDE", "GRIS"])).toBe("VERDE");
  });
});

describe("tomas de hoy por piscina", () => {
  afterEach(() => jest.useRealTimers());

  it("cuenta previstas, hechas y vencidas de las tareas marcadas del área y de la zona", async () => {
    jest.useFakeTimers({ now: new Date("2026-12-14T17:00:00Z"), doNotFake: ["nextTick", "setImmediate"] });
    const elemento = { nombre: "Piscina adultos", padreId: 10, padre: { nombre: "Zona húmeda" }, ubicacion: { nombre: "Zonas comunes" } };
    const db: any = {
      piscina: {
        findMany: jest.fn(async ({ where }: any) => {
          // piscinasPorElemento: busca por elementos; el listado, por filtros AND.
          if (where.OR) {
            const ids: number[] = where.OR[0].elementoId.in;
            return [{ id: 3, nombre: "Adultos", tipo: "PISCINA", elementoId: 11, elemento: { padreId: 10 }, activo: true }].filter(
              (p) => ids.includes(p.elementoId) || ids.includes(p.elemento.padreId),
            );
          }
          return [
            {
              id: 3,
              nombre: "Adultos",
              tipo: "PISCINA",
              conjuntoId: "900",
              estadoOperativo: "HABILITADA",
              elementoId: 11,
              conjunto: { nombre: "Conjunto Sol" },
              elemento,
              alertas: [{ nivel: "AMARILLO" }],
            },
          ];
        }),
      },
      medicionPiscina: {
        findMany: jest.fn(async ({ where }: any) => {
          if (where.tareaId) return [{ tareaId: 1, piscinaId: 3 }];
          return [
            {
              id: 50,
              piscinaId: 3,
              fechaHora: new Date("2026-12-14T13:00:00Z"),
              tardia: false,
              sinConexion: false,
              registradaPorId: "u1",
              medidaPorId: null,
              resultados: [
                {
                  estadoDato: "MEDIDO",
                  valor: { toString: () => "1.5" },
                  unidad: "mg/L",
                  semaforo: "VERDE",
                  evaluacionJson: { minimo: 1, maximo: 3 },
                  parametro: { id: 1, nombre: "Cloro libre", codigo: "CLORO_LIBRE" },
                },
              ],
            },
          ];
        }),
        groupBy: jest.fn(async () => [{ piscinaId: 3, _count: { _all: 1 } }]),
      },
      tarea: {
        findMany: jest.fn(async () => [
          // Del área, ya con su toma.
          { id: 1, elementoId: 11, estado: "COMPLETADA", fechaInicio: new Date("2026-12-14T12:00:00Z"), fechaFin: new Date("2026-12-14T13:00:00Z") },
          // De la zona, venció sin toma.
          { id: 2, elementoId: 10, estado: "ASIGNADA", fechaInicio: new Date("2026-12-14T14:00:00Z"), fechaFin: new Date("2026-12-14T15:00:00Z") },
          // De la zona, todavía a tiempo.
          { id: 3, elementoId: 10, estado: "ASIGNADA", fechaInicio: new Date("2026-12-14T20:00:00Z"), fechaFin: new Date("2026-12-14T21:00:00Z") },
        ]),
      },
      usuario: { findMany: jest.fn(async () => [{ id: "u1", nombre: "Ana Pérez" }]) },
    };
    const r = await new HoyPiscinasService(db).hoy({ id: "g1", rol: "gerente", empresaId: "e1" } as any);
    expect(r.piscinas).toHaveLength(1);
    const p = r.piscinas[0];
    expect(p.lugar).toContain("Piscina adultos");
    expect(p.semaforo).toBe("AMARILLO");
    expect(p.medidaHoy).toBe(true);
    expect(p.tomasHoy).toEqual({ previstas: 3, hechas: 1, pendientes: 2, vencidas: 1 });
    expect(p.ultimaToma).toMatchObject({ medidaPor: "Ana Pérez" });
    expect(p.ultimaToma?.resultados[0]).toMatchObject({ valor: "1.5", minimo: 1, maximo: 3, semaforo: "VERDE" });
    // Las tareas que se buscan son las del área y la de su zona.
    const filtro = db.tarea.findMany.mock.calls[0][0].where;
    expect(filtro.elementoId.in.sort()).toEqual([10, 11]);
    expect(filtro.requiereTomaParametros).toBe(true);
  });
});
