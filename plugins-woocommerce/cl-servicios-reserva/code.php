<?php
/**
 * Plugin Name: Control Limpieza - Servicios Reserva (sin hora) + Addons + Anticipo + WhatsApp
 * Description: Reserva por día (sin hora) para servicios WooCommerce (producto simple) con addons por producto, anticipo 50%/100% y comprobante por WhatsApp.
 * Version: 0.2.4
 * Author: Control Limpieza S.A.S.
 */

if (!defined('ABSPATH')) exit;

class CL_Servicios_Reserva {
  const OPT_WA_PHONE = 'clsr_whatsapp_phone';
  const OPT_WA_TEMPLATE = 'clsr_whatsapp_template';
  const ROUND_TO = 1000; // redondeo a $1.000 hacia arriba

  public function __construct() {
    add_action('woocommerce_blocks_loaded', [$this, 'register_store_api_data']);
    add_action('init', [$this, 'init']);
  }

  public function init() {
    if (!class_exists('WooCommerce')) return;

    // Ajustes globales
    add_filter('woocommerce_get_settings_pages', [$this, 'add_settings_page']);

    // Product data tab + fields
    add_filter('woocommerce_product_data_tabs', [$this, 'add_product_tab']);
    add_action('woocommerce_product_data_panels', [$this, 'render_product_panel']);
    add_action('woocommerce_admin_process_product_object', [$this, 'save_product_meta']);

    // Store API + disponibilidad para ControlApp.
    add_action('rest_api_init', [$this, 'register_rest_routes']);
    // Las migraciones se ejecutan fuera del ciclo REST. Algunos hostings bloquean
    // DDL durante /wp-json y terminan devolviendo un 200 con cuerpo vacio.
    if (is_admin()) add_action('admin_init', [$this, 'maybe_upgrade_claims_table']);
    if (is_admin()) add_action('admin_init', [$this, 'maybe_upgrade_bookings_table']);

    // Front: mostrar UI en la ficha del producto (antes del botón)
    add_action('woocommerce_before_add_to_cart_button', [$this, 'render_front_fields'], 12);
    add_action('wp_enqueue_scripts', [$this, 'enqueue_assets']);

    // Validaciones al agregar al carrito
    add_filter('woocommerce_add_to_cart_validation', [$this, 'validate_add_to_cart'], 10, 3);

    // Guardar data en carrito
    add_filter('woocommerce_add_cart_item_data', [$this, 'add_cart_item_data'], 10, 3);

    // Mostrar data en carrito/checkout
    add_filter('woocommerce_get_item_data', [$this, 'display_cart_item_data'], 10, 2);

    // Ajustar precio con addons
    add_action('woocommerce_before_calculate_totals', [$this, 'apply_addons_price'], 20, 1);

    // Guardar en order item meta
    add_action('woocommerce_checkout_create_order_line_item', [$this, 'save_order_item_meta'], 10, 4);

    // Guardar meta a nivel de pedido (resumen)
    add_action('woocommerce_checkout_create_order', [$this, 'save_order_meta'], 10, 2);
    add_action('woocommerce_checkout_order_processed', [$this, 'consume_order_claims'], 10, 3);
    add_action('woocommerce_rest_insert_shop_order_object', [$this, 'consume_rest_order_claims'], 10, 3);

    // Mantiene el indice de cupos al dia cuando el pedido cambia de estado
    // (pago confirmado, cancelacion, reembolso, etc.).
    add_action('woocommerce_order_status_changed', [$this, 'order_status_changed_sync_bookings'], 20, 4);

    // Forzar precio visual como rango (grid y single)
    add_filter('woocommerce_get_price_html', [$this, 'override_price_html'], 10, 2);

    // Thank you: WhatsApp CTA
    add_action('woocommerce_thankyou', [$this, 'thankyou_whatsapp_cta'], 20);
  }

  public static function activate() {
    self::create_claims_table();
    self::create_bookings_table();
  }

  private static function create_claims_table() {
    global $wpdb;
    $table = $wpdb->prefix.'clsr_booking_claims';
    $charset_collate = $wpdb->get_charset_collate();
    require_once ABSPATH.'wp-admin/includes/upgrade.php';
    dbDelta("CREATE TABLE {$table} (
      id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
      token varchar(64) NOT NULL,
      product_id bigint(20) unsigned NOT NULL,
      service_date date NOT NULL,
      slot_id varchar(64) NOT NULL DEFAULT 'full',
      quantity int(10) unsigned NOT NULL DEFAULT 1,
      order_id bigint(20) unsigned NULL,
      expires_at datetime NOT NULL,
      created_at datetime NOT NULL,
      PRIMARY KEY  (id),
      UNIQUE KEY token (token),
      KEY service_capacity (product_id, service_date, slot_id, expires_at),
      KEY order_id (order_id)
    ) {$charset_collate};");
    update_option('clsr_claims_db_version', '1');
  }

  /**
   * Indice de reservas confirmadas por pedido. Sustituye el conteo original de
   * count_active_order_bookings(), que recorria wc_get_orders(['limit' => -1])
   * -es decir, TODOS los pedidos de la tienda, sin filtrar por producto ni
   * fecha- en cada consulta de disponibilidad y en cada intento de agregar al
   * carrito, dentro de un GET_LOCK. Con cientos de pedidos ese recorrido ya es
   * lento; con miles, bloquea la reserva para todo el mundo. Esta tabla se
   * mantiene sincronizada por sync_order_bookings() en los mismos eventos que
   * ya disparaban consume_order_claims/consume_rest_order_claims, mas los
   * cambios de estado (para liberar cupo en cancelaciones y reembolsos).
   */
  private static function create_bookings_table() {
    global $wpdb;
    $table = $wpdb->prefix.'clsr_service_bookings';
    $charset_collate = $wpdb->get_charset_collate();
    require_once ABSPATH.'wp-admin/includes/upgrade.php';
    dbDelta("CREATE TABLE {$table} (
      id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
      order_id bigint(20) unsigned NOT NULL,
      order_item_id bigint(20) unsigned NOT NULL,
      product_id bigint(20) unsigned NOT NULL,
      service_date date NOT NULL,
      slot_id varchar(64) NOT NULL DEFAULT 'full',
      quantity int(10) unsigned NOT NULL DEFAULT 1,
      status varchar(32) NOT NULL,
      updated_at datetime NOT NULL,
      PRIMARY KEY  (id),
      UNIQUE KEY order_item_id (order_item_id),
      KEY product_capacity (product_id, service_date, slot_id, status),
      KEY order_id (order_id)
    ) {$charset_collate};");
    update_option('clsr_bookings_db_version', '1');
  }

  /* -----------------------------
   * Settings page
   * ----------------------------- */
  public function add_settings_page($pages) {
    clsr_define_settings_page_class();
    if (!class_exists('CL_Servicios_Reserva_Settings')) return $pages;
    $pages[] = new CL_Servicios_Reserva_Settings();
    return $pages;
  }

  /* -----------------------------
   * Admin product tab
   * ----------------------------- */
  public function add_product_tab($tabs) {
    $tabs['clsr_tab'] = [
      'label'    => 'Reserva / Servicio',
      'target'   => 'clsr_panel',
      'class'    => ['show_if_simple', 'show_if_variable'], // no afecta, pero visible
      'priority' => 80,
    ];
    return $tabs;
  }

