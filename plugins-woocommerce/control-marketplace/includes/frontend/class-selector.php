<?php
/**
 * Selector de operario en la ficha de producto e integracion con el carrito
 * y el pedido. Se engancha a los MISMOS hooks de WooCommerce que ya usa
 * cl-servicios-reserva, en una prioridad posterior (20 en vez de 10) para
 * que nuestros datos se guarden despues de los suyos -nunca se edita
 * cl-servicios-reserva para esto, es el patron "complementario por hooks"
 * del plan.
 *
 * Solo aparece en productos que YA son un servicio con reserva
 * (_clsr_enabled = yes, meta de cl-servicios-reserva) Y que ademas tienen al
 * menos una habilidad clmk_habilidad asignada. Un producto sin habilidades
 * asignadas queda exactamente como esta hoy, sin selector -es la garantia de
 * "no romper el flujo comercial actual" del plan.
 *
 * El cliente YA NO elige operario (decision de operacion, 2026-10): el pedido
 * llega sin operario y el equipo lo asigna internamente desde el pedido en
 * wp-admin (CLMK_Asignacion) o por POST /clmk/v1/reservas/{id}/operario. En
 * la ficha solo se muestra una nota explicandolo. El selector original sigue
 * aqui detras del filtro 'clmk_cliente_elige_operario' por si se quiere
 * volver a ofrecer.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Selector {
  public static function init() {
    add_action('wp_enqueue_scripts', [__CLASS__, 'enqueue_assets']);
    add_action('woocommerce_before_add_to_cart_button', [__CLASS__, 'render_selector'], 15);
    add_filter('woocommerce_add_to_cart_validation', [__CLASS__, 'validar_add_to_cart'], 20, 3);
    add_filter('woocommerce_add_cart_item_data', [__CLASS__, 'add_cart_item_data'], 20, 3);
    add_filter('woocommerce_get_item_data', [__CLASS__, 'display_cart_item_data'], 20, 2);
    add_action('woocommerce_checkout_create_order_line_item', [__CLASS__, 'save_order_item_meta'], 20, 4);
    add_action('woocommerce_checkout_order_processed', [__CLASS__, 'sync_reservas_pedido'], 20, 3);
    add_action('woocommerce_rest_insert_shop_order_object', [__CLASS__, 'sync_reservas_pedido_rest'], 20, 3);
    add_action('woocommerce_order_status_changed', [__CLASS__, 'sync_estado_reserva_con_pedido'], 20, 4);
  }

  public static function cliente_elige_operario() {
    return (bool) apply_filters('clmk_cliente_elige_operario', false);
  }

  private static function es_servicio_con_reserva($product_id) {
    return get_post_meta($product_id, '_clsr_enabled', true) === 'yes';
  }

  private static function producto_habilitado($product_id) {
    if (!self::es_servicio_con_reserva($product_id)) return false;
    return !empty(CLMK_Taxonomias::habilidades_de_producto($product_id));
  }

  public static function enqueue_assets() {
    if (!self::cliente_elige_operario()) return;
    if (!is_product()) return;
    $product = function_exists('wc_get_product') ? wc_get_product(absint(get_queried_object_id())) : false;
    if (!$product || !is_a($product, 'WC_Product')) return;
    if (!self::producto_habilitado($product->get_id())) return;

    wp_enqueue_script(
      'clmk-selector-operario',
      CLMK_PLUGIN_URL.'assets/js/selector-operario.js',
      ['jquery'],
      CLMK_VERSION,
      true
    );

    wp_localize_script('clmk-selector-operario', 'CLMK_SELECTOR', [
      'availabilityUrl' => esc_url_raw(rest_url('clmk/v1/productos/'.$product->get_id().'/operarios-disponibles')),
      'messages' => [
        'cargando' => 'Buscando operarios disponibles…',
        'sinOperarios' => 'No hay operarios disponibles para esa fecha. Puedes continuar y te asignaremos uno.',
        'sinCalificaciones' => 'Sin calificaciones aún',
        'error' => 'No se pudo consultar la disponibilidad de operarios.',
      ],
    ]);
  }

  public static function render_selector() {
    global $product;
    if (!$product || !is_a($product, 'WC_Product')) return;

    if (!self::cliente_elige_operario()) {
      if (!self::es_servicio_con_reserva($product->get_id())) return;
      echo '<div class="clmk-asignacion-nota" style="margin:14px 0;padding:12px 14px;border:1px solid #eee;border-radius:10px;font-size:14px;line-height:1.5;">';
      echo '<strong>Nosotros asignamos a tu operario.</strong> ';
      echo 'Elige la fecha y el turno; nuestro equipo asigna al operario o técnico adecuado para tu servicio y te confirma antes de la visita.';
      echo '</div>';
      return;
    }

    if (!self::producto_habilitado($product->get_id())) return;

    echo '<div class="clmk-selector-wrap" style="margin:14px 0;padding:14px;border:1px solid #eee;border-radius:10px;">';
    echo '<h3 style="margin:0 0 10px;font-size:16px;">¿Quién te gustaría que te atienda?</h3>';
    echo '<label style="display:block;margin:8px 0;">';
    echo '<input type="radio" name="clmk_operario_id" value="" checked> Cualquier operario disponible (recomendado)';
    echo '</label>';
    echo '<div id="clmk-selector-status" style="color:#666;font-size:13px;"></div>';
    echo '<div id="clmk-lista-operarios"></div>';
    echo '</div>';
  }

  public static function validar_add_to_cart($passed, $product_id, $qty) {
    if (!$passed) return $passed;
    if (!self::cliente_elige_operario()) return $passed;
    if (!self::producto_habilitado($product_id)) return $passed;

    $operario_id = absint($_POST['clmk_operario_id'] ?? 0);
    if (!$operario_id) return $passed; // "cualquiera": nada que validar aqui.

    $fecha = sanitize_text_field($_POST['clsr_date'] ?? '');
    $slot = sanitize_key($_POST['clsr_slot'] ?? '');
    if (!$fecha) return $passed; // cl-servicios-reserva ya rechaza esto por su cuenta.

    [$hora_inicio, $hora_fin] = CLMK_Reservas::horario_de_slot($slot);
    $buffer = (int) apply_filters('clmk_buffer_desplazamiento_minutos', 0, $product_id);

    if (!CLMK_Disponibilidad::esta_disponible($operario_id, $fecha, $hora_inicio, $hora_fin, $buffer)) {
      wc_add_notice('El operario que elegiste ya no está disponible para esa fecha. Elige otro o continúa con "Cualquier operario disponible".', 'error');
      return false;
    }

    return $passed;
  }

  public static function add_cart_item_data($cart_item_data, $product_id, $variation_id) {
    // Aunque alguien envie clmk_operario_id a mano en el POST, se ignora: el
    // operario solo lo asigna el equipo.
    if (!self::cliente_elige_operario()) return $cart_item_data;
    if (!self::producto_habilitado($product_id)) return $cart_item_data;

    $operario_id = absint($_POST['clmk_operario_id'] ?? 0);
    $cart_item_data['clmk'] = ['operario_id' => $operario_id ?: null];

    return $cart_item_data;
  }

  public static function display_cart_item_data($item_data, $cart_item) {
    if (empty($cart_item['clmk']['operario_id'])) return $item_data;

    $operario = CLMK_Operario_Repo::obtener($cart_item['clmk']['operario_id']);
    if (!$operario) return $item_data;

    $item_data[] = [
      'key' => 'Operario',
      'value' => esc_html($operario->nombres),
    ];
    return $item_data;
  }

  public static function save_order_item_meta($item, $cart_item_key, $values, $order) {
    if (empty($values['clmk']['operario_id'])) return;
    $item->add_meta_data('_clmk_operario_id', absint($values['clmk']['operario_id']));
  }

  public static function sync_reservas_pedido($order_id, $posted_data, $order) {
    if (!$order) $order = wc_get_order($order_id);
    self::sincronizar_reservas($order);
  }

  public static function sync_reservas_pedido_rest($order, $request, $creating) {
    if ($creating) self::sincronizar_reservas($order);
  }

  private static function sincronizar_reservas($order) {
    if (!$order || !is_a($order, 'WC_Order')) return;

    foreach ($order->get_items('line_item') as $item) {
      $fecha = (string) $item->get_meta('Fecha del servicio');
      if ($fecha === '') continue; // no es un item con reserva de servicio.

      $operario_id = absint($item->get_meta('_clmk_operario_id'));
      $slot_id = sanitize_key($item->get_meta('_clsr_slot_id') ?: $item->get_meta('Turno') ?: '');

      CLMK_Reservas::sincronizar_desde_item([
        'order_id' => $order->get_id(),
        'order_item_id' => $item->get_id(),
        'product_id' => $item->get_product_id(),
        'operario_id' => $operario_id,
        'customer_id' => $order->get_customer_id(),
        'fecha' => $fecha,
        'slot_id' => $slot_id,
        'estado' => CLMK_Reserva_Estados::PENDIENTE,
      ]);
    }
  }

  /**
   * Traduce el estado del pedido de WooCommerce al estado de cada reserva
   * asociada: pago confirmado -> confirmada; cancelado/reembolsado/fallido ->
   * cancelada. "en_curso" y "completada" los decide el propio operario desde
   * su panel (Fase 6) -el pedido pagado no implica que el servicio ya se
   * haya prestado.
   */
  public static function sync_estado_reserva_con_pedido($order_id, $from, $to, $order) {
    if (!$order) $order = wc_get_order($order_id);
    if (!$order || !is_a($order, 'WC_Order')) return;

    $mapa = apply_filters('clmk_estados_pedido_a_reserva', [
      'processing' => CLMK_Reserva_Estados::CONFIRMADA,
      'completed' => CLMK_Reserva_Estados::CONFIRMADA,
      'cancelled' => CLMK_Reserva_Estados::CANCELADA,
      'refunded' => CLMK_Reserva_Estados::CANCELADA,
      'failed' => CLMK_Reserva_Estados::CANCELADA,
    ]);
    if (!isset($mapa[$to])) return;

    foreach ($order->get_items('line_item') as $item) {
      $reserva = CLMK_Reservas::obtener_por_order_item($item->get_id());
      if (!$reserva) continue;
      $resultado = CLMK_Reservas::cambiar_estado($reserva->id, $mapa[$to], null, 'Sincronizado desde el pedido #'.$order->get_id());
      // Una transicion invalida aqui (p. ej. el operario ya la habia marcado
      // en_curso y el pedido pasa a "completed" despues) no es un error: solo
      // significa que la reserva ya avanzo por otro camino. Se ignora.
      unset($resultado);
    }
  }
}
