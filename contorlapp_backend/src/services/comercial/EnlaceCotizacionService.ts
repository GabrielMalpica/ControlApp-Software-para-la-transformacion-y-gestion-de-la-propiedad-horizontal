// src/services/comercial/EnlaceCotizacionService.ts
//
// Enlace de consulta y aceptación de una cotización (docs/comercial.md):
//  - Token aleatorio de 256 bits; en la base solo queda su SHA-256.
//  - Ligado a UNA versión emitida; vence con la vigencia de la cotización y
//    se revoca al reemitir, anular o responder.
//  - La página no muestra ids internos, costos, márgenes ni datos del equipo.
//  - La respuesta pasa por `CotizacionService.aplicarDecision` (una sola por
//    versión, con candado): no hay aprobaciones dobles.
//  - Es una aceptación electrónica simple, no una firma certificada.
import crypto from "crypto";

import type { PrismaClient } from "@prisma/client";
import type { z } from "zod";

import { errorAplicacion } from "../../aplicacion/contexto";
import { actorAuditoriaDe, type ActorModulo } from "../../controller/actorModulo";
import { ModuloAuditoria } from "../../model/Auditoria";
import type { DecisionPublicaDTO } from "../../model/Comercial";
import { formatearPesos } from "../../utils/dineroCop";
import { fechaCorta } from "../../utils/pdfModulo";
import { AuditoriaService } from "../AuditoriaService";
import { CotizacionService, hashToken } from "./CotizacionService";

const TOKEN_VALIDO = /^[A-Za-z0-9_-]{40,60}$/;

type EstadoEnlace =
  | { estado: "VIGENTE" | "RESPONDIDA"; enlaceId: number; vista: VistaPublica }
  | { estado: "NO_DISPONIBLE"; mensaje: string };

export type VistaPublica = {
  empresa: string;
  linea: string;
  colorPrincipal: string;
  colorAcento: string;
  codigo: string;
  version: number;
  titulo: string;
  objeto: string | null;
  alcance: string | null;
  cliente: string;
  items: Array<{ descripcion: string; unidad: string; cantidad: string; valorUnitario: string; valor: string }>;
  subtotal: string;
  aiu: string;
  iva: string;
  total: string;
  condiciones: string | null;
  inclusiones: string | null;
  exclusiones: string | null;
  formaPago: string | null;
  tiempoEjecucion: string | null;
  garantia: string | null;
  fechaEmision: string;
  vigenteHasta: string;
  respuesta: { decision: string; nombre: string; fecha: string } | null;
};

export class EnlaceCotizacionService {
  private cotizaciones: CotizacionService;

  constructor(private prisma: PrismaClient) {
    this.cotizaciones = new CotizacionService(prisma);
  }

  /** Crea (o renueva) el enlace de la versión emitida vigente. Devuelve el token una sola vez. */
  async generar(actor: ActorModulo, cotizacionId: number): Promise<{ token: string; expiraEn: Date }> {
    const cotizacion = await this.cotizaciones.exigir(actor, cotizacionId);
    const version = await this.prisma.cotizacionVersion.findFirstOrThrow({
      where: { cotizacionId, numero: cotizacion.versionActual },
      include: { decision: { select: { id: true } } },
    });
    if (version.estado !== "EMITIDA" || !version.fechaVencimiento) {
      throw errorAplicacion(409, "Solo se comparte una versión emitida.", "VERSION_NO_EMITIDA");
    }
    if (version.decision) throw errorAplicacion(409, "Esta versión ya tiene respuesta.", "YA_RESPONDIDA");
    if (version.fechaVencimiento.getTime() < Date.now()) {
      throw errorAplicacion(409, "La cotización está vencida: reemítala para compartirla.", "COTIZACION_VENCIDA");
    }
    const token = crypto.randomBytes(32).toString("base64url");
    await this.prisma.$transaction([
      this.prisma.cotizacionEnlace.updateMany({ where: { versionId: version.id, revocadoEn: null }, data: { revocadoEn: new Date() } }),
      this.prisma.cotizacionEnlace.create({
        data: { versionId: version.id, tokenHash: hashToken(token), expiraEn: version.fechaVencimiento, creadoPorId: actor.id },
      }),
    ]);
    await new AuditoriaService(this.prisma).registrar({
      modulo: ModuloAuditoria.COMERCIAL,
      entidad: "Cotizacion",
      entidadId: cotizacionId,
      accion: "GENERAR_ENLACE",
      empresaId: actor.empresaId,
      actor: actorAuditoriaDe(actor),
      descripcion: `Enlace de consulta de ${cotizacion.codigo} v${version.numero}`,
    });
    return { token, expiraEn: version.fechaVencimiento };
  }