  public function render_product_panel() {
    global $post;

    $product_id = $post->ID;

    $enabled = get_post_meta($product_id, '_clsr_enabled', true);
    $allow_same_day = get_post_meta($product_id, '_clsr_allow_same_day', true);
    $min_days = get_post_meta($product_id, '_clsr_min_days', true);
    $days_allowed = get_post_meta($product_id, '_clsr_days_allowed', true); // CSV 1..7
    $deposit_pct = get_post_meta($product_id, '_clsr_deposit_pct', true);
    $allow_full = get_post_meta($product_id, '_clsr_allow_full', true);

    $range_min = get_post_meta($product_id, '_clsr_range_min', true);
    $range_max = get_post_meta($product_id, '_clsr_range_max', true);
    $show_range = get_post_meta($product_id, '_clsr_show_range', true);

    $addons_json = get_post_meta($product_id, '_clsr_addons_json', true);
    $max_per_day = get_post_meta($product_id, '_clsr_max_per_day', true);
    $slots_json = get_post_meta($product_id, '_clsr_slots', true);

    if ($min_days === '') $min_days = 1;
    if ($deposit_pct === '') $deposit_pct = 50;
    if ($days_allowed === '') $days_allowed = '1,2,3,4,5,6,7';
    if ($addons_json === '') $addons_json = '[]';
    if ($max_per_day === '') $max_per_day = 1;
    if ($slots_json === '') $slots_json = '[]';

    // Mostrar JSON legible y corregido en el administrador. Al guardar de
    // nuevo, también sanea valores históricos que hayan quedado dañados.
    $normalized_addons = $this->get_addons_config($product_id);
    $addons_json = wp_json_encode(
      $normalized_addons,
      JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
    );
    $slots_json = wp_json_encode(
      $this->sanitize_slots($slots_json),
      JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
    );

    ?>
    <div id="clsr_panel" class="panel woocommerce_options_panel">
      <div class="options_group">
        <?php
          woocommerce_wp_checkbox([
            'id' => '_clsr_enabled',
            'label' => 'Habilitar reserva (sin hora)',
            'value' => $enabled ? 'yes' : 'no',
          ]);

          woocommerce_wp_checkbox([
            'id' => '_clsr_allow_same_day',
            'label' => 'Permitir agendar el mismo día',
            'value' => $allow_same_day ? 'yes' : 'no',
          ]);

          woocommerce_wp_text_input([
            'id' => '_clsr_min_days',
            'label' => 'Anticipación mínima (días)',
            'type' => 'number',
            'value' => esc_attr($min_days),
            'custom_attributes' => ['min' => '0', 'step' => '1'],
            'description' => 'Si no permite mismo día, típico: 1.',
          ]);

          woocommerce_wp_text_input([
            'id' => '_clsr_days_allowed',
            'label' => 'Días permitidos (CSV 1..7)',
            'value' => esc_attr($days_allowed),
            'description' => '1=Lun, 2=Mar, 3=Mié, 4=Jue, 5=Vie, 6=Sáb, 7=Dom. Ej: 1,2,3,4,5,6',
          ]);

          woocommerce_wp_text_input([
            'id' => '_clsr_deposit_pct',
            'label' => 'Anticipo mínimo (%)',
            'type' => 'number',
            'value' => esc_attr($deposit_pct),
            'custom_attributes' => ['min' => '1', 'max' => '100', 'step' => '1'],
          ]);

          woocommerce_wp_checkbox([
            'id' => '_clsr_allow_full',
            'label' => 'Permitir pago total (100%)',
            'value' => $allow_full ? 'yes' : 'no',
          ]);

          woocommerce_wp_text_input([
            'id' => '_clsr_max_per_day',
            'label' => 'Capacidad por día',
            'type' => 'number',
            'value' => esc_attr($max_per_day),
            'custom_attributes' => ['min' => '1', 'step' => '1'],
            'description' => 'Se usa como capacidad del día completo cuando no hay turnos configurados.',
          ]);
        ?>
      </div>

      <div class="options_group">
        <h4 style="margin:12px 0 6px;">Turnos y capacidad (JSON)</h4>
        <p style="margin:0 0 8px;color:#666;">
          Deja [] para usar solo la capacidad por día. Los ids solo pueden contener letras, números, guion o guion bajo.
        </p>
        <textarea id="_clsr_slots" name="_clsr_slots" style="width:100%;min-height:120px;font-family:monospace;"><?php echo esc_textarea($slots_json); ?></textarea>
<pre style="background:#f7f7f7;padding:10px;white-space:pre-wrap;">[{"id":"full","label":"Día completo","capacity":1},{"id":"am","label":"Medio día (mañana)","capacity":2},{"id":"pm","label":"Medio día (tarde)","capacity":2}]</pre>
      </div>

      <div class="options_group">
        <h4 style="margin:12px 0 6px;">Rango de precio mostrado</h4>
        <?php
          woocommerce_wp_text_input([
            'id' => '_clsr_range_min',
            'label' => 'Precio mínimo mostrado',
            'type' => 'number',
            'value' => esc_attr($range_min),
            'custom_attributes' => ['min' => '0', 'step' => '1'],
          ]);

          woocommerce_wp_text_input([
            'id' => '_clsr_range_max',
            'label' => 'Precio máximo mostrado',
            'type' => 'number',
            'value' => esc_attr($range_max),
            'custom_attributes' => ['min' => '0', 'step' => '1'],
          ]);

          woocommerce_wp_checkbox([
            'id' => '_clsr_show_range',
            'label' => 'Mostrar rango en listado y ficha',
            'value' => $show_range ? 'yes' : 'no',
          ]);
        ?>
      </div>

      <div class="options_group">
        <h4 style="margin:12px 0 6px;">Add-ons (JSON)</h4>
        <p style="margin:0 0 8px;color:#666;">
          Define los grupos y opciones por producto. Radios pueden ser obligatorios.<br>
          Formato ejemplo abajo (puedes copiar/pegar y editar).
        </p>
        <textarea id="_clsr_addons_json" name="_clsr_addons_json" style="width:100%;min-height:180px;font-family:monospace;"><?php echo esc_textarea($addons_json); ?></textarea>

        <details style="margin-top:10px;">
          <summary><strong>Ejemplo JSON</strong></summary>
<pre style="background:#f7f7f7;padding:10px;white-space:pre-wrap;">
[
  {
    "group_id":"tv_size",
    "title":"TV",
    "type":"radio",
    "required":true,
    "options":[
      {"label":"TV hasta 50\"","price":0},
      {"label":"TV desde 51\"","price":80000}
    ]
  },
  {
    "group_id":"addon_support",
    "title":"Adicional",
    "type":"radio",
    "required":true,
    "options":[
      {"label":"Sin soporte","price":0},
      {"label":"Con soporte","price":90000}
    ]
  },
  {
    "group_id":"extras",
    "title":"Extras",
    "type":"checkbox",
    "required":false,
    "options":[
      {"label":"Canaleta","price":20000},
      {"label":"Extensión","price":15000}
    ]
  }
]
</pre>
        </details>
      </div>
    </div>
    <?php
  }

  public function save_product_meta($product) {
    $pid = $product->get_id();

    $enabled = isset($_POST['_clsr_enabled']) ? 'yes' : 'no';
    $allow_same_day = isset($_POST['_clsr_allow_same_day']) ? 'yes' : 'no';
    $allow_full = isset($_POST['_clsr_allow_full']) ? 'yes' : 'no';

    $min_days = isset($_POST['_clsr_min_days']) ? max(0, intval($_POST['_clsr_min_days'])) : 1;
    $days_allowed = isset($_POST['_clsr_days_allowed']) ? sanitize_text_field($_POST['_clsr_days_allowed']) : '1,2,3,4,5,6,7';
    $deposit_pct = isset($_POST['_clsr_deposit_pct']) ? min(100, max(1, intval($_POST['_clsr_deposit_pct']))) : 50;

    $range_min = isset($_POST['_clsr_range_min']) ? max(0, intval($_POST['_clsr_range_min'])) : 0;
    $range_max = isset($_POST['_clsr_range_max']) ? max(0, intval($_POST['_clsr_range_max'])) : 0;
    $show_range = isset($_POST['_clsr_show_range']) ? 'yes' : 'no';

    $addons_json = isset($_POST['_clsr_addons_json']) ? wp_unslash($_POST['_clsr_addons_json']) : '[]';
    $addons_json = $this->sanitize_json_string($addons_json);
    $max_per_day = isset($_POST['_clsr_max_per_day']) ? max(1, intval($_POST['_clsr_max_per_day'])) : 1;
    $slots_json = isset($_POST['_clsr_slots']) ? wp_unslash($_POST['_clsr_slots']) : '[]';
    $slots_json = wp_json_encode($this->sanitize_slots($slots_json));

    update_post_meta($pid, '_clsr_enabled', $enabled);
    update_post_meta($pid, '_clsr_allow_same_day', $allow_same_day);
    update_post_meta($pid, '_clsr_min_days', $min_days);
    update_post_meta($pid, '_clsr_days_allowed', $days_allowed);
    update_post_meta($pid, '_clsr_deposit_pct', $deposit_pct);
    update_post_meta($pid, '_clsr_allow_full', $allow_full);

    update_post_meta($pid, '_clsr_range_min', $range_min);
    update_post_meta($pid, '_clsr_range_max', $range_max);
    update_post_meta($pid, '_clsr_show_range', $show_range);

    update_post_meta($pid, '_clsr_addons_json', $addons_json);
    update_post_meta($pid, '_clsr_max_per_day', $max_per_day);
    update_post_meta($pid, '_clsr_slots', $slots_json);
  }

