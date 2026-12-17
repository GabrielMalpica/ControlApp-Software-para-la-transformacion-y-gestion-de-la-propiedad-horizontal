// Toma de parámetros en las tareas de piscina (docs/piscinas.md, "Toma de
// parámetros en las tareas"): qué piscinas cubre una tarea, el campo
// `tomaParametros` del cierre y la regla de que la toma nunca tumba el cierre.
import { anotarTomaParametros } from "../../src/services/piscinas/tomaParametros";
import { pareceEstanque, piscinasPorElemento } from "../../src/services/piscinas/lugares";
import { TomaParametrosService, leerTomaCierre } from "../../src/services/piscinas/TomaParametrosService";
import { TomaTardiaDTO } from "../../src/model/Piscinas";

// Zona 10 ("Zona húmeda") con dos áreas que son piscina: 11 y 12.
const PISCINAS = [
  { id: 3, nombre: "Adultos", tipo: "PISCINA", elementoId: 11, elemento: { padreId: 10 }, activo: true },
  { id: 4, nombre: "Niños", tipo: "PISCINA", elementoId: 12, elemento: { padreId: 10 }, activo: true },
];

/** Base falsa con lo mínimo que leen los helpers. */
function dbFalsa(opciones: { definicionesConToma?: number[]; mediciones?: Array<{ tareaId: number; piscinaId: number }> } = {}) {
  return {
    piscina: {
      findMany: jest.fn(async ({ where }: any) => {
        const ids: number[] = where.OR[0].elementoId.in;
        return PISCINAS.filter((p) => ids.includes(p.elementoId) || ids.includes(p.elemento.padreId));
      }),
    },
    definicionTareaPreventiva: {
      findMany: jest.fn(async ({ where }: any) =>
        (opciones.definicionesConToma ?? []).filter((id) => where.id.in.includes(id)).map((id) => ({ id })),
      ),
    },
    medicionPiscina: {
      findMany: jest.fn(async ({ where }: any) =>
        (opciones.mediciones ?? []).filter((m) => where.tareaId.in.includes(m.tareaId)),
      ),
    },
  } as any;
}

describe("lugar de la toma", () => {
  it("reconoce nombres de estanques sin tildes ni mayúsculas", () => {
    expect(pareceEstanque("PISCINA adultos")).toBe(true);
    expect(pareceEstanque("Jacuzzi")).toBe(true);
    expect(pareceEstanque("Zona de spa")).toBe(true);
    expect(pareceEstanque("Salón social")).toBe(false);
    expect(pareceEstanque("Piscinazo")).toBe(false);
  });

  it("un área cubre su piscina y una zona cubre todas las suyas", async () => {
    const mapa = await piscinasPorElemento(dbFalsa(), [11, 10, 99]);
    expect(mapa.get(11)?.map((p) => p.id)).toEqual([3]);
    expect(mapa.get(10)?.map((p) => p.id)).toEqual([3, 4]);
    expect(mapa.has(99)).toBe(false);
  });

  it("la tarea pide la toma por su check o por la preventiva marcada", async () => {
    const db = dbFalsa({ definicionesConToma: [7], mediciones: [{ tareaId: 2, piscinaId: 3 }] });
    const [manual, porPreventiva, sinCheck] = await anotarTomaParametros(db, [
      { id: 1, elementoId: 11, requiereTomaParametros: true, definicionId: null },
      { id: 2, elementoId: 10, requiereTomaParametros: false, definicionId: 7 },
      { id: 3, elementoId: 11, requiereTomaParametros: false, definicionId: 8 },
    ]);
    expect(manual).toMatchObject({ requiereTomaParametros: true, tomasRegistradas: [] });
    expect(manual.piscinasToma.map((p) => p.id)).toEqual([3]);
    expect(porPreventiva.requiereTomaParametros).toBe(true);
    expect(porPreventiva.piscinasToma.map((p) => p.id)).toEqual([3, 4]);
    expect(porPreventiva.tomasRegistradas).toEqual([3]);
    expect(sinCheck).toMatchObject({ requiereTomaParametros: false, piscinasToma: [], tomasRegistradas: [] });
  });
});