  async consultar(token: string, registrarAcceso = true): Promise<EstadoEnlace> {
    const noDisponible = (mensaje: string): EstadoEnlace => ({ estado: "NO_DISPONIBLE", mensaje });
    if (!TOKEN_VALIDO.test(token)) return noDisponible("El enlace no es válido.");
    const enlace = await this.prisma.cotizacionEnlace.findUnique({
      where: { tokenHash: hashToken(token) },
      include: {
        version: {
          include: {
            items: { orderBy: { orden: "asc" } },
            decision: true,
            cotizacion: { include: { linea: true, empresa: { select: { nombre: true } } } },
          },
        },
      },
    });
    if (!enlace) return noDisponible("El enlace no es válido.");
    const { version } = enlace;
    const respondida = !!version.decision;
    if (!respondida) {
      if (enlace.revocadoEn) return noDisponible("Este enlace ya no está activo: la cotización fue actualizada o retirada. Solicite el enlace vigente.");
      if (enlace.expiraEn.getTime() < Date.now()) return noDisponible("La cotización venció. Solicite una nueva versión a CONTROL SAS.");
      if (version.estado !== "EMITIDA" || version.cotizacion.versionActual !== version.numero) {
        return noDisponible("Esta versión de la cotización fue reemplazada. Solicite el enlace vigente.");
      }
    }
    if (registrarAcceso) {
      await this.prisma.cotizacionEnlace
        .update({ where: { id: enlace.id }, data: { accesos: { increment: 1 }, ultimoAcceso: new Date() } })
        .catch(() => undefined);
    }
    const cliente = (version.clienteSnapshot ?? {}) as { nombre?: string };
    const totales = (version.totalesJson ?? {}) as { precioAntesImpuestos?: string };
    const linea = version.cotizacion.linea;
    return {
      estado: respondida ? "RESPONDIDA" : "VIGENTE",
      enlaceId: enlace.id,
      vista: {
        empresa: version.cotizacion.empresa.nombre,
        linea: linea.nombre,
        colorPrincipal: linea.colorPrincipal ?? "#006633",
        colorAcento: linea.colorAcento ?? "#FFDB35",
        codigo: version.cotizacion.codigo,
        version: version.numero,
        titulo: version.titulo,
        objeto: version.objeto,
        alcance: version.alcance,
        cliente: cliente.nombre ?? "",
        items: version.items.map((i) => ({
          descripcion: i.descripcion,
          unidad: i.unidad,
          cantidad: i.cantidad.toString(),
          valorUnitario: formatearPesos(i.precioUnitario),
          valor: formatearPesos(i.base),
        })),
        subtotal: formatearPesos(version.subtotal.sub(version.descuentos)),
        aiu: formatearPesos(totales.precioAntesImpuestos ? version.total.sub(version.iva).sub(version.subtotal.sub(version.descuentos)) : version.aiu),
        iva: formatearPesos(version.iva),
        total: formatearPesos(version.total),
        condiciones: version.condiciones,
        inclusiones: version.inclusiones,
        exclusiones: version.exclusiones,
        formaPago: version.formaPago,
        tiempoEjecucion: version.tiempoEjecucion,
        garantia: version.garantia,
        fechaEmision: fechaCorta(version.fechaEmision),
        vigenteHasta: fechaCorta(version.fechaVencimiento),
        respuesta: version.decision
          ? { decision: version.decision.decision, nombre: version.decision.nombre, fecha: fechaCorta(version.decision.fecha) }
          : null,
      },
    };
  }

