# Control SAS — Marketplace de Operarios

Plugin complementario de WooCommerce que añade operarios **independientes**
(no atados a ningún conjunto) que un cliente puede elegir al reservar un
servicio. Se engancha a `cl-servicios-reserva` (reservas/disponibilidad de
producto) sin reemplazarlo. No toca WordPress core, WooCommerce, el plugin de
Conjuntos + Crédito Mensual, ni `contorlapp_backend`/`controlapp_frontend`.

Diseño completo, decisiones y roadmap: `docs/marketplace-operarios.md` en la
raíz del repo.

## Estado — Fases 1 a 9 implementadas

**Fase 1 — Andamiaje.** Tablas propias (`wp_clmk_operario`, `_documento`,
`_disponibilidad`, `_bloqueo`, `_reserva`, `_calificacion`,
`_operario_stats`, `_log`), migradas por versión de opción (no por
`register_activation_hook` — ver R8 del diagnóstico). Rol `clmk_operario`.
Taxonomías `clmk_habilidad` (compartida con `product`) y `clmk_zona`. CPT
`clmk_operario` sin PII, `show_in_rest=false`. Almacenamiento privado de
documentos con validación en tres capas (extensión → `wp_check_filetype_and_ext`
→ firma de bytes) — corrige el patrón de `control_registro_conjuntos/code.php` que sube
cédulas como *attachments* públicos. Auditoría propia.

**Correcciones en `cl-servicios-reserva/code.php`** (condición de entrada,
no opcionales): `count_active_order_bookings()` recorría todos los pedidos
de la tienda en cada consulta — reemplazado por `wp_clsr_service_bookings`,
tabla indexada con migración y *backfill* de 120 días. `save_order_meta()`
forzaba `on-hold` incondicionalmente — ahora respeta cualquier pasarela
declarada en el filtro `clsr_real_payment_gateways` (el gateway Nequi de
Fase 8 se registra ahí).

**Fase 2 — Registro y aprobación.** `[clmk_registro_operario]` (datos,
habilidades, zona, documentos, consentimiento Habeas Data con versión+IP+
fecha) y `[clmk_estado_operario]` (estado + reenvío de documentos). Panel
admin (*Marketplace → Solicitudes*) con revisión, aprobar/rechazar/pedir
documentos/suspender/bloquear — nonce por operario (no compartido, corrige
R4), transición siempre revalidada en `CLMK_Estados`, nunca confiando en el
valor recibido. Notificaciones por correo.

**Fase 3 — Habilidades y perfil público.** `[clmk_directorio_operarios]`
(filtra en servidor, nunca en el cliente — corrige R6) y
`[clmk_perfil_operario]`. Solo campos públicos explícitos
(`CLMK_Perfil_Publico`), nunca la fila completa.

**Fase 4 — Disponibilidad.** `CLMK_Disponibilidad`: ventanas semanales +
bloqueos + reservas activas, con buffer de desplazamiento configurable.
`filtrar_disponibles()` resuelve un lote de operarios candidatos en 3
consultas fijas (nunca una por operario). Gestión desde el panel admin.

**Fase 5 — Selector en el carrito.** Aparece solo en productos
`_clsr_enabled=yes` con habilidades asignadas; "Cualquier operario
disponible" es la opción por defecto. Confirmación atómica del operario al
crear el pedido (`GET_LOCK` por operario+fecha, mismo patrón que el *claim*
de `cl-servicios-reserva`) — si alguien más lo tomó entre la selección y el
pago, la reserva se crea sin operario para reasignación manual, nunca se
pierde ni se dobla-reserva.

