// Estado del expediente laboral (función pura): requisitos por rol y función,
// curso marcado sin soporte, vencimientos en días de Bogotá, retiro solo para
// inactivos y versiones no vigentes ignoradas. Reglas en docs/expediente-laboral.md.
import { CategoriaDocumentoLaboral, EstadoDocumentoLaboral, Rol, TipoFuncion } from "@prisma/client";

import { CATALOGO_BASE } from "../../src/model/ExpedienteLaboral";
import {
  calcularEstadoExpediente,
  estadoDeDocumento,
  tipoObligatorioPara,
  type DocumentoParaEstado,
  type PersonaParaEstado,
  type TipoParaEstado,
} from "../../src/services/expediente/estadoExpediente";

const HOY = "2026-12-03";

/** El catálogo base como lo crea el servicio (ids 1..n en su orden). */
const TIPOS: TipoParaEstado[] = CATALOGO_BASE.map((t, i) => ({
  id: i + 1,
  codigo: t.codigo,
  nombre: t.nombre,
  categoria: t.categoria,
  permiteVarios: t.permiteVarios ?? false,
  manejaVencimiento: t.manejaVencimiento ?? false,
  diasAvisoVencimiento: t.diasAvisoVencimiento ?? 30,
  requeridoParaRoles: t.requeridoParaRoles ?? [],
  requeridoParaFunciones: t.requeridoParaFunciones ?? [],
  activo: true,
  orden: (i + 1) * 10,
}));
const tipo = (codigo: string) => TIPOS.find((t) => t.codigo === codigo)!;

let siguienteId = 1;
function doc(codigo: string, extra: Partial<DocumentoParaEstado> = {}): DocumentoParaEstado {
  return {
    id: siguienteId++,
    tipoDocumentoId: tipo(codigo).id,
    estado: EstadoDocumentoLaboral.VIGENTE,
    fechaVencimiento: null,
    requiereActualizacion: false,
    creadoEn: new Date("2026-11-01T15:00:00Z"),
    ...extra,
  };
}

function operario(extra: Partial<PersonaParaEstado> = {}): PersonaParaEstado {
  return {
    rol: Rol.operario,
    activo: true,
    funciones: [TipoFuncion.TODERO],
    interruptores: { cursoSalvamentoAcuatico: false, cursoAlturas: false, examenIngreso: false },
    ...extra,
  };
}

const BASICOS_OPERARIO = [
  "CONTRATO_LABORAL",
  "DOCUMENTO_IDENTIDAD",
  "HOJA_VIDA",
  "CERT_EPS",
  "CERT_ARL",
  "CERT_PENSION",
  "CERT_CAJA",
  "EXAMEN_INGRESO",
];

const fecha = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

describe("requisitos por rol y función", () => {
  test("un operario todero debe tener 8 documentos; un salvavidas, además el curso", () => {
    const todero = calcularEstadoExpediente({ tipos: TIPOS, documentos: [], persona: operario(), hoyYmd: HOY });
    expect(todero.items.map((i) => i.codigo).sort()).toEqual([...BASICOS_OPERARIO].sort());
    expect(todero.resumen).toMatchObject({
      obligatoriosTotal: 8,
      obligatoriosCumplidos: 0,
      pendientes: 8,
      semaforo: "ROJO",
      completo: false,
    });

    const salvavidas = calcularEstadoExpediente({
      tipos: TIPOS,
      documentos: [],
      persona: operario({ funciones: [TipoFuncion.TODERO, TipoFuncion.SALVAVIDAS] }),
      hoyYmd: HOY,
    });
    expect(salvavidas.resumen.obligatoriosTotal).toBe(9);
    expect(salvavidas.items.find((i) => i.codigo === "CURSO_SALVAMENTO_ACUATICO")).toMatchObject({
      obligatorio: true,
      estado: "PENDIENTE",
    });
  });

  test("un gerente no necesita contrato ni examen; el de retiro solo se exige a inactivos", () => {
    const gerente: PersonaParaEstado = { rol: Rol.gerente, activo: true, funciones: [], interruptores: null };
    const { items } = calcularEstadoExpediente({ tipos: TIPOS, documentos: [], persona: gerente, hoyYmd: HOY });
    expect(items.map((i) => i.codigo)).not.toContain("CONTRATO_LABORAL");
    expect(items.map((i) => i.codigo)).not.toContain("EXAMEN_INGRESO");

    const retiro = tipo("TERMINACION_CONTRATO");
    expect(retiro.categoria).toBe(CategoriaDocumentoLaboral.RETIRO);
    expect(tipoObligatorioPara(retiro, operario())).toBe(false);
    expect(tipoObligatorioPara(retiro, operario({ activo: false }))).toBe(true);
  });

  test("un tipo desactivado no se exige, pero sus documentos vigentes siguen saliendo", () => {
    const tipos = TIPOS.map((t) => (t.codigo === "HOJA_VIDA" ? { ...t, activo: false } : t));
    const hoja = doc("HOJA_VIDA");
    const { items, resumen } = calcularEstadoExpediente({
      tipos,
      documentos: [hoja],
      persona: operario(),
      hoyYmd: HOY,
    });
    expect(items.find((i) => i.codigo === "HOJA_VIDA")).toMatchObject({
      obligatorio: false,
      estado: "CARGADO",
      documentoIds: [hoja.id],
    });
    expect(resumen.obligatoriosTotal).toBe(7);
  });
});

