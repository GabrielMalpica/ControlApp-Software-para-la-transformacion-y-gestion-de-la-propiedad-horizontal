<?php
/**
 * Panel del operario dentro de WooCommerce My Account (pestaña "Mi perfil de
 * operario"). El operario NUNCA necesita entrar a wp-admin: perfil publico
 * (foto, bio, habilidades, zonas), documentos, disponibilidad/bloqueos
 * (mismo motor que usa el admin en Fase 4, con acciones propias que validan
 * PROPIEDAD -operario->user_id === usuario en sesion- en vez de la
 * capability de revisor), proximos servicios e historial.
 *
 * No se edita PII (nombre legal, cedula, direccion) desde aqui: un cambio de
 * identidad requiere volver a verificar documentos, y eso queda fuera del
 * MVP. Lo que SI es autoservicio es todo lo que compone el perfil publico y
 * la operacion diaria (disponibilidad, documentos, ver sus reservas).
 */

if (!defined('ABSPATH')) exit;

class CLMK_Panel_Operario {
  const ENDPOINT = 'mi-operario';

  public static function init() {
    // Nota: init() ya se invoca desde dentro del callback de 'init' del
    // plugin (CLMK_Plugin::init(), prioridad 20). Registrar el endpoint aqui
    // con otro add_action('init', ...) de prioridad por defecto (10) NUNCA
    // se ejecutaria en esta misma peticion -esa prioridad ya paso-, asi que
    // se llama directo en vez de re-engancharlo.
    self::registrar_endpoint();
    add_filter('query_vars', [__CLASS__, 'query_vars']);
    add_filter('woocommerce_account_menu_items', [__CLASS__, 'menu_item']);
    add_action('woocommerce_account_'.self::ENDPOINT.'_endpoint', [__CLASS__, 'render_contenido']);
    add_action('admin_init', [__CLASS__, 'maybe_flush_rewrite']);
    register_activation_hook(CLMK_PLUGIN_FILE, [__CLASS__, 'maybe_flush_rewrite']);

    add_action('admin_post_clmk_actualizar_perfil_publico', [__CLASS__, 'procesar_actualizar_perfil']);
    add_action('admin_post_clmk_actualizar_documento', [__CLASS__, 'procesar_actualizar_documento']);
    add_action('admin_post_clmk_operario_guardar_disponibilidad', [__CLASS__, 'procesar_guardar_disponibilidad']);
    add_action('admin_post_clmk_operario_crear_bloqueo', [__CLASS__, 'procesar_crear_bloqueo']);
    add_action('admin_post_clmk_operario_eliminar_bloqueo', [__CLASS__, 'procesar_eliminar_bloqueo']);
    add_action('admin_post_clmk_operario_iniciar_servicio', [__CLASS__, 'procesar_iniciar_servicio']);
    add_action('admin_post_clmk_operario_completar_servicio', [__CLASS__, 'procesar_completar_servicio']);
  }

  public static function registrar_endpoint() {
    add_rewrite_endpoint(self::ENDPOINT, EP_ROOT | EP_PAGES);
  }

  public static function query_vars($vars) {
    $vars[] = self::ENDPOINT;
    return $vars;
  }

  /**
   * Igual que el resto de migraciones de este plugin: no depende
   * exclusivamente de register_activation_hook (R8). Compara una version de
   * opcion y hace flush_rewrite_rules() una sola vez cuando cambia.
   */
  public static function maybe_flush_rewrite() {
    if (get_option('clmk_rewrite_version') === CLMK_VERSION) return;
    flush_rewrite_rules();
    update_option('clmk_rewrite_version', CLMK_VERSION);
  }

  public static function menu_item($items) {
    if (!is_user_logged_in()) return $items;
    $usuario = wp_get_current_user();
    if (!in_array(CLMK_Roles::ROLE, (array) $usuario->roles, true)) return $items;

    // Se inserta antes de "Cerrar sesión" (siempre la ultima entrada nativa).
    $logout = $items['customer-logout'] ?? null;
    unset($items['customer-logout']);
    $items[self::ENDPOINT] = 'Mi perfil de operario';
    if ($logout !== null) $items['customer-logout'] = $logout;

    return $items;
  }

