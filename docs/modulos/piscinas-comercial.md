# Módulos Piscinas y Cotizaciones/Órdenes de servicio: diagnóstico y plan

Plan aprobado el 2026-12-01. Fichas MCP de cada módulo: [`../piscinas.md`](../piscinas.md) y [`../comercial.md`](../comercial.md).

## Contexto

CONTROL SAS quiere convertir ControlApp en su sistema central. Para eso se agregan dos módulos nativos: **01 Gestión integral de piscinas** y **02 Cotizaciones y órdenes de servicio**. Comparten clientes, trabajadores, permisos, actividades, notificaciones, documentos, inventario y auditoría.

Este documento es el **primer entregable (A–K)** del documento maestro: diagnóstico, arquitectura y plan por fases.

Fuentes revisadas:
- Todo el código: el esquema Prisma (3.229 líneas, 87 modelos, 90 migraciones), los servicios y la seguridad del backend, y el frontend Flutter (363 archivos) con sus docs.
- El ZIP `Downloads\control_cotizaciones_v02.zip`, leído completo.
- La app de referencia de piscinas **no se pudo revisar** al principio: pide iniciar sesión con ChatGPT. Se usó la descripción funcional del documento.
- **2026-12-14**: con la sesión del usuario se revisó en **solo lectura** (sin enviar formularios ni copiar datos de sus clientes). De ahí salen la tarjeta "Hoy" por piscina con "Pendiente hoy", el cumplimiento aparte de las desviaciones ("registrar no es lo mismo que cumplir": un control previsto por momento y día, repetir una medición no suma), el calendario de días evaluados y faltantes, y el aviso del conjunto con el servicio de piscina y sin piscina. Lo que se hizo con eso (piscina ligada a su lugar, check "Requiere toma de parámetros", tomas registradas después, reportes, libro del art. 16 de la Res. 234 de 2026 y cartel, MCP en bloque) está en [`../piscinas.md`](../piscinas.md).
- **2026-12-16**: segunda revisión, también en **solo lectura**, con una foto del panel que envió el usuario. De ahí salen el menú lateral, el panel por piscina, "Qué se creará al guardar", los pasos de cada corrección y la corrección de mediciones con el lápiz. Ver "Panel de la piscina" en [`../piscinas.md`](../piscinas.md).

Decisiones tomadas:
1. Las órdenes de servicio de particulares (Control Hogar) se ejecutan en una **sede técnica**: un conjunto marcado "Servicios a particulares", donde cada dirección de cliente es una Ubicación.
2. No habrá un rol comercial nuevo. Se agregan **permisos nuevos** a gerente y jefe de operaciones (el supervisor recibe algunos).

---

## A. Diagnóstico de ControlApp

### Tecnologías
| Parte | Qué usa |
|---|---|
| Backend | Node + TypeScript strict + Express + Prisma 6 + PostgreSQL (extensión `btree_gist`) + zod 4 |
| Redis | Opcional (caché, límites de peticiones, revocación de tokens) |
| Archivos | Google Drive con cuenta de servicio |
| PDF backend | pdfkit, con una cola en memoria |
| Despliegue | Railway: API, MCP y Postgres |
| Frontend | Flutter: web en Hostinger y APK Android |
| Estado del frontend | `setState` + singletons con `ValueNotifier` |
| Navegación | `AppRouter` con rutas por rol, más `Navigator.push` |
| PDF frontend | Paquetes `pdf` y `printing` |

**No es Supabase**: no hay RLS. La seguridad se aplica en el servidor con middlewares y políticas.

### Qué existe y qué se puede reutilizar