  private function sanitize_json_string($json) {
    $json = trim($json);
    if ($json === '') return '[]';
    $decoded = json_decode($json, true);
    if (!is_array($decoded)) return '[]';
    // re-encode to canonical JSON
    return wp_json_encode($decoded);
  }

  private function repair_mojibake($value) {
    $text = (string)$value;
    $replacements = [
      "\u{00C3}\u{0192}" => "\u{00C3}",
      "\u{00C2}" => '',
      "\u{00C3}\u{00A1}" => 'á',
      "\u{00C3}\u{00A9}" => 'é',
      "\u{00C3}\u{00AD}" => 'í',
      "\u{00C3}\u{00B3}" => 'ó',
      "\u{00C3}\u{00BA}" => 'ú',
      "\u{00C3}\u{00B1}" => 'ñ',
      "\u{00C3}\u{0081}" => 'Á',
      "\u{00C3}\u{0089}" => 'É',
      "\u{00C3}\u{008D}" => 'Í',
      "\u{00C3}\u{0093}" => 'Ó',
      "\u{00C3}\u{009A}" => 'Ú',
      "\u{00C3}\u{0091}" => 'Ñ',
      "\u{00E2}\u{20AC}\u{201C}" => '–',
      "\u{00E2}\u{20AC}\u{201D}" => '—',
      "\u{00E2}\u{20AC}\u{00A6}" => '…',
      "\u{00E2}\u{20AC}\u{00A2}" => '•',
    ];
    for ($attempt = 0; $attempt < 3; $attempt++) {
      $repaired = strtr($text, $replacements);
      if ($repaired === $text) break;
      $text = $repaired;
    }
    return $text;
  }

  private function sanitize_slots($json) {
    $decoded = is_array($json) ? $json : json_decode(trim((string)$json), true);
    if (!is_array($decoded)) return [];

    $slots = [];
    $seen = [];
    foreach ($decoded as $slot) {
      if (!is_array($slot)) continue;
      $id = sanitize_key($slot['id'] ?? '');
      $label = sanitize_text_field($this->repair_mojibake($slot['label'] ?? ''));
      if (!$id || !$label || isset($seen[$id])) continue;
      $seen[$id] = true;
      $slots[] = [
        'id' => $id,
        'label' => $label,
        'capacity' => max(1, intval($slot['capacity'] ?? 1)),
      ];
    }
    return $slots;
  }

  private function get_slots($product_id) {
    $raw = get_post_meta($product_id, '_clsr_slots', true);
    return $this->sanitize_slots($raw ?: '[]');
  }

  private function get_slot_map($product_id) {
    $slots = $this->get_slots($product_id);
    if (empty($slots)) {
      $slots = [[
        'id' => 'full',
        'label' => 'Día completo',
        'capacity' => max(1, intval(get_post_meta($product_id, '_clsr_max_per_day', true) ?: 1)),
      ]];
    }

    $map = [];
    foreach ($slots as $slot) $map[$slot['id']] = $slot;
    return $map;
  }

  private function normalize_addons_for_api($product_id) {
    $normalized = [];
    foreach ($this->get_addons_config($product_id) as $group) {
      $id = sanitize_key($group['group_id'] ?? $group['id'] ?? '');
      if (!$id || empty($group['options']) || !is_array($group['options'])) continue;

      $options = [];
      foreach ($group['options'] as $index => $option) {
        if (!is_array($option)) continue;
        $options[] = [
          'id' => isset($option['id']) && is_numeric($option['id']) ? intval($option['id']) : intval($index),
          'label' => sanitize_text_field($this->repair_mojibake($option['label'] ?? 'Opción')),
          'price' => floatval($option['price'] ?? 0),
        ];
      }
      if (empty($options)) continue;

      $normalized[] = [
        'id' => $id,
        'label' => sanitize_text_field($this->repair_mojibake($group['title'] ?? $group['label'] ?? $id)),
        'type' => (($group['type'] ?? 'radio') === 'checkbox') ? 'checkbox' : 'radio',
        'required' => !empty($group['required']),
        'group' => $options,
      ];
    }
    return $normalized;
  }

  private function get_service_config($product_id) {
    $deposit_pct = intval(get_post_meta($product_id, '_clsr_deposit_pct', true));
    $min_days = intval(get_post_meta($product_id, '_clsr_min_days', true));
    $max_per_day = intval(get_post_meta($product_id, '_clsr_max_per_day', true));
    $range_min = floatval(get_post_meta($product_id, '_clsr_range_min', true));
    $range_max = floatval(get_post_meta($product_id, '_clsr_range_max', true));
    $allowed_csv = get_post_meta($product_id, '_clsr_days_allowed', true) ?: '1,2,3,4,5,6,7';
    $allowed = array_values(array_unique(array_filter(array_map('intval', explode(',', $allowed_csv)), function($day) {
      return $day >= 1 && $day <= 7;
    })));

    return [
      'enabled' => get_post_meta($product_id, '_clsr_enabled', true) === 'yes',
      'depositPct' => max(1, min(100, $deposit_pct ?: 50)),
      'allowFull' => get_post_meta($product_id, '_clsr_allow_full', true) === 'yes',
      'minDays' => max(0, $min_days),
      'daysAllowed' => empty($allowed) ? [1,2,3,4,5,6,7] : $allowed,
      'maxPerDay' => max(1, $max_per_day ?: 1),
      'slots' => $this->get_slots($product_id),
      'showRange' => get_post_meta($product_id, '_clsr_show_range', true) === 'yes',
      'range' => ['min' => $range_min, 'max' => $range_max],
      'rangeMin' => $range_min,
      'rangeMax' => $range_max,
      'addons' => $this->normalize_addons_for_api($product_id),
    ];
  }

  public function register_store_api_data() {
    if (!function_exists('woocommerce_store_api_register_endpoint_data')) return;
    if (!class_exists('Automattic\\WooCommerce\\StoreApi\\Schemas\\V1\\ProductSchema')) return;

    try {
      woocommerce_store_api_register_endpoint_data([
        'endpoint' => Automattic\WooCommerce\StoreApi\Schemas\V1\ProductSchema::IDENTIFIER,
        'namespace' => 'clx',
        'data_callback' => function($product) {
          try {
            $product_id = is_object($product) && method_exists($product, 'get_id') ? $product->get_id() : 0;
            return ['clsr_config' => $this->get_service_config($product_id)];
          } catch (Throwable $error) {
            $this->log_plugin_error('No fue posible construir la configuracion Store API', $error);
            return ['clsr_config' => ['enabled' => false]];
          }
        },
        'schema_callback' => function() {
          return [
            'properties' => [
              'clsr_config' => [
                'description' => 'Configuracion de reserva del servicio.',
                'type' => 'object',
                'readonly' => true,
              ],
            ],
          ];
        },
        'schema_type' => ARRAY_A,
      ]);
    } catch (Throwable $error) {
      $this->log_plugin_error('No fue posible registrar extensions.clx', $error);
    }
  }

  private function log_plugin_error($message, $error) {
    if (!function_exists('wc_get_logger')) return;
    wc_get_logger()->error(
      sanitize_text_field($message.': '.$error->getMessage()),
      ['source' => 'cl-servicios-reserva']
    );
  }

  private function claims_table_exists() {
    global $wpdb;
    $table = $wpdb->prefix.'clsr_booking_claims';
    $found = $wpdb->get_var($wpdb->prepare('SHOW TABLES LIKE %s', $wpdb->esc_like($table)));
    return $found === $table;
  }

  public function maybe_upgrade_claims_table() {
    if (get_option('clsr_claims_db_version') !== '1' || !$this->claims_table_exists()) {
      self::create_claims_table();
    }
  }

  private function bookings_table_exists() {
    global $wpdb;
    $table = $wpdb->prefix.'clsr_service_bookings';
    $found = $wpdb->get_var($wpdb->prepare('SHOW TABLES LIKE %s', $wpdb->esc_like($table)));
    return $found === $table;
  }

  public function maybe_upgrade_bookings_table() {
    $existed_before = $this->bookings_table_exists();
    if (get_option('clsr_bookings_db_version') !== '1' || !$existed_before) {
      self::create_bookings_table();
    }
    // Migracion unica: en un sitio que ya tenia pedidos con fecha de servicio
    // antes de esta actualizacion, la tabla nueva nace vacia y subestimaria el
    // cupo ocupado hasta que cada pedido vuelva a cambiar de estado. Se
    // reconstruye una vez a partir de pedidos recientes para evitar overbooking
    // inmediatamente despues de actualizar.
    if (!$existed_before && !get_option('clsr_bookings_backfilled')) {
      $this->backfill_bookings_from_recent_orders();
      update_option('clsr_bookings_backfilled', '1');
    }
  }

