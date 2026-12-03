<?php
if (!defined('ABSPATH')) exit;

/**
 * Metodo de pago "Bre-B (QR o llave)".
 *
 * 1. Al "Realizar el pedido", process_payment le pide el cobro al backend (que
 *    a su vez lo crea en Factus Pay) y lleva al cliente a la pagina de pago del
 *    pedido, donde ve el QR, la llave Bre-B y el monto.
 * 2. El cliente paga desde su banco o Nequi. Factus avisa al backend (webhook),
 *    el backend confirma el recaudo consultando la API de Factus y marca la
 *    orden pagada por la API REST (processing + set_paid + transaction_id).
 * 3. La pagina de pago lee la orden LOCAL cada pocos segundos y, al verla
 *    pagada, lleva al cliente a "Pedido recibido".
 *
 * Este plugin nunca marca una orden como pagada por su cuenta ni habla con
 * Factus: todo pasa por el backend de ControlApp (ver CFP_Client).
 */
class CFP_Gateway extends WC_Payment_Gateway {
  const ID = 'controlapp_factus';
  const META_REF = '_cfp_reference';
  // Hasta cuando se puede pagar el QR vigente (timestamp). Mientras tanto la
  // orden no se cancela sola: ver no_cancelar_si_puede_pagarse.
  const META_EXPIRA = '_cfp_expira';
  // Lo que se cobra por Bre-B: el total, o el anticipo de los servicios con
  // anticipo (lo decide el backend leyendo la orden, ver montoACobrarWoo).
  const META_MONTO = '_cfp_monto';
  // Limites de Factus Pay para un cobro (COP), segun su doc del 2026-10-14.
  // Deben coincidir con FACTUS_MONTO_MIN_COP/MAX_COP del backend.
  const MONTO_MIN = 1000;
  const MONTO_MAX = 12100000;
  // "Ya pague" aparece como respaldo pasado este tiempo desde que se genero el
  // codigo, igual que en la app: antes el pago se confirma solo.
  const ESPERA_VERIFICAR_SEG = 120;
  const ESTADOS_COBRO_CERRADO = ['VENCIDO', 'FALLIDO', 'ERROR', 'ABANDONADO'];

  const TITULO = 'Bre-B: paga con QR o llave';
  const DESCRIPCION = 'Al confirmar tu pedido te mostramos un codigo QR y una llave Bre-B para pagar desde la app de tu banco o Nequi. Tu pedido se confirma solo, sin enviar comprobantes.';

  public function __construct() {
    $this->id = self::ID;
    $this->method_title = 'Bre-B con QR (Factus Pay)';
    $this->method_description = 'El cliente paga escaneando un QR o con la llave Bre-B del cobro y el pedido se confirma solo. Requiere CONTROLAPP_PAGOS_URL y CONTROLAPP_PAGOS_SECRET en wp-config.php.';
    $this->has_fields = false;
    $this->supports = ['products'];
    $this->order_button_text = 'Continuar al pago';

    $this->init_form_fields();
    $this->init_settings();
    $this->title = $this->get_option('title', self::TITULO);
    $this->description = $this->get_option('description', self::DESCRIPCION);
    $this->enabled = $this->get_option('enabled', 'no');

    add_action('woocommerce_update_options_payment_gateways_' . $this->id, [$this, 'process_admin_options']);
  }

  public function init_form_fields() {
    $this->form_fields = [
      'enabled' => ['title' => 'Activar', 'type' => 'checkbox', 'label' => 'Activar el pago con Bre-B (QR o llave)', 'default' => 'no'],
      'title' => ['title' => 'Titulo', 'type' => 'text', 'default' => self::TITULO],
      'description' => ['title' => 'Descripcion', 'type' => 'textarea', 'default' => self::DESCRIPCION],
    ];
  }

  /** Solo si esta configurado, es COP y el total cabe en los limites de Factus. */
  public function is_available() {
    if (!parent::is_available()) return false;
    if (!CFP_Client::configurado()) return false;
    if (get_woocommerce_currency() !== 'COP') return false;
    if (function_exists('WC') && WC()->cart) {
      $total = (float) WC()->cart->get_total('edit');
      if ($total > 0 && ($total < self::MONTO_MIN || $total > self::MONTO_MAX)) return false;
    }
    return true;
  }

