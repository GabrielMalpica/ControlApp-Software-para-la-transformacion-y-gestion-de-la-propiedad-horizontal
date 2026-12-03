<?php
/*
Plugin Name: Control SAS – Conjuntos + Crédito Mensual
Description: Registro de conjuntos con documentos, aprobación, panel en Mi Cuenta, cupo mensual, crédito fin de mes, descuento, catálogo y envío por rol + dashboard y cierre mensual.
Version: 1.2.0
Author: Control SAS
*/

if (!defined('ABSPATH'))
    exit;

/**
 * Menu padre compartido "Control SAS": agrupa este plugin y el marketplace
 * de operarios (control-marketplace) en un solo item del menu de wp-admin
 * en vez de cada uno con su propio top-level. Definido con guardas
 * defined()/function_exists() -y duplicado igual en control-marketplace.php-
 * para que funcione sin importar cual de los dos plugins se activa primero,
 * o si solo uno de los dos esta activo.
 */
if (!defined('CONTROL_SAS_MENU_SLUG')) {
    define('CONTROL_SAS_MENU_SLUG', 'control-sas');
}

if (!function_exists('control_sas_registrar_menu_padre')) {
    function control_sas_registrar_menu_padre()
    {
        add_menu_page(
            'Control SAS',
            'Control SAS',
            'manage_options',
            CONTROL_SAS_MENU_SLUG,
            'control_sas_render_dashboard',
            'dashicons-store',
            3
        );
    }
    add_action('admin_menu', 'control_sas_registrar_menu_padre', 5);
}

if (!function_exists('control_sas_render_dashboard')) {
    function control_sas_render_dashboard()
    {
        if (!current_user_can('manage_options'))
            return;

        echo '<div class="wrap"><h1>Control SAS</h1>';
        echo '<p>Panel central. Usa el menú de la izquierda para entrar a cada sección.</p>';
        echo '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px;margin-top:20px;">';

        if (class_exists('CLMK_Operario_Repo')) {
            $pendientes = (int) CLMK_Operario_Repo::contar(['estado' => 'pendiente']);
            printf(
                '<a href="%s" style="display:block;padding:18px;border:1px solid #ccd0d4;border-radius:8px;background:#fff;text-decoration:none;color:inherit;">'
                .'<h2 style="margin:0 0 6px;font-size:16px;">🧰 Operarios (Marketplace)</h2>'
                .'<p style="margin:0;color:#555;">%s</p></a>',
                esc_url(admin_url('admin.php?page=clmk-solicitudes')),
                $pendientes > 0 ? esc_html($pendientes . ' solicitud(es) pendiente(s)') : 'Sin solicitudes pendientes'
            );
        }

        if (class_exists('CLX_Conjuntos_Credito')) {
            printf(
                '<a href="%s" style="display:block;padding:18px;border:1px solid #ccd0d4;border-radius:8px;background:#fff;text-decoration:none;color:inherit;">'
                .'<h2 style="margin:0 0 6px;font-size:16px;">🏢 Conjuntos pendientes</h2>'
                .'<p style="margin:0;color:#555;">Registro y aprobación de cuentas de conjunto</p></a>',
                esc_url(admin_url('admin.php?page=clx-conjuntos'))
            );
            printf(
                '<a href="%s" style="display:block;padding:18px;border:1px solid #ccd0d4;border-radius:8px;background:#fff;text-decoration:none;color:inherit;">'
                .'<h2 style="margin:0 0 6px;font-size:16px;">💳 Crédito de conjuntos</h2>'
                .'<p style="margin:0;color:#555;">Cupo mensual y cierres de cuenta de cobro</p></a>',
                esc_url(admin_url('admin.php?page=clx-credito-conjuntos'))
            );
        }

        echo '</div></div>';
    }
}

final class CLX_Conjuntos_Credito
{

    // --- Rol y metas ---
    const ROLE_CONJUNTO = 'cliente_conjunto';
    const META_STATUS = 'clx_conjunto_status'; // pending | approved | rejected
    const META_DOCS = 'clx_conjunto_docs';   // array
    const META_NOTE = 'clx_conjunto_note';   // nota admin

    const META_NOMBRE = 'clx_conjunto_nombre';
    const META_NIT = 'clx_conjunto_nit';
    const META_TEL = 'clx_conjunto_tel';

    const META_POPUP_LAST_STATUS = 'clx_popup_last_status';
    const META_POPUP_PENDING = 'clx_popup_pending';

    // Crédito / beneficios
    const META_CUPO = 'clx_cupo_mensual';
    const META_DCTO = 'clx_descuento_pct';
    const META_SHIP_MUL = 'clx_shipping_mult';

    // Bloqueo por cierre/pago
    const META_CREDIT_LOCKED = 'clx_credit_locked';        // 0/1
    const META_CREDIT_LOCKED_MONTH = 'clx_credit_locked_month';  // YYYY-MM

    // Compatibilidad (si existía antes)
    const META_CUPO_LEGACY = '_cupo_mensual';

    // Control de consumo en pedidos crédito
    const ORDER_META_CREDIT_ADDED = '_clx_credit_added';

    // Métodos de pago que consumen cupo (TU gateway real)
    const CREDIT_PAYMENT_METHOD_IDS = ['conjunto_credito'];

    // Catálogo
    const PRODUCT_META_ONLY_CONJ = '_clx_only_conjunto';
    const PRODUCT_META_ONLY_PUB = '_clx_only_public';
    // Insumo para ControlApp (metas, modos, categorias): ver insumo-controlapp.php.

    // Archivos
    const MAX_FILE_MB_DEFAULT = 5;

    // My Account endpoint
    const ENDPOINT = 'conjunto';

    // “Factura” (cuenta de cobro) por cierre
    const META_INVOICE_MONTH = '_clx_invoice_month';
    const META_INVOICE_FOR_USER = '_clx_invoice_user_id';

    public static function init()
    {
        if (!class_exists('WooCommerce')) {
            add_action('admin_notices', function () {
                echo '<div class="notice notice-error"><p><strong>Control SAS – Conjuntos + Crédito Mensual</strong> requiere WooCommerce activo.</p></div>';
            });
            return;
        }

        // Roles + endpoint
        add_action('init', [__CLASS__, 'register_role'], 5);
        add_action('init', [__CLASS__, 'register_endpoint']);

        // Link en login
        add_action('woocommerce_login_form_end', [__CLASS__, 'render_login_link']);

        // Shortcode formulario registro/corrección
        add_shortcode('clx_registro_conjunto', [__CLASS__, 'shortcode_form']);
        add_action('init', [__CLASS__, 'handle_form_submit']);
        // Formulario hecho en HTML (widget HTML de Elementor): nonce, sesion y
        // documentos por AJAX, ver formulario_config().
        add_action('wp_ajax_clx_formulario_registro', [__CLASS__, 'formulario_config']);
        add_action('wp_ajax_nopriv_clx_formulario_registro', [__CLASS__, 'formulario_config']);

        // Documentos en Google Drive (plugin puente controlapp-archivos-drive)
        // y REST de solo lectura para la pantalla de ControlApp.
        add_action('controlapp_drive_subido', [__CLASS__, 'documento_subido_a_drive'], 10, 3);
        add_action('rest_api_init', [__CLASS__, 'rest_routes']);

        // Admin (pendientes)
        add_action('admin_menu', [__CLASS__, 'admin_menu']);
        add_action('admin_post_clx_conjunto_approve', [__CLASS__, 'admin_approve']);
        add_action('admin_post_clx_conjunto_reject', [__CLASS__, 'admin_reject']);

        // Admin (dashboard crédito + cierre)
        add_action('admin_menu', [__CLASS__, 'admin_menu_credito']);
        add_action('admin_post_clx_credit_close_month', [__CLASS__, 'admin_close_month']);

        // Perfil usuario (incluye compatibilidad con _cupo_mensual)
        add_action('show_user_profile', [__CLASS__, 'user_profile_fields']);
        add_action('edit_user_profile', [__CLASS__, 'user_profile_fields']);
        add_action('personal_options_update', [__CLASS__, 'save_user_profile_fields']);
        add_action('edit_user_profile_update', [__CLASS__, 'save_user_profile_fields']);

        // My Account: menú + contenido
        add_filter('woocommerce_account_menu_items', [__CLASS__, 'myaccount_menu'], 40);
        add_action('woocommerce_account_' . self::ENDPOINT . '_endpoint', [__CLASS__, 'myaccount_content']);

        // Popup/notice al entrar a Mi Cuenta luego de aprobar/rechazar
        add_action('wp_login', [__CLASS__, 'mark_popup_on_login'], 10, 2);
        add_action('template_redirect', [__CLASS__, 'maybe_show_status_popup'], 20);

        // Catálogo distinto
        add_action('woocommerce_product_options_advanced', [__CLASS__, 'product_checkboxes']);
        add_action('woocommerce_process_product_meta', [__CLASS__, 'save_product_checkboxes']);
        add_action('pre_get_posts', [__CLASS__, 'filter_catalog_visibility'], 20);
        // Expone "Solo Conjuntos"/"Solo Público" a la Store API: filter_catalog_visibility
        // solo filtra la query principal del tema (is_main_query), no la Store API que
        // consume la app. La app aplica este filtro ella misma leyendo estos campos.
        //
        // OJO con el momento: este init() corre en plugins_loaded (prioridad 20)
        // y WooCommerce ya disparo "woocommerce_blocks_loaded" para entonces, asi
        // que engancharse a el nunca ejecutaba el registro y la app jamas recibia
        // extensions.clx_catalogo (ni el publico del producto ni su insumo).
        // Si ya paso, se registra de una vez.
        if (did_action('woocommerce_blocks_loaded')) {
            self::register_store_api_data();
        } else {
            add_action('woocommerce_blocks_loaded', [__CLASS__, 'register_store_api_data']);
        }

        // Descuento especial
        add_action('woocommerce_cart_calculate_fees', [__CLASS__, 'apply_conjunto_discount'], 20, 1);

        // Envío distinto
        add_filter('woocommerce_package_rates', [__CLASS__, 'filter_shipping_rates'], 20, 2);

        // Gateways
        add_filter('woocommerce_payment_gateways', [__CLASS__, 'register_gateways']);

        // Validar cupo y bloqueo en checkout si escogen crédito
        add_action('woocommerce_after_checkout_validation', [__CLASS__, 'validate_credit_limit'], 20, 2);

        // Ajustar consumo cuando cambia estado (y desbloquear cuando paguen la cuenta de cobro)
        add_action('woocommerce_order_status_changed', [__CLASS__, 'order_status_changed'], 20, 4);

        // Flush endpoint rules al activar/desactivar
        register_activation_hook(__FILE__, [__CLASS__, 'on_activate']);
        register_deactivation_hook(__FILE__, [__CLASS__, 'on_deactivate']);

        // Asegurar shortcodes en contenido
        add_filter('the_content', 'do_shortcode', 11);
        add_filter('the_excerpt', 'do_shortcode', 11);
    }

    // ----------------------------
    // Helpers
    // ----------------------------
    private static function ym_now()
    {
        return wp_date('Y-m');
    }

    public static function is_credit_method_id($method_id)
    {
        $method_id = (string) $method_id;
        return in_array($method_id, self::CREDIT_PAYMENT_METHOD_IDS, true);
    }

    public static function is_cliente_conjunto($user_id = null)
    {
        $user = $user_id ? get_user_by('id', $user_id) : wp_get_current_user();
        return ($user && in_array(self::ROLE_CONJUNTO, (array) $user->roles, true));
    }

    public static function is_conjunto_approved($user_id)
    {
        $status = (string) get_user_meta($user_id, self::META_STATUS, true);
        if ($status !== 'approved')
            return false;
        $u = get_userdata($user_id);
        if (!$u)
            return false;
        return in_array(self::ROLE_CONJUNTO, (array) $u->roles, true);
    }

    // Cupo: usa meta nueva; si no existe, lee legacy
    public static function get_cupo($user_id)
    {
        $cupo = get_user_meta($user_id, self::META_CUPO, true);
        if ($cupo === '' || $cupo === null) {
            $legacy = get_user_meta($user_id, self::META_CUPO_LEGACY, true);
            if (is_numeric($legacy))
                return (float) $legacy;
            return 0.0;
        }
        return is_numeric($cupo) ? (float) $cupo : 0.0;
    }

    public static function set_cupo($user_id, $value)
    {
        $value = max(0, (float) $value);
        update_user_meta($user_id, self::META_CUPO, $value);
        update_user_meta($user_id, self::META_CUPO_LEGACY, $value);
    }

    // ----------------------------
    // Activación / roles / endpoint
    // ----------------------------
    public static function on_activate()
    {
        self::register_role();
        self::register_endpoint();
        flush_rewrite_rules();
    }
    public static function on_deactivate()
    {
        flush_rewrite_rules();
    }
    public static function register_role()
    {
        if (!get_role(self::ROLE_CONJUNTO)) {
            $customer = get_role('customer');
            add_role(
                self::ROLE_CONJUNTO,
                'Cliente Conjunto',
                $customer ? $customer->capabilities : ['read' => true]
            );
        }
    }
    public static function register_endpoint()
    {
        add_rewrite_endpoint(self::ENDPOINT, EP_ROOT | EP_PAGES);
    }

