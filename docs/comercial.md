# Módulo 02: Cotizaciones y órdenes de servicio

Ciclo comercial de servicios adicionales y especializados de las líneas Control Instalo (CI), Control Hogar (CH) y Control SAS Institucional (CS): solicitud → cotización versionada → envío → aprobación (manual o por enlace) → orden de servicio → programación → tareas en ControlApp → ejecución → verificación → entrega → solicitud de facturación.

Diagnóstico, arquitectura y fases: [`modulos/piscinas-comercial.md`](modulos/piscinas-comercial.md). Prototipo de referencia: `control_cotizaciones_v02.zip` (análisis en la sección B del diagnóstico).

## Reglas que no se negocian

- Dinero en `Decimal(14,2)` y cálculo con `Prisma.Decimal`; cada componente (AIU, IVA) se redondea al peso, con la mitad hacia arriba, antes de usarse como base (`src/utils/dineroCop.ts`). Caso de control: subtotal 125.878, AIU 10 %, IVA 19 % sobre AIU → total 140.858.
- Los tratamientos tributarios (AIU, base y tarifa de IVA) los configura y valida contabilidad; el código no decide reglas tributarias.
- Consecutivos `LINEA-COT-AÑO-0001` y `LINEA-OS-AÑO-0001` generados en la base (`src/utils/consecutivos.ts`), nunca reutilizados, únicos por empresa.
- Una versión emitida no se modifica; cualquier cambio de alcance o valor crea otra versión. Una aprobación vale solo para su versión.
- Los costos internos y márgenes solo salen con `cotizaciones.costos_ver`, y nunca en el PDF ni en el enlace del cliente.
- No se afirma que algo se envió o entregó sin confirmación; la aceptación por enlace es "aceptación electrónica simple", no firma certificada.
- No se generan facturas ni compras automáticamente.
- Los clientes particulares sin conjunto se atienden en la **sede técnica** de la empresa (`Conjunto.esSedeTecnica`).

## Permisos

| Clave | Para qué |
|---|---|
| `cotizaciones.ver` | Ver cotizaciones y clientes comerciales |
| `cotizaciones.crear` | Crear y editar borradores, duplicar, registrar prospectos |
| `cotizaciones.costos_ver` | Ver y editar costos internos y márgenes |
| `cotizaciones.autorizar` | Autorizar descuentos y cotizaciones para envío |
| `cotizaciones.emitir` | Emitir, reemitir, anular y registrar envíos |
| `cotizaciones.aprobacion_registrar` | Registrar la aprobación o el rechazo del cliente |
| `comercial.configurar` | Líneas de negocio, catálogo de servicios, tratamientos tributarios |
| `ordenes_servicio.ver` | Ver órdenes de servicio |
| `ordenes_servicio.crear` | Preparar órdenes desde cotizaciones aprobadas |
| `ordenes_servicio.programar` | Programar y reprogramar personal, fechas y recursos |
| `ordenes_servicio.cancelar` | Cancelar órdenes |
| `ordenes_servicio.verificar` | Verificar la ejecución, confirmar la entrega y cerrar |
| `ordenes_servicio.facturacion` | Crear solicitudes de facturación y registrar la factura externa |

## Ficha MCP

| Campo | Contenido |
|---|---|
| Módulo | `cotizaciones`, `comercial`, `ordenes_servicio` (permisos de la app revisados acción por acción) |
| Operaciones | Configuración (líneas, tratamientos tributarios, catálogo de conceptos, clientes comerciales, costos de insumos), solicitudes, cotizaciones (crear, editar, duplicar, revisión, autorización, emitir, registrar envío y respuesta del cliente, nueva versión, anular), órdenes (crear, programar, emitir, reprogramar, suspender, reanudar, cancelar, recursos, verificar, entrega, cerrar, solicitar facturación, registrar factura externa) y todas las consultas |
| ¿Exponer? | **Sí** (desde 2026-12-10). No mueve dinero: son documentos con valores que calcula el servidor (AIU, IVA, redondeo al peso). Lo contractual y contable lo aprueba el gerente en ControlApp |
| Herramientas | `consultar_comercial` (lectura; `que='guia'` dice qué falta configurar y qué está pendiente), `previsualizar_configuracion_comercial`, `previsualizar_cotizaciones` y `previsualizar_ordenes_servicio` (lotes de hasta 100 acciones con alias `@x`) → `confirmar_operacion` |
| Scope | `comercial:read`, `comercial:write`; `comercial:costos` (opcional, sensible) para ver costos y márgenes y fijar costos de insumos |
| Riesgo | Lotes: previsualizar + confirmar. Aprobación en la app si hay más de 25 acciones o alguna de: validar tratamiento tributario, registrar la respuesta del cliente, anular cotización, emitir orden aceptando cruces, cancelar, verificar o cerrar orden, entrega aceptada por el cliente, registrar factura |
| Confirmación | El impacto trae el código y el total que dejaría la operación (el consecutivo usado en la previsualización se deshace); al confirmar se vuelve a calcular y debe coincidir |
| Fuera del MCP | Enlace público de la cotización (token), PDF, adjuntos y evidencias, logos y la entrega confirmada de un envío |
| Auditoría | `AuditoriaEvento` módulo `COMERCIAL` con origen MCP: cambios de precio y tributarios, emisión, aprobación, versiones, órdenes, reprogramaciones, cancelaciones, cierre y facturación |
| Minimización | `minimizarSalida`: trabajadores como `op_…`, sin quién creó o aprobó (ids), documentos de personas enmascarados (los NIT sí salen), sin enlaces ni archivos; alcance, observaciones y motivos como `textoLibre_*`; costos solo con `comercial:costos` |
| Pruebas | `tests/unit/mcp-modulos.unit.test.ts`, `tests/integration/mcp-modulos.db.test.ts`, `tests/unit/mcp-catalogo.unit.test.ts` |