  public function process_payment($order_id) {
    $order = wc_get_order($order_id);
    if (!$order) {
      wc_add_notice('No encontramos tu pedido.', 'error');
      return ['result' => 'failure'];
    }

    $cobro = CFP_Client::crear_cobro($order->get_id(), $order->get_order_key());
    if (is_wp_error($cobro)) {
      wc_add_notice($cobro->get_error_message(), 'error');
      return ['result' => 'failure'];
    }

    self::guardar_cobro($order, $cobro);
    // Sigue "pendiente de pago": solo el backend, tras confirmar el recaudo con
    // Factus, la pasa a "procesando". El carrito se vacia cuando quede pagada.
    $nota = 'Esperando el pago con Bre-B (Factus Pay): ' . $cobro['referenceCode'];
    if ($order->has_status('pending')) {
      $order->add_order_note($nota);
    } else {
      $order->update_status('pending', $nota);
    }
    $order->save();

    // Pagina de pago del pedido (no la de "pedido recibido"): ahi esta el QR.
    return ['result' => 'success', 'redirect' => $order->get_checkout_payment_url(true)];
  }

  private static function guardar_cobro(WC_Order $order, array $cobro) {
    $order->update_meta_data(self::META_REF, sanitize_text_field((string) ($cobro['referenceCode'] ?? '')));
    $order->update_meta_data(self::META_MONTO, (float) ($cobro['montoEsperado'] ?? 0));
    $expira = !empty($cobro['expiraLocalEn']) ? strtotime((string) $cobro['expiraLocalEn']) : false;
    if ($expira) {
      $order->update_meta_data(self::META_EXPIRA, (int) $expira);
    } else {
      $order->delete_meta_data(self::META_EXPIRA);
    }
  }

  public static function init_hooks() {
    add_action('woocommerce_receipt_' . self::ID, [__CLASS__, 'render_panel']);
    add_action('woocommerce_thankyou_' . self::ID, [__CLASS__, 'render_panel']);
    add_filter('woocommerce_thankyou_order_received_text', [__CLASS__, 'texto_pedido_recibido'], 10, 2);
    add_filter('woocommerce_cancel_unpaid_order', [__CLASS__, 'no_cancelar_si_puede_pagarse'], 10, 2);
    add_filter('woocommerce_valid_order_statuses_for_cancel', [__CLASS__, 'estados_cancelables'], 10, 2);
    // Plugin de reservas (cl-servicios-reserva): con una pasarela real no pone
    // la orden "en espera de comprobante" ni pide el comprobante por WhatsApp.
    add_filter('clsr_real_payment_gateways', function ($ids) {
      $ids = is_array($ids) ? $ids : [];
      $ids[] = self::ID;
      return $ids;
    });
    add_action('wp_ajax_cfp_estado', [__CLASS__, 'ajax_estado']);
    add_action('wp_ajax_nopriv_cfp_estado', [__CLASS__, 'ajax_estado']);
    add_action('wp_ajax_cfp_regenerar', [__CLASS__, 'ajax_regenerar']);
    add_action('wp_ajax_nopriv_cfp_regenerar', [__CLASS__, 'ajax_regenerar']);
  }

  /* ------------------------- cancelaciones ------------------------- */

  /**
   * Factus no hace reversos: un pago que llega con la orden ya cancelada hay
   * que devolverlo a mano. Por eso:
   * - WooCommerce cancela los pedidos sin pagar al pasar "Mantener inventario"
   *   (60 min por defecto), pero el QR vale 24 h: mientras se pueda pagar, no
   *   se cancela. Vencido, se pregunta al backend antes de dejarlo cancelar.
   * - Si el cliente cancela el pedido desde "Mi cuenta", se consulta a Factus
   *   antes (igual que en la app): si ya pago, la cancelacion se rechaza.
   */
  public static function no_cancelar_si_puede_pagarse($cancelar, $order) {
    if (!$cancelar || !($order instanceof WC_Order) || $order->get_payment_method() !== self::ID) return $cancelar;
    if ((int) $order->get_meta(self::META_EXPIRA) > time()) return false;
    // Pagado, o el backend no respondio: se deja para la proxima pasada.
    return self::pagado_segun_factus($order) === false;
  }

  public static function estados_cancelables($estados, $order = null) {
    if (!($order instanceof WC_Order) || $order->get_payment_method() !== self::ID) return $estados;
    // Solo al cancelar de verdad, no al pintar el boton "Cancelar" en Mi cuenta.
    if (empty($_GET['cancel_order'])) return $estados; // phpcs:ignore WordPress.Security.NonceVerification
    return self::pagado_segun_factus($order) === false ? $estados : [];
  }

