// src/utils/pdfModulo.ts
//
// Piezas de PDF (pdfkit) compartidas por los documentos de los módulos
// Piscinas y Comercial: encabezado de marca, secciones, tablas con salto de
// página y encabezado repetido, gráfica de líneas simple y pie con el lema.
// Mismo estilo base que el informe mensual (src/services/InformeMensualPdf.ts).
import PDFDocument from "pdfkit";

import { limpiarTexto } from "../services/InformeMensualPdf";
import { INFORME_LOGO_JPEG_BASE64 } from "./informeLogo";

export const LEMA_CORPORATIVO = "Más que un servicio, un compromiso";

export const COLORES = {
  tinta: "#293438",
  suave: "#F5F7F7",
  linea: "#D9D9D9",
  apagado: "#5B6267",
  verde: "#006633",
  amarillo: "#FFDB35",
  rojo: "#B42318",
  ambar: "#B7791F",
  blanco: "#FFFFFF",
};

const PAGE_W = 612;
const PAGE_H = 792;
export const MARGEN = 46;
export const ANCHO = PAGE_W - MARGEN * 2;
const ABAJO = PAGE_H - 60;

export type Documento = PDFKit.PDFDocument;

export type Marca = {
  titulo: string;
  subtitulo?: string;
  /** Línea de negocio o empresa que firma el documento (CONTROL SAS · Control Instalo). */
  firma: string;
  codigo?: string;
  /** Logo propio (PNG/JPG) de la línea; si no hay, el corporativo. */
  logo?: Buffer | null;
  colorPrincipal?: string;
  colorAcento?: string;
};

export function t(valor: unknown): string {
  return limpiarTexto(valor);
}

/** Crea el documento y devuelve una función que lo cierra y entrega el PDF completo. */
export function nuevoDocumento(marca: Marca): { doc: Documento; terminar: () => Promise<Buffer> } {
  const doc = new PDFDocument({ size: "LETTER", margins: { top: 40, bottom: 40, left: MARGEN, right: MARGEN }, bufferPages: true });
  const partes: Buffer[] = [];
  doc.on("data", (parte: Buffer) => partes.push(parte));
  const fin = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(partes)));
    doc.on("error", reject);
  });
  encabezado(doc, marca);
  return {
    doc,
    terminar: async () => {
      pieDePagina(doc, marca);
      doc.end();
      return fin;
    },
  };
}

function encabezado(doc: Documento, marca: Marca) {
  const principal = marca.colorPrincipal ?? COLORES.verde;
  const acento = marca.colorAcento ?? COLORES.amarillo;
  doc.save();
  doc.rect(0, 0, PAGE_W, 96).fill(principal);
  doc.rect(0, 96, PAGE_W, 5).fill(acento);
  doc.restore();
  try {
    const logo = marca.logo ?? Buffer.from(INFORME_LOGO_JPEG_BASE64, "base64");
    doc.image(logo, MARGEN, 18, { fit: [70, 60] });
  } catch {
    // Sin logo legible: el encabezado sigue con texto.
  }
  doc.fillColor(COLORES.blanco).font("Helvetica-Bold").fontSize(10).text(t(marca.firma), MARGEN + 84, 20, { width: ANCHO - 84 });
  doc.font("Helvetica-Bold").fontSize(18).text(t(marca.titulo), MARGEN + 84, 36, { width: ANCHO - 84 });
  if (marca.subtitulo) {
    doc.font("Helvetica").fontSize(9).fillColor(acento).text(t(marca.subtitulo), MARGEN + 84, 62, { width: ANCHO - 84 });
  }
  if (marca.codigo) {
    doc.font("Helvetica-Bold").fontSize(10).fillColor(COLORES.blanco).text(t(marca.codigo), MARGEN, 80, { width: ANCHO, align: "right" });
  }
  doc.fillColor(COLORES.tinta);
  doc.y = 116;
}

function pieDePagina(doc: Documento, marca: Marca) {
  const rango = doc.bufferedPageRange();
  for (let i = rango.start; i < rango.start + rango.count; i++) {
    doc.switchToPage(i);
    // El pie va dentro del margen inferior: sin soltarlo, pdfkit cree que no
    // cabe y agrega una página en blanco por cada texto del pie.
    const margenInferior = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.save();
    doc.moveTo(MARGEN, PAGE_H - 46).lineTo(PAGE_W - MARGEN, PAGE_H - 46).lineWidth(2).stroke(marca.colorPrincipal ?? COLORES.verde);
    doc.restore();
    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor(COLORES.apagado)
      .text(t(`CONTROL SAS · ${LEMA_CORPORATIVO}${marca.codigo ? ` · ${marca.codigo}` : ""}`), MARGEN, PAGE_H - 40, {
        width: ANCHO - 60,
        lineBreak: false,
      })
      .text(`${i - rango.start + 1} / ${rango.count}`, PAGE_W - MARGEN - 60, PAGE_H - 40, { width: 60, align: "right", lineBreak: false });
    doc.page.margins.bottom = margenInferior;
  }
}

