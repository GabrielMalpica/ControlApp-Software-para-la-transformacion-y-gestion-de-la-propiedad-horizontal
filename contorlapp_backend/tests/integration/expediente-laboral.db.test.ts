// Expediente laboral contra una base REAL de PostgreSQL con las migraciones
// aplicadas (docs/expediente-laboral.md): versiones, anulación que restaura,
// purga, candados de la base (triggers y CHECK), alcance por empresa y
// jerarquía, concurrencia y limpieza de Drive. Se omite si TEST_DATABASE_URL
// no está definida y solo corre contra bases cuyo nombre contenga "test".
//
//   TEST_DATABASE_URL=postgresql://...:55432/controlapp_test \
//     npx jest tests/integration/expediente-laboral.db.test.ts --runInBand
//
// Drive y la matriz de permisos se simulan: aquí se prueba lo que guarda la base.
// También cubre las integraciones (F4/F5): soportes heredados de la carga
// masiva, migración de `Operario.urlEvidencia*`, avisos de vencimiento,
// columna de la planilla y aviso de plaza de salvavidas.
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { Readable } from "stream";

import { PrismaClient } from "@prisma/client";

import type { ActorModulo } from "../../src/controller/actorModulo";
import { CATALOGO_BASE, MotivoDTO, ReemplazarDocumentoDTO, SubirDocumentoDTO } from "../../src/model/ExpedienteLaboral";
import {
  ExpedienteLaboralService,
  olvidarCatalogosAsegurados,
  type ArchivoSubido,
} from "../../src/services/ExpedienteLaboralService";
import {
  AVISO_EXPEDIENTE_POR_VENCER,
  AVISO_EXPEDIENTE_VENCIDO,
  avisarVencimientosExpediente,
} from "../../src/services/expediente/avisosVencimiento";
import {
  advertenciaPlazaSalvavidas,
  asegurarSinExpedienteParaBorrar,
  marcarCertificadosPorActualizar,
} from "../../src/services/expediente/integracionUsuarios";
import { migrarSoportesOperario, type DriveSoportes } from "../../src/services/expediente/migracionSoportes";
import {
  MOTIVO_ENLACE_HEREDADO,
  registrarEnlacesDeOperario,
  registrarSoporteHeredado,
} from "../../src/services/expediente/soportesHeredados";
import { NotificacionService } from "../../src/services/NotificacionService";
import { adjuntarExpedientePlanilla, type FilaPlanilla } from "../../src/services/PlanillaPersonalService";
import * as drive from "../../src/utils/drive_expedientes";