  /**
   * Reconstruye wp_clsr_service_bookings a partir de los pedidos de los
   * ultimos 120 dias. Se limita a ese rango a proposito: una fecha de
   * servicio mas antigua ya paso y no afecta disponibilidad futura, y no
   * queremos que la primera carga de /wp-admin tras la actualizacion recorra
   * el historico completo de la tienda.
   */
  private function backfill_bookings_from_recent_orders() {
    $orders = wc_get_orders([
      'status' => ['pending', 'on-hold', 'processing', 'completed'],
      'limit' => 300,
      'return' => 'objects',
      'date_created' => '>'.(time() - 120 * DAY_IN_SECONDS),
    ]);
    foreach ($orders as $order) {
      $this->sync_order_bookings($order);
    }
  }

  /**
   * Mantiene wp_clsr_service_bookings al dia para un pedido: una fila por
   * item de linea con fecha de servicio, insertada o actualizada por
   * order_item_id, con el estado actual del pedido. count_active_order_bookings
   * solo suma filas cuyo status esta en la lista de estados activos.
   */
  private function sync_order_bookings($order) {
    if (!$order || !is_a($order, 'WC_Order')) return;

    global $wpdb;
    $table = $wpdb->prefix.'clsr_service_bookings';
    $status = $order->get_status();

    foreach ($order->get_items('line_item') as $item) {
      $date = (string) $item->get_meta('Fecha del servicio');
      if ($date === '') continue;

      $slot = sanitize_key($item->get_meta('_clsr_slot_id') ?: $item->get_meta('Turno') ?: 'full');
      $quantity = max(1, intval($item->get_quantity()));

      $wpdb->query($wpdb->prepare(
        "INSERT INTO {$table} (order_id, order_item_id, product_id, service_date, slot_id, quantity, status, updated_at)
         VALUES (%d, %d, %d, %s, %s, %d, %s, %s)
         ON DUPLICATE KEY UPDATE
           product_id = VALUES(product_id),
           service_date = VALUES(service_date),
           slot_id = VALUES(slot_id),
           quantity = VALUES(quantity),
           status = VALUES(status),
           updated_at = VALUES(updated_at)",
        $order->get_id(),
        $item->get_id(),
        $item->get_product_id(),
        $date,
        $slot,
        $quantity,
        $status,
        gmdate('Y-m-d H:i:s')
      ));
    }
  }

  public function order_status_changed_sync_bookings($order_id, $from, $to, $order) {
    if (!$order) $order = wc_get_order($order_id);
    $this->sync_order_bookings($order);
  }

  public function register_rest_routes() {
    register_rest_route('cl/v1', '/services/(?P<id>\\d+)/availability', [
      'methods' => WP_REST_Server::READABLE,
      'callback' => [$this, 'rest_availability'],
      'permission_callback' => '__return_true',
    ]);

    register_rest_route('cl/v1', '/services/(?P<id>\\d+)/claim', [
      'methods' => WP_REST_Server::CREATABLE,
      'callback' => [$this, 'rest_claim'],
      'permission_callback' => [$this, 'can_create_claim'],
    ]);
  }

  public function can_create_claim($request) {
    if (current_user_can('manage_woocommerce')) return true;

    $authorization = trim((string)$request->get_header('authorization'));
    if (stripos($authorization, 'basic ') !== 0) {
      return new WP_Error('clsr_forbidden', 'No autorizado para reservar cupos.', ['status' => 401]);
    }

    $decoded = base64_decode(substr($authorization, 6), true);
    if (!$decoded || strpos($decoded, ':') === false) {
      return new WP_Error('clsr_forbidden', 'Credenciales inválidas.', ['status' => 401]);
    }
    list($consumer_key, $consumer_secret) = explode(':', $decoded, 2);
    if (strpos($consumer_key, 'ck_') !== 0 || strpos($consumer_secret, 'cs_') !== 0) {
      return new WP_Error('clsr_forbidden', 'Credenciales inválidas.', ['status' => 401]);
    }

    global $wpdb;
    $row = $wpdb->get_row($wpdb->prepare(
      "SELECT user_id, consumer_secret, permissions FROM {$wpdb->prefix}woocommerce_api_keys WHERE consumer_key = %s LIMIT 1",
      wc_api_hash($consumer_key)
    ));
    if (!$row || !hash_equals((string)$row->consumer_secret, (string)$consumer_secret)) {
      return new WP_Error('clsr_forbidden', 'Credenciales inválidas.', ['status' => 401]);
    }
    if (!in_array($row->permissions, ['write', 'read_write'], true) || !user_can(intval($row->user_id), 'manage_woocommerce')) {
      return new WP_Error('clsr_forbidden', 'La credencial no puede crear pedidos.', ['status' => 403]);
    }
    return true;
  }

  private function rate_limit($scope, $limit, $window_seconds) {
    $ip = sanitize_text_field($_SERVER['REMOTE_ADDR'] ?? 'unknown');
    $key = 'clsr_rl_'.md5($scope.'|'.$ip);
    $count = intval(get_transient($key));
    if ($count >= $limit) {
      return new WP_Error('clsr_rate_limited', 'Demasiadas solicitudes. Intenta de nuevo en un momento.', ['status' => 429]);
    }
    set_transient($key, $count + 1, $window_seconds);
    return true;
  }

  private function validate_service_request($product_id, $date, $slot = '', $allow_aggregate = false) {
    $product = wc_get_product($product_id);
    if (!$product || get_post_meta($product_id, '_clsr_enabled', true) !== 'yes') {
      return new WP_Error('clsr_not_service', 'El servicio no existe o no permite reservas.', ['status' => 404]);
    }
    if (!preg_match('/^\\d{4}-\\d{2}-\\d{2}$/', $date)) {
      return new WP_Error('clsr_invalid_date', 'La fecha debe usar el formato YYYY-MM-DD.', ['status' => 400]);
    }
    $parts = array_map('intval', explode('-', $date));
    if (count($parts) !== 3 || !checkdate($parts[1], $parts[2], $parts[0])) {
      return new WP_Error('clsr_invalid_date', 'La fecha indicada no es válida.', ['status' => 400]);
    }
    if (!$this->is_date_allowed($product_id, $date)) {
      return new WP_Error('clsr_date_unavailable', 'La fecha seleccionada no está permitida para este servicio.', ['status' => 400]);
    }

    $slot = sanitize_key($slot);
    $map = $this->get_slot_map($product_id);
    if (!$slot && $allow_aggregate) return ['product' => $product, 'slot' => '', 'slots' => $map];
    if (!$slot && count($map) === 1) $slot = (string)array_key_first($map);
    if (!$slot || !isset($map[$slot])) {
      return new WP_Error('clsr_invalid_slot', 'El turno seleccionado no está disponible.', ['status' => 400]);
    }
    return ['product' => $product, 'slot' => $slot, 'slots' => $map];
  }

  private function count_active_order_bookings($product_id, $date, $slot = '') {
    global $wpdb;
    $table = $wpdb->prefix.'clsr_service_bookings';

    $active_statuses = ['pending', 'on-hold', 'processing', 'completed'];
    $placeholders = implode(',', array_fill(0, count($active_statuses), '%s'));
    $where_slot = $slot ? $wpdb->prepare(' AND slot_id = %s', $slot) : '';

    $sql = $wpdb->prepare(
      "SELECT COALESCE(SUM(quantity), 0) FROM {$table}
       WHERE product_id = %d AND service_date = %s AND status IN ({$placeholders}){$where_slot}",
      array_merge([$product_id, $date], $active_statuses)
    );
    return intval($wpdb->get_var($sql));
  }

  private function count_pending_claims($product_id, $date, $slot = '', $lock_rows = false) {
    if (!$this->claims_table_exists()) return 0;

    global $wpdb;
    $table = $wpdb->prefix.'clsr_booking_claims';
    $where_slot = $slot ? $wpdb->prepare(' AND slot_id = %s', $slot) : '';
    $lock = $lock_rows ? ' FOR UPDATE' : '';
    $sql = $wpdb->prepare(
      "SELECT COALESCE(SUM(quantity), 0) FROM {$table} WHERE product_id = %d AND service_date = %s AND order_id IS NULL AND expires_at > UTC_TIMESTAMP(){$where_slot}{$lock}",
      $product_id,
      $date
    );
    return intval($wpdb->get_var($sql));
  }

