// Motor de cálculo de cotizaciones. Los tratamientos de estas pruebas son
// ejemplos para ejercitar la lógica; los reales los valida contabilidad.
import { Prisma } from "@prisma/client";

import {
  calcularCotizacion,
  prorratear,
  totalesComoTexto,
  validarTratamiento,
  type TratamientoCalculo,
} from "../../src/utils/comercial/calculo";

const ivaSobreAiu: TratamientoCalculo = {
  codigo: "SERV_AIU",
  nombre: "Servicio con AIU, IVA sobre AIU",
  modoAiu: "ADICIONADO",
  administracionPct: 10,
  imprevistosPct: 0,
  utilidadPct: 0,
  baseIva: "AIU",
  tarifaIvaPct: 19,
};
const ivaPleno: TratamientoCalculo = {
  codigo: "SUMINISTRO",
  nombre: "Suministro con IVA pleno",
  modoAiu: "NO_APLICA",
  administracionPct: 0,
  imprevistosPct: 0,
  utilidadPct: 0,
  baseIva: "SUBTOTAL",
  tarifaIvaPct: 19,
};
const sinImpuestos: TratamientoCalculo = {
  codigo: "EXCLUIDO",
  nombre: "Sin AIU ni IVA",
  modoAiu: "NO_APLICA",
  administracionPct: 0,
  imprevistosPct: 0,
  utilidadPct: 0,
  baseIva: "NINGUNA",
  tarifaIvaPct: 0,
};

describe("cálculo de cotizaciones", () => {
  it("reproduce el caso de control del prototipo: 125.878 → 140.858", () => {
    const r = calcularCotizacion([{ descripcion: "Instalación de cerradura", cantidad: 1, precioUnitario: 125878, tratamiento: ivaSobreAiu }]);
    expect(r.subtotal.toString()).toBe("125878");
    expect(r.aiu.toString()).toBe("12588");
    expect(r.precioAntesImpuestos.toString()).toBe("138466");
    expect(r.iva.toString()).toBe("2392");
    expect(r.total.toString()).toBe("140858");
  });

  it("mezcla tratamientos en una misma cotización sin aplicar IVA sobre AIU a todo", () => {
    const r = calcularCotizacion([
      { descripcion: "Mano de obra", cantidad: 1, precioUnitario: 100000, tratamiento: ivaSobreAiu },
      { descripcion: "Materiales", cantidad: 2, precioUnitario: 50000, tratamiento: ivaPleno },
      { descripcion: "Transporte", cantidad: 1, precioUnitario: 20000, tratamiento: sinImpuestos },
    ]);
    // Servicio: 100.000 + AIU 10.000 + IVA 1.900 = 111.900
    // Materiales: 100.000 + IVA 19.000 = 119.000
    // Transporte: 20.000
    expect(r.grupos).toHaveLength(3);
    expect(r.aiu.toString()).toBe("10000");
    expect(r.iva.toString()).toBe("20900");
    expect(r.total.toString()).toBe("250900");
    expect(r.lineas.map((l) => l.total.toString())).toEqual(["111900", "119000", "20000"]);
  });

  it("AIU incluido en el precio: lo desglosa sin cobrarlo dos veces", () => {
    const incluido: TratamientoCalculo = { ...ivaSobreAiu, codigo: "INCL", modoAiu: "INCLUIDO", administracionPct: 5, imprevistosPct: 2, utilidadPct: 3, baseIva: "UTILIDAD" };
    const r = calcularCotizacion([{ descripcion: "Obra", cantidad: 1, precioUnitario: 110000, tratamiento: incluido }]);
    const g = r.grupos[0];
    expect(g.costoDirecto.toString()).toBe("100000");
    expect(g.aiu.toString()).toBe("10000");
    expect(g.aiuSumado).toBe(false);
    expect(r.precioAntesImpuestos.toString()).toBe("110000");
    // IVA 19 % sobre la utilidad (3.000) = 570
    expect(r.iva.toString()).toBe("570");
    expect(r.total.toString()).toBe("110570");
  });

  it("A, I y U por separado, con descuentos y cantidades decimales", () => {
    const aiu: TratamientoCalculo = { ...ivaSobreAiu, codigo: "AIU3", administracionPct: 8, imprevistosPct: 2, utilidadPct: 5, baseIva: "UTILIDAD" };
    const r = calcularCotizacion([{ descripcion: "Pintura", cantidad: "12.5", precioUnitario: 18000, descuento: 5000, tratamiento: aiu }]);
    // bruto 225.000 − 5.000 = 220.000; A 17.600, I 4.400, U 11.000; IVA 19 % de 11.000 = 2.090
    expect(r.descuentos.toString()).toBe("5000");
    expect(r.aiu.toString()).toBe("33000");
    expect(r.iva.toString()).toBe("2090");
    expect(r.total.toString()).toBe("255090");
  });

  it("las líneas de un mismo tratamiento suman exacto el total del grupo", () => {
    const r = calcularCotizacion([
      { descripcion: "A", cantidad: 1, precioUnitario: 33333, tratamiento: ivaSobreAiu },
      { descripcion: "B", cantidad: 1, precioUnitario: 33333, tratamiento: ivaSobreAiu },
      { descripcion: "C", cantidad: 1, precioUnitario: 33334, tratamiento: ivaSobreAiu },
    ]);
    const suma = r.lineas.reduce((a, l) => a.add(l.total), new Prisma.Decimal(0));
    expect(suma.equals(r.total)).toBe(true);
    expect(prorratear(new Prisma.Decimal(10), [new Prisma.Decimal(1), new Prisma.Decimal(1), new Prisma.Decimal(1)]).map(String)).toEqual(["4", "3", "3"]);
  });

  it("rechaza cotizaciones sin conceptos, cantidades negativas, descuentos mayores y configuraciones tributarias inválidas", () => {
    expect(() => calcularCotizacion([])).toThrow(/al menos un concepto/);
    expect(() => calcularCotizacion([{ descripcion: "X", cantidad: -1, precioUnitario: 10, tratamiento: ivaPleno }])).toThrow(/mayor que cero/);
    expect(() => calcularCotizacion([{ descripcion: "X", cantidad: 1, precioUnitario: -10, tratamiento: ivaPleno }])).toThrow(/negativo/);
    expect(() => calcularCotizacion([{ descripcion: "X", cantidad: 1, precioUnitario: 10, descuento: 11, tratamiento: ivaPleno }])).toThrow(/supera/);
    expect(() => validarTratamiento({ ...sinImpuestos, baseIva: "AIU", tarifaIvaPct: 19 })).toThrow(/requiere un tratamiento con AIU/);
    expect(() => validarTratamiento({ ...sinImpuestos, tarifaIvaPct: 19 })).toThrow(/tarifa debe ser 0/);
    expect(() => validarTratamiento({ ...ivaPleno, tarifaIvaPct: 0 })).toThrow(/tarifa de IVA/);
    expect(() => validarTratamiento({ ...ivaSobreAiu, administracionPct: 0 })).toThrow(/al menos un porcentaje/);
    expect(() => validarTratamiento({ ...ivaSobreAiu, tarifaIvaPct: 150 })).toThrow(/entre 0 y 100/);
  });

  it("serializa los totales como texto (sin coma flotante)", () => {
    const texto = totalesComoTexto(calcularCotizacion([{ descripcion: "X", cantidad: 1, precioUnitario: 125878, tratamiento: ivaSobreAiu }]));
    expect(texto.total).toBe("140858");
    expect(texto.grupos[0]).toMatchObject({ aiu: "12588", iva: "2392", aiuSumado: true });
  });
});
