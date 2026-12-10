// Base compartida de los módulos Piscinas y Comercial (fase 1):
// dinero en pesos, consecutivos, documentos de identidad, origen de tareas y
// permisos de los módulos nuevos.
import { Prisma, Rol } from "@prisma/client";

import { DECISIONES_POR_MODULO, HERRAMIENTAS } from "../../src/mcp/catalogo";
import { PermissionService } from "../../src/services/PermissionService";
import { SedeTecnicaService } from "../../src/services/SedeTecnicaService";
import {
  NOMBRE_SEDE_TECNICA,
  esNitSedeTecnica,
  filtroConjuntosOperativos,
  nitSedeTecnica,
} from "../../src/utils/sedeTecnica";
import {
  anioEmisionColombia,
  formatearCodigoDocumento,
  parsearCodigoDocumento,
  siguienteConsecutivo,
  validarSolicitudConsecutivo,
} from "../../src/utils/consecutivos";
import {
  aDecimal,
  formatearPesos,
  porcentajeEnPesos,
  redondearPeso,
  sumarMontos,
  totalLinea,
} from "../../src/utils/dineroCop";
import { normalizarDocumento } from "../../src/utils/documentoIdentidad";
import { ORIGENES_TAREA, esOrigenTarea, etiquetaOrigenTarea } from "../../src/utils/origenTarea";

describe("dineroCop", () => {
  it("caso de control del prototipo: 125.878 + AIU 10 % + IVA 19 % sobre AIU = 140.858", () => {
    const subtotal = aDecimal(125878);
    const aiu = porcentajeEnPesos(subtotal, 10);
    const iva = porcentajeEnPesos(aiu, 19);
    const total = sumarMontos([subtotal, aiu, iva]);

    expect(aiu.toString()).toBe("12588");
    expect(iva.toString()).toBe("2392");
    expect(total.toString()).toBe("140858");
    expect(formatearPesos(total)).toBe("$140.858");
  });

  it("redondea al peso con la mitad hacia arriba, también en negativos", () => {
    expect(redondearPeso("0.5").toString()).toBe("1");
    expect(redondearPeso("1.49").toString()).toBe("1");
    expect(redondearPeso("-0.5").toString()).toBe("-1");
    expect(redondearPeso("2391.72").toString()).toBe("2392");
  });

  it("no pierde precisión donde la coma flotante sí la pierde", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(sumarMontos(["0.1", "0.2"]).equals(new Prisma.Decimal("0.3"))).toBe(true);
    expect(totalLinea("2.5", "19999").toString()).toBe("49998");
  });

  it("rechaza montos que no son números", () => {
    expect(() => aDecimal(Number.NaN)).toThrow();
    expect(() => aDecimal(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => aDecimal("abc")).toThrow();
  });

  it("formatea pesos con separador de miles y signo", () => {
    expect(formatearPesos(0)).toBe("$0");
    expect(formatearPesos(1234567)).toBe("$1.234.567");
    expect(formatearPesos(-2500)).toBe("-$2.500");
  });
});

