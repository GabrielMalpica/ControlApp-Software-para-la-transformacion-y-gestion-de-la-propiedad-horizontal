// src/services/comercial/DocumentosComercialesPdf.ts
//
// Documentos del módulo comercial (docs/comercial.md), con pdfkit:
//   - Cotización (se archiva al emitir; el cliente la descarga por el enlace).
//   - Orden operativa interna (personas, actividades, recursos, seguridad).
//   - Confirmación de servicio para el cliente (sin costos, márgenes,
//     proveedores ni datos personales de trabajadores).
//   - Acta de ejecución y entrega.
import type { Prisma } from "@prisma/client";

import { formatearPesos } from "../../utils/dineroCop";
import { COLORES, datos, fechaCorta, fechaHora, nuevoDocumento, parrafo, seccion, tabla } from "../../utils/pdfModulo";
import type { ClienteVista } from "./ClienteComercialService";

type LineaDoc = {
  codigo: string;
  nombre: string;
  colorPrincipal?: string | null;
  colorAcento?: string | null;
  logo?: Buffer | null;
};

function marca(linea: LineaDoc, titulo: string, subtitulo: string, codigo: string) {
  return {
    titulo,
    subtitulo,
    firma: `CONTROL SAS · ${linea.nombre}`,
    codigo,
    logo: linea.logo ?? null,
    colorPrincipal: linea.colorPrincipal ?? COLORES.verde,
    colorAcento: linea.colorAcento ?? COLORES.amarillo,
  };
}

function bloqueCliente(doc: Parameters<typeof datos>[0], cliente: ClienteVista | Record<string, unknown>) {
  const c = cliente as ClienteVista;
  seccion(doc, "Datos del cliente");
  datos(doc, [
    ["Cliente", c.nombre],
    [c.tipoDocumento ?? "Documento", c.documento],
    ["Dirección", c.direccion],
    ["Ciudad", c.ciudad],
    ["Contacto", [c.contactoNombre, c.contactoCargo].filter(Boolean).join(" · ")],
    ["Teléfono", c.telefono],
    ["Correo", c.correo],
  ]);
}

type VersionDoc = Prisma.CotizacionVersionGetPayload<{ include: { items: true } }>;

export async function documentoCotizacion(entrada: {
  codigo: string;
  linea: LineaDoc;
  version: VersionDoc;
  cliente: ClienteVista | Record<string, unknown>;
  borrador?: boolean;
}): Promise<Buffer> {
  const { version } = entrada;
  const { doc, terminar } = nuevoDocumento(
    marca(entrada.linea, entrada.borrador ? "COTIZACIÓN (BORRADOR)" : "COTIZACIÓN", version.titulo, `${entrada.codigo} · v${version.numero}`),
  );
  datos(doc, [
    ["Consecutivo", `${entrada.codigo} (versión ${version.numero})`],
    ["Fecha de emisión", version.fechaEmision ? fechaCorta(version.fechaEmision) : "Sin emitir"],
    ["Vigencia", `${version.vigenciaDias} días calendario`],
    ["Válida hasta", version.fechaVencimiento ? fechaCorta(version.fechaVencimiento) : "—"],
  ]);
  if (entrada.borrador) {
    parrafo(doc, "Documento en borrador: no constituye una oferta emitida.", { color: COLORES.rojo, negrita: true });
  }
  bloqueCliente(doc, entrada.cliente);

  if (version.objeto || version.alcance) {
    seccion(doc, "Objeto y alcance");
    if (version.objeto) parrafo(doc, version.objeto);
    if (version.alcance) parrafo(doc, version.alcance);
  }

  seccion(doc, "Valor del servicio");
  tabla(
    doc,
    [
      { titulo: "Descripción", ancho: 5 },
      { titulo: "Unidad", ancho: 1.3 },
      { titulo: "Cant.", ancho: 1.1, alinear: "right" },
      { titulo: "Valor unitario", ancho: 2, alinear: "right" },
      { titulo: "Descuento", ancho: 1.6, alinear: "right" },
      { titulo: "Valor", ancho: 2, alinear: "right" },
    ],
    version.items.map((i) => [
      i.descripcion,
      i.unidad,
      i.cantidad.toString(),
      formatearPesos(i.precioUnitario),
      i.descuento.greaterThan(0) ? formatearPesos(i.descuento) : "",
      formatearPesos(i.base),
    ]),
  );

  const totales = (version.totalesJson ?? {}) as {
    grupos?: Array<{
      tratamiento: { nombre: string };
      modoAiu: string;
      aiu: string;
      aiuSumado: boolean;
      administracion: string;
      imprevistos: string;
      utilidad: string;
      baseIva: string;
      baseGravable: string;
      tarifaIvaPct: string;
      iva: string;
    }>;
    precioAntesImpuestos?: string;
  };
  const filasTotales: Array<[string, string]> = [["Subtotal", formatearPesos(version.subtotal)]];
  if (version.descuentos.greaterThan(0)) filasTotales.push(["Descuentos", `-${formatearPesos(version.descuentos)}`]);
  for (const g of totales.grupos ?? []) {
    if (g.modoAiu !== "NO_APLICA" && g.aiu !== "0") {
      filasTotales.push([
        `AIU ${g.aiuSumado ? "" : "(incluido en el precio) "}— ${g.tratamiento.nombre}`,
        `${formatearPesos(g.aiu)} (A ${formatearPesos(g.administracion)} · I ${formatearPesos(g.imprevistos)} · U ${formatearPesos(g.utilidad)})`,
      ]);
    }
  }
  if (totales.precioAntesImpuestos) filasTotales.push(["Precio antes de IVA", formatearPesos(totales.precioAntesImpuestos)]);
  for (const g of totales.grupos ?? []) {
    if (g.iva !== "0") {
      filasTotales.push([`IVA ${g.tarifaIvaPct} % sobre ${etiquetaBase(g.baseIva)} (${formatearPesos(g.baseGravable)}) — ${g.tratamiento.nombre}`, formatearPesos(g.iva)]);
    }
  }
  tabla(doc, [{ titulo: "Resumen", ancho: 6 }, { titulo: "Valor", ancho: 3, alinear: "right" }], filasTotales);
  doc.save();
  const y = doc.y;
  doc.rect(46, y, 520, 30).fill(entrada.linea.colorAcento ?? COLORES.amarillo);
  doc.fillColor(entrada.linea.colorPrincipal ?? COLORES.verde).font("Helvetica-Bold").fontSize(15).text(`TOTAL: ${formatearPesos(version.total)}`, 56, y + 8, { width: 500, align: "right" });
  doc.restore();
  doc.y = y + 40;

  const bloques: Array<[string, string | null]> = [
    ["Condiciones comerciales", version.condiciones],
    ["Incluye", version.inclusiones],
    ["No incluye", version.exclusiones],
    ["Forma de pago", version.formaPago],
    ["Tiempo estimado de ejecución", version.tiempoEjecucion],
    ["Garantía", version.garantia],
    ["Observaciones", version.observaciones],
  ];
  for (const [titulo, texto] of bloques) {
    if (!texto) continue;
    seccion(doc, titulo);
    parrafo(doc, texto);
  }

  seccion(doc, "Aceptación");
  parrafo(
    doc,
    "Esta cotización puede aceptarse por el enlace de consulta enviado por CONTROL SAS o por confirmación escrita del cliente. " +
      "La aceptación corresponde únicamente a esta versión y debe darse dentro de su vigencia. " +
      "La aceptación por enlace es una aceptación electrónica simple, no una firma electrónica certificada.",
  );
  return terminar();
}