| Área | Qué existe de verdad | Reutilizable |
|---|---|---|
| **Clientes** | No hay un modelo `Cliente` genérico. `Conjunto` (clave `nit`) es a la vez el cliente y el sitio, y no tiene teléfono ni persona de contacto. El contacto es el `Administrador` (`Usuario.correo/telefono`). Los prospectos web viven solo en WordPress. Los clientes de comercio solo existen como copias en `SaldoServicio`. | Parcial |
| **Trabajadores** | `Usuario` (id = cédula) con subtablas por rol (`Operario`, `Supervisor`…). `Operario.funciones` ya incluye `PISCINERO` y `SALVAVIDAS`. Hay plazas (`ConjuntoNecesidadOperario`), disponibilidad, festivos, asistencia por QR y turnos extra. | Sí |
| **Roles y permisos** | `Rol` (gerente, administrador, jefe_operaciones, supervisor, operario, residente). Matriz `PermisoRol` + `PERMISSION_CATALOG` en `src/services/PermissionService.ts`, middleware `requirePermission`, alcance por empresa/conjunto en `tenant.middleware.ts` y `src/aplicacion/alcanceConjuntos.ts`, jerarquía en `src/utils/jerarquiaRoles.ts`. En el frontend, `PermissionService.can()`. | Sí: se agregan claves |
| **Actividades** | `Tarea` con `tipo` PREVENTIVA/CORRECTIVA, estados en `EstadoTarea`, borrador o publicado, cierre con evidencias e insumos, modo sin señal (`clienteCierreId`), reservas de recursos y reprogramación. **Requiere `ubicacionId` y `elementoId`. No tiene campo de origen. Al cerrar pasa directo a APROBADA, sin paso de verificación.** | Sí, con cambios |
| **Actividades recurrentes** | `DefinicionTareaPreventiva` (frecuencias diaria a anual, fechas puntuales, categorías). La generación del borrador mensual es manual: `src/utils/cron.ts` **no se importa en ninguna parte**. | Sí |
| **Novedades** | **No existe un modelo genérico.** Lo más cercano: PQRS (`CompromisoConjunto` con historial inmutable), `SolicitudTarea` y novedades de recepción de pedidos. | Hay que crearlo |
| **Supervisión** | Veredicto solo para tareas antiguas en `PENDIENTE_APROBACION`, `VisitaSupervisor` y la corrección de cierre. | Parcial |
| **Notificaciones** | Solo la campanita dentro de la app: `NotificacionService.crearParaUsuarios` (`referenciaId` es Int). **No hay push, correo ni WhatsApp.** | Sí |
| **Documentos** | Drive mediante `src/utils/drive_evidencias.ts` (carpetas por conjunto y mes, caché), marca de agua, y `EvidenciaAccesoService`, que solo sirve archivos cuyo dueño conoce. No hay tabla de documentos. | Sí: se registran nuevos dueños |
| **Informes** | PDF mensual en el backend (pdfkit) con cola `InformeMensualJobs`. El administrador no recibe datos internos (`normalizarOpciones`). PDFs en Flutter (cronograma, actas). | Sí |
| **Inventario** | `Insumo` (categoría `PISCINA` ya existe; **no tiene costo**), `Inventario` por conjunto, `InventarioInsumo`, `ConsumoInsumo` como kardex (ENTRADA/SALIDA/AJUSTE, `tareaId`), `SolicitudInsumo`. **No hay reservas, ni modelo de proveedor, ni compras** (las compras son `PedidoApp` vía WooCommerce). | Sí, con cambios |
| **Herramientas y maquinaria** | Catálogo, unidades físicas y agenda `ReservaRecurso` con restricciones EXCLUDE contra el doble uso. | Sí |
| **Programación** | Cronograma por conjunto (borrador/publicado), calendario de festivos y detección de solapes en `GerenteService.asignarTarea`. | Sí |
| **Comercio** | `PedidoApp` con su máquina de estados, Factus Pay (**solo recaudos, no facturación electrónica**), saldos y mora, puntos. **No hay IVA, AIU, cotizaciones ni consecutivos.** | Solo patrones |
| **Numeración** | **No existe.** Los códigos de pago son UUID aleatorios. El código de activo se calcula como máximo + 1 en la aplicación, sin protección ante concurrencia. | Hay que crearla |
| **Auditoría** | `AuditoriaService.registrar/registrarEstricto` (antes/después, actor, origen USUARIO/SCHEDULER/CRON/MCP). `modulo` es texto libre, así que no hace falta migración. | Sí |
| **MCP** | Todo módulo nuevo **debe** declarar su decisión en `DECISIONES_POR_MODULO` (`src/mcp/catalogo.ts`). Lo exige `tests/unit/mcp-catalogo.unit.test.ts`. | Obligatorio |
| **UI** | `AppTheme` (verde primario `#0C6B43`, amarillo `#F2B84B`). Tableros con mosaicos por rol (no hay menú lateral). `SectionCard`, `SearchableSelectField`, `EmptyState`, `Skeleton*`, `AppFeedback`, `TablaPlanillaSliver`, hojas modales. Experiencia del operario: `MisActividadesPage`, `CerrarActividadPage`, `TareaSyncEngine`. | Sí |

**Huecos relevantes:**
- No hay tareas programadas que se ejecuten solas (solo `setInterval` en pagos).
- No hay helper de redondeo en pesos.
- No hay clase de error con estado HTTP compartida.

---

## B. Análisis del ZIP (prototipo v0.2)

**Archivos:**
- `index.html` (35,5 KB): HTML, CSS y JS en un solo archivo.
- `logo-instalo.png`: **el HTML no lo usa**.
- `LEEME.txt`: declara que la autenticación y los permisos son de demostración, que no hay Supabase, Drive, correo ni WhatsApp, que todo vive en localStorage y que el PDF es preliminar.

**Datos:** `localStorage['control-cotizaciones-v1'] = {clientes, cotizaciones, ordenes, usuarios}`.
- **Cliente:** `{nombre, nit, correo, telefono, direccion, contacto}`.
- **Cotización:**
  - `{codigo, linea CI|CH|CS, cliente, fecha, titulo, alcance, items[{descripcion,cant,precio}], aiu, iva, baseiva, condiciones, estado, enviada, rechazada}`
  - `aprobacion{nombre, medio, soporte, fecha, tipo}`
- **Orden:**
  - `{quoteId, codigo, estado Programada|Cancelada, fecha, inicio, fin}`
  - Trabajadores, supervisor, actividades y materiales son **texto libre**.
  - `historial[{antes,despues}]`, `cancelacion{motivo,fecha,usuario}`.

**Qué hace de verdad cada función:**
| Función | Comportamiento real |
|---|---|
| `totals` | `s = Σ cant×precio`; `aiu = s×%`; `base = {aiu, subtotal, subtotal+aiu, 0}`; `iva = base×%`; `total = s + aiu + iva`. Usa coma flotante y no redondea. |
| `nextCode` | `LINEA-COT/OS-AÑO-` + (máximo + 1) con 4 dígitos, calculado en el navegador. |
| `quoteStatus` | Guarda Borrador, Pendiente, Aprobada y Rechazada. "Pendiente vencida" se **calcula** (fecha + 15 días fijos). |
| `setQuote` | "Marcar enviada" pasa Borrador a Pendiente. Rechazar pide confirmación. |
| `approve` | Solo funciona en Pendiente no vencida. Pide nombre, medio, soporte y confirmación. Ofrece crear la orden. |
| Edición | Bloqueada si está Aprobada. No deja cambiar la línea después de numerar. **Sí deja editar una cotización ya enviada sin crear versión.** |
| `newOrder` | Solo desde una cotización Aprobada. Una orden por cotización (validado en el navegador). Las actividades arrancan con el alcance. |
| Reprogramar | Guarda antes y después de fecha, hora y trabajadores. **No pide motivo.** |
| `cancelOrder` | Motivo obligatorio. El usuario queda fijo como "sin autenticación". |
| `printDoc` | Tres formatos: cotización, orden interna y confirmación para el cliente (oculta personal, actividades y materiales). Lema incluido. El texto menciona un "enlace digital" que no existe. |
| `renderPanel` | Los "pendientes" incluyen borradores y vencidas. El % de aprobación usa todas las cotizaciones como denominador. |
| `export/importData` | La importación **reemplaza todo**. |
| Usuarios | Los 6 permisos se guardan, pero **ningún código los consulta**. |