  private function availability_data($product_id, $date, $slot = '') {
    $validated = $this->validate_service_request($product_id, $date, $slot, true);
    if (is_wp_error($validated)) return $validated;

    $normalized_slot = $validated['slot'];
    $capacity = 0;
    if ($normalized_slot) {
      $capacity = intval($validated['slots'][$normalized_slot]['capacity']);
    } else {
      foreach ($validated['slots'] as $item) $capacity += intval($item['capacity']);
    }
    $orders_booked = $this->count_active_order_bookings($product_id, $date, $normalized_slot);
    $claims_booked = $this->count_pending_claims($product_id, $date, $normalized_slot);
    $booked = $orders_booked + $claims_booked;
    $remaining = max(0, $capacity - $booked);
    return [
      'date' => $date,
      'slot' => $normalized_slot ?: null,
      'capacity' => $capacity,
      'booked' => $booked,
      'remaining' => $remaining,
      'available' => $remaining > 0,
    ];
  }

  public function rest_availability($request) {
    $limited = $this->rate_limit('availability', 120, MINUTE_IN_SECONDS);
    if (is_wp_error($limited)) return $limited;
    return $this->availability_data(
      absint($request['id']),
      sanitize_text_field($request->get_param('date') ?? ''),
      sanitize_key($request->get_param('slot') ?? '')
    );
  }

  private function create_claim($product_id, $date, $slot, $quantity) {
    if (!$this->claims_table_exists()) {
      return new WP_Error(
        'clsr_claims_unavailable',
        'La protección de cupos aún no está inicializada. Reactiva el plugin e intenta nuevamente.',
        ['status' => 503]
      );
    }
    $validated = $this->validate_service_request($product_id, $date, $slot, false);
    if (is_wp_error($validated)) return $validated;
    $slot = $validated['slot'];
    $capacity = intval($validated['slots'][$slot]['capacity']);
    $quantity = max(1, intval($quantity));

    global $wpdb;
    $table = $wpdb->prefix.'clsr_booking_claims';
    $lock_name = 'clsr_'.md5($product_id.'|'.$date.'|'.$slot);
    $has_lock = intval($wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, 5)', $lock_name))) === 1;
    if (!$has_lock) {
      return new WP_Error('clsr_busy', 'No fue posible confirmar el cupo. Intenta nuevamente.', ['status' => 503]);
    }

    try {
      $wpdb->query('START TRANSACTION');
      $wpdb->query("DELETE FROM {$table} WHERE order_id IS NULL AND expires_at <= UTC_TIMESTAMP()");
      $booked = $this->count_active_order_bookings($product_id, $date, $slot);
      $held = $this->count_pending_claims($product_id, $date, $slot, true);
      if ($booked + $held + $quantity > $capacity) {
        $wpdb->query('ROLLBACK');
        return new WP_Error('clsr_fully_booked', 'El turno seleccionado ya no tiene cupos disponibles.', ['status' => 409]);
      }

      $token = hash('sha256', wp_generate_uuid4().'|'.microtime(true).'|'.wp_rand());
      $inserted = $wpdb->insert($table, [
        'token' => $token,
        'product_id' => $product_id,
        'service_date' => $date,
        'slot_id' => $slot,
        'quantity' => $quantity,
        'expires_at' => gmdate('Y-m-d H:i:s', time() + (30 * MINUTE_IN_SECONDS)),
        'created_at' => gmdate('Y-m-d H:i:s'),
      ], ['%s','%d','%s','%s','%d','%s','%s']);
      if (!$inserted) {
        $wpdb->query('ROLLBACK');
        return new WP_Error('clsr_claim_failed', 'No fue posible reservar el cupo.', ['status' => 500]);
      }
      $wpdb->query('COMMIT');
      return [
        'token' => $token,
        'date' => $date,
        'slot' => $slot,
        'capacity' => $capacity,
        'booked' => $booked + $held + $quantity,
        'remaining' => max(0, $capacity - $booked - $held - $quantity),
        'available' => true,
        'expiresAt' => gmdate('c', time() + (30 * MINUTE_IN_SECONDS)),
      ];
    } catch (Throwable $error) {
      $wpdb->query('ROLLBACK');
      return new WP_Error('clsr_claim_failed', 'No fue posible reservar el cupo.', ['status' => 500]);
    } finally {
      $wpdb->get_var($wpdb->prepare('SELECT RELEASE_LOCK(%s)', $lock_name));
    }
  }

  public function rest_claim($request) {
    $limited = $this->rate_limit('claim', 60, MINUTE_IN_SECONDS);
    if (is_wp_error($limited)) return $limited;
    return $this->create_claim(
      absint($request['id']),
      sanitize_text_field($request->get_param('date') ?? ''),
      sanitize_key($request->get_param('slot') ?? ''),
      max(1, absint($request->get_param('quantity') ?? 1))
    );
  }

  private function get_order_claim_tokens($order) {
    $tokens = [];
    $raw = $order->get_meta('_clsr_claim_tokens');
    if (is_string($raw)) $raw = json_decode($raw, true);
    if (is_array($raw)) $tokens = array_merge($tokens, $raw);
    $single = $order->get_meta('_clsr_claim_token');
    if ($single) $tokens[] = $single;
    foreach ($order->get_items('line_item') as $item) {
      $item_token = $item->get_meta('_clsr_claim_token');
      if ($item_token) $tokens[] = $item_token;
    }
    return array_values(array_unique(array_filter(array_map('sanitize_text_field', $tokens), function($token) {
      return preg_match('/^[a-f0-9]{64}$/', $token);
    })));
  }

  private function mark_claims_consumed($order) {
    if (!$order || !is_a($order, 'WC_Order')) return;
    $tokens = $this->get_order_claim_tokens($order);
    if (empty($tokens)) return;
    global $wpdb;
    $table = $wpdb->prefix.'clsr_booking_claims';
    foreach ($tokens as $token) {
      $wpdb->update($table, ['order_id' => $order->get_id()], ['token' => $token], ['%d'], ['%s']);
    }
  }

  public function consume_order_claims($order_id, $posted_data, $order) {
    if (!$order) $order = wc_get_order($order_id);
    $this->mark_claims_consumed($order);
    $this->sync_order_bookings($order);
  }

  public function consume_rest_order_claims($order, $request, $creating) {
    if ($creating) {
      $this->mark_claims_consumed($order);
      $this->sync_order_bookings($order);
    }
  }

  /* -----------------------------
   * Front fields
   * ----------------------------- */
  public function enqueue_assets() {
    if (!is_product()) return;

    // wp_enqueue_scripts se ejecuta durante wp_head. En ese momento algunos
    // temas todavia dejan $product como WP_Post, por lo que llamar get_id()
    // sobre el global puede interrumpir todas las fichas de producto.
    $product = function_exists('wc_get_product')
      ? wc_get_product(absint(get_queried_object_id()))
      : false;
    if (!$product || !is_a($product, 'WC_Product')) return;

    $pid = $product->get_id();
    $enabled = get_post_meta($pid, '_clsr_enabled', true);
    if ($enabled !== 'yes') return;

    wp_enqueue_script(
      'clsr-js',
      plugins_url('cl-reserva.js', __FILE__),
      ['jquery'],
      '0.2.4',
      true
    );

    $days_allowed = get_post_meta($pid, '_clsr_days_allowed', true);
    $allow_same_day = get_post_meta($pid, '_clsr_allow_same_day', true);
    $min_days = intval(get_post_meta($pid, '_clsr_min_days', true));
    $deposit_pct = intval(get_post_meta($pid, '_clsr_deposit_pct', true));
    $allow_full = get_post_meta($pid, '_clsr_allow_full', true);

    $addons = $this->get_addons_config($pid);

    wp_localize_script('clsr-js', 'CLSR', [
      'daysAllowed' => $days_allowed ?: '1,2,3,4,5,6,7',
      'allowSameDay' => ($allow_same_day === 'yes'),
      'minDays' => max(0, $min_days),
      'depositPct' => max(1, min(100, $deposit_pct ?: 50)),
      'allowFull' => ($allow_full === 'yes'),
      'addons' => $addons,
      'slots' => array_values($this->get_slot_map($pid)),
      'availabilityUrl' => esc_url_raw(rest_url('cl/v1/services/'.$pid.'/availability')),
      'basePrice' => floatval($product->get_price()),
      'currencySymbol' => get_woocommerce_currency_symbol(),
      'roundTo' => self::ROUND_TO,
      'messages' => [
        'chooseRequired' => 'Debes seleccionar una opción obligatoria.',
        'chooseDate' => 'Debes seleccionar la fecha del servicio.',
      ],
    ]);
  }

