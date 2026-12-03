<?php
/**
 * Auditoria minima del dominio: quien hizo que, sobre que entidad, cuando.
 * Se usa desde aprobacion/rechazo de operarios, cambios de estado de
 * documentos, reservas y calificaciones (fases siguientes). No reemplaza los
 * logs de WordPress/WooCommerce; es el rastro propio del marketplace, en el
 * mismo espiritu que AuditoriaService en ControlApp.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Auditoria {
  /**
   * @param string $accion   Ej: 'operario.aprobado', 'documento.rechazado'.
   * @param string $entidad  Ej: 'operario', 'documento', 'reserva'.
   * @param int|null $entidad_id
   * @param array $datos     Contexto adicional serializable (nunca PII cruda).
   */
  public static function registrar($accion, $entidad, $entidad_id = null, array $datos = []) {
    global $wpdb;
    $table = $wpdb->prefix.'clmk_log';

    $actor_id = get_current_user_id();
    $actor_rol = null;
    if ($actor_id) {
      $user = get_userdata($actor_id);
      if ($user && !empty($user->roles)) {
        $actor_rol = $user->roles[0];
      }
    }

    $wpdb->insert(
      $table,
      [
        'actor_id' => $actor_id ?: null,
        'actor_rol' => $actor_rol,
        'accion' => sanitize_key($accion),
        'entidad' => sanitize_key($entidad),
        'entidad_id' => $entidad_id !== null ? absint($entidad_id) : null,
        'datos_json' => !empty($datos) ? wp_json_encode($datos) : null,
        'ip' => sanitize_text_field($_SERVER['REMOTE_ADDR'] ?? ''),
        'creado_en' => current_time('mysql', true),
      ],
      ['%d', '%s', '%s', '%s', '%d', '%s', '%s', '%s']
    );
  }
}
