<?php
/**
 * Plugin Name: ControlApp - Archivos a Google Drive
 * Description: Envia los documentos de los formularios de la pagina web
 *              (registro de conjuntos y postulacion de trabajadores) al backend
 *              de ControlApp, que los guarda en Google Drive -una carpeta por
 *              conjunto o postulante-. Asi no ocupan el almacenamiento de
 *              WordPress. Si el backend no responde, el archivo queda en una
 *              cola privada y se reintenta cada 10 minutos.
 * Version: 1.1.0
 * Author: Control SAS
 * Text Domain: controlapp-archivos-drive
 *
 * Configuracion (wp-config.php):
 *   define('CONTROLAPP_WEB_URL', 'https://api.tu-dominio.com'); // base del backend, sin barra final
 *   define('CONTROLAPP_WEB_SECRET', '...');  // mismo valor que CONTROLAPP_WEB_SECRET del backend
 *
 * Lo usan control_registro_conjuntos y control-marketplace: si este plugin no
 * esta activo, ellos siguen guardando los archivos en el servidor como antes.
 */

if (!defined('ABSPATH')) exit;

final class ControlApp_Archivos_Drive {
  const OPT_COLA = 'controlapp_drive_pendientes';
  const CRON_HOOK = 'controlapp_drive_reintentar';
  const CRON_INTERVALO = 'controlapp_cada_10_min';
  const MAX_INTENTOS_AVISO = 10;
  const POR_CORRIDA = 10;

  public static function init() {
    add_filter('cron_schedules', [__CLASS__, 'intervalo_cron']);
    add_action('init', [__CLASS__, 'programar_cron']);
    add_action(self::CRON_HOOK, [__CLASS__, 'procesar_cola']);
    add_action('admin_notices', [__CLASS__, 'aviso_admin']);
  }

  /* -----------------------------------------------------------------------
   * Configuracion
   * --------------------------------------------------------------------- */

  private static function base_url() {
    $url = defined('CONTROLAPP_WEB_URL') ? CONTROLAPP_WEB_URL : '';
    return untrailingslashit(trim((string) $url));
  }

  private static function secret() {
    return defined('CONTROLAPP_WEB_SECRET') ? (string) CONTROLAPP_WEB_SECRET : '';
  }

  public static function configurado() {
    return self::base_url() !== '' && self::secret() !== '';
  }

  /** Enlace para abrir el archivo en Google Drive (requiere una cuenta con acceso a la carpeta). */
  public static function url_drive($file_id) {
    return 'https://drive.google.com/file/d/' . rawurlencode((string) $file_id) . '/view';
  }

  /* -----------------------------------------------------------------------
   * Subida
   * --------------------------------------------------------------------- */

  /**
   * Sube un archivo recien recibido por un formulario. Si el backend no lo
   * acepta en este momento, lo guarda en la cola privada y lo reintenta el
   * cron; cuando por fin sube dispara
   * do_action('controlapp_drive_subido', $contexto, $file_id, $id_trabajo)
   * para que el plugin dueno del formulario actualice su registro (comparando
   * $id_trabajo con el que guardo, por si el registro cambio entretanto).
   *
   * @param string $caso    'conjunto' | 'trabajador'
   * @param string $carpeta carpeta del conjunto o postulante dentro de Drive
   * @return array|WP_Error ['file_id' => '...'] o ['pendiente' => 'id del trabajo']
   */
  public static function subir_o_encolar($ruta, $nombre, $mime, $caso, $carpeta, array $contexto) {
    $file_id = self::enviar($ruta, $nombre, $mime, $caso, $carpeta);
    if (!is_wp_error($file_id)) return ['file_id' => $file_id];

    $trabajo = self::encolar($ruta, $nombre, $mime, $caso, $carpeta, $contexto, $file_id->get_error_message());
    if (is_wp_error($trabajo)) return $trabajo;
    return ['pendiente' => $trabajo];
  }

