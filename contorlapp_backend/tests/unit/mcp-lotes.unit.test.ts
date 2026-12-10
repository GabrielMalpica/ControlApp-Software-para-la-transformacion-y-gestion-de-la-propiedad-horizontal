// Operaciones masivas por MCP (docs/mcp/arquitectura.md, "Operaciones
// masivas"): simulacion que se deshace, errores por fila sin cedulas, lugares
// por nombre, reglas de programacion, filas de la plantilla, umbrales de
// aprobacion y referencias de administradores.
import { randomBytes } from "crypto";
import { Frecuencia, UnidadCalculo } from "@prisma/client";

jest.mock("../../src/db/prisma", () => ({ prisma: {} }));
jest.mock("../../src/aplicacion/politicas", () => ({
  asegurarPermiso: jest.fn().mockResolvedValue(undefined),
  alcanceDe: jest.fn().mockResolvedValue(null),
  conjuntoAccesible: jest.fn(),
}));

import {
  armarHojas,
  cargaRequiereAprobacion,
  ConjuntoCompletoMcpDTO,
  traducirErrorCarga,
  type ConjuntoCompletoLote,
} from "../../src/aplicacion/cargaConjuntos";
import { previsualizarSeguimientoCompromisos, SeguimientoCompromisoMcpDTO } from "../../src/aplicacion/compromisos";
import type { ContextoAccion } from "../../src/aplicacion/contexto";
import { inicioEnColombia, motivoRechazo, NuevaCorrectivaMcpDTO } from "../../src/aplicacion/correctivas";
import { errorDeLote, repetidosEnLote, simularEnTransaccion } from "../../src/aplicacion/lotes";
import { MapaLugares } from "../../src/aplicacion/lugares";
import { motivoProgramacion, type ProgramacionMcp } from "../../src/aplicacion/preventivas";
import { redactar } from "../../src/mcp/bitacora";
import { OPERACIONES_CONFIRMABLES, UMBRALES_APROBACION } from "../../src/mcp/operaciones";
import { Referencias } from "../../src/mcp/referencias";

const ctx: ContextoAccion = {
  actor: { id: "900", rol: "gerente", nombre: "Gerente" },
  empresaId: "EMP",
  canal: "MCP",
} as ContextoAccion;

describe("simulacion y ejecucion de lotes", () => {
  test("la simulacion devuelve el resultado y deshace la transaccion", async () => {
    let deshecha = false;
    const prisma: any = {
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
        try {
          return await fn({});
        } catch (error) {
          deshecha = true;
          throw error;
        }
      }),
    };
    const resultado = await simularEnTransaccion(prisma, async () => ({ filas: 3 }));
    expect(resultado).toEqual({ filas: 3 });
    expect(deshecha).toBe(true);
  });

  test("un error real dentro de la simulacion se propaga", async () => {
    const prisma: any = { $transaction: async (fn: any) => fn({}) };
    await expect(simularEnTransaccion(prisma, async () => Promise.reject(new Error("falla")))).rejects.toThrow("falla");
  });

  test("errorDeLote: 400 con todas las filas y tope de detalle", () => {
    const errores = Array.from({ length: 30 }, (_, i) => ({ fila: i + 1, etiqueta: `x${i + 1}`, motivo: "mal" }));
    const error = errorDeLote(errores, "las preventivas") as Error & { status: number; code: string };
    expect(error.status).toBe(400);
    expect(error.code).toBe("VALIDACION");
    expect(error.message).toContain("No se guardó nada de las preventivas: 30 fila(s)");
    expect(error.message).toContain("fila 25 (x25): mal");
    expect(error.message).not.toContain("fila 26 (x26)");
    expect(error.message).toContain("y 5 error(es) más");
  });

  test("repetidosEnLote apunta a la primera aparicion", () => {
    const repetidos = repetidosEnLote(["a", "b", "a", null, "b"], (v) => v);
    expect([...repetidos.entries()]).toEqual([
      [2, 0],
      [4, 1],
    ]);
  });
});

