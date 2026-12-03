<?php
/**
 * Confirmacion de pago Nequi.
 *
 * Mecanismo PRINCIPAL: CLMK_Nequi_Poller (sondeo por WP-Cron) -ver ese
 * archivo para el porque: la API de Nequi no llama de vuelta al comercio, asi
 * que no existe un webhook real que recibir en el flujo directo con Nequi.
 *
 * Este endpoint REST se conserva como entrada SECUNDARIA (ej. si en el futuro
 * se integra a traves de un agregador de pagos que si reenvie notificaciones
 * al comercio). Regla no negociable del plan, valida para ambos caminos: la
 * notificacion recibida es una SEÑAL, nunca la fuente de verdad. Sin importar
 * lo que declare el cuerpo de la peticion, aqui SIEMPRE se vuelve a consultar
 * el estado real contra CLMK_Nequi_Client::consultar_estado() antes de mutar
 * el pedido -asi una notificacion falsificada (si la verificacion de firma
 * fallara o no estuviera bien configurada) como maximo dispara una consulta
 * de lectura, nunca marca un pedido como pagado por si sola.
 *
 * Autenticacion: por defecto FALLA CERRADO. Si CLMK_NEQUI_WEBHOOK_SECRET no
 * esta configurado, el endpoint rechaza todo.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Webhook_Pagos {
  public static function init() {
    add_action('rest_api_init', [__CLASS__, 'registrar_ruta']);
  }

  public static function registrar_ruta() {
    register_rest_route(CLMK_Rest::NAMESPACE_, '/pagos/nequi/webhook', [
      'methods' => WP_REST_Server::CREATABLE,
      'callback' => [__CLASS__, 'manejar'],
      'permission_callback' => [__CLASS__, 'autenticar'],
    ]);
  }

  public static function autenticar($request) {
    $secreto = defined('CLMK_NEQUI_WEBHOOK_SECRET') ? CLMK_NEQUI_WEBHOOK_SECRET : CLMK_Nequi_Client::config('webhook_secret');
    if ($secreto === '') {
      return new WP_Error('clmk_webhook_no_configurado', 'El webhook de Nequi no está configurado.', ['status' => 503]);
    }

    // Nombre de header y esquema (HMAC vs valor fijo) filtrable: se ajusta
    // sin tocar este archivo segun lo que exija el agregador que se use, si
    // aplica.
    $header = apply_filters('clmk_nequi_webhook_header', 'X-Nequi-Signature');
    $recibido = (string) $request->get_header($header);
    if ($recibido === '') {
      return new WP_Error('clmk_webhook_sin_firma', 'Falta la firma del webhook.', ['status' => 401]);
    }

    $usar_hmac = apply_filters('clmk_nequi_webhook_usa_hmac', true);
    $valido = $usar_hmac
      ? hash_equals(hash_hmac('sha256', $request->get_body(), $secreto), $recibido)
      : hash_equals($secreto, $recibido);

    if (!$valido) {
      return new WP_Error('clmk_webhook_firma_invalida', 'Firma inválida.', ['status' => 401]);
    }

    return true;
  }

  public static function manejar($request) {
    if (CLMK_Rate_Limit::excedido('nequi_webhook', 300, MINUTE_IN_SECONDS)) {
      return new WP_Error('clmk_rate_limited', 'Demasiadas solicitudes.', ['status' => 429]);
    }

    $body = $request->get_json_params();
    if (!is_array($body)) $body = [];

    $transaction_id = apply_filters('clmk_nequi_webhook_transaction_id', $body['transactionId'] ?? null, $body);
    if (!$transaction_id) {
      return new WP_Error('clmk_webhook_sin_transaccion', 'El webhook no incluye un identificador de transacción.', ['status' => 400]);
    }

    $order = self::buscar_pedido_por_transaccion($transaction_id);
    if (!$order) {
      return new WP_Error('clmk_webhook_pedido_no_encontrado', 'No se encontró un pedido para esa transacción.', ['status' => 404]);
    }

    if ($order->get_meta('_clmk_nequi_confirmado') === 'si') {
      return new WP_REST_Response(['recibido' => true, 'nota' => 'ya procesado'], 200);
    }

    // Fuente de verdad: nunca lo que diga $body, siempre lo que responda getStatusPayment.
    $estado = CLMK_Nequi_Client::consultar_estado($transaction_id);
    if (is_wp_error($estado)) {
      // No se pudo confirmar: se acepta la entrega (200) para que quien envía
      // el webhook no reintente indefinidamente por un problema transitorio
      // nuestro, pero NO se marca como procesado -el sondeo de
      // CLMK_Nequi_Poller seguirá intentando confirmar por su cuenta.
      CLMK_Auditoria::registrar('pago.verificacion_fallida', 'pedido', $order->get_id(), ['transaction_id' => $transaction_id]);
      return new WP_REST_Response(['recibido' => true, 'nota' => 'verificación pendiente'], 200);
    }

    if (in_array($estado['estado'], ['pagado', 'rechazado'], true)) {
      self::confirmar_transaccion($order, $transaction_id, $estado['estado']);
    }

    return new WP_REST_Response(['recibido' => true], 200);
  }

  /**
   * Aplica un estado YA VERIFICADO contra consultar_estado() a un pedido.
   * Punto de confirmación único, usado tanto por el sondeo (mecanismo
   * principal) como por este webhook (secundario) -para que un pedido nunca
   * pueda quedar confirmado dos veces ni de dos formas distintas.
   */
  public static function confirmar_transaccion($order, $transaction_id, $estado) {
    if ($order->get_meta('_clmk_nequi_confirmado') === 'si') return;

    if ($estado === 'pagado') {
      if ($order->needs_payment()) {
        $order->payment_complete($transaction_id);
        $order->add_order_note('Pago con Nequi confirmado (transactionId: '.$transaction_id.').');
      }
      $order->update_meta_data('_clmk_nequi_confirmado', 'si');
      $order->save();
      CLMK_Auditoria::registrar('pago.confirmado', 'pedido', $order->get_id(), ['transaction_id' => $transaction_id, 'medio' => 'nequi']);
    } elseif ($estado === 'rechazado') {
      $order->update_status('failed', 'Pago con Nequi rechazado o expirado.');
      $order->update_meta_data('_clmk_nequi_confirmado', 'si');
      $order->save();
      CLMK_Auditoria::registrar('pago.rechazado', 'pedido', $order->get_id(), ['transaction_id' => $transaction_id, 'medio' => 'nequi']);
    }
  }

  private static function buscar_pedido_por_transaccion($transaction_id) {
    $pedidos = wc_get_orders([
      'meta_key' => '_clmk_nequi_transaction_id',
      'meta_value' => (string) $transaction_id,
      'limit' => 1,
      'return' => 'objects',
    ]);
    return $pedidos[0] ?? null;
  }
}
