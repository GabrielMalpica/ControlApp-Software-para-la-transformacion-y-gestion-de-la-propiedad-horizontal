# Marketplace de operarios independientes (WordPress)

Documento de arquitectura para `plugins-woocommerce/control-marketplace`. Complementa
`plugins-woocommerce/cl-servicios-reserva` (reserva de servicios) sin reemplazarlo. No afecta
`contorlapp_backend/` ni `controlapp_frontend/` — ControlApp gestiona empleados con contrato ligados
a un conjunto; este plugin gestiona operarios **independientes**, población disjunta.

## Alcance de los operarios

Solo operarios externos independientes, sin relación laboral con Control SAS. Los `Operario` de
ControlApp (empleados, con `empresaId`, contrato, EPS, `fechaIngreso`) no se tocan y no aparecen en
este marketplace.

## Dónde vive cada dato

| Dato | Almacenamiento | Motivo |
|---|---|---|
| Identidad / login | `wp_users` + rol `clmk_operario` | Nunca gestionar contraseñas a mano |
| Perfil público | CPT `clmk_operario` (`public=false`, `show_in_rest=false`) | UI de admin y *featured image* gratis, sin exponer nada por REST nativo |
| Habilidades | Taxonomía `clmk_habilidad`, compartida con `product` | La compatibilidad servicio↔operario es una intersección de términos indexada, no texto libre |
| Zona de cobertura | Taxonomía `clmk_zona` (ciudad → barrio) | Evoluciona a radio geográfico agregando `lat`/`lng` sin migrar |
| PII (cédula, dirección, nacimiento) | Columnas en `wp_clmk_operario` | Nunca en post meta, nunca por REST |
| Documentos | Disco privado (`CLMK_PRIVATE_DIR`) + `wp_clmk_documento` | Nunca como *attachment* público |
| Disponibilidad, reservas, calificaciones, stats, auditoría | Tablas propias `wp_clmk_*` | Volumen transaccional; `wp_postmeta` no sirve aquí |

## Estados del operario

`borrador → pendiente → en_revision → {requiere_documentos ↔ en_revision} → aprobado | rechazado`,
y desde `aprobado`: `suspendido`, `inactivo`, `bloqueado`. `wp_clmk_operario.estado` es la única
fuente de verdad; `CLMK_CPT::sync_post_status()` deriva el `post_status` del CPT a partir de ella
(`publish` solo si `aprobado && activo`). Las consultas públicas filtran además por estado en la
tabla propia — defensa en profundidad.

## Asignación del operario (interna)

Desde la versión 0.10.0 del plugin **el cliente no elige operario**: al agendar solo escoge servicio, fecha
y turno, y en la ficha ve la nota "Nosotros asignamos a tu operario". Todo servicio crea su reserva en
`wp_clmk_reserva` sin operario y el equipo lo asigna:

- En el pedido de WooCommerce (pantalla clásica y HPOS), recuadro **Operario del servicio**: se elige el
  operario y se guarda con *Actualizar*. Los operarios salen agrupados en "Disponibles y con la habilidad",
  "Disponibles" y "No figuran disponibles" (estos últimos solo con *Asignar aunque no figure disponible*).
- **Control SAS → Servicios por asignar**: lista de reservas pendientes/confirmadas sin operario, con enlace al
  pedido.
- ControlApp: `POST /clmk/v1/reservas/{id}/operario` y `GET /clmk/v1/reservas?sin_operario=1`.

La regla vive en `CLMK_Reservas::asignar_operario()`: solo reservas pendientes o confirmadas, solo operarios
aprobados y activos, mismo `GET_LOCK` por operario+fecha que el checkout, nota interna en el pedido, meta
`_clmk_operario_id` del ítem sincronizada, auditoría y correo al operario (y al anterior, si se reasigna). El
selector original queda detrás del filtro `clmk_cliente_elige_operario` (por defecto `false`).

## Solo postulación (0.11.0)

La página "Trabaja con nosotros" queda solo para postularse:
- El directorio y los perfiles públicos están ocultos (filtro `clmk_directorio_publico`, por defecto `false`), y las
  rutas públicas de operarios responden 404.
- La postulación pide una **foto opcional**.
- Los documentos y la foto van a **Google Drive** cuando está activo el plugin puente `controlapp-archivos-drive`.
- `GET /clmk/v1/postulaciones`, con clave Woo, alimenta la pantalla de solo lectura de ControlApp.

Detalle completo: `docs/solicitudes-web-drive.md`.

## Ranking

Media bayesiana para la calidad (corrige "1 servicio a 5.0" ganándole a "200 servicios a 4.9"):

```
calidad = (v/(v+m)) * R + (m/(v+m)) * C
          R = promedio del operario, v = nº de calificaciones, C = promedio global, m = 10
```

Score compuesto con pesos configurables (opción de WordPress, no hardcodeados):

```
score = w1*norm(calidad) + w2*tasa_finalizacion + w3*norm(log(1+completados))
      + w4*recencia + w5*verificacion − w6*tasa_cancelacion
```

Se leen de `wp_clmk_operario_stats` (denormalizada, recalculada por evento — nunca agregaciones en
vivo sobre calificaciones en un listado público). Los filtros duros (compatibilidad, aprobado+activo,
cobertura, disponibilidad en el horario pedido) se aplican antes de ordenar por `score_cache`; se
reservan 2 posiciones de la primera página para operarios recién aprobados.

