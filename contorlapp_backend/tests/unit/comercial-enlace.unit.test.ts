// Página pública de la cotización, estados calculados y vencimiento.
import { estadoVisibleCotizacion, finDelDiaColombia, hashToken } from "../../src/services/comercial/CotizacionService";
import { paginaCotizacion, type VistaPublica } from "../../src/services/comercial/EnlaceCotizacionService";
import { DecisionPublicaDTO } from "../../src/model/Comercial";
import { rutaSinCorsGlobal } from "../../src/utils/origenesPermitidos";

const vista: VistaPublica = {
  empresa: "CONTROL SAS",
  linea: "Control Instalo",
  colorPrincipal: "#006633",
  colorAcento: "#FFDB35",
  codigo: "CI-COT-2026-0001",
  version: 1,
  titulo: "<script>alert(1)</script>",
  objeto: null,
  alcance: "Alcance \"con comillas\" & símbolos",
  cliente: "Conjunto <b>A</b>",
  items: [{ descripcion: "<img src=x onerror=1>", unidad: "UND", cantidad: "1", valorUnitario: "$100", valor: "$100" }],
  subtotal: "$100",
  aiu: "$0",
  iva: "$0",
  total: "$100",
  condiciones: null,
  inclusiones: null,
  exclusiones: null,
  formaPago: null,
  tiempoEjecucion: null,
  garantia: null,
  fechaEmision: "1 dic 2026",
  vigenteHasta: "16 dic 2026",
  respuesta: null,
};

describe("página pública de cotización", () => {
  it("escapa todo el texto (no se puede inyectar HTML ni scripts)", () => {
    const html = paginaCotizacion({ estado: "VIGENTE", enlaceId: 1, vista }, "a".repeat(43));
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Conjunto &lt;b&gt;A&lt;/b&gt;");
    expect(html).toContain('action="' + "a".repeat(43) + '/decision"');
    expect(html).toContain("No es una firma electrónica certificada");
  });

  it("si ya hay respuesta no muestra el formulario; si no está disponible, solo el mensaje", () => {
    const respondida = paginaCotizacion({ estado: "RESPONDIDA", enlaceId: 1, vista: { ...vista, respuesta: { decision: "APROBADA", nombre: "Ana", fecha: "2 dic 2026" } } }, "t".repeat(43));
    expect(respondida).not.toContain("<form");
    expect(respondida).toContain("aprobada");
    const no = paginaCotizacion({ estado: "NO_DISPONIBLE", mensaje: "La cotización venció." }, "x");
    expect(no).toContain("La cotización venció.");
    expect(no).not.toContain("TOTAL");
  });

  it("para aprobar exige marcar la aceptación; para rechazar o pedir cambios, el motivo", () => {
    expect(DecisionPublicaDTO.safeParse({ decision: "APROBADA", nombre: "Ana Pérez" }).success).toBe(false);
    expect(DecisionPublicaDTO.safeParse({ decision: "APROBADA", nombre: "Ana Pérez", acepto: "si" }).success).toBe(true);
    expect(DecisionPublicaDTO.safeParse({ decision: "RECHAZADA", nombre: "Ana Pérez" }).success).toBe(false);
  });
});

describe("estados calculados y vencimiento", () => {
  it("vencida y pendiente de respuesta se calculan, no se guardan", () => {
    const ayer = new Date(Date.now() - 86_400_000);
    const manana = new Date(Date.now() + 86_400_000);
    expect(estadoVisibleCotizacion("ENVIADA", { estado: "EMITIDA", fechaVencimiento: manana })).toBe("PENDIENTE_RESPUESTA");
    expect(estadoVisibleCotizacion("ENVIADA", { estado: "EMITIDA", fechaVencimiento: ayer })).toBe("VENCIDA");
    expect(estadoVisibleCotizacion("AUTORIZADA", { estado: "EMITIDA", fechaVencimiento: manana })).toBe("EMITIDA");
    expect(estadoVisibleCotizacion("AUTORIZADA", { estado: "BORRADOR", fechaVencimiento: null })).toBe("AUTORIZADA");
    expect(estadoVisibleCotizacion("APROBADA", { estado: "APROBADA", fechaVencimiento: ayer })).toBe("APROBADA");
  });

  it("la vigencia vence al final del día en Colombia", () => {
    // Emitida el 1 dic 2026 a las 9 p. m. en Bogotá (2 dic 02:00 UTC), 15 días → 16 dic 23:59:59.999 Bogotá.
    expect(finDelDiaColombia(new Date("2026-12-02T02:00:00Z"), 15).toISOString()).toBe("2026-12-17T04:59:59.999Z");
  });

  it("el token se guarda como hash, nunca en claro", () => {
    const hash = hashToken("token-de-prueba");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("token-de-prueba");
  });
});

describe("formulario público y CORS", () => {
  it("la página pública no pasa por el filtro CORS global (su formulario llega con Origin: null)", () => {
    expect(rutaSinCorsGlobal("/publico/cotizaciones/abc/decision")).toBe(true);
    expect(rutaSinCorsGlobal("/publico/cotizaciones/abc")).toBe(true);
    expect(rutaSinCorsGlobal("/comercial/cotizaciones/1")).toBe(false);
    expect(rutaSinCorsGlobal("/auth/login")).toBe(false);
    expect(rutaSinCorsGlobal("/publico/otra")).toBe(false);
  });

  it("en el celular cada concepto se lee con su etiqueta", () => {
    const html = paginaCotizacion({ estado: "VIGENTE", enlaceId: 1, vista }, "a".repeat(43));
    expect(html).toContain('data-l="Valor unitario"');
    expect(html).toContain("@media (max-width:560px)");
  });
});