  /** true/false segun Factus (via backend), o null si no se pudo saber. */
  private static function pagado_segun_factus(WC_Order $order) {
    $ref = (string) $order->get_meta(self::META_REF);
    if ($ref === '') return false;
    $cobro = CFP_Client::verificar_cobro($ref);
    // El backend no conoce el cobro: no hay nada que se pueda pagar.
    if (is_wp_error($cobro)) return $cobro->get_error_code() === 'cfp_http_404' ? false : null;
    return !empty($cobro['pagado']);
  }

  /* ---------------------------- panel del QR ---------------------------- */

  public static function normalizar_qr($qr) {
    if (!is_string($qr) || $qr === '') return '';
    if (strpos($qr, 'data:image/png;base64,') !== 0) $qr = 'data:image/png;base64,' . $qr;
    return preg_match('#^data:image/png;base64,[A-Za-z0-9+/=]+$#', $qr) ? $qr : '';
  }

  public static function normalizar_llave($llave) {
    $llave = is_string($llave) ? trim($llave) : '';
    return preg_match('/^@?[A-Za-z0-9._-]{3,64}$/', $llave) ? $llave : '';
  }

  /** Saldo que queda despues de pagar `monto` (0 si se cobra el total). */
  private static function saldo(WC_Order $order, $monto) {
    $saldo = round((float) $order->get_total() - (float) $monto, 2);
    return $monto > 0 && $saldo >= 1 ? $saldo : 0.0;
  }

  /** "Pedido recibido" de una orden que aun no se paga: que no parezca que ya esta lista. */
  public static function texto_pedido_recibido($texto, $order) {
    if ($order instanceof WC_Order && $order->get_payment_method() === self::ID && !$order->is_paid()) {
      $falta = self::saldo($order, (float) $order->get_meta(self::META_MONTO)) > 0 ? 'el anticipo' : 'el pago';
      return 'Tu pedido esta reservado, pero aun falta ' . $falta . '. Paga con el codigo QR o la llave Bre-B de abajo.';
    }
    return $texto;
  }

