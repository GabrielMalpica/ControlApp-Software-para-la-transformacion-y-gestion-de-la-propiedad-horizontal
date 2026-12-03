<?php
/**
 * Moderacion de calificaciones: listado + ocultar/mostrar. Reactiva, no
 * previa -ver el docblock de CLMK_Calificaciones para el porque.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Moderacion {
  const SLUG = 'clmk-calificaciones';

  public static function init() {
    add_action('admin_menu', [__CLASS__, 'menu']);
    add_action('admin_post_clmk_cambiar_visibilidad_calificacion', [__CLASS__, 'procesar_cambiar_visibilidad']);
  }

  public static function menu() {
    // WordPress solo soporta un nivel de anidacion (top-level + submenus):
    // esto va bajo CONTROL_SAS_MENU_SLUG directamente, como hermano de
    // "Operarios" (CLMK_Revision::SLUG_LISTA), no anidado bajo el.
    add_submenu_page(
      CONTROL_SAS_MENU_SLUG,
      'Calificaciones',
      'Calificaciones',
      CLMK_Roles::CAP_REVIEW,
      self::SLUG,
      [__CLASS__, 'pagina']
    );
  }

  public static function pagina() {
    if (!current_user_can(CLMK_Roles::CAP_REVIEW)) wp_die('No tienes permiso para ver esta página.');

    echo '<div class="wrap"><h1>Calificaciones</h1>';

    $pagina = max(1, absint($_GET['paged'] ?? 1));
    $calificaciones = CLMK_Calificaciones::listar_todas($pagina, 30);

    echo '<table class="widefat striped"><thead><tr>';
    echo '<th>Fecha</th><th>Operario</th><th>Puntuación</th><th>Comentario</th><th>Estado</th><th></th>';
    echo '</tr></thead><tbody>';

    if (empty($calificaciones)) {
      echo '<tr><td colspan="6">Sin calificaciones todavía.</td></tr>';
    }

    foreach ($calificaciones as $calificacion) {
      $operario = CLMK_Operario_Repo::obtener($calificacion->operario_id);
      $nombre_operario = $operario ? ($operario->nombres.' '.$operario->apellidos) : ('#'.$calificacion->operario_id);
      $nuevo_estado = $calificacion->estado === CLMK_Calificaciones::PUBLICADA ? CLMK_Calificaciones::OCULTA : CLMK_Calificaciones::PUBLICADA;
      $etiqueta_boton = $nuevo_estado === CLMK_Calificaciones::OCULTA ? 'Ocultar' : 'Publicar';

      $url_accion = wp_nonce_url(
        add_query_arg(
          ['action' => 'clmk_cambiar_visibilidad_calificacion', 'calificacion_id' => $calificacion->id, 'nuevo_estado' => $nuevo_estado],
          admin_url('admin-post.php')
        ),
        'clmk_calificacion_'.$calificacion->id
      );

      printf(
        '<tr><td>%s</td><td>%s</td><td>%d ⭐</td><td>%s</td><td>%s</td><td><a class="button button-small" href="%s">%s</a></td></tr>',
        esc_html(mysql2date('Y-m-d', $calificacion->creado_en)),
        esc_html($nombre_operario),
        (int) $calificacion->puntuacion,
        esc_html(wp_trim_words($calificacion->comentario, 20)),
        esc_html($calificacion->estado === CLMK_Calificaciones::PUBLICADA ? 'Publicada' : 'Oculta'),
        esc_url($url_accion),
        esc_html($etiqueta_boton)
      );
    }

    echo '</tbody></table></div>';
  }

  public static function procesar_cambiar_visibilidad() {
    if (!current_user_can(CLMK_Roles::CAP_REVIEW)) wp_die('No tienes permiso para realizar esta acción.');

    $calificacion_id = absint($_GET['calificacion_id'] ?? 0);
    check_admin_referer('clmk_calificacion_'.$calificacion_id);

    $nuevo_estado = sanitize_key($_GET['nuevo_estado'] ?? '');
    CLMK_Calificaciones::cambiar_visibilidad($calificacion_id, $nuevo_estado, get_current_user_id());

    wp_safe_redirect(add_query_arg('page', self::SLUG, admin_url('admin.php')));
    exit;
  }
}