  private static function operario_actual() {
    if (!is_user_logged_in()) return null;
    $usuario = wp_get_current_user();
    if (!in_array(CLMK_Roles::ROLE, (array) $usuario->roles, true)) return null;
    return CLMK_Operario_Repo::obtener_por_user($usuario->ID);
  }

  private static function render_mensaje() {
    $token = isset($_GET['clmk_msg']) ? sanitize_text_field(wp_unslash($_GET['clmk_msg'])) : '';
    if ($token === '') return;
    $mensaje = get_transient('clmk_msg_'.$token);
    if (!$mensaje) return;
    delete_transient('clmk_msg_'.$token);
    $color = $mensaje['tipo'] === 'exito' ? '#1e4620' : '#7a1f1f';
    printf('<p style="color:%s;">%s</p>', esc_attr($color), esc_html($mensaje['texto']));
  }

  private static function redirigir_con_mensaje($tipo, $texto) {
    $token = wp_generate_password(20, false, false);
    set_transient('clmk_msg_'.$token, ['tipo' => $tipo, 'texto' => $texto], 60);
    wp_safe_redirect(add_query_arg('clmk_msg', $token, wc_get_account_endpoint_url(self::ENDPOINT)));
    exit;
  }

  public static function render_contenido() {
    $operario = self::operario_actual();
    if (!$operario) {
      echo '<p>No encontramos un perfil de operario para esta cuenta.</p>';
      return;
    }

    self::render_mensaje();

    printf('<h3>Estado: %s</h3>', esc_html(CLMK_Estados::etiqueta($operario->estado)));
    if (trim((string) $operario->observaciones_admin) !== '') {
      printf('<p><strong>Observaciones del equipo:</strong> %s</p>', esc_html($operario->observaciones_admin));
    }

    self::render_perfil_publico($operario);
    self::render_documentos($operario);
    self::render_disponibilidad($operario);
    self::render_reservas($operario);
  }

  /* -----------------------------------------------------------------------
   * Perfil publico: foto, bio, habilidades, zonas.
   * --------------------------------------------------------------------- */

  private static function render_perfil_publico($operario) {
    $post = $operario->post_id ? get_post($operario->post_id) : null;
    $habilidades_actuales = $post ? wp_get_post_terms($post->ID, CLMK_Taxonomias::HABILIDAD, ['fields' => 'ids']) : [];
    $zonas_actuales = $post ? wp_get_post_terms($post->ID, CLMK_Taxonomias::ZONA, ['fields' => 'ids']) : [];

    echo '<h3>Mi perfil público</h3>';
    if ($post && has_post_thumbnail($post)) {
      echo get_the_post_thumbnail($post, 'thumbnail', ['style' => 'border-radius:8px;']);
    }

    echo '<form method="post" enctype="multipart/form-data" action="'.esc_url(admin_url('admin-post.php')).'">';
    echo '<input type="hidden" name="action" value="clmk_actualizar_perfil_publico">';
    wp_nonce_field('clmk_perfil_publico_'.$operario->id, 'clmk_nonce');

    echo '<p><label>Nombre visible para clientes<br>';
    printf('<input type="text" name="nombre_publico" value="%s" maxlength="150"></label></p>', esc_attr($post ? get_the_title($post) : ''));

    echo '<p><label>Sobre mí<br>';
    printf('<textarea name="bio" rows="4" style="width:100%%;max-width:500px;">%s</textarea></label></p>', esc_textarea($post ? $post->post_content : ''));

    $tiene_foto = in_array('foto', wp_list_pluck(CLMK_Documentos::listar_por_operario($operario->id), 'tipo'), true);
    printf(
      '<p><label>Tu foto (la ve el equipo de Control SAS) %s<br><input type="file" name="foto" accept=".jpg,.jpeg,.png"></label></p>',
      $tiene_foto ? '<span style="color:#267326;">(cargada)</span>' : '<span style="color:#888;">(sin cargar)</span>'
    );

    echo '<p>Habilidades</p>';
    foreach (get_terms(['taxonomy' => CLMK_Taxonomias::HABILIDAD, 'hide_empty' => false]) as $termino) {
      printf(
        '<label style="display:block;"><input type="checkbox" name="habilidades[]" value="%d" %s> %s</label>',
        $termino->term_id,
        checked(in_array($termino->term_id, $habilidades_actuales, true), true, false),
        esc_html($termino->name)
      );
    }

    echo '<p>Zonas de cobertura</p>';
    foreach (get_terms(['taxonomy' => CLMK_Taxonomias::ZONA, 'hide_empty' => false]) as $termino) {
      printf(
        '<label style="display:block;"><input type="checkbox" name="zonas[]" value="%d" %s> %s</label>',
        $termino->term_id,
        checked(in_array($termino->term_id, $zonas_actuales, true), true, false),
        esc_html($termino->name)
      );
    }

    echo '<p><button type="submit" class="button">Guardar perfil</button></p></form>';
  }