**0.10.0 — Asignación interna (reemplaza la elección del cliente).** El
selector ya no se muestra: la ficha de todo servicio con reserva dice
"Nosotros asignamos a tu operario" y cualquier `clmk_operario_id` enviado a
mano se ignora. La reserva llega sin operario y el equipo lo asigna desde el
recuadro **Operario del servicio** del pedido (se guarda con *Actualizar*),
con la lista **Control SAS → Servicios por asignar** como bandeja de
pendientes, o desde ControlApp con `POST /clmk/v1/reservas/{id}/operario`
(`{operario_id, forzar?}`; `GET /clmk/v1/reservas?sin_operario=1` para la
bandeja). `CLMK_Reservas::asignar_operario()` revalida estado de la reserva,
operario aprobado+activo y disponibilidad (con el mismo `GET_LOCK`), deja nota
interna en el pedido, sincroniza `_clmk_operario_id` del ítem, audita y avisa
por correo al operario asignado (y al anterior si se reasigna). Para volver a
dejar elegir al cliente: `add_filter('clmk_cliente_elige_operario', '__return_true');`.
Probado en el Docker local (2026-10-12): rechazo por disponibilidad, asignación
forzada con nota en el pedido, quitar/asignar por REST (200/409/400).

**0.13.0 — Servicio terminado (saldo de anticipos).**
- `CLMK_Reservas::cambiar_estado()` dispara `do_action('clmk_reserva_completada', $reserva)` la primera vez
  que una reserva pasa a completada. Lo usa `controlapp-factus-pay` para cobrar el saldo de los servicios con
  anticipo (ver `docs/saldos-servicio.md`).
- El recuadro **Operario del servicio** del pedido tiene "Marcar el servicio como terminado" para reservas
  confirmadas o en curso (confirmada -> en curso -> completada, con la validación de siempre), por si el
  operario no lo marca desde su panel.
- `GET /clmk/v1/reservas?order_id=` filtra por pedido (ControlApp comprueba así que el servicio terminó).

**0.12.0 — Formulario en HTML + gestión desde ControlApp.**
- `CLMK_Formulario_Web` (admin-ajax `clmk_formulario_registro` y `clmk_formulario_mensaje`) alimenta el formulario
  HTML de `docs/formularios-web/trabaja-con-nosotros.html`: nonce vigente aunque la página esté en caché, y
  habilidades y zonas con los ids del sitio. El envío sigue en `CLMK_Registro::procesar_registro`.
- `POST /clmk/v1/postulaciones/{id}/revision` (`{revisada, por}`, user meta `clmk_revision_controlapp`) y
  `DELETE /clmk/v1/postulaciones/{id}?por=` (`CLMK_Operario_Repo::eliminar`: usuario, CPT, fila y documentos;
  devuelve los ids de Drive). Se niega (409) si la persona tiene reservas o si la cuenta es de un administrador.
- `GET /clmk/v1/postulaciones` acepta `revision=pendientes|revisadas` y devuelve `revisada`, `revisada_en` y
  `revisada_por`.

**0.11.1 — Estilos propios del formulario.** `[clmk_registro_operario]` y `[clmk_estado_operario]` imprimen
su CSS (una vez por página, todo bajo `.clmk-registro`): tarjeta, campos, opciones de habilidades/zonas y botón.
Ya no dependen del `<style>` pegado en Elementor ni de poner `clmk-page-wrap` en el contenedor; si la página
ya trae esa clase, la tarjeta no se duplica.

**0.11.0 — Solo postulación + documentos en Drive.**
- El directorio y los perfiles públicos quedan ocultos (`CLMK_Directorio::publico()`, filtro
  `clmk_directorio_publico`). Las rutas públicas de operarios responden 404 mientras ni el directorio ni la
  elección de operario estén activos.
- La postulación tiene un campo opcional "Tu foto" (tipo de documento `foto`, solo JPG/PNG). La foto del panel
  también se guarda así, ya no como imagen destacada pública.
- Con el plugin puente `controlapp-archivos-drive` activo, `CLMK_Documentos::guardar()` sube a Drive. Guarda
  `ruta_relativa = drive:{id}`, o `drive-pendiente:{trabajo}` mientras está en cola.
  - `stream_archivo()` redirige a Drive y `eliminar()` no borra lo que está en Drive.
  - `documento_subido_a_drive()` completa los que estaban en cola (gancho `controlapp_drive_subido`).
