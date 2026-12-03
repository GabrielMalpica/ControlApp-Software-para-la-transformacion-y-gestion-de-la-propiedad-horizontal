<?php
if (!defined('ABSPATH')) exit;

/**
 * Saldo de los servicios pagados con anticipo.
 *
 * 1. Cuando una reserva del marketplace pasa a "completada"
 *    (clmk_reserva_completada), se le avisa al backend. El backend relee la
 *    orden y las reservas, y si el servicio termino y queda saldo, lo registra:
 *    desde ese momento el cliente esta en mora.
 * 2. Se le manda al cliente un correo con el enlace a "Pagar saldo"
 *    (/?cfp_saldo=ID&key=CLAVE). Ahi genera un recaudo nuevo de Factus solo por
 *    lo que falta; al confirmarse, el backend marca la orden (_cfp_saldo_estado).
 * 3. Mientras deba, el checkout (clasico y por bloques) no deja comprar. Si el
 *    backend no responde, el pedido entra pero queda marcado y se revisa luego.
 *
 * Cuanto se debe y quien debe lo decide siempre el backend.
 */
final class CFP_Saldos {
  // pendiente | pagado | pagado_por_fuera (los dos ultimos los escribe el backend).
  const META_ESTADO = '_cfp_saldo_estado';
  const META_MONTO = '_cfp_saldo_monto';
  const META_REF = '_cfp_saldo_referencia';
  // El aviso de "servicio terminado" no llego al backend: se reintenta.
  const META_AVISO_PENDIENTE = '_cfp_saldo_aviso_pendiente';
  // Pedido hecho sin poder verificar la mora (backend caido): se revisa luego.
  const META_SIN_VERIFICAR = '_cfp_mora_sin_verificar';
  const CRON = 'cfp_reintentar_saldos';

  /** El checkout clasico no pudo consultar la mora (se marca al crear la orden). */
  private static $sin_verificar = false;

  public static function init() {
    add_action('clmk_reserva_completada', [__CLASS__, 'servicio_terminado']);
    add_action(self::CRON, [__CLASS__, 'reintentar']);
    add_action('init', function () {
      if (!wp_next_scheduled(self::CRON)) wp_schedule_event(time() + 300, 'hourly', self::CRON);
    });

    add_action('template_redirect', [__CLASS__, 'pagina_pagar_saldo']);
    add_action('wp_ajax_cfp_saldo_estado', [__CLASS__, 'ajax_estado']);
    add_action('wp_ajax_nopriv_cfp_saldo_estado', [__CLASS__, 'ajax_estado']);
    add_action('wp_ajax_cfp_saldo_cobro', [__CLASS__, 'ajax_cobro']);
    add_action('wp_ajax_nopriv_cfp_saldo_cobro', [__CLASS__, 'ajax_cobro']);

    add_filter('woocommerce_my_account_my_orders_actions', [__CLASS__, 'accion_mis_pedidos'], 10, 2);
    add_action('woocommerce_order_details_before_order_table', [__CLASS__, 'aviso_en_pedido']);

    add_action('woocommerce_after_checkout_validation', [__CLASS__, 'validar_checkout_clasico'], 20, 2);
    add_action('woocommerce_checkout_order_created', [__CLASS__, 'marcar_sin_verificar']);
    add_action('woocommerce_store_api_checkout_order_processed', [__CLASS__, 'validar_checkout_bloques']);
  }

  public static function url_pago(WC_Order $order) {
    return add_query_arg(['cfp_saldo' => $order->get_id(), 'key' => $order->get_order_key()], home_url('/'));
  }

  private static function pendiente(WC_Order $order) {
    return $order->get_meta(self::META_ESTADO) === 'pendiente';
  }

  /* ----------------------- 1. el servicio termino ----------------------- */

  public static function servicio_terminado($reserva) {
    if (!CFP_Client::configurado() || empty($reserva->order_id)) return;
    $order = wc_get_order((int) $reserva->order_id);
    if (!$order || $order->get_meta(self::META_ESTADO) !== '') return;
    self::avisar_backend($order);
  }