describe("lugares por nombre", () => {
  const cliente: any = {
    ubicacion: {
      findMany: async () => [
        {
          id: 1,
          nombre: "Piscina",
          elementos: [
            { id: 10, nombre: "Cuarto de máquinas", padreId: null },
            { id: 11, nombre: "Bomba", padreId: 10 },
            { id: 12, nombre: "Bomba", padreId: 10 },
          ],
        },
        { id: 2, nombre: "Zonas verdes", elementos: [{ id: 20, nombre: "Jardín", padreId: null }] },
      ],
    },
  };

  test("resuelve sin importar tildes ni mayusculas y marca ambiguos", async () => {
    const mapa = await MapaLugares.cargar(cliente, "NIT");
    expect(mapa.resolver({ ubicacion: "piscina", zona: "CUARTO DE MAQUINAS" })).toEqual({
      ubicacionId: 1,
      elementoId: 10,
      etiqueta: "Piscina / Cuarto de máquinas",
    });
    expect(mapa.resolver({ ubicacion: "Zonas verdes", zona: "Jardín" })).toMatchObject({ elementoId: 20 });
    expect(mapa.resolver({ ubicacion: "Piscina", zona: "Cuarto de máquinas", area: "Bomba" })).toEqual({
      motivo: expect.stringContaining("más de un lugar"),
    });
    expect(mapa.resolver({ ubicacion: "Parqueadero", zona: "Sótano" })).toEqual({
      motivo: expect.stringContaining("consultar_estructura_conjunto"),
    });
    expect(mapa.estructura[0].zonas[0]).toEqual({ zona: "Cuarto de máquinas", areas: ["Bomba", "Bomba"] });
  });
});

describe("reglas de programacion de preventivas", () => {
  const base: ProgramacionMcp = {
    descripcion: "Barrer",
    frecuencia: Frecuencia.SEMANAL,
    diasSemana: ["LUNES"],
    prioridad: 2,
    duracionMinutos: 30,
    activa: true,
  } as ProgramacionMcp;

  test.each([
    [{ duracionMinutos: undefined }, "Indica duracionMinutos o rendimiento."],
    [
      { rendimiento: { unidad: UnidadCalculo.M2, cantidad: 100, porTiempo: 2, base: "POR_MINUTO" } },
      "Usa duracionMinutos o rendimiento, no ambos.",
    ],
    [{ diasSemana: [] }, "La frecuencia semanal requiere al menos un día."],
    [{ frecuencia: Frecuencia.QUINCENAL, diasSemana: ["LUNES", "MARTES"] }, "La frecuencia quincenal requiere exactamente un día."],
    [{ frecuencia: Frecuencia.MENSUAL, diasSemana: [] }, "La frecuencia mensual requiere el día del mes."],
    [{ frecuencia: Frecuencia.MENSUAL, diasSemana: ["LUNES"], diaMes: 5 }, "Los días de la semana no aplican para esta frecuencia."],
    [{ diasSemana: ["LUNES", "LUNES"] }, "Hay días repetidos."],
    [{ frecuencia: Frecuencia.DIARIA, diasSemana: ["FESTIVO"] }, "FESTIVO solo se puede usar en preventivas semanales."],
  ])("%o -> %s", (cambio, motivo) => {
    expect(motivoProgramacion({ ...base, ...cambio } as ProgramacionMcp)).toBe(motivo);
  });

  test("una semanal valida pasa", () => {
    expect(motivoProgramacion(base)).toBeNull();
  });
});

describe("correctivas en lote", () => {
  test("la hora se interpreta en Colombia sin depender del servidor", () => {
    expect(inicioEnColombia("2026-12-10", "07:30").toISOString()).toBe("2026-12-10T12:30:00.000Z");
  });

  test("los rechazos se explican sin codigos internos y sugieren hueco libre", () => {
    expect(
      motivoRechazo({
        reason: "HAY_SOLAPE_CON_TAREAS_EXISTENTES",
        suggestedInicio: "2026-12-10T15:00:00.000Z",
        suggestedFin: "2026-12-10T16:00:00.000Z",
      }),
    ).toBe("Choca con otra tarea de los mismos operarios. Hueco libre ese día: 10:00–11:00.");
    expect(motivoRechazo({ reason: "FECHA_NO_LABORABLE" })).toContain("festivo");
    expect(motivoRechazo({ reason: "OTRA", message: "Supera el límite semanal de horas" })).toBe(
      "Supera el límite semanal de horas",
    );
  });

  test("la entrada exige hora HH:mm y rechaza campos extra", () => {
    const fila = {
      conjuntoId: "123",
      ubicacion: "Piscina",
      zona: "Borde",
      descripcion: "Limpiar borde",
      fecha: "2026-12-10",
      horaInicio: "07:30",
      duracionMinutos: 60,
    };
    expect(NuevaCorrectivaMcpDTO.parse(fila)).toMatchObject({ prioridad: 2, operarioRefs: [] });
    expect(NuevaCorrectivaMcpDTO.safeParse({ ...fila, horaInicio: "7:30" }).success).toBe(false);
    expect(NuevaCorrectivaMcpDTO.safeParse({ ...fila, operariosIds: ["1"] }).success).toBe(false);
  });
});

