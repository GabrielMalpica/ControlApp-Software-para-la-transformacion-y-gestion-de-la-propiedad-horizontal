<?php
/**
 * Confirmacion de pagos Nequi por CONSULTA (polling), no por webhook.
 *
 * Correccion de diseño (sep-2026): la investigacion contra el SDK de
 * referencia @pulgueta/nequi-node (ver class-nequi-client.php) muestra que
 * la API de Nequi no llama de vuelta al comercio -la "notificacion push" es
 * la alerta que le llega AL CLIENTE en su app para que apruebe el cobro. El
 * comercio se entera del resultado consultando getStatusPayment. Por eso
 * este es ahora el mecanismo PRINCIPAL de confirmacion (el endpoint REST en
 * class-webhook-pagos.php queda como entrada secundaria, por si en el futuro
 * se integra a traves de un agregador que si reenvie webhooks).
 *
 * Encadena wp_schedule_single_event en vez de un cron recurrente para poder
 * variar el intervalo y detenerse limpio en un estado terminal, sin dejar
 * eventos huerfanos.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Nequi_Poller {
  const HOOK = 'clmk_nequi_poll_pago';

  // ~15s los primeros 2 minutos (la app de Nequi suele notificar rapido),
  // luego cada 30s hasta completar ~10 minutos en total -tiempo generoso
  // para que el cliente abra la app y apruebe, sin sondear indefinidamente.
  const INTERVALO_RAPIDO = 15;
  const INTENTOS_RAPIDOS = 8;
  const INTERVALO_LENTO = 30;
  const MAX_INTENTOS = 24;

  public static function init() {
    add_action(self::HOOK, [__CLASS__, 'sondear'], 10, 1);
  }

  public static function programar($order_id, $intento = 1) {
    $intervalo = $intento <= self::INTENTOS_RAPIDOS ? self::INTERVALO_RAPIDO : self::INTERVALO_LENTO;
    wp_schedule_single_event(time() + $intervalo, self::HOOK, [$order_id, $intento]);
  }

  public static function sondear($order_id, $intento = 1) {
    $order = wc_get_order($order_id);
    if (!$order) return;

    if ($order->get_meta('_clmk_nequi_confirmado') === 'si' || !$order->needs_payment()) {
      return; // ya resuelto (por este sondeo, por el webhook secundario, o manualmente)
    }

    $transaction_id = $order->get_meta('_clmk_nequi_transaction_id');
    if (!$transaction_id) return;

    $estado = CLMK_Nequi_Client::consultar_estado($transaction_id);

    if (is_wp_error($estado)) {
      CLMK_Auditoria::registrar('pago.sondeo_fallido', 'pedido', $order->get_id(), [
        'transaction_id' => $transaction_id,
        'intento' => $intento,
        'error' => $estado->get_error_message(),
      ]);
      self::continuar_o_expirar($order, $intento);
      return;
    }

    switch ($estado['estado']) {
      case 'pagado':
      case 'rechazado':
        CLMK_Webhook_Pagos::confirmar_transaccion($order, $transaction_id, $estado['estado']);
        return; // estado terminal: no se reprograma

      default:
        // 'pendiente' o 'desconocido': el cliente aun no responde en su app.
        self::continuar_o_expirar($order, $intento);
    }
  }

  private static function continuar_o_expirar($order, $intento) {
    if ($intento >= self::MAX_INTENTOS) {
      if ($order->needs_payment()) {
        $order->update_status('failed', 'Nequi: el cliente no aprobó el cobro a tiempo (se agotó el tiempo de espera).');
        $order->update_meta_data('_clmk_nequi_confirmado', 'si');
        $order->save();
        CLMK_Auditoria::registrar('pago.expirado', 'pedido', $order->get_id(), ['transaction_id' => $order->get_meta('_clmk_nequi_transaction_id')]);
      }
      return;
    }

    self::programar($order->get_id(), $intento + 1);
  }
}
