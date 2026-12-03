<?php
if (!defined('ABSPATH')) exit;

/**
 * Cliente del backend de ControlApp (rutas /commerce/pagos/woo/*: cobros,
 * saldos de servicios y consulta de mora).
 *
 * Cada solicitud va firmada: HMAC-SHA256 (hex) de
 *   timestamp . nonce . METODO . ruta . cuerpo
 * con CONTROLAPP_PAGOS_SECRET. El backend rechaza firmas alteradas, con mas de
 * 5 minutos y nonces repetidos (ver pagos-woo-hmac.middleware.ts).
 */
final class CFP_Client {
  public static function base_url() {
    $url = defined('CONTROLAPP_PAGOS_URL') ? CONTROLAPP_PAGOS_URL : '';
    return untrailingslashit(trim((string) $url));
  }

  private static function secret() {
    return defined('CONTROLAPP_PAGOS_SECRET') ? (string) CONTROLAPP_PAGOS_SECRET : '';
  }

  public static function configurado() {
    return self::base_url() !== '' && self::secret() !== '';
  }

  /** @return array|WP_Error  Cuerpo JSON decodificado, o WP_Error con mensaje para el cliente. */
  private static function solicitar($metodo, $ruta, $cuerpo = null) {
    if (!self::configurado()) {
      return new WP_Error('cfp_config', 'El pago con QR no esta configurado.');
    }

    $url = self::base_url() . '/commerce/pagos/woo' . $ruta;
    $json = $cuerpo === null ? '' : wp_json_encode($cuerpo);
    $path = (string) wp_parse_url($url, PHP_URL_PATH);
    $timestamp = (string) time();
    $nonce = wp_generate_password(32, false, false);
    $firma = hash_hmac('sha256', $timestamp . '.' . $nonce . '.' . strtoupper($metodo) . '.' . $path . '.' . $json, self::secret());

    $args = [
      'method' => $metodo,
      'timeout' => 20,
      'headers' => [
        'Accept' => 'application/json',
        'Content-Type' => 'application/json',
        'X-ControlApp-Timestamp' => $timestamp,
        'X-ControlApp-Nonce' => $nonce,
        'X-ControlApp-Signature' => $firma,
      ],
    ];
    if ($json !== '') $args['body'] = $json;

    $resp = wp_remote_request($url, $args);
    if (is_wp_error($resp)) {
      return new WP_Error('cfp_red', 'No pudimos conectar con el servicio de pagos. Intenta de nuevo en un momento.');
    }

    $codigo = (int) wp_remote_retrieve_response_code($resp);
    $datos = json_decode(wp_remote_retrieve_body($resp), true);
    if ($codigo < 200 || $codigo >= 300) {
      // Los mensajes del backend son para el cliente (ej. monto fuera de limites).
      $msg = is_array($datos) && !empty($datos['message']) && $codigo < 500
        ? (string) $datos['message']
        : 'El servicio de pagos no esta disponible en este momento. Intenta de nuevo.';
      return new WP_Error('cfp_http_' . $codigo, $msg);
    }
    return is_array($datos) ? $datos : new WP_Error('cfp_resp', 'Respuesta inesperada del servicio de pagos.');
  }

  private static function orden($order_id, $order_key) {
    return ['wooOrderId' => (string) $order_id, 'orderKey' => (string) $order_key];
  }

  public static function crear_cobro($order_id, $order_key) {
    return self::solicitar('POST', '/cobros', self::orden($order_id, $order_key));
  }

  public static function obtener_cobro($referencia) {
    return self::solicitar('GET', '/cobros/' . rawurlencode($referencia));
  }

  public static function verificar_cobro($referencia) {
    return self::solicitar('POST', '/cobros/' . rawurlencode($referencia) . '/verificar');
  }

  /* ---- saldo de servicios pagados con anticipo (ver class-cfp-saldos.php) ---- */

  /** El servicio de la orden termino: el backend decide si queda saldo. */
  public static function servicio_terminado($order_id, $order_key) {
    return self::solicitar('POST', '/saldos/terminado', self::orden($order_id, $order_key));
  }

  public static function consultar_saldo($order_id, $order_key) {
    return self::solicitar('POST', '/saldos/consultar', self::orden($order_id, $order_key));
  }

  public static function cobrar_saldo($order_id, $order_key) {
    return self::solicitar('POST', '/saldos/cobro', self::orden($order_id, $order_key));
  }

  /** ¿Este correo/telefono tiene un saldo pendiente? Con $order_id, el pedido ya se creo sin verificar. */
  public static function consultar_mora($correo, $telefono, $order_id = null) {
    $cuerpo = ['correo' => (string) $correo, 'telefono' => (string) $telefono];
    if ($order_id) $cuerpo['wooOrderId'] = (string) $order_id;
    return self::solicitar('POST', '/mora/consulta', $cuerpo);
  }
}
