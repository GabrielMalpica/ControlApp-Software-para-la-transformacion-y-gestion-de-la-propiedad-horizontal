// Panel de una piscina y corrección de mediciones: de qué lado del rango
// quedó un valor y qué acepta el formulario de corrección.
import { CorregirMedicionDTO } from "../../src/model/Piscinas";
import { ladoDelRango } from "../../src/services/piscinas/ResumenPiscinaService";

describe("lado del rango", () => {
  it("distingue alto, bajo y dentro; los límites son parte del rango", () => {
    expect(ladoDelRango(8, 7.2, 7.8)).toBe("ALTO");
    expect(ladoDelRango(7, 7.2, 7.8)).toBe("BAJO");
    expect(ladoDelRango(7.2, 7.2, 7.8)).toBeNull();
    expect(ladoDelRango(7.8, 7.2, 7.8)).toBeNull();
  });

  it("un límite sin definir no se incumple y cero es un valor", () => {
    expect(ladoDelRango(50, 10, null)).toBeNull();
    expect(ladoDelRango(0, 1, 3)).toBe("BAJO");
    expect(ladoDelRango(0, null, 2)).toBeNull();
    expect(ladoDelRango(null, 1, 3)).toBeNull();
    expect(ladoDelRango(5, null, null)).toBeNull();
  });
});

describe("corregir una medición", () => {
  const resultados = [{ parametroId: 1, estadoDato: "MEDIDO", valor: 7.4 }];

  it("pide el motivo y todos los datos de cada parámetro", () => {
    expect(CorregirMedicionDTO.safeParse({ motivo: "Se digitó mal", resultados }).success).toBe(true);
    expect(CorregirMedicionDTO.safeParse({ motivo: "mal", resultados }).success).toBe(false);
    expect(CorregirMedicionDTO.safeParse({ motivo: "Se digitó mal", resultados: [] }).success).toBe(false);
    expect(
      CorregirMedicionDTO.safeParse({ motivo: "Se digitó mal", resultados: [{ parametroId: 1, estadoDato: "NO_MEDIDO" }] }).success,
    ).toBe(false);
    expect(CorregirMedicionDTO.safeParse({ motivo: "Se digitó mal", resultados: [...resultados, ...resultados] }).success).toBe(false);
  });

  it("no deja cambiar la fecha ni la piscina: eso sería otra medición", () => {
    expect(CorregirMedicionDTO.safeParse({ motivo: "Se digitó mal", resultados, fechaHora: "2026-12-01" }).success).toBe(false);
    expect(CorregirMedicionDTO.safeParse({ motivo: "Se digitó mal", resultados, piscinaId: 2 }).success).toBe(false);
  });
});
