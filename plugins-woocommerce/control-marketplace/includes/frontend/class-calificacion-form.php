<?php
/**
 * [clmk_calificar]  formulario para que el cliente califique un servicio ya
 * completado. La URL de la notificacion (CLMK_Notificaciones::solicitar_calificacion)
 * apunta aqui con ?reserva_id=X -crea una pagina de WordPress con este
 * shortcode en la URL que uses en esa notificacion (por defecto
 * home_url('/calificar-operario/'), ajustable con el filtro
 * 'clmk_url_calificar').
 *
 * Requiere sesion iniciada: CLMK_Calificaciones::crear() ya revalida
 * propiedad y estado por su cuenta, pero pedir login aqui evita construir un
 * segundo mecanismo de identificacion (token en URL, etc.) solo para esto.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Calificacion_Form {
  const NONCE = 'clmk_calificar';

  public static function init() {
    add_shortcode('clmk_calificar', [__CLASS__, 'shortcode']);
    add_action('admin_post_clmk_crear_calificacion', [__CLASS__, 'procesar']);
  }

  public static function shortcode() {
    ob_start();

    $reserva_id = absint($_GET['reserva_id'] ?? 0);
    if (!$reserva_id) {
      echo '<p>No encontramos el servicio que quieres calificar.</p>';
      return ob_get_clean();
    }

    if (!is_user_logged_in()) {
      echo '<p>Inicia sesión con la cuenta que usaste para pedir el servicio.</p>';
      wp_login_form(['redirect' => add_query_arg('reserva_id', $reserva_id)]);
      return ob_get_clean();
    }

    $mensaje = self::leer_mensaje();
    if ($mensaje) {
      printf('<p>%s</p>', esc_html($mensaje['texto']));
      if ($mensaje['tipo'] === 'exito') return ob_get_clean();
    }

    $reserva = CLMK_Reservas::obtener($reserva_id);
    if (!$reserva || (int) $reserva->customer_id !== get_current_user_id()) {
      echo '<p>No encontramos ese servicio en tu cuenta.</p>';
      return ob_get_clean();
    }
    if ($reserva->estado !== CLMK_Reserva_Estados::COMPLETADA) {
      echo '<p>Este servicio todavía no está marcado como completado.</p>';
      return ob_get_clean();
    }
    if (CLMK_Calificaciones::obtener_por_reserva($reserva_id)) {
      echo '<p>Ya calificaste este servicio. ¡Gracias!</p>';
      return ob_get_clean();
    }

    self::render_formulario($reserva);
    return ob_get_clean();
  }

  private static function render_formulario($reserva) {
    $operario = CLMK_Operario_Repo::obtener($reserva->operario_id);
    $nombre_operario = $operario ? $operario->nombres : 'tu operario';

    ?>
    <form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>">
      <input type="hidden" name="action" value="clmk_crear_calificacion">
      <input type="hidden" name="reserva_id" value="<?php echo esc_attr($reserva->id); ?>">
      <?php wp_nonce_field(self::NONCE.'_'.$reserva->id, 'clmk_nonce'); ?>

      <h3>Califica a <?php echo esc_html($nombre_operario); ?></h3>

      <?php foreach (self::campos_calificacion() as $campo => $etiqueta): ?>
        <p>
          <span><?php echo esc_html($etiqueta); ?></span><br>
          <?php for ($estrella = 1; $estrella <= 5; $estrella++): ?>
            <label style="margin-right:6px;">
              <input type="radio" name="<?php echo esc_attr($campo); ?>" value="<?php echo $estrella; ?>" <?php echo ($campo === 'puntuacion' && $estrella === 5) ? 'checked' : ''; ?>>
              <?php echo $estrella; ?>
            </label>
          <?php endfor; ?>
        </p>
      <?php endforeach; ?>

      <p><label>Comentario (opcional)<br>
        <textarea name="comentario" rows="4" style="width:100%;max-width:500px;" maxlength="1000"></textarea>
      </label></p>

      <p><button type="submit" class="button button-primary">Enviar calificación</button></p>
    </form>
    <?php
  }

  private static function campos_calificacion() {
    return [
      'puntuacion' => 'Calificación general (obligatoria)',
      'puntualidad' => 'Puntualidad',
      'calidad' => 'Calidad del trabajo',
      'atencion' => 'Atención',
      'presentacion' => 'Presentación',
    ];
  }

  public static function procesar() {
    if (!is_user_logged_in()) {
      self::redirigir_con_mensaje(0, 'error', 'Debes iniciar sesión para calificar.');
    }

    $reserva_id = absint($_POST['reserva_id'] ?? 0);
    if (!isset($_POST['clmk_nonce']) || !wp_verify_nonce($_POST['clmk_nonce'], self::NONCE.'_'.$reserva_id)) {
      self::redirigir_con_mensaje($reserva_id, 'error', 'No fue posible validar tu solicitud. Intenta de nuevo.');
    }

    $datos = [];
    foreach (array_keys(self::campos_calificacion()) as $campo) {
      $datos[$campo] = absint($_POST[$campo] ?? 0);
    }
    $datos['comentario'] = sanitize_textarea_field($_POST['comentario'] ?? '');

    $resultado = CLMK_Calificaciones::crear($reserva_id, get_current_user_id(), $datos);

    if (is_wp_error($resultado)) {
      self::redirigir_con_mensaje($reserva_id, 'error', $resultado->get_error_message());
    }

    self::redirigir_con_mensaje($reserva_id, 'exito', '¡Gracias por calificar! Tu opinión ayuda a otros clientes.');
  }

  private static function redirigir_con_mensaje($reserva_id, $tipo, $texto) {
    $token = wp_generate_password(20, false, false);
    set_transient('clmk_msg_'.$token, ['tipo' => $tipo, 'texto' => $texto], 60);
    $url = apply_filters('clmk_url_calificar', home_url('/calificar-operario/'));
    wp_safe_redirect(add_query_arg(['reserva_id' => $reserva_id, 'clmk_msg' => $token], $url));
    exit;
  }

  private static function leer_mensaje() {
    $token = isset($_GET['clmk_msg']) ? sanitize_text_field(wp_unslash($_GET['clmk_msg'])) : '';
    if ($token === '') return null;
    $mensaje = get_transient('clmk_msg_'.$token);
    if ($mensaje) delete_transient('clmk_msg_'.$token);
    return $mensaje ?: null;
  }
}
