// PDFs de los módulos Piscinas y Comercial: el pie de página no debe crear
// páginas en blanco (pasaba con cada texto del pie).
import { asegurarEspacio, nuevoDocumento, parrafo, seccion } from "../../src/utils/pdfModulo";

/** Páginas del PDF (objetos /Type /Page, sin contar /Pages). */
function paginas(pdf: Buffer): number {
  return (pdf.toString("latin1").match(/\/Type \/Page\b(?!s)/g) ?? []).length;
}

describe("PDF de los módulos", () => {
  it("un documento corto queda en una sola página con su pie", async () => {
    const { doc, terminar } = nuevoDocumento({ titulo: "Informe de prueba", subtitulo: "Conjunto A", firma: "CONTROL SAS" } as never);
    seccion(doc, "Resumen");
    parrafo(doc, "Contenido breve.");
    const pdf = await terminar();
    expect(paginas(pdf)).toBe(1);
  });

  it("con dos páginas de contenido salen dos páginas, no más", async () => {
    const { doc, terminar } = nuevoDocumento({ titulo: "Informe de prueba", subtitulo: "Conjunto A", firma: "CONTROL SAS" } as never);
    seccion(doc, "Primera parte");
    parrafo(doc, "Hoja uno.");
    asegurarEspacio(doc, 10_000);
    seccion(doc, "Segunda parte");
    parrafo(doc, "Hoja dos.");
    const pdf = await terminar();
    expect(paginas(pdf)).toBe(2);
  });
});
