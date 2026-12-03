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
| Módulo | `cotizaciones`, `comercial`, `ordenes_servicio` |
| Operaciones | Leer, crear, emitir y anular cotizaciones; registrar aprobaciones; configurar impuestos y catálogo; crear, programar, cancelar y cerrar órdenes; solicitar facturación |
| ¿Exponer? | **No.** Precios, impuestos, aprobaciones comerciales y facturación son dinero (bloqueado por la guía). Las órdenes mueven personas y tareas con alcance contratado; quedan en la app. Candidato futuro: lectura de órdenes programadas (`LECTURA`, sin valores) |
| Herramientas | Ninguna |
| Scope | — |
| Riesgo | Bloqueado (dinero) |
| Confirmación | — |
| Auditoría | `AuditoriaEvento` módulo `COMERCIAL`: cambios de precio y tributarios, emisión, aprobación, versiones, órdenes, reprogramaciones, cancelaciones, cierre y facturación |
| Minimización | — |
| Pruebas | `tests/unit/mcp-catalogo.unit.test.ts` (decisión registrada) |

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
