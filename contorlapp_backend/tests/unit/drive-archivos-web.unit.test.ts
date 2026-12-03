import fs from "fs";
import os from "os";
import path from "path";
import { PassThrough } from "stream";

const mockList = jest.fn();
const mockCreate = jest.fn();
const mockGet = jest.fn();

jest.mock("googleapis", () => ({
  google: {
    auth: { GoogleAuth: jest.fn() },
    drive: jest.fn(() => ({ files: { list: mockList, create: mockCreate, get: mockGet } })),
  },
}));
// El controlador de la web trae el servicio de WordPress; aquí no se usa.
jest.mock("../../src/services/SolicitudesWebService", () => ({ SolicitudesWebService: jest.fn() }));

import { WebRegistrosController } from "../../src/controller/WebRegistrosController";
import {
  esArchivoDePaginaWeb,
  getEvidenciaBuffer,
  getEvidenciaStream,
  uploadArchivoWebToDrive,
  vaciarCacheCarpetasDrive,
} from "../../src/utils/drive_evidencias";

describe("uploadArchivoWebToDrive", () => {
  let dir: string;
  let archivo: string;
  const creadas: Array<{ name: string; parents: string[]; mimeType?: string }> = [];

  beforeAll(async () => {
    process.env.GOOGLE_CREDENTIALS = JSON.stringify({ private_key: "x" });
    process.env.DRIVE_EVIDENCIAS_ROOT_ID = "raiz-evidencias";
    dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "drive-web-"));
    archivo = path.join(dir, "rut.pdf");
    await fs.promises.writeFile(archivo, "%PDF-1.4");
  });
  afterAll(async () => {
    delete process.env.DRIVE_REGISTROS_ROOT_ID;
    await fs.promises.rm(dir, { recursive: true, force: true });
  });
  beforeEach(() => {
    vaciarCacheCarpetasDrive();
    creadas.length = 0;
    mockList.mockReset();
    mockCreate.mockReset();
    // Ninguna carpeta existe todavia: se crean todas.
    mockList.mockResolvedValue({ data: { files: [] } });
    mockCreate.mockImplementation(async ({ requestBody }: { requestBody: any }) => {
      creadas.push(requestBody);
      return { data: { id: `id-${requestBody.name}` } };
    });
  });

  it("crea Página web / {caso} / {carpeta} y sube el archivo ahi", async () => {
    const res = await uploadArchivoWebToDrive({
      filePath: archivo,
      fileName: "RUT.pdf",
      mimeType: "application/pdf",
      caso: "conjunto",
      carpeta: "900123/4 - Torres: del Llano",
    });

    expect(creadas.map((c) => c.name)).toEqual([
      "Página web",
      "Conjuntos registrados",
      "900123-4 - Torres- del Llano",
      "RUT.pdf",
    ]);
    expect(creadas[0].parents).toEqual(["raiz-evidencias"]);
    expect(creadas[1].parents).toEqual(["id-Página web"]);
    expect(creadas[3].parents).toEqual(["id-900123-4 - Torres- del Llano"]);
    expect(res).toEqual({ fileId: "id-RUT.pdf" });
  });

  it("las postulaciones van a su propia carpeta y respeta DRIVE_REGISTROS_ROOT_ID", async () => {
    process.env.DRIVE_REGISTROS_ROOT_ID = "raiz-registros";
    await uploadArchivoWebToDrive({
      filePath: archivo,
      fileName: "cedula.pdf",
      mimeType: "application/pdf",
      caso: "trabajador",
      carpeta: "Ana Ruiz - #7",
    });
    delete process.env.DRIVE_REGISTROS_ROOT_ID;

    expect(creadas[0]).toMatchObject({ name: "Página web", parents: ["raiz-registros"] });
    expect(creadas[1].name).toBe("Postulaciones de trabajadores");
    expect(creadas[2].name).toBe("Ana Ruiz - #7");
  });
});

/**
 * Drive simulado para las lecturas: carpetas por (padre, nombre), padres de
 * cada archivo y metadatos. Ids cortos y legibles.
 */
function driveDeLectura() {
  const carpetas: Record<string, string> = {
    "raiz-evidencias/Página web": "pagina-web",
    "pagina-web/Conjuntos registrados": "caso-conjuntos",
    "pagina-web/Postulaciones de trabajadores": "caso-postulaciones",
  };
  const padres: Record<string, string[]> = {
    "archivo-rut": ["carpeta-torres"],
    "carpeta-torres": ["caso-conjuntos"],
    "archivo-cedula-postulante": ["carpeta-ana"],
    "carpeta-ana": ["caso-postulaciones"],
    "evidencia-tarea": ["evidencias-mes"],
    "evidencias-mes": ["conjunto-c1"],
    // Una carpeta que se llama igual que la de la web pero en otro lugar:
    // el nombre no basta, cuenta el id.
    "archivo-imitador": ["carpeta-imitadora"],
    "carpeta-imitadora": ["conjuntos-registrados-falsa"],
    "doc-laboral": ["carpeta-cedula"],
    "carpeta-cedula": ["carpeta-empresa"],
  };
  const meta: Record<string, Record<string, unknown>> = {
    "doc-laboral": {
      name: "Contrato.pdf",
      mimeType: "application/pdf",
      appProperties: { controlapp: "expediente", empresa: "E1" },
    },
    "evidencia-tarea": { name: "foto.jpg", mimeType: "image/jpeg" },
    "archivo-rut": { name: "RUT.pdf", mimeType: "application/pdf" },
  };

  mockList.mockImplementation(async ({ q }: { q: string }) => {
    const m = q.match(/name='((?:\\'|[^'])*)' and '([^']+)' in parents/);
    const id = m ? carpetas[`${m[2]}/${m[1].replace(/\\'/g, "'")}`] : undefined;
    return { data: { files: id ? [{ id }] : [] } };
  });
  mockGet.mockImplementation(async (params: { fileId: string; alt?: string; fields?: string }) => {
    const { fileId } = params;
    const existe = fileId in padres || fileId in meta;
    if (!existe) throw Object.assign(new Error("File not found"), { code: 404 });
    if (params.alt === "media") {
      const stream = new PassThrough();
      stream.end(Buffer.from("contenido"));
      return { data: stream };
    }
    return { data: { id: fileId, parents: padres[fileId] ?? [], ...(meta[fileId] ?? {}) } };
  });
}