  public static function procesar_actualizar_perfil() {
    $operario = self::operario_actual();
    if (!$operario) self::redirigir_con_mensaje('error', 'No encontramos tu perfil de operario.');

    check_admin_referer('clmk_perfil_publico_'.$operario->id, 'clmk_nonce');
    if (!$operario->post_id) self::redirigir_con_mensaje('error', 'Tu perfil aún no tiene un espacio público asociado.');

    $nombre = sanitize_text_field($_POST['nombre_publico'] ?? '');
    $bio = sanitize_textarea_field($_POST['bio'] ?? '');
    wp_update_post([
      'ID' => $operario->post_id,
      'post_title' => $nombre !== '' ? $nombre : get_the_title($operario->post_id),
      'post_content' => $bio,
    ]);

    $habilidades = array_map('absint', (array) ($_POST['habilidades'] ?? []));
    $zonas = array_map('absint', (array) ($_POST['zonas'] ?? []));
    wp_set_object_terms($operario->post_id, $habilidades, CLMK_Taxonomias::HABILIDAD, false);
    wp_set_object_terms($operario->post_id, $zonas, CLMK_Taxonomias::ZONA, false);

    if (!empty($_FILES['foto']['name'])) {
      $mime = CLMK_Documentos::validar_archivo($_FILES['foto']);
      // El directorio publico de operarios esta oculto (la pagina de
      // trabajadores es solo para postularse): la foto ya no va a la
      // biblioteca de medios sino, como los documentos, a Drive (o al
      // directorio privado si el puente no esta activo). La ve el equipo en
      // ControlApp.
      if (!is_wp_error($mime) && !is_wp_error(CLMK_Documentos::validar_tipo_para('foto', $mime))) {
        $guardado = CLMK_Documentos::guardar($_FILES['foto'], $operario->id, $mime, 'foto');
        if (!is_wp_error($guardado)) {
          CLMK_Documentos::registrar_documento($operario->id, 'foto', $guardado, $_FILES['foto'], $mime);
        }
      }
    }

    CLMK_Auditoria::registrar('operario.perfil_publico_actualizado', 'operario', $operario->id);
    self::redirigir_con_mensaje('exito', 'Perfil actualizado.');
  }

  /* -----------------------------------------------------------------------
   * Documentos: reemplazo en cualquier estado (no solo requiere_documentos).
   * --------------------------------------------------------------------- */