## Pagos — Nequi

Gateway propio `clmk_nequi` (Pago con notificación push, API oficial Nequi Negocios). El pedido pasa
a pagado solo por confirmación de servidor: el webhook es una señal, nunca la fuente de verdad — al
recibirlo se consulta `getstatus` y se decide con esa respuesta. Webhook autenticado e idempotente por
`transactionId`. El gateway cobra `_clsr_pay_now` (el anticipo), no el total; WooCommerce asume pago
total por defecto, así que el pedido queda `processing` con nota de saldo pendiente.

Bre-B es un riel interoperable, no una API de comercio — se accede vía banco o PSP (p. ej. Wompi
documenta *dispersiones* Bre-B para pagar a operarios, no recaudo en checkout). No hay integración
directa posible hoy en esa línea.

## API para ControlApp — `clmk/v1`

```
GET  /clmk/v1/productos/{id}/operarios-disponibles?fecha=&slot=   público
GET  /clmk/v1/operarios?servicio=&zona=&fecha=&hora=&duracion_minutos=  público
GET  /clmk/v1/operarios/{id}                                      público
GET  /clmk/v1/operarios/{id}/disponibilidad?desde=&hasta=         público (rango acotado a 60 días)
GET  /clmk/v1/habilidades                                         público
GET  /clmk/v1/calificaciones?operario=                            público, solo publicadas
GET  /clmk/v1/reservas[?operario_id=&estado=&desde=&hasta=]       auth (clave Woo ck_/cs_)
GET  /clmk/v1/reservas/{id}                                       auth
POST /clmk/v1/reservas/{id}/estado   {estado, motivo}              auth
POST /clmk/v1/reservas/{id}/operario {operario_id, forzar?}        auth (0 = quitar; 409 si no está disponible)
GET  /clmk/v1/operarios/{id}/documentos                           auth, lista metadatos
GET  /clmk/v1/documentos/{id}/descargar                           auth, streaming del archivo
POST /clmk/v1/pagos/nequi/webhook                                 firma HMAC (falla cerrado sin secreto)
```

Auth = mismo esquema que ya usa `cl-servicios-reserva` para `POST .../claim`: Basic auth con un par de claves REST
de WooCommerce (`ck_`/`cs_`) con permiso de escritura de un usuario `manage_woocommerce` — ControlApp ya envía
este header en `wooFetch.ts`, no se introduce una credencial nueva. Toda ruta declara `permission_callback`
explícito; las públicas lo son porque devuelven exactamente los mismos campos que el directorio público.

## Roadmap

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Andamiaje, tablas, rol, taxonomías, almacenamiento privado, auditoría + correcciones en `cl-servicios-reserva` (ver abajo) | ✅ Implementado |
| 2 | Registro público, documentos, estados, panel de revisión admin | ✅ Implementado |
| 3 | Habilidades↔servicios, perfil público, directorio con filtros | ✅ Implementado |
| 4 | Disponibilidad semanal, bloqueos, motor de solapamiento con buffer | ✅ Implementado |
| 5 | Selector de operario en la ficha de producto, alta en `clmk_reserva` | ✅ Implementado · desde 0.10.0 desactivado: asignación interna (ver arriba) |
| 6 | Panel del operario en *My Account* | ✅ Implementado |
| 7 | Calificaciones (solo sobre reservas `completada`), stats, ranking | ✅ Implementado |
| 8 | Gateway Nequi, webhook idempotente, conciliación | ⚠️ Implementado, endpoints/payload de Nequi sin verificar contra sandbox real |
| 9 | Endpoints `clmk/v1` completos | ✅ Implementado |
| 10 | Pruebas de seguridad, carga y regresión | ⏳ Pendiente — requiere un WordPress real; checklist en el README del plugin |

MVP = fases 1–6. Sin historial no hay nada que rankear (7 va después); pagos (8) es independiente del
resto y puede adelantarse o atrasarse.

Código, archivos y detalle técnico completo de cada fase:
`plugins-woocommerce/control-marketplace/README.md`.

## Correcciones aplicadas a `cl-servicios-reserva/code.php` (Fase 1)

1. `count_active_order_bookings()` recorría `wc_get_orders(['limit' => -1])` — todos los pedidos de
   la tienda — en cada consulta de disponibilidad y cada add-to-cart, dentro de un `GET_LOCK`.
   Reemplazado por `wp_clsr_service_bookings`, una tabla indexada mantenida por
   `sync_order_bookings()` en los hooks existentes de creación de pedido más
   `woocommerce_order_status_changed` (libera cupo en cancelaciones/reembolsos). Migración con
   *backfill* acotado a 120 días.
2. `save_order_meta()` forzaba `on-hold` incondicionalmente, lo que pisaría cualquier pasarela real.
   Ahora solo lo hace si el pedido no usa una pasarela anunciada por el filtro
   `clsr_real_payment_gateways` — vacío hoy (comportamiento idéntico al actual), lo llenará el
   gateway Nequi en la Fase 8 sin tocar este archivo de nuevo.

Detalle completo de diagnóstico, riesgos numerados (R1–R8) y verificación pendiente sobre el
WordPress en vivo: ver el README de `plugins-woocommerce/control-marketplace/`.
