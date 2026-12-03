// Motores puros del módulo Piscinas: volumen, evaluación (semáforo) y
// dosificación. Los rangos y fórmulas de estas pruebas son datos de ejemplo
// para ejercitar la lógica; los reales los carga CONTROL SAS en la app.
import { Prisma } from "@prisma/client";

import {
  MENSAJE_REVISION_TECNICA,
  calcularDosis,
  convertirUnidad,
  direccionNecesaria,
  leerCondiciones,
  type FormulaCalculable,
} from "../../src/utils/piscinas/dosificacion";
import { empeora, evaluarResultado, seleccionarRango, type RangoEvaluable } from "../../src/utils/piscinas/evaluacion";
import { calcularVolumen, profundidadPromedio, volumenParaDosificar } from "../../src/utils/piscinas/volumen";
import { EditarProductoQuimicoDTO, ProductoQuimicoDTO } from "../../src/model/Piscinas";

describe("volumen de estanques", () => {
  it("rectangular: largo × ancho × profundidad promedio, en m³ y litros", () => {
    const r = calcularVolumen({ forma: "RECTANGULAR", largoM: 25, anchoM: 12.5, profundidadPromedioM: 1.4 });
    expect(r).toMatchObject({ ok: true, metodo: "RECTANGULAR", aproximado: false });
    if (!r.ok) throw new Error();
    expect(r.volumenM3.toString()).toBe("437.5");
    expect(r.litros.toString()).toBe("437500");
  });

  it("circular: π × radio² × profundidad", () => {
    const r = calcularVolumen({ forma: "CIRCULAR", diametroM: 2, profundidadPromedioM: 1 });
    if (!r.ok) throw new Error(r.motivo);
    expect(r.volumenM3.toString()).toBe("3.142");
  });

  it("sin profundidad promedio usa mínima y máxima, marcado como aproximado", () => {
    expect(profundidadPromedio({ profundidadMinM: 1, profundidadMaxM: 2 })).toEqual({
      valor: new Prisma.Decimal(1.5),
      aproximado: true,
    });
    const r = calcularVolumen({ forma: "RECTANGULAR", largoM: 10, anchoM: 5, profundidadMinM: 1, profundidadMaxM: 2 });
    expect(r).toMatchObject({ ok: true, aproximado: true });
  });

  it("por zonas con superficie conocida: suma exacta", () => {
    const r = calcularVolumen({
      forma: "RECTANGULAR",
      zonas: [
        { areaM2: 100, profundidadPromedioM: 1.2 },
        { areaM2: 50, profundidadPromedioM: 2 },
      ],
    });
    if (!r.ok) throw new Error(r.motivo);
    expect(r.metodo).toBe("ZONAS");
    expect(r.aproximado).toBe(false);
    expect(r.volumenM3.toString()).toBe("220");
  });

  it("zonas sin superficie: reparte la superficie total en partes iguales y marca estimado", () => {
    const r = calcularVolumen({
      forma: "RECTANGULAR",
      largoM: 20,
      anchoM: 10,
      zonas: [{ profundidadPromedioM: 1 }, { profundidadPromedioM: 2 }],
    });
    if (!r.ok) throw new Error(r.motivo);
    expect(r.metodo).toBe("ZONAS_IGUALES_ESTIMADO");
    expect(r.aproximado).toBe(true);
    expect(r.volumenM3.toString()).toBe("300");
  });

  it("no inventa un volumen: irregular sin zonas, medidas faltantes o zonas que no cuadran", () => {
    expect(calcularVolumen({ forma: "IRREGULAR", profundidadPromedioM: 1 })).toMatchObject({ ok: false });
    expect(calcularVolumen({ forma: "RECTANGULAR", largoM: 10, profundidadPromedioM: 1 })).toMatchObject({ ok: false });
    expect(calcularVolumen({ forma: "CIRCULAR", diametroM: 4 })).toMatchObject({ ok: false });
    expect(
      calcularVolumen({
        forma: "RECTANGULAR",
        largoM: 2,
        anchoM: 2,
        zonas: [{ areaM2: 10, profundidadPromedioM: 1 }, { profundidadPromedioM: 1 }],
      }),
    ).toMatchObject({ ok: false });
  });

  it("solo el volumen confirmado sirve para dosificar", () => {
    expect(volumenParaDosificar({ volumenConfirmadoM3: null })).toBeNull();
    expect(volumenParaDosificar({ volumenConfirmadoM3: "0" })).toBeNull();
    expect(volumenParaDosificar({ volumenConfirmadoM3: "420.5" })?.toString()).toBe("420.5");
  });
});

const rangoPh: RangoEvaluable = {
  id: 1,
  version: 3,
  minimo: 7.2,
  maximo: 7.8,
  objetivo: 7.4,
  criticoMinimo: 6.8,
  criticoMaximo: 8.2,
  fuente: "Protocolo de prueba",
  accionesRecomendadas: "Ajustar pH",
  vigenteDesde: new Date("2026-01-01T00:00:00Z"),
};