  private static function render_documentos($operario) {
    $documentos = CLMK_Documentos::listar_por_operario($operario->id);
    $por_tipo = [];
    foreach ($documentos as $documento) $por_tipo[$documento->tipo] = $documento;

    echo '<h3>Mis documentos</h3>';
    echo '<form method="post" enctype="multipart/form-data" action="'.esc_url(admin_url('admin-post.php')).'">';
    echo '<input type="hidden" name="action" value="clmk_actualizar_documento">';
    wp_nonce_field('clmk_documentos_'.$operario->id, 'clmk_nonce');

    foreach (CLMK_Documentos::tipos_documento() as $tipo) {
      $existente = $por_tipo[$tipo] ?? null;
      printf(
        '<p><label>%s %s<br><input type="file" name="documentos[%s]" accept=".pdf,.jpg,.jpeg,.png"></label></p>',
        esc_html(self::etiqueta_tipo($tipo)),
        $existente ? '<span style="color:#267326;">(cargado)</span>' : '<span style="color:#888;">(sin cargar)</span>',
        esc_attr($tipo)
      );
    }

    echo '<p><button type="submit" class="button">Actualizar documentos</button></p></form>';
  }

  private static function etiqueta_tipo($tipo) {
    return CLMK_Documentos::etiqueta_tipo($tipo);
  }

  public static function procesar_actualizar_documento() {
    $operario = self::operario_actual();
    if (!$operario) self::redirigir_con_mensaje('error', 'No encontramos tu perfil de operario.');
    check_admin_referer('clmk_documentos_'.$operario->id, 'clmk_nonce');

    $archivos = $_FILES['documentos'] ?? [];
    if (empty($archivos['name']) || !is_array($archivos['name'])) {
      self::redirigir_con_mensaje('error', 'No se recibió ningún archivo.');
    }

    $actualizo_alguno = false;
    foreach ($archivos['name'] as $tipo => $nombre) {
      if ($nombre === '' || !in_array($tipo, CLMK_Documentos::tipos_validos(), true)) continue;

      $archivo = [
        'name' => $archivos['name'][$tipo],
        'type' => $archivos['type'][$tipo],
        'tmp_name' => $archivos['tmp_name'][$tipo],
        'error' => $archivos['error'][$tipo],
        'size' => $archivos['size'][$tipo],
      ];
      $mime = CLMK_Documentos::validar_archivo($archivo);
      if (is_wp_error($mime) || is_wp_error(CLMK_Documentos::validar_tipo_para($tipo, $mime))) continue;

      $guardado = CLMK_Documentos::guardar($archivo, $operario->id, $mime, $tipo);
      if (!is_wp_error($guardado)) {
        CLMK_Documentos::registrar_documento($operario->id, $tipo, $guardado, $archivo, $mime);
        $actualizo_alguno = true;
      }
    }

    if (!$actualizo_alguno) {
      self::redirigir_con_mensaje('error', 'Ninguno de los archivos pudo guardarse. Revisa el formato y el tamaño.');
    }

    CLMK_Auditoria::registrar('operario.documento_actualizado_por_operario', 'operario', $operario->id);

    if ($operario->estado === CLMK_Estados::REQUIERE_DOCUMENTOS && CLMK_Documentos::tiene_documentos_requeridos($operario->id)) {
      CLMK_Operario_Repo::cambiar_estado($operario->id, CLMK_Estados::EN_REVISION, get_current_user_id(), 'Documentos reenviados por el operario.');
    } elseif ($operario->estado === CLMK_Estados::APROBADO) {
      // Un operario ya aprobado que actualiza documentos no pierde
      // visibilidad automaticamente -pero un admin debe poder verlo, por si
      // el cambio amerita revisar de nuevo (p. ej. una certificacion vencida).
      CLMK_Notificaciones::nueva_solicitud_para_admin($operario);
    }

    self::redirigir_con_mensaje('exito', 'Documentos actualizados.');
  }

  /* -----------------------------------------------------------------------
   * Disponibilidad y bloqueos: mismas tablas y motor que el admin (Fase 4),
   * acciones propias que validan PROPIEDAD, no la capability de revisor.
   * --------------------------------------------------------------------- */