    // ----------------------------
    // Config documentos
    // ----------------------------
    public static function required_docs()
    {
        $docs = [
            'rut' => ['label' => 'RUT (PDF/JPG/PNG)', 'required' => true],
            'cedula' => ['label' => 'Cédula representante legal (PDF/JPG/PNG)', 'required' => true],
            'camara' => ['label' => 'Cámara de Comercio (si aplica)', 'required' => false],
        ];
        return apply_filters('clx_conjunto_required_docs', $docs);
    }
    public static function max_file_mb()
    {
        $mb = apply_filters('clx_conjunto_max_file_mb', self::MAX_FILE_MB_DEFAULT);
        $mb = is_numeric($mb) ? (int) $mb : self::MAX_FILE_MB_DEFAULT;
        return max(1, $mb);
    }
    public static function allowed_mimes()
    {
        return apply_filters('clx_conjunto_allowed_mimes', [
            'application/pdf',
            'image/jpeg',
            'image/png',
        ]);
    }

    // ----------------------------
    // Login link + formulario
    // ----------------------------
    public static function render_login_link()
    {
        $url = esc_url(site_url('/registro-conjunto/'));
        echo '<p style="margin-top:10px;">¿Eres un conjunto residencial o una empresa? <a href="' . $url . '"><strong>Regístrate aquí</strong></a></p>';
    }

    public static function shortcode_form()
    {
        if (is_user_logged_in()) {
            $user_id = get_current_user_id();
            $status = strtolower(trim((string) get_user_meta($user_id, self::META_STATUS, true)));

            if ($status === 'rejected')
                return self::shortcode_resubmit_form($user_id);
            if ($status === 'pending')
                return '<div class="woocommerce-info">Tu solicitud ya está pendiente. Estamos revisando tu documentación.</div>';
            if ($status === 'approved' && self::is_conjunto_approved($user_id))
                return '<div class="woocommerce-message">Tu cuenta ya está aprobada como Conjunto.</div>';
            return '<div class="woocommerce-info">Ya tienes sesión iniciada.</div>';
        }

        $docs = self::required_docs();
        $maxMb = self::max_file_mb();

        ob_start(); ?>
        <div class="woocommerce">
            <h2>Registro para Conjuntos o Empresas</h2>
            <p>Sube la documentación. Tu solicitud quedará pendiente de aprobación.</p>

            <?php if (!empty($_GET['clx_ok'])): ?>
                <div class="woocommerce-message">¡Listo! Recibimos tu solicitud. Te avisaremos cuando sea aprobada. <br>Puedes
                    iniciar sesión para ver el estado de verificación de tu cuento desde este mismo momento</div>
            <?php endif; ?>

            <?php if (!empty($_GET['clx_err'])): ?>
                <div class="woocommerce-error">No se pudo enviar. Revisa campos y documentos obligatorios.</div>
            <?php endif; ?>

            <form method="post" enctype="multipart/form-data">
                <?php wp_nonce_field('clx_reg_conjunto', 'clx_nonce'); ?>
                <input type="hidden" name="clx_action" value="register_conjunto" />

                <p class="form-row form-row-wide">
                    <label>Nombre del Conjunto <span class="required">*</span></label>
                    <input type="text" name="conjunto_nombre" required />
                </p>

                <p class="form-row form-row-first">
                    <label>NIT <span class="required">*</span></label>
                    <input type="text" name="conjunto_nit" required />
                </p>

                <p class="form-row form-row-last">
                    <label>Teléfono <span class="required">*</span></label>
                    <input type="text" name="conjunto_tel" required />
                </p>

                <div class="clear"></div>

                <p class="form-row form-row-wide">
                    <label>Correo <span class="required">*</span></label>
                    <input type="email" name="email" required />
                </p>

                <p class="form-row form-row-first">
                    <label>Contraseña (mínimo 8 caracteres) <span class="required">*</span></label>
                    <input type="password" name="pass" required minlength="8" />
                </p>

                <p class="form-row form-row-last">
                    <label>Confirmar contraseña <span class="required">*</span></label>
                    <input type="password" name="pass2" required />
                </p>

                <div class="clear"></div>

                <h3 style="margin-top:16px;">Documentos</h3>
                <p style="opacity:.8;margin-top:-6px;">Tipos permitidos: PDF/JPG/PNG. Tamaño máximo:
                    <?php echo esc_html($maxMb); ?>MB por archivo.</p>

                <?php foreach ($docs as $key => $cfg): ?>
                    <p class="form-row form-row-wide">
                        <label>
                            <?php echo esc_html($cfg['label']); ?>
                            <?php if (!empty($cfg['required'])): ?><span class="required">*</span><?php endif; ?>
                        </label>
                        <input type="file" name="doc_<?php echo esc_attr($key); ?>" <?php echo !empty($cfg['required']) ? 'required' : ''; ?> />
                    </p>
                <?php endforeach; ?>

                <p class="form-row">
                    <button type="submit" class="button">Enviar solicitud</button>
                </p>
            </form>
        </div>
        <?php
        return ob_get_clean();
    }


    public static function shortcode_resubmit_form($user_id)
    {
        $docs = self::required_docs();
        $maxMb = self::max_file_mb();

        $nombre = (string) get_user_meta($user_id, self::META_NOMBRE, true);
        $nit = (string) get_user_meta($user_id, self::META_NIT, true);
        $tel = (string) get_user_meta($user_id, self::META_TEL, true);
        $note = (string) get_user_meta($user_id, self::META_NOTE, true);

        ob_start(); ?>
        <div class="woocommerce">
            <h2>Corrección de Registro para Conjuntos</h2>

            <div class="woocommerce-error" style="margin-bottom:12px;">
                Tu solicitud fue rechazada. Sube los documentos corregidos para que podamos revisarlos nuevamente.
            </div>

            <?php if ($note): ?>
                <p><strong>Nota del revisor:</strong> <?php echo esc_html($note); ?></p>
            <?php endif; ?>

            <?php if (!empty($_GET['clx_ok'])): ?>
                <div class="woocommerce-message">¡Listo! Recibimos tu corrección. Tu solicitud quedó pendiente de revisión.</div>
            <?php endif; ?>

            <?php if (!empty($_GET['clx_err'])): ?>
                <div class="woocommerce-error">No se pudo enviar. Revisa documentos obligatorios y formato.</div>
            <?php endif; ?>

            <form method="post" enctype="multipart/form-data">
                <?php wp_nonce_field('clx_resubmit_conjunto', 'clx_nonce'); ?>
                <input type="hidden" name="clx_action" value="resubmit_conjunto" />

                <p class="form-row form-row-wide">
                    <label>Nombre del Conjunto <span class="required">*</span></label>
                    <input type="text" name="conjunto_nombre" value="<?php echo esc_attr($nombre); ?>" required />
                </p>

                <p class="form-row form-row-first">
                    <label>NIT <span class="required">*</span></label>
                    <input type="text" name="conjunto_nit" value="<?php echo esc_attr($nit); ?>" required />
                </p>

                <p class="form-row form-row-last">
                    <label>Teléfono <span class="required">*</span></label>
                    <input type="text" name="conjunto_tel" value="<?php echo esc_attr($tel); ?>" required />
                </p>

                <div class="clear"></div>

                <h3 style="margin-top:16px;">Documentos (corregidos)</h3>
                <p style="opacity:.8;margin-top:-6px;">Tipos permitidos: PDF/JPG/PNG. Tamaño máximo:
                    <?php echo esc_html($maxMb); ?>MB por archivo.</p>

                <?php foreach ($docs as $key => $cfg): ?>
                    <p class="form-row form-row-wide">
                        <label>
                            <?php echo esc_html($cfg['label']); ?>
                            <?php if (!empty($cfg['required'])): ?><span class="required">*</span><?php endif; ?>
                        </label>
                        <input type="file" name="doc_<?php echo esc_attr($key); ?>" <?php echo !empty($cfg['required']) ? 'required' : ''; ?> />
                        <small style="opacity:.75;">Sube el archivo nuevamente para reemplazarlo.</small>
                    </p>
                <?php endforeach; ?>

                <p class="form-row">
                    <button type="submit" class="button button-primary">Enviar corrección</button>
                </p>
            </form>
        </div>
        <?php
        return ob_get_clean();
    }

    // ----------------------------
    // Popup en Mi Cuenta
    // ----------------------------
    public static function mark_popup_on_login($user_login, $user)
    {
        if (!$user || empty($user->ID))
            return;
        $status = get_user_meta($user->ID, self::META_STATUS, true);
        if (!$status)
            return;
        update_user_meta($user->ID, self::META_POPUP_PENDING, 1);
    }

    public static function maybe_show_status_popup()
    {
        if (!function_exists('is_account_page') || !is_account_page())
            return;
        if (!is_user_logged_in())
            return;
        if (!function_exists('wc_add_notice'))
            return;

        $user_id = get_current_user_id();
        $pending = (int) get_user_meta($user_id, self::META_POPUP_PENDING, true);
        if ($pending !== 1)
            return;

        $status = (string) get_user_meta($user_id, self::META_STATUS, true);
        if (!$status)
            return;

        $last_shown = (string) get_user_meta($user_id, self::META_POPUP_LAST_STATUS, true);
        if ($last_shown === $status) {
            delete_user_meta($user_id, self::META_POPUP_PENDING);
            return;
        }

        $registro_url = esc_url(site_url('/registro-conjunto/'));
        $nombre = esc_html(get_user_meta($user_id, self::META_NOMBRE, true));
        $note = (string) get_user_meta($user_id, self::META_NOTE, true);

        if ($status === 'approved' && self::is_conjunto_approved($user_id)) {
            $cupo = (float) self::get_cupo($user_id);
            $dcto = (float) get_user_meta($user_id, self::META_DCTO, true);
            $ship = (float) get_user_meta($user_id, self::META_SHIP_MUL, true);

            $beneficios = '<ul style="margin:10px 0 0 18px;">'
                . '<li><strong>Crédito fin de mes:</strong> ' . esc_html(wc_price($cupo)) . ' (si aplica)</li>'
                . '<li><strong>Descuento especial:</strong> ' . esc_html($dcto) . '%</li>'
                . '<li><strong>Catálogo exclusivo:</strong> productos “Solo Conjuntos”</li>'
                . '<li><strong>Envío preferencial:</strong> multiplicador ' . esc_html($ship) . '</li>'
                . '</ul>';

            $msg = '<div>'
                . '<p style="margin:0 0 6px 0;"><strong>¡Felicitaciones ' . ($nombre ?: 'Conjunto') . '!</strong> Tu cuenta fue aprobada como Conjunto. 🎉</p>'
                . '<p style="margin:0 0 6px 0;">Bienvenidos a Control S.A.S. Aquí tienes tus beneficios:</p>'
                . $beneficios
                . '<p style="margin:10px 0 0 0;">Si necesitas ayuda, escríbenos y lo dejamos “en Control”.</p>'
                . '</div>';

            wc_add_notice($msg, 'success');

        } elseif ($status === 'rejected') {
            $motivo = $note ? esc_html($note) : 'No se indicó una nota.';
            $msg = '<div>'
                . '<p style="margin:0 0 6px 0;"><strong>Lo sentimos, tu solicitud fue rechazada.</strong></p>'
                . '<p style="margin:0 0 8px 0;"><strong>Motivo:</strong> ' . $motivo . '</p>'
                . '<p style="margin:0;">Puedes corregirlo y volver a intentarlo aquí:</p>'
                . '<p style="margin:8px 0 0 0;"><a class="button" href="' . $registro_url . '">Corregir y reenviar</a></p>'
                . '</div>';

            wc_add_notice($msg, 'error');
        } else {
            delete_user_meta($user_id, self::META_POPUP_PENDING);
            return;
        }

        update_user_meta($user_id, self::META_POPUP_LAST_STATUS, $status);
        delete_user_meta($user_id, self::META_POPUP_PENDING);
    }

    // ----------------------------
    // Formulario hecho en HTML (widget HTML de Elementor)
    // ----------------------------