describe("evaluación de resultados", () => {
  it("verde dentro del rango, amarillo fuera, rojo más allá del crítico", () => {
    expect(evaluarResultado({ estadoDato: "MEDIDO", valor: 7.5, rango: rangoPh }).semaforo).toBe("VERDE");
    const bajo = evaluarResultado({ estadoDato: "MEDIDO", valor: 7.0, rango: rangoPh });
    expect(bajo).toMatchObject({ semaforo: "AMARILLO", direccion: "BAJO" });
    expect(bajo.desviacion?.toString()).toBe("0.2");
    expect(evaluarResultado({ estadoDato: "MEDIDO", valor: 8.5, rango: rangoPh })).toMatchObject({ semaforo: "ROJO", direccion: "ALTO" });
  });

  it("cero es un resultado medido (no 'no medido')", () => {
    const rango: RangoEvaluable = { ...rangoPh, minimo: 1, maximo: 3, criticoMinimo: 0.5, criticoMaximo: null };
    expect(evaluarResultado({ estadoDato: "MEDIDO", valor: 0, rango })).toMatchObject({ semaforo: "ROJO" });
  });

  it("gris cuando no se midió, el dato es inválido o no hay rango", () => {
    expect(evaluarResultado({ estadoDato: "NO_MEDIDO", rango: rangoPh }).semaforo).toBe("GRIS");
    expect(evaluarResultado({ estadoDato: "INVALIDO", valor: 7, rango: rangoPh }).semaforo).toBe("GRIS");
    expect(evaluarResultado({ estadoDato: "MEDIDO", valor: 7, rango: null }).semaforo).toBe("GRIS");
  });

  it("guarda la versión del rango usada (el historial no cambia si cambia la regla)", () => {
    const e = evaluarResultado({ estadoDato: "MEDIDO", valor: 7.5, rango: rangoPh });
    expect(e.snapshot).toMatchObject({ rangoVersionId: 1, rangoVersion: 3, minimo: "7.2", maximo: "7.8", fuente: "Protocolo de prueba" });
  });

  it("elige el rango vigente: específico del tipo de estanque sobre el general, y la versión más reciente", () => {
    const general = { ...rangoPh, id: 10, version: 1, tipoEstanque: null };
    const jacuzziViejo = { ...rangoPh, id: 11, version: 2, tipoEstanque: "JACUZZI", vigenteHasta: new Date("2026-06-01T00:00:00Z") };
    const jacuzzi = { ...rangoPh, id: 12, version: 3, tipoEstanque: "JACUZZI", vigenteDesde: new Date("2026-06-01T00:00:00Z") };
    const rangos = [general, jacuzziViejo, jacuzzi];
    expect(seleccionarRango(rangos, "JACUZZI", new Date("2026-07-01T00:00:00Z"))?.id).toBe(12);
    expect(seleccionarRango(rangos, "JACUZZI", new Date("2026-03-01T00:00:00Z"))?.id).toBe(11);
    expect(seleccionarRango(rangos, "PISCINA", new Date("2026-07-01T00:00:00Z"))?.id).toBe(10);
    expect(seleccionarRango([], "PISCINA", new Date())).toBeNull();
  });

  it("detecta cuándo una alerta empeora", () => {
    expect(empeora("AMARILLO", "ROJO")).toBe(true);
    expect(empeora("ROJO", "AMARILLO")).toBe(false);
  });
});

const formulaBase: FormulaCalculable = {
  id: 5,
  version: 2,
  estado: "VALIDADA",
  direccion: "SUBIR",
  dosisReferencia: 100,
  unidadDosis: "g",
  volumenReferenciaM3: 10,
  cambioReferencia: 0.1,
  dosisMaximaPorM3: null,
  condicionesJson: [{ parametroCodigo: "ALCALINIDAD", minimo: 80, maximo: 120 }],
  requiereAprobacion: false,
  tiempoEsperaHoras: 4,
  fuente: "Ficha técnica de prueba",
};
const lecturasOk = new Map([["ALCALINIDAD", { estadoDato: "MEDIDO", valor: 100 }]]);

