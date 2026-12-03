<?php
/**
 * Maquina de estados del operario. Unica fuente de verdad sobre que
 * transiciones son validas -tanto el panel de revision (Fase 2) como
 * cualquier accion futura (suspension, reactivacion) deben pasar por
 * validar_transicion() en vez de escribir el estado directamente.
 *
 *   borrador -> pendiente -> en_revision -> aprobado | rechazado
 *                         \-> requiere_documentos -> en_revision
 *   aprobado -> suspendido | inactivo | bloqueado
 *   suspendido -> aprobado | bloqueado
 *   inactivo -> aprobado
 *   rechazado -> pendiente   (el aspirante corrige y vuelve a intentar)
 *   bloqueado -> (terminal; sin boton en el panel, solo edicion directa)
 */

if (!defined('ABSPATH')) exit;

class CLMK_Estados {
  const BORRADOR = 'borrador';
  const PENDIENTE = 'pendiente';
  const EN_REVISION = 'en_revision';
  const REQUIERE_DOCUMENTOS = 'requiere_documentos';
  const APROBADO = 'aprobado';
  const RECHAZADO = 'rechazado';
  const SUSPENDIDO = 'suspendido';
  const INACTIVO = 'inactivo';
  const BLOQUEADO = 'bloqueado';

  private static $transiciones = [
    self::BORRADOR => [self::PENDIENTE],
    self::PENDIENTE => [self::EN_REVISION, self::APROBADO, self::RECHAZADO, self::REQUIERE_DOCUMENTOS],
    self::EN_REVISION => [self::APROBADO, self::RECHAZADO, self::REQUIERE_DOCUMENTOS],
    self::REQUIERE_DOCUMENTOS => [self::EN_REVISION, self::PENDIENTE],
    self::APROBADO => [self::SUSPENDIDO, self::INACTIVO, self::BLOQUEADO],
    self::SUSPENDIDO => [self::APROBADO, self::BLOQUEADO],
    self::INACTIVO => [self::APROBADO],
    self::RECHAZADO => [self::PENDIENTE],
    self::BLOQUEADO => [],
  ];

  public static function todos() {
    return array_keys(self::$transiciones);
  }

  public static function es_valido($estado) {
    return in_array($estado, self::todos(), true);
  }

  public static function transicion_permitida($actual, $siguiente) {
    if (!self::es_valido($actual) || !self::es_valido($siguiente)) return false;
    if ($actual === $siguiente) return true; // idempotente, igual que otros modulos del monorepo
    return in_array($siguiente, self::$transiciones[$actual] ?? [], true);
  }

  public static function etiqueta($estado) {
    $etiquetas = [
      self::BORRADOR => 'Borrador',
      self::PENDIENTE => 'Pendiente de revisión',
      self::EN_REVISION => 'En revisión',
      self::REQUIERE_DOCUMENTOS => 'Requiere documentos',
      self::APROBADO => 'Aprobado',
      self::RECHAZADO => 'Rechazado',
      self::SUSPENDIDO => 'Suspendido',
      self::INACTIVO => 'Inactivo',
      self::BLOQUEADO => 'Bloqueado',
    ];
    return $etiquetas[$estado] ?? $estado;
  }

  /** Estados desde los que el perfil puede quedar publicado (sujeto ademas a "activo"). */
  public static function es_estado_publicable($estado) {
    return $estado === self::APROBADO;
  }
}
