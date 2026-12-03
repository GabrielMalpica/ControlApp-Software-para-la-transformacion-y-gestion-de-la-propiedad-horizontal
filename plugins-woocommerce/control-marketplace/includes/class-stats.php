<?php
/**
 * Recalculo de wp_clmk_operario_stats y formula de ranking. Se ejecuta por
 * evento (una reserva se completa o cancela, una calificacion se publica u
 * oculta) -NUNCA se agrega en vivo sobre un listado publico, ver
 * "Rendimiento" en el plan.
 *
 * El ranking usa una media bayesiana para la calidad: un operario con una
 * sola calificacion de 5.0 no debe superar a uno con 200 servicios y 4.9 -la
 * formula clasica de "credibilidad por volumen" (la misma idea detras de
 * IMDb o los rankings de Amazon).
 */

if (!defined('ABSPATH')) exit;

class CLMK_Stats {
  const OPCION_PESOS = 'clmk_ranking_pesos';

  public static function pesos() {
    $defaults = [
      'calidad' => 0.35,
      'finalizacion' => 0.20,
      'experiencia' => 0.20,
      'recencia' => 0.10,
      'verificado' => 0.05,
      'cancelacion' => 0.20, // penalizacion, se resta
      'confianza_m' => 10,   // "m" de la media bayesiana: calificaciones necesarias para pesar tanto como el promedio global
      'saturacion_completados' => 100, // a partir de cuantos servicios el factor de experiencia deja de crecer
      'vida_media_recencia_dias' => 90,
    ];
    $guardados = get_option(self::OPCION_PESOS, []);
    return wp_parse_args(is_array($guardados) ? $guardados : [], $defaults);
  }

  private static function tabla_stats() {
    global $wpdb;
    return $wpdb->prefix.'clmk_operario_stats';
  }

  /**
   * Recalcula completados/cancelados/calificaciones/score de UN operario a
   * partir de sus reservas y calificaciones reales -nunca incrementa
   * contadores a mano, siempre relee la fuente de verdad, para que un bug de
   * doble-conteo se autocorrija en el siguiente evento.
   */
  public static function recalcular($operario_id) {
    global $wpdb;
    $operario_id = absint($operario_id);
    if (!$operario_id) return;

    $tabla_reserva = $wpdb->prefix.'clmk_reserva';
    $tabla_calif = $wpdb->prefix.'clmk_calificacion';

    $completados = (int) $wpdb->get_var($wpdb->prepare(
      "SELECT COUNT(*) FROM {$tabla_reserva} WHERE operario_id = %d AND estado = %s",
      $operario_id,
      CLMK_Reserva_Estados::COMPLETADA
    ));
    $cancelados = (int) $wpdb->get_var($wpdb->prepare(
      "SELECT COUNT(*) FROM {$tabla_reserva} WHERE operario_id = %d AND estado = %s",
      $operario_id,
      CLMK_Reserva_Estados::CANCELADA
    ));
    $ultima_actividad = $wpdb->get_var($wpdb->prepare(
      "SELECT MAX(fecha) FROM {$tabla_reserva} WHERE operario_id = %d AND estado = %s",
      $operario_id,
      CLMK_Reserva_Estados::COMPLETADA
    ));

    $fila_calif = $wpdb->get_row($wpdb->prepare(
      "SELECT COALESCE(SUM(puntuacion),0) AS suma, COUNT(*) AS num FROM {$tabla_calif} WHERE operario_id = %d AND estado = 'publicada'",
      $operario_id
    ));
    $suma_punt = (int) ($fila_calif->suma ?? 0);
    $num_calif = (int) ($fila_calif->num ?? 0);

    $score = self::calcular_score($operario_id, $completados, $cancelados, $suma_punt, $num_calif, $ultima_actividad);

    $existe = $wpdb->get_var($wpdb->prepare('SELECT operario_id FROM '.self::tabla_stats().' WHERE operario_id = %d', $operario_id));
    $campos = [
      'completados' => $completados,
      'cancelados' => $cancelados,
      'suma_punt' => $suma_punt,
      'num_calif' => $num_calif,
      'ultima_actividad' => $ultima_actividad ?: null,
      'score_cache' => $score,
      'actualizado_en' => current_time('mysql', true),
    ];

    if ($existe) {
      $wpdb->update(self::tabla_stats(), $campos, ['operario_id' => $operario_id]);
    } else {
      $campos['operario_id'] = $operario_id;
      $wpdb->insert(self::tabla_stats(), $campos);
    }

    // Se refleja tambien en postmeta del CPT: es lo que permite a WP_Query
    // ordenar el directorio por score (orderby=meta_value_num) sin tener que
    // reescribir la consulta de taxonomia como SQL a mano (ver Fase 3/7).
    $operario = CLMK_Operario_Repo::obtener($operario_id);
    if ($operario && $operario->post_id) {
      update_post_meta($operario->post_id, 'clmk_score', $score);
    }
  }