**Caso 125.878** (subtotal con 10 % de AIU e IVA 19 % sobre AIU):
- Sin redondear da 140.857,48.
- Redondeando cada componente al peso antes de usarlo como base: AIU 12.588 → IVA 2.392 → **total $140.858**, que es la cifra del documento.
- Esa será la política de redondeo.

---

## C. Matriz de integración: Piscinas

Prioridad: P1 = núcleo; P2 = automatización; P3 = gestión avanzada.

| Requisito | Qué existe hoy | Reutilizar o modificar | Nuevo | Riesgo | Prio |
|---|---|---|---|---|---|
| Habilitar el servicio por cliente | `Conjunto.tipoServicio` incluye `PISCINA` | Usarlo como interruptor del módulo | — | Bajo | P1 |
| Varias piscinas por cliente | `Ubicacion`/`Elemento` | Cada piscina es un `Elemento` (relación 1:1) | `Piscina`, `PiscinaZona` | Bajo | P1 |
| Ficha técnica y volumen | — | Historial en `AuditoriaEvento` (antes/después) | Cálculo de volumen (rectangular, circular, zonas, estimado, confirmado) como función pura | Medio (datos reales) | P1 |
| Mediciones desde el celular | Captura de evidencias, `UbicacionDispositivo`, cola sin señal | Mismo patrón con `clienteMedicionId` | `MedicionPiscina`, `ResultadoParametro` (MEDIDO / NO_MEDIDO / INVALIDO; "pendiente" se calcula) | Medio | P1 |
| Parámetros y rangos versionados | — | — | `ParametroAgua`, `RangoParametroVersion`, `PiscinaParametroConfig` (frecuencias) | Alto (normativa) | P1 |
| Diagnóstico con semáforo | — | — | Motor determinista y puro que guarda la versión de la regla usada | Medio | P2 |
| Catálogo químico | `Insumo` categoría `PISCINA` | El producto **es** un `Insumo`, con ficha técnica 1:1 | `ProductoQuimico`, incompatibilidades | Alto (fichas reales) | P2 |
| Dosificación | — | — | `FormulaDosificacion` versionada (solo las VALIDADAS calculan). Si falta algo: "Se requiere revisión técnica" y se crea una tarea de revisión | **Alto** | P2 |
| Correctivas automáticas | `Tarea` CORRECTIVA | Nuevos `origenTipo`/`origenId`; ubicación/elemento de la piscina; una alerta abierta por piscina y parámetro (índice único parcial) | `AlertaPiscina` | Medio (idempotencia) | P2 |
| Tratamiento y verificación | Cierre de `Tarea` pasa directo a APROBADA | La tarea APROBADA significa "aplicado". La verificación vive en el módulo y se cierra con la siguiente medición o el visto del supervisor | `TratamientoPiscina` | Medio | P2 |
| Preventivo por piscina | `DefinicionTareaPreventiva` + categoría "Mantenimiento de piscinas" | Plantillas por tipo de estanque que crean definiciones | — | Bajo | P3 |
| Laboratorio | Drive | Resultado microbiológico desfavorable → alerta + revisión técnica, **nunca dosis automática** | `ResultadoLaboratorio` | Medio | P3 |
| Estado operativo y seguridad | — | Reapertura con permiso y condiciones. Se evalúa si faltan mediciones obligatorias o hay críticas pendientes | `PiscinaEstadoHistorial` | Alto | P3 |
| Inventario y consumo | `Inventario`, `ConsumoInsumo`, `SolicitudInsumo` | Se descuenta **solo** al cerrar la tarea (ya existe). El tratamiento enlaza ese movimiento. El pedido consolidado se arma como `SolicitudInsumo` por conjunto | Reservas (P3), costo del insumo (P3) | Medio | P3 |
| Panel y KPIs | Patrones de reportes | — | Endpoint de agregados con denominadores definidos | Bajo | P3 |
| Informes PDF | `InformeMensualJobs` + pdfkit | Misma cola. Versión cliente sin datos internos | `InformePiscinasPdf` | Medio | P3 |
| Vista del trabajador | `MisActividadesPage` | Las correctivas aparecen ahí con dosis autorizada y EPP | `MisPiscinasPage`, `RegistrarMedicionPage` | Bajo | P1 |

## D. Matriz de integración: Comercial