  /** @return bool true si el backend respondio (haya o no saldo). */
  private static function avisar_backend(WC_Order $order) {
    $r = CFP_Client::servicio_terminado($order->get_id(), $order->get_order_key());
    if (is_wp_error($r)) {
      $order->update_meta_data(self::META_AVISO_PENDIENTE, '1');
      $order->save();
      return false;
    }
    $order->delete_meta_data(self::META_AVISO_PENDIENTE);
    $saldo = isset($r['saldo']) && is_array($r['saldo']) ? $r['saldo'] : null;
    if ($saldo && ($saldo['estado'] ?? '') === 'PENDIENTE') {
      $monto = (float) ($saldo['montoSaldo'] ?? 0);
      $order->update_meta_data(self::META_ESTADO, 'pendiente');
      $order->update_meta_data(self::META_MONTO, $monto);
      $order->add_order_note(sprintf(
        'Servicio terminado. Saldo pendiente de %s: el cliente no puede hacer pedidos nuevos hasta pagarlo.',
        html_entity_decode(wp_strip_all_tags(wc_price($monto)), ENT_QUOTES, 'UTF-8')
      ));
      $order->save();
      if (!empty($r['creado'])) self::enviar_correo($order, $monto);
    } else {
      $order->save();
    }
    return true;
  }

  private static function enviar_correo(WC_Order $order, $monto) {
    $para = $order->get_billing_email();
    if (!$para || !function_exists('WC')) return;
    $mailer = WC()->mailer();
    $titulo = 'Paga el saldo de tu servicio';
    $cuerpo = '<p>Hola ' . esc_html($order->get_billing_first_name() ?: '') . ',</p>'
      . '<p>Terminamos el servicio de tu pedido #' . esc_html($order->get_order_number()) . '. '
      . 'Pagaste el anticipo; falta <strong>' . wp_kses_post(wc_price($monto)) . '</strong>.</p>'
      . '<p><a href="' . esc_url(self::url_pago($order)) . '" style="display:inline-block;padding:12px 18px;border-radius:8px;'
      . 'background:#0f7a45;color:#fff;text-decoration:none;font-weight:700;">Pagar el saldo con Bre-B</a></p>'
      . '<p>Mientras el saldo este pendiente no podras hacer pedidos nuevos en la pagina ni en la app.</p>';
    $mailer->send($para, $titulo, $mailer->wrap_message($titulo, $cuerpo));
  }

  /** Cada hora: avisos que no llegaron y pedidos hechos sin verificar la mora. */
  public static function reintentar() {
    if (!CFP_Client::configurado()) return;
    $pendientes = wc_get_orders([
      'limit' => 20,
      'meta_query' => [['key' => self::META_AVISO_PENDIENTE, 'value' => '1']],
    ]);
    foreach ($pendientes as $order) {
      if (!self::avisar_backend($order)) break; // backend caido: proxima hora.
    }

    $sin_verificar = wc_get_orders([
      'limit' => 20,
      'meta_query' => [['key' => self::META_SIN_VERIFICAR, 'value' => '1']],
    ]);
    foreach ($sin_verificar as $order) {
      $r = CFP_Client::consultar_mora($order->get_billing_email(), $order->get_billing_phone(), $order->get_id());
      if (is_wp_error($r)) break;
      $order->delete_meta_data(self::META_SIN_VERIFICAR);
      if (!empty($r['enMora'])) {
        $order->add_order_note('El cliente tenia un saldo pendiente cuando hizo este pedido (no se pudo verificar en el momento). Revisalo en ControlApp > Clientes en mora.');
      }
      $order->save();
    }
  }

  /* ------------------------- 2. pagar el saldo -------------------------- */

  /** Orden + clave del enlace (o del AJAX). null si no coinciden. */
  private static function orden_con_clave($order_id, $key) {
    $order = $order_id ? wc_get_order(absint($order_id)) : null;
    if (!$order || !is_string($key) || $key === '' || !hash_equals($order->get_order_key(), $key)) return null;
    return $order;
  }

  public static function pagina_pagar_saldo() {
    if (empty($_GET['cfp_saldo'])) return; // phpcs:ignore WordPress.Security.NonceVerification
    $order = self::orden_con_clave(
      absint($_GET['cfp_saldo']), // phpcs:ignore WordPress.Security.NonceVerification
      isset($_GET['key']) ? sanitize_text_field(wp_unslash($_GET['key'])) : '' // phpcs:ignore WordPress.Security.NonceVerification
    );
    nocache_headers();
    add_filter('wp_robots', 'wp_robots_no_robots');
    add_filter('pre_get_document_title', function () {
      return 'Pagar saldo – ' . get_bloginfo('name');
    });
    if (!$order) {
      status_header(404);
    }

    get_header();
    echo '<main class="cfp-saldo-pagina" style="max-width:720px;margin:2em auto;padding:0 16px;">';
    echo '<h1>Pagar saldo</h1>';
    if ($order) {
      self::render_panel($order);
    } else {
      echo '<p class="cfp-error">Este enlace no es valido. Revisa el correo que te enviamos o entra a Mi cuenta.</p>';
    }
    echo '</main>';
    get_footer();
    exit;
  }

