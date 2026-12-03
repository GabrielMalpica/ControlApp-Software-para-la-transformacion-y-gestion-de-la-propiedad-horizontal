// Rutas /expedientes por HTTP (docs/expediente-laboral.md): solo gerente, jefe
// de operaciones y supervisor; purga solo el gerente; el archivo sale sin
// caché, con su tipo y un nombre con tildes; el temporal de la subida se
// borra siempre. El servicio se simula: sus reglas tienen su propia prueba.
import fs from "fs";
import { Readable } from "stream";

import express from "express";
import request from "supertest";

let mockUsuario: { sub: string; rol: string } = { sub: "GER-1", rol: "gerente" };
let mockPermisos = new Set<string>();
const mockServicio = {
  listar: jest.fn(),
  subir: jest.fn(),
  purgar: jest.fn(),
  archivo: jest.fn(),
  obtener: jest.fn(),
};

jest.mock("../../src/middlewares/auth.middleware", () => ({
  authRequired: (req: any, _res: any, next: any) => {
    req.user = { ...mockUsuario };
    next();
  },
}));
jest.mock("../../src/middlewares/permission.middleware", () => ({
  requirePermission:
    (...claves: string[]) =>
    (req: any, res: any, next: any) =>
      req.user.rol === "gerente" || claves.some((c) => mockPermisos.has(c))
        ? next()
        : res.status(403).json({ message: "Sin permiso" }),
}));
jest.mock("../../src/controller/actorModulo", () => ({
  actorDesdeRequest: async (req: any) => ({ id: req.user.sub, rol: req.user.rol, empresaId: "EMP-1", nombre: "Prueba" }),
}));
jest.mock("../../src/services/ExpedienteLaboralService", () => ({
  ExpedienteLaboralService: jest.fn().mockImplementation(() => mockServicio),
}));

import ExpedientesRoutes from "../../src/routes/Expedientes";

function app() {
  const a = express();
  a.use(express.json());
  a.use("/expedientes", ExpedientesRoutes);
  a.use((error: any, _req: any, res: any, _next: any) => {
    res.status(error?.status ?? (error?.name === "ZodError" ? 400 : 500)).json({ message: error?.message });
  });
  return a;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUsuario = { sub: "GER-1", rol: "gerente" };
  mockPermisos = new Set();
});

describe("Rutas del expediente laboral", () => {
  test.each(["administrador", "operario", "residente"])("el rol %s no entra (403) aunque tenga el permiso", async (rol) => {
    mockUsuario = { sub: "X-1", rol };
    mockPermisos = new Set(["expedientes.ver"]);
    const res = await request(app()).get("/expedientes");
    expect(res.status).toBe(403);
    expect(mockServicio.listar).not.toHaveBeenCalled();
  });

  test("un supervisor sin el permiso delegado no ve la lista", async () => {
    mockUsuario = { sub: "SUP-1", rol: "supervisor" };
    expect((await request(app()).get("/expedientes")).status).toBe(403);
    mockPermisos = new Set(["expedientes.ver"]);
    mockServicio.listar.mockResolvedValue({ contadores: {}, personas: [] });
    expect((await request(app()).get("/expedientes")).status).toBe(200);
  });

  test("purgar es solo del rol gerente, aun con todos los permisos", async () => {
    mockUsuario = { sub: "JEFE-1", rol: "jefe_operaciones" };
    mockPermisos = new Set(["expedientes.ver", "expedientes.cargar", "expedientes.anular", "expedientes.configurar"]);
    const res = await request(app()).delete("/expedientes/documentos/5").send({ motivo: "Subido por error" });
    expect(res.status).toBe(403);
    expect(mockServicio.purgar).not.toHaveBeenCalled();
  });

  test("el archivo sale sin caché, con su tipo y el nombre con tildes", async () => {
    mockServicio.archivo.mockResolvedValue({
      stream: Readable.from([Buffer.from("%PDF-1.4 contenido")]),
      nombre: "Cédula - José Peña (v1).pdf",
      mimeType: "application/pdf",
    });
    const res = await request(app()).get("/expedientes/documentos/7/archivo?descarga=1");
    expect(res.status).toBe(200);
    expect(mockServicio.archivo).toHaveBeenCalledWith(7, true);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["cache-control"]).toBe("no-store, max-age=0");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-disposition"]).toBe(
      `attachment; filename="Cedula - Jose Pena (v1).pdf"; filename*=UTF-8''${encodeURIComponent("Cédula - José Peña (v1).pdf")}`,
    );
  });

  test("subir sin archivo responde 400 y no llama al servicio", async () => {
    const res = await request(app()).post("/expedientes/OPE-1/documentos").field("tipoDocumentoId", "3");
    expect(res.status).toBe(400);
    expect(mockServicio.subir).not.toHaveBeenCalled();
  });

  test("subir un archivo que no es PDF ni imagen se rechaza antes del servicio", async () => {
    const res = await request(app())
      .post("/expedientes/OPE-1/documentos")
      .field("tipoDocumentoId", "3")
      .attach("archivo", Buffer.from("MZ ejecutable"), { filename: "contrato.pdf", contentType: "application/pdf" });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(mockServicio.subir).not.toHaveBeenCalled();
  });

  test("subir un PDF llega al servicio con los datos validados y el temporal se borra", async () => {
    let rutaTemporal = "";
    mockServicio.subir.mockImplementation(async (_usuarioId: string, _dto: unknown, archivo: { path: string }) => {
      rutaTemporal = archivo.path;
      expect(fs.existsSync(rutaTemporal)).toBe(true);
      return { id: 1 };
    });
    const res = await request(app())
      .post("/expedientes/OPE-1/documentos")
      .field("tipoDocumentoId", "3")
      .field("fechaVencimiento", "2027-05-31")
      .attach("archivo", Buffer.from("%PDF-1.4\n%prueba\n"), { filename: "Contrato firmado.pdf", contentType: "application/pdf" });
    expect(res.status).toBe(201);
    expect(mockServicio.subir).toHaveBeenCalledWith(
      "OPE-1",
      expect.objectContaining({ tipoDocumentoId: 3, fechaVencimiento: new Date(Date.UTC(2027, 4, 31)) }),
      expect.objectContaining({ originalname: "Contrato firmado.pdf", mimetype: "application/pdf" }),
    );
    expect(rutaTemporal).not.toBe("");
    expect(fs.existsSync(rutaTemporal)).toBe(false);
  });

  test("una identificación con caracteres raros no llega al servicio", async () => {
    const res = await request(app()).get("/expedientes/abc%20def");
    expect(res.status).toBe(400);
    expect(mockServicio.obtener).not.toHaveBeenCalled();
  });
});
