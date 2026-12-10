// src/mcp/scopes.ts
//
// Permisos que un gerente concede a un cliente de IA. Formato `modulo:nivel`.
// Lo que no tiene scope (usuarios y roles, permisos, empresa, pagos,
// residentes, documentos de la web, evidencias) no existe por MCP.
// Ver docs/mcp/MCP_INTEGRATION_GUIDELINES.md antes de anadir uno.

export type DefinicionScope = {
  scope: string;
  titulo: string;
  descripcion: string;
  nivel: "lectura" | "escritura" | "alto_riesgo";
  /** Scopes que este concede implicitamente (p. ej. escribir implica leer). */
  incluye?: string[];
};

export const CATALOGO_SCOPES: DefinicionScope[] = [
  { scope: "conjuntos:read", titulo: "Ver conjuntos", descripcion: "Conjuntos, horarios y ubicaciones.", nivel: "lectura" },
  { scope: "conjuntos:write", titulo: "Crear conjuntos", descripcion: "Crear conjuntos con su estructura, y cargar varios conjuntos completos (ubicaciones, zonas, áreas, operarios y preventivas) con confirmación. Nunca eliminarlos.", nivel: "escritura", incluye: ["conjuntos:read"] },
  { scope: "personal:read", titulo: "Ver personal", descripcion: "Operarios y supervisores: nombre, conjunto, plaza y funciones (sin cédulas ni datos de salud).", nivel: "lectura" },
  { scope: "personal:pii", titulo: "Ver datos de contacto", descripcion: "Teléfono y correo del personal.", nivel: "lectura", incluye: ["personal:read"] },
  { scope: "personal:write", titulo: "Gestionar personal", descripcion: "Crear operarios, supervisores y administradores, asignar administradores a conjuntos, asignar o liberar plazas y trasladar operarios (siempre con confirmación). Nunca roles, permisos ni contraseñas.", nivel: "escritura", incluye: ["personal:read"] },
  { scope: "tareas:read", titulo: "Ver tareas", descripcion: "Tareas del cronograma publicado y su estado.", nivel: "lectura" },
  { scope: "tareas:write", titulo: "Crear tareas", descripcion: "Crear preventivas y actividades correctivas en lote (siempre con confirmación). Nunca eliminarlas.", nivel: "escritura", incluye: ["tareas:read", "cronograma:read"] },
  { scope: "cronograma:read", titulo: "Ver cronogramas", descripcion: "Estado del borrador y del cronograma publicado.", nivel: "lectura" },
  { scope: "cronograma:publicar", titulo: "Publicar cronogramas", descripcion: "Publicar el cronograma de un mes. Requiere tu aprobación dentro de ControlApp.", nivel: "alto_riesgo", incluye: ["cronograma:read"] },
  { scope: "asistencia:read", titulo: "Ver asistencia", descripcion: "Asistencia diaria y mensual, faltas y novedades.", nivel: "lectura" },
  { scope: "asistencia:write", titulo: "Registrar novedades", descripcion: "Registrar novedades de asistencia (falta, permiso, incapacidad...).", nivel: "escritura", incluye: ["asistencia:read"] },
  { scope: "inventario:read", titulo: "Ver inventario", descripcion: "Existencias de insumos e insumos por agotarse.", nivel: "lectura" },
  { scope: "inventario:write", titulo: "Mover inventario", descripcion: "Registrar entradas y consumos de insumos.", nivel: "escritura", incluye: ["inventario:read"] },
  { scope: "recursos:read", titulo: "Ver maquinaria", descripcion: "Maquinaria y su estado.", nivel: "lectura" },
  { scope: "solicitudes:read", titulo: "Ver solicitudes", descripcion: "Solicitudes de insumos pendientes.", nivel: "lectura" },
  { scope: "compromisos:read", titulo: "Ver compromisos", descripcion: "Compromisos y PQRS por conjunto.", nivel: "lectura" },
  { scope: "compromisos:write", titulo: "Gestionar compromisos", descripcion: "Crear compromisos y registrar su avance o cerrarlos, también en lote (con confirmación).", nivel: "escritura", incluye: ["compromisos:read"] },
  { scope: "reportes:read", titulo: "Ver indicadores", descripcion: "Indicadores de tareas por periodo.", nivel: "lectura" },
  { scope: "plan_esperanza:read", titulo: "Consultar Plan Esperanza", descripcion: "Cronología contractual, fases y progreso de los conjuntos en alcance.", nivel: "lectura" },
  { scope: "plan_esperanza:write", titulo: "Actualizar Plan Esperanza", descripcion: "Guardar evaluaciones y evidencias con confirmación del gerente.", nivel: "escritura", incluye: ["plan_esperanza:read"] },
  { scope: "personal:hoja_vida", titulo: "Actualizar hojas de vida", descripcion: "Crear operarios con su hoja de vida y actualizar la de los existentes en lote: datos personales, EPS, ARL, pensiones, caja, tallas, contrato, contacto de emergencia, cursos y fechas laborales (siempre con confirmación). La IA nunca ve los valores guardados.", nivel: "escritura", incluye: ["personal:read"] },
  { scope: "comercial:read", titulo: "Ver cotizaciones y órdenes", descripcion: "Configuración comercial (líneas, tratamientos tributarios, catálogo), clientes, solicitudes, cotizaciones, órdenes de servicio y facturación pendiente, sin costos ni márgenes.", nivel: "lectura" },
  { scope: "comercial:costos", titulo: "Ver costos y márgenes", descripcion: "Costos de insumos, costos internos y rentabilidad de las cotizaciones, y fijar costos de insumos.", nivel: "lectura", incluye: ["comercial:read"] },
  { scope: "comercial:write", titulo: "Gestionar cotizaciones y órdenes", descripcion: "Configurar el módulo comercial, crear y emitir cotizaciones, registrar la respuesta del cliente y programar, verificar, cerrar y facturar órdenes de servicio, en lote y con confirmación. Lo contable y contractual pasa por tu aprobación en ControlApp.", nivel: "escritura", incluye: ["comercial:read"] },
  { scope: "piscinas:read", titulo: "Ver piscinas", descripcion: "Fichas de piscinas, parámetros, rangos, productos y fórmulas, mediciones, alertas, tratamientos, laboratorios e indicadores.", nivel: "lectura" },
  { scope: "piscinas:write", titulo: "Gestionar piscinas", descripcion: "Configurar el catálogo químico y las piscinas y registrar su operación (mediciones, tratamientos, estados, laboratorios), en lote y con confirmación. Lo sanitario pasa por tu aprobación en ControlApp.", nivel: "escritura", incluye: ["piscinas:read"] },
];