  public function render_front_fields() {
    global $product;
    if (!$product || !is_a($product, 'WC_Product')) return;

    $pid = $product->get_id();
    if (get_post_meta($pid, '_clsr_enabled', true) !== 'yes') return;

    $deposit_pct = intval(get_post_meta($pid, '_clsr_deposit_pct', true));
    if ($deposit_pct <= 0) $deposit_pct = 50;

    $allow_full = (get_post_meta($pid, '_clsr_allow_full', true) === 'yes');
    $slots = $this->get_slot_map($pid);

    // Addons config
    $addons = $this->get_addons_config($pid);

    echo '<div class="clsr-wrap" style="margin:14px 0;padding:14px;border:1px solid #eee;border-radius:10px;">';
    echo '<h3 style="margin:0 0 10px;font-size:16px;">Configura tu servicio</h3>';

    // Addons UI
    if (!empty($addons)) {
      foreach ($addons as $group) {
        $gid = isset($group['group_id']) ? sanitize_key($group['group_id']) : '';
        $title = isset($group['title']) ? esc_html($group['title']) : 'Opciones';
        $type = isset($group['type']) ? $group['type'] : 'radio';
        $required = !empty($group['required']);

        if (!$gid || empty($group['options']) || !is_array($group['options'])) continue;

        $req_badge = $required ? ' <span style="color:#b00;font-weight:700;">(Obligatorio)</span>' : '';
        echo '<div class="clsr-group" data-group-id="'.esc_attr($gid).'" data-required="'.($required?'1':'0').'" style="margin:12px 0;">';
        echo '<div style="font-weight:700;margin-bottom:6px;">'.$title.$req_badge.'</div>';

        if ($type === 'checkbox') {
          foreach ($group['options'] as $idx => $opt) {
            $label = isset($opt['label']) ? esc_html($opt['label']) : 'Opción';
            $price = isset($opt['price']) ? floatval($opt['price']) : 0;
            $name = 'clsr_addon_'.$gid.'[]';
            $value = $idx;

            echo '<label style="display:block;margin:6px 0;">';
            echo '<input type="checkbox" name="'.esc_attr($name).'" value="'.esc_attr($value).'" data-price="'.esc_attr($price).'"> ';
            echo $label . ' <small style="color:#666;">(+'.wc_price($price).')</small>';
            echo '</label>';
          }
        } else {
          // radio
          $name = 'clsr_addon_'.$gid;
          foreach ($group['options'] as $idx => $opt) {
            $label = isset($opt['label']) ? esc_html($opt['label']) : 'Opción';
            $price = isset($opt['price']) ? floatval($opt['price']) : 0;
            echo '<label style="display:block;margin:6px 0;">';
            echo '<input type="radio" name="'.esc_attr($name).'" value="'.esc_attr($idx).'" data-price="'.esc_attr($price).'" '.(!$required && $idx===0?'':'').'> ';
            echo $label . ' <small style="color:#666;">(+'.wc_price($price).')</small>';
            echo '</label>';
          }
        }

        echo '<div class="clsr-group-error" style="display:none;color:#b00;font-size:13px;margin-top:6px;">Debes seleccionar una opción en este grupo.</div>';
        echo '</div>';
      }
    }

    // Date field
    echo '<div style="margin:14px 0 8px;">';
    echo '<div style="font-weight:700;margin-bottom:6px;">Día del servicio <span style="color:#b00;font-weight:700;">(Obligatorio)</span></div>';
    echo '<input type="date" name="clsr_date" id="clsr_date" required style="padding:8px;border:1px solid #ddd;border-radius:8px;">';
    echo '<div id="clsr_date_error" style="display:none;color:#b00;font-size:13px;margin-top:6px;">Debes seleccionar la fecha.</div>';
    echo '</div>';

    // Slot field
    echo '<div style="margin:14px 0 8px;">';
    echo '<div style="font-weight:700;margin-bottom:6px;">Turno <span style="color:#b00;font-weight:700;">(Obligatorio)</span></div>';
    foreach ($slots as $slot) {
      echo '<label style="display:block;margin:6px 0;">';
      echo '<input type="radio" name="clsr_slot" value="'.esc_attr($slot['id']).'" '.(($slot === reset($slots)) ? 'checked' : '').'> ';
      echo esc_html($slot['label']).' <small style="color:#666;">('.intval($slot['capacity']).' cupos)</small>';
      echo '</label>';
    }
    echo '<div id="clsr_slot_status" style="font-size:13px;margin-top:6px;"></div>';
    echo '</div>';

    // Deposit choice
    echo '<div style="margin:14px 0 6px;">';
    echo '<div style="font-weight:700;margin-bottom:6px;">Pago</div>';
    echo '<label style="display:block;margin:6px 0;">';
    echo '<input type="radio" name="clsr_pay_choice" value="deposit" checked> Pagar anticipo ('.$deposit_pct.'%)';
    echo '</label>';
    if ($allow_full) {
      echo '<label style="display:block;margin:6px 0;">';
      echo '<input type="radio" name="clsr_pay_choice" value="full"> Pagar 100%';
      echo '</label>';
    }
    echo '</div>';

    // Live summary
    echo '<div class="clsr-summary" style="margin-top:12px;padding:10px;background:#fafafa;border-radius:10px;">';
    echo '<div style="font-weight:700;margin-bottom:6px;">Resumen</div>';
    echo '<div>Subtotal servicio: <strong id="clsr_total">'.wc_price($product->get_price()).'</strong></div>';
    echo '<div>A pagar ahora: <strong id="clsr_pay_now">—</strong></div>';
    echo '</div>';

    wp_nonce_field('clsr_add_to_cart', 'clsr_nonce');

    echo '</div>';
  }

  /* -----------------------------
   * Validate add to cart
   * ----------------------------- */
  public function validate_add_to_cart($passed, $product_id, $qty) {
    if (get_post_meta($product_id, '_clsr_enabled', true) !== 'yes') return $passed;
    if (!$passed) return false;

    // Nonce
    if (empty($_POST['clsr_nonce']) || !wp_verify_nonce($_POST['clsr_nonce'], 'clsr_add_to_cart')) {
      wc_add_notice('No se pudo validar la solicitud. Intenta de nuevo.', 'error');
      return false;
    }

    // Date required
    $date = isset($_POST['clsr_date']) ? sanitize_text_field($_POST['clsr_date']) : '';
    if (!$date) {
      wc_add_notice('Debes seleccionar la fecha del servicio.', 'error');
      return false;
    }

    // Validate date rule: min days + allowed weekdays
    if (!$this->is_date_allowed($product_id, $date)) {
      wc_add_notice('La fecha seleccionada no está disponible. Elige otro día.', 'error');
      return false;
    }

    // Validate required radio groups
    $addons = $this->get_addons_config($product_id);
    foreach ($addons as $group) {
      $gid = isset($group['group_id']) ? sanitize_key($group['group_id']) : '';
      $type = isset($group['type']) ? $group['type'] : 'radio';
      $required = !empty($group['required']);

      $field = 'clsr_addon_'.$gid;
      if (!$required) continue;
      $selection = $_POST[$field] ?? null;
      $is_empty = $type === 'checkbox'
        ? empty(array_filter((array)$selection, function($value) { return $value === '0' || !empty($value); }))
        : ($selection === null || (string)$selection === '');
      if ($is_empty) {
        wc_add_notice('Debes seleccionar una opción en: '.($group['title'] ?? $gid), 'error');
        return false;
      }
    }

    // Pay choice
    $pay = isset($_POST['clsr_pay_choice']) ? sanitize_key($_POST['clsr_pay_choice']) : 'deposit';
    if (!in_array($pay, ['deposit','full'], true)) $pay = 'deposit';

    $allow_full = (get_post_meta($product_id, '_clsr_allow_full', true) === 'yes');
    if ($pay === 'full' && !$allow_full) {
      wc_add_notice('Este servicio no permite pago total en línea.', 'error');
      return false;
    }

    // El claim usa un bloqueo por producto/fecha/turno y cierra la ventana de carrera.
    $slot = isset($_POST['clsr_slot']) ? sanitize_key($_POST['clsr_slot']) : '';
    $claim = $this->create_claim($product_id, $date, $slot, max(1, intval($qty)));
    if (is_wp_error($claim)) {
      wc_add_notice(esc_html($claim->get_error_message()), 'error');
      return false;
    }
    $_POST['clsr_slot'] = $claim['slot'];
    $_POST['clsr_claim_token'] = $claim['token'];

    return $passed;
  }

