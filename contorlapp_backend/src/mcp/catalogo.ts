// src/mcp/catalogo.ts
//
// Catalogo de lo que ControlApp expone por MCP y, sobre todo, de lo que NO.
// Todo modulo nuevo de la app debe aparecer en DECISIONES_POR_MODULO (lo
// exige tests/unit/mcp-catalogo.unit.test.ts). Guia:
// docs/mcp/MCP_INTEGRATION_GUIDELINES.md.
import { herramientasCambio } from "./herramientas/cambios";
import { herramientasConjuntosGestion } from "./herramientas/conjuntosGestion";
import { herramientasConsulta } from "./herramientas/consultas";
import { herramientasMasivas } from "./herramientas/masivas";
import { herramientasModulos } from "./herramientas/modulos";
import { herramientasPlanEsperanza } from "./herramientas/planEsperanza";
import type { DefinicionHerramienta } from "./herramientas/tipos";

export const HERRAMIENTAS: DefinicionHerramienta[] = [
  ...herramientasConsulta,
  ...herramientasCambio,
  ...herramientasPlanEsperanza,
  ...herramientasMasivas,
  ...herramientasModulos,
  ...herramientasConjuntosGestion,
];

/**
 * Nombres que nunca deben existir como herramientas: eliminar, cambiar
 * permisos o credenciales, pagos, marcaje presencial, SQL o llamadas
 * genericas a la API.
 */
export const PATRONES_PROHIBIDOS: RegExp[] = [
  /eliminar|borrar|delete|remove/i,
  /permiso|rol(es)?_|contrasena|password|credencial|token/i,
  /pago|cobro|factus|mora|puntos/i,
  /checkin|marcar_asistencia|qr/i,
  /sql|query|api|http|fetch|ejecutar_/i,
  /residente|postulacion|evidencia_archivo|descargar/i,
];

export type DecisionModulo = { expuesto: boolean; motivo: string };

/** Modulos del catalogo de permisos de la app (PermissionService) y su decision MCP. */
export const DECISIONES_POR_MODULO: Record<string, DecisionModulo> = {
  tareas: {
    expuesto: true,
    motivo:
      "Lectura, y creación en lote de preventivas y correctivas con confirmación (las mismas reglas de la app: lugar, festivos, disponibilidad, límite semanal y choques). Las correctivas que reemplazan tareas, editar, eliminar y cerrar tareas quedan en la app.",
  },
  cronograma: { expuesto: true, motivo: "Estado y publicación (alto riesgo, con aprobación en la app). Editar el borrador sigue en la app." },
  solicitudes: { expuesto: true, motivo: "Solo lectura de solicitudes de insumos; aprobar mueve inventario y queda en la app." },
  inventario: { expuesto: true, motivo: "Lectura, insumos bajos y movimientos de entrada/consumo." },
  maquinaria: { expuesto: true, motivo: "Solo lectura del estado; no hay regla de dominio de 'necesita mantenimiento'." },
  herramientas: {
    expuesto: false,
    motivo:
      "Solo los nombres del catálogo salen en listar_catalogo_recursos (para planear preventivas). Existencias, préstamos y estados quedan en la app.",
  },
  empresa: { expuesto: false, motivo: "Configuración de la empresa: solo en la app." },
  usuarios: {
    expuesto: true,
    motivo:
      "Crear operarios, supervisores y administradores (en lote), asignar administradores a conjuntos, plazas y traslados, siempre con confirmación. La hoja de vida de operarios se crea o actualiza en lote con un scope aparte (personal:hoja_vida, opcional): la IA escribe los valores pero nunca los lee de vuelta (el impacto solo nombra los campos) y la bitácora los redacta. Roles, gerentes, jefes de operaciones, estado activo, permisos y contraseñas nunca; la planilla de personal queda solo en la app.",
  },
  conjuntos: {
    expuesto: true,
    motivo:
      "Lectura, creación (también en lote con su estructura, operarios y preventivas, la misma carga de la plantilla de Excel) y cambios en conjuntos existentes por lote de acciones con confirmación: datos y fechas del contrato, horarios, punto del mapa, agregar o renombrar lugares, vincular o quitar operarios, plazas, preventivas e inactivar (esto último con aprobación en ControlApp). Valor del contrato, administrador por edición, mover o borrar lugares y eliminar quedan en la app.",
  },
  mapa_areas: {
    expuesto: true,
    motivo:
      "Solo subir o reemplazar el plano del conjunto (imagen JPG/PNG validada por su contenido), en Base64 o con un enlace de un solo uso de 30 minutos que el gerente abre en su navegador. Leer o descargar el plano y los demás archivos quedan en la app.",
  },
  compromisos: {
    expuesto: true,
    motivo:
      "Lectura, creación y registro de avances o cierres (también en lote, con confirmación). Las fotos de evidencia y eliminar quedan en la app.",
  },
  reportes: { expuesto: true, motivo: "Indicadores de tareas. El PDF detallado queda en la app (costo y datos internos)." },
  cumpleanos: { expuesto: false, motivo: "Dato personal sin valor operativo para la IA." },
  residentes: { expuesto: false, motivo: "Datos personales de residentes: nunca por MCP." },
  plan_esperanza: { expuesto: true, motivo: "Consulta de cronología y captura de fases con confirmación, alcance por conjunto y evidencia fotográfica minimizada." },
  asistencia: { expuesto: true, motivo: "Lectura y novedades manuales. El marcaje por QR es presencial y nunca se automatiza." },
  comercio: { expuesto: false, motivo: "Pedidos, pagos y mora: fuera del MCP." },
  web: { expuesto: false, motivo: "Postulaciones con documentos de identidad: nunca por MCP." },
  expedientes: {
    expuesto: false,
    motivo:
      "Contratos, cédulas, afiliaciones y certificados del personal son datos personales y sensibles: nunca por MCP, ni siquiera el resumen de cumplimiento (docs/expediente-laboral.md).",
  },
  novedades: {
    expuesto: false,
    motivo: "Llevan fotos de campo y su clasificación decide cargos y seguridad: quedan en la app. Candidato futuro: lectura de novedades abiertas.",
  },
  piscinas: {
    expuesto: true,
    motivo:
      "Consulta completa y configuración/operación en lote con confirmación (los mismos services de la app). Lo sanitario (rangos, validar productos y fórmulas, volumen, mediciones, tratamientos, descartar alertas, reabrir, laboratorio favorable) espera además la aprobación del gerente en ControlApp. Informes PDF, fotos y quitar incompatibilidades quedan en la app (docs/piscinas.md).",
  },
  cotizaciones: {
    expuesto: true,
    motivo:
      "Consulta y trámite en lote con confirmación; el servidor calcula AIU, IVA y totales. Registrar la respuesta del cliente y anular esperan la aprobación del gerente en ControlApp. Enlace público (token), PDF y adjuntos quedan en la app (docs/comercial.md).",
  },
  comercial: {
    expuesto: true,
    motivo:
      "Configuración en lote con confirmación (líneas, tratamientos, catálogo, clientes). Validar un tratamiento tributario espera la aprobación del gerente en ControlApp; costos y márgenes solo con el scope opcional comercial:costos. Logos en la app.",
  },
  ordenes_servicio: {
    expuesto: true,
    motivo:
      "Programación, recursos, verificación, cierre y facturación externa en lote con confirmación; trabajadores por referencia. Cancelar, verificar, cerrar, entregas aceptadas, aceptar cruces y registrar facturas esperan la aprobación del gerente en ControlApp. Evidencias y PDF en la app (docs/comercial.md).",
  },
};
