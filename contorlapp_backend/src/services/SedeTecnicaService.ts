// src/services/SedeTecnicaService.ts
//
// Obtiene (o crea la primera vez) la sede técnica de una empresa. La usan las
// órdenes de servicio de clientes que no son un conjunto (ver
// src/utils/sedeTecnica.ts). Una sola por empresa: la creación corre bajo un
// candado transaccional por empresa, así dos órdenes simultáneas no crean dos.
import type { PrismaClient } from "@prisma/client";

import { AccionAuditoria, EntidadAuditoria, ModuloAuditoria, type ActorAuditoria } from "../model/Auditoria";
import { DIRECCION_SEDE_TECNICA, NOMBRE_SEDE_TECNICA, nitSedeTecnica } from "../utils/sedeTecnica";
import { AuditoriaService } from "./AuditoriaService";

export type SedeTecnica = { nit: string; nombre: string; empresaId: string; creada: boolean };

export class SedeTecnicaService {
  constructor(private prisma: PrismaClient) {}

  async obtenerOCrear(
    empresaId: string,
    opciones: { actor?: ActorAuditoria | null; correoContacto?: string | null } = {},
  ): Promise<SedeTecnica> {
    const empresa = String(empresaId ?? "").trim();
    const nit = nitSedeTecnica(empresa);

    const existente = await this.buscar(this.prisma, empresa);
    if (existente) return { ...existente, empresaId: empresa, creada: false };

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sede-tecnica:${empresa}`})::bigint)`;

      // Otra petición pudo crearla mientras esperábamos el candado.
      const yaCreada = await this.buscar(tx, empresa);
      if (yaCreada) return { ...yaCreada, empresaId: empresa, creada: false };

      const creada = await tx.conjunto.create({
        data: {
          nit,
          nombre: NOMBRE_SEDE_TECNICA,
          direccion: DIRECCION_SEDE_TECNICA,
          // Conjunto.correo es obligatorio; la sede no tiene uno propio salvo
          // que se indique el de contacto de la empresa.
          correo: String(opciones.correoContacto ?? "").trim(),
          empresaId: empresa,
          esSedeTecnica: true,
          activo: true,
          tipoServicio: [],
        },
        select: { nit: true, nombre: true },
      });

      await new AuditoriaService(tx).registrarEstricto({
        modulo: ModuloAuditoria.OPERACION,
        entidad: EntidadAuditoria.CONJUNTO,
        entidadId: creada.nit,
        accion: AccionAuditoria.CREAR,
        empresaId: empresa,
        conjuntoId: creada.nit,
        actor: opciones.actor ?? null,
        descripcion: "Sede técnica creada para órdenes de servicio de clientes sin conjunto",
        datosDespues: { nit: creada.nit, nombre: creada.nombre, esSedeTecnica: true },
      });

      return { ...creada, empresaId: empresa, creada: true };
    });
  }

  private buscar(
    db: Pick<PrismaClient, "conjunto">,
    empresaId: string,
  ): Promise<{ nit: string; nombre: string } | null> {
    return db.conjunto.findFirst({
      where: { empresaId, esSedeTecnica: true },
      select: { nit: true, nombre: true },
    });
  }
}