describe("dosificación", () => {
  it("calcula con el modelo lineal declarado en la fórmula validada", () => {
    const r = calcularDosis({ volumenConfirmadoM3: 400, valorActual: 7.0, objetivo: 7.4, formula: formulaBase, lecturas: lecturasOk });
    if (!r.ok) throw new Error(r.motivo);
    // 100 g × (400/10) × (0.4/0.1) = 16 000 g
    expect(r.cantidadRecomendada.toString()).toBe("16000");
    expect(r.cantidadAAplicar.toString()).toBe("16000");
    expect(r.unidad).toBe("g");
    expect(r.escalonado).toBe(false);
    expect(r.requiereAprobacion).toBe(false);
    expect(r.traza).toMatchObject({ formulaId: 5, formulaVersion: 2, fuente: "Ficha técnica de prueba", tiempoEsperaHoras: 4 });
  });

  it("revisión técnica cuando falta cualquier dato: nunca una dosis inventada", () => {
    const casos = [
      { volumenConfirmadoM3: null, formula: formulaBase },
      { volumenConfirmadoM3: 400, formula: null },
      { volumenConfirmadoM3: 400, formula: { ...formulaBase, estado: "BORRADOR" } },
      { volumenConfirmadoM3: 400, formula: { ...formulaBase, direccion: "BAJAR" } },
      { volumenConfirmadoM3: 400, formula: { ...formulaBase, cambioReferencia: 0 } },
    ];
    for (const caso of casos) {
      const r = calcularDosis({ ...caso, valorActual: 7.0, objetivo: 7.4, lecturas: lecturasOk });
      expect(r.ok).toBe(false);
    }
    expect(calcularDosis({ volumenConfirmadoM3: 400, valorActual: 7.0, objetivo: null, formula: formulaBase, lecturas: lecturasOk }).ok).toBe(false);
    expect(MENSAJE_REVISION_TECNICA).toBe("Se requiere revisión técnica antes de determinar la dosificación");
  });

  it("el pH depende de la alcalinidad: sin ella medida y en rango, va a revisión", () => {
    const sin = calcularDosis({ volumenConfirmadoM3: 400, valorActual: 7.0, objetivo: 7.4, formula: formulaBase, lecturas: new Map() });
    expect(sin).toMatchObject({ ok: false });
    if (!sin.ok) expect(sin.motivo).toContain("ALCALINIDAD");
    const fuera = calcularDosis({
      volumenConfirmadoM3: 400,
      valorActual: 7.0,
      objetivo: 7.4,
      formula: formulaBase,
      lecturas: new Map([["ALCALINIDAD", { estadoDato: "MEDIDO", valor: 40 }]]),
    });
    expect(fuera).toMatchObject({ ok: false });
  });

  it("escalona y pide aprobación si supera el máximo por aplicación; lo crítico siempre pide aprobación", () => {
    const r = calcularDosis({
      volumenConfirmadoM3: 400,
      valorActual: 7.0,
      objetivo: 7.4,
      formula: { ...formulaBase, dosisMaximaPorM3: 10 },
      lecturas: lecturasOk,
    });
    if (!r.ok) throw new Error(r.motivo);
    expect(r.cantidadAAplicar.toString()).toBe("4000");
    expect(r.escalonado).toBe(true);
    expect(r.requiereAprobacion).toBe(true);

    const critica = calcularDosis({ volumenConfirmadoM3: 400, valorActual: 7.0, objetivo: 7.4, formula: formulaBase, lecturas: lecturasOk, critica: true });
    expect(critica).toMatchObject({ ok: true, requiereAprobacion: true });
  });

  it("dirección, condiciones y unidades", () => {
    expect(direccionNecesaria(7.0, 7.4)).toBe("SUBIR");
    expect(direccionNecesaria(8, 7.4)).toBe("BAJAR");
    expect(direccionNecesaria(7.4, 7.4)).toBeNull();
    expect(leerCondiciones([{ parametroCodigo: "alcalinidad", minimo: 80 }, { nada: 1 }])).toEqual([
      { parametroCodigo: "ALCALINIDAD", minimo: 80, maximo: null },
    ]);
    expect(convertirUnidad(1500, "g", "kg")?.toString()).toBe("1.5");
    expect(convertirUnidad(2, "L", "ml")?.toString()).toBe("2000");
    expect(convertirUnidad(2, "kg", "L")).toBeNull();
  });
});

describe("ficha de producto químico", () => {
  const base = { categoria: "DESINFECTANTE", epp: [] };
  it("pide un insumo del catálogo o uno nuevo, no ambos ni ninguno", () => {
    expect(ProductoQuimicoDTO.safeParse({ ...base, insumoId: 3 }).success).toBe(true);
    expect(ProductoQuimicoDTO.safeParse({ ...base, insumoNuevo: { nombre: "Cloro", unidad: "kg" } }).success).toBe(true);
    expect(ProductoQuimicoDTO.safeParse(base).success).toBe(false);
    expect(ProductoQuimicoDTO.safeParse({ ...base, insumoId: 3, insumoNuevo: { nombre: "Cloro", unidad: "kg" } }).success).toBe(false);
    expect(ProductoQuimicoDTO.safeParse({ ...base, insumoNuevo: { nombre: "Cloro", unidad: "" } }).success).toBe(false);
  });

  it("editar la ficha no cambia el insumo", () => {
    expect(EditarProductoQuimicoDTO.safeParse({ insumoId: 4 }).success).toBe(false);
    expect(EditarProductoQuimicoDTO.safeParse({ fabricante: "Otro" }).success).toBe(true);
  });
});
