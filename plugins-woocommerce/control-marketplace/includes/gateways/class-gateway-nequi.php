<?php
/**
 * Gateway de WooCommerce para Nequi (Pago con Notificación Push).
 *
 * Cobra `_clsr_pay_now` (el anticipo calculado por cl-servicios-reserva), no
 * el total del pedido -WooCommerce asume pago total por defecto, asi que el
 * pedido queda en `on-hold` con una nota indicando el saldo pendiente hasta
 * que se liquide aparte. Es una restriccion real del modelo de anticipos del
 * negocio, no un detalle de esta implementacion.
 *
 * El pedido SOLO pasa a pagado cuando CLMK_Webhook_Pagos confirma el estado
 * contra la API de Nequi (getstatus) -este archivo unicamente inicia el
 * cobro y dispara el mensaje "revisa tu app Nequi" en el thank-you page,
 * nunca marca el pedido como pagado el mismo.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Gateway_Nequi {
  const ID = 'clmk_nequi';

  public static function init() {
    add_filter('woocommerce_payment_gateways', [__CLASS__, 'registrar_gateway']);
    // Se registra como pasarela "real" para que cl-servicios-reserva (ver
    // R3 del diagnostico) no le pise el estado del pedido con su on-hold
    // generico de "pendiente de comprobante por WhatsApp".
    add_filter('clsr_real_payment_gateways', [__CLASS__, 'declarar_pasarela_real']);
  }

  public static function registrar_gateway($gateways) {
    $gateways[] = 'WC_Gateway_CLMK_Nequi';
    return $gateways;
  }

  public static function declarar_pasarela_real($gateways) {
    $gateways[] = self::ID;
    return $gateways;
  }
}

/**
 * La clase del gateway en si se define en un callback de
 * woocommerce_payment_gateways (a traves de plugins_loaded, ya disparado
 * para cuando WooCommerce pide la lista de gateways) para no depender de
 * que WC_Payment_Gateway ya exista en el momento en que este archivo se
 * incluye -mismo cuidado que ya toma el plugin de Conjuntos+Credito con su
 * propia clase de gateway.
 */
add_action('plugins_loaded', function () {
  if (!class_exists('WC_Payment_Gateway') || class_exists('WC_Gateway_CLMK_Nequi')) return;

  class WC_Gateway_CLMK_Nequi extends WC_Payment_Gateway {
    public function __construct() {
      $this->id = CLMK_Gateway_Nequi::ID;
      $this->icon = '';
      $this->has_fields = false;
      $this->method_title = 'Nequi (notificación push)';
      $this->method_description = 'Cobra el anticipo por Nequi. El cliente aprueba el pago en su app; el pedido se confirma automáticamente cuando Nequi notifica el pago.';

      $this->init_form_fields();
      $this->init_settings();

      $this->title = $this->get_option('title', 'Nequi');
      $this->description = $this->get_option('description', 'Aprueba el cobro desde tu app Nequi.');
      $this->enabled = $this->get_option('enabled', 'no');

      add_action('woocommerce_update_options_payment_gateways_'.$this->id, [$this, 'process_admin_options']);
    }

    public function init_form_fields() {
      $this->form_fields = [
        'enabled' => ['title' => 'Activar', 'type' => 'checkbox', 'label' => 'Activar pago con Nequi', 'default' => 'no'],
        'title' => ['title' => 'Título', 'type' => 'text', 'default' => 'Nequi'],
        'description' => ['title' => 'Descripción', 'type' => 'textarea', 'default' => 'Aprueba el cobro desde tu app Nequi.'],
        'sandbox' => [
          'title' => 'Ambiente',
          'type' => 'select',
          'options' => ['yes' => 'Pruebas (sandbox)', 'no' => 'Producción'],
          'default' => 'yes',
        ],
        'api_key' => ['title' => 'API key', 'type' => 'password', 'description' => 'Provista por Nequi Negocios / Nequi Conecta.'],
        'client_id' => ['title' => 'Client ID', 'type' => 'password', 'description' => 'Provisto por Nequi Negocios / Nequi Conecta (autenticación OAuth2).'],
        'client_secret' => ['title' => 'Client secret', 'type' => 'password', 'description' => 'Provisto por Nequi Negocios / Nequi Conecta (autenticación OAuth2).'],
        'code' => ['title' => 'Código de comercio', 'type' => 'text', 'description' => 'Código asignado por Nequi a tu comercio (ej. "NIT_1234567890"), requerido en cada cobro.'],
        'webhook_secret' => [
          'title' => 'Secreto del webhook (opcional)',
          'type' => 'password',
          'description' => 'La confirmación principal es automática (el plugin consulta el estado del pago '
            .'directamente con Nequi cada pocos segundos). Este campo solo es necesario si más adelante se '
            .'integra a través de un agregador de pagos que reenvíe notificaciones -mientras esté vacío, ese '
            .'endpoint secundario rechaza toda solicitud (falla cerrado, nunca abierto).',
        ],
      ];
    }

    public function is_available() {
      return parent::is_available() && CLMK_Nequi_Client::configurado();
    }

    public function process_payment($order_id) {
      $order = wc_get_order($order_id);
      if (!$order) {
        wc_add_notice('No fue posible procesar el pago.', 'error');
        return ['result' => 'fail'];
      }

      $telefono = $order->get_billing_phone();
      if (!$telefono) {
        wc_add_notice('Ingresa un número de celular para pagar con Nequi.', 'error');
        return ['result' => 'fail'];
      }

      $monto = $this->monto_a_cobrar($order);
      $resultado = CLMK_Nequi_Client::iniciar_pago($monto, $telefono, $order->get_order_number());

      if (is_wp_error($resultado)) {
        wc_add_notice($resultado->get_error_message(), 'error');
        return ['result' => 'fail'];
      }

      $order->update_meta_data('_clmk_nequi_transaction_id', $resultado['transaction_id']);
      $order->update_meta_data('_clmk_nequi_monto_solicitado', $monto);
      $order->add_order_note(sprintf('Cobro Nequi iniciado (transactionId: %s). Esperando confirmación del cliente en su app.', $resultado['transaction_id']));
      $order->update_status('on-hold', 'Esperando confirmación de pago por Nequi.');
      $order->save();

      // Mecanismo principal de confirmación: Nequi no llama de vuelta al
      // comercio (ver CLMK_Nequi_Poller), así que hay que empezar a
      // consultar el estado nosotros mismos.
      CLMK_Nequi_Poller::programar($order_id);

      wc_reduce_stock_levels($order_id);
      WC()->cart->empty_cart();

      return [
        'result' => 'success',
        'redirect' => $this->get_return_url($order),
      ];
    }

    /**
     * Cobra el anticipo (_clsr_pay_now, calculado por cl-servicios-reserva)
     * cuando existe; si el pedido no tiene ese meta (no es un servicio con
     * reserva), cobra el total normal.
     */
    private function monto_a_cobrar($order) {
      $anticipo = $order->get_meta('_clsr_pay_now');
      if ($anticipo !== '' && (float) $anticipo > 0) {
        return (float) $anticipo;
      }
      return (float) $order->get_total();
    }
  }
}, 20);
