<?php
/**
 * Plugin Name: Control SAS - Pago con Bre-B (Factus Pay)
 * Description: Metodo de pago para WooCommerce: al confirmar el pedido muestra
 *              un QR y una llave Bre-B generados por Factus Pay, y el pedido se
 *              marca pagado solo cuando el dinero llega (aviso de Factus), sin
 *              comprobantes ni revision manual. Este plugin NO habla con Factus:
 *              le pide el cobro al backend de ControlApp, que es quien guarda
 *              las credenciales, recibe el aviso y confirma el recaudo.
 * Version: 1.2.0
 * Author: Control SAS
 * Text Domain: controlapp-factus-pay
 * Requires Plugins: woocommerce
 *
 * Configuracion (wp-config.php):
 *   define('CONTROLAPP_PAGOS_URL', 'https://api.tu-dominio.com'); // base del backend, sin barra final
 *   define('CONTROLAPP_PAGOS_SECRET', '...');  // mismo valor que CONTROLAPP_PAGOS_SECRET del backend
 * Ver plugins-woocommerce/controlapp-factus-pay/README.md.
 */

if (!defined('ABSPATH')) exit;

define('CFP_VERSION', '1.2.0');
define('CFP_DIR', plugin_dir_path(__FILE__));
define('CFP_URL', plugin_dir_url(__FILE__));

// Compatible con el almacenamiento de pedidos de alto rendimiento (HPOS) y con
// el checkout por bloques.
add_action('before_woocommerce_init', function () {
  if (class_exists('\Automattic\WooCommerce\Utilities\FeaturesUtil')) {
    \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility('custom_order_tables', __FILE__, true);
    \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility('cart_checkout_blocks', __FILE__, true);
  }
});

add_action('plugins_loaded', function () {
  if (!class_exists('WC_Payment_Gateway')) return;

  require_once CFP_DIR . 'includes/class-cfp-client.php';
  require_once CFP_DIR . 'includes/class-cfp-gateway.php';
  require_once CFP_DIR . 'includes/class-cfp-saldos.php';

  add_filter('woocommerce_payment_gateways', function ($gateways) {
    $gateways[] = 'CFP_Gateway';
    return $gateways;
  });

  CFP_Gateway::init_hooks();
  // Saldo de servicios con anticipo y bloqueo por mora (con cualquier metodo de pago).
  CFP_Saldos::init();
}, 20);

// Checkout por bloques: se registra el metodo cuando WooCommerce Blocks carga.
add_action('woocommerce_blocks_loaded', function () {
  if (!class_exists('\Automattic\WooCommerce\Blocks\Payments\Integrations\AbstractPaymentMethodType')) return;
  require_once CFP_DIR . 'includes/class-cfp-blocks.php';
  add_action('woocommerce_blocks_payment_method_type_registration', function ($registry) {
    $registry->register(new CFP_Blocks_Integration());
  });
});