  private static function render_panel(WC_Order $order) {
    $r = CFP_Client::consultar_saldo($order->get_id(), $order->get_order_key());
    echo '<p>Pedido #' . esc_html($order->get_order_number()) . '</p>';
    if (is_wp_error($r)) {
      $msg = $r->get_error_code() === 'cfp_http_404'
        ? 'Este pedido no tiene saldo pendiente.'
        : $r->get_error_message();
      echo '<p class="cfp-error">' . esc_html($msg) . '</p>';
      return;
    }
    $saldo = $r['saldo'] ?? [];
    $cobro = isset($r['cobro']) && is_array($r['cobro']) ? $r['cobro'] : null;

    if (($saldo['estado'] ?? '') !== 'PENDIENTE') {
      echo '<div class="woocommerce-message">' . esc_html('Este saldo ya esta pagado. ¡Gracias!') . '</div>';
      return;
    }

    $monto = (float) ($saldo['montoSaldo'] ?? 0);
    $vigente = $cobro
      && !in_array((string) ($cobro['estado'] ?? ''), array_merge(CFP_Gateway::ESTADOS_COBRO_CERRADO, ['PAGADO']), true)
      && (empty($cobro['expiraLocalEn']) || strtotime((string) $cobro['expiraLocalEn']) > time());
    if ($vigente && (string) $order->get_meta(self::META_REF) !== (string) $cobro['referenceCode']) {
      $order->update_meta_data(self::META_REF, sanitize_text_field((string) $cobro['referenceCode']));
      $order->save();
    }

    $qr = $vigente ? CFP_Gateway::normalizar_qr($cobro['qrBase64'] ?? '') : '';
    $llave = $vigente ? CFP_Gateway::normalizar_llave($cobro['brebKey'] ?? '') : '';
    $expira = $vigente && !empty($cobro['expiraLocalEn']) ? (int) strtotime((string) $cobro['expiraLocalEn']) : 0;
    $creado = $vigente && !empty($cobro['creadoEn']) ? (int) strtotime((string) $cobro['creadoEn']) : 0;
    $espera = $creado ? max(0, $creado + CFP_Gateway::ESPERA_VERIFICAR_SEG - time()) : 0;

    wp_enqueue_script('cfp-panel', CFP_URL . 'assets/panel.js', [], CFP_VERSION, true);
    wp_localize_script('cfp-panel', 'CFP', [
      'ajaxUrl' => admin_url('admin-ajax.php'),
      'orderId' => $order->get_id(),
      'orderKey' => $order->get_order_key(),
      'nonce' => wp_create_nonce('cfp_saldo_' . $order->get_id()),
      'accionEstado' => 'cfp_saldo_estado',
      'accionRegenerar' => 'cfp_saldo_cobro',
      'esperaVerificar' => $espera,
      'expiraEnSeg' => $expira ? max(0, $expira - time()) : 0,
      'vencido' => !$vigente,
    ]);
    wp_enqueue_style('cfp-panel', CFP_URL . 'assets/panel.css', [], CFP_VERSION);

    echo '<section class="cfp-panel" id="cfp-panel">';
    echo '<h2>Saldo de tu servicio</h2>';
    echo '<p class="cfp-monto">Falta por pagar: <strong>' . wp_kses_post(wc_price($monto)) . '</strong></p>';
    echo '<p class="cfp-saldo">' . esc_html($saldo['servicios'] ?? '') . ' · Total del pedido: '
      . wp_kses_post(wc_price((float) ($saldo['totalOrden'] ?? 0))) . ' · Anticipo pagado: '
      . wp_kses_post(wc_price((float) ($saldo['pagadoAntes'] ?? 0))) . '</p>';

    if ($vigente && $qr !== '') {
      echo '<ol class="cfp-pasos">';
      echo '<li>Abre la app de tu banco o Nequi.</li>';
      echo '<li>Escanea el codigo QR' . ($llave !== '' ? ' o transfiere a la llave Bre-B' : '') . ' <strong>el monto exacto</strong>.</li>';
      echo '<li>Listo: esta pagina se actualiza sola cuando llegue tu pago.</li>';
      echo '</ol>';
      echo '<img class="cfp-qr" alt="Codigo QR para pagar el saldo" src="' . esc_attr($qr) . '" width="240" height="240" />';
      if ($llave !== '') {
        echo '<div class="cfp-llave"><span class="cfp-llave-titulo">Llave Bre-B</span>';
        echo '<code class="cfp-llave-valor" id="cfp-llave">' . esc_html($llave) . '</code>';
        echo '<button type="button" class="button" id="cfp-copiar">Copiar llave</button></div>';
      }
      if ($expira) {
        echo '<p class="cfp-vence">Puedes pagar este codigo hasta el ' . esc_html(wp_date('d/m/Y \a \l\a\s g:i a', $expira)) . '.</p>';
      }
      echo '<p class="cfp-estado" id="cfp-estado" aria-live="polite"><span class="cfp-spinner" aria-hidden="true"></span> Esperando tu pago…</p>';
      echo '<button type="button" class="button" id="cfp-verificar"' . ($espera > 0 ? ' hidden' : '') . '>Ya pague</button>';
    } else {
      echo '<p>Mientras el saldo este pendiente no podras hacer pedidos nuevos en la pagina ni en la app.</p>';
      echo '<p class="cfp-estado" id="cfp-estado" aria-live="polite"></p>';
      echo '<button type="button" class="button alt" id="cfp-regenerar">' . esc_html('Pagar ' . html_entity_decode(wp_strip_all_tags(wc_price($monto)), ENT_QUOTES, 'UTF-8') . ' con Bre-B') . '</button>';
    }
    echo '</section>';
  }