| Requisito | Qué existe hoy | Reutilizar o modificar | Nuevo | Riesgo | Prio |
|---|---|---|---|---|---|
| Líneas CI/CH/CS | — | — | `LineaNegocio` (logo, prefijo, vigencia por defecto, condiciones) | Bajo | P1 |
| Clientes y prospectos sin duplicar | `Conjunto` | `ClienteComercial.conjuntoId @unique` enlaza el conjunto, que sigue siendo la fuente de nombre, NIT y dirección | `ClienteComercial` (PH / empresa / persona; prospecto, cliente o inactivo; contacto y cargo; documento normalizado + detección de duplicados) | Medio | P1 |
| Solicitudes | PQRS y `SolicitudTarea` | Guardan origen (novedad, alerta de piscina, PQRS) | `SolicitudCotizacion` | Bajo | P2 |
| Cotización, conceptos y borradores | — | — | `Cotizacion`, `CotizacionVersion`, `CotizacionItem`; duplicar sin reutilizar el código | Medio | P1 |
| Catálogo de servicios | Insumos de WooCommerce (no sirven) | — | `ConceptoCatalogo`; el precio se copia en la versión | Bajo | P2 |
| Motor tributario | — | `Prisma.Decimal`; redondeo al peso con mitad hacia arriba | `TratamientoTributario` (AIU añadido, incluido o no aplica; A/I/U por separado; base y tarifa de IVA); cálculo agrupado por tratamiento | **Alto** (validación contable) | P1 |
| Costos internos y margen | — | Solo con `cotizaciones.costos_ver`; nunca en el PDF ni en el enlace | `CotizacionCosto` | Medio | P3 |
| Consecutivos | No existen | — | `ConsecutivoDocumento` con `INSERT … ON CONFLICT DO UPDATE SET ultimo = ultimo + 1 RETURNING` dentro de la transacción + `@@unique([empresaId, codigo])` | Medio | P1 |
| Estados y vencimiento | — | El vencimiento se calcula, no se guarda | Máquina de estados en un servicio | Bajo | P1 |
| Versiones | — | Una versión emitida no se modifica (servicio + trigger SQL); cualquier cambio crea una versión nueva | Copia del cliente, conceptos, impuestos y condiciones dentro de la versión | Medio | P2 |
| PDF de cotización | pdfkit en `InformeMensualPdf` | Se genera al emitir, se archiva en Drive con su hash y no se regenera con datos nuevos | `CotizacionPdf` | Medio | P1 |
| Envío y seguimiento | **No hay correo ni WhatsApp** | Registro manual + "copiar enlace" + enlace `wa.me` con texto prellenado | `CotizacionEnvio` (manual / proveedor / entrega confirmada) | Bajo | P2 |
| Aprobación manual | — | `@unique(versionId)` evita aprobaciones dobles; una cotización vencida no se aprueba | `CotizacionAprobacion` con evidencias | Bajo | P2 |
| Aprobación por enlace | Patrón de comparación en tiempo constante | Nuevo caso en `isPublicRequest`; página HTML servida por la API con CSP estricta | `CotizacionEnlace`: token de 256 bits, se guarda solo su SHA-256, ligado a la versión, vence con la vigencia y se revoca al reemitir o anular. Se presenta como "aceptación electrónica simple", no como firma certificada | **Alto** (seguridad) | P2 |
| Orden de servicio | — | Una orden por cotización (`cotizacionId @unique`); el alcance se copia y queda protegido | `OrdenServicio`, `OrdenServicioAsignacion` (operarios de la base) | Medio | P2 |
| Programación y conflictos | Detección de solapes de `GerenteService` + `ReservaRecurso` | Las actividades se convierten en `Tarea` con `origenTipo = ORDEN_SERVICIO`. Los particulares van a la **sede técnica** | `OrdenServicioActividad` (con `tareaId @unique`, para no duplicar) | Medio | P2 |
| Materiales, herramientas y proveedores | Insumos, `NecesidadRecursoTarea`/`ReservaRecurso`, no hay proveedor | Herramientas y maquinaria se reservan con la agenda existente; materiales con el kardex | `OrdenServicioRecurso` (tipos estructurados) + `Proveedor` mínimo y compartido | Medio | P3 |
| Reprogramar, cancelar, suspender | — | Las tareas vinculadas se actualizan; las ejecutadas no se tocan | `OrdenServicioEvento` (motivo obligatorio, antes y después) | Medio | P3 |
| Ejecución y novedades | Cierre de `Tarea`, modo sin señal | Lo adicional se reporta como novedad, nunca cambia el alcance | `NovedadOperativa` (compartida) | Bajo | P3 |
| Verificación y acta | — | PDF del acta | `OrdenServicioEntrega` | Bajo | P3 |
| Facturación | Factus solo cobra | Se registra el número de factura de un sistema externo; World Office queda para una fase posterior | `SolicitudFacturacion` | Bajo | P3 |
| Panel comercial | — | Denominadores separados (borradores fuera) | Endpoint de KPIs | Bajo | P3 |
| Importar el JSON del prototipo | — | Vista previa, sin usuarios demo, sin sobrescribir | Importador (solo si hay respaldos reales) | Bajo | Descartado (2026-12-02) |

---

## E. Arquitectura unificada

```
                         ┌──────────── ControlApp (Flutter web + APK) ────────────┐
                         │ Tableros por rol: Gerente · Jefe · Supervisor · Operario │
                         │  [Piscinas]  [Comercial]   Mis actividades (única vista) │
                         └───────────────┬──────────────────────────────┬─────────┘
                                         │ API REST (JWT + permisos)    │ Página pública
                                         ▼                              ▼ /publico/cotizaciones/:token
┌──────────────────────────── Backend Express + Prisma (un solo Postgres) ───────────────────────┐
│ MÓDULO 01 PISCINAS                         │ MÓDULO 02 COMERCIAL                                │
│ Piscina·Zona·Medición·Resultado            │ LineaNegocio·ClienteComercial·Solicitud            │
│ Parámetro·RangoVersión·Alerta              │ Cotización·Versión·Ítem·Costo·Envío·Aprobación     │
│ ProductoQuímico·Fórmula·Tratamiento        │ Enlace·OrdenServicio·Actividad·Recurso·Evento      │
│ Laboratorio·EstadoHistorial                │ Entrega·SolicitudFacturación·TratamientoTributario │
│ motores puros: volumen·evaluación·dosis    │ motores puros: cálculo COP·estados·versiones       │
├────────────────────────────────── INFRAESTRUCTURA COMPARTIDA ──────────────────────────────────┤
│ Usuario/roles · PermisoRol + PERMISSION_CATALOG · alcance por empresa/conjunto                 │
│ Conjunto (+ sede técnica) · Ubicación/Elemento · Operario/Supervisor · plazas                  │
│ Tarea (+origenTipo/origenId) · DefinicionTareaPreventiva · ReservaRecurso                      │
│ Insumo/Inventario/ConsumoInsumo/SolicitudInsumo · Proveedor (nuevo) · NovedadOperativa (nueva)  │
│ ConsecutivoDocumento (nuevo) · NotificacionService · Drive + EvidenciaAcceso                    │
│ AuditoriaService · pdfkit + cola de informes · tareas programadas con advisory lock · MCP      │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
Puentes entre módulos: AlertaPiscina/NovedadOperativa → SolicitudCotizacion → Cotización → OrdenServicio
                       → Tareas (misma vista del operario) → cierre → NovedadOperativa resuelta
```