    /**
     * Configuracion del formulario de registro hecho en HTML
     * (docs/formularios-web/registro-conjunto.html). Ese HTML se copia igual
     * en local y en produccion y la pagina queda en cache (LiteSpeed), asi que
     * lo que cambia por visita -nonce, sesion, estado de la solicitud- se pide
     * aqui. El envio va al mismo handle_form_submit() que el shortcode.
     */
    public static function formulario_config()
    {
        nocache_headers();
        do_action('litespeed_control_set_nocache', 'formulario de registro de conjuntos');

        $documentos = [];
        foreach (self::required_docs() as $key => $cfg) {
            $documentos[] = [
                'clave' => (string) $key,
                'etiqueta' => self::etiqueta_corta($cfg['label'] ?? $key),
                'requerido' => !empty($cfg['required']),
            ];
        }
        $base = [
            'ok' => true,
            'documentos' => $documentos,
            'max_mb' => self::max_file_mb(),
            'cuenta_url' => function_exists('wc_get_page_permalink') ? (string) wc_get_page_permalink('myaccount') : site_url('/mi-cuenta/'),
        ];

        if (!is_user_logged_in()) {
            wp_send_json($base + ['modo' => 'registro', 'nonce' => wp_create_nonce('clx_reg_conjunto')]);
        }

        $user_id = get_current_user_id();
        $status = strtolower(trim((string) get_user_meta($user_id, self::META_STATUS, true)));
        if ($status === 'rejected') {
            wp_send_json($base + [
                'modo' => 'correccion',
                'nonce' => wp_create_nonce('clx_resubmit_conjunto'),
                'datos' => [
                    'nombre' => (string) get_user_meta($user_id, self::META_NOMBRE, true),
                    'nit' => (string) get_user_meta($user_id, self::META_NIT, true),
                    'telefono' => (string) get_user_meta($user_id, self::META_TEL, true),
                ],
                'nota' => (string) get_user_meta($user_id, self::META_NOTE, true),
            ]);
        }
        if ($status === 'pending') {
            wp_send_json($base + ['modo' => 'pendiente']);
        }
        if ($status === 'approved' && self::is_conjunto_approved($user_id)) {
            wp_send_json($base + ['modo' => 'aprobado']);
        }
        wp_send_json($base + ['modo' => 'sesion']);
    }

    /** Pagina desde la que se envio el formulario (el shortcode o el HTML). */
    private static function pagina_de_origen()
    {
        // wp_get_referer() da false si el formulario se envio a la misma URL
        // (es el caso: ambos formularios se envian a su propia pagina).
        $volver = wp_get_referer() ?: wp_unslash($_SERVER['REQUEST_URI'] ?? '');
        $volver = $volver ?: site_url('/registro-conjunto/');
        return remove_query_arg(['clx_ok', 'clx_err'], $volver);
    }

    /**
     * Vuelve al formulario con un codigo de error. El shortcode muestra un
     * aviso general; el formulario HTML lo traduce a un mensaje concreto.
     */
    private static function volver_con_error($codigo)
    {
        wp_safe_redirect(add_query_arg('clx_err', sanitize_key($codigo), self::pagina_de_origen()));
        exit;
    }

    private static function volver_con_exito()
    {
        wp_safe_redirect(add_query_arg('clx_ok', '1', self::pagina_de_origen()));
        exit;
    }

    // ----------------------------
    // Procesar registro + corrección
    // ----------------------------
    public static function handle_form_submit()
    {
        if (empty($_POST['clx_action']))
            return;

        $action = sanitize_text_field($_POST['clx_action']);
        if (!in_array($action, ['register_conjunto', 'resubmit_conjunto'], true))
            return;

        // Campo trampa del formulario HTML: si un bot lo llena, se le responde
        // como si todo hubiera salido bien, sin crear nada.
        if (!empty($_POST['clx_web']))
            self::volver_con_exito();

        $expected = ($action === 'resubmit_conjunto') ? 'clx_resubmit_conjunto' : 'clx_reg_conjunto';
        if (!isset($_POST['clx_nonce']) || !wp_verify_nonce($_POST['clx_nonce'], $expected))
            self::volver_con_error('sesion_vencida');

        $nombre = sanitize_text_field($_POST['conjunto_nombre'] ?? '');
        $nit = sanitize_text_field($_POST['conjunto_nit'] ?? '');
        $tel = sanitize_text_field($_POST['conjunto_tel'] ?? '');

        if (!$nombre || !$nit || !$tel)
            self::volver_con_error('datos');

        $docs_cfg = self::required_docs();
        $maxBytes = self::max_file_mb() * 1024 * 1024;
        $wpMax = (int) wp_max_upload_size();
        $hardMax = min($maxBytes, $wpMax);
        $allowed = self::allowed_mimes();

        foreach ($docs_cfg as $key => $cfg) {
            $field = 'doc_' . $key;
            $hay_archivo = !empty($_FILES[$field]) && !empty($_FILES[$field]['name']);

            if (!empty($cfg['required']) && !$hay_archivo)
                self::volver_con_error('documento_falta');

            if ($hay_archivo) {
                if (!empty($_FILES[$field]['error']) && (int) $_FILES[$field]['error'] !== UPLOAD_ERR_OK) {
                    $error = (int) $_FILES[$field]['error'];
                    self::volver_con_error(in_array($error, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true) ? 'archivo_grande' : 'archivo');
                }

                $size = !empty($_FILES[$field]['size']) ? (int) $_FILES[$field]['size'] : 0;
                if ($size > $hardMax)
                    self::volver_con_error('archivo_grande');

                $fileName = $_FILES[$field]['name'];
                $tmpName = $_FILES[$field]['tmp_name'];
                $check = wp_check_filetype_and_ext($tmpName, $fileName);
                $mime = $check['type'] ?? '';

                if (empty($mime) || !in_array($mime, $allowed, true))
                    self::volver_con_error('archivo_tipo');
            }
        }

        require_once ABSPATH . 'wp-admin/includes/file.php';
        require_once ABSPATH . 'wp-admin/includes/media.php';
        require_once ABSPATH . 'wp-admin/includes/image.php';

        // 1) Reenvío (usuario logueado, status=rejected)
        if ($action === 'resubmit_conjunto') {
            if (!is_user_logged_in())
                self::volver_con_error('sesion');

            $user_id = get_current_user_id();
            $status = strtolower(trim((string) get_user_meta($user_id, self::META_STATUS, true)));
            if ($status !== 'rejected')
                self::volver_con_error('estado');

            update_user_meta($user_id, self::META_NOMBRE, $nombre);
            update_user_meta($user_id, self::META_NIT, $nit);
            update_user_meta($user_id, self::META_TEL, $tel);

            $uploaded = [];
            foreach ($docs_cfg as $key => $cfg) {
                $field = 'doc_' . $key;
                if (empty($_FILES[$field]) || empty($_FILES[$field]['name']))
                    continue;

                $doc = self::guardar_documento($field, $key, $cfg, $user_id, $nit, $nombre);
                if (is_wp_error($doc))
                    self::volver_con_error('guardar');
                $uploaded[$key] = $doc;
            }

            update_user_meta($user_id, self::META_DOCS, $uploaded);
            update_user_meta($user_id, self::META_STATUS, 'pending');
            update_user_meta($user_id, self::META_NOTE, '');

            $u = new WP_User($user_id);
            $u->set_role('customer');

            self::email_admin_new_request($user_id);

            self::volver_con_exito();
        }

        // 2) Registro nuevo (crear usuario)
        $email = sanitize_email($_POST['email'] ?? '');
        $pass = (string) ($_POST['pass'] ?? '');
        $pass2 = (string) ($_POST['pass2'] ?? '');

        if (!$email || !is_email($email))
            self::volver_con_error('correo');
        if (email_exists($email))
            self::volver_con_error('correo_existe');
        if (!$pass || $pass !== $pass2)
            self::volver_con_error('clave');
        if (strlen($pass) < 8)
            self::volver_con_error('clave_corta');

        $user_id = wp_create_user($email, $pass, $email);
        if (is_wp_error($user_id))
            self::volver_con_error('cuenta');

        wp_update_user(['ID' => $user_id, 'display_name' => $nombre]);

        update_user_meta($user_id, self::META_NOMBRE, $nombre);
        update_user_meta($user_id, self::META_NIT, $nit);
        update_user_meta($user_id, self::META_TEL, $tel);

        update_user_meta($user_id, self::META_STATUS, 'pending');
        update_user_meta($user_id, self::META_NOTE, '');

        self::set_cupo($user_id, 0);
        update_user_meta($user_id, self::META_DCTO, 0);
        update_user_meta($user_id, self::META_SHIP_MUL, 1.0);

        // por defecto NO bloqueado
        update_user_meta($user_id, self::META_CREDIT_LOCKED, 0);
        update_user_meta($user_id, self::META_CREDIT_LOCKED_MONTH, '');

        $uploaded = [];
        foreach ($docs_cfg as $key => $cfg) {
            $field = 'doc_' . $key;
            if (empty($_FILES[$field]) || empty($_FILES[$field]['name']))
                continue;

            $doc = self::guardar_documento($field, $key, $cfg, $user_id, $nit, $nombre);
            if (is_wp_error($doc))
                self::volver_con_error('guardar');
            $uploaded[$key] = $doc;
        }
        update_user_meta($user_id, self::META_DOCS, $uploaded);

        $u = new WP_User($user_id);
        $u->set_role('customer');

        self::email_admin_new_request($user_id);

        self::volver_con_exito();
    }

    /** "RUT (PDF/JPG/PNG)" -> "RUT": nombre corto del documento para Drive y para ControlApp. */
    private static function etiqueta_corta($label)
    {
        $corta = trim((string) preg_replace('/\s*\(.*\)\s*$/', '', (string) $label));
        return $corta !== '' ? $corta : (string) $label;
    }

    /**
     * Guarda un documento del formulario (ya validado). Con el plugin puente
     * "ControlApp - Archivos a Google Drive" activo, el archivo va a Drive
     * (carpeta "{NIT} - {Nombre}") y aqui solo se guarda su id, asi no ocupa
     * el almacenamiento de WordPress. Sin el puente, queda como antes en la
     * biblioteca de medios.
     *
     * @return array|WP_Error entrada para META_DOCS
     */
    private static function guardar_documento($field, $key, array $cfg, $user_id, $nit, $nombre)
    {
        if (!class_exists('ControlApp_Archivos_Drive')) {
            $attachment_id = media_handle_upload($field, 0);
            if (is_wp_error($attachment_id))
                return $attachment_id;
            return [
                'attachment_id' => $attachment_id,
                'url' => wp_get_attachment_url($attachment_id),
                'label' => $cfg['label'],
            ];
        }

        $tmp = $_FILES[$field]['tmp_name'];
        $check = wp_check_filetype_and_ext($tmp, $_FILES[$field]['name']);
        $mime = $check['type'] ?: 'application/octet-stream';
        $ext = $check['ext'] ?: strtolower(pathinfo($_FILES[$field]['name'], PATHINFO_EXTENSION));
        $nombre_archivo = self::etiqueta_corta($cfg['label']) . ' - ' . wp_date('Y-m-d') . '.' . $ext;

        $res = ControlApp_Archivos_Drive::subir_o_encolar(
            $tmp,
            $nombre_archivo,
            $mime,
            'conjunto',
            trim($nit . ' - ' . $nombre),
            ['tipo' => 'conjunto_doc', 'user_id' => (int) $user_id, 'clave' => (string) $key]
        );
        if (is_wp_error($res))
            return $res;

        return [
            'drive_file_id' => (string) ($res['file_id'] ?? ''),
            'pendiente' => isset($res['pendiente']),
            'trabajo' => (string) ($res['pendiente'] ?? ''),
            'label' => $cfg['label'],
            'nombre' => $nombre_archivo,
            'mime' => $mime,
            'subido_en' => current_time('mysql'),
        ];
    }

    /** Un documento que estaba en cola ya llego a Drive: se guarda su id. */
    public static function documento_subido_a_drive($contexto, $file_id, $trabajo = '')
    {
        if (($contexto['tipo'] ?? '') !== 'conjunto_doc')
            return;
        $user_id = absint($contexto['user_id'] ?? 0);
        $clave = (string) ($contexto['clave'] ?? '');
        $docs = get_user_meta($user_id, self::META_DOCS, true);
        if (!$user_id || !is_array($docs) || empty($docs[$clave]))
            return;
        // Si el conjunto reenvio documentos mientras este estaba en cola, el
        // registro ya apunta a otro trabajo: no se pisa.
        if (($docs[$clave]['trabajo'] ?? '') !== (string) $trabajo)
            return;
        $docs[$clave]['drive_file_id'] = (string) $file_id;
        $docs[$clave]['pendiente'] = false;
        $docs[$clave]['trabajo'] = '';
        update_user_meta($user_id, self::META_DOCS, $docs);
    }

    /** Enlace del documento: Drive si ya subio, la URL vieja si es de antes del cambio. */
    private static function url_documento(array $doc)
    {
        if (!empty($doc['drive_file_id']) && class_exists('ControlApp_Archivos_Drive'))
            return ControlApp_Archivos_Drive::url_drive($doc['drive_file_id']);
        if (!empty($doc['drive_file_id']))
            return 'https://drive.google.com/file/d/' . rawurlencode($doc['drive_file_id']) . '/view';
        return (string) ($doc['url'] ?? '');
    }

    /* ----------------------------
     * REST de solo lectura para ControlApp (pantalla "Solicitudes de la web").
     * ---------------------------- */

