<?php
/**
 * Rol de operario independiente del marketplace. Reutiliza el sistema de
 * roles y capabilities de WordPress -nunca gestionamos contrasenas a mano ni
 * reimplementamos autenticacion.
 *
 * Las capabilities aqui son deliberadamente minimas: el operario solo puede
 * gestionar SU PROPIO perfil, documentos y disponibilidad. Esa restriccion de
 * "propio" no la da la capability en si (WordPress no la expresa a este
 * nivel para tablas propias) sino el codigo de cada endpoint/pantalla, que
 * siempre debe cruzar el user_id de la sesion contra el operario_id objetivo
 * antes de escribir.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Roles {
  const ROLE = 'clmk_operario';

  const CAP_REVIEW = 'clmk_review_operario';
  const CAP_MANAGE = 'clmk_manage_marketplace';

  public static function register() {
    if (!get_role(self::ROLE)) {
      add_role(self::ROLE, 'Operario (Marketplace)', [
        'read' => true,
        'clmk_manage_own_profile' => true,
        'clmk_upload_documento' => true,
        'clmk_manage_own_disponibilidad' => true,
      ]);
    }

    $admin = get_role('administrator');
    if ($admin && !$admin->has_cap(self::CAP_REVIEW)) {
      $admin->add_cap(self::CAP_REVIEW);
      $admin->add_cap(self::CAP_MANAGE);
    }
  }
}