## Dónde está

- **Backend**:
  - Rutas `/comercial` (`src/routes/Comercial.ts`) y servicios en `src/services/comercial/`.
  - Cálculo tributario puro en `src/utils/comercial/calculo.ts`.
  - PDFs (cotización, orden interna, confirmación al cliente, acta) en `DocumentosComercialesPdf.ts`.
  - Página pública de aceptación en `/publico/cotizaciones/<token>` (`src/routes/PublicoCotizaciones.ts`). El enlace se arma con `API_PUBLIC_URL`; sin ella, con el host de la petición.
- **App** (`lib/pages/comercial/`):
  - `ComercialPage`: panel, cotizaciones, órdenes, solicitudes y facturación.
  - `CotizacionFormPage`: borrador con vista previa de totales; el servidor recalcula.
  - `CotizacionDetallePage`: revisión, autorización, emisión, PDF, enlace (copiar o WhatsApp), envío, respuesta del cliente, versiones, duplicar, anular y preparar la orden.
  - `OrdenServicioDetallePage`: programación con trabajadores de la base, aviso de cruces al emitir, reprogramar con motivo, recursos, verificación, entrega con acta, cierre y facturación.
  - `ClientesComercialesPage`: avisa de posibles duplicados y deja crear de todas formas, salvo que sea el mismo documento.
  - `ConfiguracionComercialPage`: líneas, tratamientos tributarios por validar y catálogo.
- **Avisos de cada hora**: cotizaciones por vencer o sin respuesta. Se apagan con `MODULOS_TAREAS_ENABLED=false`.

## Costos de insumos

- **Dónde se guarda**: tabla `CostoInsumo` (migración `20261202120000_costo_insumos`). Va aparte de `Insumo` para que ningún listado de insumos lo exponga, porque esos listados los leen administradores, operarios y el MCP.
- **Rutas**: `GET /comercial/costos-insumos` y `PUT /comercial/costos-insumos/:id`, con `costoUnitario` (null lo quita) y `nota`. Requieren `cotizaciones.costos_ver`.
- **Auditoría**: cada cambio queda en `AuditoriaEvento` (módulo `INVENTARIO`) con el valor anterior.
- **Pantalla**: `CostosInsumosPage`, desde el ícono de Comercial o desde "Costos de los productos" en la configuración de piscinas.
- **Dónde se usa**:
  - Costo estimado de un recurso de orden con insumo (cantidad × costo) y su costo real al consumirlo.
  - Costo de químicos del panel y del informe interno de piscinas.
  - Costo del faltante en "Necesidades de químicos".
  - Nunca en documentos del cliente.

## Reservas de insumos

- **Cómo se calculan**: no se guardan (`src/services/insumos/reservasInsumo.ts`). Cuentan:
  - Los tratamientos de piscina autorizados cuya tarea aún no se aplica.
  - Los recursos de órdenes con insumo en estado `RESERVADO`, de órdenes no cerradas ni canceladas.
- **Cuándo dejan de contar**: al cerrar la tarea (que descuenta del inventario), al consumir, liberar o cancelar el recurso, o al cancelar la orden.
- **Disponible**: existencias del inventario del conjunto menos lo reservado.
- **Reservar en una orden**: un recurso con insumo se guarda en la unidad del insumo. Marcarlo "Reservado" exige existencias libres; si no las hay responde `INSUMO_INSUFICIENTE` (409). Se hace con candado por conjunto e insumo para que dos órdenes no reserven el mismo stock.
- **Dónde se ve**:
  - El inventario del conjunto muestra "Reservado · libre" en los insumos con reservas (campo `reservado`).
  - "Necesidades de químicos" compara todo lo reservado con las existencias.

## Pruebas

- Backend: `npx jest tests/unit/comercial-calculo.unit.test.ts tests/unit/comercial-enlace.unit.test.ts tests/unit/base-modulos.unit.test.ts --runInBand`.
- Con base real: `TEST_DATABASE_URL=<base con "test"> npx jest tests/integration/consecutivos.db.test.ts tests/integration/comercial.db.test.ts tests/integration/integracion-modulos.db.test.ts --runInBand`. Corresponde a los casos 70 y 71 del plan, con 50 cotizaciones simultáneas y aprobaciones concurrentes. También cubre la reserva de materiales con existencias libres y el costo tomado del catálogo.
- Frontend: `flutter test test/comercial_calculo_test.dart`. El caso 125.878 da 140.858, igual que el backend.
