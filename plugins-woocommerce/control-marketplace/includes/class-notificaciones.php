<?php
/**
 * Notificaciones por correo del dominio de operarios. Envoltorio delgado
 * sobre wp_mail -sin cola, sin reintentos-: los eventos de negocio siguen
 * ocurriendo aunque el correo falle (wp_mail no lanza excepcion, solo
 * devuelve false), asi que nunca se usa como condicion de una transaccion.
 *
 * Canales futuros (WhatsApp, push a ControlApp) se añaden como métodos
 * nuevos en esta misma clase cuando existan, sin tocar quien las invoca.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Notificaciones {
  public static function registro_recibido($operario) {
    $user = get_userdata($operario->user_id);
    if (!$user) return;

    self::enviar(
      $user->user_email,
      'Recibimos tu registro como operario — Control SAS',
      "Hola {$operario->nombres},\n\n"
      ."Recibimos tu solicitud para unirte como operario de Control SAS. "
      ."Un administrador revisará tu información y tus documentos; te avisaremos por este "
      ."mismo correo cuando haya una decisión.\n\n"
      ."Gracias por tu interés."
    );
  }

  public static function estado_cambiado($operario, $estado_anterior, $estado_nuevo, $observaciones = '') {
    $user = get_userdata($operario->user_id);
    if (!$user) return;

    $cuerpos = [
      CLMK_Estados::APROBADO =>
        "¡Buenas noticias, {$operario->nombres}! Tu perfil de operario fue aprobado y ya puede "
        ."aparecer en las reservas de Control SAS.",
      CLMK_Estados::RECHAZADO =>
        "Hola {$operario->nombres}. Tu solicitud como operario no fue aprobada por ahora.",
      CLMK_Estados::REQUIERE_DOCUMENTOS =>
        "Hola {$operario->nombres}. Necesitamos que ajustes o completes algunos documentos "
        ."antes de continuar con la revisión.",
      CLMK_Estados::SUSPENDIDO =>
        "Hola {$operario->nombres}. Tu perfil de operario fue suspendido temporalmente.",
      CLMK_Estados::INACTIVO =>
        "Hola {$operario->nombres}. Tu perfil de operario quedó marcado como inactivo.",
      CLMK_Estados::BLOQUEADO =>
        "Hola {$operario->nombres}. Tu perfil de operario fue bloqueado.",
    ];

    $cuerpo = $cuerpos[$estado_nuevo] ?? "Hola {$operario->nombres}. El estado de tu perfil cambió a: ".CLMK_Estados::etiqueta($estado_nuevo).".";
    if (trim((string) $observaciones) !== '') {
      $cuerpo .= "\n\nObservaciones del equipo de revisión:\n".$observaciones;
    }

    self::enviar(
      $user->user_email,
      'Actualización sobre tu perfil de operario — Control SAS',
      $cuerpo
    );
  }

  public static function solicitar_calificacion($reserva) {
    if (!$reserva || !$reserva->customer_id) return;
    $cliente = get_userdata($reserva->customer_id);
    if (!$cliente) return;

    $producto = function_exists('wc_get_product') ? wc_get_product($reserva->product_id) : null;
    $nombre_servicio = $producto ? $producto->get_name() : 'tu servicio';
    $url = add_query_arg('reserva_id', $reserva->id, apply_filters('clmk_url_calificar', home_url('/calificar-operario/')));

    self::enviar(
      $cliente->user_email,
      '¿Cómo estuvo tu servicio? — Control SAS',
      "Hola,\n\nTu servicio \"{$nombre_servicio}\" quedó marcado como completado. "
      ."Nos ayudaría mucho que calificaras al operario que te atendió:\n\n{$url}\n\nGracias."
    );
  }

  public static function reserva_asignada($reserva, $operario) {
    $user = $operario ? get_userdata($operario->user_id) : null;
    if (!$reserva || !$user) return;

    $producto = function_exists('wc_get_product') ? wc_get_product($reserva->product_id) : null;
    $nombre_servicio = $producto ? $producto->get_name() : 'un servicio';
    $panel = function_exists('wc_get_account_endpoint_url') ? wc_get_account_endpoint_url(CLMK_Panel_Operario::ENDPOINT) : home_url('/mi-cuenta/');

    self::enviar(
      $user->user_email,
      'Te asignamos un servicio — Control SAS',
      "Hola {$operario->nombres},\n\n"
      ."Te asignamos el servicio \"{$nombre_servicio}\" para el {$reserva->fecha}"
      .self::franja($reserva).".\n\n"
      ."Revisa los detalles y los datos del cliente en tu panel de operario:\n{$panel}\n\n"
      ."Si no puedes atenderlo, avísanos cuanto antes para reasignarlo."
    );
  }

  public static function reserva_retirada($reserva, $operario) {
    $user = $operario ? get_userdata($operario->user_id) : null;
    if (!$reserva || !$user) return;

    $producto = function_exists('wc_get_product') ? wc_get_product($reserva->product_id) : null;
    $nombre_servicio = $producto ? $producto->get_name() : 'un servicio';

    self::enviar(
      $user->user_email,
      'Cambio en tus servicios — Control SAS',
      "Hola {$operario->nombres},\n\n"
      ."El servicio \"{$nombre_servicio}\" del {$reserva->fecha} ya no está a tu cargo. "
      ."No tienes que hacer nada más con ese servicio."
    );
  }

  private static function franja($reserva) {
    if (!$reserva->hora_inicio || !$reserva->hora_fin) return '';
    return ' de '.substr($reserva->hora_inicio, 0, 5).' a '.substr($reserva->hora_fin, 0, 5);
  }

  public static function nueva_solicitud_para_admin($operario) {
    $admin_email = get_option('admin_email');
    if (!$admin_email) return;

    self::enviar(
      $admin_email,
      'Nueva solicitud de operario pendiente de revisión',
      "Hay una nueva solicitud de operario pendiente de revisión: {$operario->nombres} {$operario->apellidos}.\n\n"
      ."Revísala desde Marketplace > Solicitudes en el escritorio de WordPress."
    );
  }

  private static function enviar($destinatario, $asunto, $cuerpo) {
    if (!$destinatario) return false;
    return wp_mail(sanitize_email($destinatario), sanitize_text_field($asunto), $cuerpo);
  }
}