- `GET /clmk/v1/postulaciones` (clave Woo) devuelve contacto, cédula enmascarada (últimos 4), habilidades, zonas,
  estado y documentos para la pantalla "Solicitudes de la web" de ControlApp.
- Ver `docs/solicitudes-web-drive.md`.

**Fase 6 — Panel del operario** en WooCommerce *My Account* (`Mi perfil de
operario`): foto/bio/habilidades/zonas, documentos (reemplazables en
cualquier momento), disponibilidad/bloqueos (mismo motor de Fase 4, acciones
que validan propiedad en vez de capability de revisor), próximos servicios
con botones "Iniciar"/"Marcar como completado", historial.

**Fase 7 — Calificaciones y ranking.** Solo una reserva `completada` genera
derecho a calificar, solo el cliente dueño de esa reserva. Moderación
reactiva (`Marketplace → Calificaciones`: ocultar/publicar). Ranking por
media bayesiana (`CLMK_Stats`) — un operario con 1 calificación de 5.0 no
supera a uno con 200 servicios y 4.9. Directorio ordena por `score_cache`
(reflejado en post meta `clmk_score`), reservando 2 cupos en la primera
página para operarios recién aprobados.

**Fase 8 — Pagos con Nequi.** Gateway `clmk_nequi` (Pago con notificación
push). ⚠️ **Límite honesto**: no hubo acceso a credenciales de sandbox ni a
la documentación completa de Nequi Conecta al escribir esto — los endpoints
exactos, nombres de campos del payload y esquema de firma del webhook están
marcados `TODO` y son filtrables (`clmk_nequi_path_*`, `clmk_nequi_payload_*`,
`clmk_nequi_webhook_header`) precisamente para no tener que reescribir el
gateway cuando se confirmen contra la documentación real. Lo que SÍ es
correcto independientemente de ese detalle: el webhook nunca es la fuente de
verdad — siempre se re-verifica contra `consultar_estado()` (getstatus)
antes de tocar el pedido; falla cerrado si no hay secreto configurado;
idempotente por `transactionId`.

**Fase 9 — API `clmk/v1`** completa: operarios, habilidades, disponibilidad,
reservas, calificaciones, documentos (listado + descarga). Rutas públicas
devuelven los mismos campos que ya expone el directorio; rutas de escritura
o con datos sensibles exigen el mismo esquema de clave REST de WooCommerce
(`ck_`/`cs_`) que ya usa `cl-servicios-reserva` — ControlApp ya envía esa
credencial en `wooFetch.ts`, no se introduce un tipo nuevo. Tabla completa
de rutas en `docs/marketplace-operarios.md`.

⚠️ **Nota de confianza a revisar**: `GET /clmk/v1/operarios/{id}/documentos`
y `/documentos/{id}/descargar` aceptan cualquier clave REST de WooCommerce
con `manage_woocommerce`, no solo una clave dedicada a ControlApp. Es el
mismo modelo de confianza que ya usa `cl-servicios-reserva`, pero conviene
que las claves con ese permiso se limiten a integraciones de confianza
explícitas antes de ir a producción.

## Verificado con pruebas reales (Docker local, 2026-09-14)

Antes de esto, todo lo dicho en este documento era auditoría estática (balance de llaves, lectura
de código). Se levantó un WordPress+WooCommerce real en Docker, se activaron los 4 plugins y se
ejecutó el flujo real. Esto encontró y corrigió **tres bugs reales** que la revisión estática no
detectó:

1. **Menú duplicado**: el CPT `clmk_operario` creaba su propio top-level "Marketplace" además del
   menú agrupado "Control SAS" (por `show_in_menu => true`). Corregido a
   `show_in_menu => CONTROL_SAS_MENU_SLUG`.