  async decidir(token: string, dto: z.infer<typeof DecisionPublicaDTO>, ip: string | null, userAgent: string | null) {
    const estado = await this.consultar(token, false);
    if (estado.estado === "NO_DISPONIBLE") throw errorAplicacion(410, estado.mensaje, "ENLACE_NO_DISPONIBLE");
    if (estado.estado === "RESPONDIDA") throw errorAplicacion(409, "Esta cotización ya fue respondida.", "YA_RESPONDIDA");
    const enlace = await this.prisma.cotizacionEnlace.findUniqueOrThrow({
      where: { id: estado.enlaceId },
      include: { version: { select: { numero: true, cotizacionId: true } } },
    });
    await this.prisma.$transaction((tx) =>
      this.cotizaciones.aplicarDecision(tx, enlace.version.cotizacionId, enlace.version.numero, {
        decision: dto.decision,
        canal: "ENLACE",
        nombre: dto.nombre,
        identificacion: dto.identificacion,
        cargo: dto.cargo,
        medio: "Enlace de consulta (aceptación electrónica simple)",
        observaciones: dto.observaciones,
        enlaceId: enlace.id,
        ip,
        userAgent: userAgent?.slice(0, 300) ?? null,
      }),
    );
    return this.consultar(token, false);
  }

  async pdf(token: string): Promise<{ bytes: Buffer; nombre: string }> {
    const estado = await this.consultar(token, false);
    if (estado.estado === "NO_DISPONIBLE") throw errorAplicacion(410, estado.mensaje, "ENLACE_NO_DISPONIBLE");
    const enlace = await this.prisma.cotizacionEnlace.findUniqueOrThrow({
      where: { id: estado.enlaceId },
      select: { version: { select: { pdfBytes: true, numero: true, cotizacion: { select: { codigo: true } } } } },
    });
    if (!enlace.version.pdfBytes) throw errorAplicacion(404, "Documento no disponible.", "SIN_DOCUMENTO");
    return { bytes: Buffer.from(enlace.version.pdfBytes), nombre: `${enlace.version.cotizacion.codigo}_v${enlace.version.numero}.pdf` };
  }
}

// ------------------------------------------------------------- página HTML