  private static function render_disponibilidad($operario) {
    $dias = [1 => 'Lunes', 2 => 'Martes', 3 => 'Miércoles', 4 => 'Jueves', 5 => 'Viernes', 6 => 'Sábado', 7 => 'Domingo'];
    $actuales = CLMK_Disponibilidad::listar_semana($operario->id);
    $por_dia = [];
    foreach ($actuales as $ventana) $por_dia[(int) $ventana->dia_semana][] = $ventana;

    echo '<h3>Mi disponibilidad semanal</h3>';
    echo '<form method="post" action="'.esc_url(admin_url('admin-post.php')).'">';
    echo '<input type="hidden" name="action" value="clmk_operario_guardar_disponibilidad">';
    wp_nonce_field('clmk_disponibilidad_operario_'.$operario->id, 'clmk_nonce');
    foreach ($dias as $numero => $nombre) {
      $ventana = $por_dia[$numero][0] ?? null;
      printf(
        '<p><label><input type="checkbox" name="dia[%d]" value="1" %s> %s '
        .'desde <input type="time" name="inicio[%d]" value="%s"> '
        .'hasta <input type="time" name="fin[%d]" value="%s"></label></p>',
        $numero,
        checked((bool) $ventana, true, false),
        esc_html($nombre),
        $numero,
        esc_attr($ventana ? substr($ventana->hora_inicio, 0, 5) : ''),
        $numero,
        esc_attr($ventana ? substr($ventana->hora_fin, 0, 5) : '')
      );
    }
    echo '<p><button type="submit" class="button">Guardar disponibilidad</button></p></form>';

    echo '<h4>Bloqueos (vacaciones, incapacidad, etc.)</h4>';
    foreach (CLMK_Disponibilidad::listar_bloqueos($operario->id) as $bloqueo) {
      $url_eliminar = wp_nonce_url(
        add_query_arg(
          ['action' => 'clmk_operario_eliminar_bloqueo', 'bloqueo_id' => $bloqueo->id],
          admin_url('admin-post.php')
        ),
        'clmk_eliminar_bloqueo_operario_'.$bloqueo->id
      );
      printf(
        '<p>%s a %s — %s <a href="%s" onclick="return confirm(\'¿Eliminar este bloqueo?\');">Eliminar</a></p>',
        esc_html(mysql2date('Y-m-d H:i', $bloqueo->fecha_inicio)),
        esc_html(mysql2date('Y-m-d H:i', $bloqueo->fecha_fin)),
        esc_html($bloqueo->motivo),
        esc_url($url_eliminar)
      );
    }

    echo '<form method="post" action="'.esc_url(admin_url('admin-post.php')).'">';
    echo '<input type="hidden" name="action" value="clmk_operario_crear_bloqueo">';
    wp_nonce_field('clmk_crear_bloqueo_operario_'.$operario->id, 'clmk_nonce');
    echo '<p><label>Desde <input type="datetime-local" name="fecha_inicio" required></label> ';
    echo '<label>Hasta <input type="datetime-local" name="fecha_fin" required></label> ';
    echo '<label>Motivo <input type="text" name="motivo" maxlength="255"></label> ';
    echo '<button type="submit" class="button">Agregar bloqueo</button></p></form>';
  }

  public static function procesar_guardar_disponibilidad() {
    $operario = self::operario_actual();
    if (!$operario) self::redirigir_con_mensaje('error', 'No encontramos tu perfil de operario.');
    check_admin_referer('clmk_disponibilidad_operario_'.$operario->id, 'clmk_nonce');

    $dias_marcados = array_keys((array) ($_POST['dia'] ?? []));
    $inicio_por_dia = (array) ($_POST['inicio'] ?? []);
    $fin_por_dia = (array) ($_POST['fin'] ?? []);

    $ventanas = [];
    foreach ($dias_marcados as $dia) {
      $dia = absint($dia);
      $ventanas[] = [
        'dia_semana' => $dia,
        'hora_inicio' => sanitize_text_field($inicio_por_dia[$dia] ?? ''),
        'hora_fin' => sanitize_text_field($fin_por_dia[$dia] ?? ''),
      ];
    }

    CLMK_Disponibilidad::establecer_semana($operario->id, $ventanas);
    self::redirigir_con_mensaje('exito', 'Disponibilidad actualizada.');
  }