---

## F. Modelo de datos

### Tablas existentes que cambian
Todos los cambios son aditivos y no destructivos.
- **`Tarea`:** `origenTipo String?`, `origenId Int?` y `@@index([origenTipo, origenId])`.
  - Valores de origen: `PISCINA_ALERTA`, `PISCINA_REVISION`, `PISCINA_LABORATORIO`, `ORDEN_SERVICIO`, `SEGUIMIENTO_COTIZACION`, `NOVEDAD`.
  - Las preventivas siguen usando `definicionId`.
- **`Conjunto`:** `esSedeTecnica Boolean @default(false)`.
  - Un helper `filtroConjuntosOperativos` la saca de las listas de contrato, la generación del cronograma, Plan Esperanza, la asistencia por QR y los informes.
  - El alcance de seguridad no cambia.
- **Constantes en código:**
  - `ModuloAuditoria` gana `PISCINAS` y `COMERCIAL`, más sus entidades y acciones.
  - `PERMISSION_CATALOG` y `DEFAULT_PERMISSIONS_BY_ROLE` ganan las claves nuevas.
  - `DECISIONES_POR_MODULO` registra los módulos nuevos (inicialmente `expuesto:false`; el dinero nunca se expone).
  - `ScopedResource` y `EvidenciaAccesoService` aprenden a reconocer los dueños nuevos.

### Tablas nuevas
Ids `Int autoincrement` (encajan con `Notificacion.referenciaId`). `empresaId` apunta a `Empresa.nit`. Dinero en `Decimal(14,2)` y cantidades en `Decimal(14,4)`. Columna `version Int` para control de concurrencia optimista en las cabeceras.

**Compartidas:**
| Tabla | Para qué sirve | Clave o restricción principal |
|---|---|---|
| `ConsecutivoDocumento` | Numeración de COT y OS | `(empresaId, tipoDocumento, lineaCodigo, anio)`, campo `ultimo` |
| `ClienteComercial` | Directorio comercial | `conjuntoId @unique`; único parcial `(empresaId, documentoNormalizado)` |
| `NovedadOperativa` | Novedades de campo de ambos módulos | Conjunto, elemento, piscina o tarea; clasificación ORDINARIA / ADICIONAL / SEGURIDAD; estado; `solicitudCotizacionId?` |
| `Proveedor` | Proveedores mínimos | Nombre, NIT, contacto |

**Piscinas:**
- `Piscina`: `elementoId @unique`, `conjuntoId`, tipo, forma, medidas, `volumenEstimadoM3`, `metodoVolumen`, `volumenConfirmadoM3`, quién y cuándo se confirmó, equipos, `estadoOperativo`, responsable, supervisor, `activo`.
- `PiscinaZona`
- `ParametroAgua`
- `RangoParametroVersion`: inmutable una vez usado; guarda vigencia y fuente.
- `PiscinaParametroConfig`: frecuencia y si es obligatorio.
- `MedicionPiscina`: `clienteMedicionId @unique`.
- `ResultadoParametro`: guarda `rangoVersionId` y `evaluacionJson`.
- `AlertaPiscina`: índice único parcial `(piscinaId, parametroId) WHERE estado abierta`.
- `ProductoQuimico`: `insumoId @unique`.
- `IncompatibilidadQuimica`
- `FormulaDosificacion`: versionada, en estado BORRADOR, VALIDADA o RETIRADA.
- `TratamientoPiscina`: guarda volumen, fórmula y cálculo usados, cantidades recomendada / autorizada / aplicada, `consumoInsumoId`, verificación.
- `ResultadoLaboratorio`
- `PiscinaEstadoHistorial`

**Comercial:**
| Tabla | Clave o restricción principal |
|---|---|
| `LineaNegocio` | `(empresaId, codigo)` |
| `TratamientoTributario` | `validadoPorId` |
| `ConceptoCatalogo` | — |
| `SolicitudCotizacion` | — |
| `Cotizacion` | `@@unique([empresaId, codigo])`; la línea no cambia después de numerar |
| `CotizacionVersion` | `(cotizacionId, numero)`; copias del cliente, totales, `pdfDriveId`, `pdfSha256` |
| `CotizacionItem` | CHECK cantidad > 0 y precio ≥ 0 |
| `CotizacionCosto` | — |
| `CotizacionEnvio` | — |
| `CotizacionAprobacion` | `versionId @unique` |
| `CotizacionEnlace` | `tokenHash @unique` |
| `OrdenServicio` | `cotizacionId @unique`, `@@unique([empresaId, codigo])` |
| `OrdenServicioAsignacion` | — |
| `OrdenServicioActividad` | `tareaId @unique` |
| `OrdenServicioRecurso` | — |
| `OrdenServicioEvento` | — |
| `OrdenServicioEntrega` | `ordenId @unique` |
| `SolicitudFacturacion` | `ordenId @unique` |

### Migraciones y seguridad
- **Migraciones:** una por fase y por frente, con prefijo `YYYYMMDDHHMMSS_`. Las restricciones que Prisma no modela (índices únicos parciales, CHECK, el trigger que bloquea versiones emitidas) van en SQL dentro de la misma migración, como ya se hizo en `agenda_recursos`. Sin DROP; solo columnas nuevas que aceptan nulo o con valor por defecto.
- **Seguridad:**
  - Cada ruta lleva `requirePermission` más el alcance de conjunto (404 si está fuera).
  - El operario solo ve las piscinas de los conjuntos de sus plazas.
  - Los costos y márgenes solo salen con `cotizaciones.costos_ver`.
  - Las fórmulas y la configuración tributaria solo se editan con `piscinas.configurar` / `comercial.configurar`.
  - La página pública no expone ids internos, tiene límite de peticiones y la decisión es idempotente.