function esc(valor: unknown): string {
  return String(valor ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function bloque(titulo: string, texto: string | null): string {
  return texto ? `<h3>${esc(titulo)}</h3><p class="pre">${esc(texto)}</p>` : "";
}

const ETIQUETA_RESPUESTA: Record<string, string> = {
  APROBADA: "aprobada",
  RECHAZADA: "rechazada",
  MODIFICACION_SOLICITADA: "con solicitud de modificación",
};

export function paginaCotizacion(estado: EstadoEnlace, token: string, opciones: { error?: string; enviada?: boolean } = {}): string {
  const base = (cuerpo: string, color = "#006633", acento = "#FFDB35") => `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>Cotización · CONTROL SAS</title>
<style>
body{margin:0;background:#f4f6f3;font:15px/1.5 system-ui,Arial,sans-serif;color:#1b2922}
.cab{background:${esc(color)};color:#fff;padding:20px;border-bottom:5px solid ${esc(acento)}}
.cab h1{margin:4px 0;font-size:22px}.cab small{color:${esc(acento)}}
main{max-width:860px;margin:0 auto;padding:16px}
.panel{background:#fff;border:1px solid #dbe4dd;border-radius:12px;padding:16px;margin-top:14px}
h3{color:${esc(color)};font-size:15px;margin:14px 0 6px;border-bottom:2px solid ${esc(acento)};padding-bottom:3px}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:8px;border-bottom:1px solid #e7ede8;text-align:left}
th{background:${esc(color)};color:#fff}td.n{text-align:right;white-space:nowrap}
.total{background:${esc(acento)};color:#004f2c;font-size:20px;font-weight:800;text-align:right;padding:10px;border-radius:8px;margin-top:8px}
.pre{white-space:pre-wrap}.aviso{background:#fff8db;border:1px solid #eadba4;padding:12px;border-radius:9px}
.error{background:#fbe8e6;border:1px solid #e3a59f;color:#7a2019;padding:12px;border-radius:9px}
label{display:block;font-weight:700;font-size:13px;margin-top:10px}input,textarea,select{width:100%;box-sizing:border-box;padding:10px;border:1px solid #cbd7cd;border-radius:8px;font:inherit}
button{margin-top:14px;background:${esc(color)};color:#fff;border:0;padding:12px 18px;border-radius:8px;font-weight:700;font-size:15px;cursor:pointer}
.check{display:flex;gap:8px;align-items:flex-start;font-weight:400}.check input{width:auto;margin-top:4px}
footer{color:#67766c;font-size:12px;text-align:center;padding:20px}
@media (max-width:560px){thead{display:none}table,tbody,tr,td{display:block;width:100%;box-sizing:border-box}tr{border-bottom:1px solid #e7ede8;padding:8px 0}td,td.n{border:0;padding:2px 0;text-align:left;white-space:normal}td.d{font-weight:700}td[data-l]::before{content:attr(data-l) ": ";color:#67766c}}
</style></head><body>${cuerpo}<footer>CONTROL SAS · Más que un servicio, un compromiso</footer></body></html>`;

  if (estado.estado === "NO_DISPONIBLE") {
    return base(`<div class="cab"><h1>Cotización no disponible</h1></div><main><div class="panel"><p>${esc(estado.mensaje)}</p></div></main>`);
  }
  const v = estado.vista;
  const filas = v.items
    .map(
      (i) =>
        `<tr><td class="d">${esc(i.descripcion)}</td><td data-l="Unidad">${esc(i.unidad)}</td><td class="n" data-l="Cantidad">${esc(i.cantidad)}</td>` +
        `<td class="n" data-l="Valor unitario">${esc(i.valorUnitario)}</td><td class="n" data-l="Valor">${esc(i.valor)}</td></tr>`,
    )
    .join("");
  const respuesta = v.respuesta
    ? `<div class="panel aviso">Esta cotización fue <b>${esc(ETIQUETA_RESPUESTA[v.respuesta.decision] ?? v.respuesta.decision)}</b> por ${esc(v.respuesta.nombre)} el ${esc(v.respuesta.fecha)}. ${opciones.enviada ? "Gracias: recibimos su respuesta." : ""}</div>`
    : `<div class="panel"><h3>Responder esta cotización</h3>
${opciones.error ? `<p class="error">${esc(opciones.error)}</p>` : ""}
<form method="post" action="${esc(token)}/decision">
<label for="decision">Respuesta</label>
<select id="decision" name="decision" required>
<option value="APROBADA">Aprobar la cotización</option>
<option value="MODIFICACION_SOLICITADA">Solicitar una modificación</option>
<option value="RECHAZADA">Rechazar la cotización</option>
</select>
<label for="nombre">Nombre completo de quien responde</label><input id="nombre" name="nombre" required maxlength="200" autocomplete="name">
<label for="identificacion">Identificación (opcional)</label><input id="identificacion" name="identificacion" maxlength="60">
<label for="cargo">Cargo (opcional)</label><input id="cargo" name="cargo" maxlength="120" autocomplete="organization-title">
<label for="observaciones">Observaciones (obligatorias si rechaza o pide cambios)</label><textarea id="observaciones" name="observaciones" rows="3" maxlength="2000"></textarea>
<label class="check"><input type="checkbox" name="acepto" value="si"> Si apruebo, acepto la cotización ${esc(v.codigo)} versión ${esc(v.version)} por ${esc(v.total)}, con sus condiciones, en nombre de ${esc(v.cliente)}.</label>
<button type="submit">Enviar respuesta</button>
<p style="font-size:12px;color:#67766c">Es una aceptación electrónica simple: se registran la fecha, la hora y los datos técnicos de la conexión. No es una firma electrónica certificada.</p>
</form></div>`;

  return base(
    `<div class="cab"><small>CONTROL SAS · ${esc(v.linea)}</small><h1>Cotización ${esc(v.codigo)}</h1><div>${esc(v.titulo)} · versión ${esc(v.version)}</div></div>
<main>
<div class="panel"><b>Cliente:</b> ${esc(v.cliente)}<br><b>Emitida:</b> ${esc(v.fechaEmision)} · <b>Vigente hasta:</b> ${esc(v.vigenteHasta)}
<p><a href="${esc(token)}/pdf">Descargar el documento en PDF</a></p></div>
<div class="panel">${bloque("Objeto", v.objeto)}${bloque("Alcance", v.alcance)}
<h3>Valor del servicio</h3><table><thead><tr><th>Descripción</th><th>Unidad</th><th>Cant.</th><th>Valor unitario</th><th>Valor</th></tr></thead><tbody>${filas}</tbody></table>
<p>Subtotal: ${esc(v.subtotal)} · AIU: ${esc(v.aiu)} · IVA: ${esc(v.iva)}</p><div class="total">TOTAL: ${esc(v.total)}</div>
${bloque("Condiciones", v.condiciones)}${bloque("Incluye", v.inclusiones)}${bloque("No incluye", v.exclusiones)}${bloque("Forma de pago", v.formaPago)}${bloque("Tiempo de ejecución", v.tiempoEjecucion)}${bloque("Garantía", v.garantia)}
</div>${respuesta}</main>`,
    v.colorPrincipal,
    v.colorAcento,
  );
}