describe("carga de conjuntos completos", () => {
  const entrada = ConjuntoCompletoMcpDTO.parse({
    nit: "900123-1",
    nombre: "Conjunto Prueba",
    direccion: "Calle 1 # 2-3",
    correo: "ADMIN@prueba.co",
    servicios: ["ASEO", "PISCINA"],
    consignasEspeciales: ["Aseo de zonas comunes, lunes a viernes"],
    ubicaciones: [{ nombre: "Piscina", zonas: [{ nombre: "Borde", areas: ["Norte", "Sur"] }] }],
    operariosNuevos: [
      {
        cedula: "1012345678",
        nombre: "Ana Pérez",
        correo: "ana@prueba.co",
        telefono: "3001234567",
        fechaNacimiento: "1990-01-01",
        fechaIngreso: "2026-12-01",
        funciones: ["ASEO"],
      },
    ],
    preventivas: [
      {
        ubicacion: "Piscina",
        zona: "Borde",
        area: "Norte",
        descripcion: "Barrer el borde",
        frecuencia: "SEMANAL",
        diasSemana: ["LUNES", "JUEVES"],
        duracionMinutos: 30,
        operarioCedulas: ["1012345678"],
        insumoPrincipal: { nombre: "Cloro", unidad: "kg", consumoPorUnidad: 0.5 },
        maquinaria: [{ tipo: "SOPLADORA", cantidad: 1 }],
      },
    ],
  });
  const lote: ConjuntoCompletoLote = {
    ...(({ administradorRef, supervisorRef, operariosExistentesRefs, preventivas, ...c }) => c)(entrada),
    administradorId: null,
    supervisorId: "SUP1",
    operariosExistentesIds: [],
    preventivas: entrada.preventivas.map(({ operarioRefs, supervisorRef, ...p }) => ({
      ...p,
      operariosExistentesIds: ["555555"],
      supervisorId: null,
    })),
  };

  test("arma las hojas de la plantilla con las columnas canonicas", () => {
    const { hojas } = armarHojas(lote);
    expect(hojas.Conjunto?.[0]).toMatchObject({
      nit: "900123-1",
      correo: "admin@prueba.co",
      tipoServicio: "ASEO;PISCINA",
      // Las consignas con comas se guardan aparte, intactas.
      consignasEspeciales: "",
      valorMensual: "",
    });
    expect(hojas.Horarios).toBeUndefined();
    expect(hojas.Ubicaciones).toEqual([
      { ubicacion: "Piscina", zona: "Borde", area: "Norte" },
      { ubicacion: "Piscina", zona: "Borde", area: "Sur" },
    ]);
    expect(hojas.Operarios?.[0]).toMatchObject({ cedula: "1012345678", funciones: "ASEO", contrasena: "", activo: "SI" });
    expect(hojas.Preventivas?.[0]).toMatchObject({
      codigo: "MCP-1",
      diasSemana: "LUNES;JUEVES",
      metodoDuracion: "DURACION_FIJA",
      duracionMinutosFija: 30,
      operarioCedulas: "1012345678;555555",
      supervisorCedula: "SUP1",
      insumoPrincipal: "Cloro||kg",
    });
    expect(hojas["Maquinaria preventivas"]).toEqual([{ preventivaCodigo: "MCP-1", tipoMaquinaria: "SOPLADORA", cantidad: 1 }]);
  });

  test("los errores de la plantilla se traducen a la entrada y sin cedulas", () => {
    const { origen } = armarHojas(lote);
    expect(
      traducirErrorCarga({ fila: 2, seccion: "Preventivas", motivo: "El operario 1012345678 no existe en la empresa" }, origen),
    ).toBe("preventiva 1 (Barrer el borde): El operario …5678 no existe en la empresa");
    expect(traducirErrorCarga({ fila: 3, seccion: "Ubicaciones", motivo: "Valor no permitido" }, origen)).toBe(
      "Piscina / Borde / Sur: Valor no permitido",
    );
  });

  test("lotes grandes piden aprobacion en ControlApp", () => {
    expect(cargaRequiereAprobacion([lote])).toBe(false);
    expect(cargaRequiereAprobacion([lote, lote, lote, lote])).toBe(true);
    const muchos = { ...lote, operariosNuevos: Array.from({ length: 11 }, () => lote.operariosNuevos[0]) };
    expect(cargaRequiereAprobacion([muchos])).toBe(true);
  });

  test("la entrada rechaza campos que no existen (p. ej. contrasena o valor del contrato)", () => {
    expect(ConjuntoCompletoMcpDTO.safeParse({ ...entrada, valorMensual: 1000 }).success).toBe(false);
    const conContrasena = {
      ...entrada,
      operariosNuevos: [{ ...entrada.operariosNuevos[0], contrasena: "12345678" }],
    };
    expect(ConjuntoCompletoMcpDTO.safeParse(conContrasena).success).toBe(false);
  });
});