  private function is_date_allowed($product_id, $date_ymd) {
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)$date_ymd)) return false;
    $date_parts = array_map('intval', explode('-', $date_ymd));
    if (count($date_parts) !== 3 || !checkdate($date_parts[1], $date_parts[2], $date_parts[0])) return false;
    $allow_same_day = (get_post_meta($product_id, '_clsr_allow_same_day', true) === 'yes');
    $min_days = intval(get_post_meta($product_id, '_clsr_min_days', true));
    $min_days = max(0, $min_days);

    $days_allowed_csv = get_post_meta($product_id, '_clsr_days_allowed', true);
    $allowed = array_filter(array_map('intval', explode(',', $days_allowed_csv ?: '1,2,3,4,5,6,7')));

    $ts = strtotime($date_ymd.' 00:00:00');
    if (!$ts) return false;

    // weekday: PHP N => 1(Mon)..7(Sun)
    $weekday = intval(date('N', $ts));
    if (!in_array($weekday, $allowed, true)) return false;

    $today = strtotime(current_time('Y-m-d').' 00:00:00');
    if ($ts < $today) return false;

    if (!$allow_same_day && $ts === $today) return false;

    // min days rule (relative)
    $min_date = strtotime('+'.$min_days.' day', $today);
    if ($ts < $min_date) return false;

    return true;
  }

  /* -----------------------------
   * Cart item data + pricing
   * ----------------------------- */
  public function add_cart_item_data($cart_item_data, $product_id, $variation_id) {
    if (get_post_meta($product_id, '_clsr_enabled', true) !== 'yes') return $cart_item_data;

    $date = sanitize_text_field($_POST['clsr_date'] ?? '');
    $slot = sanitize_key($_POST['clsr_slot'] ?? 'full');
    $claim_token = sanitize_text_field($_POST['clsr_claim_token'] ?? '');
    $pay = sanitize_key($_POST['clsr_pay_choice'] ?? 'deposit');
    if (!in_array($pay, ['deposit','full'], true)) $pay = 'deposit';

    $addons = $this->get_addons_config($product_id);
    $selected = $this->extract_selected_addons_from_post($addons);

    $cart_item_data['clsr'] = [
      'date' => $date,
      'slot' => $slot,
      'claim_token' => preg_match('/^[a-f0-9]{64}$/', $claim_token) ? $claim_token : '',
      'pay_choice' => $pay,
      'selected_addons' => $selected,
      'addons_total' => $this->calculate_addons_total($addons, $selected),
    ];

    // Force unique line (so different dates/addons create different cart lines)
    $cart_item_data['unique_key'] = md5(wp_json_encode($cart_item_data['clsr']).microtime(true));

    return $cart_item_data;
  }

  public function apply_addons_price($cart) {
    if (is_admin() && !defined('DOING_AJAX')) return;
    if (!$cart) return;

    foreach ($cart->get_cart() as $cart_item) {
      if (empty($cart_item['clsr'])) continue;

      $product = $cart_item['data'];
      $base = floatval($product->get_price());
      $addons_total = floatval($cart_item['clsr']['addons_total'] ?? 0);

      $product->set_price($base + $addons_total);
    }
  }

  public function display_cart_item_data($item_data, $cart_item) {
    if (empty($cart_item['clsr'])) return $item_data;

    $clsr = $cart_item['clsr'];

    $item_data[] = [
      'key' => 'Fecha',
      'value' => esc_html($clsr['date']),
    ];

    if (!empty($clsr['slot'])) {
      $slot_map = $this->get_slot_map(intval($cart_item['product_id'] ?? 0));
      $slot_label = $slot_map[$clsr['slot']]['label'] ?? $clsr['slot'];
      $item_data[] = [
        'key' => 'Turno',
        'value' => esc_html($slot_label),
      ];
    }

    if (!empty($clsr['selected_addons']) && is_array($clsr['selected_addons'])) {
      foreach ($clsr['selected_addons'] as $gtitle => $labels) {
        $val = is_array($labels) ? implode(', ', array_map('esc_html', $labels)) : esc_html($labels);
        $item_data[] = [
          'key' => esc_html($gtitle),
          'value' => $val,
        ];
      }
    }

    $pay = ($clsr['pay_choice'] === 'full') ? '100%' : 'Anticipo';
    $item_data[] = [
      'key' => 'Pago',
      'value' => esc_html($pay),
    ];

    return $item_data;
  }

  public function save_order_item_meta($item, $cart_item_key, $values, $order) {
    if (empty($values['clsr'])) return;

    $clsr = $values['clsr'];
    $item->add_meta_data('Fecha del servicio', $clsr['date']);
    if (!empty($clsr['slot'])) {
      $slot_map = $this->get_slot_map($item->get_product_id());
      $item->add_meta_data('Turno', $slot_map[$clsr['slot']]['label'] ?? $clsr['slot']);
      $item->add_meta_data('_clsr_slot_id', $clsr['slot']);
    }
    if (!empty($clsr['claim_token'])) $item->add_meta_data('_clsr_claim_token', $clsr['claim_token']);

    if (!empty($clsr['selected_addons']) && is_array($clsr['selected_addons'])) {
      foreach ($clsr['selected_addons'] as $gtitle => $labels) {
        $val = is_array($labels) ? implode(', ', $labels) : $labels;
        $item->add_meta_data($gtitle, $val);
      }
    }

    $item->add_meta_data('Pago', ($clsr['pay_choice'] === 'full') ? '100%' : 'Anticipo');
  }

  public function save_order_meta($order, $data) {
    // Resumen a nivel de pedido
    $items = $order->get_items();
    $first_date = '';
    $first_slot = '';
    $pay_choice = 'deposit';
    $claim_tokens = [];

    foreach ($items as $it) {
      $d = $it->get_meta('Fecha del servicio');
      if ($d && !$first_date) $first_date = $d;
      $slot_id = sanitize_key($it->get_meta('_clsr_slot_id'));
      if ($slot_id && !$first_slot) $first_slot = $slot_id;
      $claim_token = sanitize_text_field($it->get_meta('_clsr_claim_token'));
      if ($claim_token) $claim_tokens[] = $claim_token;
      $p = $it->get_meta('Pago');
      if ($p === '100%') $pay_choice = 'full';
    }

    if ($first_date) $order->update_meta_data('_clsr_date', $first_date);
    if ($first_slot) $order->update_meta_data('_clsr_slot', $first_slot);
    if (!empty($claim_tokens)) {
      $order->update_meta_data('_clsr_claim_token', $claim_tokens[0]);
      $order->update_meta_data('_clsr_claim_tokens', wp_json_encode(array_values(array_unique($claim_tokens))));
    }
    $order->update_meta_data('_clsr_pay_choice', $pay_choice);

    // Calcular "a pagar ahora" (anticipo o total) usando el total del pedido
    $total = floatval($order->get_total());

    $pay_now = $this->get_pay_now_amount($order, $total);
    $order->update_meta_data('_clsr_pay_now', $pay_now);

    // Estado sugerido: solo cuando el pedido NO usa una pasarela automatizada
    // real. Antes esta linea forzaba on-hold sin condicion, lo que pisaria
    // cualquier pasarela que ya hubiera decidido el estado correcto (p. ej. un
    // gateway de Nequi que confirma por webhook). Las pasarelas reales se
    // anuncian via el filtro 'clsr_real_payment_gateways' (array de gateway
    // ids) para que este archivo no tenga que conocerlas de antemano.
    if (!$this->uses_real_payment_gateway($order)) {
      $order->update_status('on-hold', 'Pendiente de comprobante (WhatsApp).');
    }
  }

  private function uses_real_payment_gateway($order) {
    $real_gateways = apply_filters('clsr_real_payment_gateways', []);
    $method = (string) $order->get_payment_method();
    return $method !== '' && in_array($method, $real_gateways, true);
  }

  private function get_pay_now_amount($order, $total) {
    $pay_choice = $order->get_meta('_clsr_pay_choice');
    if ($pay_choice === 'full') return $this->round_up($total, self::ROUND_TO);

    // deposit
    $deposit_pct = 50; // por defecto; si quieres, podríamos promediar por item o tomar del primer producto
    // Intento: tomar el depósito del primer producto clsr
    foreach ($order->get_items() as $item) {
      $pid = $item->get_product_id();
      $p = intval(get_post_meta($pid, '_clsr_deposit_pct', true));
      if ($p > 0) { $deposit_pct = $p; break; }
    }

    $raw = ($total * $deposit_pct) / 100.0;
    return $this->round_up($raw, self::ROUND_TO);
  }

  private function round_up($amount, $multiple) {
    $multiple = max(1, intval($multiple));
    return ceil($amount / $multiple) * $multiple;
  }

  /* -----------------------------
   * Price HTML override (range)
   * ----------------------------- */
  public function override_price_html($price_html, $product) {
    if (!$product) return $price_html;
    $pid = $product->get_id();

    if (get_post_meta($pid, '_clsr_show_range', true) !== 'yes') return $price_html;

    $min = intval(get_post_meta($pid, '_clsr_range_min', true));
    $max = intval(get_post_meta($pid, '_clsr_range_max', true));
    if ($min <= 0 || $max <= 0 || $max < $min) return $price_html;

    return wc_price($min) . ' – ' . wc_price($max);
  }

  /* -----------------------------
   * Thank you WhatsApp CTA
   * ----------------------------- */
  public function thankyou_whatsapp_cta($order_id) {
    if (!$order_id) return;
    $order = wc_get_order($order_id);
    if (!$order) return;
    // Con una pasarela real (Nequi, Bre-B) el pago se confirma solo: no hay
    // comprobante que mandar.
    if ($this->uses_real_payment_gateway($order)) return;

    // Si el pedido no tiene meta clsr, no mostrar
    $date = $order->get_meta('_clsr_date');
    $pay_now = $order->get_meta('_clsr_pay_now');
    $pay_choice = $order->get_meta('_clsr_pay_choice');

    if (!$date && !$pay_now) return;

    $phone = get_option(self::OPT_WA_PHONE, '');
    $phone = preg_replace('/\D+/', '', $phone);
    if (!$phone) return;

    $template = get_option(self::OPT_WA_TEMPLATE, '');
    if (!$template) {
      $template =
"Hola Control Limpieza. Envío comprobante de transferencia.\n\nPedido: #{order_id}\nServicio: {order_items}\nFecha solicitada: {date}\nValor pagado: {pay_now} ({pay_label})\n\nAdjunto pantallazo.";
    }

    $items = [];
    foreach ($order->get_items() as $it) {
      $items[] = $it->get_name();
    }
    $items_str = implode(', ', $items);

    $pay_label = ($pay_choice === 'full') ? '100%' : '50%';
    $text = str_replace(
      ['{order_id}','{order_items}','{date}','{pay_now}','{pay_label}'],
      [$order->get_order_number(), $items_str, $date ?: '—', wc_price(floatval($pay_now ?: 0)), $pay_label],
      $template
    );

    $wa_url = 'https://wa.me/'.$phone.'?text='.rawurlencode($text);

    echo '<div style="margin:18px 0;padding:14px;border:1px solid #e7e7e7;border-radius:12px;">';
    echo '<h3 style="margin:0 0 8px;">Paso 2/2: Envía tu comprobante por WhatsApp</h3>';
    echo '<p style="margin:0 0 12px;color:#555;">Para confirmar tu reserva, envía el pantallazo o PDF del comprobante por WhatsApp.</p>';
    echo '<p style="margin:0 0 12px;"><strong>Valor a pagar ahora:</strong> '.wc_price(floatval($pay_now ?: 0)).'</p>';
    echo '<a href="'.esc_url($wa_url).'" target="_blank" rel="noopener" style="display:inline-block;padding:12px 14px;border-radius:10px;background:#25D366;color:#fff;text-decoration:none;font-weight:700;">Enviar comprobante por WhatsApp</a>';
    echo '</div>';
  }

  /* -----------------------------
   * Helpers for addons
   * ----------------------------- */
  private function get_addons_config($product_id) {
    $addons_json = get_post_meta($product_id, '_clsr_addons_json', true);
    $addons = json_decode($addons_json, true);
    if (!is_array($addons)) return [];

    foreach ($addons as &$group) {
      if (!is_array($group)) continue;
      if (isset($group['title'])) {
        $group['title'] = $this->repair_mojibake($group['title']);
      }
      if (isset($group['label'])) {
        $group['label'] = $this->repair_mojibake($group['label']);
      }
      if (empty($group['options']) || !is_array($group['options'])) continue;
      foreach ($group['options'] as &$option) {
        if (is_array($option) && isset($option['label'])) {
          $option['label'] = $this->repair_mojibake($option['label']);
        }
      }
      unset($option);
    }
    unset($group);
    return $addons;
  }

  private function extract_selected_addons_from_post($addons) {
    $selected = [];
    foreach ($addons as $group) {
      $gid = isset($group['group_id']) ? sanitize_key($group['group_id']) : '';
      $title = isset($group['title']) ? sanitize_text_field($group['title']) : $gid;
      $type = $group['type'] ?? 'radio';

      if (!$gid) continue;

      $field = 'clsr_addon_'.$gid;

      if ($type === 'checkbox') {
        $vals = isset($_POST[$field]) ? (array)$_POST[$field] : [];
        $vals = array_map('intval', $vals);
        $labels = [];
        foreach ($vals as $v) {
          $opt = $group['options'][$v] ?? null;
          if ($opt && isset($opt['label'])) $labels[] = sanitize_text_field($opt['label']);
        }
        if (!empty($labels)) $selected[$title] = $labels;
      } else {
        if (isset($_POST[$field])) {
          $idx = intval($_POST[$field]);
          $opt = $group['options'][$idx] ?? null;
          if ($opt && isset($opt['label'])) $selected[$title] = sanitize_text_field($opt['label']);
        }
      }
    }
    return $selected;
  }

  private function calculate_addons_total($addons, $selected) {
    // Recalcular total por índice seleccionado (más fiable que labels)
    $total = 0.0;

    foreach ($addons as $group) {
      $gid = isset($group['group_id']) ? sanitize_key($group['group_id']) : '';
      $type = $group['type'] ?? 'radio';
      if (!$gid || empty($group['options'])) continue;

      $field = 'clsr_addon_'.$gid;

      if ($type === 'checkbox') {
        $vals = isset($_POST[$field]) ? (array)$_POST[$field] : [];
        foreach ($vals as $v) {
          $v = intval($v);
          $opt = $group['options'][$v] ?? null;
          if ($opt) $total += floatval($opt['price'] ?? 0);
        }
      } else {
        if (isset($_POST[$field])) {
          $idx = intval($_POST[$field]);
          $opt = $group['options'][$idx] ?? null;
          if ($opt) $total += floatval($opt['price'] ?? 0);
        }
      }
    }

    return $total;
  }
}

