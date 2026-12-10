// Conjuntos existentes por MCP: búsqueda flexible de personal, formato del
// plano, lugares que se agregan sin borrar, el esquema de la herramienta (con
// referencias de personas) y el enlace de un solo uso para subir el plano.
import express from "express";
import request from "supertest";

jest.mock("../../src/db/prisma", () => ({ prisma: {} }));

const mockGuardados: Array<{ conjuntoId: string; bytes: number; nombreArchivo?: string }> = [];
jest.mock("../../src/aplicacion/planoConjunto", () => {
  const real = jest.requireActual("../../src/aplicacion/planoConjunto");
  return {
    ...real,
    conjuntoParaPlano: async (_p: unknown, _c: unknown, nit: string) => {
      if (nit !== "900-1") throw Object.assign(new Error("Conjunto no encontrado."), { status: 404 });
      return { nit, nombre: "Pasollano <5>", activo: true };
    },
    guardarPlanoConjunto: async (_p: unknown, _c: unknown, params: { conjuntoId: string; bytes: Buffer; nombreArchivo?: string }) => {
      real.formatoPlano(params.bytes);
      mockGuardados.push({ conjuntoId: params.conjuntoId, bytes: params.bytes.length, nombreArchivo: params.nombreArchivo });
      return { conjunto: "Pasollano <5>", archivo: "plano.png", formato: "PNG", tamanoKb: 1, reemplazoUnPlanoAnterior: false };
    },
  };
});

import { coincidenciaNombre } from "../../src/aplicacion/personal";
import { describirHorarios } from "../../src/aplicacion/conjuntosLote";
import { formatoPlano } from "../../src/aplicacion/planoConjunto";
import { HERRAMIENTAS } from "../../src/mcp/catalogo";
import { crearEnlacePlano, crearRouterPlano } from "../../src/mcp/planoPublico";
import { reiniciarVentanasLocales } from "../../src/middlewares/rate-limit.middleware";
import { EstructuraConjuntoService } from "../../src/services/EstructuraConjuntoService";
import { crearFakeMcpPrisma } from "../helpers/fakeMcpPrisma";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PDF = Buffer.from("%PDF-1.7\n...");
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic"), Buffer.alloc(16)]);

describe("búsqueda flexible de personal", () => {
  test("sin tildes ni mayúsculas y por palabras", () => {
    expect(coincidenciaNombre("Liz Johana González Ruiz", "liz gonzalez")).toMatchObject({ tipo: "completa" });
    expect(coincidenciaNombre("Liz Johana González Ruiz", "GONZÁLEZ")).toMatchObject({ tipo: "completa" });
    expect(coincidenciaNombre("Liz Johana González Ruiz", "Liz Gutiérrez")).toMatchObject({ tipo: "parcial" });
    expect(coincidenciaNombre("Liz Johana González Ruiz", "Gutiérrez")).toBeNull();
    expect(coincidenciaNombre("Pedro Gutiérrez", "Gutierres")).toMatchObject({ tipo: "parecida" });
    expect(coincidenciaNombre("Pedro Gutiérrez", "")).toBeNull();
  });

  test("la coincidencia completa pesa más que la parcial", () => {
    const completa = coincidenciaNombre("Liz González", "liz gonzalez")!;
    const parcial = coincidenciaNombre("Liz Pérez", "liz gonzalez")!;
    expect(completa.puntaje).toBeGreaterThan(parcial.puntaje);
  });
});

describe("plano del conjunto", () => {
  test("solo JPG o PNG, decidido por el contenido", () => {
    expect(formatoPlano(PNG)).toBe("png");
    expect(formatoPlano(JPG)).toBe("jpeg");
    expect(() => formatoPlano(PDF)).toThrow(/exporta la página del PDF/);
    expect(() => formatoPlano(HEIC)).toThrow(/HEIC/);
    expect(() => formatoPlano(Buffer.alloc(0))).toThrow(/vacío/);
  });
});