  public static function render_panel($order_id) {
    $order = wc_get_order($order_id);
    if (!$order || $order->get_payment_method() !== self::ID) return;

    if ($order->is_paid()) {
      $monto = (float) $order->get_meta(self::META_MONTO);
      $saldo = self::saldo($order, $monto);
      if ($saldo > 0) {
        // Texto plano: el aviso de WooCommerce es flex y pegaria el precio al texto.
        $precio = function ($valor) { return html_entity_decode(wp_strip_all_tags(wc_price($valor)), ENT_QUOTES, 'UTF-8'); };
        echo '<div class="woocommerce-message">' . esc_html(
          'Recibimos tu anticipo de ' . $precio($monto) . '. Saldo pendiente: ' . $precio($saldo) . '. ¡Gracias por tu reserva!'
        ) . '</div>';
      } else {
        echo '<div class="woocommerce-message">Pago confirmado. ¡Gracias por tu compra!</div>';
      }
      return;
    }

    $ref = (string) $order->get_meta(self::META_REF);
    $cobro = $ref !== '' ? CFP_Client::obtener_cobro($ref) : new WP_Error('cfp_sin_ref', 'Aun no hay un codigo QR para este pedido.');

    $qr = '';
    $llave = '';
    $vencido = true;
    $expira = 0;
    $espera_verificar = 0;
    if (!is_wp_error($cobro)) {
      $qr = self::normalizar_qr($cobro['qrBase64'] ?? '');
      $llave = self::normalizar_llave($cobro['brebKey'] ?? '');
      $expira = !empty($cobro['expiraLocalEn']) ? (int) strtotime((string) $cobro['expiraLocalEn']) : 0;
      // "failed": Factus rechazo el pago (el backend lo refleja en la orden).
      $vencido = in_array((string) ($cobro['estado'] ?? ''), self::ESTADOS_COBRO_CERRADO, true)
        || ($expira && $expira <= time())
        || $order->has_status('failed');
      $creado = !empty($cobro['creadoEn']) ? (int) strtotime((string) $cobro['creadoEn']) : 0;
      $espera_verificar = $creado ? max(0, $creado + self::ESPERA_VERIFICAR_SEG - time()) : 0;
      if ($expira && (int) $order->get_meta(self::META_EXPIRA) !== $expira) {
        // El backend ajusta la vigencia a lo que diga Factus (qr_expires_at).
        $order->update_meta_data(self::META_EXPIRA, $expira);
        $order->save();
      }
    }

    wp_enqueue_script('cfp-panel', CFP_URL . 'assets/panel.js', [], CFP_VERSION, true);
    wp_localize_script('cfp-panel', 'CFP', [
      'ajaxUrl' => admin_url('admin-ajax.php'),
      'orderId' => $order->get_id(),
      'orderKey' => $order->get_order_key(),
      'nonce' => wp_create_nonce('cfp_' . $order->get_id()),
      'esperaVerificar' => $espera_verificar,
      'expiraEnSeg' => $expira ? max(0, $expira - time()) : 0,
      'vencido' => $vencido,
    ]);
    wp_enqueue_style('cfp-panel', CFP_URL . 'assets/panel.css', [], CFP_VERSION);

    echo '<section class="cfp-panel" id="cfp-panel">';
    echo '<h2>Paga con Bre-B</h2>';

    if (is_wp_error($cobro)) {
      echo '<p class="cfp-error">' . esc_html($cobro->get_error_message()) . '</p>';
    } else {
      $monto = (float) ($cobro['montoEsperado'] ?? 0);
      $saldo = self::saldo($order, $monto);
      if ($saldo > 0) {
        echo '<p class="cfp-monto">Anticipo a pagar ahora: <strong>' . wp_kses_post(wc_price($monto)) . '</strong></p>';
        echo '<p class="cfp-saldo">Total del pedido: ' . wp_kses_post(wc_price((float) $order->get_total()))
          . ' · Saldo pendiente: ' . wp_kses_post(wc_price($saldo)) . '</p>';
      } else {
        echo '<p class="cfp-monto">Total a pagar: <strong>' . wp_kses_post(wc_price($monto)) . '</strong></p>';
      }
      if ((float) $order->get_meta(self::META_MONTO) !== $monto) {
        $order->update_meta_data(self::META_MONTO, $monto);
        $order->save();
      }
      if ($vencido) {
        echo '<p class="cfp-error">Este codigo ya no es valido. Genera uno nuevo para pagar.</p>';
      } elseif ($qr === '') {
        echo '<p>Estamos generando tu codigo QR…</p>';
      } else {
        echo '<ol class="cfp-pasos">';
        echo '<li>Abre la app de tu banco o Nequi.</li>';
        echo '<li>Escanea el codigo QR' . ($llave !== '' ? ' o transfiere a la llave Bre-B' : '') . ' <strong>el monto exacto</strong>.</li>';
        echo '<li>Listo: esta pagina se actualiza sola cuando llegue tu pago.</li>';
        echo '</ol>';
        echo '<img class="cfp-qr" alt="Codigo QR para pagar" src="' . esc_attr($qr) . '" width="240" height="240" />';
        if ($llave !== '') {
          echo '<div class="cfp-llave">';
          echo '<span class="cfp-llave-titulo">Llave Bre-B</span>';
          echo '<code class="cfp-llave-valor" id="cfp-llave">' . esc_html($llave) . '</code>';
          echo '<button type="button" class="button" id="cfp-copiar">Copiar llave</button>';
          echo '</div>';
        }
        if ($expira) {
          echo '<p class="cfp-vence">Puedes pagar este codigo hasta el ' . esc_html(wp_date('d/m/Y \a \l\a\s g:i a', $expira)) . '.</p>';
        }
      }
    }

    echo '<p class="cfp-estado" id="cfp-estado" aria-live="polite">';
    if (!$vencido && $qr !== '') echo '<span class="cfp-spinner" aria-hidden="true"></span> Esperando tu pago…';
    echo '</p>';
    if ($vencido) {
      echo '<button type="button" class="button alt" id="cfp-regenerar">Generar codigo nuevo</button>';
    } else {
      echo '<button type="button" class="button" id="cfp-verificar"' . ($espera_verificar > 0 ? ' hidden' : '') . '>Ya pague</button>';
    }
    echo '</section>';
  }

  /* ------------------------------- AJAX -------------------------------- */

  /** Valida nonce, clave de la orden y metodo de pago. Devuelve la orden o responde con error. */
  private static function orden_autorizada() {
    $order_id = isset($_POST['order_id']) ? absint($_POST['order_id']) : 0;
    $key = isset($_POST['order_key']) ? sanitize_text_field(wp_unslash($_POST['order_key'])) : '';
    $nonce = isset($_POST['nonce']) ? sanitize_text_field(wp_unslash($_POST['nonce'])) : '';

    $order = $order_id ? wc_get_order($order_id) : null;
    if (
      !$order ||
      !wp_verify_nonce($nonce, 'cfp_' . $order_id) ||
      !hash_equals($order->get_order_key(), $key) ||
      $order->get_payment_method() !== self::ID
    ) {
      wp_send_json_error(['message' => 'No pudimos validar tu pedido.'], 403);
    }
    return $order;
  }

