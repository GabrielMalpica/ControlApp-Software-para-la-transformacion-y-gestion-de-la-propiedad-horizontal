<?php
/**
 * Almacenamiento privado de documentos de operarios.
 *
 * Corrige R2 del diagnostico: en "control_registro_conjuntos/code.php" los documentos de
 * aspirantes (cedula, RUT, camara de comercio) quedan como attachments
 * publicos de la libreria de medios, en wp-content/uploads con URL adivinable
 * y sin ningun control de acceso -exposicion directa de PII.
 *
 * Aqui los archivos NUNCA pasan por la libreria de medios: se guardan en un
 * directorio propio (CLMK_PRIVATE_DIR), con nombre aleatorio, endurecido con
 * .htaccess/web.config/index.php, y con validacion en tres capas -extension
 * permitida, coherencia nombre/mime via wp_check_filetype_and_ext, y firma de
 * bytes del contenido real- antes de guardarse.
 *
 * La UNICA forma de leer un documento es el endpoint REST de Fase 9
 * (GET /clmk/v1/operarios/{id}/documentos), que exige capability + propiedad
 * y hace streaming controlado con Content-Disposition: attachment. Esta clase
 * no expone ningun lector publico.
 *
 * Advertencia operativa: .htaccess no lo interpreta nginx. En un hosting con
 * nginx, la regla de bloqueo debe vivir en la configuracion del servidor, no
 * solo aqui -queda en la lista de verificacion antes de dar por cerrada esta
 * fase en el sitio real.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Documentos {
  const ALLOWED_MIMES = [
    'pdf' => 'application/pdf',
    'jpg' => 'image/jpeg',
    'jpeg' => 'image/jpeg',
    'png' => 'image/png',
  ];

  const MAX_BYTES = 8388608; // 8 MB

  public static function private_dir() {
    return trailingslashit(CLMK_PRIVATE_DIR);
  }

  /**
   * Crea el directorio privado y sus archivos de bloqueo si aun no existen.
   * Se llama en activacion y en cada admin_init (barato: solo escribe si
   * falta algo), igual que el resto de migraciones de este plugin, para
   * sobrevivir a despliegues como snippet donde la activacion no dispara.
   */
  public static function ensure_private_dir() {
    $dir = self::private_dir();
    if (!file_exists($dir)) {
      wp_mkdir_p($dir);
    }

    if (!file_exists($dir.'index.php')) {
      @file_put_contents($dir.'index.php', "<?php\n// Silencio. Nada que ver aqui.\n");
    }

    if (!file_exists($dir.'.htaccess')) {
      $rules = "Require all denied\n"
        ."<IfModule !mod_authz_core.c>\n"
        ."  Order allow,deny\n"
        ."  Deny from all\n"
        ."</IfModule>\n";
      @file_put_contents($dir.'.htaccess', $rules);
    }

    if (!file_exists($dir.'web.config')) {
      $webconfig = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
        ."<configuration>\n"
        ."  <system.webServer>\n"
        ."    <security>\n"
        ."      <authorization>\n"
        ."        <remove users=\"*\" roles=\"\" verbs=\"\" />\n"
        ."      </authorization>\n"
        ."    </security>\n"
        ."  </system.webServer>\n"
        ."</configuration>\n";
      @file_put_contents($dir.'web.config', $webconfig);
    }
  }

  /**
   * Valida un archivo subido ($_FILES[campo]) en tres capas: extension
   * permitida, coherencia nombre/contenido via wp_check_filetype_and_ext, y
   * firma de bytes del contenido real (magic bytes) -el mismo criterio que
   * usa ControlApp en upload_evidencias.ts. Ninguna capa confia en el
   * Content-Type que envia el navegador.
   *
   * Devuelve el mime detectado (string) o WP_Error.
   */
  public static function validar_archivo(array $file) {
    if (empty($file['tmp_name']) || !empty($file['error'])) {
      return new WP_Error('clmk_upload_error', 'No fue posible recibir el archivo.');
    }
    if (!is_uploaded_file($file['tmp_name'])) {
      return new WP_Error('clmk_upload_error', 'El archivo recibido no es valido.');
    }
    if ((int) $file['size'] > self::MAX_BYTES) {
      return new WP_Error('clmk_upload_too_big', 'El archivo supera el tamano maximo permitido (8MB).');
    }

    $filetype = wp_check_filetype_and_ext($file['tmp_name'], $file['name'], self::ALLOWED_MIMES);
    $mime = $filetype['type'] ?? '';

    if (!$mime || !in_array($mime, self::ALLOWED_MIMES, true)) {
      return new WP_Error('clmk_upload_type', 'Tipo de archivo no permitido. Usa PDF, JPG o PNG.');
    }

    $magic_mime = self::detectar_mime_por_firma($file['tmp_name']);
    if ($magic_mime === null || $magic_mime !== $mime) {
      return new WP_Error('clmk_upload_signature', 'El contenido del archivo no coincide con el tipo declarado.');
    }

    return $mime;
  }

  /**
   * Lee los primeros bytes del archivo y los compara contra firmas conocidas.
   * No confia en la extension del nombre ni en el Content-Type declarado.
   */
  private static function detectar_mime_por_firma($tmp_path) {
    $handle = @fopen($tmp_path, 'rb');
    if (!$handle) return null;
    $bytes = fread($handle, 8);
    fclose($handle);
    if ($bytes === false || strlen($bytes) < 4) return null;

    if (substr($bytes, 0, 4) === '%PDF') return 'application/pdf';
    if (substr($bytes, 0, 3) === "\xFF\xD8\xFF") return 'image/jpeg';
    if (substr($bytes, 0, 8) === "\x89PNG\x0D\x0A\x1A\x0A") return 'image/png';

    return null;
  }

  // Prefijos de ruta_relativa para documentos que viven en Google Drive (asi
  // no cambia la tabla): "drive:{id}" ya subido, "drive-pendiente:{trabajo}"
  // recibido y en la cola del plugin puente.
  const PREFIJO_DRIVE = 'drive:';
  const PREFIJO_DRIVE_PENDIENTE = 'drive-pendiente:';

  public static function drive_file_id($ruta_relativa) {
    $ruta = (string) $ruta_relativa;
    return strpos($ruta, self::PREFIJO_DRIVE) === 0 ? substr($ruta, strlen(self::PREFIJO_DRIVE)) : null;
  }

  public static function en_cola_drive($ruta_relativa) {
    return strpos((string) $ruta_relativa, self::PREFIJO_DRIVE_PENDIENTE) === 0;
  }

  /** Carpeta del postulante en Drive: "Nombres Apellidos - #id". */
  private static function carpeta_drive($operario_id) {
    $operario = CLMK_Operario_Repo::obtener($operario_id);
    $nombre = $operario ? trim($operario->nombres.' '.$operario->apellidos) : '';
    return trim(($nombre !== '' ? $nombre : 'Postulante').' - #'.absint($operario_id));
  }

  /**
   * Guarda un archivo ya validado (validar_archivo() debe haberse llamado
   * antes). Con el plugin puente "ControlApp - Archivos a Google Drive"
   * activo va a Drive, a la carpeta del postulante, y no ocupa espacio en
   * WordPress. Sin el puente se mueve como antes al directorio privado, bajo
   * una subcarpeta por operario, con nombre aleatorio -nunca el nombre
   * original, que podria filtrar datos o colisionar-.
   * Devuelve ['ruta_relativa','sha256','tamano'] o WP_Error.
   */
  public static function guardar(array $file, $operario_id, $mime, $tipo = 'documento') {
    $ext = array_search($mime, self::ALLOWED_MIMES, true);
    if (!$ext) $ext = 'bin';

    if (class_exists('ControlApp_Archivos_Drive')) {
      $sha256 = hash_file('sha256', $file['tmp_name']);
      $tamano = (int) filesize($file['tmp_name']);
      $nombre_archivo = self::etiqueta_tipo($tipo).' - '.wp_date('Y-m-d').'.'.$ext;
      $res = ControlApp_Archivos_Drive::subir_o_encolar(
        $file['tmp_name'],
        $nombre_archivo,
        $mime,
        'trabajador',
        self::carpeta_drive($operario_id),
        ['tipo' => 'operario_doc', 'operario_id' => absint($operario_id), 'tipo_doc' => sanitize_key($tipo)]
      );
      if (is_wp_error($res)) return $res;
      return [
        'ruta_relativa' => isset($res['file_id'])
          ? self::PREFIJO_DRIVE.$res['file_id']
          : self::PREFIJO_DRIVE_PENDIENTE.$res['pendiente'],
        'sha256' => $sha256,
        'tamano' => $tamano,
      ];
    }

    self::ensure_private_dir();

    $subdir = 'operario-'.absint($operario_id).'/';
    $dir = self::private_dir().$subdir;
    if (!file_exists($dir)) wp_mkdir_p($dir);

    $nombre_aleatorio = wp_generate_password(32, false, false).'.'.$ext;
    $destino = $dir.$nombre_aleatorio;

    $moved = @move_uploaded_file($file['tmp_name'], $destino);
    if (!$moved) {
      return new WP_Error('clmk_upload_move', 'No fue posible guardar el archivo.');
    }
    @chmod($destino, 0640);

    return [
      'ruta_relativa' => $subdir.$nombre_aleatorio,
      'sha256' => hash_file('sha256', $destino),
      'tamano' => filesize($destino),
    ];
  }

  public static function ruta_absoluta($ruta_relativa) {
    // Evita path traversal si algo pasa una ruta con ../ por error: se queda
    // dentro del directorio privado si o si.
    $ruta_relativa = str_replace(['../', '..\\'], '', (string) $ruta_relativa);
    return self::private_dir().ltrim($ruta_relativa, '/\\');
  }

  /**
   * Envia un documento privado directamente al navegador/cliente y termina
   * la ejecucion. Usado tanto por el visor de documentos del admin
   * (CLMK_Revision) como por el endpoint REST equivalente (Fase 9) -un solo
   * lugar que decide los headers de seguridad, en vez de reescribirlos en
   * cada sitio que sirve un archivo privado.
   */
  public static function stream_archivo($documento) {
    // En Drive: se abre alli (lo ve quien tenga acceso a la carpeta de la empresa).
    $drive_id = self::drive_file_id($documento->ruta_relativa);
    if ($drive_id) {
      wp_redirect('https://drive.google.com/file/d/'.rawurlencode($drive_id).'/view');
      exit;
    }
    if (self::en_cola_drive($documento->ruta_relativa)) {
      wp_die('Este documento se está subiendo a Google Drive. Intenta de nuevo en unos minutos.', '', ['response' => 409]);
    }

    $ruta = self::ruta_absoluta($documento->ruta_relativa);
    if (!file_exists($ruta)) {
      wp_die('El archivo ya no está disponible.', '', ['response' => 404]);
    }

    nocache_headers();
    header('Content-Type: '.$documento->mime);
    header('Content-Disposition: attachment; filename="'.sanitize_file_name($documento->nombre_original ?: ('documento-'.$documento->id)).'"');
    header('X-Content-Type-Options: nosniff');
    header('Content-Length: '.filesize($ruta));
    readfile($ruta);
    exit;
  }

  public static function eliminar($ruta_relativa) {
    // Lo que esta en Drive se conserva alli como historial del postulante.
    if (self::drive_file_id($ruta_relativa) || self::en_cola_drive($ruta_relativa)) return;
    $ruta = self::ruta_absoluta($ruta_relativa);
    if (file_exists($ruta)) {
      @unlink($ruta);
    }
  }

  /**
   * Tipos de documento que el registro exige para poder pasar de pendiente a
   * revision. Filtrable para que una empresa aliada pida un requisito extra
   * sin tocar codigo.
   */
  public static function tipos_requeridos() {
    return apply_filters('clmk_tipos_documento_requeridos', ['cedula_frontal', 'cedula_posterior']);
  }

  public static function tipos_opcionales() {
    return apply_filters('clmk_tipos_documento_opcionales', ['hoja_vida', 'certificacion', 'referencia', 'otro']);
  }

  /** Documentos que se piden como tales (el formulario los lista con PDF/JPG/PNG). */
  public static function tipos_documento() {
    return array_merge(self::tipos_requeridos(), self::tipos_opcionales());
  }

  /** Incluye la foto del postulante, que tiene su propio campo (solo imagen). */
  public static function tipos_validos() {
    return array_merge(self::tipos_documento(), ['foto']);
  }

  public static function etiqueta_tipo($tipo) {
    $etiquetas = [
      'cedula_frontal' => 'Cédula (frente)',
      'cedula_posterior' => 'Cédula (reverso)',
      'hoja_vida' => 'Hoja de vida',
      'certificacion' => 'Certificación o curso',
      'referencia' => 'Referencia laboral',
      'otro' => 'Otro documento',
      'foto' => 'Foto',
      'documento' => 'Documento',
    ];
    return $etiquetas[$tipo] ?? ucfirst(str_replace('_', ' ', (string) $tipo));
  }

  /** La foto solo puede ser imagen; devuelve WP_Error si llega un PDF. */
  public static function validar_tipo_para($tipo, $mime) {
    if ($tipo === 'foto' && !in_array($mime, ['image/jpeg', 'image/png'], true)) {
      return new WP_Error('clmk_foto_tipo', 'La foto debe ser JPG o PNG.');
    }
    return true;
  }

  /**
   * Un documento que estaba en la cola del puente ya llego a Drive: se
   * cambia "drive-pendiente:{trabajo}" por "drive:{id}". Si entretanto el
   * postulante reemplazo ese documento, la fila apunta a otro trabajo y no
   * se toca.
   */
  public static function documento_subido_a_drive($contexto, $file_id, $trabajo = '') {
    if (($contexto['tipo'] ?? '') !== 'operario_doc') return;
    global $wpdb;
    $wpdb->update(
      $wpdb->prefix.'clmk_documento',
      ['ruta_relativa' => self::PREFIJO_DRIVE.$file_id],
      [
        'operario_id' => absint($contexto['operario_id'] ?? 0),
        'tipo' => sanitize_key($contexto['tipo_doc'] ?? ''),
        'ruta_relativa' => self::PREFIJO_DRIVE_PENDIENTE.$trabajo,
      ],
      ['%s'],
      ['%d', '%s', '%s']
    );
  }

  /**
   * Registra en wp_clmk_documento el resultado de guardar() para un archivo
   * ya validado. Si el operario ya tenia un documento del mismo tipo, lo
   * reemplaza (borra el archivo anterior del disco y actualiza la fila en
   * vez de acumular duplicados) -asi un reenvio tras "requiere_documentos"
   * no dispara una revision manual de cual version es la vigente.
   */
  public static function registrar_documento($operario_id, $tipo, array $guardado, array $file, $mime) {
    global $wpdb;
    $table = $wpdb->prefix.'clmk_documento';
    $operario_id = absint($operario_id);
    $tipo = sanitize_key($tipo);

    $existente = $wpdb->get_row($wpdb->prepare(
      "SELECT id, ruta_relativa FROM {$table} WHERE operario_id = %d AND tipo = %s",
      $operario_id,
      $tipo
    ));

    $datos = [
      'operario_id' => $operario_id,
      'tipo' => $tipo,
      'ruta_relativa' => $guardado['ruta_relativa'],
      'nombre_original' => sanitize_file_name($file['name'] ?? ''),
      'mime' => $mime,
      'tamano' => $guardado['tamano'],
      'sha256' => $guardado['sha256'],
      'estado' => 'pendiente',
      'revisado_por' => null,
      'revisado_en' => null,
    ];
    $formatos = ['%d', '%s', '%s', '%s', '%s', '%d', '%s', '%s', '%d', '%s'];

    if ($existente) {
      unset($datos['operario_id'], $datos['tipo']);
      array_splice($formatos, 0, 2);
      $wpdb->update($table, $datos, ['id' => $existente->id], $formatos, ['%d']);
      self::eliminar($existente->ruta_relativa);
      return (int) $existente->id;
    }

    $datos['creado_en'] = current_time('mysql', true);
    $formatos[] = '%s';
    $wpdb->insert($table, $datos, $formatos);
    return (int) $wpdb->insert_id;
  }

  public static function listar_por_operario($operario_id) {
    global $wpdb;
    $table = $wpdb->prefix.'clmk_documento';
    return $wpdb->get_results($wpdb->prepare(
      "SELECT * FROM {$table} WHERE operario_id = %d ORDER BY tipo ASC",
      absint($operario_id)
    ));
  }

  public static function obtener($documento_id) {
    global $wpdb;
    $table = $wpdb->prefix.'clmk_documento';
    return $wpdb->get_row($wpdb->prepare("SELECT * FROM {$table} WHERE id = %d", absint($documento_id)));
  }

  /** Un operario tiene todo lo necesario para pasar a revision cuando cada tipo requerido tiene fila. */
  public static function tiene_documentos_requeridos($operario_id) {
    $presentes = wp_list_pluck(self::listar_por_operario($operario_id), 'tipo');
    foreach (self::tipos_requeridos() as $tipo) {
      if (!in_array($tipo, $presentes, true)) return false;
    }
    return true;
  }
}
