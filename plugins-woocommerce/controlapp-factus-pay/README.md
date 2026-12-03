# Control SAS - Pago con Bre-B (Factus Pay)

Metodo de pago de WooCommerce (checkout clasico y por bloques): el cliente paga
con un QR o con la llave Bre-B del cobro, desde la app de su banco o Nequi, y el
pedido se confirma solo. El plugin **no habla con Factus**: Factus solo permite
un token activo por usuario y una sola URL de webhook por compania, asi que todo
pasa por el backend de ControlApp, que guarda las credenciales, recibe el aviso
de Factus, confirma el recaudo y marca la orden pagada por la API REST
(`status: processing`, `set_paid: true`, `transaction_id = referencia`).

## Instalacion

1. Copiar la carpeta a `wp-content/plugins/` y activarla.
2. En `wp-config.php`:
   ```php
   define('CONTROLAPP_PAGOS_URL', 'https://api.tu-dominio.com');   // base del backend
   define('CONTROLAPP_PAGOS_SECRET', 'mismo-valor-que-en-el-backend');
   ```
3. En el backend: `CONTROLAPP_PAGOS_SECRET` (mismo valor), las variables
   `FACTUS_PAY_*` y `FACTUS_PAY_WEBHOOK_KEY` (ver `contorlapp_backend/.env.example`
   y `docs/pagos-factus.md`, seccion "Webhook").
4. WooCommerce > Ajustes > Pagos > "Bre-B con QR (Factus Pay)": activar. Solo
   aparece si la moneda es COP y el total esta entre $1.000 y $12.100.000
   (limites de Factus).

## Flujo

1. **Checkout.** El cliente elige "Bre-B: paga con QR o llave" y pulsa
   "Continuar al pago". Ahi (no antes: sin pedido no hay monto fijo ni a que
   asociar el cobro) `process_payment` pide el cobro al backend
   (`POST /commerce/pagos/woo/cobros`, firmado con HMAC). El backend relee la
   orden en WooCommerce y decide el monto, no uno que diga el plugin: el
   **anticipo** (`_clsr_pay_now`) si la orden tiene servicios del plugin de
   reservas con "Pago: Anticipo"; si no (productos, servicios al 100 %), el
   **total**. Si ya hay un QR vigente para esa orden y monto, devuelve el mismo.
2. **Pagina de pago del pedido** (`/finalizar-compra/order-pay/ID/?key=...`,
   no "pedido recibido"): QR, llave Bre-B con boton "Copiar llave", monto,
   hasta cuando vale el codigo (24 h, lo que diga Factus) y "Esperando tu
   pago…". La orden queda **pendiente de pago** y el carrito no se vacia hasta
   que se pague.
3. **Pago.** Factus avisa al backend (webhook); el backend **no** confia en el
   aviso: consulta el recaudo en la API de Factus y, si esta pagado y el monto
   coincide, marca la orden pagada. Respaldo: el worker del backend y el boton
   "Ya pague" (aparece a los 2 minutos, como en la app).
4. **Confirmacion.** La pagina lee la orden **local** cada 5 s (15 s pasados
   10 minutos; nunca llama al backend ni a Factus por su cuenta) y, al verla
   pagada, lleva al cliente a "Pedido recibido". Desde ahi corren los correos
   normales de WooCommerce.
5. Si el codigo vence o Factus rechaza el pago, la pagina ofrece "Generar codigo
   nuevo". Un intento rechazado en el banco (p. ej. saldo insuficiente) no
   cierra el cobro: se puede volver a pagar el mismo QR.

## Cancelaciones (Factus no hace reversos)

- WooCommerce cancela solo los pedidos sin pagar al pasar "Mantener inventario"
  (60 min por defecto), pero el QR vale 24 h. Mientras el QR se pueda pagar,
  este plugin **no deja** que se cancele solo; ya vencido, le pregunta al
  backend y solo lo cancela si Factus no lo cobro.
- Si el cliente cancela desde "Mi cuenta", se consulta a Factus primero: si ya
  pago, WooCommerce responde que el pedido ya no se puede cancelar.
- Un pago que llega con la orden ya cancelada (p. ej. la cancelo alguien en
  wp-admin) **no** se aplica: el backend deja el cobro como huerfano y avisa a
  gerentes/jefes para decidir a mano (Pagos > Por revisar).

## Seguridad

- Hacia el backend: HMAC-SHA256 de `timestamp.nonce.METODO.ruta.cuerpo`,
  ventana de 5 min y nonce de un solo uso (ver `class-cfp-client.php`).
- Pagina de pago: solo con la clave del pedido; las acciones AJAX exigen nonce
  de WordPress + clave del pedido + metodo de pago, y tienen limite por pedido
  ("Ya pague" 1 cada 10 s, "Generar codigo nuevo" 1 cada 15 s). El backend
  ademas limita por cobro y por orden.
- El QR solo se muestra si es un PNG en base64 valido y la llave si tiene forma
  de llave Bre-B; todo sale escapado.
- El plugin nunca marca pagos ni cambia montos: eso lo decide el backend tras
  consultar la API de Factus.

## Integracion con el plugin de reservas

- Se registra en `clsr_real_payment_gateways` (cl-servicios-reserva): asi esa
  orden no pasa a "En espera — pendiente de comprobante" ni muestra "Envia tu
  comprobante por WhatsApp".
- **Anticipos:** con servicios en "Anticipo", la pagina de pago muestra
  "Anticipo a pagar ahora", el total y el saldo pendiente. Pagado el anticipo,
  la orden queda **Procesando** (pagada, como "Confirmado - manual" en el flujo
  con comprobante) y la nota de la orden dice el saldo pendiente, que se cobra
  por fuera. El anticipo lo calcula el plugin de reservas sobre el total de la
  orden (si el carrito mezcla servicios y productos, tambien sobre los productos).
- Ojo: el plugin de reservas guarda `_clsr_pay_choice = deposit` por defecto
  incluso en ordenes de solo productos; por eso el backend mira los items
  ("Pago" = "Anticipo") y no solo esa meta.

## Saldo de servicios y mora (1.2.0)

`includes/class-cfp-saldos.php`: cuando el servicio de una orden con anticipo
termina (reserva `completada` en el marketplace), el backend registra el saldo;
el cliente recibe un correo con el enlace `/?cfp_saldo=ID&key=CLAVE` para
pagarlo con un recaudo nuevo, y mientras deba **el checkout no deja comprar**
(con cualquier metodo de pago). Detalle completo: `docs/saldos-servicio.md`.

## Pruebas locales

`docker/wordpress-local` monta este plugin y apunta al backend de tu PC
(`http://host.docker.internal:4000`). Ver "Pagos con Bre-B (Factus Pay)" en el
README de esa carpeta.