describe("horario del conjunto", () => {
  test("describe la semana y suma las horas sin el descanso", () => {
    const { texto, horas } = describirHorarios([
      { dia: "LUNES", horaApertura: "07:00", horaCierre: "15:40", descansoInicio: "12:00", descansoFin: "13:00" },
      { dia: "SABADO", horaApertura: "07:00", horaCierre: "12:00" },
    ] as any);
    expect(horas).toBe(12.67);
    expect(texto).toContain("lunes 07:00–15:40 (descanso 12:00–13:00)");
    expect(texto).toContain("sábado 07:00–12:00");
  });
});

/** Base en memoria con ubicaciones y elementos (zona = sin padre, área = con padre). */
function baseLugares() {
  const ubicaciones: Array<{ id: number; nombre: string; conjuntoId: string }> = [
    { id: 1, nombre: "Torre 1", conjuntoId: "900-1" },
  ];
  const elementos: Array<{ id: number; nombre: string; ubicacionId: number; padreId: number | null }> = [
    { id: 10, nombre: "Baño", ubicacionId: 1, padreId: null },
    { id: 11, nombre: "Lavamanos", ubicacionId: 1, padreId: 10 },
  ];
  let siguiente = 100;
  const prisma: any = {
    ubicacion: {
      findMany: async ({ where }: any) =>
        ubicaciones
          .filter((u) => u.conjuntoId === where.conjuntoId)
          .map((u) => ({ ...u, elementos: elementos.filter((e) => e.ubicacionId === u.id) })),
      create: async ({ data }: any) => {
        const u = { id: siguiente++, ...data };
        ubicaciones.push(u);
        return u;
      },
      update: async ({ where, data }: any) => Object.assign(ubicaciones.find((u) => u.id === where.id)!, data),
    },
    elemento: {
      create: async ({ data }: any) => {
        const e = { id: siguiente++, ...data };
        elementos.push(e);
        return e;
      },
      update: async ({ where, data }: any) => Object.assign(elementos.find((e) => e.id === where.id)!, data),
    },
  };
  return { prisma, ubicaciones, elementos };
}

describe("lugares de un conjunto existente", () => {
  test("agrega lo que falta y reutiliza lo que existe (sin tildes ni mayúsculas)", async () => {
    const { prisma, ubicaciones, elementos } = baseLugares();
    const creados = await new EstructuraConjuntoService(prisma, "900-1").completar([
      { nombre: "torre 1", zonas: [{ nombre: "BANO", areas: ["lavamanos", "Espejo"] }] },
      {
        nombre: "Oficina de administración",
        zonas: [{ nombre: "Zonas internas", areas: ["Pisos, puertas, ventanas y mobiliario", "Baño"] }],
      },
    ]);
    expect(creados).toEqual({
      ubicaciones: ["Oficina de administración"],
      zonas: ["Oficina de administración / Zonas internas"],
      areas: [
        "Torre 1 / Baño / Espejo",
        "Oficina de administración / Zonas internas / Pisos, puertas, ventanas y mobiliario",
        "Oficina de administración / Zonas internas / Baño",
      ],
    });
    expect(ubicaciones).toHaveLength(2);
    expect(elementos.filter((e) => e.ubicacionId === 1)).toHaveLength(3);
    // Repetir no crea nada.
    const otraVez = await new EstructuraConjuntoService(prisma, "900-1").completar([
      { nombre: "Oficina de administracion", zonas: [{ nombre: "zonas internas", areas: ["BAÑO"] }] },
    ]);
    expect(otraVez).toEqual({ ubicaciones: [], zonas: [], areas: [] });
  });

  test("renombra sin chocar con un lugar hermano", async () => {
    const { prisma, elementos } = baseLugares();
    const servicio = new EstructuraConjuntoService(prisma, "900-1");
    await servicio.completar([{ nombre: "Torre 1", zonas: [{ nombre: "Hall", areas: [] }] }]);
    await expect(servicio.renombrar({ ubicacion: "Torre 1", zona: "Hall" }, "baño")).rejects.toMatchObject({
      status: 409,
      code: "LUGAR_REPETIDO",
    });
    await expect(servicio.renombrar({ ubicacion: "Torre 9" }, "Torre 2")).rejects.toMatchObject({ status: 404 });
    await expect(servicio.renombrar({ ubicacion: "Torre 1", area: "Lavamanos" }, "x")).rejects.toMatchObject({ status: 400 });
    const r = await servicio.renombrar({ ubicacion: "Torre 1", zona: "Baño", area: "Lavamanos" }, "Lavamanos y espejo");
    expect(r).toEqual({ antes: "Torre 1 / Baño / Lavamanos", despues: "Torre 1 / Baño / Lavamanos y espejo" });
    expect(elementos.find((e) => e.id === 11)?.nombre).toBe("Lavamanos y espejo");
  });
});