**Permisos nuevos:**
- `piscinas.ver | gestionar | medir | configurar | aprobar_tratamiento | verificar | restringir | laboratorio | informes`
- `cotizaciones.ver | crear | costos_ver | autorizar | emitir | aprobacion_registrar`
- `comercial.configurar`
- `ordenes_servicio.ver | crear | programar | cancelar | verificar | facturacion`

**Permisos por defecto:**
- Gerente: todos.
- Jefe de operaciones: casi todos.
- Supervisor: `piscinas.ver/medir/verificar`, `ordenes_servicio.ver/programar/verificar`.
- Operario: `piscinas.medir`.

---

## G. Flujos

1. **Piscinas:**
   1. Medición (idempotente) → evaluación de cada resultado con su versión de rango → semáforo.
   2. Si sale fuera de rango: abrir o actualizar la alerta (única por piscina y parámetro; escala si empeora).
   3. Motor de dosis: si tiene volumen validado, fórmula validada y condiciones (ej. alcalinidad para el pH), propone la dosis. Si no, se crea una tarea de revisión técnica.
   4. Si la dosis lo requiere, pasa por aprobación; luego `Tarea` CORRECTIVA (`origenTipo = PISCINA_ALERTA`).
   5. El operario cierra: cantidad aplicada, motivo de la diferencia, fotos, y el `ConsumoInsumo` se descuenta una sola vez.
   6. Tratamiento en PENDIENTE_VERIFICACION → la siguiente medición del parámetro: si está en rango queda verificado y la alerta se resuelve; si no, se marca no efectivo y se reevalúa o escala.
2. **Comercial:**
   1. Solicitud (opcional) → cotización en borrador con código → revisión y autorización (opcional por línea) → emitir versión (se congela + PDF + enlace).
   2. Envío registrado → aprobación manual o por enlace, ligada a la versión → la cotización se bloquea.
   3. Borrador de orden (copia el alcance) → programación (operarios de la base, fecha, actividades, recursos, conflictos) → emitir la orden: se crean las `Tarea`.
   4. Ejecución → verificación del supervisor → acta y aceptación del cliente → cierre → solicitud de facturación con número externo.
3. **Integración:**
   1. El operario reporta una falla de bomba en la piscina como `NovedadOperativa`.
   2. El supervisor la clasifica como ADICIONAL y se crea una `SolicitudCotizacion` con su origen.
   3. CI cotiza → orden → tareas → cierre.
   4. La novedad queda resuelta con el enlace a la orden y se genera la solicitud de facturación.
   5. Si es un caso de SEGURIDAD, la piscina se restringe sin esperar la cotización.

## H. Interfaces
La navegación es por mosaicos en los tableros que ya existen; no se agrega menú lateral.

| Rol | Qué ve |
|---|---|
| **Gerente y jefe** | Sección **Piscinas** (Panel · Piscinas y fichas · Alertas y tratamientos · Laboratorios · Productos y fórmulas · Parámetros · Informes) y sección **Comercial** (Panel · Solicitudes · Clientes y prospectos · Cotizaciones · Órdenes · Catálogo · Facturación · Configuración). Cada mosaico se filtra con `_can(...)`. |
| **Supervisor** | Piscinas (alertas, verificaciones, aprobaciones) y Órdenes (programar, verificar, actas). |
| **Operario** | Mosaico "Mis piscinas" → registrar medición en una sola pantalla (lista de parámetros, teclado numérico, medido / no medido / inválido, foto) → ver el diagnóstico. Las correctivas y las actividades de órdenes aparecen en **Mis actividades** con una etiqueta de origen, la dosis autorizada y el EPP. |
| **Administrador (cliente), fase 4** | Estado de sus piscinas e informes mensuales sin datos internos. |

En Flutter, el formulario de cotización calcula los totales en vivo con enteros en centavos; el servidor recalcula y es el que manda. No se agregan dependencias nuevas.

---

## I. Plan de desarrollo

**Ramas.**
- Hoy todo está en `main` y hay cambios sin confirmar: `Dockerfile`, `nixpacks.toml` y `railpack.json` borrados; `package.json` y `AGENTS.md` modificados; varias carpetas sin rastrear. **Hay que resolver eso antes de abrir ramas.**
- Orden: `feat/base-modulos` (fase 1) → se fusiona a `main` → `feat/piscinas` y `feat/comercial` en paralelo → integración (fase 5) en `main`.
- Reglas: cada rama agrega solo sus propias migraciones y su propia sección al final de `schema.prisma`. Los archivos compartidos (catálogo de permisos, auditoría, MCP, tableros, `Rutas.ts`) se tocan en la rama base, o con agregados pequeños que se rebasan antes de fusionar.

| Fase | Contenido | Archivos principales |
|---|---|---|
| **0** (al aprobar) | Guardar este diagnóstico en `docs/modulos/piscinas-comercial.md` + fichas MCP en `docs/piscinas.md` y `docs/comercial.md` | docs |
| **1 Base** | Origen en `Tarea`; sede técnica + `filtroConjuntosOperativos`; `ConsecutivoDocumento` + `src/utils/consecutivos.ts`; `src/utils/dineroCop.ts`; permisos + decisiones MCP; auditoría; `ClienteComercial`; `NovedadOperativa`; `Proveedor`; tareas programadas con `pg_try_advisory_lock` (mismo patrón que `PagoReconciler`) | `schema.prisma`, `PermissionService.ts`, `src/model/Auditoria.ts`, `src/mcp/catalogo.ts`, `tenant.middleware.ts`, `EvidenciaAccesoService.ts`, `ConjuntoServices.ts`, `DefinicionTareaPreventivaService.ts`, `ReporteService` y listas de conjuntos en el frontend |
| **2A** | Piscinas, zonas, volumen, parámetros, rangos, mediciones, historial y pantallas del operario | `src/services/piscinas/*`, `src/routes/Piscinas.ts`, `src/utils/piscinas/{volumen,evaluacion}.ts`; `lib/pages/piscinas/*`, `lib/api/piscinas_api.dart`, `lib/model/piscina_models.dart` |
| **2B** | Líneas, clientes y prospectos, cotización, conceptos, motor tributario, consecutivos, estados y PDF | `src/services/comercial/*`, `src/routes/Comercial.ts`, `src/utils/comercial/calculo.ts`, `CotizacionPdf.ts`; `lib/pages/comercial/*` |
| **3A** | Diagnóstico, alertas, productos, fórmulas, dosis, correctivas idempotentes, verificación | — |
| **3B** | Envíos, aprobación manual, enlace público, versiones, órdenes, programación, tareas desde la orden | — |
| **4A** | Preventivo, laboratorio, estado operativo, consumo y pedido consolidado, informes, cola sin señal para mediciones | — |
| **4B** | Recursos y proveedores, costos, reprogramar, cancelar, ejecución, acta, facturación, panel comercial | — |
| **5** | Novedad → solicitud → orden → piscina; panel de dirección; notificaciones de ambos módulos sin duplicados | — |
| **6** | Pruebas completas, seguridad, migración en una copia de producción, respaldo y plan de reversión | — |