export function asegurarEspacio(doc: Documento, alto: number) {
  if (doc.y + alto > ABAJO) {
    doc.addPage();
    doc.y = 50;
  }
}

export function seccion(doc: Documento, titulo: string, color = COLORES.verde) {
  asegurarEspacio(doc, 50);
  doc.moveDown(0.6);
  const y = doc.y;
  doc.font("Helvetica-Bold").fontSize(11).fillColor(color).text(t(titulo.toUpperCase()), MARGEN, y, { width: ANCHO });
  doc.save();
  doc.moveTo(MARGEN, doc.y + 2).lineTo(MARGEN + ANCHO, doc.y + 2).lineWidth(1.5).stroke(COLORES.amarillo);
  doc.restore();
  doc.moveDown(0.6);
  doc.fillColor(COLORES.tinta);
}

export function parrafo(doc: Documento, texto: string, opciones: { tamano?: number; color?: string; negrita?: boolean } = {}) {
  if (!texto) return;
  const limpio = t(texto);
  doc.font(opciones.negrita ? "Helvetica-Bold" : "Helvetica").fontSize(opciones.tamano ?? 9.5);
  asegurarEspacio(doc, Math.min(200, doc.heightOfString(limpio, { width: ANCHO }) + 6));
  doc.fillColor(opciones.color ?? COLORES.tinta).text(limpio, MARGEN, doc.y, { width: ANCHO });
  doc.moveDown(0.3);
}

/** Pares etiqueta: valor en dos columnas. */
export function datos(doc: Documento, pares: Array<[string, unknown]>) {
  const visibles = pares.filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "");
  const mitad = ANCHO / 2 - 6;
  for (let i = 0; i < visibles.length; i += 2) {
    asegurarEspacio(doc, 30);
    const y = doc.y;
    let alto = 0;
    for (let j = 0; j < 2 && i + j < visibles.length; j++) {
      const [etiqueta, valor] = visibles[i + j];
      const x = MARGEN + j * (mitad + 12);
      doc.font("Helvetica-Bold").fontSize(8).fillColor(COLORES.apagado).text(t(etiqueta), x, y, { width: mitad });
      doc.font("Helvetica").fontSize(9.5).fillColor(COLORES.tinta).text(t(valor), x, doc.y, { width: mitad });
      alto = Math.max(alto, doc.y - y);
    }
    doc.y = y + alto + 4;
  }
}

export type Columna = { titulo: string; ancho: number; alinear?: "left" | "right" | "center" };

/** Tabla con encabezado repetido en cada página. `anchos` en proporción (se escalan al ancho útil). */
export function tabla(doc: Documento, columnas: Columna[], filas: Array<Array<unknown>>, opciones: { color?: string; colorFila?: (fila: number) => string | null } = {}) {
  const total = columnas.reduce((a, c) => a + c.ancho, 0);
  const anchos = columnas.map((c) => (c.ancho / total) * ANCHO);
  const color = opciones.color ?? COLORES.verde;

  const pintarEncabezado = () => {
    const y = doc.y;
    doc.font("Helvetica-Bold").fontSize(8);
    const alto = Math.max(...columnas.map((c, i) => doc.heightOfString(t(c.titulo), { width: anchos[i] - 8 }))) + 8;
    doc.save().rect(MARGEN, y, ANCHO, alto).fill(color).restore();
    let x = MARGEN;
    columnas.forEach((c, i) => {
      doc.fillColor(COLORES.blanco).text(t(c.titulo), x + 4, y + 4, { width: anchos[i] - 8, align: c.alinear ?? "left" });
      x += anchos[i];
    });
    doc.y = y + alto;
  };

  asegurarEspacio(doc, 40);
  pintarEncabezado();
  filas.forEach((fila, indice) => {
    doc.font("Helvetica").fontSize(8.5);
    const textos = fila.map((v) => t(v ?? ""));
    const alto = Math.max(...textos.map((tx, i) => doc.heightOfString(tx || " ", { width: anchos[i] - 8 }))) + 8;
    if (doc.y + alto > ABAJO) {
      doc.addPage();
      doc.y = 50;
      pintarEncabezado();
      // El encabezado deja la letra en negrita: la fila sigue en la normal.
      doc.font("Helvetica").fontSize(8.5);
    }
    const y = doc.y;
    const fondo = opciones.colorFila?.(indice) ?? (indice % 2 ? COLORES.suave : null);
    if (fondo) doc.save().rect(MARGEN, y, ANCHO, alto).fill(fondo).restore();
    let x = MARGEN;
    textos.forEach((tx, i) => {
      doc.fillColor(COLORES.tinta).text(tx, x + 4, y + 4, { width: anchos[i] - 8, align: columnas[i].alinear ?? "left" });
      x += anchos[i];
    });
    doc.save().moveTo(MARGEN, y + alto).lineTo(MARGEN + ANCHO, y + alto).lineWidth(0.5).stroke(COLORES.linea).restore();
    doc.y = y + alto;
  });
  doc.moveDown(0.5);
}