describe("herramienta previsualizar_gestionar_conjuntos", () => {
  const herramienta = HERRAMIENTAS.find((h) => h.nombre === "previsualizar_gestionar_conjuntos")!;

  test("personas por referencia, también dentro de las preventivas", () => {
    const entrada = herramienta.entrada.parse({
      acciones: [
        { accion: "crear_plaza", alias: "p1", conjuntoId: "900-1", etiqueta: "Aseo 1", roles: ["ASEO"], operarioRef: "op_abc" },
        { accion: "desvincular_operario", conjuntoId: "900-1", operarioRef: "op_xyz" },
        {
          accion: "crear_preventivas",
          conjuntoId: "900-1",
          preventivas: [
            {
              ubicacion: "Torre 1",
              zona: "Hall",
              descripcion: "Barrer el hall",
              frecuencia: "SEMANAL",
              diasSemana: ["LUNES"],
              duracionMinutos: 30,
              plazaIds: ["@p1"],
              operarioRefs: ["op_abc"],
            },
          ],
        },
      ],
    });
    expect(entrada.acciones).toHaveLength(3);
    // Nunca ids ni cédulas de personas.
    expect(() =>
      herramienta.entrada.parse({ acciones: [{ accion: "vincular_operario", conjuntoId: "900-1", operarioId: "1010101010" }] }),
    ).toThrow();
    expect(() =>
      herramienta.entrada.parse({
        acciones: [
          {
            accion: "crear_preventivas",
            conjuntoId: "900-1",
            preventivas: [
              { ubicacion: "T", zona: "H", descripcion: "Barrer", frecuencia: "DIARIA", duracionMinutos: 5, operariosIds: ["1"] },
            ],
          },
        ],
      }),
    ).toThrow();
  });

  test("lugares en el mismo formato de la carga (ubicación → zonas → áreas)", () => {
    expect(() =>
      herramienta.entrada.parse({
        acciones: [
          {
            accion: "agregar_lugares",
            conjuntoId: "900-1",
            ubicaciones: [{ nombre: "Oficina de administración", zonas: [{ nombre: "Zonas internas", areas: ["Baño"] }] }],
          },
        ],
      }),
    ).not.toThrow();
    expect(() =>
      herramienta.entrada.parse({
        acciones: [{ accion: "agregar_lugares", conjuntoId: "900-1", ubicaciones: [{ nombre: "Oficina", elementos: ["Baño"] }] }],
      }),
    ).toThrow();
  });
});