// La matriz de permisos se lee de la base sin la caché de Redis.
jest.mock("../../src/services/RedisService", () => ({
  cached: (_clave: string, _ttl: number, cargar: () => unknown) => cargar(),
  cacheDelete: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../src/utils/drive_expedientes", () => {
  let n = 0;
  return {
    // Con una pausa, para que dos subidas simultáneas pasen las dos por las
    // revisiones previas antes de que alguna guarde.
    subirDocumentoExpediente: jest.fn(async () => {
      await new Promise((r) => setTimeout(r, 40));
      n += 1;
      return `drive-exp-${n}-${Date.now()}`;
    }),
    leerDocumentoExpediente: jest.fn(async () => Readable.from([Buffer.from("%PDF-1.4 prueba")])),
    eliminarDocumentoExpediente: jest.fn(async () => undefined),
    papeleraDocumentoExpediente: jest.fn(async () => undefined),
  };
});

/** Matriz simulada: el gerente lo puede todo; jefe y supervisor ven y cargan. */
const mockPermisos: Record<string, string[]> = {
  jefe_operaciones: ["expedientes.ver", "expedientes.cargar"],
  supervisor: ["expedientes.ver", "expedientes.cargar"],
};
jest.mock("../../src/controller/actorModulo", () => ({
  actorTienePermiso: jest.fn(async (actor: { rol: string }, ...claves: string[]) =>
    actor.rol === "gerente" || claves.some((c) => (mockPermisos[actor.rol] ?? []).includes(c)),
  ),
  actorAuditoriaDe: (actor: { id: string; rol: string; nombre: string | null }) => ({
    id: actor.id,
    rol: actor.rol,
    nombre: actor.nombre,
  }),
}));

const subirDrive = drive.subirDocumentoExpediente as jest.Mock;
const eliminarDrive = drive.eliminarDocumentoExpediente as jest.Mock;
const papeleraDrive = drive.papeleraDocumentoExpediente as jest.Mock;

const URL = process.env.TEST_DATABASE_URL;
const seguro = !!URL && /test/i.test((URL.split("/").pop() ?? "").split("?")[0]);
const suite = seguro ? describe : describe.skip;

const EMPRESA = "TEST-EXP-EMPRESA";
const OTRA = "TEST-EXP-OTRA";
const GERENTE = "TEST-EXP-GER";
const JEFE = "TEST-EXP-JEFE";
const SUPERVISOR = "TEST-EXP-SUP";
const OPERARIO = "TEST-EXP-OPE";
const OPERARIO2 = "TEST-EXP-OPE2";
const AJENO = "TEST-EXP-AJENO";
const USUARIOS = [GERENTE, JEFE, SUPERVISOR, OPERARIO, OPERARIO2, AJENO];

type ErrorApp = Error & { status?: number; code?: string };

/** JSON de una fila (los ids de auditoría son BigInt). */
const comoTexto = (valor: unknown) =>
  JSON.stringify(valor, (_k, v) => (typeof v === "bigint" ? v.toString() : v));

async function esperarError(promesa: Promise<unknown>): Promise<ErrorApp> {
  try {
    await promesa;
  } catch (error) {
    return error as ErrorApp;
  }
  throw new Error("Se esperaba un error y la operación terminó bien.");
}

suite("Expediente laboral (PostgreSQL real)", () => {
  const prisma = new PrismaClient({ datasourceUrl: `${URL}${URL?.includes("?") ? "&" : "?"}connection_limit=8` });
  const actor = (id: string, rol: string, empresaId = EMPRESA): ActorModulo => ({
    id,
    rol,
    empresaId,
    nombre: `Prueba ${id}`,
  });
  const comoGerente = new ExpedienteLaboralService(prisma, actor(GERENTE, "gerente"));
  const comoJefe = new ExpedienteLaboralService(prisma, actor(JEFE, "jefe_operaciones"));
  const comoSupervisor = new ExpedienteLaboralService(prisma, actor(SUPERVISOR, "supervisor"));
  const comoGerenteOtra = new ExpedienteLaboralService(prisma, actor("TEST-EXP-GER-OTRA", "gerente", OTRA));

  const tipos = new Map<string, number>();
  const tipoId = (codigo: string) => {
    const id = tipos.get(codigo);
    if (!id) throw new Error(`Tipo ${codigo} no cargado`);
    return id;
  };

  let carpeta = "";
  let consecutivo = 0;
  /** Archivo temporal con contenido propio (otra huella) salvo que se repita `contenido`. */
  function archivo(contenido = `contenido único ${++consecutivo} ${Math.random()}`): ArchivoSubido {
    const ruta = path.join(carpeta, `doc-${++consecutivo}.pdf`);
    fs.writeFileSync(ruta, `%PDF-1.4\n${contenido}\n`);
    return { path: ruta, originalname: "Escaneo cédula.pdf", mimetype: "application/pdf", size: fs.statSync(ruta).size };
  }
  const subirDto = (codigo: string, extra: Record<string, unknown> = {}) =>
    SubirDocumentoDTO.parse({ tipoDocumentoId: String(tipoId(codigo)), ...extra });

  async function limpiar() {
    const empresas = [EMPRESA, OTRA];
    // La base solo deja borrar versiones anuladas: las reemplazadas vuelven a
    // vigentes, todas se anulan y después se purgan.
    await prisma.$executeRaw`UPDATE "DocumentoLaboral" SET "estado" = 'VIGENTE'
      WHERE "empresaId" IN (${EMPRESA}, ${OTRA}) AND "estado" = 'REEMPLAZADO'`;
    await prisma.$executeRaw`UPDATE "DocumentoLaboral"
      SET "estado" = 'ANULADO', "anuladoEn" = now(), "motivoAnulacion" = 'Limpieza de la prueba'
      WHERE "empresaId" IN (${EMPRESA}, ${OTRA}) AND "estado" = 'VIGENTE'`;
    await prisma.documentoLaboral.deleteMany({ where: { empresaId: { in: empresas } } });
    await prisma.tipoDocumentoLaboral.deleteMany({ where: { empresaId: { in: empresas } } });
    await prisma.auditoriaEvento.deleteMany({ where: { empresaId: { in: empresas } } });
    await prisma.usuario.deleteMany({ where: { id: { in: USUARIOS } } });
    await prisma.empresa.deleteMany({ where: { nit: { in: empresas } } });
  }

  async function crearUsuario(id: string, rol: string, extra: Record<string, unknown> = {}) {
    await prisma.usuario.create({
      data: {
        id,
        nombre: `Persona ${id}`,
        correo: `${id.toLowerCase()}@test.local`,
        contrasena: "x",
        rol,
        telefono: BigInt(3000000000),
        fechaNacimiento: new Date("1990-01-01"),
        ...extra,
      },
    });
  }

  async function crearOperario(id: string, empresaId: string) {
    await crearUsuario(id, "operario", { eps: "SANITAS" });
    await prisma.operario.create({
      data: {
        id,
        funciones: ["SALVAVIDAS"],
        cursoSalvamentoAcuatico: false,
        cursoAlturas: false,
        examenIngreso: false,
        fechaIngreso: new Date("2025-01-01"),
        empresaId,
      },
    });
  }

  beforeAll(async () => {
    carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "expediente-db-"));
    await limpiar();
    await prisma.empresa.createMany({
      data: [
        { nombre: "Empresa expedientes", nit: EMPRESA },
        { nombre: "Otra empresa", nit: OTRA },
      ],
    });
    await crearUsuario(GERENTE, "gerente");
    await prisma.gerente.create({ data: { id: GERENTE, empresaId: EMPRESA } });
    await crearUsuario(JEFE, "jefe_operaciones");
    await prisma.jefeOperaciones.create({ data: { id: JEFE, empresaId: EMPRESA } });
    await crearUsuario(SUPERVISOR, "supervisor");
    await prisma.supervisor.create({ data: { id: SUPERVISOR, empresaId: EMPRESA } });
    await crearOperario(OPERARIO, EMPRESA);
    await crearOperario(OPERARIO2, EMPRESA);
    await crearOperario(AJENO, OTRA);

    olvidarCatalogosAsegurados();
    for (const tipo of await comoGerente.listarTipos()) tipos.set(tipo.codigo, tipo.id);
  });

  afterAll(async () => {
    await limpiar();
    await prisma.$disconnect();
    fs.rmSync(carpeta, { recursive: true, force: true });
  });

  beforeEach(() => jest.clearAllMocks());

  it("crea el catálogo base una sola vez por empresa", async () => {
    expect(tipos.size).toBe(CATALOGO_BASE.length);
    olvidarCatalogosAsegurados();
    await comoGerente.asegurarCatalogo();
    expect(await prisma.tipoDocumentoLaboral.count({ where: { empresaId: EMPRESA } })).toBe(CATALOGO_BASE.length);
    expect(await prisma.tipoDocumentoLaboral.count({ where: { empresaId: OTRA } })).toBe(0);
  });

  it("sube un curso: enciende el interruptor, guarda en {NIT}/{cédula} y nunca expone el id de Drive", async () => {
    const doc = await comoGerente.subir(
      OPERARIO,
      subirDto("CURSO_SALVAMENTO_ACUATICO", { fechaExpedicion: "2026-06-01", fechaVencimiento: "2027-06-01" }),
      archivo(),
    );
    expect(subirDrive).toHaveBeenCalledWith(expect.objectContaining({ empresaId: EMPRESA, usuarioId: OPERARIO }));
    const driveId = await subirDrive.mock.results[0].value;
    expect(JSON.stringify(doc)).not.toContain(driveId);
    expect(doc).toMatchObject({ version: 1, estado: "VIGENTE", estadoDocumento: "CARGADO", origen: "EXPEDIENTE" });

    const operario = await prisma.operario.findUniqueOrThrow({ where: { id: OPERARIO } });
    expect(operario.cursoSalvamentoAcuatico).toBe(true);

    const evento = await prisma.auditoriaEvento.findFirstOrThrow({
      where: { empresaId: EMPRESA, entidad: "ExpedienteLaboral", entidadId: OPERARIO, accion: "CREAR" },
    });
    expect(evento.metadataJson).toMatchObject({ interruptorEncendido: "cursoSalvamentoAcuatico" });
    expect(comoTexto(evento)).not.toContain(driveId);

    const expediente = await comoGerente.obtener(OPERARIO);
    expect(JSON.stringify(expediente)).not.toContain(driveId);
    const guardado = await prisma.documentoLaboral.findUniqueOrThrow({ where: { id: doc.id } });
    expect(JSON.stringify(expediente)).not.toContain(guardado.sha256!);
  });

  it("valida fechas: vencimiento obligatorio en cursos y expedición no futura", async () => {
    const sinVencimiento = await esperarError(
      comoGerente.subir(OPERARIO, subirDto("CURSO_ALTURAS", { fechaExpedicion: "2026-01-01" }), archivo()),
    );
    expect(sinVencimiento.status).toBe(400);
    const futura = await esperarError(
      comoGerente.subir(OPERARIO, subirDto("HOJA_VIDA", { fechaExpedicion: "2099-01-01" }), archivo()),
    );
    expect(futura.status).toBe(400);
    expect(subirDrive).not.toHaveBeenCalled();
  });

  it("un tipo de uno solo no admite un segundo vigente (409, usa Reemplazar)", async () => {
    await comoGerente.subir(OPERARIO, subirDto("CONTRATO_LABORAL"), archivo());
    const error = await esperarError(comoGerente.subir(OPERARIO, subirDto("CONTRATO_LABORAL"), archivo()));
    expect(error).toMatchObject({ status: 409, code: "TIPO_YA_CARGADO" });
  });

  it("el mismo archivo: 409 en la misma persona; en otra persona pide confirmación", async () => {
    const contenido = "cedula-repetida";
    await comoGerente.subir(OPERARIO, subirDto("DOCUMENTO_IDENTIDAD"), archivo(contenido));

    const mismaPersona = await esperarError(comoGerente.subir(OPERARIO, subirDto("HOJA_VIDA"), archivo(contenido)));
    expect(mismaPersona).toMatchObject({ status: 409, code: "DOCUMENTO_DUPLICADO" });

    const otraPersona = await esperarError(
      comoGerente.subir(OPERARIO2, subirDto("DOCUMENTO_IDENTIDAD"), archivo(contenido)),
    );
    expect(otraPersona).toMatchObject({ status: 409, code: "DOCUMENTO_DUPLICADO_OTRA_PERSONA" });

    const confirmado = await comoGerente.subir(
      OPERARIO2,
      subirDto("DOCUMENTO_IDENTIDAD", { confirmarDuplicado: "true" }),
      archivo(contenido),
    );
    expect(confirmado.estado).toBe("VIGENTE");
  });

  it("reemplazar conserva la versión anterior y anular la nueva restaura la anterior", async () => {
    const v1 = await prisma.documentoLaboral.findFirstOrThrow({
      where: { usuarioId: OPERARIO, tipoDocumentoId: tipoId("CONTRATO_LABORAL"), estado: "VIGENTE" },
    });
    const v2 = await comoGerente.reemplazar(v1.id, ReemplazarDocumentoDTO.parse({}), archivo());
    expect(v2).toMatchObject({ version: 2, reemplazaAId: v1.id, cadenaId: v1.cadenaId, estado: "VIGENTE" });
    const anterior = await prisma.documentoLaboral.findUniqueOrThrow({ where: { id: v1.id } });
    expect(anterior).toMatchObject({ estado: "REEMPLAZADO", driveFileId: v1.driveFileId });

    const { versiones } = await comoJefe.versiones(v2.id);
    expect(versiones.map((v) => v.version)).toEqual([2, 1]);

    const resultado = await comoGerente.anular(v2.id, MotivoDTO.parse({ motivo: "Se subió el de otra persona" }).motivo);
    expect(resultado).toEqual({ anulado: true, versionRestaurada: 1 });
    expect((await prisma.documentoLaboral.findUniqueOrThrow({ where: { id: v1.id } })).estado).toBe("VIGENTE");
    expect((await prisma.documentoLaboral.findUniqueOrThrow({ where: { id: v2.id } })).estado).toBe("ANULADO");

    // Quien no puede anular no ve los anulados (ni en el expediente ni en las versiones).
    expect((await comoJefe.obtener(OPERARIO)).anulados).toEqual([]);
    expect((await comoJefe.versiones(v1.id)).versiones.map((v) => v.version)).toEqual([1]);
    expect((await esperarError(comoJefe.archivo(v2.id, false))).status).toBe(404);
    expect((await comoGerente.obtener(OPERARIO)).anulados.map((d) => d.id)).toEqual([v2.id]);
  });

  it("la base no deja reescribir la historia (triggers y CHECK)", async () => {
    const vigente = await prisma.documentoLaboral.findFirstOrThrow({
      where: { usuarioId: OPERARIO, tipoDocumentoId: tipoId("CONTRATO_LABORAL"), estado: "VIGENTE" },
    });
    const anulado = await prisma.documentoLaboral.findFirstOrThrow({
      where: { usuarioId: OPERARIO, estado: "ANULADO" },
    });

    await expect(
      prisma.$executeRaw`UPDATE "DocumentoLaboral" SET "driveFileId" = 'otro-archivo' WHERE "id" = ${vigente.id}`,
    ).rejects.toThrow(/no se modifican/);
    await expect(
      prisma.$executeRaw`UPDATE "DocumentoLaboral" SET "usuarioId" = ${OPERARIO2} WHERE "id" = ${vigente.id}`,
    ).rejects.toThrow(/no se modifican/);
    await expect(
      prisma.$executeRaw`UPDATE "DocumentoLaboral" SET "observaciones" = 'cambio' WHERE "id" = ${anulado.id}`,
    ).rejects.toThrow(/anulado no se modifica/);
    await expect(prisma.$executeRaw`DELETE FROM "DocumentoLaboral" WHERE "id" = ${vigente.id}`).rejects.toThrow(
      /Solo se puede purgar/,
    );
    await expect(
      prisma.documentoLaboral.create({
        data: {
          empresaId: EMPRESA,
          usuarioId: OPERARIO,
          tipoDocumentoId: tipoId("OTRO"),
          cadenaId: "sin-archivo",
          nombreArchivo: "nada.pdf",
          subidoPorId: GERENTE,
        },
      }),
    ).rejects.toThrow(/DocumentoLaboral_archivo_check/);
    await expect(
      prisma.$executeRaw`UPDATE "DocumentoLaboral" SET "estado" = 'ANULADO' WHERE "id" = ${vigente.id}`,
    ).rejects.toThrow(/DocumentoLaboral_anulacion_check/);
  });

  it("dos reemplazos a la vez: gana uno, el otro responde 409 y su archivo se borra de Drive", async () => {
    const v1 = await comoGerente.subir(OPERARIO2, subirDto("HOJA_VIDA"), archivo());
    jest.clearAllMocks();

    const resultados = await Promise.allSettled([
      comoGerente.reemplazar(v1.id, ReemplazarDocumentoDTO.parse({}), archivo()),
      comoJefe.reemplazar(v1.id, ReemplazarDocumentoDTO.parse({}), archivo()),
    ]);
    const bien = resultados.filter((r) => r.status === "fulfilled");
    const mal = resultados.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(bien).toHaveLength(1);
    expect(mal).toHaveLength(1);
    expect(mal[0].reason).toMatchObject({ status: 409 });
    expect(["DOCUMENTO_CAMBIADO", "DOCUMENTO_NO_VIGENTE"]).toContain(mal[0].reason.code);

    const cadena = await prisma.documentoLaboral.findMany({ where: { cadenaId: v1.cadenaId } });
    expect(cadena.filter((d) => d.estado === "VIGENTE")).toHaveLength(1);
    expect(cadena.map((d) => d.version).sort()).toEqual([1, 2]);
    await esperarArchivosHuerfanosBorrados();
  });

  it("dos subidas a la vez del mismo tipo: queda una sola y el archivo sobrante se borra de Drive", async () => {
    const resultados = await Promise.allSettled([
      comoGerente.subir(OPERARIO2, subirDto("EXAMEN_INGRESO"), archivo()),
      comoJefe.subir(OPERARIO2, subirDto("EXAMEN_INGRESO"), archivo()),
    ]);
    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rechazo = resultados.find((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rechazo?.reason).toMatchObject({ status: 409, code: "TIPO_YA_CARGADO" });
    expect(
      await prisma.documentoLaboral.count({
        where: { usuarioId: OPERARIO2, tipoDocumentoId: tipoId("EXAMEN_INGRESO"), estado: "VIGENTE" },
      }),
    ).toBe(1);
    await esperarArchivosHuerfanosBorrados();
  });

  /** Todo archivo que se subió a Drive y no quedó en la base se borró. */
  async function esperarArchivosHuerfanosBorrados() {
    const subidos: string[] = await Promise.all(subirDrive.mock.results.map((r) => r.value));
    const guardados = new Set(
      (
        await prisma.documentoLaboral.findMany({
          where: { driveFileId: { in: subidos } },
          select: { driveFileId: true },
        })
      ).map((d) => d.driveFileId),
    );
    const borrados = eliminarDrive.mock.calls.map((c) => c[0]);
    for (const id of subidos) {
      if (!guardados.has(id)) expect(borrados).toContain(id);
    }
    expect(borrados.filter((id) => guardados.has(id))).toEqual([]);
  }

  it("alcance: otra empresa y roles superiores dan 404; el propio expediente es de solo lectura", async () => {
    expect((await esperarError(comoGerenteOtra.obtener(OPERARIO))).status).toBe(404);
    expect((await comoGerenteOtra.listar({})).personas.map((p) => p.id)).toEqual([AJENO]);
    const docOperario = await prisma.documentoLaboral.findFirstOrThrow({ where: { usuarioId: OPERARIO, estado: "VIGENTE" } });
    expect((await esperarError(comoGerenteOtra.archivo(docOperario.id, false))).status).toBe(404);
    expect((await esperarError(comoGerenteOtra.subir(OPERARIO, subirDto("OTRO"), archivo()))).status).toBe(404);

    expect((await esperarError(comoJefe.obtener(GERENTE))).status).toBe(404);
    const listaJefe = (await comoJefe.listar({})).personas.map((p) => p.id);
    expect(listaJefe).toEqual(expect.arrayContaining([JEFE, SUPERVISOR, OPERARIO, OPERARIO2]));
    expect(listaJefe).not.toContain(GERENTE);
    expect(listaJefe).not.toContain(AJENO);

    const deOperario = await comoJefe.obtener(OPERARIO);
    expect(deOperario.acciones).toEqual({ cargar: true, anular: false, purgar: false, configurar: false });

    const propio = await comoSupervisor.obtener(SUPERVISOR);
    expect(propio.acciones.cargar).toBe(false);
    const error = await esperarError(comoSupervisor.subir(SUPERVISOR, subirDto("HOJA_VIDA"), archivo()));
    expect(error).toMatchObject({ status: 403, code: "EXPEDIENTE_PROPIO" });
    expect((await esperarError(comoSupervisor.obtener(JEFE))).status).toBe(404);
  });

  it("abrir un archivo audita la consulta y lo sirve con su tipo y un nombre legible", async () => {
    const doc = await prisma.documentoLaboral.findFirstOrThrow({
      where: { usuarioId: OPERARIO, tipoDocumentoId: tipoId("CONTRATO_LABORAL"), estado: "VIGENTE" },
    });
    const archivoServido = await comoJefe.archivo(doc.id, true);
    expect(archivoServido.mimeType).toBe("application/pdf");
    expect(archivoServido.nombre).toBe(`Contrato laboral firmado - Persona ${OPERARIO} (v1).pdf`);
    expect(drive.leerDocumentoExpediente).toHaveBeenCalledWith(doc.driveFileId);
    const evento = await prisma.auditoriaEvento.findFirst({
      where: { empresaId: EMPRESA, entidadId: OPERARIO, accion: "DESCARGAR_DOCUMENTO", actorId: JEFE },
    });
    expect(evento).not.toBeNull();
  });

  it("cambio de EPS: el certificado queda por actualizar y reemplazarlo lo deja al día", async () => {
    const cert = await comoGerente.subir(OPERARIO, subirDto("CERT_EPS"), archivo());
    const marcados = await prisma.$transaction((tx) =>
      marcarCertificadosPorActualizar(tx, {
        usuarioId: OPERARIO,
        antes: { eps: "SANITAS" },
        despues: { eps: "SURA" },
        actor: { id: GERENTE, rol: "gerente", nombre: "Gerente" },
      }),
    );
    expect(marcados).toBe(1);
    const marcado = await prisma.documentoLaboral.findUniqueOrThrow({ where: { id: cert.id } });
    expect(marcado.requiereActualizacion).toBe(true);
    expect(marcado.motivoActualizacion).toMatch(/de SANITAS a SURA/);

    const item = (await comoGerente.obtener(OPERARIO)).categorias
      .flatMap((c) => c.items)
      .find((i) => i.tipo.codigo === "CERT_EPS");
    expect(item?.estado).toBe("ACTUALIZAR");

    const nuevo = await comoGerente.reemplazar(cert.id, ReemplazarDocumentoDTO.parse({}), archivo());
    expect(nuevo.requiereActualizacion).toBe(false);
    // La versión reemplazada conserva la marca con la que quedó: es historia.
    expect((await prisma.documentoLaboral.findUniqueOrThrow({ where: { id: cert.id } })).requiereActualizacion).toBe(true);
  });

  it("purgar: solo el gerente y solo un anulado; el archivo va a la papelera de Drive", async () => {
    const vigente = await prisma.documentoLaboral.findFirstOrThrow({
      where: { usuarioId: OPERARIO, tipoDocumentoId: tipoId("CONTRATO_LABORAL"), estado: "VIGENTE" },
    });
    const anulado = await prisma.documentoLaboral.findFirstOrThrow({ where: { usuarioId: OPERARIO, estado: "ANULADO" } });

    expect((await esperarError(comoJefe.purgar(anulado.id, "Error de carga"))).status).toBe(403);
    expect(await esperarError(comoGerente.purgar(vigente.id, "Error de carga"))).toMatchObject({
      status: 409,
      code: "DOCUMENTO_NO_ANULADO",
    });

    await expect(comoGerente.purgar(anulado.id, "Documento de otra persona")).resolves.toEqual({ purgado: true });
    expect(await prisma.documentoLaboral.findUnique({ where: { id: anulado.id } })).toBeNull();
    expect(papeleraDrive).toHaveBeenCalledWith(anulado.driveFileId);
    const evento = await prisma.auditoriaEvento.findFirstOrThrow({
      where: { empresaId: EMPRESA, entidadId: OPERARIO, accion: "PURGAR" },
    });
    expect(comoTexto(evento)).not.toContain(anulado.driveFileId!);
  });

  it("no se elimina a quien tiene expediente: 409 en el servicio y Restrict en la base", async () => {
    expect(await esperarError(asegurarSinExpedienteParaBorrar(prisma, OPERARIO))).toMatchObject({
      status: 409,
      code: "USUARIO_CON_EXPEDIENTE",
    });
    await expect(prisma.usuario.delete({ where: { id: OPERARIO } })).rejects.toThrow();
    expect(await prisma.operario.findUnique({ where: { id: OPERARIO } })).not.toBeNull();
    await expect(asegurarSinExpedienteParaBorrar(prisma, JEFE)).resolves.toBeUndefined();
  });

  it("al cambiar de rol los documentos se quedan y los requisitos se recalculan", async () => {
    await prisma.$transaction([
      prisma.operario.delete({ where: { id: OPERARIO2 } }),
      prisma.supervisor.create({ data: { id: OPERARIO2, empresaId: EMPRESA } }),
      prisma.usuario.update({ where: { id: OPERARIO2 }, data: { rol: "supervisor" } }),
    ]);
    const expediente = await comoGerente.obtener(OPERARIO2);
    const items = expediente.categorias.flatMap((c) => c.items);
    expect(items.find((i) => i.tipo.codigo === "HOJA_VIDA")?.documentos).toHaveLength(1);
    // El examen de ingreso ya no es obligatorio (supervisor), pero su documento sigue ahí.
    expect(items.find((i) => i.tipo.codigo === "EXAMEN_INGRESO")).toMatchObject({ obligatorio: false, estado: "CARGADO" });
    expect(expediente.persona.rol).toBe("supervisor");
  });

  describe("integraciones", () => {
    const ENLACE_ALTURAS = "https://drive.google.com/file/d/enlaceAlturasHeredado12345/view";
    const ENLACE_EXAMEN = "https://intranet.example.com/examen-ingreso.pdf";
    const ID_LEGIBLE = "soporteLegibleEnDrive1234567";
    const ID_PRIVADO = "soportePrivadoEnDrive1234567";
    const ID_NO_PDF = "soporteQueNoEsPdf12345678901";
    const ID_OTRO_CURSO = "otroCursoDeSalvamento12345678";
    const bytesLegible = Buffer.from("%PDF-1.4\ncurso de salvamento migrado\n");

    const archivosDrive: Record<string, { meta: { nombre: string; mimeType: string; tamano: number; enPapelera: boolean }; bytes: Buffer }> = {
      [ID_LEGIBLE]: {
        meta: { nombre: "Curso salvamento.pdf", mimeType: "application/pdf", tamano: bytesLegible.length, enPapelera: false },
        bytes: bytesLegible,
      },
      [ID_NO_PDF]: {
        meta: { nombre: "examen.pdf", mimeType: "application/pdf", tamano: 4, enPapelera: false },
        bytes: Buffer.from("hola"),
      },
      [ID_OTRO_CURSO]: {
        meta: { nombre: "otro.pdf", mimeType: "application/pdf", tamano: 10, enPapelera: false },
        bytes: Buffer.from("%PDF-1.4 x"),
      },
    };
    let copias = 0;
    const driveMigracion = {
      metadatos: jest.fn(async (id: string) => archivosDrive[id]?.meta ?? null),
      descargar: jest.fn(async (id: string, destino: string) => fs.writeFileSync(destino, archivosDrive[id].bytes)),
      subirCopia: jest.fn(async () => `copia-migracion-${Date.now()}-${++copias}`),
      eliminar: jest.fn(async () => undefined),
    } satisfies DriveSoportes;

    it("carga masiva: los enlaces quedan como documentos por actualizar, sin duplicar y con el interruptor", async () => {
      const enlaces = { urlEvidenciaAlturas: ENLACE_ALTURAS, urlEvidenciaExamenIngreso: ` ${ENLACE_EXAMEN} ` };
      const creados = await prisma.$transaction((tx) =>
        registrarEnlacesDeOperario(tx, { empresaId: OTRA, usuarioId: AJENO, enlaces, origen: "CARGA_MASIVA" }),
      );
      expect(creados).toBe(2);

      const alturas = await prisma.documentoLaboral.findFirstOrThrow({
        where: { usuarioId: AJENO, tipoDocumento: { codigo: "CURSO_ALTURAS" } },
      });
      expect(alturas).toMatchObject({
        empresaId: OTRA,
        origen: "CARGA_MASIVA",
        estado: "VIGENTE",
        driveFileId: null,
        urlExterna: ENLACE_ALTURAS,
        requiereActualizacion: true,
        motivoActualizacion: MOTIVO_ENLACE_HEREDADO,
        subidoPorId: "carga-masiva",
      });
      expect(await prisma.operario.findUniqueOrThrow({ where: { id: AJENO } })).toMatchObject({
        cursoAlturas: true,
        examenIngreso: true,
      });
      const item = (await comoGerenteOtra.obtener(AJENO)).categorias
        .flatMap((c) => c.items)
        .find((i) => i.tipo.codigo === "CURSO_ALTURAS");
      expect(item?.estado).toBe("ACTUALIZAR");

      // Otra carga con el mismo Excel no repite nada.
      const otraVez = await prisma.$transaction((tx) =>
        registrarEnlacesDeOperario(tx, { empresaId: OTRA, usuarioId: AJENO, enlaces, origen: "CARGA_MASIVA" }),
      );
      expect(otraVez).toBe(0);

      // Con un curso real vigente, el enlace viejo no se registra.
      const conVigente = await prisma.$transaction((tx) =>
        registrarSoporteHeredado(tx, {
          empresaId: EMPRESA,
          usuarioId: OPERARIO,
          codigo: "CURSO_SALVAMENTO_ACUATICO",
          url: "https://drive.google.com/file/d/cualquierOtroEnlace1234567/view",
          origen: "CARGA_MASIVA",
        }),
      );
      expect(conVigente).toBe("YA_HAY_VIGENTE");
    });

    it("migración: la simulación no escribe; aplicar copia lo legible, enlaza lo demás y no repite", async () => {
      await prisma.operario.update({
        where: { id: AJENO },
        data: {
          urlEvidenciaSalvamento: `https://drive.google.com/file/d/${ID_LEGIBLE}/view?usp=sharing`,
          urlEvidenciaAlturas: ENLACE_ALTURAS,
          urlEvidenciaExamenIngreso: ENLACE_EXAMEN,
        },
      });
      await prisma.operario.update({
        where: { id: OPERARIO },
        data: {
          urlEvidenciaSalvamento: `https://drive.google.com/file/d/${ID_OTRO_CURSO}/view`,
          urlEvidenciaAlturas: `https://drive.google.com/open?id=${ID_PRIVADO}`,
          urlEvidenciaExamenIngreso: `https://drive.google.com/file/d/${ID_NO_PDF}/view`,
        },
      });
      const personas = [AJENO, OPERARIO];
      const resumen = (filas: Awaited<ReturnType<typeof migrarSoportesOperario>>) =>
        Object.fromEntries(filas.map((f) => [`${f.usuarioId}:${f.codigo}`, f.accion]));
      const documentosAntes = await prisma.documentoLaboral.count({ where: { usuarioId: { in: personas } } });

      const simulacion = await migrarSoportesOperario({ prisma, drive: driveMigracion, aplicar: false, usuarioIds: personas });
      expect(resumen(simulacion)).toEqual({
        [`${AJENO}:CURSO_SALVAMENTO_ACUATICO`]: "COPIAR",
        [`${AJENO}:CURSO_ALTURAS`]: "YA_REGISTRADO",
        [`${AJENO}:EXAMEN_INGRESO`]: "YA_REGISTRADO",
        [`${OPERARIO}:CURSO_SALVAMENTO_ACUATICO`]: "YA_HAY_VIGENTE",
        [`${OPERARIO}:CURSO_ALTURAS`]: "ENLACE",
        [`${OPERARIO}:EXAMEN_INGRESO`]: "COPIAR",
      });
      expect(simulacion.find((f) => f.codigo === "CURSO_ALTURAS" && f.usuarioId === OPERARIO)?.detalle).toMatch(
        /no puede leerlo/,
      );
      expect(driveMigracion.descargar).not.toHaveBeenCalled();
      expect(driveMigracion.subirCopia).not.toHaveBeenCalled();
      expect(await prisma.documentoLaboral.count({ where: { usuarioId: { in: personas } } })).toBe(documentosAntes);

      // Si la base falla después de copiar, la copia se borra de Drive.
      const prismaQueFalla = {
        operario: prisma.operario,
        documentoLaboral: prisma.documentoLaboral,
        $transaction: async () => {
          throw new Error("Falla simulada de la base");
        },
      } as unknown as PrismaClient;
      const conFalla = await migrarSoportesOperario({
        prisma: prismaQueFalla,
        drive: driveMigracion,
        aplicar: true,
        usuarioIds: [AJENO],
      });
      expect(conFalla.find((f) => f.codigo === "CURSO_SALVAMENTO_ACUATICO")).toMatchObject({ accion: "ERROR" });
      const copiaHuerfana = await driveMigracion.subirCopia.mock.results[0].value;
      expect(driveMigracion.eliminar).toHaveBeenCalledWith(copiaHuerfana);
      expect(await prisma.documentoLaboral.count({ where: { usuarioId: { in: personas } } })).toBe(documentosAntes);
      jest.clearAllMocks();

      const aplicada = await migrarSoportesOperario({ prisma, drive: driveMigracion, aplicar: true, usuarioIds: personas });
      expect(resumen(aplicada)).toMatchObject({
        [`${AJENO}:CURSO_SALVAMENTO_ACUATICO`]: "COPIAR",
        [`${OPERARIO}:CURSO_ALTURAS`]: "ENLACE",
        [`${OPERARIO}:EXAMEN_INGRESO`]: "ERROR",
      });
      expect(aplicada.find((f) => f.codigo === "EXAMEN_INGRESO" && f.usuarioId === OPERARIO)?.detalle).toMatch(
        /no es PDF, JPG ni PNG/,
      );
      expect(driveMigracion.subirCopia).toHaveBeenCalledTimes(1);
      expect(driveMigracion.subirCopia).toHaveBeenCalledWith(
        expect.objectContaining({ empresaId: OTRA, usuarioId: AJENO, mimeType: "application/pdf" }),
      );
      const copiaId = await driveMigracion.subirCopia.mock.results[0].value;
      const copiado = await prisma.documentoLaboral.findFirstOrThrow({
        where: { usuarioId: AJENO, tipoDocumento: { codigo: "CURSO_SALVAMENTO_ACUATICO" } },
      });
      expect(copiado).toMatchObject({
        origen: "MIGRACION",
        driveFileId: copiaId,
        urlExterna: null,
        nombreArchivo: "Curso salvamento.pdf",
        mimeType: "application/pdf",
        tamanoBytes: bytesLegible.length,
        sha256: crypto.createHash("sha256").update(bytesLegible).digest("hex"),
        requiereActualizacion: false,
        subidoPorId: "migracion",
      });
      expect((await prisma.operario.findUniqueOrThrow({ where: { id: AJENO } })).cursoSalvamentoAcuatico).toBe(true);
      const enlace = await prisma.documentoLaboral.findFirstOrThrow({
        where: { usuarioId: OPERARIO, tipoDocumento: { codigo: "CURSO_ALTURAS" } },
      });
      expect(enlace).toMatchObject({ origen: "MIGRACION", driveFileId: null, requiereActualizacion: true });
      // Las columnas viejas quedan como historia.
      expect((await prisma.operario.findUniqueOrThrow({ where: { id: AJENO } })).urlEvidenciaSalvamento).toContain(
        ID_LEGIBLE,
      );

      jest.clearAllMocks();
      const otraVez = await migrarSoportesOperario({ prisma, drive: driveMigracion, aplicar: true, usuarioIds: personas });
      expect(otraVez.filter((f) => f.accion === "COPIAR" || f.accion === "ENLACE")).toEqual([]);
      expect(driveMigracion.subirCopia).not.toHaveBeenCalled();
    });

    it("avisos de vencimiento: a quien puede verlo, una sola vez por estado y nunca de un retirado", async () => {
      const curso = await prisma.documentoLaboral.findFirstOrThrow({
        where: { usuarioId: OPERARIO, tipoDocumento: { codigo: "CURSO_SALVAMENTO_ACUATICO" }, estado: "VIGENTE" },
      });
      expect(curso.fechaVencimiento?.toISOString().slice(0, 10)).toBe("2027-06-01");
      const notificaciones = new NotificacionService(prisma);
      const avisosDe = (tipo: string) =>
        prisma.notificacion.findMany({ where: { tipo, referenciaId: curso.id }, orderBy: { usuarioId: "asc" } });

      // 20 de mayo a las 10 a. m. en Bogotá: faltan 12 días (aviso de 30).
      await avisarVencimientosExpediente(prisma, notificaciones, new Date("2027-05-20T15:00:00Z"));
      const porVencer = await avisosDe(AVISO_EXPEDIENTE_POR_VENCER);
      // Gerente y jefe (que ve por defecto); el supervisor no tiene el permiso.
      expect(porVencer.map((n) => n.usuarioId)).toEqual([GERENTE, JEFE].sort());
      expect(porVencer[0].mensaje).toBe(
        `Persona ${OPERARIO}: "Curso de salvamento acuático" vence el 01/06/2027 (en 12 días). Sube el nuevo en su expediente laboral.`,
      );
      expect(porVencer[0].data).toEqual({ usuarioId: OPERARIO, documentoId: curso.id });

      await avisarVencimientosExpediente(prisma, notificaciones, new Date("2027-05-25T15:00:00Z"));
      expect(await avisosDe(AVISO_EXPEDIENTE_POR_VENCER)).toHaveLength(2);

      await avisarVencimientosExpediente(prisma, notificaciones, new Date("2027-06-02T15:00:00Z"));
      const vencido = await avisosDe(AVISO_EXPEDIENTE_VENCIDO);
      expect(vencido).toHaveLength(2);
      expect(vencido[0].titulo).toBe("Documento vencido: Curso de salvamento acuático");

      // De un retirado no se avisa.
      await prisma.notificacion.deleteMany({ where: { referenciaId: curso.id } });
      await prisma.usuario.update({ where: { id: OPERARIO }, data: { activo: false } });
      try {
        await avisarVencimientosExpediente(prisma, notificaciones, new Date("2027-06-02T15:00:00Z"));
        expect(await avisosDe(AVISO_EXPEDIENTE_VENCIDO)).toHaveLength(0);
      } finally {
        await prisma.usuario.update({ where: { id: OPERARIO }, data: { activo: true } });
      }
    });

    it("planilla: el resumen del expediente solo sale de quien se puede ver", async () => {
      const resumenes = await comoJefe.resumenesPara([OPERARIO, GERENTE, AJENO, JEFE]);
      expect([...resumenes.keys()].sort()).toEqual([JEFE, OPERARIO].sort());

      const filas = [{ cedula: OPERARIO }, { cedula: GERENTE }] as unknown as FilaPlanilla[];
      const [deOperario, deGerente] = adjuntarExpedientePlanilla(filas, resumenes);
      expect(deGerente.expediente).toBeNull();
      expect(deOperario.expediente).toMatchObject({ semaforo: expect.any(String), completo: false });
      expect(deOperario.expediente!.obligatoriosCumplidos).toBeLessThanOrEqual(deOperario.expediente!.obligatoriosTotal);
      expect(Object.keys(deOperario.expediente!).sort()).toEqual(
        ["completo", "obligatoriosCumplidos", "obligatoriosTotal", "pendientes", "porActualizar", "porVencer", "semaforo", "vencidos"].sort(),
      );
    });

    it("plaza de salvavidas: avisa (sin bloquear) solo si no hay curso de salvamento vigente", async () => {
      expect(await advertenciaPlazaSalvavidas(prisma, { roles: ["SALVAVIDAS"], operarioId: OPERARIO })).toBeNull();
      expect(await advertenciaPlazaSalvavidas(prisma, { roles: ["ASEO"], operarioId: JEFE })).toBeNull();
      expect(await advertenciaPlazaSalvavidas(prisma, { roles: ["SALVAVIDAS"], operarioId: null })).toBeNull();
      expect(await advertenciaPlazaSalvavidas(prisma, { roles: ["SALVAVIDAS", "ASEO"], operarioId: JEFE })).toBe(
        `Persona ${JEFE} no tiene un curso de salvamento acuático vigente en su expediente laboral. La plaza quedó asignada; sube el soporte cuando lo tengas.`,
      );
    });
  });
});