  /** Limite por orden para lo que llega al backend (y de ahi a Factus). */
  private static function limitar($accion, WC_Order $order, $segundos) {
    $clave = 'cfp_' . $accion . '_' . $order->get_id();
    if (get_transient($clave)) {
      wp_send_json_error(['message' => 'Espera unos segundos antes de volver a intentarlo.'], 429);
    }
    set_transient($clave, 1, $segundos);
  }

  private static function respuesta_pagado(WC_Order $order) {
    wp_send_json_success([
      'pagado' => true,
      'mensaje' => 'Pago confirmado. Te llevamos a tu pedido…',
      'redirigir' => $order->get_checkout_order_received_url(),
    ]);
  }

  /**
   * Estado de la orden. Sin "verificar" solo lee la orden LOCAL (no llama al
   * backend): el backend la actualiza solo cuando Factus confirma el pago. Con
   * "verificar=1" (boton "Ya pague") le pide al backend consultar a Factus ya.
   */
  public static function ajax_estado() {
    $order = self::orden_autorizada();
    if ($order->is_paid()) self::respuesta_pagado($order);
    // Pago rechazado, o pedido cancelado mientras el cliente esperaba: se
    // recarga para mostrar "Generar codigo nuevo" o el aviso de WooCommerce.
    if ($order->has_status('failed') || !$order->needs_payment()) {
      wp_send_json_success(['pagado' => false, 'vencido' => true]);
    }

    if (empty($_POST['verificar'])) {
      wp_send_json_success(['pagado' => false]);
    }

    self::limitar('verificar', $order, 10);
    $ref = (string) $order->get_meta(self::META_REF);
    if ($ref === '') wp_send_json_success(['pagado' => false, 'vencido' => true]);

    $cobro = CFP_Client::verificar_cobro($ref);
    if (is_wp_error($cobro)) wp_send_json_error(['message' => $cobro->get_error_message()], 502);

    // Si Factus ya lo confirmo, el backend actualiza la orden por REST en ese
    // mismo instante: se relee para responder el estado real.
    $order = wc_get_order($order->get_id());
    if ($order->is_paid()) self::respuesta_pagado($order);
    if (!empty($cobro['pagado'])) {
      wp_send_json_success(['pagado' => false, 'mensaje' => 'Recibimos tu pago, estamos confirmando tu pedido…']);
    }
    if (in_array($cobro['estado'] ?? '', self::ESTADOS_COBRO_CERRADO, true)) {
      wp_send_json_success(['pagado' => false, 'vencido' => true]);
    }
    wp_send_json_success([
      'pagado' => false,
      'mensaje' => 'Todavia no vemos el pago. Si ya pagaste, espera unos segundos: se confirma solo.',
    ]);
  }

  public static function ajax_regenerar() {
    $order = self::orden_autorizada();
    if ($order->is_paid()) self::respuesta_pagado($order);
    if (!$order->needs_payment()) {
      wp_send_json_error(['message' => 'Este pedido ya no se puede pagar. Si necesitas ayuda, contactanos.'], 409);
    }
    self::limitar('regenerar', $order, 15);

    // El backend devuelve el cobro vigente si aun hay uno: no se crea un
    // segundo QR que se pueda pagar a la vez.
    $cobro = CFP_Client::crear_cobro($order->get_id(), $order->get_order_key());
    if (is_wp_error($cobro)) wp_send_json_error(['message' => $cobro->get_error_message()], 502);

    $anterior = (string) $order->get_meta(self::META_REF);
    self::guardar_cobro($order, $cobro);
    $nota = $anterior === (string) $cobro['referenceCode']
      ? 'El cliente volvio a pedir el codigo; sigue vigente el mismo: ' . $cobro['referenceCode']
      : 'Nuevo codigo QR generado: ' . $cobro['referenceCode'];
    if ($order->has_status('failed')) {
      $order->update_status('pending', $nota);
    } else {
      $order->add_order_note($nota);
    }
    $order->save();
    wp_send_json_success(['recargar' => true]);
  }
}