function etiquetaBase(base: string): string {
  return { AIU: "el AIU", UTILIDAD: "la utilidad", SUBTOTAL: "el subtotal", SUBTOTAL_AIU: "subtotal + AIU", NINGUNA: "—" }[base] ?? base;
}

export type OrdenDoc = {
  codigo: string;
  cotizacionCodigo: string;
  version: number;
  linea: LineaDoc;
  cliente: ClienteVista | Record<string, unknown>;
  titulo: string;
  alcance: string | null;
  items: Array<{ descripcion: string; unidad: string; cantidad: string }>;
  condiciones: string | null;
  fechaInicio: Date | null;
  fechaFin: Date | null;
  direccionServicio: string | null;
  instruccionesAcceso: string | null;
  instruccionesSeguridad: string | null;
  evidenciasRequeridas: string | null;
  observaciones: string | null;
  supervisor: string | null;
  operarios: string[];
  actividades: Array<{ descripcion: string; fechaInicio: Date; fechaFin: Date; estado: string }>;
  recursos: Array<{ tipo: string; descripcion: string; cantidad: string; unidad: string; estado: string; proveedor: string | null; costoEstimado: string | null }>;
};

export async function documentoOrden(orden: OrdenDoc, version: "INTERNA" | "CLIENTE"): Promise<Buffer> {
  const interna = version === "INTERNA";
  const { doc, terminar } = nuevoDocumento(
    marca(orden.linea, interna ? "ORDEN OPERATIVA INTERNA" : "CONFIRMACIÓN DE SERVICIO", orden.titulo, orden.codigo),
  );
  datos(doc, [
    ["Orden de servicio", orden.codigo],
    ["Cotización aprobada", `${orden.cotizacionCodigo} (versión ${orden.version})`],
    ["Fecha de inicio", orden.fechaInicio ? fechaHora(orden.fechaInicio) : "Por programar"],
    ["Fecha de finalización", orden.fechaFin ? fechaHora(orden.fechaFin) : "Por programar"],
    ["Lugar del servicio", orden.direccionServicio],
  ]);
  bloqueCliente(doc, orden.cliente);
  seccion(doc, "Servicio contratado");
  parrafo(doc, orden.titulo, { negrita: true });
  if (orden.alcance) parrafo(doc, orden.alcance);
  if (orden.items.length) {
    tabla(
      doc,
      [
        { titulo: "Concepto", ancho: 6 },
        { titulo: "Unidad", ancho: 1.5 },
        { titulo: "Cantidad", ancho: 1.5, alinear: "right" },
      ],
      orden.items.map((i) => [i.descripcion, i.unidad, i.cantidad]),
    );
  }
  if (orden.instruccionesAcceso) {
    seccion(doc, "Instrucciones de acceso");
    parrafo(doc, orden.instruccionesAcceso);
  }

  if (interna) {
    seccion(doc, "Personal");
    datos(doc, [
      ["Supervisor", orden.supervisor ?? "Sin asignar"],
      ["Trabajadores", orden.operarios.join(", ") || "Sin asignar"],
    ]);
    seccion(doc, "Actividades operativas");
    tabla(
      doc,
      [
        { titulo: "Actividad", ancho: 5 },
        { titulo: "Inicio", ancho: 2 },
        { titulo: "Fin", ancho: 2 },
        { titulo: "Estado", ancho: 1.6 },
      ],
      orden.actividades.map((a) => [a.descripcion, fechaHora(a.fechaInicio), fechaHora(a.fechaFin), a.estado.toLowerCase()]),
    );
    if (orden.recursos.length) {
      seccion(doc, "Herramientas, equipos, materiales y proveedores");
      tabla(
        doc,
        [
          { titulo: "Tipo", ancho: 1.6 },
          { titulo: "Descripción", ancho: 3.6 },
          { titulo: "Cant.", ancho: 1.4, alinear: "right" },
          { titulo: "Proveedor", ancho: 2 },
          { titulo: "Costo est.", ancho: 1.6, alinear: "right" },
          { titulo: "Estado", ancho: 1.5 },
        ],
        orden.recursos.map((r) => [
          r.tipo.replace(/_/g, " ").toLowerCase(),
          r.descripcion,
          `${r.cantidad} ${r.unidad}`,
          r.proveedor ?? "",
          r.costoEstimado ? formatearPesos(r.costoEstimado) : "",
          r.estado.toLowerCase(),
        ]),
      );
    }
    if (orden.instruccionesSeguridad) {
      seccion(doc, "Requisitos de seguridad");
      parrafo(doc, orden.instruccionesSeguridad);
    }
    if (orden.evidenciasRequeridas) {
      seccion(doc, "Evidencias requeridas");
      parrafo(doc, orden.evidenciasRequeridas);
    }
    if (orden.observaciones) {
      seccion(doc, "Observaciones internas");
      parrafo(doc, orden.observaciones);
    }
  } else {
    if (orden.condiciones) {
      seccion(doc, "Condiciones relevantes");
      parrafo(doc, orden.condiciones);
    }
    seccion(doc, "Confirmación");
    parrafo(doc, `El servicio se ejecutará conforme al alcance aprobado de la cotización ${orden.cotizacionCodigo} (versión ${orden.version}).`);
  }
  return terminar();
}