/** Gráfica de líneas simple: puntos (fecha, valor) con banda del rango permitido. */
export function graficaLineas(
  doc: Documento,
  titulo: string,
  puntos: Array<{ fecha: Date; valor: number }>,
  rango: { minimo?: number | null; maximo?: number | null } = {},
) {
  if (puntos.length < 2) return;
  const alto = 110;
  asegurarEspacio(doc, alto + 30);
  doc.font("Helvetica-Bold").fontSize(9).fillColor(COLORES.tinta).text(t(titulo), MARGEN, doc.y);
  const y0 = doc.y + 4;
  const x0 = MARGEN + 30;
  const ancho = ANCHO - 40;
  const valores = puntos.map((p) => p.valor);
  const extremos = [...valores, rango.minimo ?? valores[0], rango.maximo ?? valores[0]];
  let min = Math.min(...extremos);
  let max = Math.max(...extremos);
  if (max === min) {
    max += 1;
    min -= 1;
  }
  const sinNegativos = min >= 0;
  const margen = (max - min) * 0.1;
  min -= margen;
  max += margen;
  // Valores que no pueden ser negativos (concentraciones): el eje no baja de 0.
  if (sinNegativos && min < 0) min = 0;
  const tiempos = puntos.map((p) => p.fecha.getTime());
  const t0 = Math.min(...tiempos);
  const t1 = Math.max(...tiempos) === t0 ? t0 + 1 : Math.max(...tiempos);
  const xDe = (ms: number) => x0 + ((ms - t0) / (t1 - t0)) * ancho;
  const yDe = (v: number) => y0 + alto - ((v - min) / (max - min)) * alto;

  doc.save();
  doc.rect(x0, y0, ancho, alto).lineWidth(0.5).stroke(COLORES.linea);
  if (rango.minimo != null && rango.maximo != null) {
    doc.rect(x0, yDe(rango.maximo), ancho, yDe(rango.minimo) - yDe(rango.maximo)).fillOpacity(0.15).fill(COLORES.verde);
    doc.fillOpacity(1);
  }
  doc.font("Helvetica").fontSize(7).fillColor(COLORES.apagado);
  doc.text(max.toFixed(2), MARGEN, y0 - 3, { width: 28, align: "right" });
  doc.text(min.toFixed(2), MARGEN, y0 + alto - 6, { width: 28, align: "right" });
  const ordenados = [...puntos].sort((a, b) => a.fecha.getTime() - b.fecha.getTime());
  doc.moveTo(xDe(ordenados[0].fecha.getTime()), yDe(ordenados[0].valor));
  for (const p of ordenados.slice(1)) doc.lineTo(xDe(p.fecha.getTime()), yDe(p.valor));
  doc.lineWidth(1.2).stroke(COLORES.verde);
  for (const p of ordenados) {
    const fuera = (rango.minimo != null && p.valor < rango.minimo) || (rango.maximo != null && p.valor > rango.maximo);
    doc.circle(xDe(p.fecha.getTime()), yDe(p.valor), 1.8).fill(fuera ? COLORES.rojo : COLORES.verde);
  }
  doc.restore();
  doc.y = y0 + alto + 10;
}

export function fechaCorta(fecha: Date | null | undefined): string {
  if (!fecha) return "—";
  return new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "2-digit", month: "short", year: "numeric" }).format(fecha);
}

export function fechaHora(fecha: Date | null | undefined): string {
  if (!fecha) return "—";
  return new Intl.DateTimeFormat("es-CO", {
    timeZone: "America/Bogota",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(fecha);
}
