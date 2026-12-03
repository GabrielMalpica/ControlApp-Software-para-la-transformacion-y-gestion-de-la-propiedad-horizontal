<?php
/**
 * Repositorio de wp_clmk_calificacion.
 *
 * Solo una reserva marcada COMPLETADA genera derecho a calificar, y solo el
 * cliente de esa reserva puede hacerlo -ambas condiciones se validan aqui,
 * no solo en la UI que llama, para que nadie pueda calificar via una
 * peticion directa al handler.
 *
 * Moderacion: reactiva, no previa. Una calificacion nueva se publica de
 * inmediato (es la UX esperada en un marketplace); un administrador puede
 * ocultarla despues si es abusiva. Ocultar/mostrar dispara un recalculo de
 * CLMK_Stats para que el promedio y el ranking del operario respondan al
 * instante.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Calificaciones {
  const PUBLICADA = 'publicada';
  const OCULTA = 'oculta';

  private static function tabla() {
    global $wpdb;
    return $wpdb->prefix.'clmk_calificacion';
  }

  public static function obtener($calificacion_id) {
    global $wpdb;
    return $wpdb->get_row($wpdb->prepare('SELECT * FROM '.self::tabla().' WHERE id = %d', absint($calificacion_id)));
  }

  public static function obtener_por_reserva($reserva_id) {
    global $wpdb;
    return $wpdb->get_row($wpdb->prepare('SELECT * FROM '.self::tabla().' WHERE reserva_id = %d', absint($reserva_id)));
  }

  /**
   * @param int $reserva_id
   * @param int $customer_id  usuario en sesion; debe coincidir con el dueño de la reserva.
   * @param array $datos      puntuacion (1-5, obligatoria) + puntualidad/calidad/atencion/presentacion (1-5, opcionales) + comentario.
   * @return int|WP_Error
   */
  public static function crear($reserva_id, $customer_id, array $datos) {
    $reserva = CLMK_Reservas::obtener($reserva_id);
    if (!$reserva) return new WP_Error('clmk_reserva_no_encontrada', 'Reserva no encontrada.');
    if ((int) $reserva->customer_id !== (int) $customer_id) {
      return new WP_Error('clmk_no_autorizado', 'Esta reserva no pertenece a tu cuenta.');
    }
    if ($reserva->estado !== CLMK_Reserva_Estados::COMPLETADA) {
      return new WP_Error('clmk_reserva_no_completada', 'Solo puedes calificar servicios ya completados.');
    }
    if (!$reserva->operario_id) {
      return new WP_Error('clmk_sin_operario', 'Esta reserva no tiene un operario asignado para calificar.');
    }
    if (self::obtener_por_reserva($reserva_id)) {
      return new WP_Error('clmk_ya_calificada', 'Ya calificaste este servicio.');
    }

    $puntuacion = self::normalizar_1_a_5($datos['puntuacion'] ?? 0);
    if (!$puntuacion) return new WP_Error('clmk_puntuacion_invalida', 'Selecciona una calificación de 1 a 5 estrellas.');

    global $wpdb;
    $insertado = $wpdb->insert(self::tabla(), [
      'reserva_id' => absint($reserva_id),
      'operario_id' => (int) $reserva->operario_id,
      'customer_id' => absint($customer_id),
      'puntuacion' => $puntuacion,
      'puntualidad' => self::normalizar_1_a_5($datos['puntualidad'] ?? null),
      'calidad' => self::normalizar_1_a_5($datos['calidad'] ?? null),
      'atencion' => self::normalizar_1_a_5($datos['atencion'] ?? null),
      'presentacion' => self::normalizar_1_a_5($datos['presentacion'] ?? null),
      'comentario' => sanitize_textarea_field($datos['comentario'] ?? ''),
      'estado' => self::PUBLICADA,
      'creado_en' => current_time('mysql', true),
    ]);

    if (!$insertado) {
      return new WP_Error('clmk_calificacion_fallida', 'No fue posible registrar tu calificación. Intenta de nuevo.');
    }

    $calificacion_id = (int) $wpdb->insert_id;
    CLMK_Stats::invalidar_promedio_global();
    CLMK_Stats::recalcular($reserva->operario_id);
    CLMK_Auditoria::registrar('calificacion.creada', 'calificacion', $calificacion_id, ['operario_id' => (int) $reserva->operario_id]);

    return $calificacion_id;
  }

  private static function normalizar_1_a_5($valor) {
    $valor = absint($valor);
    if ($valor < 1 || $valor > 5) return null;
    return $valor;
  }

  public static function listar_publicas($operario_id, $limite = 20) {
    global $wpdb;
    return $wpdb->get_results($wpdb->prepare(
      'SELECT * FROM '.self::tabla()." WHERE operario_id = %d AND estado = %s ORDER BY creado_en DESC LIMIT %d",
      absint($operario_id),
      self::PUBLICADA,
      max(1, absint($limite))
    ));
  }

  public static function listar_todas($pagina = 1, $por_pagina = 30) {
    global $wpdb;
    $offset = max(0, (absint($pagina) - 1) * absint($por_pagina));
    return $wpdb->get_results($wpdb->prepare(
      'SELECT * FROM '.self::tabla().' ORDER BY creado_en DESC LIMIT %d OFFSET %d',
      absint($por_pagina),
      $offset
    ));
  }

  public static function cambiar_visibilidad($calificacion_id, $estado, $actor_id = null) {
    if (!in_array($estado, [self::PUBLICADA, self::OCULTA], true)) {
      return new WP_Error('clmk_estado_invalido', 'Estado de calificación no válido.');
    }
    $calificacion = self::obtener($calificacion_id);
    if (!$calificacion) return new WP_Error('clmk_no_encontrada', 'Calificación no encontrada.');

    global $wpdb;
    $wpdb->update(self::tabla(), ['estado' => $estado], ['id' => absint($calificacion_id)]);

    CLMK_Stats::invalidar_promedio_global();
    CLMK_Stats::recalcular($calificacion->operario_id);
    CLMK_Auditoria::registrar('calificacion.'.($estado === self::OCULTA ? 'ocultada' : 'publicada'), 'calificacion', $calificacion_id);

    return true;
  }
}
