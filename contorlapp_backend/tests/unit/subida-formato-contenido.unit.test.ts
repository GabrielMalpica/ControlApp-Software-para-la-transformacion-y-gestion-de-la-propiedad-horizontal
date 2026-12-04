import fs from "fs";
import express from "express";
import request from "supertest";
import { uploadEvidencias, uploadFotoInventario } from "../../src/middlewares/upload_evidencias";

// El tipo y el nombre que manda el celular no son confiables (Flutter sin
// contentType manda application/octet-stream; la cámara web a veces da un
// nombre sin extensión). Decide el contenido real del archivo.

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(200, 7),
]);
const PDF = Buffer.from("%PDF-1.4\n...");
const HEIC = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from("ftypheic"),
  Buffer.alloc(100, 0),
]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.alloc(50)]);

function crearApp(middlewares: express.RequestHandler[]) {
  const app = express();
  app.put("/subir", ...middlewares, async (req, res) => {
    const file = (req as any).file as Express.Multer.File;
    await fs.promises.unlink(file.path).catch(() => undefined);
    res.json({ ok: true, nombre: file.originalname, tipo: file.mimetype });
  });
  app.use(((err, _req, res, _next) => {
    if (err && err.ok === false) {
      res.status(err.status).json({ ok: false, message: err.message });
      return;
    }
    res.status(400).json({ ok: false, message: err.message });
  }) as express.ErrorRequestHandler);
  return app;
}

describe("subida de evidencias: decide el contenido, no el tipo informado", () => {
  const app = crearApp(uploadEvidencias.single("foto"));

  test.each([
    ["foto JPG de la app sin tipo (octet-stream)", JPEG, "scaled_123.jpg", "application/octet-stream", "scaled_123.jpg", "image/jpeg"],
    ["foto de la cámara web sin extensión", JPEG, "image", "application/octet-stream", "image.jpg", "image/jpeg"],
    ["JPG con extensión .jpeg", JPEG, "IMG_1.jpeg", "image/jpeg", "IMG_1.jpeg", "image/jpeg"],
    ["JPG que el celular llamó .png", JPEG, "captura.png", "image/png", "captura.jpg", "image/jpeg"],
    ["JPG con extensión .jfif", JPEG, "foto.jfif", "image/pjpeg", "foto.jpg", "image/jpeg"],
    ["PNG sin tipo", PNG, "pantallazo.png", "application/octet-stream", "pantallazo.png", "image/png"],
    ["PDF sin tipo", PDF, "acta", "application/octet-stream", "acta.pdf", "application/pdf"],
  ])("acepta %s", async (_caso, bytes, filename, contentType, nombre, tipo) => {
    const res = await request(app).put("/subir").attach("foto", bytes, { filename, contentType });

    expect(res.status).toBe(200);
    expect(res.body.nombre).toBe(nombre);
    expect(res.body.tipo).toBe(tipo);
  });

  test("rechaza una foto HEIC con un mensaje que dice el formato y cómo evitarlo", async () => {
    const res = await request(app)
      .put("/subir")
      .attach("foto", HEIC, { filename: "IMG_0001.HEIC", contentType: "image/heic" });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain("HEIC");
    expect(res.body.message).toContain("Más compatible");
  });

  test("rechaza WebP diciendo el formato", async () => {
    const res = await request(app)
      .put("/subir")
      .attach("foto", WEBP, { filename: "foto.webp", contentType: "image/webp" });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain("WebP");
  });

  test("rechaza un archivo que dice ser JPG y no lo es", async () => {
    const res = await request(app)
      .put("/subir")
      .attach("foto", Buffer.from("<script>alert(1)</script>"), {
        filename: "foto.jpg",
        contentType: "image/jpeg",
      });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain("no coincide");
  });

  test("rechaza un SVG aunque diga ser imagen", async () => {
    const res = await request(app)
      .put("/subir")
      .attach("foto", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"), {
        filename: "logo.svg",
        contentType: "image/svg+xml",
      });

    expect(res.status).toBe(400);
  });

  test("sigue rechazando de entrada lo que no es imagen ni documento", async () => {
    const res = await request(app)
      .put("/subir")
      .attach("foto", Buffer.from("PK\u0003\u0004"), {
        filename: "datos.xlsx",
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain("JPG, JPEG, PNG o PDF");
  });
});

describe("fotos de inventario: solo imágenes", () => {
  const app = crearApp(uploadFotoInventario.single("foto"));

  test("acepta un JPG sin tipo", async () => {
    const res = await request(app)
      .put("/subir")
      .attach("foto", JPEG, { filename: "equipo", contentType: "application/octet-stream" });

    expect(res.status).toBe(200);
    expect(res.body.nombre).toBe("equipo.jpg");
  });

  test("no acepta un PDF disfrazado de foto", async () => {
    const res = await request(app)
      .put("/subir")
      .attach("foto", PDF, { filename: "equipo.jpg", contentType: "image/jpeg" });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain("JPG, JPEG o PNG");
  });
});