2. **Operarios recién aprobados invisibles**: el directorio y la API REST ordenan por
   `clmk_score` (postmeta) usando `meta_key` en `WP_Query`, que en WordPress filtra
   implícitamente a *solo* los posts que ya tienen ese meta. Un operario recién aprobado no lo
   tenía, así que desaparecía de la API y de la página 2+ del directorio (solo sobrevivía por el
   cupo reservado para "nuevos" en la página 1, un parche que no cubría el resto de los casos).
   Corregido inicializando `CLMK_Stats::recalcular()` en el momento de aprobar.
3. **Bug de lógica en disponibilidad "de día completo"**: pedir disponibilidad sin una hora
   específica (`hora_inicio`/`hora_fin` en `null`) exigía que el operario estuviera libre las
   **24 horas completas** para contar como disponible — nadie cumple eso, así que
   `GET /clmk/v1/productos/{id}/operarios-disponibles` y el rango de
   `/operarios/{id}/disponibilidad` siempre devolvían vacío. Corregido: ahora evalúa cada ventana
   declarada por separado y basta con que una esté libre.

Confirmado además con el mismo entorno: registro público con archivos reales (nombres aleatorios,
cifrado del documento, 403 al acceder al archivo directo por HTTP), aprobación admin con
sincronización correcta del `post_status`, aparición en el directorio público y en `clmk/v1`,
disponibilidad por rango de fechas, y **cero errores/warnings de PHP** (`WP_DEBUG_LOG`) en toda la
sesión de pruebas. Detalle completo de cómo levantar este mismo entorno:
`docker/wordpress-local/README.md` en la raíz del repo.

Pendiente de probar igual de a fondo: el flujo completo de checkout de WooCommerce con el
selector de operario (creación de la reserva al pagar), el gateway Nequi (sin credenciales reales,
ver Fase 8 abajo) y el webhook de pagos.

## Pendiente

- **Fase 10 (pruebas)**: ver checklist de verificación más abajo. No se pudo
  ejecutar contra un WordPress real desde este entorno (sin PHP CLI, sin
  sitio en vivo) — todo lo hecho aquí es auditoría estática (balance de
  llaves/paréntesis en los 29 archivos, barrido de `$wpdb` sin `prepare()`,
  de nonces/capabilities por handler, de escapes de salida).
- Página real donde vivan `[clmk_calificar]` (por defecto
  `/calificar-operario/`) y, si se desea, `[clmk_registro_operario]` /
  `[clmk_directorio_operarios]` / `[clmk_estado_operario]` — el plugin no
  crea esas páginas de WordPress por sí mismo.
- Credenciales reales de Nequi Negocios (sandbox primero) y confirmación de
  los `TODO` en `includes/gateways/class-nequi-client.php`.
- Pantalla de ajustes para los pesos del ranking (`CLMK_Stats::pesos()`, hoy
  editable solo vía `update_option('clmk_ranking_pesos', [...])` — funcional
  pero sin UI, deliberado para no sobre-construir antes de tener datos
  reales que rankear).
- Revisión legal de la política de tratamiento de datos y, si aplica,
  registro ante la SIC (Ley 1581 de 2012) — no es una decisión técnica.

## Verificación pendiente sobre el WordPress real

No se pudo auditar el sitio en vivo desde este repo. Antes de desplegar:

- Confirmar que estos archivos corren como plugins reales (no como snippets
  vía un plugin de tipo *Code Snippets*) — determina si
  `register_activation_hook` llega a dispararse alguna vez (mitigado en todo
  caso por el patrón de migración por versión de opción en `admin_init`).
- Apache vs nginx: `.htaccess` no lo lee nginx. Si el hosting usa nginx, la
  regla de bloqueo del directorio privado debe añadirse en la configuración
  del servidor.
- Versión de PHP: el código evita sintaxis 7.4+/8.0+ (sin *arrow functions*,
  sin `match`) a propósito, pero no se pudo correr contra un intérprete real
  (`php -v` no existe en este entorno).