  private static function calcular_score($operario_id, $completados, $cancelados, $suma_punt, $num_calif, $ultima_actividad) {
    $pesos = self::pesos();

    $promedio_global = self::promedio_global_calificaciones();
    $promedio_operario = $num_calif > 0 ? ($suma_punt / $num_calif) : 0;
    $m = max(1, (float) $pesos['confianza_m']);
    $calidad_bayesiana = $num_calif > 0
      ? (($num_calif / ($num_calif + $m)) * $promedio_operario) + (($m / ($num_calif + $m)) * $promedio_global)
      : $promedio_global;

    $total_finalizables = $completados + $cancelados;
    $tasa_finalizacion = $total_finalizables > 0 ? ($completados / $total_finalizables) : 1.0; // sin historial, no se penaliza
    $tasa_cancelacion = $total_finalizables > 0 ? ($cancelados / $total_finalizables) : 0.0;

    $saturacion = max(1, (float) $pesos['saturacion_completados']);
    $factor_experiencia = min(1.0, log(1 + $completados) / log(1 + $saturacion));

    $factor_recencia = 0.0;
    if ($ultima_actividad) {
      $dias = max(0, (strtotime(current_time('mysql')) - strtotime($ultima_actividad)) / DAY_IN_SECONDS);
      $vida_media = max(1, (float) $pesos['vida_media_recencia_dias']);
      $factor_recencia = exp(-$dias / $vida_media);
    }

    $operario = CLMK_Operario_Repo::obtener($operario_id);
    $factor_verificado = ($operario && !empty($operario->verificado_en)) ? 1.0 : 0.0;

    $score = ($pesos['calidad'] * ($calidad_bayesiana / 5))
      + ($pesos['finalizacion'] * $tasa_finalizacion)
      + ($pesos['experiencia'] * $factor_experiencia)
      + ($pesos['recencia'] * $factor_recencia)
      + ($pesos['verificado'] * $factor_verificado)
      - ($pesos['cancelacion'] * $tasa_cancelacion);

    return round(max(0, $score), 6);
  }

  /**
   * Promedio global de todas las calificaciones publicadas, usado como el
   * termino "C" de la media bayesiana. Se cachea 1 hora: cambia poco de una
   * calificacion a otra y recalcularlo en cada evento seria una consulta de
   * agregacion sobre toda la tabla en cada solicitud.
   */
  private static function promedio_global_calificaciones() {
    $cache = get_transient('clmk_promedio_global_calif');
    if ($cache !== false) return (float) $cache;

    global $wpdb;
    $promedio = (float) $wpdb->get_var(
      "SELECT COALESCE(AVG(puntuacion), 4) FROM ".$wpdb->prefix."clmk_calificacion WHERE estado = 'publicada'"
    );
    set_transient('clmk_promedio_global_calif', $promedio, HOUR_IN_SECONDS);
    return $promedio;
  }

  public static function invalidar_promedio_global() {
    delete_transient('clmk_promedio_global_calif');
  }
}
