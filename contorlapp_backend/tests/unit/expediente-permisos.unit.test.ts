// Permisos del expediente laboral (docs/expediente-laboral.md): valores por
// defecto, implicaciones y permisos no delegables. Ni la matriz ni una fila
// vieja en PermisoRol le dan documentos laborales al operario, al
// administrador (cliente) ni al residente.
jest.mock("../../src/services/RedisService", () => ({
  cached: (_key: string, _ttl: number, loader: () => Promise<unknown>) => loader(),
  cacheDelete: jest.fn().mockResolvedValue(undefined),
}));

import { Rol } from "@prisma/client";

import { PermissionService } from "../../src/services/PermissionService";

const EXPEDIENTES = ["expedientes.ver", "expedientes.cargar", "expedientes.anular", "expedientes.configurar"];

function servicioCon(overrides: Array<{ rol: Rol; permiso: string; permitido: boolean }>) {
  const findMany = jest.fn(async ({ where }: { where: { rol: Rol } }) =>
    overrides.filter((o) => o.rol === where.rol).map(({ permiso, permitido }) => ({ permiso, permitido })),
  );
  const transaction = jest.fn();
  const prisma = { permisoRol: { findMany }, $transaction: transaction } as any;
  return { servicio: new PermissionService(prisma), transaction };
}

describe("Permisos del expediente laboral", () => {
  test("por defecto: el gerente todo, el jefe ve y carga, los demás nada", () => {
    const de = (rol: Rol) => PermissionService.defaultPermissionsForRole(rol);
    expect(EXPEDIENTES.every((p) => de(Rol.gerente).has(p))).toBe(true);
    expect(EXPEDIENTES.filter((p) => de(Rol.jefe_operaciones).has(p))).toEqual([
      "expedientes.ver",
      "expedientes.cargar",
    ]);
    for (const rol of [Rol.supervisor, Rol.operario, Rol.administrador, Rol.residente]) {
      expect(EXPEDIENTES.filter((p) => de(rol).has(p))).toEqual([]);
    }
  });

  test("cargar y anular conceden ver; ver no concede cargar", () => {
    expect(PermissionService.hasAnyPermission(new Set(["expedientes.cargar"]), ["expedientes.ver"])).toBe(true);
    expect(PermissionService.hasAnyPermission(new Set(["expedientes.anular"]), ["expedientes.ver"])).toBe(true);
    expect(PermissionService.hasAnyPermission(new Set(["expedientes.ver"]), ["expedientes.cargar"])).toBe(false);
    expect(PermissionService.hasAnyPermission(new Set(["expedientes.configurar"]), ["expedientes.ver"])).toBe(false);
  });

  test("una fila en PermisoRol no le da expedientes al operario, al administrador ni al residente", async () => {
    const overrides = [Rol.operario, Rol.administrador, Rol.residente, Rol.supervisor].flatMap((rol) =>
      EXPEDIENTES.map((permiso) => ({ rol, permiso, permitido: true })),
    );
    const { servicio } = servicioCon(overrides);

    for (const rol of [Rol.operario, Rol.administrador, Rol.residente]) {
      const efectivos = await servicio.getEffectivePermissionsForRole("EMP-EXP-1", rol);
      expect(EXPEDIENTES.filter((p) => efectivos.has(p))).toEqual([]);
    }
    // Al supervisor sí se le delega.
    const supervisor = await servicio.getEffectivePermissionsForRole("EMP-EXP-1", Rol.supervisor);
    expect(EXPEDIENTES.every((p) => supervisor.has(p))).toBe(true);
  });

  test("la matriz responde 400 si se intenta dar un permiso del expediente al administrador", async () => {
    const { servicio, transaction } = servicioCon([]);
    await expect(
      servicio.replacePermissionMatrix("EMP-EXP-2", { administrador: { "expedientes.ver": true } } as any),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("solo para el equipo interno") });
    expect(transaction).not.toHaveBeenCalled();
  });

  test("la matriz marca los interruptores bloqueados de cada rol", async () => {
    const { servicio } = servicioCon([]);
    const { bloqueados, matrix } = await servicio.getPermissionMatrix("EMP-EXP-3");
    for (const rol of [Rol.operario, Rol.administrador, Rol.residente]) {
      expect([...(bloqueados[rol] ?? [])].sort()).toEqual([...EXPEDIENTES].sort());
    }
    expect(bloqueados[Rol.supervisor]).toBeUndefined();
    expect(bloqueados[Rol.jefe_operaciones]).toBeUndefined();
    expect(matrix[Rol.jefe_operaciones]["expedientes.cargar"]).toBe(true);
    expect(PermissionService.isPermissionBlockedForRole(Rol.operario, "expedientes.ver")).toBe(true);
    expect(PermissionService.isPermissionBlockedForRole(Rol.supervisor, "expedientes.ver")).toBe(false);
  });
});