    public static function rest_routes()
    {
        register_rest_route('clx/v1', '/registros-conjuntos', [
            'methods' => WP_REST_Server::READABLE,
            'callback' => [__CLASS__, 'rest_listar_registros'],
            'permission_callback' => [__CLASS__, 'rest_autenticado'],
        ]);
    }

    /**
     * Mismo esquema que el marketplace (CLMK_Rest::autenticado_con_clave_woo),
     * copiado para no depender de ese plugin: Basic auth con una clave REST de
     * WooCommerce (ck_/cs_) de un usuario con manage_woocommerce.
     */
    public static function rest_autenticado($request)
    {
        if (current_user_can('manage_woocommerce'))
            return true;

        $auth = trim((string) $request->get_header('authorization'));
        if (stripos($auth, 'basic ') !== 0)
            return new WP_Error('clx_no_autorizado', 'No autorizado.', ['status' => 401]);
        $decod = base64_decode(substr($auth, 6), true);
        if (!$decod || strpos($decod, ':') === false)
            return new WP_Error('clx_credenciales', 'Credenciales inválidas.', ['status' => 401]);
        [$ck, $cs] = explode(':', $decod, 2);
        if (strpos($ck, 'ck_') !== 0 || strpos($cs, 'cs_') !== 0 || !function_exists('wc_api_hash'))
            return new WP_Error('clx_credenciales', 'Credenciales inválidas.', ['status' => 401]);

        global $wpdb;
        $fila = $wpdb->get_row($wpdb->prepare(
            "SELECT user_id, consumer_secret FROM {$wpdb->prefix}woocommerce_api_keys WHERE consumer_key = %s LIMIT 1",
            wc_api_hash($ck)
        ));
        if (!$fila || !hash_equals((string) $fila->consumer_secret, (string) $cs))
            return new WP_Error('clx_credenciales', 'Credenciales inválidas.', ['status' => 401]);
        if (!user_can((int) $fila->user_id, 'manage_woocommerce'))
            return new WP_Error('clx_sin_permiso', 'La credencial no tiene permiso suficiente.', ['status' => 403]);
        return true;
    }

    public static function rest_listar_registros($request)
    {
        $estado = sanitize_key((string) ($request->get_param('estado') ?? ''));
        $pagina = max(1, absint($request->get_param('pagina') ?? 1));
        $por_pagina = 20;

        $args = [
            'meta_key' => self::META_STATUS,
            'orderby' => 'registered',
            'order' => 'DESC',
            'number' => $por_pagina,
            'paged' => $pagina,
            'count_total' => true,
        ];
        if (in_array($estado, ['pending', 'approved', 'rejected'], true)) {
            $args['meta_value'] = $estado;
        } else {
            $args['meta_compare'] = 'EXISTS';
        }
        $consulta = new WP_User_Query($args);

        $items = [];
        foreach ($consulta->get_results() as $u) {
            $docs = get_user_meta($u->ID, self::META_DOCS, true);
            $documentos = [];
            foreach ((is_array($docs) ? $docs : []) as $clave => $d) {
                $drive = (string) ($d['drive_file_id'] ?? '');
                $documentos[] = [
                    'tipo' => (string) $clave,
                    'etiqueta' => self::etiqueta_corta($d['label'] ?? $clave),
                    'drive_file_id' => $drive !== '' ? $drive : null,
                    'mime' => (string) ($d['mime'] ?? ''),
                    'nombre' => (string) ($d['nombre'] ?? ''),
                    'en_servidor' => $drive === '' && !empty($d['url']),
                    'url_servidor' => $drive === '' && !empty($d['url']) ? esc_url_raw($d['url']) : null,
                    'pendiente' => !empty($d['pendiente']),
                ];
            }
            $items[] = [
                'id' => (int) $u->ID,
                'nombre' => (string) get_user_meta($u->ID, self::META_NOMBRE, true),
                'nit' => (string) get_user_meta($u->ID, self::META_NIT, true),
                'telefono' => (string) get_user_meta($u->ID, self::META_TEL, true),
                'correo' => (string) $u->user_email,
                'estado' => strtolower(trim((string) get_user_meta($u->ID, self::META_STATUS, true))),
                'nota' => (string) get_user_meta($u->ID, self::META_NOTE, true),
                'registrado_en' => gmdate('c', strtotime($u->user_registered . ' UTC')),
                'documentos' => $documentos,
            ];
        }

        return [
            'items' => $items,
            'total' => (int) $consulta->get_total(),
            'pagina' => $pagina,
            'por_pagina' => $por_pagina,
        ];
    }

    private static function email_admin_new_request($user_id)
    {
        $admin_email = get_option('admin_email');
        if (!$admin_email)
            return;

        $nombre = get_user_meta($user_id, self::META_NOMBRE, true);
        $nit = get_user_meta($user_id, self::META_NIT, true);
        $tel = get_user_meta($user_id, self::META_TEL, true);
        $user = get_userdata($user_id);

        $approve_url = wp_nonce_url(
            admin_url('admin-post.php?action=clx_conjunto_approve&user_id=' . $user_id),
            'clx_conjunto_action'
        );

        $subject = 'Nueva solicitud de Conjunto pendiente';
        $message = "Se recibió una nueva solicitud de Conjunto:\n\n"
            . "Conjunto: {$nombre}\n"
            . "Email: {$user->user_email}\n"
            . "NIT: {$nit}\n"
            . "Tel: {$tel}\n\n"
            . "Aprobar aquí:\n{$approve_url}\n\n"
            . "Panel de pendientes:\n"
            . admin_url('admin.php?page=clx-conjuntos') . "\n";

        wp_mail($admin_email, $subject, $message);
    }

    // ----------------------------
    // Admin: Pendientes
    // ----------------------------
    public static function admin_menu()
    {
        // Submenu de CONTROL_SAS_MENU_SLUG en vez de un top-level propio
        // -agrupa este plugin junto al marketplace de operarios bajo un
        // solo item del menu de wp-admin.
        add_submenu_page(
            CONTROL_SAS_MENU_SLUG,
            'Conjuntos Pendientes',
            'Conjuntos Pendientes',
            'manage_options',
            'clx-conjuntos',
            [__CLASS__, 'admin_page']
        );
    }

    public static function admin_page()
    {
        if (!current_user_can('manage_options'))
            return;

        $users = get_users([
            'meta_key' => self::META_STATUS,
            'meta_value' => 'pending',
            'number' => 100,
            'orderby' => 'registered',
            'order' => 'DESC',
        ]);

        echo '<div class="wrap"><h1>Conjuntos Pendientes</h1>';

        if (empty($users)) {
            echo '<p>No hay solicitudes pendientes.</p></div>';
            return;
        }

        echo '<table class="widefat striped"><thead><tr>
      <th>Conjunto</th><th>Email</th><th>NIT</th><th>Tel</th><th>Documentos</th><th>Acciones</th>
    </tr></thead><tbody>';

        foreach ($users as $u) {
            $nombre = esc_html(get_user_meta($u->ID, self::META_NOMBRE, true));
            $nit = esc_html(get_user_meta($u->ID, self::META_NIT, true));
            $tel = esc_html(get_user_meta($u->ID, self::META_TEL, true));
            $docs = get_user_meta($u->ID, self::META_DOCS, true);

            $approve_url = wp_nonce_url(
                admin_url('admin-post.php?action=clx_conjunto_approve&user_id=' . $u->ID),
                'clx_conjunto_action'
            );
            $reject_url = wp_nonce_url(
                admin_url('admin-post.php?action=clx_conjunto_reject&user_id=' . $u->ID),
                'clx_conjunto_action'
            );

            echo '<tr>';
            echo '<td><strong>' . $nombre . '</strong></td>';
            echo '<td>' . esc_html($u->user_email) . '</td>';
            echo '<td>' . $nit . '</td>';
            echo '<td>' . $tel . '</td>';

            echo '<td>';
            if (!empty($docs) && is_array($docs)) {
                foreach ($docs as $k => $d) {
                    $label = esc_html($d['label'] ?? $k);
                    $url = esc_url(self::url_documento(is_array($d) ? $d : []));
                    if ($url)
                        echo '<div><a href="' . $url . '" target="_blank" rel="noopener noreferrer">' . $label . '</a></div>';
                    elseif (!empty($d['pendiente']))
                        echo '<div>' . $label . ' <em>(subiendo a Drive…)</em></div>';
                }
            } else {
                echo '<em>Sin docs</em>';
            }
            echo '</td>';

            echo '<td>';
            echo '<button type="button" class="button button-primary clx-approve-btn" data-user="' . (int) $u->ID . '">Aprobar</button> ';
            echo '<div style="display:none" id="clx-approve-url-' . (int) $u->ID . '">' . esc_url($approve_url) . '</div>';

            echo '<button type="button" class="button clx-reject-btn" data-user="' . (int) $u->ID . '">Rechazar</button>';
            echo '<div style="display:none" id="clx-reject-url-' . (int) $u->ID . '">' . esc_url($reject_url) . '</div>';
            echo '</td>';

            echo '</tr>';
        }

        echo '</tbody></table>';
        ?>

        <div id="clx-reject-modal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999;">
            <div style="background:#fff;max-width:520px;margin:8% auto;padding:16px;border-radius:10px;">
                <h2 style="margin-top:0;">Rechazar solicitud</h2>
                <p>Escribe una nota (se enviará al conjunto):</p>
                <textarea id="clx-reject-note" style="width:100%;min-height:110px;"></textarea>
                <div style="margin-top:10px;display:flex;gap:10px;justify-content:flex-end;">
                    <button class="button" id="clx-reject-cancel" type="button">Cancelar</button>
                    <button class="button button-primary" id="clx-reject-send" type="button">Enviar rechazo</button>
                </div>
            </div>
        </div>

        <script>
            (function () {
                let currentUser = null;

                document.addEventListener('click', function (e) {
                    const btn = e.target.closest('.clx-reject-btn');
                    if (!btn) return;
                    currentUser = btn.getAttribute('data-user');
                    document.getElementById('clx-reject-note').value = '';
                    document.getElementById('clx-reject-modal').style.display = 'block';
                });

                document.getElementById('clx-reject-cancel').addEventListener('click', function () {
                    document.getElementById('clx-reject-modal').style.display = 'none';
                    currentUser = null;
                });

                document.getElementById('clx-reject-send').addEventListener('click', function () {
                    if (!currentUser) return;
                    const baseUrl = document.getElementById('clx-reject-url-' + currentUser).textContent.trim();
                    const note = encodeURIComponent(document.getElementById('clx-reject-note').value.trim());
                    window.location.href = baseUrl + '&note=' + note;
                });
            })();
        </script>

        <div id="clx-approve-modal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999;">
            <div style="background:#fff;max-width:520px;margin:8% auto;padding:16px;border-radius:10px;">
                <h2 style="margin-top:0;">Aprobar Conjunto</h2>
                <p>Define beneficios al aprobar:</p>

                <p style="margin:10px 0;">
                    <label><strong>Cupo mensual (COP)</strong></label><br>
                    <input id="clx-approve-cupo" type="number" min="0" step="1" style="width:100%;" value="0">
                </p>

                <p style="margin:10px 0;">
                    <label><strong>Descuento (%)</strong></label><br>
                    <input id="clx-approve-dcto" type="number" min="0" max="100" step="0.1" style="width:100%;" value="0">
                </p>

                <p style="margin:10px 0;">
                    <label><strong>Multiplicador envío</strong> (1.00 normal)</label><br>
                    <input id="clx-approve-ship" type="number" min="0" step="0.01" style="width:100%;" value="1.00">
                </p>

                <div style="margin-top:10px;display:flex;gap:10px;justify-content:flex-end;">
                    <button class="button" id="clx-approve-cancel" type="button">Cancelar</button>
                    <button class="button button-primary" id="clx-approve-send" type="button">Aprobar</button>
                </div>
            </div>
        </div>

        <script>
            (function () {
                let approveUser = null;

                document.addEventListener('click', function (e) {
                    const btn = e.target.closest('.clx-approve-btn');
                    if (!btn) return;
                    approveUser = btn.getAttribute('data-user');
                    document.getElementById('clx-approve-cupo').value = 0;
                    document.getElementById('clx-approve-dcto').value = 0;
                    document.getElementById('clx-approve-ship').value = 1.00;
                    document.getElementById('clx-approve-modal').style.display = 'block';
                });

                document.getElementById('clx-approve-cancel').addEventListener('click', function () {
                    document.getElementById('clx-approve-modal').style.display = 'none';
                    approveUser = null;
                });

                document.getElementById('clx-approve-send').addEventListener('click', function () {
                    if (!approveUser) return;
                    const baseUrl = document.getElementById('clx-approve-url-' + approveUser).textContent.trim();
                    const cupo = encodeURIComponent(document.getElementById('clx-approve-cupo').value || 0);
                    const dcto = encodeURIComponent(document.getElementById('clx-approve-dcto').value || 0);
                    const ship = encodeURIComponent(document.getElementById('clx-approve-ship').value || 1);
                    window.location.href = baseUrl + '&cupo=' + cupo + '&dcto=' + dcto + '&ship=' + ship;
                });
            })();
        </script>

        <?php
        echo '</div>';
    }