const POR_SCOPE = new Map(CATALOGO_SCOPES.map((item) => [item.scope, item]));

export const TODOS_LOS_SCOPES = CATALOGO_SCOPES.map((item) => item.scope);

/** Datos personales: nunca se piden por defecto, el gerente los marca a proposito. */
const SCOPES_SENSIBLES = new Set(["personal:pii", "personal:hoja_vida", "comercial:costos"]);

/** Lo minimo para empezar (RFC 9728 `scopes_supported`): lecturas no sensibles. */
export const SCOPES_LECTURA = CATALOGO_SCOPES.filter(
  (item) => item.nivel === "lectura" && !SCOPES_SENSIBLES.has(item.scope),
).map((item) => item.scope);

export function esScopeValido(scope: string): boolean {
  return POR_SCOPE.has(scope);
}

export function definicionScope(scope: string): DefinicionScope | undefined {
  return POR_SCOPE.get(scope);
}

/** Expande los scopes concedidos con los que implican (jerarquia). */
export function expandirScopes(concedidos: Iterable<string>): Set<string> {
  const resultado = new Set<string>();
  const pendientes = [...concedidos];
  while (pendientes.length) {
    const scope = pendientes.pop()!;
    if (resultado.has(scope) || !POR_SCOPE.has(scope)) continue;
    resultado.add(scope);
    pendientes.push(...(POR_SCOPE.get(scope)?.incluye ?? []));
  }
  return resultado;
}

export function tieneScope(concedidos: Iterable<string>, requerido: string): boolean {
  return expandirScopes(concedidos).has(requerido);
}

/** Normaliza el parametro `scope` de OAuth: separado por espacios, solo validos, sin repetir. */
export function parsearScopes(valor: unknown): string[] {
  return [
    ...new Set(
      String(valor ?? "")
        .split(/\s+/)
        .map((s) => s.trim())
        .filter((s) => s && esScopeValido(s)),
    ),
  ];
}