describe("campo tomaParametros del cierre", () => {
  const medido = { parametroId: 1, estadoDato: "MEDIDO", valor: 7.4 };

  it("vacío no es error: la toma queda faltante", () => {
    expect(leerTomaCierre(undefined)).toBeNull();
    expect(leerTomaCierre("")).toBeNull();
  });

  it("lee el texto JSON del multipart", () => {
    const toma = leerTomaCierre(JSON.stringify([{ piscinaId: 3, resultados: [medido], operacion: { banistas: "12", retrolavado: "true" } }]));
    expect(toma?.[0]).toMatchObject({ piscinaId: 3, operacion: { banistas: 12, retrolavado: true } });
  });

  it("rechaza texto dañado, parámetros repetidos y no medidos sin motivo", () => {
    const codigo = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as { code?: string }).code;
      }
      return "sin error";
    };
    expect(codigo(() => leerTomaCierre("[{"))).toBe("TOMA_INVALIDA");
    expect(codigo(() => leerTomaCierre([{ piscinaId: 3, resultados: [medido, medido] }]))).toBe("TOMA_INVALIDA");
    expect(codigo(() => leerTomaCierre([{ piscinaId: 3, resultados: [{ parametroId: 2, estadoDato: "NO_MEDIDO" }] }]))).toBe(
      "TOMA_INVALIDA",
    );
    expect(
      leerTomaCierre([{ piscinaId: 3, resultados: [{ parametroId: 2, estadoDato: "NO_MEDIDO", motivo: "Sin reactivo" }] }]),
    ).toHaveLength(1);
  });

  it("la toma tardía exige motivo", () => {
    const base = { piscinaId: 3, fechaHora: "2026-12-10T08:00:00Z", resultados: [medido] };
    expect(TomaTardiaDTO.safeParse(base).success).toBe(false);
    expect(TomaTardiaDTO.safeParse({ ...base, motivoTardia: "Se olvidó registrar" }).success).toBe(true);
  });
});

describe("registro de la toma al cerrar", () => {
  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  const actor = { id: "1", rol: "operario", empresaId: "E1" } as any;
  const tarea = {
    id: 40,
    requiereTomaParametros: true,
    piscinasToma: [{ id: 3, nombre: "Adultos", tipo: "PISCINA", elementoId: 11 }],
    fechaFinalizarTarea: new Date("2026-12-14T09:00:00Z"),
    evidencias: ["foto-1"],
  };

  function servicio(registrar: jest.Mock) {
    const s = new TomaParametrosService({} as any);
    (s as any).tareaVisible = jest.fn(async () => tarea);
    (s as any).validarParametros = jest.fn(async () => undefined);
    (s as any).motor = { registrarMedicion: registrar };
    return s;
  }

  const toma = [{ piscinaId: 3, resultados: [{ parametroId: 1, estadoDato: "MEDIDO", valor: 7.4 }] }];

  it("solo cuando la tarea se completó", async () => {
    const registrar = jest.fn();
    const r = await servicio(registrar).registrarDesdeCierre(actor, 40, toma, { accion: "NO_COMPLETADA" });
    expect(r).toBeNull();
    expect(registrar).not.toHaveBeenCalled();
  });

  it("sin toma queda faltante sin tumbar el cierre", async () => {
    const r = await servicio(jest.fn()).registrarDesdeCierre(actor, 40, undefined, { accion: "COMPLETADA" });
    expect(r).toMatchObject({ registrada: false, faltante: true });
  });

  it("registra con id estable, hora del cierre, la tarea y sus fotos", async () => {
    const registrar = jest.fn(async () => ({ medicion: { id: 90 }, duplicada: false, alertas: [], recomendaciones: [] }));
    const r = await servicio(registrar).registrarDesdeCierre(actor, 40, JSON.stringify(toma), {
      accion: "COMPLETADA",
      clienteCierreId: "abc",
    });
    expect(r).toMatchObject({ registrada: true });
    const [, dto, archivos, opciones] = registrar.mock.calls[0] as unknown as [unknown, any, unknown[], any];
    expect(dto).toMatchObject({ piscinaId: 3, clienteMedicionId: "cierre-abc-3", fechaHora: tarea.fechaFinalizarTarea });
    expect(archivos).toEqual([]);
    expect(opciones).toMatchObject({ tareaId: 40, evidenciasExistentes: ["foto-1"], alcanceVerificado: true });
  });

  it("una piscina ajena o un error al guardar dejan la toma faltante", async () => {
    const ajena = await servicio(jest.fn()).registrarDesdeCierre(actor, 40, [{ ...toma[0], piscinaId: 4 }], {
      accion: "COMPLETADA",
    });
    expect(ajena).toMatchObject({ registrada: false, faltante: true });
    expect((ajena as { mensaje: string }).mensaje).toContain("no corresponde");

    const fallo = await servicio(
      jest.fn(async () => {
        throw new Error("base caída");
      }),
    ).registrarDesdeCierre(actor, 40, toma, { accion: "COMPLETADA" });
    expect(fallo).toMatchObject({ registrada: false, faltante: true });
    expect((fallo as { mensaje: string }).mensaje).not.toContain("base caída");
  });
});