export async function documentoActa(entrada: {
  orden: OrdenDoc;
  conceptoSupervision: string;
  verificadoPor: string;
  verificadoEn: Date;
  aceptadaPorCliente: boolean;
  nombreRecibe: string | null;
  medioAceptacion: string | null;
  observaciones: string | null;
  evidencias: number;
}): Promise<Buffer> {
  const { orden } = entrada;
  const { doc, terminar } = nuevoDocumento(marca(orden.linea, "ACTA DE EJECUCIÓN Y ENTREGA", orden.titulo, orden.codigo));
  datos(doc, [
    ["Orden de servicio", orden.codigo],
    ["Cotización", `${orden.cotizacionCodigo} (versión ${orden.version})`],
    ["Lugar", orden.direccionServicio],
    ["Fechas", `${orden.fechaInicio ? fechaHora(orden.fechaInicio) : "—"} a ${orden.fechaFin ? fechaHora(orden.fechaFin) : "—"}`],
  ]);
  bloqueCliente(doc, orden.cliente);
  seccion(doc, "Alcance ejecutado");
  parrafo(doc, orden.alcance ?? orden.titulo);
  seccion(doc, "Actividades realizadas");
  tabla(
    doc,
    [
      { titulo: "Actividad", ancho: 6 },
      { titulo: "Estado", ancho: 2 },
    ],
    orden.actividades.map((a) => [a.descripcion, a.estado.toLowerCase()]),
  );
  seccion(doc, "Concepto de supervisión");
  parrafo(doc, entrada.conceptoSupervision);
  datos(doc, [
    ["Verificado por", entrada.verificadoPor],
    ["Fecha de verificación", fechaHora(entrada.verificadoEn)],
    ["Fotos de evidencia en las actividades", entrada.evidencias],
  ]);
  seccion(doc, "Entrega al cliente");
  datos(doc, [
    ["Aceptación del cliente", entrada.aceptadaPorCliente ? "Aceptada" : "Sin aceptación registrada"],
    ["Recibe", entrada.nombreRecibe],
    ["Medio", entrada.medioAceptacion],
  ]);
  if (entrada.observaciones) parrafo(doc, entrada.observaciones);
  return terminar();
}