    public static function admin_approve()
    {
        if (!current_user_can('manage_options'))
            wp_die('No autorizado');
        check_admin_referer('clx_conjunto_action');

        $user_id = (int) ($_GET['user_id'] ?? 0);
        if (!$user_id) {
            wp_safe_redirect(admin_url('admin.php?page=clx-conjuntos'));
            exit;
        }

        $cupo = isset($_GET['cupo']) ? (float) $_GET['cupo'] : 0;
        $dcto = isset($_GET['dcto']) ? (float) $_GET['dcto'] : 0;
        $ship = isset($_GET['ship']) ? (float) $_GET['ship'] : 1.0;

        $cupo = max(0, $cupo);
        $dcto = max(0, min(100, $dcto));
        $ship = max(0, $ship);

        self::set_cupo($user_id, $cupo);
        update_user_meta($user_id, self::META_DCTO, $dcto);
        update_user_meta($user_id, self::META_SHIP_MUL, $ship);

        update_user_meta($user_id, self::META_STATUS, 'approved');
        update_user_meta($user_id, self::META_NOTE, '');

        // si apruebas, por defecto desbloqueado
        update_user_meta($user_id, self::META_CREDIT_LOCKED, 0);
        update_user_meta($user_id, self::META_CREDIT_LOCKED_MONTH, '');

        $u = new WP_User($user_id);
        $u->set_role(self::ROLE_CONJUNTO);

        self::email_user_status($user_id, 'approved', '');

        wp_safe_redirect(admin_url('admin.php?page=clx-conjuntos'));
        exit;
    }

    public static function admin_reject()
    {
        if (!current_user_can('manage_options'))
            wp_die('No autorizado');
        check_admin_referer('clx_conjunto_action');

        $user_id = (int) ($_GET['user_id'] ?? 0);
        $note = isset($_GET['note']) ? sanitize_textarea_field(wp_unslash($_GET['note'])) : '';

        if (!$user_id) {
            wp_safe_redirect(admin_url('admin.php?page=clx-conjuntos'));
            exit;
        }

        update_user_meta($user_id, self::META_STATUS, 'rejected');
        update_user_meta($user_id, self::META_NOTE, $note);

        $u = new WP_User($user_id);
        $u->set_role('customer');

        self::email_user_status($user_id, 'rejected', $note);

        wp_safe_redirect(admin_url('admin.php?page=clx-conjuntos'));
        exit;
    }

    private static function email_user_status($user_id, $status, $note)
    {
        $user = get_userdata($user_id);
        if (!$user || empty($user->user_email))
            return;

        $nombre = get_user_meta($user_id, self::META_NOMBRE, true);
        $my_account_url = function_exists('wc_get_page_permalink') ? wc_get_page_permalink('myaccount') : site_url('/mi-cuenta/');

        if ($status === 'approved') {
            $subject = 'Tu registro de Conjunto fue aprobado';
            $message = "Hola {$nombre},\n\n"
                . "Tu registro como Conjunto fue aprobado.\n"
                . "Ya puedes acceder a beneficios de Conjunto (crédito fin de mes si tienes cupo asignado).\n\n"
                . "Ingresa aquí:\n{$my_account_url}\n";
        } else {
            $subject = 'Tu registro de Conjunto requiere ajustes';
            $message = "Hola {$nombre},\n\n"
                . "Tu solicitud fue rechazada o requiere ajustes.\n"
                . (!empty($note) ? "Nota:\n{$note}\n\n" : "")
                . "Puedes corregir documentos y reenviar desde tu cuenta.\n\n"
                . "Mi cuenta:\n{$my_account_url}\n";
        }

        wp_mail($user->user_email, $subject, $message);
    }

    // ----------------------------
    // Perfil usuario: cupo/descuento/envío
    // ----------------------------
    public static function user_profile_fields($user)
    {
        if (!current_user_can('manage_options'))
            return;

        $status = get_user_meta($user->ID, self::META_STATUS, true);
        $cupo = self::get_cupo($user->ID);
        $dcto = get_user_meta($user->ID, self::META_DCTO, true);
        $shipm = get_user_meta($user->ID, self::META_SHIP_MUL, true);

        $locked = (int) get_user_meta($user->ID, self::META_CREDIT_LOCKED, true);
        $locked_month = (string) get_user_meta($user->ID, self::META_CREDIT_LOCKED_MONTH, true);

        $dcto = is_numeric($dcto) ? (float) $dcto : 0;
        $shipm = is_numeric($shipm) ? (float) $shipm : 1.0;

        ?>
        <h2>Control SAS – Conjunto</h2>
        <table class="form-table" role="presentation">
            <tr>
                <th><label>Estado Conjunto</label></th>
                <td><strong><?php echo esc_html($status ?: '—'); ?></strong></td>
            </tr>

            <tr>
                <th><label for="clx_cupo_mensual">Cupo mensual (crédito)</label></th>
                <td>
                    <input type="number" step="1" min="0" name="clx_cupo_mensual" id="clx_cupo_mensual"
                        value="<?php echo esc_attr($cupo); ?>" />
                    <p class="description">0 = sin crédito. Si asignas cupo, podrán pagar “fin de mes” hasta ese límite.</p>
                </td>
            </tr>

            <tr>
                <th><label for="clx_descuento_pct">Descuento especial (%)</label></th>
                <td>
                    <input type="number" step="0.1" min="0" max="100" name="clx_descuento_pct" id="clx_descuento_pct"
                        value="<?php echo esc_attr($dcto); ?>" />
                    <p class="description">Se aplica automáticamente en carrito para conjuntos aprobados.</p>
                </td>
            </tr>

            <tr>
                <th><label for="clx_shipping_mult">Multiplicador envío</label></th>
                <td>
                    <input type="number" step="0.01" min="0" name="clx_shipping_mult" id="clx_shipping_mult"
                        value="<?php echo esc_attr($shipm); ?>" />
                    <p class="description">Ej: 1.00 normal, 0.90 = 10% menos, 1.20 = 20% más.</p>
                </td>
            </tr>

            <tr>
                <th><label>Crédito bloqueado</label></th>
                <td>
                    <strong><?php echo $locked ? 'SI' : 'NO'; ?></strong>
                    <?php if ($locked && $locked_month): ?>
                        <p class="description">Mes bloqueado: <code><?php echo esc_html($locked_month); ?></code></p>
                    <?php endif; ?>
                    <p class="description" style="opacity:.8;">(Se bloquea al cerrar mes y se desbloquea automáticamente al
                        pagar la cuenta de cobro.)</p>
                </td>
            </tr>
        </table>
        <?php
    }

    public static function save_user_profile_fields($user_id)
    {
        if (!current_user_can('manage_options'))
            return;

        if (isset($_POST['clx_cupo_mensual'])) {
            self::set_cupo($user_id, (float) $_POST['clx_cupo_mensual']);
        }

        if (isset($_POST['clx_descuento_pct'])) {
            $v = (float) $_POST['clx_descuento_pct'];
            $v = max(0, min(100, $v));
            update_user_meta($user_id, self::META_DCTO, $v);
        }

        if (isset($_POST['clx_shipping_mult'])) {
            $v = (float) $_POST['clx_shipping_mult'];
            $v = max(0, $v);
            update_user_meta($user_id, self::META_SHIP_MUL, $v);
        }
    }

    // ----------------------------
    // My Account: estado + cupo/consumo/saldo
    // ----------------------------
    public static function myaccount_menu($items)
    {
        $new = [];
        foreach ($items as $k => $v) {
            $new[$k] = $v;
            if ($k === 'dashboard')
                $new[self::ENDPOINT] = 'Conjunto';
        }
        if (!isset($new[self::ENDPOINT]))
            $new[self::ENDPOINT] = 'Conjunto';
        return $new;
    }

    public static function myaccount_content()
    {
        $user_id = get_current_user_id();
        if (!$user_id) {
            echo '<p>Debes iniciar sesión.</p>';
            return;
        }

        $status = strtolower(trim((string) get_user_meta($user_id, self::META_STATUS, true)));
        $note = (string) get_user_meta($user_id, self::META_NOTE, true);
        $nombre = (string) get_user_meta($user_id, self::META_NOMBRE, true);
        $nit = (string) get_user_meta($user_id, self::META_NIT, true);

        echo '<h3>Estado de Conjunto</h3>';

        if ($status === 'pending') {
            echo '<div class="woocommerce-info">Tu solicitud está pendiente. Estamos revisando tu documentación.</div>';
        } elseif ($status === 'rejected') {
            $registro_url = esc_url(site_url('/registro-conjunto/'));
            echo '<div class="woocommerce-error">Tu solicitud fue rechazada.</div>';
            echo '<p><strong>Motivo:</strong> ' . esc_html($note ?: 'No se indicó una nota.') . '</p>';
            echo '<p><a class="button" href="' . $registro_url . '">Corregir y reenviar</a></p>';
        } elseif ($status === 'approved' && self::is_conjunto_approved($user_id)) {
            echo '<div class="woocommerce-message">Tu cuenta está aprobada como Conjunto.</div>';

            $cupo = (float) self::get_cupo($user_id);
            $used = (float) self::get_credit_used_current_month($user_id);
            $saldo = max(0, $cupo - $used);

            $locked = (int) get_user_meta($user_id, self::META_CREDIT_LOCKED, true);
            $locked_month = (string) get_user_meta($user_id, self::META_CREDIT_LOCKED_MONTH, true);

            echo '<ul>';
            echo '<li><strong>Cupo:</strong> ' . wp_kses_post(wc_price($cupo)) . '</li>';
            echo '<li><strong>Consumo mes:</strong> ' . wp_kses_post(wc_price($used)) . '</li>';
            echo '<li><strong>Saldo:</strong> ' . wp_kses_post(wc_price($saldo)) . '</li>';
            echo '</ul>';

            if ($locked) {
                echo '<div class="woocommerce-error"><strong>Crédito bloqueado</strong> por cierre pendiente de pago.'
                    . ($locked_month ? ' Mes: <code>' . esc_html($locked_month) . '</code>' : '')
                    . '</div>';
            }

            echo '<p><em>Si tienes cupo asignado, verás “Crédito Conjunto (fin de mes)” al finalizar compra.</em></p>';
        } else {
            echo '<p>Si eres un conjunto y aún no has enviado solicitud, regístrate aquí: <a href="' . esc_url(site_url('/registro-conjunto/')) . '">Registro Conjunto</a></p>';
        }

        if ($nombre || $nit) {
            echo '<hr><p><strong>Conjunto:</strong> ' . esc_html($nombre) . ' | <strong>NIT:</strong> ' . esc_html($nit) . '</p>';
        }
    }

    // ----------------------------
    // Catálogo distinto
    // ----------------------------
    public static function product_checkboxes()
    {
        echo '<div class="options_group">';
        woocommerce_wp_checkbox([
            'id' => self::PRODUCT_META_ONLY_CONJ,
            'label' => 'Solo Conjuntos',
            'description' => 'Si está activo, este producto/servicio solo se muestra a Conjuntos aprobados.',
        ]);
        woocommerce_wp_checkbox([
            'id' => self::PRODUCT_META_ONLY_PUB,
            'label' => 'Solo Público (no conjuntos)',
            'description' => 'Si está activo, este producto/servicio NO se muestra a Conjuntos.',
        ]);
        echo '</div>';
    }

    public static function save_product_checkboxes($post_id)
    {
        $v1 = isset($_POST[self::PRODUCT_META_ONLY_CONJ]) ? 'yes' : 'no';
        $v2 = isset($_POST[self::PRODUCT_META_ONLY_PUB]) ? 'yes' : 'no';
        update_post_meta($post_id, self::PRODUCT_META_ONLY_CONJ, $v1);
        update_post_meta($post_id, self::PRODUCT_META_ONLY_PUB, $v2);
    }

