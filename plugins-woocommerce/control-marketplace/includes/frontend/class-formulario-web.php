<?php
/**
 * Datos para el formulario de postulacion hecho en HTML (widget HTML de
 * Elementor, docs/formularios-web/trabaja-con-nosotros.html).
 *
 * El HTML se copia y pega tal cual entre el WordPress local y produccion, asi
 * que no puede traer nada que cambie por sitio: el nonce, los ids de
 * habilidades y zonas, los tipos de documento y la URL de envio los pide aqui
 * por admin-ajax.php al cargar la pagina. Ademas, como la pagina la guarda la
 * cache (LiteSpeed), un nonce escrito en el HTML venceria en horas; pedido
 * por AJAX siempre esta vigente.
 *
 * El envio sigue siendo el mismo de [clmk_registro_operario]: POST a
 * admin-post.php (CLMK_Registro::procesar_registro), que vuelve a la pagina
 * con ?clmk_msg=<token>. El HTML lee ese mensaje con la segunda accion.
 *
 *   clmk_formulario_registro  -> configuracion del formulario
 *   clmk_formulario_mensaje   -> resultado del envio (token de un solo uso)
 */

if (!defined('ABSPATH')) exit;

class CLMK_Formulario_Web {
  public static function init() {
    foreach (['clmk_formulario_registro' => 'configuracion', 'clmk_formulario_mensaje' => 'mensaje'] as $accion => $metodo) {
      add_action('wp_ajax_'.$accion, [__CLASS__, $metodo]);
      add_action('wp_ajax_nopriv_'.$accion, [__CLASS__, $metodo]);
    }
  }

  /** Nunca se guarda en cache: el nonce y el mensaje son de esta visita. */
  private static function sin_cache() {
    nocache_headers();
    do_action('litespeed_control_set_nocache', 'formulario de postulacion');
  }

  private static function terminos($taxonomia) {
    $terminos = get_terms(['taxonomy' => $taxonomia, 'hide_empty' => false, 'orderby' => 'name']);
    if (is_wp_error($terminos)) return [];
    return array_map(function ($t) {
      return ['id' => (int) $t->term_id, 'nombre' => (string) $t->name];
    }, $terminos);
  }

  private static function documentos(array $tipos) {
    return array_values(array_map(function ($tipo) {
      return ['tipo' => (string) $tipo, 'etiqueta' => CLMK_Documentos::etiqueta_tipo($tipo)];
    }, array_filter($tipos, function ($tipo) {
      return $tipo !== 'foto';
    })));
  }

  public static function configuracion() {
    self::sin_cache();

    $usuario = wp_get_current_user();
    if ($usuario->exists() && in_array(CLMK_Roles::ROLE, (array) $usuario->roles, true)) {
      wp_send_json([
        'ok' => true,
        'puede_postularse' => false,
        'mensaje' => 'Ya tienes una cuenta de trabajador con nosotros. Si te pedimos documentos, te escribimos por correo.',
      ]);
    }

    $tipos_doc = [];
    foreach (CLMK_Operario_Repo::tipos_identificacion() as $valor => $etiqueta) {
      $tipos_doc[] = ['valor' => (string) $valor, 'etiqueta' => (string) $etiqueta];
    }
    $hoy = current_time('timestamp');

    wp_send_json([
      'ok' => true,
      'puede_postularse' => true,
      'accion_url' => admin_url('admin-post.php'),
      'accion' => 'clmk_registro_operario',
      'nonce' => wp_create_nonce(CLMK_Registro::NONCE_REGISTRO),
      'tipos_doc' => $tipos_doc,
      'habilidades' => self::terminos(CLMK_Taxonomias::HABILIDAD),
      'zonas' => self::terminos(CLMK_Taxonomias::ZONA),
      'documentos_requeridos' => self::documentos(CLMK_Documentos::tipos_requeridos()),
      'documentos_opcionales' => self::documentos(CLMK_Documentos::tipos_opcionales()),
      'max_mb' => (int) floor(CLMK_Documentos::MAX_BYTES / 1048576),
      'nacimiento_min' => gmdate('Y-m-d', strtotime('-100 years', $hoy)),
      'nacimiento_max' => gmdate('Y-m-d', strtotime('-18 years', $hoy)),
      'politica_url' => function_exists('get_privacy_policy_url') ? (string) get_privacy_policy_url() : '',
    ]);
  }

  public static function mensaje() {
    self::sin_cache();
    $token = isset($_REQUEST['token']) ? sanitize_text_field(wp_unslash($_REQUEST['token'])) : '';
    $mensaje = CLMK_Registro::tomar_mensaje($token);
    wp_send_json([
      'ok' => (bool) $mensaje,
      'tipo' => $mensaje ? (string) $mensaje['tipo'] : null,
      'texto' => $mensaje ? (string) $mensaje['texto'] : null,
    ]);
  }
}