/* -----------------------------
 * Settings page class
 * ----------------------------- */
if (!function_exists('clsr_define_settings_page_class')) {
  function clsr_define_settings_page_class() {
    if (!class_exists('WC_Settings_Page') || class_exists('CL_Servicios_Reserva_Settings')) return;

    class CL_Servicios_Reserva_Settings extends WC_Settings_Page {
    public function __construct() {
      $this->id    = 'clsr';
      $this->label = 'Servicios/Reservas';
      parent::__construct();
    }

    public function get_settings() {
      return [
        [
          'title' => 'Servicios / Reservas (Control Limpieza)',
          'type'  => 'title',
          'id'    => 'clsr_section_title',
        ],
        [
          'title'   => 'WhatsApp (global)',
          'desc'    => 'Número (incluye indicativo). Ej: 573001112233',
          'id'      => CL_Servicios_Reserva::OPT_WA_PHONE,
          'type'    => 'text',
          'default' => '',
        ],
        [
          'title'   => 'Plantilla mensaje WhatsApp',
          'desc'    => 'Variables: {order_id}, {order_items}, {date}, {pay_now}, {pay_label}',
          'id'      => CL_Servicios_Reserva::OPT_WA_TEMPLATE,
          'type'    => 'textarea',
          'default' =>
"Hola Control Limpieza. Envío comprobante de transferencia.\n\nPedido: #{order_id}\nServicio: {order_items}\nFecha solicitada: {date}\nValor pagado: {pay_now} ({pay_label})\n\nAdjunto pantallazo.",
        ],
        [
          'type' => 'sectionend',
          'id'   => 'clsr_section_end',
        ],
      ];
    }

    public function output() {
      WC_Admin_Settings::output_fields($this->get_settings());
    }

    public function save() {
      WC_Admin_Settings::save_fields($this->get_settings());
    }
    }
  }
}

// Puede que WooCommerce ya haya cargado la clase base. Si todavia no lo ha
// hecho, add_settings_page vuelve a intentar el registro de forma segura.
clsr_define_settings_page_class();

register_activation_hook(__FILE__, ['CL_Servicios_Reserva', 'activate']);
new CL_Servicios_Reserva();