describe("seguimiento de compromisos en lote", () => {
  const prisma: any = {
    compromisoConjunto: {
      findMany: async () => [
        { id: 1, titulo: "Arreglar puerta", estado: "EN_PROCESO", completado: false, conjuntoId: "A", conjunto: { nombre: "Alfa" } },
        { id: 2, titulo: "Podar", estado: "CERRADO", completado: true, conjuntoId: "A", conjunto: { nombre: "Alfa" } },
      ],
    },
  };

  test("cerrar exige observacion y un compromiso cerrado no admite avances", async () => {
    const filas = [
      SeguimientoCompromisoMcpDTO.parse({ compromisoId: 1 }),
      SeguimientoCompromisoMcpDTO.parse({ compromisoId: 2, estado: "EN_REVISION" }),
      SeguimientoCompromisoMcpDTO.parse({ compromisoId: 3, observacion: "listo" }),
    ];
    expect(filas[0].estado).toBe("CERRADO");
    await expect(previsualizarSeguimientoCompromisos(prisma, ctx, filas)).rejects.toThrow(
      /fila 1 \(Alfa: Arreglar puerta\): Para cerrarlo escribe.*fila 2 .*Ya está cerrado.*fila 3: El compromiso 3 no existe/,
    );
  });

  test("la previsualizacion resume el cambio de estado", async () => {
    const vista = await previsualizarSeguimientoCompromisos(prisma, ctx, [
      SeguimientoCompromisoMcpDTO.parse({ compromisoId: 1, observacion: "Se cambió la bisagra" }),
    ]);
    expect(vista.resumen).toContain("1 quedarán cerrados");
    expect(vista.impacto).toEqual({
      avances: 1,
      cierres: 1,
      detalle: [{ compromisoId: 1, conjunto: "Alfa", titulo: "Arreglar puerta", de: "En proceso", a: "Cerrado" }],
    });
  });
});

describe("umbrales y referencias", () => {
  test("los lotes grandes o con reemplazos esperan la aprobacion en ControlApp", () => {
    const op = (nombre: string) => OPERACIONES_CONFIRMABLES.get(nombre)!;
    const filas = (n: number, extra = {}) => ({ filas: Array.from({ length: n }, () => ({ ...extra })) });
    // Preventivas: el umbral es por conjunto (montar uno grande lleva más de cien).
    const prev = (porConjunto: number[]) => ({
      filas: porConjunto.flatMap((n, i) => Array.from({ length: n }, () => ({ conjuntoId: `c${i}` }))),
    });
    expect(op("crear_preventivas").requiereAprobacionHumana(prev([UMBRALES_APROBACION.preventivasPorConjunto]))).toBe(false);
    expect(op("crear_preventivas").requiereAprobacionHumana(prev([120, 120]))).toBe(false);
    expect(op("crear_preventivas").requiereAprobacionHumana(prev([UMBRALES_APROBACION.preventivasPorConjunto + 1]))).toBe(true);
    expect(op("crear_correctivas").requiereAprobacionHumana(filas(UMBRALES_APROBACION.correctivas + 1))).toBe(true);
    expect(op("seguimiento_compromisos").requiereAprobacionHumana(filas(UMBRALES_APROBACION.avancesCompromisos + 1))).toBe(true);
    expect(op("asignar_administradores").requiereAprobacionHumana(filas(1, { reemplazar: false }))).toBe(false);
    expect(op("asignar_administradores").requiereAprobacionHumana(filas(1, { reemplazar: true }))).toBe(true);
    expect(op("crear_administradores").requiereAprobacionHumana(filas(1, { reemplazar: true }))).toBe(true);
    for (const nombre of [
      "cargar_conjuntos",
      "crear_preventivas",
      "crear_correctivas",
      "crear_compromisos",
      "seguimiento_compromisos",
      "crear_administradores",
      "asignar_administradores",
      "crear_supervisores",
    ]) {
      expect(OPERACIONES_CONFIRMABLES.has(nombre)).toBe(true);
    }
  });

  test("la referencia de administrador no sirve como operario ni en otra conexion", () => {
    const clave = randomBytes(32);
    const refs = new Referencias(clave, "conexion-1");
    const adm = refs.crear("adm", "1012345678");
    expect(adm.startsWith("adm_")).toBe(true);
    expect(refs.resolver(adm, "adm")).toBe("1012345678");
    expect(() => refs.resolver(adm, "op")).toThrow();
    expect(() => new Referencias(clave, "conexion-2").resolver(adm, "adm")).toThrow();
  });

  test("la bitacora no guarda las cedulas de las preventivas de la carga", () => {
    expect(redactar({ preventivas: [{ operarioCedulas: ["1012345678"], descripcion: "Barrer" }] })).toEqual({
      preventivas: [{ operarioCedulas: "[redactado]", descripcion: "Barrer" }],
    });
  });
});
