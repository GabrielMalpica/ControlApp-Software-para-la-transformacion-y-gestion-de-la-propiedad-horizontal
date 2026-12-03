<?php
/**
 * Asignacion interna de operarios. Desde que el cliente ya no elige operario
 * (ver CLMK_Selector), todo servicio llega como reserva SIN operario y el
 * equipo lo asigna aqui:
 *  - recuadro "Operario del servicio" en la pantalla del pedido (clasica y
 *    HPOS): se elige el operario y se guarda con el boton "Actualizar" del
 *    propio pedido -un formulario anidado no es posible dentro del de
 *    WooCommerce-;
 *  - Control SAS > Servicios por asignar: reservas activas sin operario, con
 *    enlace directo a cada pedido.
 * La regla de negocio (estado, lock, disponibilidad, nota en el pedido,
 * correo al operario) vive en CLMK_Reservas::asignar_operario(); aqui solo
 * se arma la interfaz y se valida que la reserva sea del pedido que se guarda.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Asignacion {
  const SLUG_LISTA = 'clmk-por-asignar';
  const CAP = 'manage_woocommerce';

  public static function init() {
    add_action('add_meta_boxes', [__CLASS__, 'registrar_metabox'], 30);
    // Despues de que WooCommerce guarda items (10), datos (40) y acciones (50).
    add_action('woocommerce_process_shop_order_meta', [__CLASS__, 'guardar'], 60, 2);
    add_action('admin_menu', [__CLASS__, 'menu'], 20);
    add_action('admin_notices', [__CLASS__, 'render_mensaje']);
  }

  /* -----------------------------------------------------------------------
   * Recuadro en el pedido
   * --------------------------------------------------------------------- */

  public static function registrar_metabox() {
    if (!current_user_can(self::CAP)) return;
    $pantallas = ['shop_order'];
    if (function_exists('wc_get_page_screen_id')) $pantallas[] = wc_get_page_screen_id('shop-order');
    foreach (array_unique(array_filter($pantallas)) as $pantalla) {
      add_meta_box('clmk-asignacion', 'Operario del servicio', [__CLASS__, 'render_metabox'], $pantalla, 'side', 'high');
    }
  }

  public static function render_metabox($objeto) {
    $order = $objeto instanceof WC_Order ? $objeto : wc_get_order(isset($objeto->ID) ? $objeto->ID : 0);
    if (!$order) return;

    $reservas = CLMK_Reservas::listar_por_pedido($order->get_id());
    if (empty($reservas)) {
      echo '<p style="margin:0;">Este pedido no tiene servicios con fecha.</p>';
      return;
    }

    wp_nonce_field('clmk_asignar_'.$order->get_id(), 'clmk_asignar_nonce');
    foreach ($reservas as $i => $reserva) {
      if ($i > 0) echo '<hr style="margin:12px 0;">';
      self::render_reserva($reserva);
    }
    echo '<p class="description" style="margin-top:10px;">Elige el operario y guarda con <strong>Actualizar</strong>. '
      .'Se le avisa por correo y el servicio aparece en su panel.</p>';
  }

  private static function render_reserva($reserva) {
    $producto = wc_get_product($reserva->product_id);
    $nombre = $producto ? $producto->get_name() : ('Servicio #'.$reserva->product_id);
    $franja = ($reserva->hora_inicio && $reserva->hora_fin)
      ? ' · '.substr($reserva->hora_inicio, 0, 5).'–'.substr($reserva->hora_fin, 0, 5)
      : '';

    echo '<p style="margin:0 0 4px;"><strong>'.esc_html($nombre).'</strong></p>';
    echo '<p style="margin:0 0 8px;color:#555;">'.esc_html($reserva->fecha.$franja.' · '.CLMK_Reserva_Estados::etiqueta($reserva->estado)).'</p>';

    $actual = $reserva->operario_id ? CLMK_Operario_Repo::obtener($reserva->operario_id) : null;
    // Si el operario no lo marco desde su panel, el equipo puede dar el
    // servicio por prestado (dispara, por ejemplo, el cobro del saldo).
    $terminable = in_array($reserva->estado, [CLMK_Reserva_Estados::CONFIRMADA, CLMK_Reserva_Estados::EN_CURSO], true);
    if (!in_array($reserva->estado, [CLMK_Reserva_Estados::PENDIENTE, CLMK_Reserva_Estados::CONFIRMADA], true)) {
      echo '<p style="margin:0;">Operario: <strong>'.esc_html($actual ? self::nombre($actual) : 'Sin asignar').'</strong></p>';
      if ($terminable) self::render_terminar($reserva);
      return;
    }

    if (!$actual) {
      echo '<p style="margin:0 0 8px;color:#b32d2e;font-weight:600;">Sin operario asignado</p>';
    }

    $grupos = self::opciones($reserva);
    $listados = [];
    foreach ($grupos as $operarios) {
      foreach ($operarios as $operario) $listados[(int) $operario->id] = true;
    }

    $campo = 'clmk_asignar['.(int) $reserva->id.']';
    echo '<select name="'.esc_attr($campo).'" style="width:100%;">';
    echo '<option value="0">— Sin asignar —</option>';
    // Si el operario actual ya no esta aprobado/activo no sale en los grupos;
    // se muestra igual para que guardar el pedido por otro motivo no lo quite.
    if ($actual && !isset($listados[(int) $actual->id])) {
      printf('<option value="%d" selected>%s (actual)</option>', (int) $actual->id, esc_html(self::nombre($actual)));
    }
    foreach ($grupos as $grupo => $operarios) {
      if (empty($operarios)) continue;
      echo '<optgroup label="'.esc_attr($grupo).'">';
      foreach ($operarios as $operario) {
        printf(
          '<option value="%d"%s>%s</option>',
          (int) $operario->id,
          selected((int) $reserva->operario_id, (int) $operario->id, false),
          esc_html(self::nombre($operario))
        );
      }
      echo '</optgroup>';
    }
    echo '</select>';
    printf(
      '<label style="display:block;margin-top:6px;"><input type="checkbox" name="clmk_forzar[%d]" value="1"> Asignar aunque no figure disponible</label>',
      (int) $reserva->id
    );
    if ($terminable) self::render_terminar($reserva);
  }

  private static function render_terminar($reserva) {
    printf(
      '<label style="display:block;margin-top:8px;"><input type="checkbox" name="clmk_terminar[%d]" value="1"> '
        .'Marcar el servicio como terminado</label>',
      (int) $reserva->id
    );
  }

  /** Confirmada -> en curso -> completada, con la misma validacion de siempre. */
  private static function terminar_reservas($order_id) {
    if (empty($_POST['clmk_terminar']) || !is_array($_POST['clmk_terminar'])) return [0, []];
    $terminadas = 0;
    $errores = [];
    $motivo = sprintf('Marcado como terminado desde el pedido por %s', wp_get_current_user()->display_name);
    foreach (array_keys($_POST['clmk_terminar']) as $reserva_id) {
      $reserva = CLMK_Reservas::obtener(absint($reserva_id));
      // El id llega del formulario: solo se aceptan reservas de ESTE pedido.
      if (!$reserva || (int) $reserva->order_id !== absint($order_id)) continue;
      if ($reserva->estado === CLMK_Reserva_Estados::CONFIRMADA) {
        $paso = CLMK_Reservas::cambiar_estado($reserva->id, CLMK_Reserva_Estados::EN_CURSO, get_current_user_id(), $motivo);
        if (is_wp_error($paso)) { $errores[] = $paso->get_error_message(); continue; }
      }
      $resultado = CLMK_Reservas::cambiar_estado($reserva->id, CLMK_Reserva_Estados::COMPLETADA, get_current_user_id(), $motivo);
      if (is_wp_error($resultado)) {
        $errores[] = $resultado->get_error_message();
      } else {
        $terminadas++;
      }
    }
    return [$terminadas, $errores];
  }

  /**
   * Operarios aprobados y activos agrupados para el selector interno. Tres
   * grupos para que el equipo vea primero a quien realmente le sirve:
   * habilidad del servicio + libre en ese turno, luego libres sin esa
   * habilidad registrada, y al final quienes no figuran disponibles (se
   * pueden elegir marcando "Asignar aunque no figure disponible").
   */
  private static function opciones($reserva) {
    $aprobados = array_filter(
      CLMK_Operario_Repo::listar(['estado' => CLMK_Estados::APROBADO], 1, 300),
      function ($operario) { return (int) $operario->activo === 1; }
    );
    if (empty($aprobados)) return [];

    $ids = array_map(function ($operario) { return (int) $operario->id; }, $aprobados);
    $buffer = (int) apply_filters('clmk_buffer_desplazamiento_minutos', 0, (int) $reserva->product_id);
    $libres = array_flip(CLMK_Disponibilidad::filtrar_disponibles($ids, $reserva->fecha, $reserva->hora_inicio, $reserva->hora_fin, $buffer));

    $habilidades = CLMK_Taxonomias::habilidades_de_producto((int) $reserva->product_id);
    $compatibles = [];
    if (!empty($habilidades)) {
      foreach (CLMK_Operario_Repo::candidatos_por_habilidad($habilidades, null, 300) as $operario) {
        $compatibles[(int) $operario->id] = true;
      }
    }

    $grupos = [
      'Disponibles y con la habilidad' => [],
      'Disponibles' => [],
      'No figuran disponibles' => [],
    ];
    foreach ($aprobados as $operario) {
      $id = (int) $operario->id;
      if (isset($libres[$id]) && isset($compatibles[$id])) $grupos['Disponibles y con la habilidad'][] = $operario;
      elseif (isset($libres[$id])) $grupos['Disponibles'][] = $operario;
      else $grupos['No figuran disponibles'][] = $operario;
    }
    return $grupos;
  }

  private static function nombre($operario) {
    return trim($operario->nombres.' '.$operario->apellidos);
  }

  public static function guardar($order_id, $order = null) {
    if (empty($_POST['clmk_asignar']) && empty($_POST['clmk_terminar'])) return;
    if (!current_user_can(self::CAP)) return;
    $nonce = isset($_POST['clmk_asignar_nonce']) ? sanitize_text_field(wp_unslash($_POST['clmk_asignar_nonce'])) : '';
    if (!wp_verify_nonce($nonce, 'clmk_asignar_'.absint($order_id))) return;

    $forzar = isset($_POST['clmk_forzar']) && is_array($_POST['clmk_forzar']) ? $_POST['clmk_forzar'] : [];
    $errores = [];
    $asignadas = 0;
    $asignar = isset($_POST['clmk_asignar']) && is_array($_POST['clmk_asignar']) ? $_POST['clmk_asignar'] : [];

    foreach ($asignar as $reserva_id => $operario_id) {
      $reserva = CLMK_Reservas::obtener(absint($reserva_id));
      // El id llega del formulario: solo se aceptan reservas de ESTE pedido.
      if (!$reserva || (int) $reserva->order_id !== absint($order_id)) continue;
      if (absint($operario_id) === (int) $reserva->operario_id) continue;

      $resultado = CLMK_Reservas::asignar_operario($reserva->id, absint($operario_id), !empty($forzar[$reserva_id]));
      if (is_wp_error($resultado)) {
        $errores[] = $resultado->get_error_message();
      } else {
        $asignadas++;
      }
    }

    list($terminadas, $errores_terminar) = self::terminar_reservas($order_id);

    if ($errores || $errores_terminar) {
      $partes = [];
      if ($errores) $partes[] = 'No se pudo asignar el operario: '.implode(' ', $errores);
      if ($errores_terminar) $partes[] = 'No se pudo marcar como terminado: '.implode(' ', $errores_terminar);
      self::set_mensaje('error', implode(' ', $partes));
    } elseif ($asignadas || $terminadas) {
      $partes = [];
      if ($asignadas) $partes[] = $asignadas === 1 ? 'Operario actualizado.' : $asignadas.' servicios actualizados.';
      if ($terminadas) $partes[] = $terminadas === 1 ? 'Servicio marcado como terminado.' : $terminadas.' servicios marcados como terminados.';
      self::set_mensaje('exito', implode(' ', $partes));
    }
  }

  /* -----------------------------------------------------------------------
   * Control SAS > Servicios por asignar
   * --------------------------------------------------------------------- */

  public static function menu() {
    $pendientes = CLMK_Reservas::contar_sin_operario();
    $etiqueta = 'Servicios por asignar';
    if ($pendientes > 0) {
      $etiqueta .= sprintf(
        ' <span class="update-plugins count-%1$d"><span class="plugin-count">%2$s</span></span>',
        $pendientes,
        esc_html($pendientes > 9 ? '+9' : (string) $pendientes)
      );
    }
    add_submenu_page(CONTROL_SAS_MENU_SLUG, 'Servicios por asignar', $etiqueta, self::CAP, self::SLUG_LISTA, [__CLASS__, 'pagina_lista']);
  }

  public static function pagina_lista() {
    if (!current_user_can(self::CAP)) return;
    $reservas = CLMK_Reservas::listar_sin_operario();

    echo '<div class="wrap"><h1>Servicios por asignar</h1>';
    echo '<p>Servicios agendados que todavía no tienen operario. Abre el pedido, elige el operario en el recuadro '
      .'<strong>Operario del servicio</strong> y guarda con <strong>Actualizar</strong>.</p>';

    if (empty($reservas)) {
      echo '<p><em>No hay servicios pendientes de asignar.</em></p></div>';
      return;
    }

    echo '<table class="widefat striped"><thead><tr><th>Fecha</th><th>Servicio</th><th>Pedido</th><th>Cliente</th><th>Estado</th><th></th></tr></thead><tbody>';
    foreach ($reservas as $reserva) {
      $order = wc_get_order($reserva->order_id);
      $producto = wc_get_product($reserva->product_id);
      $franja = ($reserva->hora_inicio && $reserva->hora_fin)
        ? ' '.substr($reserva->hora_inicio, 0, 5).'–'.substr($reserva->hora_fin, 0, 5)
        : '';
      $cliente = $order ? trim($order->get_formatted_billing_full_name()) : '—';
      $url = $order ? $order->get_edit_order_url() : '';

      printf(
        '<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td>%s</td></tr>',
        esc_html($reserva->fecha.$franja),
        esc_html($producto ? $producto->get_name() : ('Servicio #'.$reserva->product_id)),
        $url ? '<a href="'.esc_url($url).'">#'.(int) $reserva->order_id.'</a>' : '#'.(int) $reserva->order_id,
        esc_html($cliente !== '' ? $cliente : '—'),
        esc_html(CLMK_Reserva_Estados::etiqueta($reserva->estado)),
        $url ? '<a class="button button-primary" href="'.esc_url($url.'#clmk-asignacion').'">Asignar</a>' : ''
      );
    }
    echo '</tbody></table></div>';
  }

  /* -----------------------------------------------------------------------
   * Mensajes (sobreviven a la redireccion que hace WooCommerce al guardar)
   * --------------------------------------------------------------------- */

  private static function set_mensaje($tipo, $texto) {
    set_transient('clmk_asignacion_msg_'.get_current_user_id(), ['tipo' => $tipo, 'texto' => $texto], 60);
  }

  public static function render_mensaje() {
    $key = 'clmk_asignacion_msg_'.get_current_user_id();
    $mensaje = get_transient($key);
    if (!$mensaje) return;
    delete_transient($key);
    $clase = $mensaje['tipo'] === 'exito' ? 'notice-success' : 'notice-error';
    printf('<div class="notice %s is-dismissible"><p>%s</p></div>', esc_attr($clase), esc_html($mensaje['texto']));
  }
}