function descargasDe(fileId: string) {
  return mockGet.mock.calls.filter(([p]) => p.fileId === fileId && p.alt === "media").length;
}

describe("esArchivoDePaginaWeb", () => {
  beforeAll(() => {
    process.env.GOOGLE_CREDENTIALS = JSON.stringify({ private_key: "x" });
    process.env.DRIVE_EVIDENCIAS_ROOT_ID = "raiz-evidencias";
    delete process.env.DRIVE_REGISTROS_ROOT_ID;
  });
  beforeEach(() => {
    vaciarCacheCarpetasDrive();
    mockList.mockReset();
    mockGet.mockReset();
    driveDeLectura();
  });

  it("acepta los documentos de conjuntos registrados y de postulaciones", async () => {
    await expect(esArchivoDePaginaWeb("archivo-rut")).resolves.toBe(true);
    await expect(esArchivoDePaginaWeb("archivo-cedula-postulante")).resolves.toBe(true);
  });

  it("rechaza evidencias de tareas, documentos laborales e imitadores", async () => {
    await expect(esArchivoDePaginaWeb("evidencia-tarea")).resolves.toBe(false);
    await expect(esArchivoDePaginaWeb("doc-laboral")).resolves.toBe(false);
    await expect(esArchivoDePaginaWeb("archivo-imitador")).resolves.toBe(false);
  });

  it("un id que no existe da false, sin error", async () => {
    await expect(esArchivoDePaginaWeb("no-existe")).resolves.toBe(false);
  });

  it("nunca crea carpetas al consultar", async () => {
    await esArchivoDePaginaWeb("archivo-rut");
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("sin carpeta Página web en la raíz, nada es de la web", async () => {
    process.env.DRIVE_REGISTROS_ROOT_ID = "otra-raiz";
    try {
      await expect(esArchivoDePaginaWeb("archivo-rut")).resolves.toBe(false);
    } finally {
      delete process.env.DRIVE_REGISTROS_ROOT_ID;
    }
  });
});

describe("Guardián de documentos laborales en las lecturas de Drive", () => {
  beforeAll(() => {
    process.env.GOOGLE_CREDENTIALS = JSON.stringify({ private_key: "x" });
    process.env.DRIVE_EVIDENCIAS_ROOT_ID = "raiz-evidencias";
  });
  beforeEach(() => {
    vaciarCacheCarpetasDrive();
    mockList.mockReset();
    mockGet.mockReset();
    driveDeLectura();
  });

  it("getEvidenciaStream no descarga un archivo marcado como expediente (404)", async () => {
    await expect(getEvidenciaStream("doc-laboral")).rejects.toMatchObject({ status: 404 });
    expect(descargasDe("doc-laboral")).toBe(0);
  });

  it("getEvidenciaStream sigue sirviendo las evidencias normales", async () => {
    const res = await getEvidenciaStream("evidencia-tarea");
    expect(res.mimeType).toBe("image/jpeg");
    expect(res.name).toBe("foto.jpg");
  });

  it("getEvidenciaBuffer (fotos del informe PDF) tampoco devuelve un documento laboral", async () => {
    await expect(getEvidenciaBuffer("doc-laboral")).rejects.toMatchObject({ status: 404 });
  });
});

describe("WebRegistrosController.obtenerArchivo", () => {
  beforeAll(() => {
    process.env.GOOGLE_CREDENTIALS = JSON.stringify({ private_key: "x" });
    process.env.DRIVE_EVIDENCIAS_ROOT_ID = "raiz-evidencias";
  });
  beforeEach(() => {
    vaciarCacheCarpetasDrive();
    mockList.mockReset();
    mockGet.mockReset();
    driveDeLectura();
  });

  // Ids con la forma que exige la ruta (10-80 caracteres).
  function req(fileId: string) {
    return { params: { fileId } } as any;
  }

  it.each(["evidencia-tarea", "doc-laboral", "archivo-imitador"])(
    "un archivo fuera de Página web (%s) responde 404 sin bajarlo",
    async (fileId) => {
      const json = jest.fn();
      const res = { status: jest.fn(() => ({ json })), setHeader: jest.fn() };
      const next = jest.fn();

      await new WebRegistrosController().obtenerArchivo(req(fileId), res as any, next);

      expect(res.status).toHaveBeenCalledWith(404);
      expect(next).not.toHaveBeenCalled();
      expect(descargasDe(fileId)).toBe(0);
    },
  );

  it("un documento de la web se transmite sin caché", async () => {
    const res = Object.assign(new PassThrough(), { setHeader: jest.fn(), headersSent: false });
    const next = jest.fn();

    await new WebRegistrosController().obtenerArchivo(req("archivo-rut"), res as any, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "application/pdf");
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    expect(descargasDe("archivo-rut")).toBe(1);
  });
});