- Confirmar que existe *staging* y backup antes de aplicar la migración de
  `cl-servicios-reserva` (crea una tabla nueva y hace un *backfill* de
  pedidos recientes).
- Después de desplegar: `curl` directo a un archivo dentro de
  `wp-content/clmk-private/` debe devolver 403, no el archivo.

## Checklist de QA (Fase 10) — a ejecutar contra el sitio real

**Funcional, de punta a punta:**
1. Registro público → llega el correo "recibimos tu solicitud" → aparece en
   *Marketplace → Solicitudes* con estado "Pendiente".
2. Admin pide documentos ("Requiere documentos") → el operario ve el motivo
   en `[clmk_estado_operario]`, reenvía → vuelve a "En revisión" solo.
3. Admin aprueba → el operario recibe el correo → su perfil aparece en
   `[clmk_directorio_operarios]` (antes de aprobar NO debe aparecer).
4. Filtrar el directorio por una habilidad que el operario NO tiene → no
   debe aparecer. Filtrar por la que sí tiene → debe aparecer.
5. En un producto `_clsr_enabled=yes` con esa habilidad asignada: el
   selector de operario carga al elegir fecha+turno; "Cualquier operario
   disponible" es la opción marcada por defecto.
6. Completar la compra eligiendo un operario específico → revisar en
   *Marketplace → Solicitudes → [operario] → Próximos servicios* (o
   `wp_clmk_reserva`) que quedó la reserva con ese `operario_id`.
7. Desde el panel del operario: "Iniciar servicio" → "Marcar como
   completado" → el cliente recibe el correo de solicitud de calificación.
8. El cliente califica desde `[clmk_calificar]?reserva_id=X` → aparece en
   `Marketplace → Calificaciones` y en el perfil público del operario.
   Intentar calificar la misma reserva otra vez debe fallar. Intentar
   calificar una reserva ajena (id de otro cliente) debe fallar. Intentar
   calificar una reserva que no está `completada` debe fallar.
9. Comprar el MISMO producto **sin** elegir operario (dejando "Cualquier
   operario disponible") → debe funcionar exactamente igual que antes de
   instalar este plugin, CTA de WhatsApp incluido. Es la prueba de
   regresión más importante.

**Seguridad:**
10. `curl` sin sesión a la URL de un documento privado (`wp-content/clmk-private/...`)
    → 403.
11. Como operario A, intentar borrar un bloqueo de operario B (adivinando su
    `bloqueo_id`) → debe fallar silenciosamente (0 filas afectadas).
12. Editar el HTML del formulario de checkout para mandar un `operario_id`
    de un operario suspendido/bloqueado → el pedido debe crearse sin ese
    operario (o la validación de add-to-cart debe rechazarlo si aplica).
13. Subir un `.php` renombrado a `.jpg` como documento → rechazado por la
    verificación de firma de bytes, no solo por la extensión.
14. Aprobar/rechazar un operario reutilizando la URL de una acción anterior
    (nonce ya usado) → debe fallar (nonce de un solo uso, y además
    revalidación de la transición contra el estado actual).
15. Llamar a cualquier ruta `clmk/v1` marcada `auth` sin cabecera
    `Authorization` → 401. Con una clave `ck_`/`cs_` inválida → 401.

**Rendimiento** (con datos sembrados: cientos de operarios, miles de
reservas):
16. `GET /clmk/v1/productos/{id}/operarios-disponibles` y el selector del
    carrito deben responder rápido — confirmar con `EXPLAIN` que las
    consultas de `CLMK_Disponibilidad` usan los índices
    `operario_dia`/`operario_rango`/`operario_fecha`, no *table scans*.
17. Confirmar que `count_active_order_bookings()` en `cl-servicios-reserva`
    ya no aparece en el *slow query log* (era el problema original, R1).

**Regresión** (plugins vecinos, sin tocar):
18. El plugin de Conjuntos + Crédito Mensual sigue funcionando igual
    (registro, aprobación, crédito mensual, `clx-order-pdf`).