  private static function ajax_orden() {
    $order_id = isset($_POST['order_id']) ? absint($_POST['order_id']) : 0;
    $key = isset($_POST['order_key']) ? sanitize_text_field(wp_unslash($_POST['order_key'])) : '';
    $nonce = isset($_POST['nonce']) ? sanitize_text_field(wp_unslash($_POST['nonce'])) : '';
    $order = self::orden_con_clave($order_id, $key);
    if (!$order || !wp_verify_nonce($nonce, 'cfp_saldo_' . $order_id)) {
      wp_send_json_error(['message' => 'No pudimos validar tu pedido.'], 403);
    }
    return $order;
  }

  private static function limitar($accion, WC_Order $order, $segundos) {
    $clave = 'cfp_saldo_' . $accion . '_' . $order->get_id();
    if (get_transient($clave)) wp_send_json_error(['message' => 'Espera unos segundos antes de volver a intentarlo.'], 429);
    set_transient($clave, 1, $segundos);
  }

  private static function responder_pagado(WC_Order $order) {
    wp_send_json_success(['pagado' => true, 'mensaje' => 'Saldo pagado. ¡Gracias!', 'redirigir' => self::url_pago($order)]);
  }

  /** Lee la orden LOCAL (el backend la marca al confirmar); con verificar=1 consulta a Factus. */
  public static function ajax_estado() {
    $order = self::ajax_orden();
    if (!self::pendiente($order)) self::responder_pagado($order);
    if (empty($_POST['verificar'])) wp_send_json_success(['pagado' => false]);

    self::limitar('verificar', $order, 10);
    $ref = (string) $order->get_meta(self::META_REF);
    if ($ref === '') wp_send_json_success(['pagado' => false, 'vencido' => true]);
    $cobro = CFP_Client::verificar_cobro($ref);
    if (is_wp_error($cobro)) wp_send_json_error(['message' => $cobro->get_error_message()], 502);

    $order = wc_get_order($order->get_id());
    if (!self::pendiente($order)) self::responder_pagado($order);
    if (!empty($cobro['pagado'])) {
      wp_send_json_success(['pagado' => false, 'mensaje' => 'Recibimos tu pago, lo estamos confirmando…']);
    }
    if (in_array($cobro['estado'] ?? '', CFP_Gateway::ESTADOS_COBRO_CERRADO, true)) {
      wp_send_json_success(['pagado' => false, 'vencido' => true]);
    }
    wp_send_json_success(['pagado' => false, 'mensaje' => 'Todavia no vemos el pago. Si ya pagaste, espera unos segundos: se confirma solo.']);
  }

  /** "Pagar con Bre-B": el backend crea el recaudo por lo que falta (o devuelve el vigente). */
  public static function ajax_cobro() {
    $order = self::ajax_orden();
    if (!self::pendiente($order)) self::responder_pagado($order);
    self::limitar('cobro', $order, 15);
    $r = CFP_Client::cobrar_saldo($order->get_id(), $order->get_order_key());
    if (is_wp_error($r)) wp_send_json_error(['message' => $r->get_error_message()], 502);
    if (!empty($r['cobro']['referenceCode'])) {
      $order->update_meta_data(self::META_REF, sanitize_text_field((string) $r['cobro']['referenceCode']));
      $order->add_order_note('El cliente genero el codigo para pagar el saldo: ' . sanitize_text_field((string) $r['cobro']['referenceCode']));
      $order->save();
    }
    wp_send_json_success(['recargar' => true]);
  }