    // Expone "Solo Conjuntos" / "Solo Público" en la Store API (namespace
    // "clx_catalogo", distinto de "clx" que ya usa cl-servicios-reserva para
    // no pisar su registro) para que ControlApp pueda filtrar el catálogo por
    // audiencia usando el mismo checkbox que ya usan en el admin de WooCommerce.
    public static function register_store_api_data()
    {
        if (!function_exists('woocommerce_store_api_register_endpoint_data')) return;
        if (!class_exists('Automattic\\WooCommerce\\StoreApi\\Schemas\\V1\\ProductSchema')) return;

        try {
            woocommerce_store_api_register_endpoint_data([
                'endpoint' => Automattic\WooCommerce\StoreApi\Schemas\V1\ProductSchema::IDENTIFIER,
                'namespace' => 'clx_catalogo',
                'data_callback' => function ($product) {
                    $product_id = is_object($product) && method_exists($product, 'get_id') ? $product->get_id() : 0;
                    return array_merge([
                        'only_conjunto' => get_post_meta($product_id, self::PRODUCT_META_ONLY_CONJ, true) === 'yes',
                        'only_public' => get_post_meta($product_id, self::PRODUCT_META_ONLY_PUB, true) === 'yes',
                    ], CLX_Insumo_ControlApp::datos_store_api($product_id));
                },
                'schema_callback' => function () {
                    return [
                        'properties' => array_merge([
                            'only_conjunto' => [
                                'description' => 'Producto visible solo para conjuntos aprobados.',
                                'type' => 'boolean',
                                'readonly' => true,
                            ],
                            'only_public' => [
                                'description' => 'Producto visible solo para publico (no conjuntos).',
                                'type' => 'boolean',
                                'readonly' => true,
                            ],
                        ], CLX_Insumo_ControlApp::esquema_store_api()),
                    ];
                },
                'schema_type' => ARRAY_A,
            ]);
        } catch (Throwable $error) {
            if (function_exists('wc_get_logger')) {
                wc_get_logger()->error('No fue posible registrar extensions.clx_catalogo: ' . $error->getMessage(), ['source' => 'clx-conjuntos-credito']);
            }
        }
    }

    public static function filter_catalog_visibility($q)
    {
        if (is_admin() || !$q->is_main_query())
            return;
        if (!($q->is_post_type_archive('product') || $q->is_tax('product_cat') || $q->is_search()))
            return;

        $user_id = get_current_user_id();
        $is_conjunto = ($user_id && self::is_conjunto_approved($user_id));

        $meta_query = (array) $q->get('meta_query');

        if ($is_conjunto) {
            $meta_query[] = [
                'relation' => 'OR',
                ['key' => self::PRODUCT_META_ONLY_PUB, 'compare' => 'NOT EXISTS'],
                ['key' => self::PRODUCT_META_ONLY_PUB, 'value' => 'yes', 'compare' => '!='],
            ];
        } else {
            $meta_query[] = [
                'relation' => 'OR',
                ['key' => self::PRODUCT_META_ONLY_CONJ, 'compare' => 'NOT EXISTS'],
                ['key' => self::PRODUCT_META_ONLY_CONJ, 'value' => 'yes', 'compare' => '!='],
            ];
        }

        $q->set('meta_query', $meta_query);
    }

    // ----------------------------
    // Descuento por conjunto
    // ----------------------------
    public static function apply_conjunto_discount($cart)
    {
        if (is_admin() && !defined('DOING_AJAX'))
            return;

        $user_id = get_current_user_id();
        if (!$user_id || !self::is_conjunto_approved($user_id))
            return;

        $pct = (float) get_user_meta($user_id, self::META_DCTO, true);
        if ($pct <= 0)
            return;

        $subtotal = (float) $cart->get_subtotal();
        if ($subtotal <= 0)
            return;

        $discount = -1 * round($subtotal * ($pct / 100), 2);
        $cart->add_fee('Descuento Conjunto', $discount, false);
    }

    // ----------------------------
    // Envío: multiplicador tarifas
    // ----------------------------
    public static function filter_shipping_rates($rates, $package)
    {
        $user_id = get_current_user_id();
        if (!$user_id || !self::is_conjunto_approved($user_id))
            return $rates;

        $mul = (float) get_user_meta($user_id, self::META_SHIP_MUL, true);
        if ($mul <= 0)
            $mul = 1.0;
        if (abs($mul - 1.0) < 0.0001)
            return $rates;

        foreach ($rates as $rate_id => $rate) {
            if (isset($rate->cost))
                $rate->cost = round((float) $rate->cost * $mul, 2);
            if (!empty($rate->taxes) && is_array($rate->taxes)) {
                foreach ($rate->taxes as $k => $t)
                    $rate->taxes[$k] = round((float) $t * $mul, 2);
            }
            $rates[$rate_id] = $rate;
        }
        return $rates;
    }

    // ----------------------------
    // Crédito: consumo por mes (user_meta)
    // ----------------------------
    private static function ym_key()
    {
        return wp_date('Y-m');
    }

    public static function get_credit_used_current_month($user_id)
    {
        return self::get_credit_used_by_month($user_id, self::ym_key());
    }

    public static function get_credit_used_by_month($user_id, $ym)
    {
        $key = 'clx_credit_used_' . $ym;
        $v = get_user_meta($user_id, $key, true);
        return is_numeric($v) ? (float) $v : 0.0;
    }

    public static function add_credit_used($user_id, $amount)
    {
        $key = 'clx_credit_used_' . self::ym_key();
        $cur = self::get_credit_used_current_month($user_id);
        update_user_meta($user_id, $key, max(0, $cur + (float) $amount));
    }

    private static function sub_credit_used($user_id, $amount)
    {
        $key = 'clx_credit_used_' . self::ym_key();
        $cur = self::get_credit_used_current_month($user_id);
        update_user_meta($user_id, $key, max(0, $cur - (float) $amount));
    }

    // ----------------------------
    // Gateways: registrar
    // ----------------------------
    public static function register_gateways($gateways)
    {
        if (!class_exists('WC_Payment_Gateway'))
            return $gateways;
        if (class_exists('WC_Gateway_Conjunto_Credito'))
            $gateways[] = 'WC_Gateway_Conjunto_Credito';
        return $gateways;
    }

    // Validar cupo/bloqueo si seleccionan crédito
    public static function validate_credit_limit($data, $errors)
    {
        $user_id = get_current_user_id();
        if (!$user_id || !self::is_conjunto_approved($user_id))
            return; 
        
        $locked = (int) get_user_meta($user_id, self::META_CREDIT_LOCKED, true);
        if ($locked === 1) {
          $errors->add('clx_credit_locked', 'Tu crédito está en verificación de pago. No podrás comprar a crédito hasta que se confirme.');
          return;
        }
        
        $chosen = isset($data['payment_method']) ? (string) $data['payment_method'] : '';
        if (!$chosen && WC()->session)
            $chosen = (string) WC()->session->get('chosen_payment_method');
        if (!self::is_credit_method_id($chosen))
            return;

        // bloqueo por cierre pendiente
        $locked = (int) get_user_meta($user_id, self::META_CREDIT_LOCKED, true);
        if ($locked === 1) {
            $errors->add('clx_credit_locked', 'Crédito bloqueado: tienes un cierre de mes pendiente de pago.');
            return;
        }

        $cupo = (float) self::get_cupo($user_id);
        if ($cupo <= 0) {
            $errors->add('clx_no_cupo', 'Este conjunto no tiene cupo asignado para crédito.');
            return;
        }

        $used = (float) self::get_credit_used_current_month($user_id);
        $total = (float) WC()->cart->total;

        if (($used + $total) > $cupo) {
            $saldo = max(0, $cupo - $used);
            $errors->add('clx_cupo_excedido', 'Cupo insuficiente. Saldo disponible: ' . wc_price($saldo) . '.');
        }
    }

    // Si cancelan o pagan, ajustar consumo (liberar cupo)
    // + si pagan la “cuenta de cobro”, desbloquea
    public static function order_status_changed($order_id, $old_status, $new_status, $order)
    {
        if (!$order)
            return;

        // 1) Si este pedido es una cuenta de cobro CLX y se paga → desbloquear
        $inv_month = (string) $order->get_meta(self::META_INVOICE_MONTH, true);
        $inv_user = (int) $order->get_meta(self::META_INVOICE_FOR_USER, true);

        if ($inv_month && $inv_user) {
            if (in_array($new_status, ['processing', 'completed'], true) && $order->get_date_paid()) {
                update_user_meta($inv_user, self::META_CREDIT_LOCKED, 0);
                // si quieres limpiar el mes bloqueado, descomenta:
                // update_user_meta($inv_user, self::META_CREDIT_LOCKED_MONTH, '');
            }
            return;
        }

        // 2) Ajuste de consumo para pedidos a crédito normales
        if (!self::is_credit_method_id($order->get_payment_method()))
            return;

        $user_id = $order->get_user_id();
        if (!$user_id)
            return;

        $counted = $order->get_meta(self::ORDER_META_CREDIT_ADDED, true);
        if (!$counted)
            return;

        $total = (float) $order->get_total();

        if (in_array($new_status, ['cancelled', 'failed', 'refunded'], true)) {
            self::sub_credit_used($user_id, $total);
            $order->delete_meta_data(self::ORDER_META_CREDIT_ADDED);
            $order->save();
            return;
        }

        if (in_array($new_status, ['processing', 'completed'], true) && $order->get_date_paid()) {
            self::sub_credit_used($user_id, $total);
            $order->delete_meta_data(self::ORDER_META_CREDIT_ADDED);
            $order->save();
            return;
        }
    }

    // =========================================================
    // DASHBOARD ADMIN: Crédito Conjuntos
    // =========================================================
    public static function admin_menu_credito()
    {
        add_submenu_page(
            CONTROL_SAS_MENU_SLUG,
            'Crédito Conjuntos',
            'Crédito Conjuntos',
            'manage_options',
            'clx-credito-conjuntos',
            [__CLASS__, 'admin_credito_page']
        );
    }

    public static function admin_credito_page()
    {
        if (!current_user_can('manage_options'))
            return;

        $ym = isset($_GET['ym']) ? sanitize_text_field($_GET['ym']) : self::ym_now();
        if (!preg_match('/^\d{4}-\d{2}$/', $ym))
            $ym = self::ym_now();

        // Solo aprobados
        $users = get_users([
            'role' => self::ROLE_CONJUNTO,
            'number' => 500,
            'orderby' => 'display_name',
            'order' => 'ASC',
        ]);

        echo '<div class="wrap"><h1>Crédito Conjuntos</h1>';
        echo '<p>Mes: <strong>' . esc_html($ym) . '</strong></p>';

        echo '<form method="get" style="margin:10px 0 20px;">';
        echo '<input type="hidden" name="page" value="clx-credito-conjuntos" />';
        echo '<label>Filtrar mes: </label> ';
        echo '<input type="month" name="ym" value="' . esc_attr($ym) . '" />';
        echo ' <button class="button">Filtrar</button>';
        echo '</form>';

        if (empty($users)) {
            echo '<p>No hay conjuntos aprobados.</p></div>';
            return;
        }

        echo '<table class="widefat striped"><thead><tr>
      <th>Conjunto</th>
      <th>Cupo</th>
      <th>Consumo mes</th>
      <th>Saldo</th>
      <th>Bloqueo</th>
      <th>Acciones</th>
    </tr></thead><tbody>';

        foreach ($users as $u) {
            $user_id = (int) $u->ID;
            $nombre = (string) get_user_meta($user_id, self::META_NOMBRE, true);
            if (!$nombre)
                $nombre = $u->display_name;

            $cupo = (float) self::get_cupo($user_id);
            $used = (float) self::get_credit_used_by_month($user_id, $ym);
            $saldo = max(0, $cupo - $used);

            $locked = (int) get_user_meta($user_id, self::META_CREDIT_LOCKED, true);
            $locked_month = (string) get_user_meta($user_id, self::META_CREDIT_LOCKED_MONTH, true);

            $detail_url = admin_url('admin.php?page=clx-credito-conjuntos&view=1&user_id=' . $user_id . '&ym=' . $ym);

            echo '<tr>';
            echo '<td><strong>' . esc_html($nombre) . '</strong><br><small>' . esc_html($u->user_email) . '</small></td>';
            echo '<td>' . wp_kses_post(wc_price($cupo)) . '</td>';
            echo '<td>' . wp_kses_post(wc_price($used)) . '</td>';
            echo '<td><strong>' . wp_kses_post(wc_price($saldo)) . '</strong></td>';
            echo '<td>' . ($locked ? '<span style="color:#b32d2e;font-weight:700;">Bloqueado</span><br><small>' . esc_html($locked_month) . '</small>' : '<span style="color:#007cba;font-weight:700;">OK</span>') . '</td>';
            echo '<td><a class="button" href="' . esc_url($detail_url) . '">Ver detalle</a></td>';
            echo '</tr>';
        }

        echo '</tbody></table>';

        // Vista detalle
        if (!empty($_GET['view']) && !empty($_GET['user_id'])) {
            echo '<hr style="margin:24px 0;">';
            self::admin_credito_detail();
        }

        echo '</div>';
    }