  public static function procesar_crear_bloqueo() {
    $operario = self::operario_actual();
    if (!$operario) self::redirigir_con_mensaje('error', 'No encontramos tu perfil de operario.');
    check_admin_referer('clmk_crear_bloqueo_operario_'.$operario->id, 'clmk_nonce');

    $resultado = CLMK_Disponibilidad::crear_bloqueo(
      $operario->id,
      sanitize_text_field($_POST['fecha_inicio'] ?? ''),
      sanitize_text_field($_POST['fecha_fin'] ?? ''),
      sanitize_text_field($_POST['motivo'] ?? '')
    );

    self::redirigir_con_mensaje(
      is_wp_error($resultado) ? 'error' : 'exito',
      is_wp_error($resultado) ? $resultado->get_error_message() : 'Bloqueo creado.'
    );
  }

  public static function procesar_eliminar_bloqueo() {
    $operario = self::operario_actual();
    if (!$operario) self::redirigir_con_mensaje('error', 'No encontramos tu perfil de operario.');

    $bloqueo_id = absint($_GET['bloqueo_id'] ?? 0);
    check_admin_referer('clmk_eliminar_bloqueo_operario_'.$bloqueo_id);

    // eliminar_bloqueo() exige que el bloqueo pertenezca a $operario->id: un
    // operario no puede borrar el bloqueo de otro aunque adivine su id.
    CLMK_Disponibilidad::eliminar_bloqueo($bloqueo_id, $operario->id);
    self::redirigir_con_mensaje('exito', 'Bloqueo eliminado.');
  }

  /* -----------------------------------------------------------------------
   * Proximos servicios e historial.
   * --------------------------------------------------------------------- */

  private static function render_reservas($operario) {
    $reservas = CLMK_Reservas::listar_por_operario($operario->id, true);
    $hoy = current_time('Y-m-d');
    $proximas = array_filter($reservas, function ($r) use ($hoy) { return $r->fecha >= $hoy; });
    $historial = array_filter($reservas, function ($r) use ($hoy) { return $r->fecha < $hoy; });

    echo '<h3>Próximos servicios</h3>';
    if (empty($proximas)) {
      echo '<p>No tienes servicios próximos.</p>';
    } else {
      echo '<table class="widefat"><thead><tr><th>Fecha</th><th>Servicio</th><th>Estado</th><th>Cliente</th><th></th></tr></thead><tbody>';
      foreach ($proximas as $reserva) self::render_fila_reserva($reserva, true);
      echo '</tbody></table>';
    }

    echo '<h3>Historial</h3>';
    if (empty($historial)) {
      echo '<p>Aún no tienes servicios realizados.</p>';
    } else {
      echo '<table class="widefat"><thead><tr><th>Fecha</th><th>Servicio</th><th>Estado</th></tr></thead><tbody>';
      foreach (array_slice($historial, 0, 50) as $reserva) self::render_fila_reserva($reserva, false);
      echo '</tbody></table>';
    }
  }

