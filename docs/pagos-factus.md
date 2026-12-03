# Pagos automaticos con Factus Pay

Estado (2026-09-26): **implementado en codigo (fases 1 a 5), sin probar contra
el sandbox real de Factus ni en una tienda WordPress real.** Falta la fase 0
(validar el comportamiento real de Factus, lista mas abajo) y la salida a
produccion (fase 6, checklist al final).

## Que es esto

Un cobro (`PagoCobro` en Prisma) es un QR de Factus Pay que el comprador
escanea. El backend decide si esta pagado **siempre** consultando
`GET /v1/collections/:reference_code`. Desde 2026-10-14 el webhook de Factus
avisa en segundos cuando un recaudo queda pagado y dispara esa consulta (ver
"Webhook" mas abajo); el worker y la conciliacion siguen como respaldo:

| Pieza | Archivo | Rol |
|---|---|---|
| Cliente HTTP | `src/services/pagos/FactusPayClient.ts` | login (un solo token activo por usuario: lock + cache), crear/consultar/listar |
| Nucleo | `.../PagoService.ts` | unico lugar que decide cuando un cobro pasa a `PAGADO`; duplicados, huerfanos, reintentos |
| Webhook | `.../FactusWebhookService.ts`, `controller/FactusWebhookController.ts` | recibe el aviso de Factus, lo guarda en `PagoWebhookFactus` y dispara la verificacion por API |
| Worker | `.../PagoReconciler.ts` | revisa cobros pendientes (backoff en `backoff.ts`), retoma avisos del webhook sin procesar y corre la conciliacion periodica |
| Canal app | `CommerceLifecycleService` (`crearPago`, `confirmarPagoSistema`, ...) | pedidos de ControlApp |
| Canal tienda | `.../PagoWooService.ts` + `plugins-woocommerce/controlapp-factus-pay/` | ordenes de WooCommerce |
| Panel | `.../PagoAdminService.ts`, `PagoConciliacionService.ts`, `lib/pages/pagos_admin_page.dart` | historial, decisiones, conciliacion, reporte |
| Cableado | `.../wiring.ts` | registra los callbacks de cada canal en `PagoService` |

## Flujo (ControlApp)

1. El checkout crea el pedido con `metodoPago: "factus"` (sin comprobante).
2. El detalle del pedido pide el cobro (`POST /commerce/pedidos/:id/pago`,
   idempotente: devuelve el vigente) y muestra el QR. El monto lo fija el
   servidor (`pagarAhora` si es mayor que 0, si no `total`).
3. Al pagar, Factus manda el webhook y el backend consulta el recaudo en ese
   momento. Respaldo: el worker consulta a Factus segun el modo (ver "Modo de
   confirmacion") y "Ya pague" fuerza una consulta (`POST .../pago/verificar`,
   1 cada 5 s por pedido; si ya esta pagado responde sin llamar a Factus). El QR
   vale lo que diga Factus (`qr_expires_at`, por defecto 24 h): mientras este
   vigente, pedir el cobro devuelve el mismo, asi que hay un solo QR vivo por
   pedido. La app tambien muestra la llave Bre-B para pagar copiandola.
   Cancelar un pedido que espera pago consulta antes a Factus: si ya lo
   pagaron, se confirma en vez de cancelar.
4. Si Factus dice `paid`, el monto coincide con el cobro **y** con lo que debe
   el pedido, **una sola transaccion** cierra el cobro, mueve el pedido a
   `PAGADO` (historial con actor `factus`) y deja marcados los avisos pendientes
   (`pendienteSincronizarWoo`). Despues: notificacion al cliente (una sola vez,
   `clienteNotificadoEn`) y reflejar el pago en WooCommerce (`processing` +
   `set_paid` + `transaction_id`). Si eso falla, o si el proceso se cae antes de
   correrlo, la marca sigue puesta y el worker lo reintenta cada minuto.

## Flujo (tienda web)

