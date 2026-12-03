# Saldo de servicios pagados con anticipo y mora

Estado (2026-10-15): implementado y probado en local (WordPress de Docker +
backend de la PC + sandbox de Factus) en la tienda web. La parte de la app
(Mis saldos, Pagar saldo, Clientes en mora) tiene pruebas de modelo y de
backend, pero no se probo en un navegador.

## Que resuelve

Un servicio reservado con anticipo (cl-servicios-reserva, "Pagar anticipo
50 %") se paga en dos partes. La primera se cobra al pedir (Bre-B, ver
`docs/pagos-factus.md`). La segunda, el **saldo**, se cobra cuando el servicio
termina. Mientras el saldo este pendiente, el cliente **no puede hacer pedidos
nuevos** ni en la app ni en la pagina, y aparece en **Clientes en mora**.

Decisiones del usuario (2026-10-15):

- Se bloquea **apenas termina el servicio** (sin dias de gracia).
- En la web se identifica al cliente por **correo y telefono** (y su cuenta);
  no se pide cedula en el checkout.
- Si el servidor no responde al hacer un pedido en la web, **se deja pedir** y
  el pedido queda marcado para revisarlo.
- Ven la lista y registran pagos por fuera **gerente y jefe de operaciones**
  (permisos `comercio.mora.ver` y `comercio.mora.gestionar`).

## Flujo

1. **Termina el servicio.** Una reserva del marketplace pasa a `completada`
   (el operario desde su panel, el equipo con la casilla "Marcar el servicio
   como terminado" del recuadro *Operario del servicio* del pedido, o ControlApp
   por `POST /clmk/v1/reservas/{id}/estado`). `CLMK_Reservas::cambiar_estado`
   dispara `clmk_reserva_completada`.
2. **Se registra el saldo.** `controlapp-factus-pay` (`CFP_Saldos`) llama
   `POST /commerce/pagos/woo/saldos/terminado` (HMAC). El backend
   (`SaldoServicioService`) **relee la orden** en Woo y **las reservas** en
   `clmk/v1/reservas?order_id=`; solo si ninguna reserva sigue activa y al menos
   una se completo, y la orden tiene servicios con "Pago: Anticipo" ya pagados,
   crea un `SaldoServicio` (uno por orden) con `total - _clsr_pay_now`. Si el
   backend no responde, la orden queda marcada y un cron de WordPress
   (`cfp_reintentar_saldos`, cada hora) lo reintenta.
3. **Aviso.** Campanita en la app (`saldo_servicio_pendiente`) si el pedido es
   de la app, y correo de WordPress con el enlace `/?cfp_saldo=ID&key=CLAVE`.
4. **Pago.** En la web ("Pagar saldo", tambien en *Mi cuenta > Pedidos*) o en
   la app (*Mis saldos*, aviso arriba del carrito y de los pedidos), el cliente
   pulsa "Pagar con Bre-B" y se crea un recaudo **nuevo** de Factus por lo que
   falta (canal `SALDO_SERVICIO`, referencia `SA-...`). El aviso de Factus ->
   consulta a la API -> el saldo pasa a `PAGADO` en la misma transaccion, se
   marca la orden (`_cfp_saldo_estado = pagado`, nota) y se levanta el bloqueo.
5. **Pago por fuera.** En *Clientes en mora*, "Registrar pago por fuera" (con
   motivo, queda quien lo hizo) pasa el saldo a `PAGADO_POR_FUERA`. No mueve
   dinero. Si quedaba un QR vigente y lo pagan despues, ese pago queda como
   huerfano en *Pagos > Por revisar*.

## Que no genera saldo

- Ordenes sin pagar, canceladas o reembolsadas.
- Contra reembolso (`cod`: se cobra todo en el sitio) y Credito del conjunto
  (`conjunto_credito`: se factura a fin de mes).
- Ordenes sin servicios con "Pago: Anticipo" (productos, o servicios al 100 %).
  Ojo: cl-servicios-reserva pone `_clsr_pay_choice = deposit` por defecto
  incluso en ordenes de solo productos; por eso se miran los items.

## Bloqueo (siempre en el servidor)

- **App:** `CommerceOrderService.createResidentOrder/createConjuntoOrder`
  llaman `asegurarSinMora` antes de crear nada en Woo: 409 con el monto.
- **Web:** `CFP_Saldos` consulta `POST /commerce/pagos/woo/mora/consulta`
  (correo + telefono de facturacion, y el correo de la cuenta) en
  `woocommerce_after_checkout_validation` (clasico) y en
  `woocommerce_store_api_checkout_order_processed` (bloques), con cualquier
  metodo de pago.
- Coincide por **cuenta de ControlApp, correo (minusculas) o telefono (ultimos
  10 digitos)**, venga el saldo de la app o de la tienda.
- **Privacidad:** el backend solo devuelve a WordPress montos y numeros de
  orden. El checkout muestra el monto y el enlace de pago solo si la orden en
  mora es de la cuenta que esta comprando; si no, un mensaje generico (asi nadie
  averigua cuanto debe otra persona escribiendo su correo).
- **Servidor caido:** el pedido entra con `_cfp_mora_sin_verificar`; el cron lo
  vuelve a consultar y, si estaba en mora, queda como incidencia en la lista
  ("hizo pedidos estando en mora") y se avisa a gerentes y jefes.

## API

Tienda (HMAC, sin JWT): `POST /commerce/pagos/woo/saldos/terminado`,
`.../saldos/consultar`, `.../saldos/cobro` (10 por orden cada 10 min),
`.../mora/consulta`. Los cobros del saldo se consultan/verifican con las rutas
de siempre (`/commerce/pagos/woo/cobros/:ref`).

App (dueno del saldo, por cuenta o correo; uno ajeno responde 404):
`GET /commerce/saldos`, `GET /commerce/saldos/:id`,
`POST /commerce/saldos/:id/pago`, `POST /commerce/saldos/:id/pago/verificar`
(1 cada 5 s).

Panel: `GET /commerce/mora?estado=PENDIENTE|PAGADO|PAGADO_POR_FUERA|TODOS&q=`
(`comercio.mora.ver`), `POST /commerce/mora/:id/resolver {motivo}`
(`comercio.mora.gestionar`).

## Pruebas

- Backend: `npx jest tests/unit/saldo-servicio.unit.test.ts tests/unit/pagos-service.unit.test.ts tests/unit/commerce-service-order.unit.test.ts --runInBand`.
- Frontend: `flutter test test/saldo_servicio_model_test.dart`.
- Probado en local (2026-10-15): marcar terminado en wp-admin -> saldo de
  $35.000 sobre $71.000 -> el checkout (contra reembolso) rechaza con enlace
  "Pagar saldo" -> QR `SA-` -> pago en el simulador + aviso -> saldo `PAGADO`,
  la pagina pasa sola a "ya esta pagado" -> el checkout vuelve a aceptar.

## Pendiente

- Probar en un navegador las pantallas de la app (Mis saldos, Pagar saldo,
  Clientes en mora) y el checkout por bloques.
- Recordatorios periodicos del saldo (hoy: un aviso al terminar + el bloqueo,
  que muestra el enlace).
- En carritos mixtos (servicio + productos) el anticipo es sobre todo el total:
  es la regla de cl-servicios-reserva, no se cambio.