Al final de cada fase hay un punto de revisión contigo, con una demostración en el entorno aislado (base `controlapp_test_ia`, backend en :3010 y web en :5301).

**Riesgos principales:**
- Sin fórmulas ni rangos validados por CONTROL SAS, el motor solo propone revisión técnica. Esto es intencional.
- La configuración tributaria necesita validación de un contador antes de emitir cotizaciones reales.
- No hay correo ni push: el envío será manual o por enlace hasta que se elija un proveedor.
- La cola de PDF vive en memoria y solo sirve con una réplica del backend.
- Si alguna lista olvida filtrar la sede técnica, solo se vería de más (es cosmético, no afecta la seguridad).
- `Tarea` no pasa por un paso de verificación; por eso la verificación vive en el módulo de piscinas.
- La versión de `@prisma/client` (6.14) no coincide con la de `prisma` (6.19).

## J. Información que falta de CONTROL SAS
- **Piscinas:**
  - Fichas técnicas y hojas de seguridad de los productos reales, con sus fórmulas de dosificación (dosis de referencia, volumen, delta, máximos, tiempos de espera, EPP, incompatibilidades).
  - Protocolos de mantenimiento y sus frecuencias.
  - Rangos y criticidad aprobados (sobre la normativa vigente: Ley 1209 de 2008 y su reglamentación, y la resolución de calidad del agua de piscinas que esté vigente, que **hay que confirmar**).
  - Lista de piscinas por cliente con medidas y volumen confirmado.
  - Laboratorios.
  - Quién autoriza tratamientos críticos y reaperturas.
  - ~~Acceso o exportación de la app "Control Piscinas"~~: revisada en solo lectura el 2026-12-14 (no se importan sus datos).
  - Los parámetros y rangos con su fuente: el módulo ya no trae nada precargado y la empresa los crea desde "Configurar parámetros".
- **Comercial:**
  - Tratamientos tributarios y política de AIU validados por el contador (incluida la base del IVA).
  - Vigencia por defecto: ¿se confirman 15 días?
  - Si el consecutivo se asigna al crear la cotización (como el prototipo) o al emitirla.
  - Logos vigentes de CI, CH y CS (confirmar que `logo-instalo.png` es el oficial), plantillas y condiciones comerciales.
  - Catálogo de servicios con precios y costos.
  - Reglas de autorización interna (por monto o descuento) y matriz de permisos final.
  - Proceso de facturación y World Office.
  - Respaldos JSON del prototipo, si existen.
  - Proveedor de correo, si se quiere envío automático.

## K. Criterios de aceptación
Cada punto se prueba de forma automática; que la pantalla cargue no cuenta como prueba.

**Piscinas:**
- Volumen rectangular, circular, por zonas y estimado, con valores conocidos.
- Si el volumen no está validado, el cálculo se bloquea y aparece una tarea de revisión.
- Una medición repetida (mismo `clienteMedicionId`) queda registrada una sola vez.
- NO_MEDIDO e INVALIDO quedan en gris y no generan dosis.
- Una evaluación histórica conserva su versión de rango aunque el rango cambie.
- Dos mediciones fuera de rango del mismo parámetro dejan una sola alerta y una sola tarea (prueba de concurrencia con base real).
- Un producto sin fórmula validada lleva a revisión técnica.
- Un tratamiento aplicado no se verifica hasta que una medición nueva quede en rango.
- Un resultado microbiológico desfavorable nunca produce una dosis.
- Las otras piscinas del cliente no cambian.
- Un operario de otro conjunto recibe 404.
- El informe para el cliente no muestra costos.

**Comercial:**
- El caso 125.878 da $140.858.
- Cantidades negativas o configuraciones tributarias inválidas devuelven 400.
- 50 cotizaciones creadas al mismo tiempo reciben 50 códigos distintos y consecutivos.
- No se puede cambiar la línea después de numerar.
- Modificar una versión emitida crea una versión nueva, y la aprobación anterior no aplica a la nueva.
- Aprobar al mismo tiempo dos veces deja una sola aprobación.
- Una cotización vencida no se aprueba.
- Un enlace vencido, manipulado o de una versión reemplazada devuelve 404 o 410 y no expone ids ni costos.
- Una orden duplicada devuelve 409.
- Un trabajador con cruce de horario genera un aviso de conflicto.
- Reprogramar o cancelar sin motivo devuelve 400.
- Una orden no ejecutada no puede cerrarse.
- El PDF histórico no cambia aunque el cliente cambie después.
- Un usuario sin `costos_ver` no ve costos en ninguna respuesta.

**Integración:**
- El caso 71 completo sin duplicar clientes, tareas ni consumos.
- `mcp-catalogo.unit.test.ts` en verde.

---

