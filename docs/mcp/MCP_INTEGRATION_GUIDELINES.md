# Guía: integrar un módulo nuevo al MCP

Todo módulo nuevo de ControlApp debe decidir si se expone por MCP **y por qué**. La decisión queda en código (`src/mcp/catalogo.ts → DECISIONES_POR_MODULO`); `tests/unit/mcp-catalogo.unit.test.ts` falla si un módulo del catálogo de permisos (`PermissionService`) no tiene decisión.

## 1. Ficha MCP del módulo

Agrega esta tabla a la documentación del módulo (en `docs/<modulo>.md`) y a la descripción del PR:

| Campo | Contenido |
|---|---|
| Módulo | Nombre y permisos de la app que lo gobiernan (`modulo.ver`, `modulo.gestionar`...) |
| Operaciones | Lista de lo que hace el módulo (leer, crear, editar, eliminar, aprobar, publicar...) |
| ¿Exponer? | Sí / No por cada operación, con motivo |
| Herramientas | Nombre `verbo_objeto` en snake_case, entrada y salida |
| Scope | Uno existente o uno nuevo `modulo:read` / `modulo:write` (agrégalo a `src/mcp/scopes.ts`) |
| Riesgo | `LECTURA`, `ESCRITURA`, `ALTO_RIESGO` o bloqueado |
| Confirmación | Ninguna / del cliente (anotación) / previsualizar + `confirmar_operacion` / + aprobación en ControlApp |
| Auditoría | Qué `AuditoriaEvento` deja el service (entidad, acción); `McpInvocacion` es automático |
| Minimización | Campos que salen; campos `textoLibre_*`; referencias opacas para personas |
| Pruebas | Casos de permiso, alcance y minimización |

## 2. Criterios de riesgo

- **LECTURA**: no cambia nada. Igual aplica alcance (empresa y conjuntos) y minimización.
- **ESCRITURA directa**: cambio acotado, reversible por otro cambio normal (una novedad, un movimiento de inventario). La herramienta pide confirmar en su descripción; si reemplaza datos, márcala `destructiva`.
- **Previsualizar + confirmar**: mueve personas, cambia estructura, afecta cronogramas o varias entidades. Implementa `previsualizar(...)` (sin escribir, impacto determinista) y `ejecutar(...)` en `src/aplicacion`, y registra la operación en `src/mcp/operaciones.ts`.
- **ALTO_RIESGO** (`requiereAprobacionHumana`): lo ven muchas personas, es difícil de deshacer o es masivo (publicar, lotes grandes).
- **Bloqueado**: eliminar, permisos/roles/credenciales, mover dinero (pagos, cobros, mora, puntos), leer datos sensibles, acciones presenciales (QR), descargas de archivos. No se crea la herramienta. Los patrones prohibidos están en `PATRONES_PROHIBIDOS`.
  - Documentos con valores (cotizaciones, órdenes) no mueven dinero: se exponen si el servidor calcula los valores y lo contractual o contable espera aprobación en la app.
  - Datos sensibles pueden **escribirse** con un scope opt-in si nunca vuelven a la IA (hoja de vida): impacto con nombres de campo, bitácora redactada.

## 3. Reglas de implementación

1. **Caso de uso primero** en `src/aplicacion/<modulo>.ts`: recibe `ContextoAccion`, llama `asegurarPermiso` y `conjuntoAccesible`/`operarioDeEmpresa`, y usa los **services existentes**. Si la regla de negocio vive en un controller, muévela a un service antes de exponerla (no la copies).
2. **Herramienta** en `src/mcp/herramientas/` con `definirHerramienta`: entrada `z.object({...}).strict()`, ids de conjunto por NIT y personas por referencia (`ctx.refs`), descripción que explique cuándo usarla y qué confirmar. Nunca importes Prisma ni services.
3. **Salida mínima**: proyecta solo lo necesario. Texto escrito por personas → `textoLibre_<campo>`. Nunca cédulas, salud, dirección, GPS, archivos, tokens.
4. **Errores**: lanza errores con `status` y `code` (`errorAplicacion`); el ejecutor los traduce sin filtrar detalles técnicos.
5. **Lotes**: para crear muchos registros, ejecuta los services con el cliente de la transacción (`simularEnTransaccion` para previsualizar, `ejecutarEnTransaccion` para confirmar, en `src/aplicacion/lotes.ts`); el service debe usar `enTransaccion` y no `this.prisma.$transaction`. Valida repetidos dentro del lote, devuelve errores por fila sin cédulas (`sinCedulas`) y define el umbral de aprobación en `UMBRALES_APROBACION`. Ver "Operaciones masivas" en `docs/mcp/arquitectura.md`.
6. **Módulos con muchos pasos**: en vez de una herramienta por paso, un lote de acciones con `src/aplicacion/accionesLote.ts` (permisos y `sensible` por acción, alias `@x`). La descripción de cada acción no puede llevar ids de lo que crea el mismo lote: la secuencia no se deshace y el impacto cambiaría al confirmar. Si la entrada reutiliza DTO con fechas, pásala por `paraMcp`. Las salidas de services van por `minimizarSalida`. Ofrece una consulta `guia` para que el agente sepa qué falta y en qué orden.
7. **Aprobación en la app**: aprobar ejecuta en ese momento (`aprobarYEjecutar`), así que `ejecutar(...)` no puede depender de nada que solo tenga la conversación; todo va en los parámetros guardados. Un lote que se pueda volver a pedir debe poder cancelarse (`cancelar_operacion`) y su resultado debe servir para `estado_confirmacion` (pasa por `minimizarSalida`).
8. **Archivos que pone el gerente** (planos, imágenes): el chat de Claude.ai no le pasa al servidor lo que se adjunta, así que no dependas de Base64. Usa un enlace de un solo uso como `subir_plano_conjunto` (`src/mcp/planoPublico.ts`: `McpConfirmacion` con el hash del token, vigencia corta, mismas revisiones que una aprobación) y decide el formato por el contenido (`detectarFormato`).
9. **Actualiza** la instantánea del catálogo en la prueba, esta guía si cambia un criterio, y `docs/mcp/arquitectura.md`.

## 4. Lista de verificación del PR

- [ ] Ficha MCP completa y decisión en `DECISIONES_POR_MODULO`.
- [ ] Caso de uso en `src/aplicacion` reutilizando services (sin lógica duplicada).
- [ ] Scope existente o nuevo con descripción para la pantalla de consentimiento.
- [ ] Riesgo y confirmación según los criterios.
- [ ] Pruebas: gerente OK; recurso de otra empresa/conjunto → 404; sin scope → denegado; salida sin campos prohibidos.
- [ ] `npx jest tests/unit/mcp-catalogo.unit.test.ts tests/unit/mcp-seguridad.unit.test.ts --runInBand` en verde.