    private static function admin_credito_detail()
    {
        $user_id = (int) ($_GET['user_id'] ?? 0);
        if (!$user_id)
            return;

        $ym = isset($_GET['ym']) ? sanitize_text_field($_GET['ym']) : self::ym_now();
        if (!preg_match('/^\d{4}-\d{2}$/', $ym))
            $ym = self::ym_now();

        $u = get_userdata($user_id);
        if (!$u)
            return;

        $nombre = (string) get_user_meta($user_id, self::META_NOMBRE, true);
        if (!$nombre)
            $nombre = $u->display_name;

        $cupo = (float) self::get_cupo($user_id);
        $used = (float) self::get_credit_used_by_month($user_id, $ym);
        $saldo = max(0, $cupo - $used);

        echo '<h2>Detalle: ' . esc_html($nombre) . ' <small style="opacity:.7">(' . esc_html($ym) . ')</small></h2>';
        echo '<p><strong>Cupo:</strong> ' . wp_kses_post(wc_price($cupo)) . ' | <strong>Consumo:</strong> ' . wp_kses_post(wc_price($used)) . ' | <strong>Saldo:</strong> ' . wp_kses_post(wc_price($saldo)) . '</p>';

        $close_url = wp_nonce_url(
            admin_url('admin-post.php?action=clx_credit_close_month&user_id=' . $user_id . '&ym=' . $ym),
            'clx_credit_close_month'
        );
        echo '<p><a class="button button-primary" href="' . esc_url($close_url) . '">Cerrar mes y generar cuenta de cobro</a></p>';

        // Pedidos del mes a crédito
        $start = $ym . '-01 00:00:00';
        $end = date('Y-m-d H:i:s', strtotime($ym . '-01 +1 month'));

        $orders = wc_get_orders([
            'customer_id' => $user_id,
            'limit' => 200,
            'status' => ['on-hold', 'processing', 'completed', 'pending'],
            'payment_method' => self::CREDIT_PAYMENT_METHOD_IDS,
            'date_created' => $start . '...' . $end,
            'orderby' => 'date',
            'order' => 'DESC',
        ]);

        echo '<h3>Pedidos a crédito del mes</h3>';

        if (empty($orders)) {
            echo '<p>No hay pedidos a crédito en este mes.</p>';
            return;
        }

        echo '<table class="widefat striped"><thead><tr>
      <th>Pedido</th><th>Fecha</th><th>Total</th><th>Estado</th><th>Cierre</th>
    </tr></thead><tbody>';

        foreach ($orders as $order) {
            $oid = $order->get_id();
            $closed = (string) $order->get_meta('_clx_closed_month', true);
            $invoice_id = (int) $order->get_meta('_clx_invoice_id', true);
            $order_link = admin_url('post.php?post=' . $oid . '&action=edit');

            $inv_link = $invoice_id ? admin_url('post.php?post=' . $invoice_id . '&action=edit') : '';

            echo '<tr>';
            echo '<td><a href="' . esc_url($order_link) . '">#' . esc_html($oid) . '</a></td>';
            echo '<td>' . esc_html($order->get_date_created() ? $order->get_date_created()->date_i18n('Y-m-d H:i') : '') . '</td>';
            echo '<td>' . wp_kses_post(wc_price($order->get_total())) . '</td>';
            echo '<td>' . esc_html(wc_get_order_status_name($order->get_status())) . '</td>';
            echo '<td>';
            if ($closed) {
                echo '<span style="color:#008a20;font-weight:700;">Cerrado</span> <small>' . esc_html($closed) . '</small>';
                if ($inv_link)
                    echo '<br><a href="' . esc_url($inv_link) . '">Ver cuenta de cobro</a>';
            } else {
                echo '<span style="color:#b32d2e;font-weight:700;">Pendiente</span>';
            }
            echo '</td>';
            echo '</tr>';
        }

        echo '</tbody></table>';
    }

    public static function admin_close_month()
    {
        if (!current_user_can('manage_options'))
            wp_die('No autorizado');
        check_admin_referer('clx_credit_close_month');

        $user_id = (int) ($_GET['user_id'] ?? 0);
        $ym = isset($_GET['ym']) ? sanitize_text_field($_GET['ym']) : self::ym_now();
        if (!$user_id || !preg_match('/^\d{4}-\d{2}$/', $ym)) {
            wp_safe_redirect(admin_url('admin.php?page=clx-credito-conjuntos'));
            exit;
        }

        $invoice_id = self::close_month_for_user($user_id, $ym);

        $back = admin_url('admin.php?page=clx-credito-conjuntos&view=1&user_id=' . $user_id . '&ym=' . $ym);
        wp_safe_redirect($back);
        exit;
    }

    public static function close_month_for_user($user_id, $ym)
    {
        if (!class_exists('WooCommerce'))
            return 0;

        // ya bloqueado = no hacemos nada (evita duplicar)
        $locked = (int) get_user_meta($user_id, self::META_CREDIT_LOCKED, true);
        if ($locked === 1)
            return 0;

        $start = $ym . '-01 00:00:00';
        $end = date('Y-m-d H:i:s', strtotime($ym . '-01 +1 month'));

        $orders = wc_get_orders([
            'customer_id' => $user_id,
            'limit' => 500,
            'status' => ['on-hold', 'processing', 'completed', 'pending'],
            'payment_method' => self::CREDIT_PAYMENT_METHOD_IDS,
            'date_created' => $start . '...' . $end,
        ]);

        $to_close = [];
        $sum = 0.0;

        foreach ($orders as $order) {
            $closed = (string) $order->get_meta('_clx_closed_month', true);
            if ($closed)
                continue;
            $to_close[] = $order;
            $sum += (float) $order->get_total();
        }

        if (empty($to_close) || $sum <= 0)
            return 0;

        // crear cuenta de cobro como pedido
        $invoice = wc_create_order(['customer_id' => $user_id]);
        if (is_wp_error($invoice) || !$invoice)
            return 0;

        $invoice->add_order_note('CLX: Cuenta de cobro generada por cierre de mes ' . $ym);
        $invoice->update_meta_data(self::META_INVOICE_MONTH, $ym);
        $invoice->update_meta_data(self::META_INVOICE_FOR_USER, $user_id);

        // Item fee
        $item = new WC_Order_Item_Fee();
        $item->set_name('Consumo a crédito ' . $ym);
        $item->set_amount($sum);
        $item->set_total($sum);
        $invoice->add_item($item);

        $invoice->set_currency(get_woocommerce_currency());
        $invoice->set_total($sum);
        $invoice->set_status('pending'); // pendiente de pago
        $invoice->save();

        $invoice_id = $invoice->get_id();

        // marcar pedidos cerrados y asociar factura
        foreach ($to_close as $order) {
            $order->update_meta_data('_clx_closed_month', $ym);
            $order->update_meta_data('_clx_invoice_id', $invoice_id);
            $order->save();
        }

        // bloquear crédito
        update_user_meta($user_id, self::META_CREDIT_LOCKED, 1);
        update_user_meta($user_id, self::META_CREDIT_LOCKED_MONTH, $ym);

        // email al conjunto con link de pago
        self::email_invoice_to_user($user_id, $invoice_id, $ym, $sum, $to_close);

        return $invoice_id;
    }

    private static function email_invoice_to_user($user_id, $invoice_id, $ym, $sum, $orders = []) {
      $user = get_userdata($user_id);
      if (!$user || empty($user->user_email)) return;
    
      // Asegurar mailer Woo
      if (!function_exists('WC') || !WC()) return;
      $mailer = WC()->mailer();
    
      $nombre  = (string) get_user_meta($user_id, self::META_NOMBRE, true);
      $subject = 'Cuenta de cobro - Cierre de mes ' . $ym;
    
      // Link de pago de la cuenta de cobro (pedido invoice)
      $invoice_order = wc_get_order($invoice_id);
      $invoice_order->update_meta_data('_clx_monthly_invoice', 1);
      $invoice_order->update_meta_data('_clx_bill_month', $ym);
      $invoice_order->update_meta_data('_clx_invoice_user_id', $user_id);
      $invoice_order->save();

      if ($invoice_order) $pay_url = $invoice_order->get_checkout_payment_url();
    
      // --------------------------
      // Consolidar líneas + FECHA
      // --------------------------
      // Agrupamos por producto pero guardamos fechas/pedidos para poder mostrarlas.
      $lines = []; // key => ['name'=>..., 'qty'=>..., 'total'=>..., 'dates'=>[...], 'orders'=>[...]]
      $currency = function_exists('get_woocommerce_currency') ? get_woocommerce_currency() : 'COP';
    
      if (!empty($orders) && is_array($orders)) {
        foreach ($orders as $o) {
          if (!$o || !is_a($o, 'WC_Order')) continue;
    
          $order_id = (int) $o->get_id();
          $order_date = $o->get_date_created() ? $o->get_date_created()->date_i18n('Y-m-d') : '';
    
          foreach ($o->get_items('line_item') as $item) {
            if (!$item) continue;
    
            $name = $item->get_name();
            $qty  = (float) $item->get_quantity();
            $line_total = (float) $item->get_total(); // sin impuestos (como lo quieres ahora)
    
            $pid = (int) $item->get_product_id();
            $key = $pid ? ('p_' . $pid) : ('n_' . md5($name));
    
            if (!isset($lines[$key])) {
              $lines[$key] = [
                'name'   => $name,
                'qty'    => 0,
                'total'  => 0,
                'dates'  => [],
                'orders' => [],
              ];
            }
    
            $lines[$key]['qty']   += $qty;
            $lines[$key]['total'] += $line_total;
    
            if ($order_date) $lines[$key]['dates'][$order_date] = true;
            if ($order_id)   $lines[$key]['orders'][$order_id]  = true;
          }
        }
      }
    
      // Ordenar por nombre
      if (!empty($lines)) {
        uasort($lines, function($a, $b){
          return strcasecmp((string)$a['name'], (string)$b['name']);
        });
      }
    
      // --------------------------
      // Tabla HTML (con Fecha)
      // --------------------------
      $rows_html = '';
      if (!empty($lines)) {
        foreach ($lines as $ln) {
          $qty_txt = rtrim(rtrim(number_format((float)$ln['qty'], 2, '.', ''), '0'), '.');
          $total_txt = wp_kses_post(wc_price((float)$ln['total'], ['currency' => $currency]));
    
          // Fecha(s) y pedido(s) agrupados: si hay varias, las mostramos separadas por coma.
          $dates = !empty($ln['dates']) ? implode(', ', array_keys($ln['dates'])) : '—';
          $orders_txt = !empty($ln['orders']) ? implode(', ', array_map(function($x){ return '#'.$x; }, array_keys($ln['orders']))) : '—';
    
          $rows_html .= '<tr>'
            . '<td style="padding:8px;border:1px solid #e5e5e5;">' . esc_html($dates) . '</td>'
            . '<td style="padding:8px;border:1px solid #e5e5e5;">' . esc_html($orders_txt) . '</td>'
            . '<td style="padding:8px;border:1px solid #e5e5e5;">' . esc_html($ln['name']) . '</td>'
            . '<td style="padding:8px;border:1px solid #e5e5e5;text-align:center;">' . esc_html($qty_txt) . '</td>'
            . '<td style="padding:8px;border:1px solid #e5e5e5;text-align:right;">' . $total_txt . '</td>'
            . '</tr>';
        }
      } else {
        $rows_html = '<tr><td colspan="5" style="padding:10px;border:1px solid #e5e5e5;">No se encontraron productos en el cierre.</td></tr>';
      }
    
      $total_html = wp_kses_post(wc_price((float)$sum, ['currency' => $currency]));
    
      // --------------------------
      // Email con estética Woo
      // --------------------------
      $heading = 'Cuenta de cobro - ' . $ym;
    
      $message  = '<p>Hola <strong>' . esc_html($nombre ?: $user->display_name) . '</strong>,</p>';
      $message .= '<p>Este es el resumen de productos/servicios comprados a crédito durante el mes <strong>' . esc_html($ym) . '</strong>.</p>';
    
      $message .= '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;max-width:760px;">';
      $message .= '<thead><tr>'
        . '<th style="padding:8px;border:1px solid #e5e5e5;background:#f7f7f7;text-align:left;">Fecha</th>'
        . '<th style="padding:8px;border:1px solid #e5e5e5;background:#f7f7f7;text-align:left;">Pedido(s)</th>'
        . '<th style="padding:8px;border:1px solid #e5e5e5;background:#f7f7f7;text-align:left;">Producto/Servicio</th>'
        . '<th style="padding:8px;border:1px solid #e5e5e5;background:#f7f7f7;text-align:center;">Cantidad</th>'
        . '<th style="padding:8px;border:1px solid #e5e5e5;background:#f7f7f7;text-align:right;">Total</th>'
        . '</tr></thead>';
      $message .= '<tbody>' . $rows_html . '</tbody>';
      $message .= '<tfoot><tr>'
        . '<td colspan="4" style="padding:10px;border:1px solid #e5e5e5;text-align:right;"><strong>TOTAL MES</strong></td>'
        . '<td style="padding:10px;border:1px solid #e5e5e5;text-align:right;"><strong>' . $total_html . '</strong></td>'
        . '</tr></tfoot>';
      $message .= '</table>';
    
      if ($pay_url) {
        $message .= '<p style="margin-top:16px;">Para realizar el pago, usa este enlace:</p>';
        $message .= '<p><a class="button" href="' . esc_url($pay_url) . '">Pagar cuenta de cobro</a></p>';
      }
    
      // Envolver con header/footer Woo
      $wrapped  = wc_get_template_html('emails/email-header.php', ['email_heading' => $heading]);
      $wrapped .= wpautop($message);
      $wrapped .= wc_get_template_html('emails/email-footer.php');
    
      // Enviar con Woo (no wp_mail)
      $mailer->send($user->user_email, $subject, $wrapped, "Content-Type: text/html\r\n");
    }

}