  /**
   * Firma igual que controlapp-factus-pay (ver web-archivos-hmac.middleware.ts
   * del backend): HMAC-SHA256 de timestamp.nonce.POST.ruta.{sha256 archivo}.{meta}.
   *
   * @return string|WP_Error id del archivo en Drive
   */
  public static function enviar($ruta, $nombre, $mime, $caso, $carpeta) {
    if (!self::configurado()) {
      return new WP_Error('controlapp_drive_config', 'Falta configurar CONTROLAPP_WEB_URL y CONTROLAPP_WEB_SECRET.');
    }
    $contenido = is_readable($ruta) ? file_get_contents($ruta) : false;
    if ($contenido === false || $contenido === '') {
      return new WP_Error('controlapp_drive_archivo', 'No se pudo leer el archivo.');
    }

    $meta = wp_json_encode(
      ['caso' => (string) $caso, 'carpeta' => (string) $carpeta, 'nombre' => (string) $nombre],
      JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES
    );
    $hash = hash('sha256', $contenido);
    $url = self::base_url() . '/commerce/web/archivos';
    $path = (string) wp_parse_url($url, PHP_URL_PATH);
    $timestamp = (string) time();
    $nonce = wp_generate_password(32, false, false);
    $firma = hash_hmac('sha256', $timestamp . '.' . $nonce . '.POST.' . $path . '.' . $hash . '.' . $meta, self::secret());

    // El nombre del multipart va en ASCII (los acentos llegan en "meta", que es
    // el que se usa en Drive); la extension es la que valida el backend.
    $nombre_multipart = sanitize_file_name(remove_accents((string) $nombre)) ?: 'archivo';
    $limite = 'controlapp' . wp_generate_password(24, false, false);
    $cuerpo = '--' . $limite . "\r\n"
      . "Content-Disposition: form-data; name=\"meta\"\r\n\r\n"
      . $meta . "\r\n"
      . '--' . $limite . "\r\n"
      . 'Content-Disposition: form-data; name="archivo"; filename="' . $nombre_multipart . "\"\r\n"
      . 'Content-Type: ' . $mime . "\r\n\r\n"
      . $contenido . "\r\n"
      . '--' . $limite . "--\r\n";

    $resp = wp_remote_post($url, [
      'timeout' => 60,
      'headers' => [
        'Accept' => 'application/json',
        'Content-Type' => 'multipart/form-data; boundary=' . $limite,
        'X-ControlApp-Timestamp' => $timestamp,
        'X-ControlApp-Nonce' => $nonce,
        'X-ControlApp-Signature' => $firma,
        'X-ControlApp-Content-Sha256' => $hash,
      ],
      'body' => $cuerpo,
    ]);
    if (is_wp_error($resp)) return $resp;

    $codigo = (int) wp_remote_retrieve_response_code($resp);
    $datos = json_decode(wp_remote_retrieve_body($resp), true);
    if ($codigo !== 201 || !is_array($datos) || empty($datos['fileId'])) {
      $detalle = is_array($datos) && !empty($datos['message']) ? (string) $datos['message'] : 'sin detalle';
      return new WP_Error('controlapp_drive_http_' . $codigo, 'El backend respondio ' . $codigo . ': ' . $detalle);
    }
    return (string) $datos['fileId'];
  }

  /* -----------------------------------------------------------------------
   * Cola de reintentos
   * --------------------------------------------------------------------- */

  private static function dir_cola() {
    return trailingslashit(WP_CONTENT_DIR) . 'controlapp-pendientes/';
  }

  /** Misma proteccion que el directorio privado del marketplace (Apache e IIS; en nginx hay que negarlo en el servidor). */
  private static function asegurar_dir_cola() {
    $dir = self::dir_cola();
    if (!is_dir($dir) && !wp_mkdir_p($dir)) return false;
    if (!file_exists($dir . 'index.php')) @file_put_contents($dir . 'index.php', "<?php\n// Silence is golden.\n");
    if (!file_exists($dir . '.htaccess')) @file_put_contents($dir . '.htaccess', "Require all denied\nDeny from all\n");
    if (!file_exists($dir . 'web.config')) {
      @file_put_contents($dir . 'web.config', '<?xml version="1.0"?><configuration><system.webServer><authorization><deny users="*" /></authorization></system.webServer></configuration>');
    }
    return true;
  }

  private static function cola() {
    $cola = get_option(self::OPT_COLA, []);
    return is_array($cola) ? $cola : [];
  }

  private static function guardar_cola(array $cola) {
    update_option(self::OPT_COLA, $cola, false);
  }

  public static function pendientes() {
    return count(self::cola());
  }

  /**
   * Saca un archivo de la cola sin subirlo (p. ej. se borro la postulacion
   * desde ControlApp). Si justo lo esta procesando el cron, al no encontrar
   * el archivo lo descarta igual.
   */
  public static function descartar($id) {
    $id = preg_replace('/[^A-Za-z0-9]/', '', (string) $id);
    if ($id === '') return;
    $cola = self::cola();
    $archivo = isset($cola[$id]['archivo']) ? basename((string) $cola[$id]['archivo']) : $id . '.bin';
    @unlink(self::dir_cola() . $archivo);
    if (isset($cola[$id])) {
      unset($cola[$id]);
      self::guardar_cola($cola);
    }
  }