## Verificación
- **Backend:**
  - `npm --prefix contorlapp_backend run build`
  - `npm --prefix contorlapp_backend test`
  - Pruebas unitarias nuevas de los motores puros, por ejemplo: `npx jest tests/unit/piscinas-volumen.unit.test.ts tests/unit/comercial-calculo.unit.test.ts --runInBand`.
  - Pruebas con base real, que se omiten si falta la variable: `TEST_DATABASE_URL=<base con "test"> npx jest tests/integration/consecutivos.db.test.ts tests/integration/piscinas-alertas.db.test.ts tests/integration/cotizacion-aprobacion.db.test.ts --runInBand`.
  - Siempre `tests/unit/mcp-catalogo.unit.test.ts` y `tests/integration/permissions-routing.integration.test.ts`.
- **Frontend:**
  - `flutter analyze`
  - `flutter test test/piscina_models_test.dart test/cotizacion_calculo_test.dart` y pruebas de widgets con `meetsGuideline` y letra al 200 %.
  - PDF de muestra con `--dart-define=PDF_SALIDA` o el PDF del backend revisado a ojo.
- **De punta a punta:** los casos 69, 70 y 71 del documento en el entorno aislado (base de pruebas, backend en :3010, web en :5301), nunca contra la base de desarrollo ni contra producción.
- **Documentación:** `AGENTS.md` se actualiza con los comandos de prueba de cada fase.

## Estado del avance

| Fase | Estado |
|---|---|
| 0. Diagnóstico y fichas MCP | Hecha |
| 1. Base compartida | Hecha. Migración `20261201120000_base_modulos_piscinas_comercial`. `consecutivos.db.test.ts` en verde: 50 creaciones simultáneas, códigos sin huecos |
| Piscinas, backend (2A + 3A + 4A) | Hecho. Migración `20261201130000_modulo_piscinas`, `src/services/piscinas/*`, rutas `/piscinas`, motores en `src/utils/piscinas/*` e informe PDF. Caso 69 en verde (`piscinas.db.test.ts`) |
| Comercial, backend (2B + 3B + 4B) | Hecho. Migración `20261201140000_modulo_comercial`, con triggers que impiden modificar una versión emitida. Incluye `src/services/comercial/*`, rutas `/comercial` y `/publico/cotizaciones`. Caso 70 en verde (`comercial.db.test.ts`) |
| Novedades e integración (5) | Hecho. `NovedadOperativaService` y rutas `/novedades`. Una novedad de SEGURIDAD restringe la piscina; una ADICIONAL abre la solicitud. Cerrar la orden resuelve la novedad. Avisos de cada hora en `TareasProgramadasModulos.ts`. Caso 71 en verde (`integracion-modulos.db.test.ts`) |
| Pantallas Flutter de ambos módulos | Hechas. Están en `lib/pages/piscinas/`, `lib/pages/comercial/` y `lib/pages/novedades/`, con mosaicos por permiso en los cuatro tableros. `flutter analyze` sin avisos |
| Extras del plan (P3) | Hechos el 2026-12-02. <ul><li>Vista del administrador (cliente) con `piscinas.cliente_ver`.</li><li>Mediciones sin señal en la cola de la app.</li><li>Costo unitario de insumos (`CostoInsumo`, migración `20261202120000_costo_insumos`).</li><li>Reservas calculadas de insumos para tratamientos autorizados y materiales reservados en órdenes.</li></ul>Ver `docs/comercial.md` ("Costos de insumos", "Reservas de insumos") y `docs/piscinas.md`. El importador del JSON del prototipo se dejó por fuera por decisión de CONTROL SAS (2026-12-02): no hay respaldos que importar |
| Verificación final (6) | Hecha en local: build, suite Jest completa y pruebas con base real (`controlapp_test`). **Pendiente con CONTROL SAS:** <ul><li>Cargar rangos, productos y fórmulas validados</li><li>Validar los tratamientos tributarios con el contador</li><li>Revisar los PDF a ojo</li><li>Ensayar la migración en una copia de producción antes de desplegar (sin desplegar sin aprobación)</li></ul> |

### Qué dejó la fase 1

- **`Tarea.origenTipo` / `origenId`**: valores en `src/utils/origenTarea.ts`.
- **Sede técnica**:
  - Campo `Conjunto.esSedeTecnica`; la crea `SedeTecnicaService.obtenerOCrear`, una por empresa y bajo candado.
  - El gerente la recibe marcada en sus listados de conjuntos.
  - Se excluye solo de la generación automática de borradores. Los informes de tareas y la agenda de recursos la siguen incluyendo porque es trabajo real.
- **Consecutivos**: `src/utils/consecutivos.ts`, con una sola sentencia atómica dentro de la transacción del documento.
- **Dinero**: `src/utils/dineroCop.ts`, redondeo al peso por componente. El caso 125.878 da 140.858.
- **Documentos**: `src/utils/documentoIdentidad.ts` normaliza NIT y cédula.
- **Tablas nuevas**: `ClienteComercial`, `NovedadOperativa`, `Proveedor` y `ConsecutivoDocumento`. Los servicios y pantallas de las tres primeras llegan en las fases que las usan: 2B, 4A/4B y 4B.
- **Permisos**: `piscinas.*`, `cotizaciones.*`, `comercial.configurar` y `ordenes_servicio.*`, con su decisión MCP (no expuestos en la fase 1; expuestos el 2026-12-10, ver `docs/mcp/arquitectura.md`) y su espejo en la app.
- **Auditoría**: módulos `PISCINAS`, `COMERCIAL` y `OPERACION`.
- **Tareas programadas**: ya existen en `src/services/TareasProgramadasModulos.ts`. Corren cada hora con `pg_try_advisory_xact_lock` y avisan de cotizaciones por vencer o sin respuesta y de mediciones obligatorias vencidas, sin repetir avisos. Se apagan con `MODULOS_TAREAS_ENABLED=false`.
