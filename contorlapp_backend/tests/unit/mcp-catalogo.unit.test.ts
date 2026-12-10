// Salvaguardas del catalogo MCP (docs/mcp/MCP_INTEGRATION_GUIDELINES.md):
// fallan si alguien agrega una herramienta prohibida, sin scope valido, con
// entrada abierta a campos extra, que llame a Prisma o services directamente,
// o un modulo nuevo sin decision MCP.
import { readdirSync, readFileSync } from "fs";
import { join } from "path";

jest.mock("../../src/db/prisma", () => ({ prisma: {} }));

import { DECISIONES_POR_MODULO, HERRAMIENTAS, PATRONES_PROHIBIDOS } from "../../src/mcp/catalogo";
import { OPERACIONES_CONFIRMABLES } from "../../src/mcp/operaciones";
import { esScopeValido } from "../../src/mcp/scopes";
import { PermissionService } from "../../src/services/PermissionService";

describe("catalogo de herramientas MCP", () => {
  test("nombres unicos en snake_case y ninguno prohibido", () => {
    const nombres = HERRAMIENTAS.map((h) => h.nombre);
    expect(new Set(nombres).size).toBe(nombres.length);
    for (const nombre of nombres) {
      expect(nombre).toMatch(/^[a-z]+(_[a-z0-9]+)*$/);
      for (const patron of PATRONES_PROHIBIDOS) {
        expect({ nombre, prohibido: patron.test(nombre) }).toEqual({ nombre, prohibido: false });
      }
    }
  });

  test("cada herramienta declara scope valido, riesgo y version", () => {
    for (const h of HERRAMIENTAS) {
      if (h.scope !== "") expect({ h: h.nombre, valido: esScopeValido(h.scope) }).toEqual({ h: h.nombre, valido: true });
      expect(["LECTURA", "ESCRITURA", "ALTO_RIESGO"]).toContain(h.riesgo);
      expect(h.version).toBeGreaterThanOrEqual(1);
      expect(h.descripcion.length).toBeGreaterThan(20);
    }
  });

  test("las herramientas con scope vacio son solo las de confirmaciones", () => {
    expect(HERRAMIENTAS.filter((h) => h.scope === "").map((h) => h.nombre).sort()).toEqual([
      "cancelar_operacion",
      "confirmar_operacion",
      "estado_confirmacion",
      "listar_operaciones_pendientes",
    ]);
  });

  test("toda entrada es un objeto estricto (rechaza campos no declarados)", () => {
    for (const h of HERRAMIENTAS) {
      const tipo = (h.entrada as any)._zod.def.catchall?._zod?.def?.type;
      expect({ h: h.nombre, estricto: tipo }).toEqual({ h: h.nombre, estricto: "never" });
    }
  });

  test("toda entrada se puede publicar como JSON Schema (sin fechas Date ni transformaciones)", () => {
    // El SDK convierte cada entrada al listar herramientas: si una falla, el
    // cliente no ve ninguna. Las fechas de los DTO pasan por paraMcp.
    for (const h of HERRAMIENTAS) {
      let error: string | null = null;
      try {
        (h.entrada as any)["~standard"].jsonSchema.input({ target: "draft-2020-12" });
      } catch (e) {
        error = (e as Error).message;
      }
      expect({ h: h.nombre, error }).toEqual({ h: h.nombre, error: null });
    }
  });

  test("lo que no es lectura nunca se marca como solo lectura salvo las previsualizaciones", () => {
    for (const h of HERRAMIENTAS) {
      if (h.riesgo !== "LECTURA" && !h.nombre.startsWith("previsualizar_")) {
        expect({ h: h.nombre, lectura: false }).toEqual({ h: h.nombre, lectura: false });
      }
    }
    expect(HERRAMIENTAS.find((h) => h.nombre === "confirmar_operacion")?.destructiva).toBe(true);
  });

  test("las herramientas solo llaman casos de uso (sin Prisma ni services)", () => {
    const carpeta = join(__dirname, "../../src/mcp/herramientas");
    for (const archivo of readdirSync(carpeta).filter((f) => f.endsWith(".ts"))) {
      const fuente = readFileSync(join(carpeta, archivo), "utf8");
      expect({ archivo, prisma: /from "\.\.\/\.\.\/db\/prisma"/.test(fuente) }).toEqual({ archivo, prisma: false });
      expect({ archivo, services: /from "\.\.\/\.\.\/services\//.test(fuente) }).toEqual({ archivo, services: false });
      expect({ archivo, prismaCliente: /prisma\.\w+\.(find|create|update|delete)/.test(fuente) }).toEqual({
        archivo,
        prismaCliente: false,
      });
    }
  });

  test("cada operacion confirmable tiene scope valido y su previsualizacion", () => {
    for (const op of OPERACIONES_CONFIRMABLES.values()) {
      expect(esScopeValido(op.scope)).toBe(true);
    }
    expect(OPERACIONES_CONFIRMABLES.get("publicar_cronograma")?.requiereAprobacionHumana({} as never)).toBe(true);
  });

  test("todo modulo de permisos de la app tiene una decision MCP", () => {
    const modulos = new Set(PermissionService.catalog().map((p) => p.module));
    for (const modulo of modulos) {
      expect({ modulo, decidido: modulo in DECISIONES_POR_MODULO }).toEqual({ modulo, decidido: true });
    }
  });

  test("catalogo publicado (cambiarlo exige actualizar la guia)", () => {
    expect(HERRAMIENTAS.map((h) => `${h.nombre}|${h.scope || "-"}|${h.riesgo}`)).toMatchInlineSnapshot(`
[
  "listar_conjuntos|conjuntos:read|LECTURA",
  "obtener_conjunto|conjuntos:read|LECTURA",
  "listar_personal|personal:read|LECTURA",
  "consultar_plazas|personal:read|LECTURA",
  "listar_conceptos_asistencia|asistencia:read|LECTURA",
  "consultar_asistencia_dia|asistencia:read|LECTURA",
  "consultar_asistencia_mes|asistencia:read|LECTURA",
  "listar_tareas|tareas:read|LECTURA",
  "obtener_tarea|tareas:read|LECTURA",
  "consultar_inventario|inventario:read|LECTURA",
  "listar_insumos_bajos|inventario:read|LECTURA",
  "listar_maquinaria|recursos:read|LECTURA",
  "listar_solicitudes_insumos|solicitudes:read|LECTURA",
  "indicadores_tareas|reportes:read|LECTURA",
  "listar_compromisos|compromisos:read|LECTURA",
  "estado_cronograma|cronograma:read|LECTURA",
  "registrar_novedad_asistencia|asistencia:write|ESCRITURA",
  "registrar_movimiento_insumo|inventario:write|ESCRITURA",
  "crear_compromiso|compromisos:write|ESCRITURA",
  "previsualizar_traslado_operario|personal:write|ESCRITURA",
  "previsualizar_asignacion_plaza|personal:write|ESCRITURA",
  "previsualizar_liberar_plaza|personal:write|ESCRITURA",
  "previsualizar_crear_operarios|personal:write|ESCRITURA",
  "previsualizar_crear_conjunto|conjuntos:write|ESCRITURA",
  "previsualizar_publicar_cronograma|cronograma:publicar|ALTO_RIESGO",
  "confirmar_operacion|-|ESCRITURA",
  "estado_confirmacion|-|LECTURA",
  "listar_operaciones_pendientes|-|LECTURA",
  "cancelar_operacion|-|ESCRITURA",
  "consultar_plan_esperanza|plan_esperanza:read|LECTURA",
  "previsualizar_guardado_plan_esperanza|plan_esperanza:write|ESCRITURA",
  "adjuntar_foto_plan_esperanza|plan_esperanza:write|ESCRITURA",
  "consultar_estructura_conjunto|conjuntos:read|LECTURA",
  "listar_catalogo_recursos|inventario:read|LECTURA",
  "listar_administradores|personal:read|LECTURA",
  "listar_preventivas|tareas:read|LECTURA",
  "previsualizar_cargar_conjuntos|conjuntos:write|ESCRITURA",
  "previsualizar_crear_preventivas|tareas:write|ESCRITURA",
  "previsualizar_crear_correctivas|tareas:write|ESCRITURA",
  "previsualizar_crear_compromisos|compromisos:write|ESCRITURA",
  "previsualizar_seguimiento_compromisos|compromisos:write|ESCRITURA",
  "previsualizar_crear_administradores|personal:write|ESCRITURA",
  "previsualizar_asignar_administradores|personal:write|ESCRITURA",
  "previsualizar_crear_supervisores|personal:write|ESCRITURA",
  "consultar_comercial|comercial:read|LECTURA",
  "previsualizar_configuracion_comercial|comercial:write|ESCRITURA",
  "previsualizar_cotizaciones|comercial:write|ESCRITURA",
  "previsualizar_ordenes_servicio|comercial:write|ESCRITURA",
  "consultar_piscinas|piscinas:read|LECTURA",
  "previsualizar_configuracion_piscinas|piscinas:write|ESCRITURA",
  "previsualizar_operacion_piscinas|piscinas:write|ESCRITURA",
  "previsualizar_hoja_vida_operarios|personal:hoja_vida|ESCRITURA",
  "previsualizar_gestionar_conjuntos|conjuntos:write|ESCRITURA",
  "subir_plano_conjunto|conjuntos:write|ESCRITURA",
]
`);
  });
});
