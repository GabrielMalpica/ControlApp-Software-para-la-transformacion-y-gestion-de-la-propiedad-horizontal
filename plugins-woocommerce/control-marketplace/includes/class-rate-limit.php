<?php
/**
 * Limite de intentos por IP basado en transients, mismo patron que ya usa
 * cl-servicios-reserva (rate_limit()) y que este plugin repetia en el
 * registro publico. Centralizado aqui porque el endpoint REST de
 * disponibilidad (Fase 5) y el webhook de pagos (Fase 8) lo necesitan
 * tambien.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Rate_Limit {
  public static function excedido($scope, $limite, $ventana_segundos, $identificador = null) {
    $identificador = $identificador ?: sanitize_text_field($_SERVER['REMOTE_ADDR'] ?? 'unknown');
    $key = 'clmk_rl_'.md5($scope.'|'.$identificador);
    $conteo = (int) get_transient($key);
    if ($conteo >= $limite) return true;
    set_transient($key, $conteo + 1, $ventana_segundos);
    return false;
  }
}
