# Plan Esperanza por contrato

La cronología del Plan Esperanza se genera desde `Conjunto.fechaInicioContrato` y, cuando existe, `Conjunto.fechaFinContrato`. El calendario fijo de cada ciclo es: Diagnóstico (mes 1), Recuperación (mes 3), Control (mes 6), Prevención (mes 9), Cierre para renovación (penúltimo mes) e Informe anual (último mes). En contratos cortos, los hitos se ajustan al último mes disponible y pueden coincidir.

Cada ciclo guarda una copia de sus límites contractuales y seis registros de fase. Los planes anteriores a esta cronología quedan como histórico legado. Las fases futuras se muestran bloqueadas hasta su mes objetivo; las fases disponibles se pueden completar y retomar después. Los informes aceptan el ciclo completo o un rango inclusivo y muestran las áreas sin evaluar.

Si el conjunto no tiene fecha de inicio de contrato, la API de cronología responde `409 FECHA_CONTRATO_REQUERIDA`. Sin fecha fin, el ciclo se calcula a 12 meses y se repite anualmente. Un cambio posterior en los datos del contrato no modifica ciclos ya guardados.

## API

- `GET /plan-esperanza/conjuntos/:nit/cronologia`: asegura los ciclos vencidos o actuales y devuelve sus fases, estados y diagnósticos.
- `GET /plan-esperanza/conjuntos/:nit/ciclos/:id/informe?desde=1&hasta=6`: devuelve el informe anual o un rango de fases, ambos inclusivos.
- Los endpoints existentes de planes y diagnósticos siguen sirviendo los registros legados. Las escrituras de diagnóstico en fases futuras se rechazan con `409 FASE_BLOQUEADA`.

## MCP

| Campo | Decisión |
|---|---|
| Módulo | `plan_esperanza`, gobernado por `plan_esperanza.acceso` en la app |
| Operaciones | Consultar cronología y avance; guardar valoraciones, observaciones y checklist; adjuntar fotos |
| Exposición | Sí, solo para gerentes MCP habilitados y conjuntos en su alcance |
| Herramientas | `consultar_plan_esperanza`, `previsualizar_guardado_plan_esperanza`, `adjuntar_foto_plan_esperanza` |
| Scopes | `plan_esperanza:read`, `plan_esperanza:write` |
| Riesgo | Consulta `LECTURA`; guardado y foto `ESCRITURA`; lotes de más de diez conjuntos requieren aprobación en ControlApp |
| Confirmación | Guardados por `previsualizar_*` + `confirmar_operacion`; fotos requieren confirmación explícita del gerente en el cliente MCP |
| Auditoría | `McpInvocacion` registra invocaciones; la confirmación se ejecuta con origen MCP. Los bytes de imagen se excluyen de parámetros redactados y hash |
| Minimización | No se devuelven URLs de fotos; observaciones salen como `textoLibre_observaciones`; fotos aceptan JPG/PNG/WebP hasta 4 MB |
| Pruebas | Catálogo MCP, alcance y seguridad; calendario, fases bloqueadas e informes |

Los clientes MCP deben poder pasar la foto adjunta como `fotoBase64`; el servidor no recupera archivos desde URLs arbitrarias.
