<?php
/**
 * Construye el DTO de campos publicos de un operario. Es el UNICO lugar que
 * decide que sale al directorio, al perfil publico y (Fase 9) al endpoint
 * REST clmk/v1 -- nunca se sirve la fila de wp_clmk_operario completa ni el
 * WP_Post completo. Apellidos, numero de documento, direccion, telefono,
 * nacimiento y observaciones administrativas NUNCA pasan por aqui.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Perfil_Publico {
  /**
   * @param object $operario Fila de wp_clmk_operario (obtenida ya filtrada
   *                          por estado=aprobado/activo=1 por quien llama).
   * @return array<string,mixed>
   */
  public static function datos_publicos($operario) {
    $post = $operario->post_id ? get_post($operario->post_id) : null;
    $stats = self::stats($operario->id);

    return [
      'id' => (int) $operario->id,
      'nombre' => $post ? get_the_title($post) : '',
      'bio' => $post ? wp_kses_post($post->post_content) : '',
      'foto_url' => $post && has_post_thumbnail($post) ? get_the_post_thumbnail_url($post, 'medium') : '',
      'habilidades' => self::terminos_publicos($operario->post_id, CLMK_Taxonomias::HABILIDAD),
      'zonas' => self::terminos_publicos($operario->post_id, CLMK_Taxonomias::ZONA),
      'verificado' => !empty($operario->verificado_en),
      'calificacion_promedio' => $stats['num_calif'] > 0 ? round($stats['suma_punt'] / $stats['num_calif'], 1) : null,
      // $wpdb devuelve todas las columnas como string (no tipa numericos);
      // sin el cast, un consumidor JSON (como ControlApp) recibe "0" en vez
      // de 0 -confirmado con una respuesta real del endpoint REST.
      'num_calificaciones' => (int) $stats['num_calif'],
      'servicios_completados' => (int) $stats['completados'],
    ];
  }

  /**
   * Comentarios publicados (nunca los ocultos) para el perfil detallado. Solo
   * puntuacion+comentario+fecha; el nombre del cliente nunca se expone aqui.
   */
  public static function calificaciones_recientes($operario_id, $limite = 5) {
    $filas = CLMK_Calificaciones::listar_publicas($operario_id, $limite);
    $salida = [];
    foreach ($filas as $fila) {
      if (trim((string) $fila->comentario) === '') continue;
      $salida[] = [
        'puntuacion' => (int) $fila->puntuacion,
        'comentario' => wp_kses_post($fila->comentario),
        'fecha' => mysql2date('Y-m-d', $fila->creado_en),
      ];
    }
    return $salida;
  }

  private static function terminos_publicos($post_id, $taxonomia) {
    if (!$post_id) return [];
    $terminos = wp_get_post_terms($post_id, $taxonomia, ['fields' => 'names']);
    return is_wp_error($terminos) ? [] : array_values($terminos);
  }

  private static function stats($operario_id) {
    global $wpdb;
    $fila = $wpdb->get_row($wpdb->prepare(
      'SELECT completados, cancelados, suma_punt, num_calif FROM '.$wpdb->prefix.'clmk_operario_stats WHERE operario_id = %d',
      absint($operario_id)
    ), ARRAY_A);

    return $fila ?: ['completados' => 0, 'cancelados' => 0, 'suma_punt' => 0, 'num_calif' => 0];
  }
}
