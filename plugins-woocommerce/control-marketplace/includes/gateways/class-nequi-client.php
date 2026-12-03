<?php
/**
 * Cliente HTTP hacia la API oficial de Nequi (Pago con Notificación Push).
 *
 * Fuente de esta implementacion (sep-2026): el developer portal oficial de
 * Nequi (docs.conecta.nequi.com.co) no fue alcanzable desde este entorno
 * (falla de DNS), asi que el contrato exacto de la API se confirmo contra
 * @pulgueta/nequi-node (SDK de codigo abierto, activamente mantenido y con
 * commits explicitos de "align endpoints and schemas with official API
 * specs") en vez de la documentacion primaria de Nequi. Es la fuente mas
 * confiable disponible, pero no es la documentacion oficial -si algo falla
 * en sandbox, lo primero es comparar contra la respuesta real de Nequi.
 *
 * Lo confirmado con esa fuente:
 *  - Autenticacion: OAuth2 client_credentials (Basic clientId:clientSecret)
 *    contra un host DISTINTO al de la API (oauth.*.nequi.com), + un header
 *    x-api-key separado en cada llamada a la API. Tres credenciales, no dos:
 *    apiKey + clientId + clientSecret.
 *  - El payload NO es un JSON plano: va envuelto en un sobre
 *    RequestMessage.RequestHeader/RequestBody.any, con Channel, MessageID,
 *    ClientID y un bloque Destination (ServiceName/ServiceOperation/
 *    ServiceRegion/ServiceVersion) por cada operacion.
 *  - Nequi devuelve HTTP 200 incluso para fallos de dominio -el exito real
 *    esta en ResponseMessage.ResponseHeader.Status.StatusCode === "0".
 *  - El estado de un pago se consulta con el identificador que Nequi llama
 *    "codeQR" (que en push payments es el mismo transactionId devuelto al
 *    iniciar el cobro), con codigos numericos ("33" pendiente, "35"
 *    completado, "71" fallido, "10-454" expirado, "10-455" cancelado/
 *    rechazado) -no strings descriptivos.
 *  - "Notificacion push" es la notificacion que Nequi manda al CELULAR DEL
 *    CLIENTE para que apruebe en su app -no existe un webhook de Nequi hacia
 *    el comercio en esta API (el SDK de referencia, que cubre pagos,
 *    suscripciones, dispersiones, QR, reportes y codigos regalo, no tiene
 *    ningun modulo de webhooks). La confirmacion es por CONSULTA (polling)
 *    del comercio hacia Nequi, no por notificacion de Nequi hacia el
 *    comercio -ver CLMK_Nequi_Poller, que es ahora el mecanismo principal de
 *    confirmacion. El endpoint REST en class-webhook-pagos.php se conserva
 *    solo como entrada secundaria (por si en el futuro se integra a traves
 *    de un agregador que si reenvie webhooks), pero no puede ser el unico
 *    mecanismo.
 *
 * Lo que sigue igual de correcto sin importar el detalle exacto del API: el
 * pedido nunca se marca pagado solo porque algo lo declare -siempre se
 * re-verifica con consultar_estado() antes de mutar el pedido.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Nequi_Client {
  /**
   * Las credenciales viven en la MISMA opcion donde WooCommerce guarda la
   * configuracion del gateway (woocommerce_clmk_nequi_settings), llenada
   * desde WooCommerce > Pagos > Nequi -un solo lugar para configurarlas, en
   * vez de un segundo panel de opciones paralelo. Una constante en
   * wp-config.php sigue teniendo prioridad para quien prefiera no guardar
   * secretos en la base de datos.
   */
  public static function config($clave, $default = '') {
    $ajustes = get_option('woocommerce_'.CLMK_Gateway_Nequi::ID.'_settings', []);
    return is_array($ajustes) && isset($ajustes[$clave]) && $ajustes[$clave] !== '' ? $ajustes[$clave] : $default;
  }

  private static function ambiente() {
    return self::config('sandbox', 'yes') === 'yes' ? 'development' : 'production';
  }

  public static function base_url() {
    $dev = self::ambiente() === 'development';
    return apply_filters(
      'clmk_nequi_base_url',
      $dev ? 'https://api.sandbox.nequi.com' : 'https://api.nequi.com',
      $dev
    );
  }

  private static function auth_url() {
    $dev = self::ambiente() === 'development';
    return apply_filters(
      'clmk_nequi_auth_url',
      $dev ? 'https://oauth.sandbox.nequi.com/oauth2/token' : 'https://oauth.nequi.com/oauth2/token',
      $dev
    );
  }

  private static function credenciales() {
    return [
      'api_key' => defined('CLMK_NEQUI_API_KEY') ? CLMK_NEQUI_API_KEY : self::config('api_key'),
      'client_id' => defined('CLMK_NEQUI_CLIENT_ID') ? CLMK_NEQUI_CLIENT_ID : self::config('client_id'),
      'client_secret' => defined('CLMK_NEQUI_CLIENT_SECRET') ? CLMK_NEQUI_CLIENT_SECRET : self::config('client_secret'),
      // "code" = codigo de comercio asignado por Nequi Negocios (ej. "NIT_123456"), NO se inventa.
      'code' => defined('CLMK_NEQUI_CODE') ? CLMK_NEQUI_CODE : self::config('code'),
    ];
  }

  public static function configurado() {
    $c = self::credenciales();
    return $c['api_key'] !== '' && $c['client_id'] !== '' && $c['client_secret'] !== '' && $c['code'] !== '';
  }

  /**
   * Token OAuth2 cacheado en un transient (independiente por ambiente
   * sandbox/produccion), renovado con margen de 60s antes de expirar -mismo
   * criterio que el SDK de referencia.
   */
  private static function token() {
    $c = self::credenciales();
    $clave_transient = 'clmk_nequi_token_'.self::ambiente();
    $token = get_transient($clave_transient);
    if (is_array($token) && !empty($token['access_token'])) {
      return $token['access_token'];
    }

    $auth_header = 'Basic '.base64_encode($c['client_id'].':'.$c['client_secret']);
    $respuesta = wp_remote_post(self::auth_url().'?grant_type=client_credentials', [
      'timeout' => 15,
      'headers' => [
        'Content-Type' => 'application/x-www-form-urlencoded',
        'Authorization' => $auth_header,
        'Accept' => 'application/json',
      ],
    ]);

    if (is_wp_error($respuesta)) {
      return new WP_Error('clmk_nequi_auth_conexion', 'No fue posible autenticar con Nequi. Intenta nuevamente.');
    }

    $codigo = wp_remote_retrieve_response_code($respuesta);
    $cuerpo = json_decode(wp_remote_retrieve_body($respuesta), true);

    if ($codigo < 200 || $codigo >= 300 || empty($cuerpo['access_token'])) {
      return new WP_Error('clmk_nequi_auth_fallida', 'No fue posible autenticar con Nequi (credenciales inválidas).', ['status' => $codigo]);
    }

    $expira_en = isset($cuerpo['expires_in']) ? (int) $cuerpo['expires_in'] : 3600;
    // Se guarda con 60s menos que la expiracion real para no usar un token a punto de vencer.
    set_transient($clave_transient, ['access_token' => $cuerpo['access_token']], max(60, $expira_en - 60));

    return $cuerpo['access_token'];
  }

  private static function generar_message_id() {
    return substr(str_replace('-', '', wp_generate_uuid4()), 0, 10);
  }

  private static function construir_sobre($destino, array $cuerpo_solicitud) {
    $c = self::credenciales();
    return [
      'RequestMessage' => [
        'RequestHeader' => [
          'Channel' => 'PNP04-C001',
          'RequestDate' => gmdate('c'),
          'MessageID' => self::generar_message_id(),
          'ClientID' => $c['client_id'],
          'Destination' => $destino,
        ],
        'RequestBody' => [
          'any' => $cuerpo_solicitud,
        ],
      ],
    ];
  }

  /**
   * Inicia un cobro por notificacion push. $telefono en formato nacional
   * (10 digitos, sin indicativo de pais). $referencia se recorta a 45
   * caracteres (limite documentado por el SDK de referencia para los
   * campos reference1/2/3).
   *
   * @return array{transaction_id:string}|WP_Error
   */
  public static function iniciar_pago($monto, $telefono, $referencia) {
    if (!self::configurado()) {
      return new WP_Error('clmk_nequi_no_configurado', 'El pago con Nequi no está configurado. Contacta al administrador.');
    }

    $c = self::credenciales();
    $cuerpo = [
      'phoneNumber' => preg_replace('/\D+/', '', (string) $telefono),
      'code' => $c['code'],
      'value' => (string) round((float) $monto),
      'reference1' => mb_substr((string) $referencia, 0, 45),
    ];

    $sobre = self::construir_sobre([
      'ServiceName' => 'PaymentsService',
      'ServiceOperation' => 'unregisteredPayment',
      'ServiceRegion' => 'C001',
      'ServiceVersion' => '1.2.0',
    ], $cuerpo);

    $respuesta = self::solicitar('/payments/v2/-services-paymentservice-unregisteredpayment', $sobre);
    if (is_wp_error($respuesta)) return $respuesta;

    $transaction_id = $respuesta['ResponseMessage']['ResponseBody']['any']['unregisteredPaymentRS']['transactionId'] ?? null;
    if (!$transaction_id) {
      return new WP_Error('clmk_nequi_sin_transaccion', 'Nequi no devolvió un identificador de transacción.');
    }

    return ['transaction_id' => (string) $transaction_id];
  }

  /**
   * Consulta el estado real de una transaccion. NUNCA se confia en un
   * webhook o notificacion sin pasar por aqui primero -ver CLMK_Nequi_Poller
   * y CLMK_Webhook_Pagos.
   *
   * @return array{estado:string,raw:array}|WP_Error  estado normalizado: 'pagado' | 'pendiente' | 'rechazado' | 'desconocido'
   */
  public static function consultar_estado($transaction_id) {
    if (!self::configurado()) {
      return new WP_Error('clmk_nequi_no_configurado', 'El pago con Nequi no está configurado.');
    }

    $sobre = self::construir_sobre([
      'ServiceName' => 'PaymentsService',
      'ServiceOperation' => 'getStatusPayment',
      'ServiceRegion' => 'C001',
      'ServiceVersion' => '1.0.0',
    ], ['codeQR' => (string) $transaction_id]);

    $respuesta = self::solicitar('/payments/v2/-services-paymentservice-getstatuspayment', $sobre);
    if (is_wp_error($respuesta)) return $respuesta;

    $estado_crudo = (string) ($respuesta['ResponseMessage']['ResponseBody']['any']['getStatusPaymentRS']['status'] ?? '');
    // Codigos numericos confirmados contra el SDK de referencia (PAYMENT_STATUS).
    $mapa = apply_filters('clmk_nequi_mapa_estados', [
      '35' => 'pagado',
      '33' => 'pendiente',
      '71' => 'rechazado',
      '10-454' => 'rechazado', // expirado
      '10-455' => 'rechazado', // cancelado o rechazado por el cliente
    ]);

    return [
      'estado' => $mapa[$estado_crudo] ?? 'desconocido',
      'raw' => $respuesta,
    ];
  }

  /**
   * Cancela un cobro que aun no ha sido aprobado por el cliente.
   *
   * @return array|WP_Error
   */
  public static function cancelar($transaction_id, $telefono) {
    if (!self::configurado()) {
      return new WP_Error('clmk_nequi_no_configurado', 'El pago con Nequi no está configurado.');
    }

    $c = self::credenciales();
    $sobre = self::construir_sobre([
      'ServiceName' => 'PaymentsService',
      'ServiceOperation' => 'cancelUnregisteredPayment',
      'ServiceRegion' => 'C001',
      'ServiceVersion' => '1.0.0',
    ], [
      'code' => $c['code'],
      'phoneNumber' => preg_replace('/\D+/', '', (string) $telefono),
      'transactionId' => (string) $transaction_id,
    ]);

    return self::solicitar('/payments/v2/-services-paymentservice-cancelunregisteredpayment', $sobre);
  }

  private static function solicitar($path, array $sobre) {
    $c = self::credenciales();
    $token = self::token();
    if (is_wp_error($token)) return $token;

    $respuesta = wp_remote_post(self::base_url().$path, [
      'timeout' => 15,
      'headers' => [
        'Content-Type' => 'application/json',
        'Accept' => 'application/json',
        'Authorization' => 'Bearer '.$token,
        'x-api-key' => $c['api_key'],
      ],
      'body' => wp_json_encode($sobre),
    ]);

    if (is_wp_error($respuesta)) {
      return new WP_Error('clmk_nequi_conexion', 'No fue posible conectar con Nequi. Intenta nuevamente.');
    }

    $codigo = wp_remote_retrieve_response_code($respuesta);
    $cuerpo = json_decode(wp_remote_retrieve_body($respuesta), true);

    if ($codigo === 401 || $codigo === 403) {
      // El token pudo haber sido revocado; se descarta para forzar una nueva autenticacion en el proximo intento.
      delete_transient('clmk_nequi_token_'.self::ambiente());
    }

    if ($codigo < 200 || $codigo >= 300) {
      return new WP_Error('clmk_nequi_error_api', 'Nequi no pudo procesar la solicitud. Intenta nuevamente.', ['status' => $codigo]);
    }

    if (!is_array($cuerpo)) {
      return new WP_Error('clmk_nequi_respuesta_invalida', 'Nequi devolvió una respuesta inesperada.');
    }

    // Nequi reporta fallos de dominio con HTTP 200 -el exito real esta en este StatusCode.
    $status_code = $cuerpo['ResponseMessage']['ResponseHeader']['Status']['StatusCode'] ?? null;
    if ($status_code !== null && (string) $status_code !== '0') {
      $status_desc = $cuerpo['ResponseMessage']['ResponseHeader']['Status']['StatusDesc'] ?? 'Error desconocido';
      return new WP_Error('clmk_nequi_error_dominio', 'Nequi rechazó la operación: '.$status_desc, ['status_code' => $status_code]);
    }

    return $cuerpo;
  }
}
