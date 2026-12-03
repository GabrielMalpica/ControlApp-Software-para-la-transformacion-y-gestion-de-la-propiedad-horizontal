<?php
/**
 * Repositorio de wp_clmk_reserva -la reserva con operario asignado, creada
 * cuando un pedido de WooCommerce con servicio+operario se confirma. No
 * reemplaza wp_clsr_booking_claims/wp_clsr_service_bookings (capacidad por
 * producto, en cl-servicios-reserva); esta tabla añade la dimension
 * "operario" encima de esa reserva de cupo.
 *
 * Traduccion de slot a horario: cl-servicios-reserva modela el turno como
 * una etiqueta libre por producto ('full', 'am', 'pm', ids personalizados),
 * sin hora fija. Para que el motor de disponibilidad (que trabaja con
 * HH:MM:SS) pueda evaluar un operario especifico, se necesita una hora
 * aproximada por turno -filtrable via 'clmk_slot_horario' para que un sitio
 * con turnos distintos lo ajuste sin tocar este archivo.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Reservas {
  private static function tabla() {
    global $wpdb;
    return $wpdb->prefix.'clmk_reserva';
  }

  /**
   * @return array{0:?string,1:?string} [hora_inicio, hora_fin] o [null,null]
   *         si el turno ocupa el dia completo o no tiene mapeo conocido.
   */
  public static function horario_de_slot($slot_id) {
    $mapa = apply_filters('clmk_slot_horario', [
      'am' => ['08:00', '12:00'],
      'pm' => ['13:00', '17:00'],
    ]);
    $slot_id = sanitize_key($slot_id);
    return isset($mapa[$slot_id]) ? $mapa[$slot_id] : [null, null];
  }

  public static function obtener($reserva_id) {
    global $wpdb;
    return $wpdb->get_row($wpdb->prepare('SELECT * FROM '.self::tabla().' WHERE id = %d', absint($reserva_id)));
  }

  public static function obtener_por_order_item($order_item_id) {
    global $wpdb;
    return $wpdb->get_row($wpdb->prepare('SELECT * FROM '.self::tabla().' WHERE order_item_id = %d', absint($order_item_id)));
  }

  /**
   * Crea o actualiza (upsert por order_item_id) la reserva de un item de
   * pedido con servicio. Si $operario_id viene informado, vuelve a validar
   * disponibilidad de forma atomica (GET_LOCK por operario+fecha, mismo
   * patron que create_claim() en cl-servicios-reserva) antes de comprometer
   * el operario: si en el instante de confirmar el pedido ese operario ya no
   * esta libre -alguien mas lo tomo entre que el cliente eligio y pago-, la
   * reserva se crea de todas formas pero SIN operario asignado, y se audita
   * para que un administrador reasigne. Nunca se pierde la reserva por una
   * carrera de disponibilidad.
   *
   * @return int id de la reserva
   */
  public static function sincronizar_desde_item($datos) {
    global $wpdb;
    $tabla = self::tabla();

    $existente = self::obtener_por_order_item($datos['order_item_id']);
    $operario_id = $datos['operario_id'] ? absint($datos['operario_id']) : null;

    if ($operario_id) {
      $operario_id = self::confirmar_operario_o_liberar(
        $operario_id,
        $datos['fecha'],
        $datos['slot_id'] ?? '',
        $existente ? (int) $existente->id : null
      );
    }

    $ahora = current_time('mysql', true);
    [$hora_inicio, $hora_fin] = self::horario_de_slot($datos['slot_id'] ?? '');

    $campos = [
      'order_id' => absint($datos['order_id']),
      'order_item_id' => absint($datos['order_item_id']),
      'product_id' => absint($datos['product_id']),
      'operario_id' => $operario_id,
      'customer_id' => !empty($datos['customer_id']) ? absint($datos['customer_id']) : null,
      'fecha' => $datos['fecha'],
      'hora_inicio' => $hora_inicio,
      'hora_fin' => $hora_fin,
      'estado' => $datos['estado'] ?? CLMK_Reserva_Estados::PENDIENTE,
      'actualizado_en' => $ahora,
    ];

    if ($existente) {
      $wpdb->update($tabla, $campos, ['id' => (int) $existente->id]);
      return (int) $existente->id;
    }

    $campos['creado_en'] = $ahora;
    $wpdb->insert($tabla, $campos);
    $reserva_id = (int) $wpdb->insert_id;

    CLMK_Auditoria::registrar('reserva.creada', 'reserva', $reserva_id, [
      'operario_id' => $operario_id,
      'product_id' => $campos['product_id'],
      'fecha' => $campos['fecha'],
    ]);

    return $reserva_id;
  }

  private static function confirmar_operario_o_liberar($operario_id, $fecha, $slot_id, $excluir_reserva_id = null) {
    global $wpdb;
    [$hora_inicio, $hora_fin] = self::horario_de_slot($slot_id);

    $lock_name = 'clmk_'.md5($operario_id.'|'.$fecha);
    $tiene_lock = (int) $wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, 5)', $lock_name)) === 1;
    if (!$tiene_lock) {
      // No se pudo tomar el lock: por seguridad, no comprometemos el
      // operario y dejamos la reserva para reasignacion manual.
      CLMK_Auditoria::registrar('reserva.operario_no_confirmado', 'operario', $operario_id, ['motivo' => 'lock_no_disponible']);
      return null;
    }

    try {
      // Se excluye la propia reserva: si se re-sincroniza un pedido que ya
      // tenia a este operario, su reserva no debe contarse como "ocupado".
      $disponible = CLMK_Disponibilidad::esta_disponible($operario_id, $fecha, $hora_inicio, $hora_fin, 0, $excluir_reserva_id);
      if (!$disponible) {
        CLMK_Auditoria::registrar('reserva.operario_no_disponible_al_confirmar', 'operario', $operario_id, ['fecha' => $fecha]);
        return null;
      }
      return $operario_id;
    } finally {
      $wpdb->query($wpdb->prepare('SELECT RELEASE_LOCK(%s)', $lock_name));
    }
  }

  public static function cambiar_estado($reserva_id, $nuevo_estado, $actor_id = null, $motivo = '') {
    $reserva = self::obtener($reserva_id);
    if (!$reserva) return new WP_Error('clmk_reserva_no_encontrada', 'Reserva no encontrada.');

    if (!CLMK_Reserva_Estados::transicion_permitida($reserva->estado, $nuevo_estado)) {
      return new WP_Error('clmk_transicion_invalida', sprintf(
        'No se puede pasar de "%s" a "%s".',
        CLMK_Reserva_Estados::etiqueta($reserva->estado),
        CLMK_Reserva_Estados::etiqueta($nuevo_estado)
      ));
    }

    global $wpdb;
    $wpdb->update(self::tabla(), [
      'estado' => $nuevo_estado,
      'actualizado_en' => current_time('mysql', true),
    ], ['id' => (int) $reserva->id]);

    CLMK_Auditoria::registrar('reserva.cambio_estado', 'reserva', $reserva_id, [
      'de' => $reserva->estado,
      'a' => $nuevo_estado,
      'motivo' => $motivo,
    ]);

    // Punto unico de efectos secundarios: sin importar QUIEN dispare la
    // transicion (el operario desde su panel, un webhook de pago, un admin),
    // completar o cancelar siempre recalcula las estadisticas del operario, y
    // completar siempre dispara la solicitud de calificacion.
    if ($reserva->operario_id && in_array($nuevo_estado, [CLMK_Reserva_Estados::COMPLETADA, CLMK_Reserva_Estados::CANCELADA], true)) {
      CLMK_Stats::recalcular($reserva->operario_id);
    }
    if ($nuevo_estado === CLMK_Reserva_Estados::COMPLETADA && $reserva->estado !== CLMK_Reserva_Estados::COMPLETADA) {
      $reserva_actualizada = self::obtener($reserva_id);
      CLMK_Notificaciones::solicitar_calificacion($reserva_actualizada);
      // Otros plugins (controlapp-factus-pay: cobro del saldo de un servicio
      // pagado con anticipo) reaccionan a que el servicio se presto.
      do_action('clmk_reserva_completada', $reserva_actualizada);
    }

    return true;
  }

  /**
   * Asignacion interna del operario: el cliente ya no lo elige, lo asigna el
   * equipo desde el pedido (CLMK_Asignacion) o ControlApp por
   * POST /clmk/v1/reservas/{id}/operario. $operario_id = 0 deja la reserva
   * sin operario.
   *
   * Revalida dentro del mismo GET_LOCK por operario+fecha que usa la
   * confirmacion del checkout, para que dos asignaciones simultaneas no le
   * den el mismo turno a la misma persona. $forzar salta solo la comprobacion
   * de disponibilidad declarada (p. ej. el operario acepto por telefono un
   * turno fuera de su horario); nunca salta la de aprobado+activo.
   *
   * @return true|WP_Error
   */
  public static function asignar_operario($reserva_id, $operario_id, $forzar = false) {
    $reserva = self::obtener($reserva_id);
    if (!$reserva) return new WP_Error('clmk_reserva_no_encontrada', 'Reserva no encontrada.');

    if (!in_array($reserva->estado, [CLMK_Reserva_Estados::PENDIENTE, CLMK_Reserva_Estados::CONFIRMADA], true)) {
      return new WP_Error('clmk_reserva_no_asignable', sprintf(
        'No se puede cambiar el operario de un servicio en estado "%s".',
        CLMK_Reserva_Estados::etiqueta($reserva->estado)
      ));
    }

    $operario_id = absint($operario_id);
    $anterior_id = $reserva->operario_id ? (int) $reserva->operario_id : 0;
    if ($operario_id === $anterior_id) return true;

    $operario = null;
    if ($operario_id) {
      $operario = CLMK_Operario_Repo::obtener($operario_id);
      if (!$operario || $operario->estado !== CLMK_Estados::APROBADO || !(int) $operario->activo) {
        return new WP_Error('clmk_operario_no_asignable', 'Ese operario no está aprobado o no está activo.');
      }
    }

    global $wpdb;
    $lock_name = $operario_id ? 'clmk_'.md5($operario_id.'|'.$reserva->fecha) : '';
    if ($lock_name && (int) $wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, 5)', $lock_name)) !== 1) {
      return new WP_Error('clmk_lock_no_disponible', 'Hay otra asignación en curso para ese operario. Intenta de nuevo.');
    }

    try {
      if ($operario_id && !$forzar) {
        $buffer = (int) apply_filters('clmk_buffer_desplazamiento_minutos', 0, (int) $reserva->product_id);
        $libre = CLMK_Disponibilidad::esta_disponible($operario_id, $reserva->fecha, $reserva->hora_inicio, $reserva->hora_fin, $buffer, (int) $reserva->id);
        if (!$libre) {
          return new WP_Error('clmk_operario_ocupado', 'El operario no está disponible en esa fecha y turno (horario declarado, bloqueo u otro servicio). Elige otro o marca "Asignar aunque no figure disponible".');
        }
      }

      $wpdb->update(self::tabla(), [
        'operario_id' => $operario_id ?: null,
        'actualizado_en' => current_time('mysql', true),
      ], ['id' => (int) $reserva->id]);
    } finally {
      if ($lock_name) $wpdb->query($wpdb->prepare('SELECT RELEASE_LOCK(%s)', $lock_name));
    }

    // El item del pedido se mantiene igual que la reserva: si el pedido se
    // vuelve a sincronizar, sincronizar_desde_item() lee de ahi el operario.
    $order = function_exists('wc_get_order') ? wc_get_order((int) $reserva->order_id) : null;
    if ($order) {
      $item = $order->get_item((int) $reserva->order_item_id);
      if ($item) {
        if ($operario_id) $item->update_meta_data('_clmk_operario_id', $operario_id);
        else $item->delete_meta_data('_clmk_operario_id');
        $item->save();
      }
      $servicio = $item ? $item->get_name() : 'servicio';
      $nota = $operario
        ? sprintf('Operario asignado a "%s" (%s): %s%s.', $servicio, $reserva->fecha, trim($operario->nombres.' '.$operario->apellidos), $forzar ? ' — fuera de su disponibilidad declarada' : '')
        : sprintf('Se quitó el operario asignado a "%s" (%s).', $servicio, $reserva->fecha);
      $order->add_order_note($nota, 0, true);
    }

    CLMK_Auditoria::registrar('reserva.operario_asignado', 'reserva', (int) $reserva->id, [
      'de' => $anterior_id ?: null,
      'a' => $operario_id ?: null,
      'forzado' => (bool) $forzar,
    ]);

    $actualizada = self::obtener((int) $reserva->id);
    if ($operario) CLMK_Notificaciones::reserva_asignada($actualizada, $operario);
    if ($anterior_id) {
      $operario_anterior = CLMK_Operario_Repo::obtener($anterior_id);
      if ($operario_anterior) CLMK_Notificaciones::reserva_retirada($actualizada, $operario_anterior);
    }

    return true;
  }

  public static function listar_por_pedido($order_id) {
    global $wpdb;
    return $wpdb->get_results($wpdb->prepare(
      'SELECT * FROM '.self::tabla().' WHERE order_id = %d ORDER BY id ASC',
      absint($order_id)
    ));
  }

  /** Servicios activos (pendiente/confirmada) que todavia no tienen operario. */
  public static function listar_sin_operario($limite = 200) {
    global $wpdb;
    return $wpdb->get_results($wpdb->prepare(
      'SELECT * FROM '.self::tabla().' WHERE operario_id IS NULL AND estado IN (%s, %s) ORDER BY fecha ASC, id ASC LIMIT %d',
      CLMK_Reserva_Estados::PENDIENTE,
      CLMK_Reserva_Estados::CONFIRMADA,
      max(1, absint($limite))
    ));
  }

  public static function contar_sin_operario() {
    global $wpdb;
    return (int) $wpdb->get_var($wpdb->prepare(
      'SELECT COUNT(*) FROM '.self::tabla().' WHERE operario_id IS NULL AND estado IN (%s, %s)',
      CLMK_Reserva_Estados::PENDIENTE,
      CLMK_Reserva_Estados::CONFIRMADA
    ));
  }

  public static function listar_por_operario($operario_id, $futuras_primero = true) {
    global $wpdb;
    $orden = $futuras_primero ? 'ASC' : 'DESC';
    return $wpdb->get_results($wpdb->prepare(
      'SELECT * FROM '.self::tabla()." WHERE operario_id = %d ORDER BY fecha {$orden}, hora_inicio {$orden}",
      absint($operario_id)
    ));
  }

  public static function listar_por_cliente($customer_id) {
    global $wpdb;
    return $wpdb->get_results($wpdb->prepare(
      'SELECT * FROM '.self::tabla().' WHERE customer_id = %d ORDER BY fecha DESC',
      absint($customer_id)
    ));
  }
}