  private static function render_fila_reserva($reserva, $con_contacto) {
    $producto = wc_get_product($reserva->product_id);
    $nombre_producto = $producto ? $producto->get_name() : ('Producto #'.$reserva->product_id);

    if (!$con_contacto) {
      printf(
        '<tr><td>%s</td><td>%s</td><td>%s</td></tr>',
        esc_html($reserva->fecha),
        esc_html($nombre_producto),
        esc_html(CLMK_Reserva_Estados::etiqueta($reserva->estado))
      );
      return;
    }

    $contacto = '—';
    if (in_array($reserva->estado, [CLMK_Reserva_Estados::CONFIRMADA, CLMK_Reserva_Estados::EN_CURSO, CLMK_Reserva_Estados::COMPLETADA], true)) {
      $order = wc_get_order($reserva->order_id);
      if ($order) {
        $contacto = trim($order->get_formatted_billing_full_name().' — '.$order->get_billing_phone());
      }
    }

    printf(
      '<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td>%s</td></tr>',
      esc_html($reserva->fecha),
      esc_html($nombre_producto),
      esc_html(CLMK_Reserva_Estados::etiqueta($reserva->estado)),
      esc_html($contacto),
      self::boton_accion_reserva($reserva)
    );
  }

  private static function boton_accion_reserva($reserva) {
    if ($reserva->estado === CLMK_Reserva_Estados::CONFIRMADA) {
      return self::form_accion_reserva($reserva->id, 'clmk_operario_iniciar_servicio', 'clmk_iniciar_'.$reserva->id, 'Iniciar servicio');
    }
    if ($reserva->estado === CLMK_Reserva_Estados::EN_CURSO) {
      return self::form_accion_reserva($reserva->id, 'clmk_operario_completar_servicio', 'clmk_completar_'.$reserva->id, 'Marcar como completado');
    }
    return '';
  }

  private static function form_accion_reserva($reserva_id, $accion, $nonce_action, $etiqueta) {
    ob_start();
    echo '<form method="post" action="'.esc_url(admin_url('admin-post.php')).'" style="margin:0;">';
    printf('<input type="hidden" name="action" value="%s">', esc_attr($accion));
    printf('<input type="hidden" name="reserva_id" value="%d">', $reserva_id);
    wp_nonce_field($nonce_action, 'clmk_nonce');
    printf('<button type="submit" class="button button-small">%s</button>', esc_html($etiqueta));
    echo '</form>';
    return ob_get_clean();
  }

  private static function reserva_propia_o_falla($reserva_id, $operario) {
    $reserva = CLMK_Reservas::obtener($reserva_id);
    if (!$reserva || (int) $reserva->operario_id !== (int) $operario->id) {
      self::redirigir_con_mensaje('error', 'No encontramos ese servicio en tu agenda.');
    }
    return $reserva;
  }

  public static function procesar_iniciar_servicio() {
    $operario = self::operario_actual();
    if (!$operario) self::redirigir_con_mensaje('error', 'No encontramos tu perfil de operario.');

    $reserva_id = absint($_POST['reserva_id'] ?? 0);
    check_admin_referer('clmk_iniciar_'.$reserva_id, 'clmk_nonce');
    self::reserva_propia_o_falla($reserva_id, $operario);

    $resultado = CLMK_Reservas::cambiar_estado($reserva_id, CLMK_Reserva_Estados::EN_CURSO, get_current_user_id());
    self::redirigir_con_mensaje(
      is_wp_error($resultado) ? 'error' : 'exito',
      is_wp_error($resultado) ? $resultado->get_error_message() : 'Servicio iniciado.'
    );
  }

  public static function procesar_completar_servicio() {
    $operario = self::operario_actual();
    if (!$operario) self::redirigir_con_mensaje('error', 'No encontramos tu perfil de operario.');

    $reserva_id = absint($_POST['reserva_id'] ?? 0);
    check_admin_referer('clmk_completar_'.$reserva_id, 'clmk_nonce');
    self::reserva_propia_o_falla($reserva_id, $operario);

    $resultado = CLMK_Reservas::cambiar_estado($reserva_id, CLMK_Reserva_Estados::COMPLETADA, get_current_user_id());
    self::redirigir_con_mensaje(
      is_wp_error($resultado) ? 'error' : 'exito',
      is_wp_error($resultado) ? $resultado->get_error_message() : '¡Servicio completado! Le pedimos al cliente que te califique.'
    );
  }
}
