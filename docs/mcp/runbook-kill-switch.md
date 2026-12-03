# Runbook: cortar o limitar el MCP

Los comandos de producción van con `railway run` (CLI de Railway enlazada al proyecto) y `--permitir-remoto`. Sin `--apply` solo simulan.

| Situación | Acción | Efecto |
|---|---|---|
| Comportamiento raro de **una** integración | ControlApp → Integraciones IA → **Revocar** | Refresh inválido al instante; access token ≤30 s |
| Sospecha sobre la cuenta de **un gerente** | `railway run npm --prefix contorlapp_backend run mcp:gerente -- deshabilitar <correo> --apply --permitir-remoto` | Revoca todas sus conexiones; no puede volver a conectar |
| Falla en **una herramienta** | `railway run npm --prefix contorlapp_backend run mcp:config -- deshabilitar-herramienta <nombre> --apply --permitir-remoto` | Desaparece de `tools/list` y responde `DESHABILITADA` (≤15 s) |
| Vulnerabilidad o incidente general | `railway run npm --prefix contorlapp_backend run mcp:config -- apagar --apply --permitir-remoto` | `/mcp` y `/oauth/*` responden 503 (≤15 s) |
| La base no responde o hay urgencia | Railway → `controlapp-mcp` → escalar a 0 réplicas (o quitar el dominio) | Corte total; **la app y la API siguen funcionando** |
| Clave del MCP comprometida | `npm run mcp:claves`, reemplazar `MCP_JWT_PRIVATE_KEY` y redesplegar; luego `mcp:config -- apagar` mientras se revocan conexiones | Todos los access tokens dejan de valer; los clientes deben reconectar |
| Volver a encender | `mcp:config -- encender --apply --permitir-remoto` (y `MCP_ENABLED=true`) | — |

## Investigar

- Actividad por conexión: panel → **Actividad**, o `McpInvocacion` filtrando por `conexionId` o `usuarioId`.
- Cambios de dominio hechos por IA: `AuditoriaEvento` con `origen = 'MCP'` (`metadataJson.canal` trae la conexión y la herramienta).
- Eventos de seguridad: `AuditoriaEvento` con `modulo = 'SEGURIDAD'` y acción `MCP_*`.
- Peticiones HTTP: los logs JSON `tipo:"acceso"` del servicio, con ruta enmascarada, IP, User-Agent y `X-Request-Id`.

## Deshacer cambios hechos por IA

No hay borrados por MCP. Cada operación confirmada guarda en `McpConfirmacion` los parámetros y el resultado. Los services auditan el antes y el después en `AuditoriaEvento`. Revierte desde la app:

- traslado: trasladar de nuevo al conjunto anterior;
- plaza: reasignar o liberar;
- lote de operarios: desactivarlos o eliminarlos desde Usuarios;
- cronograma publicado: flujo normal de la app.
