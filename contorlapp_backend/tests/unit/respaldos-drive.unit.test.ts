import {
  diasDeRetencion,
  ejecutar,
  esNombreDeRespaldo,
  respaldosVencidos,
  type RespaldoEnDrive,
} from "../../src/herramientas/respaldosDrive";

const ahora = new Date("2026-12-04T08:00:00Z");

function respaldo(name: string, haceDias: number): RespaldoEnDrive {
  return {
    id: name,
    name,
    createdTime: new Date(ahora.getTime() - haceDias * 24 * 60 * 60 * 1000).toISOString(),
  };
}

describe("respaldos en Drive", () => {
  test("solo reconoce los archivos que crea respaldar-bd.sh", () => {
    expect(esNombreDeRespaldo("controlapp_2026-12-04_0300.dump.gpg")).toBe(true);
    expect(esNombreDeRespaldo("controlapp_2026-12-04_0300.dump")).toBe(false);
    expect(esNombreDeRespaldo("otra_cosa.dump.gpg")).toBe(false);
    expect(esNombreDeRespaldo("../controlapp_x.dump.gpg")).toBe(false);
    expect(esNombreDeRespaldo("controlapp_a\\b.dump.gpg")).toBe(false);
  });

  test("borra los que pasaron la retención y deja los recientes", () => {
    const lista = [
      respaldo("controlapp_reciente.dump.gpg", 1),
      respaldo("controlapp_29.dump.gpg", 29),
      respaldo("controlapp_31.dump.gpg", 31),
      respaldo("controlapp_90.dump.gpg", 90),
    ];
    expect(respaldosVencidos(lista, 30, ahora).map((r) => r.name)).toEqual([
      "controlapp_31.dump.gpg",
      "controlapp_90.dump.gpg",
    ]);
  });

  test("nunca borra el respaldo más reciente aunque sea viejo", () => {
    const lista = [respaldo("controlapp_viejo.dump.gpg", 60), respaldo("controlapp_mas-viejo.dump.gpg", 70)];
    expect(respaldosVencidos(lista, 30, ahora).map((r) => r.name)).toEqual(["controlapp_mas-viejo.dump.gpg"]);
    expect(respaldosVencidos([respaldo("controlapp_unico.dump.gpg", 400)], 30, ahora)).toEqual([]);
  });

  test("no toca archivos ajenos de la carpeta", () => {
    const lista = [
      respaldo("controlapp_nuevo.dump.gpg", 0),
      respaldo("nota-de-alguien.txt", 100),
    ];
    expect(respaldosVencidos(lista, 30, ahora)).toEqual([]);
  });

  test("retención por defecto de 30 días si la variable falta o es inválida", () => {
    expect(diasDeRetencion(undefined)).toBe(30);
    expect(diasDeRetencion("")).toBe(30);
    expect(diasDeRetencion("0")).toBe(30);
    expect(diasDeRetencion("abc")).toBe(30);
    expect(diasDeRetencion("14")).toBe(14);
  });

  test("una acción desconocida explica el uso", async () => {
    await expect(ejecutar(["borrar-todo"])).rejects.toThrow(/Uso: respaldosDrive/);
    await expect(ejecutar([])).rejects.toThrow(/Uso: respaldosDrive/);
  });
});
