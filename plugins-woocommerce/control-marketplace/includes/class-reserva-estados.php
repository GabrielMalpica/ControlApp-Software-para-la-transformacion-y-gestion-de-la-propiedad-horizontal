<?php
/**
 * Estados de wp_clmk_reserva. Misma idea que CLMK_Estados para el operario:
 * unica fuente de verdad sobre que transiciones son validas y sobre que
 * estados "ocupan agenda" -CLMK_Disponibilidad y CLMK_Reservas comparten
 * esta lista en vez de repetir el array de strings en cada archivo.
 *
 *   pendiente -> confirmada | cancelada
 *   confirmada -> en_curso | cancelada
 *   en_curso -> completada | cancelada
 *   completada -> (terminal; unica que habilita calificar, Fase 7)
 *   cancelada -> (terminal)
 */

if (!defined('ABSPATH')) exit;

class CLMK_Reserva_Estados {
  const PENDIENTE = 'pendiente';
  const CONFIRMADA = 'confirmada';
  const EN_CURSO = 'en_curso';
  const COMPLETADA = 'completada';
  const CANCELADA = 'cancelada';

  /** Estados que efectivamente ocupan la agenda del operario. */
  const ACTIVOS = [self::PENDIENTE, self::CONFIRMADA, self::EN_CURSO];

  private static $transiciones = [
    self::PENDIENTE => [self::CONFIRMADA, self::CANCELADA],
    self::CONFIRMADA => [self::EN_CURSO, self::CANCELADA],
    self::EN_CURSO => [self::COMPLETADA, self::CANCELADA],
    self::COMPLETADA => [],
    self::CANCELADA => [],
  ];

  public static function todos() {
    return array_keys(self::$transiciones);
  }

  public static function es_valido($estado) {
    return in_array($estado, self::todos(), true);
  }

  public static function transicion_permitida($actual, $siguiente) {
    if (!self::es_valido($actual) || !self::es_valido($siguiente)) return false;
    if ($actual === $siguiente) return true;
    return in_array($siguiente, self::$transiciones[$actual] ?? [], true);
  }

  public static function etiqueta($estado) {
    $etiquetas = [
      self::PENDIENTE => 'Pendiente',
      self::CONFIRMADA => 'Confirmada',
      self::EN_CURSO => 'En curso',
      self::COMPLETADA => 'Completada',
      self::CANCELADA => 'Cancelada',
    ];
    return $etiquetas[$estado] ?? $estado;
  }
}