El plugin `controlapp-factus-pay` (ver su README) le pide el cobro al backend
(`/commerce/pagos/woo/cobros`, firmado con HMAC + timestamp + nonce), que relee
la orden en WooCommerce y cobra **su** total. El plugin nunca habla con Factus
ni marca ordenes como pagadas.

Desde la version 1.1.0 (2026-10-15):

- "Continuar al pago" lleva a la **pagina de pago del pedido** (no a "pedido
  recibido") con QR, llave Bre-B para copiar, monto y vigencia; al quedar pagada
  (aviso de Factus -> consulta a la API -> REST de Woo) la pagina lleva sola a
  "pedido recibido". La pagina solo lee la orden local de WordPress.
- WooCommerce ya no cancela sola una orden con QR vigente (su "Mantener
  inventario" es de 60 min y el QR vale 24 h); vencido, pregunta al backend
  antes. Si el cliente cancela desde "Mi cuenta", se consulta a Factus antes.
- El backend expone `brebKey` y `creadoEn` al plugin, y las rutas del plugin
  tienen su propio limite (no el global por IP, porque todo llega desde la IP
  del servidor de la tienda): 900 / 15 min por IP antes de la firma, 10 cobros
  / 10 min por orden y 1 verificacion / 5 s por cobro.
- **Anticipos** (decision del 2026-10-15): si la orden tiene servicios de
  cl-servicios-reserva con "Pago: Anticipo", se cobra `_clsr_pay_now`; si no,
  el total (`montoACobrarWoo` en `PagoWooService`). Pagado el anticipo, la
  orden queda `processing` y la nota dice el saldo pendiente. El saldo se cobra
  al terminar el servicio (canal `SALDO_SERVICIO`, referencias `SA-`) y bloquea
  nuevos pedidos mientras no se pague: ver `docs/saldos-servicio.md`.
- Probado en local contra el sandbox: QR + llave en la pagina de pago, aviso
  simulado -> confirmado en 0,7 s por API -> orden `processing` con
  `transaction_id` -> la pagina paso sola a "pedido recibido". Igual con un
  servicio con anticipo (cobro de $36.000 sobre $71.000, saldo en la nota).

## Casos limite

| Caso | Resultado |
|---|---|
| Dos cobros del mismo pedido se pagan | el 2do queda `PAGADO_DUPLICADO` + alerta (candado `pg_advisory_xact_lock` por pedido/orden) |
| Pago llega con el pedido `CANCELADO` / orden cancelada | `PAGADO_HUERFANO` + alerta; nunca se reactiva solo |
| Monto de Factus distinto al esperado | `DISCREPANCIA` + alerta, no confirma |
| Cobro de la app por un monto distinto al que debe el pedido | `PAGADO_HUERFANO` + alerta |
| Worker, "Ya pague" y webhook consultan el mismo cobro a la vez | toda escritura es condicional: una respuesta vieja ("ready", error) nunca pisa un `PAGADO`; los avisos los corre solo quien confirmo |
| Falla la BD al confirmar | la transaccion revierte, el worker reintenta |
| Falla WooCommerce despues de confirmar | pago y pedido quedan bien; se reintenta la sincronizacion |
| QR vencido (24 h, o lo que diga Factus) / fallido | la UI ofrece "Generar codigo nuevo" (otra referencia) solo entonces; el viejo se cierra en la conciliacion una hora despues de vencer, tras una ultima consulta |
| Cancelar un pedido con QR vivo | se consulta a Factus primero: si ya pagaron, el pago se confirma y la cancelacion se rechaza (409) |
| Factus caido / monto fuera de 1.000–12.100.000 COP | 503 / 422 con mensaje; el checkout ofrece pago manual (comprobante + OCR) |

Los cobros en `PAGADO_HUERFANO`, `PAGADO_DUPLICADO` o `DISCREPANCIA` aparecen
en **Pagos > Por revisar** (gerente / jefe). "Se devolvio el dinero" / "Se
resolvio de otra forma" solo dejan constancia (`DEVUELTO` / `RESUELTO` +
evento `ACCION_MANUAL` con quien y por que): **no mueven dinero ni reactivan
pedidos**, eso se hace por fuera.

## API

Requiere JWT, rol gerente o jefe_operaciones y permiso `comercio.pedidos.*`:

- `GET /commerce/pagos` filtros `canal, estado, requierenAccion=true, desde, hasta, q, pagina, porPagina`
- `GET /commerce/pagos/conteo` · `GET /commerce/pagos/:id` (con eventos, avisos
  del webhook, origen de la confirmacion y pagador recortado)
- `GET /commerce/pagos/salud` (modo de confirmacion, ultimo aviso, pagos sin aviso)
- `POST /commerce/pagos/:id/verificar` ("Verificar con Factus": consulta la API
  ahora, 1 cada 10 s por cobro; nunca marca pagado sin que Factus lo confirme)
- `POST /commerce/pagos/:id/resolver` `{accion: DEVUELTO|RESUELTO, motivo}`
- `GET /commerce/pagos/reportes/recaudo?desde&hasta&agrupar=dia|canal` (solo cobros `PAGADO`; **sin pantalla en la app todavia**)
- `GET|POST /commerce/pagos/conciliacion` (ultimo reporte / correr ahora)

Residente / administrador / gerente / jefe sobre SU pedido:
`POST|GET /commerce/pedidos/:id/pago`, `POST /commerce/pedidos/:id/pago/verificar`.

Plugin de la tienda (HMAC, sin JWT): `POST /commerce/pagos/woo/cobros`,
`GET /commerce/pagos/woo/cobros/:ref`, `POST .../:ref/verificar`.

Factus (llave en el query string, sin JWT): `POST /commerce/webhooks/factus-pay?key=...`.

## Webhook

Doc. oficial: https://pay-developers.factus.com.co/webhooks/ (leida 2026-10-14).

- Factus solo avisa el evento **pagado** (`status: "paid"`), una URL por
  compania, POST JSON con `data.reference_code`, `amount`, `qr_expires_at`,
  `payer` (opcional) y `qr`. 2xx = entregado; cualquier otra cosa o mas de
  10 s = reintenta: +1 min, +5, +15, +1 h, +3 h (6 intentos, ~4 h 20 min).
- **Seguridad:** Factus solo manda una llave fija en `?key=` (sin firma del
  cuerpo, sin timestamp, sin id de evento). Por eso el aviso **nunca confirma
  nada**: se guarda en la bandeja `PagoWebhookFactus`, se responde 200 y despues
  se consulta el recaudo en la API (la misma verificacion de siempre). Un aviso
  falso, alterado o repetido a lo sumo provoca una consulta.
- Se responde 2xx solo si el aviso quedo guardado; si la base de datos falla,
  5xx y Factus reintenta. La llave se compara en tiempo constante (SHA-256) y
  nunca se escribe en el log (tampoco la URL, que la lleva).
- Si la API no confirma el pago se reconsulta a los 30 s, 2 min y 10 min; despues
  queda `NO_CONFIRMADO_POR_API` con alerta (puede ser una llave filtrada).
- Referencia desconocida: con otro prefijo o en sandbox solo queda constancia;
  con `CA-`/`WC-` en produccion se pregunta a la API y, si esta pagada, alerta
  ("pago recibido sin cobro").
- Llaves invalidas: 401 (Factus reintenta); mas de 20 en 15 min desde la misma IP,
  429; a las 10, alerta. El path no entra en el limite global por IP.
- Del pagador se guardan nombre, tipo de documento y los ultimos 4 caracteres.
- `PagoCobro` guarda `origenConfirmacion` (WEBHOOK, USUARIO, WORKER,
  CONCILIACION, ADMIN), `webhooksRecibidos`, `webhookPrimeroEn`,
  `ultimaVerificacionEn/Origen`, `qrExpiraEn` y `brebKey`; la bitacora del cobro
  tiene un evento `WEBHOOK_RECIBIDO` por entrega.

**Configurar:** generar una llave larga y aleatoria, ponerla en
`FACTUS_PAY_WEBHOOK_KEY` y en el panel de Factus (seccion Webhook) con la URL
`https://<api>/commerce/webhooks/factus-pay`. Factus exige HTTPS publico: para
probar en local hace falta un tunel, y la cuenta sandbox tiene **una sola URL**
para todos los entornos. **Rotar:** nueva en `FACTUS_PAY_WEBHOOK_KEY`, vieja en
`FACTUS_PAY_WEBHOOK_KEY_ANTERIOR`, cambiarla en el panel y luego borrar la
anterior.

## Modo de confirmacion

`PAGOS_MODO_CONFIRMACION` (por defecto `polling`):

- `polling`: el worker consulta cada cobro pendiente seguido (10 s los primeros
  5 min, 30 s hasta 30 min, 5 min hasta 24 h, 1 h hasta 7 dias: ~500 consultas
  por cobro que nadie paga). El webhook igual adelanta la confirmacion.
- `webhook`: el webhook es la via principal y el worker solo hace 4 consultas de
  respaldo por cobro: a los 15 min, 1 h, 6 h y 15 min despues de vencer el QR;
  luego lo abandona (la conciliacion y el propio webhook siguen cubriendo un
  pago tardio).
- **Modo degradado automatico:** cada 5 min `SaludPagosService` cuenta los pagos
  de las ultimas 24 h que se confirmaron por otra via sin que llegara ningun
  aviso del webhook en 15 min. Si hay alguno (o falta la llave), se trabaja en
  `polling`, se adelantan las consultas que habian quedado lejos y se avisa a
  gerentes y jefes (una vez al dia). Se vuelve solo al modo webhook cuando esos
  pagos salen de la ventana de 24 h. Todo se deduce de la base de datos: varias
  instancias llegan a la misma conclusion.
- Pasar a `webhook` solo despues de ver en **Pagos** (tarjeta de salud) que los
  pagos llegan con aviso durante un par de semanas. Volver atras es cambiar la
  variable.

## Panel (Pagos)

- Tarjeta de salud arriba de la lista: modo, ultimo aviso de Factus, pagos de
  7 dias (cuantos por aviso), pagos sin aviso en 24 h, avisos en proceso.
- En el detalle de un cobro: "Confirmacion" (cuando se pago, que disparo la
  consulta que lo confirmo, avisos recibidos con su resultado, ultima consulta,
  vencimiento del QR, pagador con los ultimos 4 del documento) y el boton
  **Verificar con Factus** para cobros pendientes o cerrados sin pago. La
  bitacora dice quien disparo cada consulta.

## Conciliacion

Diaria (`PAGOS_CONCILIACION_HORAS`, 0 la apaga) o manual: recorre el listado de
Factus con `status=paid` (hasta `PAGOS_CONCILIACION_MAX_PAGINAS`) y detecta
recaudos pagados sin cobro local (solo los de prefijo `CA-`/`WC-`), cobros
locales abandonados/fallidos que Factus si cobro (los reabre y verifica),
montos distintos, cobros locales pagados que Factus no lista y sincronizaciones
con la tienda pendientes hace mas de 1 hora. Lo que no se corrige solo genera
una notificacion a gerentes y jefes. **No hay filtro por fecha ni orden
documentado**, por eso recorre todo hasta el tope.

- Sin `FACTUS_PAY_*` configurado no arrancan ni el worker ni la conciliacion
  (un solo aviso en el log al iniciar).
- Si una corrida falla, el log dice el motivo (`message`, `status`,
  `upstreamStatus`) y no se reintenta hasta 6 h despues (antes era cada 30 min:
  48 errores iguales al dia). Al recuperarse lo dice una vez.
- En el **sandbox** (`FACTUS_PAY_BASE_URL` con "sandbox") no se reporta
  `SIN_COBRO_LOCAL`: la cuenta de pruebas la comparten todos los entornos, y los
  pagos de prueba hechos en local no existen en la base de produccion (y al
  reves). En la cuenta real si se reporta.
- 2026-10-13: el sandbox lista bien (`data[]` + `meta.current_page/last_page`,
  15 por pagina) con las credenciales locales; tenia 2 pagos de prueba `CA-`
  de septiembre.

Ademas (desde 2026-10-14), en cada corrida:

- **Doble verificacion de pagados recientes:** los cobros `PAGADO` de los
  ultimos 3 dias se confirman de nuevo con Factus uno por uno (hasta 200). Si
  Factus no los da por pagados, anomalia `PAGADO_LOCAL_NO_EN_FACTUS` con alerta.
  No depende de recorrer todo el listado, que con el tiempo pasa del tope.
- **Cierre de vencidos:** los cobros pendientes con el QR vencido hace mas de 1 h
  (o creados hace mas de 25 h si Factus no informo el vencimiento) se consultan
  una ultima vez: si Factus los cobro, se confirman; si no, quedan `ABANDONADO`.
- El reporte trae `verificadosRecientes` y `cerradosPorVencimiento`.

## Variables de entorno

Ver `contorlapp_backend/.env.example`. Sin `FACTUS_PAY_*` el metodo responde 503;
sin `CONTROLAPP_PAGOS_SECRET` las rutas del plugin responden 503.

## Lo que se valido contra la documentacion oficial (2026-09-25)

Fuente: https://pay-developers.factus.com.co/ y su coleccion de Postman.

- `POST {base}/auth` `{email,password}` -> `{token}`; un solo token activo por
  usuario (cada login revoca el anterior); sin expiracion documentada.
- `POST /v1/collections` `{reference_code (<=100, unico por empresa), amount}`;
  idempotente por `reference_code` (201 nuevo / 200 existente). Monto COP
  10.000–12.000.000 en 2026-09-25; la doc del 2026-10-14 dice 1.000–12.100.000
  (es lo que usa hoy el codigo, configurable con `FACTUS_PAY_MONTO_MIN_COP/MAX_COP`).
- Estados: `started`, `ready`, `paid`; el listado admite ademas `failed`/`rejected`.
- `GET /v1/collections/:reference_code` trae el QR; `GET /v1/collections`
  (15 por pagina, sin QR).
- La coleccion de Postman manda `X-Factus-Access-Key` en `/auth` (no
  documentado en el sitio): `FACTUS_PAY_ACCESS_KEY`, opcional.

## Pendiente de validar en el sandbox real (fase 0)

Nada de esto lo confirma la documentacion publica. Probar con la cuenta de
sandbox y preguntar por escrito a Factus antes de produccion; marcar con fecha:

- [ ] Cuanto tarda un cobro en pasar de `started` a `ready`.
- [ ] A que estado pasa un cobro vencido / "tiempo agotado" del simulador.
- [x] Intento rechazado (2026-10-15, simulador "Saldo insuficiente"): el
      simulador responde "Error al simular el intento de pago en Mono" y el
      recaudo sigue `ready` (se puede volver a pagar el mismo QR). Factus no
      manda aviso de fallos; nuestro estado `FALLIDO` solo llega si la API
      reporta `failed`/`rejected`.
- [ ] Si existe alguna forma de anular un cobro.
- [x] Si `paid` es final: si, el FAQ dice que no hay reversos, devoluciones ni
      disputas (2026-10-14). Devolver dinero es manual y fuera de Factus.
- [ ] Si una empresa puede tener mas de un usuario/token (si si, el plugin
      podria usar el suyo; hoy todo pasa por el backend por esta razon).
- [ ] Que es `X-Factus-Access-Key` y si es obligatoria.
- [ ] Limites de rate reales (mas alla del 429).
- [ ] Orden del listado y si admite filtro por fecha (la conciliacion lo agradeceria).
- [ ] Si el QR lo pagan Nequi, Bre-B y bancos, comisiones y plazo de dispersion.
- [x] Webhooks: existen (solo evento pagado, llave en el query string, sin
      firma) e integrados el 2026-10-14. Probado en local con el sandbox y un
      tunel: el aviso llego ~20 s despues de pagar y confirmo el pago en 0,7 s.
      Factus confirmo por WhatsApp (2026-10-14) que solo se puede registrar
      un webhook por compania y que solo notifican el estado del recaudo.
- [ ] **Factus Pay todavia no esta en produccion** (dicho por Factus por
      WhatsApp, 2026-10-14): solo existe el sandbox. Avisan cuando salgan;
      hasta entonces no hay credenciales ni panel de produccion.
- [ ] Montos: la doc ahora dice 1.000 - 12.100.000 COP y el codigo (backend y
      plugin) ya los usa. Confirmar que aplican en produccion; si Factus
      rechaza un monto, responde 422 y el cliente ve el error.
- [ ] QR: el FAQ dice que vence a las 24 h (parametro `expiration` opcional, no
      aparece en "Crear"; no se usa). Confirmar si `GET` devuelve
      `qr_expires_at` y que no se pueda pagar despues de vencer (de eso dependen
      el cierre de vencidos y la ultima consulta de respaldo).
- [ ] La tabla de reintentos del webhook suma ~4 h 20 min pero la doc tambien
      dice "~22 horas": cual vale.
- [ ] Si `qr` en el listado/detalle llega como `data:image/png;base64,...` o
      base64 crudo (ambos se aceptan).

## Checklist de salida a produccion (fase 6)

1. Pasar las pruebas del sandbox: pagar, saldo insuficiente, error de cuenta,
   tiempo agotado; en app (web y movil) y en la tienda (checkout clasico y de
   bloques, abandono, cancelar y luego pagar).
2. Usuario de Factus dedicado solo al backend; credenciales en Railway
   (`FACTUS_PAY_*`) y `CONTROLAPP_PAGOS_SECRET` (largo, aleatorio) en backend y
   `wp-config.php`. Aplicar migraciones (`prisma migrate deploy` ya corre en `npm start`).
3. Subir a WordPress la carpeta completa `plugins-woocommerce/controlapp-factus-pay`
   (1.1.0) y `cl-servicios-reserva/code.php` (no pide comprobante por WhatsApp
   con pasarelas reales), y activar el metodo en WooCommerce > Ajustes > Pagos.
   Si el filtro de logs de Hostinger/Railway guarda URLs completas, la llave del
   webhook (`?key=`) queda ahi: Factus recomienda no exponer esos logs.
4. Piloto con un conjunto y `PAGOS_CONTINGENCIA_MANUAL=true` (el pago manual
   sigue disponible).
5. Vigilar **Pagos > Por revisar** y la conciliacion los primeros dias.
6. Tras varias semanas sin incidencias, ocultar el pago manual del checkout
   (el codigo del comprobante/OCR se conserva).

## Operacion

- **Factus caido:** el checkout ofrece pago manual; los cobros ya creados se
  siguen verificando al volver (backoff hasta 7 dias + conciliacion).
- **Apagar el worker:** `PAGOS_WORKER_ENABLED=false`.
- **Rotar la contrasena de Factus:** cambiarla en Factus y en
  `FACTUS_PAY_PASSWORD`; el siguiente 401 hace que el backend se reautentique
  solo (no hace falta reiniciar). Ojo: si alguien inicia sesion a mano con ese
  usuario (Postman), revoca el token del backend; el siguiente request lo recupera.
- **Rotar `CONTROLAPP_PAGOS_SECRET`:** cambiarlo en backend y `wp-config.php` a la vez.
- **Varias replicas del backend:** el reclamo de cobros es atomico y el login
  usa un lock en Redis; sin Redis, el lock es solo local (una instancia).
