<?php
/**
 * Plugin Name: Control SAS - Marketplace de Operarios
 * Description: Registro, aprobacion, habilidades, disponibilidad, reservas y
 *              calificaciones de operarios independientes. Se integra con
 *              "Control Limpieza - Servicios Reserva" (namespace REST cl/v1);
 *              no lo reemplaza.
 * Version: 0.13.0
 * Author: Control SAS
 * Text Domain: control-marketplace
 *
 * Fases 1-9 del plan de marketplace: andamiaje y tablas, registro y
 * aprobacion, habilidades y perfil publico, disponibilidad, selector de
 * operario en el carrito, panel del operario, calificaciones y ranking,
 * pago con Nequi, y API clmk/v1 para ControlApp. Fase 10 (pruebas contra un
 * WordPress real) queda pendiente -ver el checklist de QA en README.md.
 *
 * 0.10.0: el cliente ya no elige operario; el equipo lo asigna desde el
 * pedido (CLMK_Asignacion) o por POST /clmk/v1/reservas/{id}/operario.
 *
 * 0.11.0: la pagina de trabajadores es solo para postularse. Directorio y
 * perfiles publicos ocultos (filtro clmk_directorio_publico), foto opcional
 * en la postulacion y documentos a Google Drive cuando esta activo el plugin
 * puente "ControlApp - Archivos a Google Drive". GET /clmk/v1/postulaciones
 * alimenta la pantalla de solo lectura de ControlApp.
 *
 * 0.11.1: el formulario de postulacion trae sus propios estilos (no depende
 * del CSS pegado en Elementor ni de la clase clmk-page-wrap).
 *
 * 0.12.0: formulario de postulacion en HTML para Elementor (CLMK_Formulario_Web:
 * nonce, habilidades y zonas por admin-ajax) y gestion desde ControlApp:
 * marcar revisada y borrar (POST/DELETE clmk/v1/postulaciones/{id}...).
 */

if (!defined('ABSPATH')) exit;

define('CLMK_VERSION', '0.13.0');
define('CLMK_DB_VERSION', '1');
define('CLMK_PLUGIN_FILE', __FILE__);
define('CLMK_PLUGIN_DIR', plugin_dir_path(__FILE__));
define('CLMK_PLUGIN_URL', plugins_url('/', __FILE__));

/**
 * Directorio privado para documentos de operarios (cedula, RUT, hoja de
 * vida). Puede sobreescribirse desde wp-config.php definiendo CLMK_PRIVATE_DIR
 * ANTES de que cargue este archivo -por ejemplo, para apuntar fuera de la
 * raiz web servida por el hosting. Por defecto queda dentro de wp-content,
 * endurecido con .htaccess/web.config/index.php (ver class-documentos.php),
 * pero un directorio verdaderamente fuera del docroot es preferible cuando
 * el hosting lo permite.
 */
if (!defined('CLMK_PRIVATE_DIR')) {
  define('CLMK_PRIVATE_DIR', trailingslashit(WP_CONTENT_DIR).'clmk-private/');
}

/**
 * Menu padre compartido "Control SAS": agrupa este plugin y los demas
 * plugins propios de Control SAS (Conjuntos + Credito) en un solo item del
 * menu de wp-admin en vez de cada uno con su propio top-level. Definido con
 * guardas defined()/function_exists() -y duplicado igual en
 * "control_registro_conjuntos/code.php"- para que funcione sin importar cual de los dos
 * plugins se activa primero, o si solo uno de los dos esta activo.
 */
if (!defined('CONTROL_SAS_MENU_SLUG')) {
  define('CONTROL_SAS_MENU_SLUG', 'control-sas');
}