describe("consecutivos", () => {
  it("formatea y lee el código del prototipo", () => {
    const codigo = formatearCodigoDocumento({ serie: "CI", tipoDocumento: "COT", anio: 2026, numero: 1 });
    expect(codigo).toBe("CI-COT-2026-0001");
    expect(parsearCodigoDocumento(codigo)).toEqual({ serie: "CI", tipoDocumento: "COT", anio: 2026, numero: 1 });
    expect(formatearCodigoDocumento({ serie: "CS", tipoDocumento: "OS", anio: 2027, numero: 12345 })).toBe(
      "CS-OS-2027-12345",
    );
    expect(parsearCodigoDocumento("CI-COT-26-1")).toBeNull();
  });

  it("valida la solicitud antes de tocar la base", () => {
    const base = { empresaId: "900", tipoDocumento: "COT" as const, serie: "CI", anio: 2026 };
    expect(() => validarSolicitudConsecutivo(base)).not.toThrow();
    expect(() => validarSolicitudConsecutivo({ ...base, serie: "ci" })).toThrow(/serie/);
    expect(() => validarSolicitudConsecutivo({ ...base, empresaId: " " })).toThrow();
    expect(() => validarSolicitudConsecutivo({ ...base, anio: 26 })).toThrow();
    expect(() => validarSolicitudConsecutivo({ ...base, tipoDocumento: "XX" as never })).toThrow();
  });

  it("toma el año de emisión en hora de Colombia", () => {
    // 31 dic 2026, 10 p. m. en Bogotá = 1 ene 2027, 3 a. m. UTC.
    expect(anioEmisionColombia(new Date("2027-01-01T03:00:00Z"))).toBe(2026);
    expect(anioEmisionColombia(new Date("2027-01-01T05:00:00Z"))).toBe(2027);
  });

  it("devuelve el número que reserva la base y arma el código", async () => {
    const db = { $queryRaw: jest.fn().mockResolvedValue([{ ultimo: 7 }]) };
    const resultado = await siguienteConsecutivo(db as never, {
      empresaId: "900",
      tipoDocumento: "OS",
      serie: "CH",
      anio: 2026,
    });
    expect(resultado).toEqual({ numero: 7, codigo: "CH-OS-2026-0007" });
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it("no consulta la base si la solicitud es inválida, y falla si la base no devuelve número", async () => {
    const db = { $queryRaw: jest.fn().mockResolvedValue([]) };
    await expect(
      siguienteConsecutivo(db as never, { empresaId: "900", tipoDocumento: "COT", serie: "C1", anio: 2026 }),
    ).rejects.toMatchObject({ status: 400 });
    expect(db.$queryRaw).not.toHaveBeenCalled();

    await expect(
      siguienteConsecutivo(db as never, { empresaId: "900", tipoDocumento: "COT", serie: "CI", anio: 2026 }),
    ).rejects.toMatchObject({ status: 500, code: "CONSECUTIVO_FALLIDO" });
  });
});

describe("normalizarDocumento", () => {
  it("trata como iguales las formas comunes de un NIT", () => {
    expect(normalizarDocumento("900.123.456-7", "NIT")).toBe("900123456");
    expect(normalizarDocumento("900123456 - 7", "NIT")).toBe("900123456");
    expect(normalizarDocumento("900123456", "NIT")).toBe("900123456");
  });

  it("no quita dígitos de una cédula ni de un pasaporte", () => {
    expect(normalizarDocumento("1.020.304.050", "CC")).toBe("1020304050");
    expect(normalizarDocumento("ab-123 45", "PASAPORTE")).toBe("AB12345");
  });

  it("devuelve null si no hay documento útil", () => {
    expect(normalizarDocumento("", "NIT")).toBeNull();
    expect(normalizarDocumento(null)).toBeNull();
    expect(normalizarDocumento(" -. ", "CC")).toBeNull();
  });
});

describe("permisos de Piscinas y Comercial", () => {
  const MODULOS = ["piscinas", "cotizaciones", "comercial", "ordenes_servicio"];

  it("están en el catálogo asignable y cada módulo tiene decisión MCP (expuesto con sus herramientas)", () => {
    // Expuestos el 2026-12-10 (docs/mcp/arquitectura.md, "Módulos por acciones").
    const modulos = new Set(PermissionService.catalog().map((p) => p.module));
    for (const modulo of MODULOS) {
      expect(modulos.has(modulo)).toBe(true);
      expect(DECISIONES_POR_MODULO[modulo]).toMatchObject({ expuesto: true });
      expect(HERRAMIENTAS.some((h) => h.modulo === modulo)).toBe(true);
    }
  });

  it("cualquier acción concede la lectura del módulo, pero no al revés", () => {
    expect(PermissionService.hasAnyPermission(new Set(["piscinas.medir"]), ["piscinas.ver"])).toBe(true);
    expect(PermissionService.hasAnyPermission(new Set(["comercial.configurar"]), ["cotizaciones.ver"])).toBe(true);
    expect(PermissionService.hasAnyPermission(new Set(["ordenes_servicio.facturacion"]), ["ordenes_servicio.ver"])).toBe(
      true,
    );
    expect(PermissionService.hasAnyPermission(new Set(["cotizaciones.ver"]), ["cotizaciones.costos_ver"])).toBe(false);
    expect(PermissionService.hasAnyPermission(new Set(["piscinas.ver"]), ["piscinas.configurar"])).toBe(false);
  });

  it("reparte los permisos por defecto según el plan aprobado", () => {
    const gerente = PermissionService.defaultPermissionsForRole(Rol.gerente);
    const jefe = PermissionService.defaultPermissionsForRole(Rol.jefe_operaciones);
    const supervisor = PermissionService.defaultPermissionsForRole(Rol.supervisor);
    const operario = PermissionService.defaultPermissionsForRole(Rol.operario);
    const administrador = PermissionService.defaultPermissionsForRole(Rol.administrador);

    expect(gerente.has("comercial.configurar")).toBe(true);
    expect(jefe.has("comercial.configurar")).toBe(false);
    expect(jefe.has("cotizaciones.costos_ver")).toBe(true);
    expect(jefe.has("piscinas.configurar")).toBe(true);
    expect(supervisor.has("piscinas.verificar")).toBe(true);
    expect(supervisor.has("ordenes_servicio.programar")).toBe(true);
    expect(supervisor.has("cotizaciones.costos_ver")).toBe(false);
    expect(supervisor.has("piscinas.configurar")).toBe(false);
    expect(operario.has("piscinas.medir")).toBe(true);
    expect(operario.has("piscinas.aprobar_tratamiento")).toBe(false);
    // El administrador (cliente) solo consulta sus piscinas, sin nada interno.
    expect([...administrador].filter((p) => MODULOS.some((m) => p.startsWith(`${m}.`)))).toEqual(["piscinas.cliente_ver"]);
  });
});

describe("sede técnica", () => {
  function fakePrisma(existente: { nit: string; nombre: string } | null, existenteEnTx = existente) {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      conjunto: {
        findFirst: jest.fn().mockResolvedValue(existenteEnTx),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ nit: data.nit, nombre: data.nombre })),
      },
      auditoriaEvento: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      conjunto: { findFirst: jest.fn().mockResolvedValue(existente) },
      $transaction: jest.fn().mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    return { prisma, tx };
  }

  it("usa un NIT interno que no choca con un NIT real y la deja fuera del filtro de contratos", () => {
    expect(nitSedeTecnica("900123456")).toBe("SEDE-TECNICA-900123456");
    expect(esNitSedeTecnica("SEDE-TECNICA-900123456")).toBe(true);
    expect(esNitSedeTecnica("900123456")).toBe(false);
    expect(filtroConjuntosOperativos).toEqual({ esSedeTecnica: false });
    expect(() => nitSedeTecnica(" ")).toThrow();
  });

  it("la crea una sola vez, bajo candado, marcada y auditada", async () => {
    const { prisma, tx } = fakePrisma(null);
    const sede = await new SedeTecnicaService(prisma as never).obtenerOCrear("900123456", {
      actor: { id: "1", rol: "gerente", nombre: "Gerente" },
    });

    expect(sede).toEqual({
      nit: "SEDE-TECNICA-900123456",
      nombre: NOMBRE_SEDE_TECNICA,
      empresaId: "900123456",
      creada: true,
    });
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.conjunto.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ esSedeTecnica: true, empresaId: "900123456", tipoServicio: [] }),
      }),
    );
    expect(tx.auditoriaEvento.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ modulo: "OPERACION", entidad: "Conjunto", accion: "CREAR" }),
    });
  });

  it("devuelve la existente sin abrir transacción", async () => {
    const { prisma, tx } = fakePrisma({ nit: "SEDE-TECNICA-900", nombre: NOMBRE_SEDE_TECNICA });
    const sede = await new SedeTecnicaService(prisma as never).obtenerOCrear("900");
    expect(sede.creada).toBe(false);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.conjunto.create).not.toHaveBeenCalled();
  });

  it("si otra petición la creó mientras esperaba el candado, no crea otra", async () => {
    const { prisma, tx } = fakePrisma(null, { nit: "SEDE-TECNICA-900", nombre: NOMBRE_SEDE_TECNICA });
    const sede = await new SedeTecnicaService(prisma as never).obtenerOCrear("900");
    expect(sede.creada).toBe(false);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.conjunto.create).not.toHaveBeenCalled();
  });
});

describe("origenTarea", () => {
  it("reconoce solo los orígenes definidos y les da etiqueta", () => {
    for (const origen of Object.values(ORIGENES_TAREA)) {
      expect(esOrigenTarea(origen)).toBe(true);
      expect(etiquetaOrigenTarea(origen)).toEqual(expect.any(String));
    }
    expect(esOrigenTarea("CUALQUIERA")).toBe(false);
    expect(etiquetaOrigenTarea(null)).toBeNull();
  });
});