describe("enlace de un solo uso para subir el plano", () => {
  const semilla = {
    usuarios: [{ id: "g-1", nombre: "Gabriela", rol: "gerente" }],
    gerentes: [{ id: "g-1", empresaId: "E-1", mcpHabilitado: true }],
  };
  const accion = { actor: { id: "g-1", rol: "gerente", nombre: "Gabriela" }, empresaId: "E-1", canal: "MCP" as const };

  async function preparar(scopes = ["conjuntos:write"]) {
    reiniciarVentanasLocales();
    mockGuardados.length = 0;
    const prisma = crearFakeMcpPrisma(semilla);
    await prisma.mcpConexion.create({ data: { id: "con-1", usuarioId: "g-1", empresaId: "E-1", scopes, estado: "ACTIVA" } });
    const enlace = await crearEnlacePlano(prisma, { accion, conexionId: "con-1", urlPublica: "https://mcp.ejemplo.co" }, "900-1");
    const app = express();
    app.use(crearRouterPlano({ prisma, config: { habilitado: true } }));
    const ruta = new URL(enlace.enlace).pathname;
    return { prisma, enlace, app, ruta };
  }

  test("el enlace muestra el formulario, guarda una vez y queda ejecutado", async () => {
    const { prisma, enlace, app, ruta } = await preparar();
    expect(enlace.enlace).toMatch(/^https:\/\/mcp\.ejemplo\.co\/plano\/[0-9a-f-]{36}\/[0-9a-f]{64}$/);
    // En la base solo queda el hash del token.
    expect(JSON.stringify(prisma.mcpConfirmacion.filas[0].parametros)).not.toContain(ruta.split("/").pop());

    const pagina = await request(app).get(ruta);
    expect(pagina.status).toBe(200);
    expect(pagina.text).toContain("Pasollano &lt;5&gt;");
    expect(pagina.headers["content-security-policy"]).toContain("default-src 'none'");

    const subida = await request(app).post(ruta).attach("archivo", PNG, { filename: "plano.png", contentType: "image/png" });
    expect(subida.status).toBe(200);
    expect(subida.text).toContain("Plano guardado");
    expect(mockGuardados).toEqual([{ conjuntoId: "900-1", bytes: PNG.length, nombreArchivo: "plano.png" }]);
    expect(prisma.mcpConfirmacion.filas[0].estado).toBe("EJECUTADA");

    const otraVez = await request(app).post(ruta).attach("archivo", PNG, { filename: "plano.png", contentType: "image/png" });
    expect(otraVez.status).toBe(410);
    expect(mockGuardados).toHaveLength(1);
  });

  test("un archivo que no sirve no gasta el enlace", async () => {
    const { prisma, app, ruta } = await preparar();
    const pdf = await request(app).post(ruta).attach("archivo", PDF, { filename: "plano.pdf", contentType: "application/pdf" });
    expect(pdf.status).toBe(400);
    expect(pdf.text).toContain("exporta la página del PDF");
    expect(prisma.mcpConfirmacion.filas[0].estado).toBe("PENDIENTE");
    const bien = await request(app).post(ruta).attach("archivo", JPG, { filename: "plano.jpg", contentType: "image/jpeg" });
    expect(bien.status).toBe(200);
  });

  test("token equivocado, vencido o conexión sin permiso: no guarda nada", async () => {
    const { prisma, app, ruta } = await preparar();
    const falso = ruta.replace(/[0-9a-f]{64}$/, "0".repeat(64));
    expect((await request(app).get(falso)).status).toBe(404);
    prisma.mcpConfirmacion.filas[0].expiraEn = new Date(Date.now() - 1);
    expect((await request(app).post(ruta).attach("archivo", PNG, "plano.png")).status).toBe(410);

    const sinPermiso = await preparar(["conjuntos:read"]);
    const r = await request(sinPermiso.app).post(sinPermiso.ruta).attach("archivo", PNG, "plano.png");
    expect(r.status).toBe(403);
    expect(sinPermiso.prisma.mcpConfirmacion.filas[0].estado).toBe("PENDIENTE");
    expect(mockGuardados).toHaveLength(0);
  });

  test("un enlace nuevo del mismo conjunto cancela el anterior", async () => {
    const { prisma } = await preparar();
    await crearEnlacePlano(prisma, { accion, conexionId: "con-1", urlPublica: "https://mcp.ejemplo.co" }, "900-1");
    expect(prisma.mcpConfirmacion.filas.map((f: any) => f.estado)).toEqual(["CANCELADA", "PENDIENTE"]);
  });
});