if (!function_exists('control_sas_registrar_menu_padre')) {
  function control_sas_registrar_menu_padre() {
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
  function control_sas_render_dashboard() {
    if (!current_user_can('manage_options')) return;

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
        $pendientes > 0 ? esc_html($pendientes.' solicitud(es) pendiente(s)') : 'Sin solicitudes pendientes'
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

require_once CLMK_PLUGIN_DIR.'includes/class-auditoria.php';
require_once CLMK_PLUGIN_DIR.'includes/class-rate-limit.php';
require_once CLMK_PLUGIN_DIR.'includes/class-crypto.php';
require_once CLMK_PLUGIN_DIR.'includes/class-estados.php';
require_once CLMK_PLUGIN_DIR.'includes/class-installer.php';
require_once CLMK_PLUGIN_DIR.'includes/class-roles.php';
require_once CLMK_PLUGIN_DIR.'includes/class-taxonomias.php';
require_once CLMK_PLUGIN_DIR.'includes/class-cpt.php';
require_once CLMK_PLUGIN_DIR.'includes/class-documentos.php';
require_once CLMK_PLUGIN_DIR.'includes/class-notificaciones.php';
require_once CLMK_PLUGIN_DIR.'includes/class-operario-repo.php';
require_once CLMK_PLUGIN_DIR.'includes/class-perfil-publico.php';
require_once CLMK_PLUGIN_DIR.'includes/class-reserva-estados.php';
require_once CLMK_PLUGIN_DIR.'includes/class-disponibilidad.php';
require_once CLMK_PLUGIN_DIR.'includes/class-reservas.php';
require_once CLMK_PLUGIN_DIR.'includes/class-stats.php';
require_once CLMK_PLUGIN_DIR.'includes/class-calificaciones.php';
require_once CLMK_PLUGIN_DIR.'includes/class-rest.php';
require_once CLMK_PLUGIN_DIR.'includes/gateways/class-nequi-client.php';
require_once CLMK_PLUGIN_DIR.'includes/gateways/class-gateway-nequi.php';
require_once CLMK_PLUGIN_DIR.'includes/class-webhook-pagos.php';
require_once CLMK_PLUGIN_DIR.'includes/class-nequi-poller.php';
require_once CLMK_PLUGIN_DIR.'includes/frontend/class-registro.php';
require_once CLMK_PLUGIN_DIR.'includes/frontend/class-formulario-web.php';
require_once CLMK_PLUGIN_DIR.'includes/frontend/class-directorio.php';
require_once CLMK_PLUGIN_DIR.'includes/frontend/class-selector.php';
require_once CLMK_PLUGIN_DIR.'includes/frontend/class-panel-operario.php';
require_once CLMK_PLUGIN_DIR.'includes/frontend/class-calificacion-form.php';
require_once CLMK_PLUGIN_DIR.'includes/admin/class-revision.php';
require_once CLMK_PLUGIN_DIR.'includes/admin/class-moderacion.php';
require_once CLMK_PLUGIN_DIR.'includes/admin/class-asignacion.php';

final class CLMK_Plugin {
  /** @var CLMK_Plugin|null */
  private static $instance = null;

  public static function instance() {
    if (self::$instance === null) {
      self::$instance = new self();
    }
    return self::$instance;
  }

  private function __construct() {
    // Prioridad 20: WooCommerce registra el CPT "product" en init (prioridad
    // 5). clmk_habilidad se adjunta tambien a "product", asi que debe
    // registrarse despues de que ese CPT ya exista.
    add_action('init', [$this, 'init'], 20);

    // Igual que cl-servicios-reserva: estos plugins suelen desplegarse via un
    // gestor de snippets, donde register_activation_hook nunca se dispara
    // porque el archivo no pasa por el ciclo de activacion real de WordPress.
    // admin_init con comparacion de version es lo unico que garantiza que la
    // migracion corra tanto si es un plugin real como si es un snippet.
    if (is_admin()) {
      add_action('admin_init', ['CLMK_Installer', 'maybe_upgrade']);
      add_action('admin_init', ['CLMK_Documentos', 'ensure_private_dir']);
    }

    register_activation_hook(CLMK_PLUGIN_FILE, ['CLMK_Installer', 'activate']);
    register_activation_hook(CLMK_PLUGIN_FILE, ['CLMK_Documentos', 'ensure_private_dir']);
  }

  public function init() {
    if (!class_exists('WooCommerce')) {
      add_action('admin_notices', [$this, 'notice_requires_woocommerce']);
      return;
    }

    CLMK_Roles::register();
    CLMK_Taxonomias::register();
    CLMK_CPT::register();

    CLMK_Registro::init();
    CLMK_Formulario_Web::init();
    CLMK_Directorio::init();
    CLMK_Selector::init();
    CLMK_Panel_Operario::init();
    CLMK_Calificacion_Form::init();
    CLMK_Rest::init();
    CLMK_Webhook_Pagos::init();
    CLMK_Nequi_Poller::init();
    CLMK_Gateway_Nequi::init();
    CLMK_Revision::init();
    CLMK_Moderacion::init();
    CLMK_Asignacion::init();

    // Documento que estaba en la cola del puente de Drive ya subio.
    add_action('controlapp_drive_subido', ['CLMK_Documentos', 'documento_subido_a_drive'], 10, 3);
  }

  public function notice_requires_woocommerce() {
    if (!current_user_can('activate_plugins')) return;
    echo '<div class="notice notice-error"><p>';
    echo 'Control SAS - Marketplace de Operarios requiere que WooCommerce este activo.';
    echo '</p></div>';
  }
}

CLMK_Plugin::instance();