  private static function encolar($ruta, $nombre, $mime, $caso, $carpeta, array $contexto, $motivo) {
    if (!self::asegurar_dir_cola()) {
      return new WP_Error('controlapp_drive_cola', 'No se pudo preparar la cola de archivos.');
    }
    $id = wp_generate_password(20, false, false);
    $destino = self::dir_cola() . $id . '.bin';
    $movido = is_uploaded_file($ruta) ? @move_uploaded_file($ruta, $destino) : @copy($ruta, $destino);
    if (!$movido) {
      return new WP_Error('controlapp_drive_cola', 'No se pudo guardar el archivo para reintentar.');
    }
    // Legible tambien para wp-cli/cron si corren con otro usuario del sistema
    // (pasa en Docker); el acceso web lo bloquea el .htaccess del directorio.
    @chmod($destino, 0644);

    $cola = self::cola();
    $cola[$id] = [
      'archivo' => $id . '.bin',
      'nombre' => (string) $nombre,
      'mime' => (string) $mime,
      'caso' => (string) $caso,
      'carpeta' => (string) $carpeta,
      'contexto' => $contexto,
      'intentos' => 1,
      'ultimo_error' => (string) $motivo,
      'creado_en' => time(),
      'avisado' => false,
    ];
    self::guardar_cola($cola);
    return $id;
  }

  public static function intervalo_cron($schedules) {
    $schedules[self::CRON_INTERVALO] = ['interval' => 10 * MINUTE_IN_SECONDS, 'display' => 'Cada 10 minutos (ControlApp Drive)'];
    return $schedules;
  }

  public static function programar_cron() {
    if (!wp_next_scheduled(self::CRON_HOOK)) {
      wp_schedule_event(time() + MINUTE_IN_SECONDS, self::CRON_INTERVALO, self::CRON_HOOK);
    }
  }

  public static function procesar_cola() {
    if (get_transient('controlapp_drive_lock')) return;
    set_transient('controlapp_drive_lock', 1, 5 * MINUTE_IN_SECONDS);
    try {
      $cola = self::cola();
      $procesados = 0;
      foreach ($cola as $id => $trabajo) {
        if ($procesados++ >= self::POR_CORRIDA) break;
        $ruta = self::dir_cola() . basename((string) $trabajo['archivo']);
        if (!file_exists($ruta)) {
          unset($cola[$id]);
          continue;
        }

        $file_id = self::enviar($ruta, $trabajo['nombre'], $trabajo['mime'], $trabajo['caso'], $trabajo['carpeta']);
        if (is_wp_error($file_id)) {
          $cola[$id]['intentos'] = (int) $trabajo['intentos'] + 1;
          $cola[$id]['ultimo_error'] = $file_id->get_error_message();
          if ($cola[$id]['intentos'] >= self::MAX_INTENTOS_AVISO && empty($trabajo['avisado'])) {
            self::avisar_admin($cola[$id]);
            $cola[$id]['avisado'] = true;
          }
          continue;
        }

        unset($cola[$id]);
        self::guardar_cola($cola);
        @unlink($ruta);
        do_action('controlapp_drive_subido', (array) $trabajo['contexto'], $file_id, (string) $id);
      }
      self::guardar_cola($cola);
    } finally {
      delete_transient('controlapp_drive_lock');
    }
  }

  private static function avisar_admin(array $trabajo) {
    $correo = get_option('admin_email');
    if (!$correo) return;
    wp_mail(
      $correo,
      'Documentos de la pagina web sin subir a Google Drive',
      "Hay documentos de la pagina web que no se han podido enviar a Google Drive despues de varios intentos.\n\n"
      . 'Ultimo error: ' . $trabajo['ultimo_error'] . "\n\n"
      . "Los archivos estan guardados en el servidor y se seguiran reintentando. Revisa CONTROLAPP_WEB_URL / CONTROLAPP_WEB_SECRET y que el backend este en linea."
    );
  }

  public static function aviso_admin() {
    if (!current_user_can('manage_options')) return;
    if (!self::configurado()) {
      echo '<div class="notice notice-warning"><p><strong>ControlApp - Archivos a Google Drive:</strong> '
        . 'falta definir <code>CONTROLAPP_WEB_URL</code> y <code>CONTROLAPP_WEB_SECRET</code> en wp-config.php. '
        . 'Mientras tanto los documentos de los formularios quedan en cola en el servidor.</p></div>';
      return;
    }
    $pendientes = self::pendientes();
    if ($pendientes > 0) {
      printf(
        '<div class="notice notice-info"><p><strong>ControlApp - Archivos a Google Drive:</strong> %d documento(s) esperando para subir a Drive. Se reintenta cada 10 minutos.</p></div>',
        (int) $pendientes
      );
    }
  }

  public static function desactivar() {
    wp_clear_scheduled_hook(self::CRON_HOOK);
  }
}

ControlApp_Archivos_Drive::init();
register_deactivation_hook(__FILE__, ['ControlApp_Archivos_Drive', 'desactivar']);