  /* ----------------------------- Mi cuenta ------------------------------ */

  public static function accion_mis_pedidos($acciones, $order) {
    if ($order instanceof WC_Order && self::pendiente($order)) {
      $acciones['cfp_pagar_saldo'] = ['url' => self::url_pago($order), 'name' => 'Pagar saldo'];
    }
    return $acciones;
  }

  public static function aviso_en_pedido($order) {
    if (!($order instanceof WC_Order) || !self::pendiente($order)) return;
    echo '<div class="woocommerce-info">' . esc_html(sprintf(
      'Falta pagar el saldo de %s de este servicio.',
      html_entity_decode(wp_strip_all_tags(wc_price((float) $order->get_meta(self::META_MONTO))), ENT_QUOTES, 'UTF-8')
    )) . ' <a class="button" href="' . esc_url(self::url_pago($order)) . '">Pagar saldo</a></div>';
  }

  /* ------------------------ 3. bloqueo por mora ------------------------- */

  /**
   * Consulta la mora de quien compra: correo y telefono de facturacion, y el
   * correo de la cuenta si inicio sesion. null = no se pudo consultar.
   */
  private static function consultar($correo, $telefono) {
    $r = CFP_Client::consultar_mora($correo, $telefono);
    if (is_wp_error($r)) return null;
    $usuario = wp_get_current_user();
    if (empty($r['enMora']) && $usuario && $usuario->exists() && strcasecmp($usuario->user_email, (string) $correo) !== 0) {
      $r2 = CFP_Client::consultar_mora($usuario->user_email, '');
      if (!is_wp_error($r2)) $r = $r2;
    }
    return $r;
  }

  /**
   * Mensaje del bloqueo. El monto y el enlace de pago solo se muestran si la
   * orden en mora es de la cuenta que esta comprando: a quien escriba el
   * correo de otra persona no se le dice cuanto debe ni se le da su enlace.
   */
  private static function mensaje_mora(array $r) {
    $propia = null;
    $usuario_id = get_current_user_id();
    if ($usuario_id) {
      foreach ((array) ($r['saldos'] ?? []) as $s) {
        $o = wc_get_order(absint($s['wooOrderId'] ?? 0));
        if ($o && (int) $o->get_customer_id() === $usuario_id) { $propia = $o; break; }
      }
    }
    if ($propia) {
      return sprintf(
        'Tienes un saldo pendiente de %s por un servicio que ya te prestamos. Págalo para seguir haciendo pedidos: <a href="%s">Pagar saldo</a>.',
        wp_kses_post(wc_price((float) ($r['total'] ?? 0))),
        esc_url(self::url_pago($propia))
      );
    }
    return 'Hay un saldo pendiente de un servicio asociado a este correo o telefono. Para seguir haciendo pedidos, págalo con el enlace que te enviamos por correo o escríbenos.';
  }

  public static function validar_checkout_clasico($data, $errores) {
    self::$sin_verificar = false;
    if (!CFP_Client::configurado()) return;
    $r = self::consultar($data['billing_email'] ?? '', $data['billing_phone'] ?? '');
    if ($r === null) {
      // El servidor no respondio: se deja pedir y se revisa despues.
      self::$sin_verificar = true;
      return;
    }
    if (!empty($r['enMora'])) $errores->add('cfp_mora', self::mensaje_mora($r));
  }

  public static function marcar_sin_verificar($order) {
    if (!self::$sin_verificar || !($order instanceof WC_Order)) return;
    self::$sin_verificar = false;
    $order->update_meta_data(self::META_SIN_VERIFICAR, '1');
    $order->add_order_note('No se pudo verificar si el cliente tenia saldos pendientes (el servidor de pagos no respondio). Se revisa automaticamente.');
    $order->save();
  }

  public static function validar_checkout_bloques($order) {
    if (!CFP_Client::configurado() || !($order instanceof WC_Order)) return;
    $r = self::consultar($order->get_billing_email(), $order->get_billing_phone());
    if ($r === null) {
      $order->update_meta_data(self::META_SIN_VERIFICAR, '1');
      $order->add_order_note('No se pudo verificar si el cliente tenia saldos pendientes (el servidor de pagos no respondio). Se revisa automaticamente.');
      $order->save();
      return;
    }
    if (!empty($r['enMora'])) {
      throw new \Automattic\WooCommerce\StoreApi\Exceptions\RouteException('cfp_mora', wp_strip_all_tags(self::mensaje_mora($r)), 403);
    }
  }
}
