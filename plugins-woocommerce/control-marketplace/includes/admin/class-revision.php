<?php
/**
 * Panel administrativo de revision de operarios: listado filtrable y pantalla
 * de detalle con las acciones de aprobar/rechazar/pedir documentos/
 * suspender/reactivar/bloquear.
 *
 * A diferencia del patron de "control_registro_conjuntos/code.php" (R4 del diagnostico):
 *  - las acciones van por POST, nunca por GET;
 *  - el nonce esta vinculado al operario_id (wp_nonce_field('clmk_cambiar_estado_'.$id)),
 *    no es un unico nonce compartido reutilizable entre operarios distintos;
 *  - la transicion se revalida siempre en CLMK_Operario_Repo::cambiar_estado()
 *    contra CLMK_Estados -el valor que llega por POST nunca se escribe tal
 *    cual, aunque alguien manipule el campo oculto.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Revision {
  const SLUG_LISTA = 'clmk-solicitudes';
  const SLUG_DETALLE = 'clmk-revisar-operario';

  public static function init() {
    add_action('admin_menu', [__CLASS__, 'menu']);
    add_action('admin_post_clmk_cambiar_estado', [__CLASS__, 'procesar_cambio_estado']);
    add_action('admin_post_clmk_ver_documento', [__CLASS__, 'servir_documento']);
    add_action('admin_post_clmk_guardar_disponibilidad', [__CLASS__, 'procesar_guardar_disponibilidad']);
    add_action('admin_post_clmk_crear_bloqueo', [__CLASS__, 'procesar_crear_bloqueo']);
    add_action('admin_post_clmk_eliminar_bloqueo', [__CLASS__, 'procesar_eliminar_bloqueo']);
    // El CPT clmk_operario tiene show_ui=true (necesario para que sus
    // pantallas de termino -habilidades/zonas- cuelguen del menu de Control
    // SAS), lo que crea sin querer un segundo camino nativo de WordPress
    // hacia "Editar operario": una pantalla generica que no muestra nada
    // util (los datos reales viven en wp_clmk_operario, no en post meta).
    // En vez de duplicar la logica de detalle en un modal aparte, se
    // redirige ese camino nativo a la MISMA pantalla rica de revision.
    add_action('load-post.php', [__CLASS__, 'redirigir_editor_nativo']);
  }

  public static function redirigir_editor_nativo() {
    $post_id = absint($_GET['post'] ?? 0);
    if (!$post_id || get_post_type($post_id) !== CLMK_CPT::TYPE) return;
    if (!current_user_can(CLMK_Roles::CAP_REVIEW)) return;

    $operario = CLMK_Operario_Repo::obtener_por_post_id($post_id);
    if (!$operario) return;

    wp_safe_redirect(add_query_arg(['page' => self::SLUG_DETALLE, 'operario_id' => $operario->id], admin_url('admin.php')));
    exit;
  }

  public static function menu() {
    $pendientes = CLMK_Operario_Repo::contar_pendientes();
    $etiqueta_menu = 'Operarios';
    if ($pendientes > 0) {
      $mostrar = $pendientes > 9 ? '+9' : (string) $pendientes;
      $etiqueta_menu .= sprintf(
        ' <span class="update-plugins count-%1$d" title="%2$s"><span class="plugin-count">%3$s</span></span>',
        $pendientes,
        esc_attr($pendientes.' solicitud(es) pendiente(s) de revisión'),
        esc_html($mostrar)
      );
    }

    // Submenu de CONTROL_SAS_MENU_SLUG (definido en control-marketplace.php)
    // en vez de un top-level propio -asi todos los plugins de Control SAS
    // quedan agrupados bajo un solo item del menu de wp-admin.
    add_submenu_page(
      CONTROL_SAS_MENU_SLUG,
      'Solicitudes de operarios',
      $etiqueta_menu,
      CLMK_Roles::CAP_REVIEW,
      self::SLUG_LISTA,
      [__CLASS__, 'pagina_lista']
    );
    // Sin submenu visible: se llega desde el enlace "Revisar" del listado.
    add_submenu_page(
      null,
      'Revisar operario',
      'Revisar operario',
      CLMK_Roles::CAP_REVIEW,
      self::SLUG_DETALLE,
      [__CLASS__, 'pagina_detalle']
    );
  }

  private static function set_mensaje($tipo, $texto) {
    set_transient('clmk_admin_msg_'.get_current_user_id(), ['tipo' => $tipo, 'texto' => $texto], 60);
  }

  private static function render_mensaje() {
    $key = 'clmk_admin_msg_'.get_current_user_id();
    $mensaje = get_transient($key);
    if (!$mensaje) return;
    delete_transient($key);
    $clase = $mensaje['tipo'] === 'exito' ? 'notice-success' : 'notice-error';
    printf('<div class="notice %s"><p>%s</p></div>', esc_attr($clase), esc_html($mensaje['texto']));
  }

  /* -----------------------------------------------------------------------
   * Listado
   * --------------------------------------------------------------------- */

  public static function pagina_lista() {
    if (!current_user_can(CLMK_Roles::CAP_REVIEW)) wp_die('No tienes permiso para ver esta página.');

    $estado_filtro = isset($_GET['estado']) ? sanitize_key($_GET['estado']) : '';
    $busqueda = isset($_GET['s']) ? sanitize_text_field(wp_unslash($_GET['s'])) : '';
    $pagina = max(1, absint($_GET['paged'] ?? 1));
    $por_pagina = 20;

    $filtros = array_filter(['estado' => $estado_filtro, 'busqueda' => $busqueda]);
    $operarios = CLMK_Operario_Repo::listar($filtros, $pagina, $por_pagina);
    $total = CLMK_Operario_Repo::contar($filtros);
    $total_paginas = (int) ceil($total / $por_pagina);

    echo '<div class="wrap"><h1>Solicitudes de operarios</h1>';
    self::render_mensaje();

    echo '<form method="get" style="margin:12px 0;">';
    echo '<input type="hidden" name="page" value="'.esc_attr(self::SLUG_LISTA).'">';
    echo '<select name="estado"><option value="">Todos los estados</option>';
    foreach (CLMK_Estados::todos() as $estado) {
      printf(
        '<option value="%s" %s>%s</option>',
        esc_attr($estado),
        selected($estado_filtro, $estado, false),
        esc_html(CLMK_Estados::etiqueta($estado))
      );
    }
    echo '</select> ';
    printf('<input type="search" name="s" value="%s" placeholder="Buscar por nombre">', esc_attr($busqueda));
    echo ' <button type="submit" class="button">Filtrar</button>';
    echo '</form>';

    echo '<table class="widefat striped"><thead><tr>';
    echo '<th>Nombre</th><th>Estado</th><th>Registrado</th><th></th>';
    echo '</tr></thead><tbody>';

    if (empty($operarios)) {
      echo '<tr><td colspan="4">No hay solicitudes con estos filtros.</td></tr>';
    }
    foreach ($operarios as $operario) {
      $url_detalle = add_query_arg(
        ['page' => self::SLUG_DETALLE, 'operario_id' => $operario->id],
        admin_url('admin.php')
      );
      printf(
        '<tr><td>%s %s</td><td>%s</td><td>%s</td><td><a class="button button-small" href="%s">Revisar</a></td></tr>',
        esc_html($operario->nombres),
        esc_html($operario->apellidos),
        esc_html(CLMK_Estados::etiqueta($operario->estado)),
        esc_html(mysql2date('Y-m-d H:i', $operario->creado_en)),
        esc_url($url_detalle)
      );
    }
    echo '</tbody></table>';

    if ($total_paginas > 1) {
      echo '<div style="margin-top:12px;">';
      for ($p = 1; $p <= $total_paginas; $p++) {
        $url = add_query_arg(array_filter(['page' => self::SLUG_LISTA, 'estado' => $estado_filtro, 's' => $busqueda, 'paged' => $p]), admin_url('admin.php'));
        $estilo = $p === $pagina ? 'font-weight:bold;' : '';
        printf('<a style="margin-right:8px;%s" href="%s">%d</a>', esc_attr($estilo), esc_url($url), $p);
      }
      echo '</div>';
    }

    echo '</div>';
  }

  /* -----------------------------------------------------------------------
   * Detalle + acciones
   * --------------------------------------------------------------------- */

  public static function pagina_detalle() {
    if (!current_user_can(CLMK_Roles::CAP_REVIEW)) wp_die('No tienes permiso para ver esta página.');

    $operario_id = absint($_GET['operario_id'] ?? 0);
    $operario = CLMK_Operario_Repo::obtener($operario_id);
    if (!$operario) {
      echo '<div class="wrap"><h1>Operario no encontrado</h1></div>';
      return;
    }

    echo '<div class="wrap"><h1>'.esc_html($operario->nombres.' '.$operario->apellidos).'</h1>';
    self::render_mensaje();

    echo '<h2>Datos personales</h2><table class="widefat"><tbody>';
    self::fila('Estado', CLMK_Estados::etiqueta($operario->estado));
    self::fila('Tipo de documento', $operario->tipo_doc);
    self::fila('Número de documento', CLMK_Crypto::desencriptar($operario->num_doc_cifrado));
    self::fila('Fecha de nacimiento', $operario->nacimiento);
    self::fila('Teléfono', $operario->telefono);
    self::fila('Dirección / zona', $operario->direccion);
    self::fila('Registrado', mysql2date('Y-m-d H:i', $operario->creado_en));
    if ($operario->observaciones_admin) {
      self::fila('Observaciones previas', $operario->observaciones_admin);
    }
    echo '</tbody></table>';

    if ($operario->post_id) {
      $habilidades = wp_get_post_terms($operario->post_id, CLMK_Taxonomias::HABILIDAD, ['fields' => 'names']);
      $zonas = wp_get_post_terms($operario->post_id, CLMK_Taxonomias::ZONA, ['fields' => 'names']);
      echo '<h2>Habilidades y cobertura</h2><table class="widefat"><tbody>';
      self::fila('Habilidades', empty($habilidades) ? '—' : implode(', ', $habilidades));
      self::fila('Zonas', empty($zonas) ? '—' : implode(', ', $zonas));
      echo '</tbody></table>';
    }

    echo '<h2>Documentos</h2><table class="widefat"><thead><tr><th>Tipo</th><th>Archivo</th><th>Tamaño</th><th></th></tr></thead><tbody>';
    $documentos = CLMK_Documentos::listar_por_operario($operario->id);
    if (empty($documentos)) {
      echo '<tr><td colspan="4">Sin documentos cargados.</td></tr>';
    }
    foreach ($documentos as $documento) {
      $url_ver = wp_nonce_url(
        add_query_arg(
          ['action' => 'clmk_ver_documento', 'documento_id' => $documento->id],
          admin_url('admin-post.php')
        ),
        'clmk_ver_documento_'.$documento->id
      );
      printf(
        '<tr><td>%s</td><td>%s</td><td>%s KB</td><td><a class="button button-small" href="%s" target="_blank" rel="noopener">Ver</a></td></tr>',
        esc_html($documento->tipo),
        esc_html($documento->nombre_original),
        esc_html(round($documento->tamano / 1024)),
        esc_url($url_ver)
      );
    }
    echo '</tbody></table>';

    self::render_disponibilidad($operario);
    self::render_bloqueos($operario);
    self::render_acciones($operario);

    echo '</div>';
  }

  /* -----------------------------------------------------------------------
   * Disponibilidad semanal y bloqueos (motor: CLMK_Disponibilidad, Fase 4).
   * Esta es la pantalla de administrador; Fase 6 añade el mismo control en
   * el panel propio del operario sin tocar el motor.
   * --------------------------------------------------------------------- */

  private static function render_disponibilidad($operario) {
    $dias = [1 => 'Lunes', 2 => 'Martes', 3 => 'Miércoles', 4 => 'Jueves', 5 => 'Viernes', 6 => 'Sábado', 7 => 'Domingo'];
    $actuales = CLMK_Disponibilidad::listar_semana($operario->id);
    $por_dia = [];
    foreach ($actuales as $ventana) {
      $por_dia[(int) $ventana->dia_semana][] = $ventana;
    }

    echo '<h2>Disponibilidad semanal</h2>';
    echo '<form method="post" action="'.esc_url(admin_url('admin-post.php')).'">';
    echo '<input type="hidden" name="action" value="clmk_guardar_disponibilidad">';
    echo '<input type="hidden" name="operario_id" value="'.esc_attr($operario->id).'">';
    wp_nonce_field('clmk_disponibilidad_'.$operario->id, 'clmk_nonce');
    echo '<table class="widefat"><thead><tr><th>Día</th><th>Habilitado</th><th>Desde</th><th>Hasta</th></tr></thead><tbody>';
    foreach ($dias as $numero => $nombre) {
      $ventana = $por_dia[$numero][0] ?? null;
      printf(
        '<tr><td>%s</td><td><input type="checkbox" name="dia[%d]" value="1" %s></td>'
        .'<td><input type="time" name="inicio[%d]" value="%s"></td>'
        .'<td><input type="time" name="fin[%d]" value="%s"></td></tr>',
        esc_html($nombre),
        $numero,
        checked((bool) $ventana, true, false),
        $numero,
        esc_attr($ventana ? substr($ventana->hora_inicio, 0, 5) : ''),
        $numero,
        esc_attr($ventana ? substr($ventana->hora_fin, 0, 5) : '')
      );
    }
    echo '</tbody></table>';
    echo '<p><button type="submit" class="button button-primary">Guardar disponibilidad</button></p>';
    echo '</form>';
  }

  public static function procesar_guardar_disponibilidad() {
    if (!current_user_can(CLMK_Roles::CAP_REVIEW)) wp_die('No tienes permiso para realizar esta acción.');

    $operario_id = absint($_POST['operario_id'] ?? 0);
    check_admin_referer('clmk_disponibilidad_'.$operario_id, 'clmk_nonce');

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

    CLMK_Disponibilidad::establecer_semana($operario_id, $ventanas);
    self::set_mensaje('exito', 'Disponibilidad actualizada.');
    wp_safe_redirect(add_query_arg(['page' => self::SLUG_DETALLE, 'operario_id' => $operario_id], admin_url('admin.php')));
    exit;
  }

  private static function render_bloqueos($operario) {
    $bloqueos = CLMK_Disponibilidad::listar_bloqueos($operario->id, false);

    echo '<h2>Bloqueos</h2>';
    echo '<table class="widefat"><thead><tr><th>Desde</th><th>Hasta</th><th>Motivo</th><th></th></tr></thead><tbody>';
    if (empty($bloqueos)) {
      echo '<tr><td colspan="4">Sin bloqueos registrados.</td></tr>';
    }
    foreach ($bloqueos as $bloqueo) {
      $url_eliminar = wp_nonce_url(
        add_query_arg(
          ['action' => 'clmk_eliminar_bloqueo', 'bloqueo_id' => $bloqueo->id, 'operario_id' => $operario->id],
          admin_url('admin-post.php')
        ),
        'clmk_eliminar_bloqueo_'.$bloqueo->id
      );
      printf(
        '<tr><td>%s</td><td>%s</td><td>%s</td><td><a class="button button-small" href="%s" onclick="return confirm(\'¿Eliminar este bloqueo?\');">Eliminar</a></td></tr>',
        esc_html(mysql2date('Y-m-d H:i', $bloqueo->fecha_inicio)),
        esc_html(mysql2date('Y-m-d H:i', $bloqueo->fecha_fin)),
        esc_html($bloqueo->motivo),
        esc_url($url_eliminar)
      );
    }
    echo '</tbody></table>';

    echo '<form method="post" action="'.esc_url(admin_url('admin-post.php')).'" style="margin-top:10px;">';
    echo '<input type="hidden" name="action" value="clmk_crear_bloqueo">';
    echo '<input type="hidden" name="operario_id" value="'.esc_attr($operario->id).'">';
    wp_nonce_field('clmk_crear_bloqueo_'.$operario->id, 'clmk_nonce');
    echo '<p>';
    echo '<label>Desde <input type="datetime-local" name="fecha_inicio" required></label> ';
    echo '<label>Hasta <input type="datetime-local" name="fecha_fin" required></label> ';
    echo '<label>Motivo <input type="text" name="motivo" maxlength="255"></label> ';
    echo '<button type="submit" class="button">Agregar bloqueo</button>';
    echo '</p></form>';
  }

  public static function procesar_crear_bloqueo() {
    if (!current_user_can(CLMK_Roles::CAP_REVIEW)) wp_die('No tienes permiso para realizar esta acción.');

    $operario_id = absint($_POST['operario_id'] ?? 0);
    check_admin_referer('clmk_crear_bloqueo_'.$operario_id, 'clmk_nonce');

    $resultado = CLMK_Disponibilidad::crear_bloqueo(
      $operario_id,
      sanitize_text_field($_POST['fecha_inicio'] ?? ''),
      sanitize_text_field($_POST['fecha_fin'] ?? ''),
      sanitize_text_field($_POST['motivo'] ?? '')
    );

    self::set_mensaje(is_wp_error($resultado) ? 'error' : 'exito', is_wp_error($resultado) ? $resultado->get_error_message() : 'Bloqueo creado.');
    wp_safe_redirect(add_query_arg(['page' => self::SLUG_DETALLE, 'operario_id' => $operario_id], admin_url('admin.php')));
    exit;
  }

  public static function procesar_eliminar_bloqueo() {
    if (!current_user_can(CLMK_Roles::CAP_REVIEW)) wp_die('No tienes permiso para realizar esta acción.');

    $bloqueo_id = absint($_GET['bloqueo_id'] ?? 0);
    $operario_id = absint($_GET['operario_id'] ?? 0);
    check_admin_referer('clmk_eliminar_bloqueo_'.$bloqueo_id);

    CLMK_Disponibilidad::eliminar_bloqueo($bloqueo_id, $operario_id);
    self::set_mensaje('exito', 'Bloqueo eliminado.');
    wp_safe_redirect(add_query_arg(['page' => self::SLUG_DETALLE, 'operario_id' => $operario_id], admin_url('admin.php')));
    exit;
  }

  private static function fila($etiqueta, $valor) {
    printf('<tr><th style="width:220px;">%s</th><td>%s</td></tr>', esc_html($etiqueta), esc_html((string) $valor));
  }

  private static function render_acciones($operario) {
    $estado_actual = $operario->estado;
    $siguientes = array_filter(
      CLMK_Estados::todos(),
      function ($estado) use ($estado_actual) {
        return $estado !== $estado_actual && CLMK_Estados::transicion_permitida($estado_actual, $estado);
      }
    );
    if (empty($siguientes)) return;

    echo '<h2>Acciones</h2>';
    echo '<form method="post" action="'.esc_url(admin_url('admin-post.php')).'">';
    echo '<input type="hidden" name="action" value="clmk_cambiar_estado">';
    echo '<input type="hidden" name="operario_id" value="'.esc_attr($operario->id).'">';
    wp_nonce_field('clmk_cambiar_estado_'.$operario->id, 'clmk_nonce');
    echo '<p><label>Observaciones (se envían al operario)<br>';
    echo '<textarea name="observaciones" rows="3" style="width:100%;max-width:600px;"></textarea></label></p>';
    echo '<p>';
    foreach ($siguientes as $estado) {
      printf(
        '<button type="submit" name="nuevo_estado" value="%s" class="button" style="margin-right:8px;">%s</button>',
        esc_attr($estado),
        esc_html(CLMK_Estados::etiqueta($estado))
      );
    }
    echo '</p></form>';
  }

  public static function procesar_cambio_estado() {
    if (!current_user_can(CLMK_Roles::CAP_REVIEW)) wp_die('No tienes permiso para realizar esta acción.');

    $operario_id = absint($_POST['operario_id'] ?? 0);
    check_admin_referer('clmk_cambiar_estado_'.$operario_id, 'clmk_nonce');

    $nuevo_estado = sanitize_key($_POST['nuevo_estado'] ?? '');
    $observaciones = sanitize_textarea_field($_POST['observaciones'] ?? '');

    $resultado = CLMK_Operario_Repo::cambiar_estado($operario_id, $nuevo_estado, get_current_user_id(), $observaciones);

    $url = add_query_arg(['page' => self::SLUG_DETALLE, 'operario_id' => $operario_id], admin_url('admin.php'));
    if (is_wp_error($resultado)) {
      self::set_mensaje('error', $resultado->get_error_message());
    } else {
      self::set_mensaje('exito', 'Estado actualizado.');
    }
    wp_safe_redirect($url);
    exit;
  }

  /**
   * Unico lector de documentos privados en Fase 2 -equivalente en admin al
   * endpoint REST de Fase 9 (GET /clmk/v1/operarios/{id}/documentos): exige
   * capability, valida el nonce por documento y hace streaming controlado en
   * vez de servir una URL publica.
   */
  public static function servir_documento() {
    if (!current_user_can(CLMK_Roles::CAP_REVIEW)) wp_die('No tienes permiso para ver este documento.');

    $documento_id = absint($_GET['documento_id'] ?? 0);
    check_admin_referer('clmk_ver_documento_'.$documento_id);

    $documento = CLMK_Documentos::obtener($documento_id);
    if (!$documento) wp_die('Documento no encontrado.', '', ['response' => 404]);

    CLMK_Documentos::stream_archivo($documento);
  }
}
