<?php
if (!defined('ABSPATH')) exit;

use Automattic\WooCommerce\Blocks\Payments\Integrations\AbstractPaymentMethodType;

/** Registro del metodo de pago en el checkout por bloques. */
final class CFP_Blocks_Integration extends AbstractPaymentMethodType {
  protected $name = 'controlapp_factus';

  public function initialize() {
    $this->settings = get_option('woocommerce_controlapp_factus_settings', []);
  }

  public function is_active() {
    if (empty($this->settings['enabled']) || $this->settings['enabled'] !== 'yes') return false;
    require_once CFP_DIR . 'includes/class-cfp-client.php';
    return CFP_Client::configurado() && get_woocommerce_currency() === 'COP';
  }

  public function get_payment_method_script_handles() {
    wp_register_script(
      'cfp-blocks',
      CFP_URL . 'assets/blocks.js',
      ['wc-blocks-registry', 'wp-element', 'wp-html-entities', 'wp-i18n'],
      CFP_VERSION,
      true
    );
    return ['cfp-blocks'];
  }

  public function get_payment_method_data() {
    return [
      'title' => $this->settings['title'] ?? CFP_Gateway::TITULO,
      'description' => $this->settings['description'] ?? CFP_Gateway::DESCRIPCION,
      'botonPedido' => 'Continuar al pago',
      'supports' => ['products'],
      'minimo' => CFP_Gateway::MONTO_MIN,
      'maximo' => CFP_Gateway::MONTO_MAX,
    ];
  }
}