add_filter('woocommerce_email_enabled_customer_invoice', function($enabled, $order){
  if ($order instanceof WC_Order && $order->get_meta('_clx_monthly_invoice')) {
    return false;
  }
  return $enabled;
}, 10, 2);

add_filter('woocommerce_email_from_name', function($name){
  return 'Control S.A.S.';
});

add_filter('woocommerce_email_from_address', function($email){
  return 'control.limpiezasas@gmail.com';
});

add_filter('woocommerce_available_payment_gateways', function($gateways){
  if (is_admin()) return $gateways;
  if (!is_checkout() || empty($_GET['pay_for_order'])) return $gateways;

  $order_id = absint(get_query_var('order-pay'));
    if (!$order_id && isset($_GET['key'])) {
      $order_id = wc_get_order_id_by_order_key(sanitize_text_field($_GET['key']));
    }
    $order = $order_id ? wc_get_order($order_id) : null;
    if (!$order) return $gateways;

  if ((int) $order->get_meta('_clx_monthly_invoice', true) !== 1) return $gateways;

  $keep = 'cl_qr_bancolombia';
  foreach ($gateways as $id => $gw) {
    if ($id !== $keep) unset($gateways[$id]);
  }
  return $gateways;
}, 20);

add_filter('woocommerce_checkout_form_enctype', function($enctype){
  return 'multipart/form-data';
});

add_action('woocommerce_after_order_notes', function($checkout){
  if (empty($_GET['pay_for_order'])) return;

  $order_id = absint(get_query_var('order-pay'));
    if (!$order_id && isset($_GET['key'])) {
      $order_id = wc_get_order_id_by_order_key(sanitize_text_field($_GET['key']));
    }
    $order = $order_id ? wc_get_order($order_id) : null;
    if (!$order) return;


  $order = $order_id ? wc_get_order($order_id) : null;
  if (!$order) return;

  if ((int) $order->get_meta('_clx_monthly_invoice', true) !== 1) return;

  $rejected = (int) $order->get_meta('_clx_voucher_rejected', true);
    if ($rejected === 1) {
      echo '<div class="woocommerce-error">El comprobante anterior fue rechazado. Por favor adjunta uno nuevo.</div>';
    }


  echo '<h3 style="margin-top:16px;">Comprobante de pago</h3>';
  echo '<p>Adjunta el voucher (PDF/JPG/PNG). Es obligatorio para verificar y reactivar tu crédito.</p>';

  echo '<p class="form-row form-row-wide validate-required" id="clx_voucher_field">
  <label for="clx_voucher">Voucher / Comprobante <abbr class="required" title="required">*</abbr></label>
  <input type="file" name="clx_voucher" id="clx_voucher" accept=".pdf,.jpg,.jpeg,.png" required />
</p>';

});

add_action('woocommerce_after_checkout_validation', function($data, $errors){
  if (empty($_GET['pay_for_order'])) return;

  $order_id = absint(get_query_var('order-pay'));
    if (!$order_id && isset($_GET['key'])) {
      $order_id = wc_get_order_id_by_order_key(sanitize_text_field($_GET['key']));
    }
    $order = $order_id ? wc_get_order($order_id) : null;
    if (!$order) return;

  $order = $order_id ? wc_get_order($order_id) : null;
  if (!$order) return;

  if ((int) $order->get_meta('_clx_monthly_invoice', true) !== 1) return;

  if (empty($_FILES['clx_voucher']) || empty($_FILES['clx_voucher']['name'])) {
    $errors->add('clx_voucher_required', 'Debes adjuntar el comprobante de pago (voucher).');
  }
}, 20, 2);

add_action('woocommerce_checkout_create_order', function($order){
  if (empty($_GET['pay_for_order'])) return;
  if ((int) $order->get_meta('_clx_monthly_invoice', true) !== 1) return;

  if (empty($_FILES['clx_voucher']) || empty($_FILES['clx_voucher']['name'])) return;

  require_once ABSPATH . 'wp-admin/includes/file.php';

  $file = $_FILES['clx_voucher'];

  $allowed = ['application/pdf','image/jpeg','image/png'];
  $check = wp_check_filetype_and_ext($file['tmp_name'], $file['name']);
  $mime = $check['type'] ?? '';

  if (!$mime || !in_array($mime, $allowed, true)) return;

  $upload = wp_handle_upload($file, ['test_form' => false]);
  if (!empty($upload['url'])) {
    $order->update_meta_data('_clx_voucher_url', esc_url_raw($upload['url']));
  }
  
  $order->update_meta_data('_clx_voucher_rejected', 0);

  
    // Notificar a la empresa
  $admin_email = get_option('admin_email');
  if ($admin_email) {
    $user_id = (int) $order->get_meta('_clx_invoice_user_id', true);
    $ym      = (string) $order->get_meta('_clx_bill_month', true);

    $conj = $user_id ? (string) get_user_meta($user_id, CLX_Conjuntos_Credito::META_NOMBRE, true) : 'Conjunto';
    $voucher = (string) $order->get_meta('_clx_voucher_url', true);
    if (empty($voucher)) {
      $order->add_order_note('No se puede verificar: no hay voucher adjunto.');
      return;
    }

    $subject = 'Voucher recibido - ' . $conj . ' (' . $ym . ')';
    $msg = "Se recibió un comprobante de pago.\n\n"
         . "Conjunto: {$conj}\n"
         . "Mes: {$ym}\n"
         . "Pedido (cuenta de cobro): #{$order->get_id()}\n"
         . "Voucher: {$voucher}\n\n"
         . "Revisar pedido:\n" . admin_url('post.php?post=' . $order->get_id() . '&action=edit');

    wp_mail($admin_email, $subject, $msg);
  }

}, 20);

add_action('woocommerce_before_thankyou', function($order_id){
  $order = $order_id ? wc_get_order($order_id) : null;
  if (!$order) return;

  if ((int) $order->get_meta('_clx_monthly_invoice', true) !== 1) return;

  wc_add_notice('Pago recibido. Estamos verificando el comprobante. Tu crédito quedará bloqueado hasta confirmación.', 'notice');
}, 10);

add_filter('woocommerce_order_actions', function($actions){
  $actions['clx_verify_credit_invoice'] = 'Verificar pago y desbloquear crédito';
  return $actions;
});

add_filter('woocommerce_order_actions', function($actions){
  $actions['clx_reject_credit_invoice'] = 'Rechazar voucher (mantener crédito bloqueado)';
  return $actions;
});

add_action('woocommerce_order_action_clx_reject_credit_invoice', function($order){
  if (!$order) return;
  if ((int) $order->get_meta('_clx_monthly_invoice', true) !== 1) return;

  $order->update_meta_data('_clx_voucher_rejected', 1);
  $order->add_order_note('Voucher rechazado. Se solicita reenvío del comprobante.');
  $order->save();

  // Mantener bloqueado el crédito (NO se desbloquea aquí)
  // y dejar el pedido en pending para que el cliente pueda volver a pagar/subir voucher
  $order->update_status('pending');

  // Email al cliente con link para reintentar
  $pay_url = $order->get_checkout_payment_url();
  $user = $order->get_user();
  if ($user && $user->user_email) {
    wp_mail(
      $user->user_email,
      'Voucher rechazado - Por favor reintenta el pago',
      "Hola,\n\nTu comprobante fue rechazado. Por favor vuelve a realizar el pago y adjunta un voucher legible.\n\nReintentar aquí:\n{$pay_url}\n"
    );
  }
});


add_action('woocommerce_order_action_clx_verify_credit_invoice', function($order){
  if (!$order) return;
  if ((int) $order->get_meta('_clx_monthly_invoice', true) !== 1) return;

  $user_id = (int) $order->get_meta('_clx_invoice_user_id', true);
  $ym      = (string) $order->get_meta('_clx_bill_month', true);


  if ($user_id) {
    update_user_meta($user_id, CLX_Conjuntos_Credito::META_CREDIT_LOCKED, 0);
    update_user_meta($user_id, CLX_Conjuntos_Credito::META_CREDIT_LOCKED_MONTH, '');
    
    if ($ym && preg_match('/^\d{4}-\d{2}$/', $ym)) {
      $currentYm = wp_date('Y-m');
      update_user_meta($user_id, 'clx_credit_used_' . $currentYm, 0);
    }
  }

  // marcar orden como pagada/verificada (elige el estado que uses)
  $order->add_order_note('Pago verificado. Crédito desbloqueado para el conjunto.');
  $order->update_status('completed'); // o 'processing' si prefieres
});

add_action('wp_head', function(){
  if (!is_checkout() || empty($_GET['pay_for_order'])) return;
  echo '<style>
    #payment ul.payment_methods li { display:block !important; padding:12px 12px !important; }
    #payment ul.payment_methods li input[type="radio"] { margin:0 10px 0 0 !important; vertical-align:middle !important; }
    #payment ul.payment_methods li label { display:inline-flex !important; align-items:center !important; gap:8px !important; }
    #payment div.payment_box { margin:12px 0 0 !important; }
  </style>';
});

// Programar evento diario (si no existe)
add_action('init', function () {
  if (!wp_next_scheduled('clx_daily_credit_close')) {
    wp_schedule_event(time() + 300, 'daily', 'clx_daily_credit_close'); // +5 min
  }
});

// Ejecutar cierre el día 1 para el mes anterior
add_action('clx_daily_credit_close', function () {
  if ((int) wp_date('j') !== 1) return; // solo el día 1

  $prevYm = wp_date('Y-m', strtotime('first day of last month'));

  // conjuntos aprobados
  $users = get_users([
    'role' => CLX_Conjuntos_Credito::ROLE_CONJUNTO,
    'number' => 500,
  ]);

  foreach ($users as $u) {
    $user_id = (int) $u->ID;

    // si ya está bloqueado, no duplicar
    $locked = (int) get_user_meta($user_id, CLX_Conjuntos_Credito::META_CREDIT_LOCKED, true);
    if ($locked === 1) continue;

    // si no consumió nada ese mes, no hacer nada
    $used = (float) get_user_meta($user_id, 'clx_credit_used_' . $prevYm, true);
    if ($used <= 0) continue;

    // cerrar mes
    CLX_Conjuntos_Credito::close_month_for_user($user_id, $prevYm);
  }
});


/**
 * Gateway: Crédito Conjunto (fin de mes)
 */
add_action('plugins_loaded', function () {
    if (!class_exists('WC_Payment_Gateway'))
        return;
    if (class_exists('WC_Gateway_Conjunto_Credito'))
        return;

    class WC_Gateway_Conjunto_Credito extends WC_Payment_Gateway
    {
        public function __construct()
        {
            $this->id = 'conjunto_credito';
            $this->method_title = 'Crédito Conjunto (fin de mes)';
            $this->method_description = 'Disponible solo para Conjuntos aprobados con cupo mensual.';
            $this->has_fields = false;
            $this->title = 'Crédito Conjunto (fin de mes)';
            $this->enabled = 'yes';
        }

        public function is_available()
        {
            if (!parent::is_available())
                return false;

            $user_id = get_current_user_id();
            if (!$user_id || !CLX_Conjuntos_Credito::is_conjunto_approved($user_id))
                return false;

            // si está bloqueado por cierre pendiente, no se muestra
            $locked = (int) get_user_meta($user_id, CLX_Conjuntos_Credito::META_CREDIT_LOCKED, true);
            if ($locked === 1)
                return false;

            $cupo = (float) CLX_Conjuntos_Credito::get_cupo($user_id);
            return ($cupo > 0);
        }

        public function process_payment($order_id)
        {
            $order = wc_get_order($order_id);
            if (!$order)
                return ['result' => 'fail'];

            $user_id = $order->get_user_id();
            $total = (float) $order->get_total();

            if ($user_id) {
                $already = $order->get_meta(CLX_Conjuntos_Credito::ORDER_META_CREDIT_ADDED, true);
                if (!$already) {
                    CLX_Conjuntos_Credito::add_credit_used($user_id, $total);
                    $order->update_meta_data(CLX_Conjuntos_Credito::ORDER_META_CREDIT_ADDED, 1);
                }
            }

            $order->update_status('on-hold', 'Pedido a crédito (fin de mes).');
            $order->save();

            wc_reduce_stock_levels($order_id);
            if (WC()->cart)
                WC()->cart->empty_cart();

            return [
                'result' => 'success',
                'redirect' => $this->get_return_url($order),
            ];
        }
    }
}, 20);

// Inicializar plugin
require_once __DIR__ . '/insumo-controlapp.php';

add_action('plugins_loaded', ['CLX_Conjuntos_Credito', 'init'], 20);

/**
 * Compatibilidad total con snippets:
 */
if (!function_exists('cl_is_cliente_conjunto')) {
    function cl_is_cliente_conjunto($user_id = null)
    {
        return CLX_Conjuntos_Credito::is_cliente_conjunto($user_id);
    }
}
