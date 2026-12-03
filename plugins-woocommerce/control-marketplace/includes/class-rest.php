<?php
/**
 * Namespace REST propio del marketplace: clmk/v1. Arranca en Fase 5 con el
 * unico endpoint que el selector de operario necesita en el momento; Fase 9
 * añade el resto (operarios, disponibilidad, reservas, calificaciones,
 * documentos) sobre esta misma clase para que ControlApp consuma todo desde
 * un solo namespace versionado.
 *
 * Toda ruta declara permission_callback explicito. Las que son publicas lo
 * son porque devuelven exactamente los mismos campos que ya expone el
 * directorio publico (CLMK_Perfil_Publico) -nunca la fila completa de
 * wp_clmk_operario.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Rest {
  const NAMESPACE_ = 'clmk/v1';

  public static function init() {
    add_action('rest_api_init', [__CLASS__, 'registrar_rutas']);
  }

  public static function registrar_rutas() {
    register_rest_route(self::NAMESPACE_, '/productos/(?P<id>\d+)/operarios-disponibles', [
      'methods' => WP_REST_Server::READABLE,
      'callback' => [__CLASS__, 'operarios_disponibles_para_producto'],
      'permission_callback' => [__CLASS__, 'operarios_publicos'],
      'args' => [
        'id' => ['required' => true, 'type' => 'integer'],
        'fecha' => ['required' => true, 'type' => 'string'],
        'slot' => ['required' => false, 'type' => 'string'],
      ],
    ]);

    register_rest_route(self::NAMESPACE_, '/habilidades', [
      'methods' => WP_REST_Server::READABLE,
      'callback' => [__CLASS__, 'listar_habilidades'],
      'permission_callback' => '__return_true',
    ]);

    register_rest_route(self::NAMESPACE_, '/operarios', [
      'methods' => WP_REST_Server::READABLE,
      'callback' => [__CLASS__, 'listar_operarios'],
      'permission_callback' => [__CLASS__, 'operarios_publicos'],
    ]);

    register_rest_route(self::NAMESPACE_, '/operarios/(?P<id>\d+)', [
      'methods' => WP_REST_Server::READABLE,
      'callback' => [__CLASS__, 'obtener_operario'],
      'permission_callback' => [__CLASS__, 'operarios_publicos'],
    ]);

    register_rest_route(self::NAMESPACE_, '/operarios/(?P<id>\d+)/disponibilidad', [
      'methods' => WP_REST_Server::READABLE,
      'callback' => [__CLASS__, 'disponibilidad_operario'],
      'permission_callback' => [__CLASS__, 'operarios_publicos'],
    ]);

    register_rest_route(self::NAMESPACE_, '/operarios/(?P<id>\d+)/documentos', [
      'methods' => WP_REST_Server::READABLE,
      'callback' => [__CLASS__, 'listar_documentos_operario'],
      'permission_callback' => [__CLASS__, 'autenticado_con_clave_woo'],
    ]);

    register_rest_route(self::NAMESPACE_, '/documentos/(?P<id>\d+)/descargar', [
      'methods' => WP_REST_Server::READABLE,
      'callback' => [__CLASS__, 'descargar_documento'],
      'permission_callback' => [__CLASS__, 'autenticado_con_clave_woo'],
    ]);

    register_rest_route(self::NAMESPACE_, '/calificaciones', [
      'methods' => WP_REST_Server::READABLE,
      'callback' => [__CLASS__, 'listar_calificaciones'],
      'permission_callback' => [__CLASS__, 'operarios_publicos'],
    ]);

    register_rest_route(self::NAMESPACE_, '/reservas', [
      'methods' => WP_REST_Server::READABLE,
      'callback' => [__CLASS__, 'listar_reservas'],
      'permission_callback' => [__CLASS__, 'autenticado_con_clave_woo'],
    ]);

    register_rest_route(self::NAMESPACE_, '/reservas/(?P<id>\d+)', [
      'methods' => WP_REST_Server::READABLE,
      'callback' => [__CLASS__, 'obtener_reserva'],
      'permission_callback' => [__CLASS__, 'autenticado_con_clave_woo'],
    ]);

    register_rest_route(self::NAMESPACE_, '/reservas/(?P<id>\d+)/estado', [
      'methods' => WP_REST_Server::CREATABLE,
      'callback' => [__CLASS__, 'cambiar_estado_reserva'],
      'permission_callback' => [__CLASS__, 'autenticado_con_clave_woo'],
    ]);

    // Postulaciones para la pantalla de solo lectura de ControlApp
    // ("Solicitudes de la web"): datos de contacto y documentos en Drive.
    register_rest_route(self::NAMESPACE_, '/postulaciones', [
      'methods' => WP_REST_Server::READABLE,
      'callback' => [__CLASS__, 'listar_postulaciones'],
      'permission_callback' => [__CLASS__, 'autenticado_con_clave_woo'],
    ]);
    // Gestion desde ControlApp: marcar "ya la revisamos" ({revisada, por})
    // y borrar una postulacion ({por}). Aprobar o rechazar sigue en wp-admin.
    register_rest_route(self::NAMESPACE_, '/postulaciones/(?P<id>\d+)/revision', [
      'methods' => WP_REST_Server::CREATABLE,
      'callback' => [__CLASS__, 'revision_postulacion'],
      'permission_callback' => [__CLASS__, 'autenticado_con_clave_woo'],
    ]);
    register_rest_route(self::NAMESPACE_, '/postulaciones/(?P<id>\d+)', [
      'methods' => WP_REST_Server::DELETABLE,
      'callback' => [__CLASS__, 'eliminar_postulacion'],
      'permission_callback' => [__CLASS__, 'autenticado_con_clave_woo'],
    ]);

    // Asignacion interna (el cliente ya no elige operario). Body:
    // {operario_id: int (0 = quitar), forzar?: bool}.
    register_rest_route(self::NAMESPACE_, '/reservas/(?P<id>\d+)/operario', [
      'methods' => WP_REST_Server::CREATABLE,
      'callback' => [__CLASS__, 'asignar_operario_reserva'],
      'permission_callback' => [__CLASS__, 'autenticado_con_clave_woo'],
    ]);
  }

  /**
   * Mismo esquema de autenticacion que ya usa cl-servicios-reserva para su
   * endpoint de claim (can_create_claim en code.php): Basic auth con un par
   * de claves REST de WooCommerce (ck_/cs_) que tenga permiso de escritura y
   * pertenezca a un usuario con manage_woocommerce. ControlApp ya envia este
   * mismo header en wooFetch.ts -no se introduce un tipo de credencial
   * nuevo, se reutiliza la que ya existe.
   */
  public static function autenticado_con_clave_woo($request) {
    if (current_user_can('manage_woocommerce')) return true;

    $autorizacion = trim((string) $request->get_header('authorization'));
    if (stripos($autorizacion, 'basic ') !== 0) {
      return new WP_Error('clmk_no_autorizado', 'No autorizado.', ['status' => 401]);
    }

    $decodificado = base64_decode(substr($autorizacion, 6), true);
    if (!$decodificado || strpos($decodificado, ':') === false) {
      return new WP_Error('clmk_credenciales_invalidas', 'Credenciales inválidas.', ['status' => 401]);
    }
    [$consumer_key, $consumer_secret] = explode(':', $decodificado, 2);
    if (strpos($consumer_key, 'ck_') !== 0 || strpos($consumer_secret, 'cs_') !== 0) {
      return new WP_Error('clmk_credenciales_invalidas', 'Credenciales inválidas.', ['status' => 401]);
    }

    global $wpdb;
    $fila = $wpdb->get_row($wpdb->prepare(
      "SELECT user_id, consumer_secret, permissions FROM {$wpdb->prefix}woocommerce_api_keys WHERE consumer_key = %s LIMIT 1",
      wc_api_hash($consumer_key)
    ));
    if (!$fila || !hash_equals((string) $fila->consumer_secret, (string) $consumer_secret)) {
      return new WP_Error('clmk_credenciales_invalidas', 'Credenciales inválidas.', ['status' => 401]);
    }
    if (!user_can((int) $fila->user_id, 'manage_woocommerce')) {
      return new WP_Error('clmk_sin_permiso', 'La credencial no tiene permiso suficiente.', ['status' => 403]);
    }

    return true;
  }

  public static function listar_habilidades() {
    $terminos = get_terms(['taxonomy' => CLMK_Taxonomias::HABILIDAD, 'hide_empty' => false]);
    if (is_wp_error($terminos)) return [];
    return array_map(function ($t) {
      return ['id' => $t->term_id, 'nombre' => $t->name, 'padre' => $t->parent ?: null];
    }, $terminos);
  }

  public static function listar_operarios($request) {
    if (CLMK_Rate_Limit::excedido('operarios_lista', 120, MINUTE_IN_SECONDS)) {
      return new WP_Error('clmk_rate_limited', 'Demasiadas solicitudes.', ['status' => 429]);
    }

    $servicio_id = absint($request->get_param('servicio') ?? 0);
    $zona_id = absint($request->get_param('zona') ?? 0);
    $pagina = max(1, absint($request->get_param('pagina') ?? 1));
    $por_pagina = min(50, max(1, absint($request->get_param('por_pagina') ?? 20)));

    $tax_query = [];
    if ($servicio_id) {
      $habilidad_ids = CLMK_Taxonomias::habilidades_de_producto($servicio_id);
      if (!empty($habilidad_ids)) {
        $tax_query[] = ['taxonomy' => CLMK_Taxonomias::HABILIDAD, 'field' => 'term_id', 'terms' => $habilidad_ids];
      }
    }
    if ($zona_id) {
      $tax_query[] = ['taxonomy' => CLMK_Taxonomias::ZONA, 'field' => 'term_id', 'terms' => [$zona_id]];
    }

    $consulta = new WP_Query([
      'post_type' => CLMK_CPT::TYPE,
      'post_status' => 'publish',
      'posts_per_page' => $por_pagina,
      'paged' => $pagina,
      'meta_key' => 'clmk_score',
      'orderby' => ['meta_value_num' => 'DESC', 'date' => 'DESC'],
      'tax_query' => $tax_query,
      'no_found_rows' => true,
      'ignore_sticky_posts' => true,
    ]);

    $post_ids = wp_list_pluck($consulta->posts, 'ID');
    $operarios = CLMK_Operario_Repo::listar_publicos_por_post_ids($post_ids);

    $fecha = sanitize_text_field($request->get_param('fecha') ?? '');
    $hora = sanitize_text_field($request->get_param('hora') ?? '');
    if ($fecha && preg_match('/^\d{4}-\d{2}-\d{2}$/', $fecha)) {
      // "hora" es el inicio deseado; sin una hora de fin explicita se asume
      // una duracion por defecto de 60 minutos (ajustable con
      // ?duracion_minutos=). Sin "hora", se evalua el dia completo.
      $hora_inicio = null;
      $hora_fin = null;
      if (preg_match('/^\d{2}:\d{2}$/', $hora)) {
        $duracion = max(1, absint($request->get_param('duracion_minutos') ?? 60));
        $minutos_inicio = ((int) substr($hora, 0, 2)) * 60 + (int) substr($hora, 3, 2);
        $hora_inicio = $hora;
        $hora_fin = sprintf('%02d:%02d', intdiv(min(1439, $minutos_inicio + $duracion), 60), min(1439, $minutos_inicio + $duracion) % 60);
      }

      $ids = wp_list_pluck($operarios, 'id');
      $ids_disponibles = array_flip(CLMK_Disponibilidad::filtrar_disponibles($ids, $fecha, $hora_inicio, $hora_fin));
      $operarios = array_values(array_filter($operarios, function ($o) use ($ids_disponibles) {
        return isset($ids_disponibles[(int) $o->id]);
      }));
    }

    return array_map(['CLMK_Perfil_Publico', 'datos_publicos'], $operarios);
  }

  public static function obtener_operario($request) {
    $operario = CLMK_Operario_Repo::obtener(absint($request['id']));
    if (!$operario || $operario->estado !== CLMK_Estados::APROBADO || !$operario->activo) {
      return new WP_Error('clmk_no_encontrado', 'Operario no encontrado.', ['status' => 404]);
    }
    return CLMK_Perfil_Publico::datos_publicos($operario);
  }

  public static function disponibilidad_operario($request) {
    $operario = CLMK_Operario_Repo::obtener(absint($request['id']));
    if (!$operario || $operario->estado !== CLMK_Estados::APROBADO || !$operario->activo) {
      return new WP_Error('clmk_no_encontrado', 'Operario no encontrado.', ['status' => 404]);
    }

    $desde = sanitize_text_field($request->get_param('desde') ?? current_time('Y-m-d'));
    $hasta = sanitize_text_field($request->get_param('hasta') ?? '');
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $desde)) {
      return new WP_Error('clmk_fecha_invalida', 'El parámetro "desde" debe usar el formato YYYY-MM-DD.', ['status' => 400]);
    }
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $hasta)) {
      $hasta = gmdate('Y-m-d', strtotime($desde.' +13 days'));
    }

    // Acotado a 60 dias para no convertir esto en un barrido arbitrariamente
    // caro: quien necesite un rango mayor pagina la consulta.
    $inicio_ts = strtotime($desde);
    $fin_ts = min(strtotime($hasta), strtotime($desde.' +60 days'));

    $dias = [];
    for ($ts = $inicio_ts; $ts <= $fin_ts; $ts += DAY_IN_SECONDS) {
      $fecha = gmdate('Y-m-d', $ts);
      $dias[] = ['fecha' => $fecha, 'disponible' => self::tiene_algun_hueco($operario->id, $fecha)];
    }

    return $dias;
  }

  /**
   * "Alguna hora libre ese dia" ya lo resuelve esta_disponible() cuando se
   * le pasan hora_inicio/hora_fin en null (evalua cada ventana declarada,
   * no exige cubrir el dia completo). No se duplica esa logica aqui.
   */
  private static function tiene_algun_hueco($operario_id, $fecha) {
    return CLMK_Disponibilidad::esta_disponible($operario_id, $fecha, null, null);
  }

  public static function listar_documentos_operario($request) {
    $operario_id = absint($request['id']);
    $documentos = CLMK_Documentos::listar_por_operario($operario_id);
    return array_map(function ($d) {
      return [
        'id' => (int) $d->id,
        'tipo' => $d->tipo,
        'mime' => $d->mime,
        'tamano' => (int) $d->tamano,
        'estado' => $d->estado,
        'creado_en' => $d->creado_en,
      ];
    }, $documentos);
  }

  public static function descargar_documento($request) {
    $documento = CLMK_Documentos::obtener(absint($request['id']));
    if (!$documento) return new WP_Error('clmk_no_encontrado', 'Documento no encontrado.', ['status' => 404]);

    CLMK_Auditoria::registrar('documento.descargado_via_api', 'documento', $documento->id);
    CLMK_Documentos::stream_archivo($documento); // termina la ejecucion (exit)
  }

  public static function listar_calificaciones($request) {
    $operario_id = absint($request->get_param('operario') ?? 0);
    if (!$operario_id) return new WP_Error('clmk_falta_operario', 'Indica el operario con ?operario=ID.', ['status' => 400]);

    return array_map(function ($c) {
      return [
        'id' => (int) $c->id,
        'puntuacion' => (int) $c->puntuacion,
        'puntualidad' => $c->puntualidad !== null ? (int) $c->puntualidad : null,
        'calidad' => $c->calidad !== null ? (int) $c->calidad : null,
        'atencion' => $c->atencion !== null ? (int) $c->atencion : null,
        'presentacion' => $c->presentacion !== null ? (int) $c->presentacion : null,
        'comentario' => $c->comentario,
        'creado_en' => $c->creado_en,
      ];
    }, CLMK_Calificaciones::listar_publicas($operario_id, 50));
  }

  public static function listar_reservas($request) {
    global $wpdb;
    $tabla = $wpdb->prefix.'clmk_reserva';
    $where = ['1=1'];
    $params = [];

    $operario_id = absint($request->get_param('operario_id') ?? 0);
    if ($operario_id) { $where[] = 'operario_id = %d'; $params[] = $operario_id; }
    // ControlApp comprueba asi que el servicio de una orden ya termino.
    $order_id = absint($request->get_param('order_id') ?? 0);
    if ($order_id) { $where[] = 'order_id = %d'; $params[] = $order_id; }
    if (rest_sanitize_boolean($request->get_param('sin_operario') ?? false)) $where[] = 'operario_id IS NULL';

    $estado = sanitize_key($request->get_param('estado') ?? '');
    if ($estado && CLMK_Reserva_Estados::es_valido($estado)) { $where[] = 'estado = %s'; $params[] = $estado; }

    $desde = sanitize_text_field($request->get_param('desde') ?? '');
    if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $desde)) { $where[] = 'fecha >= %s'; $params[] = $desde; }

    $hasta = sanitize_text_field($request->get_param('hasta') ?? '');
    if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $hasta)) { $where[] = 'fecha <= %s'; $params[] = $hasta; }

    $por_pagina = min(100, max(1, absint($request->get_param('por_pagina') ?? 50)));
    $pagina = max(1, absint($request->get_param('pagina') ?? 1));
    $params[] = $por_pagina;
    $params[] = ($pagina - 1) * $por_pagina;

    $sql = "SELECT * FROM {$tabla} WHERE ".implode(' AND ', $where)." ORDER BY fecha DESC LIMIT %d OFFSET %d";
    $filas = $wpdb->get_results($wpdb->prepare($sql, $params));

    return array_map([__CLASS__, 'dto_reserva'], $filas);
  }

  public static function obtener_reserva($request) {
    $reserva = CLMK_Reservas::obtener(absint($request['id']));
    if (!$reserva) return new WP_Error('clmk_no_encontrado', 'Reserva no encontrada.', ['status' => 404]);
    return self::dto_reserva($reserva);
  }

  private static function dto_reserva($reserva) {
    return [
      'id' => (int) $reserva->id,
      'order_id' => (int) $reserva->order_id,
      'product_id' => (int) $reserva->product_id,
      'operario_id' => $reserva->operario_id ? (int) $reserva->operario_id : null,
      'customer_id' => $reserva->customer_id ? (int) $reserva->customer_id : null,
      'fecha' => $reserva->fecha,
      'hora_inicio' => $reserva->hora_inicio,
      'hora_fin' => $reserva->hora_fin,
      'estado' => $reserva->estado,
      'actualizado_en' => $reserva->actualizado_en,
    ];
  }

  public static function cambiar_estado_reserva($request) {
    $reserva_id = absint($request['id']);
    $nuevo_estado = sanitize_key($request->get_param('estado') ?? '');
    $motivo = sanitize_text_field($request->get_param('motivo') ?? '');

    $resultado = CLMK_Reservas::cambiar_estado($reserva_id, $nuevo_estado, null, $motivo);
    if (is_wp_error($resultado)) {
      $status = $resultado->get_error_code() === 'clmk_reserva_no_encontrada' ? 404 : 400;
      $resultado->add_data(['status' => $status]);
      return $resultado;
    }

    return self::dto_reserva(CLMK_Reservas::obtener($reserva_id));
  }

  /**
   * Las rutas publicas de operarios (listado, perfil, disponibilidad,
   * calificaciones y "operarios disponibles" del selector) solo responden si
   * el directorio publico o la eleccion de operario estan activos. Hoy
   * ninguno lo esta: la pagina de trabajadores es solo para postularse.
   */
  public static function operarios_publicos() {
    if (CLMK_Directorio::publico() || CLMK_Selector::cliente_elige_operario()) return true;
    return new WP_Error('clmk_no_disponible', 'No disponible.', ['status' => 404]);
  }

  public static function listar_postulaciones($request) {
    $estado = sanitize_key((string) ($request->get_param('estado') ?? ''));
    $pagina = max(1, absint($request->get_param('pagina') ?? 1));
    $por_pagina = 20;
    $filtros = CLMK_Estados::es_valido($estado) ? ['estado' => $estado] : [];
    $revision = sanitize_key((string) ($request->get_param('revision') ?? ''));
    if ($revision === 'pendientes') $filtros['revisada'] = false;
    if ($revision === 'revisadas') $filtros['revisada'] = true;

    $items = [];
    foreach (CLMK_Operario_Repo::listar($filtros, $pagina, $por_pagina) as $operario) {
      $items[] = self::dto_postulacion($operario);
    }
    return [
      'items' => $items,
      'total' => CLMK_Operario_Repo::contar($filtros),
      'pagina' => $pagina,
      'por_pagina' => $por_pagina,
    ];
  }

  private static function dto_postulacion($operario) {
    $usuario = get_userdata((int) $operario->user_id);
    $num_doc = (string) CLMK_Crypto::desencriptar($operario->num_doc_cifrado);
    $nombres_terminos = function ($taxonomia) use ($operario) {
      if (!$operario->post_id) return [];
      $terminos = wp_get_post_terms((int) $operario->post_id, $taxonomia, ['fields' => 'names']);
      return is_wp_error($terminos) ? [] : array_values($terminos);
    };

    $documentos = [];
    foreach (CLMK_Documentos::listar_por_operario($operario->id) as $documento) {
      $drive_id = CLMK_Documentos::drive_file_id($documento->ruta_relativa);
      $pendiente = CLMK_Documentos::en_cola_drive($documento->ruta_relativa);
      $documentos[] = [
        'tipo' => (string) $documento->tipo,
        'etiqueta' => CLMK_Documentos::etiqueta_tipo($documento->tipo),
        'drive_file_id' => $drive_id ?: null,
        'mime' => (string) $documento->mime,
        'nombre_original' => (string) $documento->nombre_original,
        'estado' => (string) $documento->estado,
        'en_servidor' => !$drive_id && !$pendiente,
        'pendiente' => $pendiente,
      ];
    }

    $revision = CLMK_Operario_Repo::revision($operario);

    return [
      'id' => (int) $operario->id,
      'nombres' => (string) $operario->nombres,
      'apellidos' => (string) $operario->apellidos,
      'telefono' => (string) $operario->telefono,
      'correo' => $usuario ? (string) $usuario->user_email : '',
      'tipo_doc' => (string) $operario->tipo_doc,
      // Nunca el numero completo: solo los ultimos 4 digitos.
      'num_doc_ultimos4' => $num_doc !== '' ? substr(preg_replace('/\D/', '', $num_doc), -4) : '',
      'habilidades' => $nombres_terminos(CLMK_Taxonomias::HABILIDAD),
      'zonas' => $nombres_terminos(CLMK_Taxonomias::ZONA),
      'estado' => (string) $operario->estado,
      'estado_etiqueta' => CLMK_Estados::etiqueta($operario->estado),
      'observaciones_admin' => (string) $operario->observaciones_admin,
      'creado_en' => $operario->creado_en ? gmdate('c', strtotime($operario->creado_en.' UTC')) : null,
      'documentos' => $documentos,
      'revisada' => $revision !== null,
      'revisada_en' => $revision ? gmdate('c', strtotime($revision['en'].' UTC')) : null,
      'revisada_por' => $revision ? (string) ($revision['por'] ?? '') : null,
    ];
  }

  /** Nombre de quien hizo el cambio en ControlApp (solo para el historial). */
  private static function actor_controlapp($request) {
    return mb_substr(sanitize_text_field((string) ($request->get_param('por') ?? '')), 0, 120);
  }

  public static function revision_postulacion($request) {
    $operario = CLMK_Operario_Repo::marcar_revision(
      absint($request['id']),
      rest_sanitize_boolean($request->get_param('revisada')),
      self::actor_controlapp($request)
    );
    if (is_wp_error($operario)) return $operario;
    return self::dto_postulacion($operario);
  }

  public static function eliminar_postulacion($request) {
    $resultado = CLMK_Operario_Repo::eliminar(absint($request['id']), self::actor_controlapp($request));
    if (is_wp_error($resultado)) return $resultado;
    return ['eliminado' => true, 'drive_file_ids' => array_values($resultado['drive_file_ids'])];
  }

  public static function asignar_operario_reserva($request) {
    $reserva_id = absint($request['id']);
    $operario_id = absint($request->get_param('operario_id') ?? 0);
    $forzar = rest_sanitize_boolean($request->get_param('forzar') ?? false);

    $resultado = CLMK_Reservas::asignar_operario($reserva_id, $operario_id, $forzar);
    if (is_wp_error($resultado)) {
      $codigo = $resultado->get_error_code();
      $status = $codigo === 'clmk_reserva_no_encontrada' ? 404 : ($codigo === 'clmk_operario_ocupado' || $codigo === 'clmk_lock_no_disponible' ? 409 : 400);
      $resultado->add_data(['status' => $status]);
      return $resultado;
    }

    return self::dto_reserva(CLMK_Reservas::obtener($reserva_id));
  }

  public static function operarios_disponibles_para_producto($request) {
    if (CLMK_Rate_Limit::excedido('operarios_disponibles', 120, MINUTE_IN_SECONDS)) {
      return new WP_Error('clmk_rate_limited', 'Demasiadas solicitudes. Intenta de nuevo en un momento.', ['status' => 429]);
    }

    $product_id = absint($request['id']);
    $fecha = sanitize_text_field($request->get_param('fecha') ?? '');
    $slot = sanitize_key($request->get_param('slot') ?? '');

    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $fecha)) {
      return new WP_Error('clmk_fecha_invalida', 'La fecha debe usar el formato YYYY-MM-DD.', ['status' => 400]);
    }
    if (!function_exists('wc_get_product') || !wc_get_product($product_id)) {
      return new WP_Error('clmk_producto_no_encontrado', 'El servicio no existe.', ['status' => 404]);
    }
    if (get_post_meta($product_id, '_clsr_enabled', true) !== 'yes') {
      return []; // no es un servicio con reserva: no hay nada que ofrecer.
    }

    $habilidad_ids = CLMK_Taxonomias::habilidades_de_producto($product_id);
    if (empty($habilidad_ids)) {
      return []; // el producto no esta etiquetado para el marketplace de operarios.
    }

    $candidatos = CLMK_Operario_Repo::candidatos_por_habilidad($habilidad_ids);
    if (empty($candidatos)) return [];

    [$hora_inicio, $hora_fin] = CLMK_Reservas::horario_de_slot($slot);
    $buffer = (int) apply_filters('clmk_buffer_desplazamiento_minutos', 0, $product_id);

    $candidato_por_id = [];
    foreach ($candidatos as $operario) {
      $candidato_por_id[(int) $operario->id] = $operario;
    }

    $ids_disponibles = CLMK_Disponibilidad::filtrar_disponibles(
      array_keys($candidato_por_id),
      $fecha,
      $hora_inicio,
      $hora_fin,
      $buffer
    );

    $respuesta = [];
    foreach ($ids_disponibles as $operario_id) {
      $datos = CLMK_Perfil_Publico::datos_publicos($candidato_por_id[$operario_id]);
      $respuesta[] = [
        'id' => $datos['id'],
        'nombre' => $datos['nombre'],
        'foto_url' => $datos['foto_url'],
        'verificado' => $datos['verificado'],
        'calificacion_promedio' => $datos['calificacion_promedio'],
        'num_calificaciones' => $datos['num_calificaciones'],
      ];
    }

    return $respuesta;
  }
}