describe("estado de cada documento", () => {
  const curso = tipo("CURSO_ALTURAS");

  test("vence hoy: todavía sirve; ayer: vencido; dentro del aviso: por vencer", () => {
    expect(estadoDeDocumento({ fechaVencimiento: fecha(HOY), requiereActualizacion: false }, curso, HOY)).toEqual({
      estado: "POR_VENCER",
      diasParaVencer: 0,
    });
    expect(
      estadoDeDocumento({ fechaVencimiento: fecha("2026-12-02"), requiereActualizacion: false }, curso, HOY),
    ).toEqual({ estado: "VENCIDO", diasParaVencer: -1 });
    expect(
      estadoDeDocumento({ fechaVencimiento: fecha("2027-01-02"), requiereActualizacion: false }, curso, HOY).estado,
    ).toBe("POR_VENCER");
    expect(
      estadoDeDocumento({ fechaVencimiento: fecha("2027-01-03"), requiereActualizacion: false }, curso, HOY),
    ).toEqual({ estado: "CARGADO", diasParaVencer: 31 });
  });

  test("vencido pesa más que por actualizar, y este más que por vencer", () => {
    expect(
      estadoDeDocumento({ fechaVencimiento: fecha("2026-01-01"), requiereActualizacion: true }, curso, HOY).estado,
    ).toBe("VENCIDO");
    expect(
      estadoDeDocumento({ fechaVencimiento: fecha("2026-12-10"), requiereActualizacion: true }, curso, HOY).estado,
    ).toBe("ACTUALIZAR");
  });

  test("un tipo sin vencimiento ignora la fecha", () => {
    expect(
      estadoDeDocumento(
        { fechaVencimiento: fecha("2020-01-01"), requiereActualizacion: false },
        tipo("CONTRATO_LABORAL"),
        HOY,
      ),
    ).toEqual({ estado: "CARGADO", diasParaVencer: null });
  });
});

describe("resumen y semáforo", () => {
  const completos = () => BASICOS_OPERARIO.map((codigo) => doc(codigo));

  test("todo cargado: verde y completo", () => {
    const { resumen } = calcularEstadoExpediente({
      tipos: TIPOS,
      documentos: completos(),
      persona: operario(),
      hoyYmd: HOY,
    });
    expect(resumen).toEqual({
      obligatoriosTotal: 8,
      obligatoriosCumplidos: 8,
      pendientes: 0,
      vencidos: 0,
      porVencer: 0,
      porActualizar: 0,
      semaforo: "VERDE",
      completo: true,
    });
  });

  test("certificado por actualizar: cumple, pero amarillo", () => {
    const docs = completos().map((d) =>
      d.tipoDocumentoId === tipo("CERT_EPS").id ? { ...d, requiereActualizacion: true } : d,
    );
    const { resumen } = calcularEstadoExpediente({ tipos: TIPOS, documentos: docs, persona: operario(), hoyYmd: HOY });
    expect(resumen).toMatchObject({ obligatoriosCumplidos: 8, porActualizar: 1, semaforo: "AMARILLO", completo: true });
  });

  test("curso marcado en el operario sin archivo: pendiente de soporte aunque no sea obligatorio", () => {
    const { items, resumen } = calcularEstadoExpediente({
      tipos: TIPOS,
      documentos: completos(),
      persona: operario({ interruptores: { cursoAlturas: true } }),
      hoyYmd: HOY,
    });
    expect(items.find((i) => i.codigo === "CURSO_ALTURAS")).toMatchObject({
      obligatorio: false,
      estado: "PENDIENTE_SOPORTE",
    });
    expect(resumen).toMatchObject({ pendientes: 1, semaforo: "AMARILLO", completo: true });
  });

  test("curso obligatorio vencido: rojo e incompleto", () => {
    const persona = operario({ funciones: [TipoFuncion.SALVAVIDAS] });
    const docs = [...completos(), doc("CURSO_SALVAMENTO_ACUATICO", { fechaVencimiento: fecha("2026-11-30") })];
    const { resumen } = calcularEstadoExpediente({ tipos: TIPOS, documentos: docs, persona, hoyYmd: HOY });
    expect(resumen).toMatchObject({ obligatoriosCumplidos: 8, obligatoriosTotal: 9, vencidos: 1, semaforo: "ROJO", completo: false });
  });

  test("las versiones reemplazadas y anuladas no cuentan", () => {
    const docs = [
      doc("CONTRATO_LABORAL", { estado: EstadoDocumentoLaboral.REEMPLAZADO }),
      doc("HOJA_VIDA", { estado: EstadoDocumentoLaboral.ANULADO }),
    ];
    const { items } = calcularEstadoExpediente({ tipos: TIPOS, documentos: docs, persona: operario(), hoyYmd: HOY });
    expect(items.find((i) => i.codigo === "CONTRATO_LABORAL")?.estado).toBe("PENDIENTE");
    expect(items.find((i) => i.codigo === "HOJA_VIDA")?.estado).toBe("PENDIENTE");
  });

  test("con varios documentos vigentes de un tipo, basta uno al día", () => {
    const tipos = TIPOS.map((t) => (t.codigo === "CURSO_ALTURAS" ? { ...t, permiteVarios: true } : t));
    const viejo = doc("CURSO_ALTURAS", { fechaVencimiento: fecha("2026-01-01") });
    const nuevo = doc("CURSO_ALTURAS", { fechaVencimiento: fecha("2027-12-01") });
    const { items } = calcularEstadoExpediente({
      tipos,
      documentos: [viejo, nuevo],
      persona: operario(),
      hoyYmd: HOY,
    });
    expect(items.find((i) => i.codigo === "CURSO_ALTURAS")).toMatchObject({
      estado: "CARGADO",
      documentoIds: expect.arrayContaining([viejo.id, nuevo.id]),
    });
  });
});
