<?php
/**
 * Repositorio de wp_clmk_operario. Unico punto de escritura de esa tabla:
 * el registro publico (Fase 2), el panel de revision (Fase 2) y el panel del
 * propio operario (Fase 6) pasan todos por aqui, para que la sincronizacion
 * con el CPT (CLMK_CPT::sync_post_status), la auditoria (CLMK_Auditoria) y
 * las notificaciones (CLMK_Notificaciones) ocurran siempre igual sin
 * importar quien invoque el cambio.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Operario_Repo {
  private static function tabla() {
    global $wpdb;
    return $wpdb->prefix.'clmk_operario';
  }

  public static function tipos_identificacion() {
    return apply_filters('clmk_tipos_identificacion', [
      'CC' => 'Cédula de ciudadanía',
      'CE' => 'Cédula de extranjería',
      'PA' => 'Pasaporte',
    ]);
  }

  public static function obtener($operario_id) {
    global $wpdb;
    return $wpdb->get_row($wpdb->prepare(
      'SELECT * FROM '.self::tabla().' WHERE id = %d',
      absint($operario_id)
    ));
  }

  public static function obtener_por_user($user_id) {
    global $wpdb;
    return $wpdb->get_row($wpdb->prepare(
      'SELECT * FROM '.self::tabla().' WHERE user_id = %d',
      absint($user_id)
    ));
  }

  public static function obtener_por_post_id($post_id) {
    global $wpdb;
    return $wpdb->get_row($wpdb->prepare(
      'SELECT * FROM '.self::tabla().' WHERE post_id = %d',
      absint($post_id)
    ));
  }

  /**
   * Cuenta solicitudes que de verdad esperan una decision del admin (para el
   * contador del menu) -"requiere_documentos" queda fuera a proposito: ahi
   * la pelota esta en la cancha del aspirante, no en la del admin.
   */
  public static function contar_pendientes() {
    global $wpdb;
    return (int) $wpdb->get_var($wpdb->prepare(
      'SELECT COUNT(*) FROM '.self::tabla().' WHERE estado IN (%s, %s)',
      CLMK_Estados::PENDIENTE,
      CLMK_Estados::EN_REVISION
    ));
  }

  /**
   * Crea el usuario de WordPress, la fila en wp_clmk_operario y el CPT de
   * perfil publico a partir de un registro validado (ver
   * CLMK_Registro::procesar_registro(), que hace toda la validacion de
   * entrada antes de llegar aqui). $datos ya viene saneado.
   *
   * No hay transacciones reales entre wp_users/CPT (tablas de WordPress) y
   * la tabla propia -si algo falla a mitad de camino, se revierte a mano en
   * el orden inverso para no dejar un usuario huerfano sin perfil.
   *
   * @return int|WP_Error id de wp_clmk_operario
   */
  public static function crear(array $datos) {
    $hash_doc = CLMK_Crypto::hash_busqueda($datos['num_doc']);
    if ($hash_doc && self::existe_num_doc($hash_doc)) {
      return new WP_Error('clmk_doc_duplicado', 'Ya existe un registro con ese número de identificación.');
    }

    $user_id = wp_insert_user([
      'user_login' => self::generar_login_unico($datos['correo']),
      'user_email' => $datos['correo'],
      'user_pass' => $datos['password'],
      'display_name' => trim($datos['nombres'].' '.$datos['apellidos']),
      'role' => CLMK_Roles::ROLE,
    ]);
    if (is_wp_error($user_id)) return $user_id;

    $primer_nombre = trim(strtok($datos['nombres'], " \t"));
    $post_id = wp_insert_post([
      'post_type' => CLMK_CPT::TYPE,
      'post_status' => 'draft', // sync_post_status lo confirma abajo; draft es el estado seguro por defecto
      'post_title' => $primer_nombre ?: $datos['nombres'],
      'post_content' => '',
      'post_author' => $user_id,
    ], true);
    if (is_wp_error($post_id)) {
      wp_delete_user($user_id);
      return $post_id;
    }

    global $wpdb;
    $ahora = current_time('mysql', true);
    $insertado = $wpdb->insert(self::tabla(), [
      'user_id' => $user_id,
      'post_id' => $post_id,
      'estado' => CLMK_Estados::PENDIENTE,
      'activo' => 1,
      'nombres' => $datos['nombres'],
      'apellidos' => $datos['apellidos'],
      'tipo_doc' => $datos['tipo_doc'],
      'num_doc_cifrado' => CLMK_Crypto::encriptar($datos['num_doc']),
      'num_doc_hash' => $hash_doc,
      'nacimiento' => $datos['nacimiento'],
      'telefono' => $datos['telefono'],
      'direccion' => $datos['direccion'],
      'consentimiento_version' => $datos['consentimiento_version'],
      'consentimiento_en' => $ahora,
      'consentimiento_ip' => $datos['ip'],
      'creado_en' => $ahora,
      'actualizado_en' => $ahora,
    ], [
      '%d', '%d', '%s', '%d', '%s', '%s', '%s', '%s', '%s',
      '%s', '%s', '%s', '%s', '%s', '%s', '%s', '%s',
    ]);

    if (!$insertado) {
      wp_delete_post($post_id, true);
      wp_delete_user($user_id);
      return new WP_Error('clmk_registro_fallido', 'No fue posible completar el registro. Intenta nuevamente.');
    }

    $operario_id = (int) $wpdb->insert_id;

    if (!empty($datos['habilidades'])) {
      wp_set_object_terms($post_id, $datos['habilidades'], CLMK_Taxonomias::HABILIDAD, false);
    }
    if (!empty($datos['zonas'])) {
      wp_set_object_terms($post_id, $datos['zonas'], CLMK_Taxonomias::ZONA, false);
    }

    CLMK_CPT::sync_post_status($post_id, CLMK_Estados::PENDIENTE, 1);
    CLMK_Auditoria::registrar('operario.registrado', 'operario', $operario_id);

    return $operario_id;
  }

  private static function existe_num_doc($hash_doc) {
    global $wpdb;
    $existe = $wpdb->get_var($wpdb->prepare(
      'SELECT id FROM '.self::tabla().' WHERE num_doc_hash = %s LIMIT 1',
      $hash_doc
    ));
    return (bool) $existe;
  }

  private static function generar_login_unico($correo) {
    $base = sanitize_user(current(explode('@', $correo)), true);
    if ($base === '') $base = 'operario';
    $login = $base;
    $intento = 1;
    while (username_exists($login)) {
      $intento++;
      $login = $base.$intento;
    }
    return $login;
  }

  /**
   * Cambia el estado del operario validando la transicion contra
   * CLMK_Estados, sincroniza el CPT, audita y notifica. Es el UNICO camino
   * permitido para mover `estado` -tanto el panel de revision como
   * cualquier accion futura (autosuspension, reactivacion) deben llamar
   * aqui, nunca hacer UPDATE directo.
   *
   * @return true|WP_Error
   */
  public static function cambiar_estado($operario_id, $nuevo_estado, $actor_id = null, $observaciones = '') {
    $operario = self::obtener($operario_id);
    if (!$operario) return new WP_Error('clmk_no_encontrado', 'Operario no encontrado.');

    if (!CLMK_Estados::transicion_permitida($operario->estado, $nuevo_estado)) {
      return new WP_Error(
        'clmk_transicion_invalida',
        sprintf('No se puede pasar de "%s" a "%s".', CLMK_Estados::etiqueta($operario->estado), CLMK_Estados::etiqueta($nuevo_estado))
      );
    }

    global $wpdb;
    $ahora = current_time('mysql', true);
    $campos = [
      'estado' => $nuevo_estado,
      'actualizado_en' => $ahora,
    ];
    $formatos = ['%s', '%s'];

    if (trim((string) $observaciones) !== '') {
      $campos['observaciones_admin'] = $observaciones;
      $formatos[] = '%s';
    }
    if ($nuevo_estado === CLMK_Estados::APROBADO && !$operario->verificado_en) {
      $campos['verificado_en'] = $ahora;
      $formatos[] = '%s';
    }

    $wpdb->update(self::tabla(), $campos, ['id' => (int) $operario->id], $formatos, ['%d']);

    $activo = $nuevo_estado === CLMK_Estados::SUSPENDIDO || $nuevo_estado === CLMK_Estados::BLOQUEADO
      ? 0
      : (int) $operario->activo;
    if ($activo !== (int) $operario->activo) {
      $wpdb->update(self::tabla(), ['activo' => $activo], ['id' => (int) $operario->id], ['%d'], ['%d']);
    }

    if ($operario->post_id) {
      CLMK_CPT::sync_post_status((int) $operario->post_id, $nuevo_estado, $activo);
    }

    // Sin esto, un operario recien aprobado no tiene fila en
    // wp_clmk_operario_stats ni el postmeta clmk_score -y CLMK_Directorio /
    // CLMK_Rest::listar_operarios() usan 'meta_key' => 'clmk_score' para
    // ordenar por ranking, lo que en WP_Query filtra implicitamente a SOLO
    // los posts que YA tienen ese meta. Sin inicializarlo aqui, todo
    // operario recien aprobado queda invisible en el listado principal
    // (confirmado con una instalacion real: solo aparecia via el cupo
    // reservado para "recien aprobados" en la pagina 1, no en la consulta
    // ranqueada real, y desaparecia de la pagina 2 en adelante o de la API
    // REST, que no tiene ese mecanismo de respaldo).
    if (class_exists('CLMK_Stats') && $nuevo_estado === CLMK_Estados::APROBADO) {
      CLMK_Stats::recalcular($operario_id);
    }

    CLMK_Auditoria::registrar('operario.cambio_estado', 'operario', $operario_id, [
      'de' => $operario->estado,
      'a' => $nuevo_estado,
      'observaciones' => $observaciones,
    ]);

    $operario_actualizado = self::obtener($operario_id);
    CLMK_Notificaciones::estado_cambiado($operario_actualizado, $operario->estado, $nuevo_estado, $observaciones);

    return true;
  }

  /**
   * Listado paginado para el panel admin y para ControlApp. $filtros admite
   * 'estado', 'busqueda' (contra nombres/apellidos) y 'revisada' (true/false:
   * marca "ya la revisamos" puesta desde ControlApp, ver marcar_revision()).
   */
  public static function listar(array $filtros = [], $pagina = 1, $por_pagina = 20) {
    global $wpdb;
    [$where, $params] = self::condiciones($filtros);

    $offset = max(0, (absint($pagina) - 1) * absint($por_pagina));
    $params[] = absint($por_pagina);
    $params[] = $offset;

    $sql = 'SELECT * FROM '.self::tabla().' WHERE '.implode(' AND ', $where).' ORDER BY creado_en DESC LIMIT %d OFFSET %d';
    return $wpdb->get_results($wpdb->prepare($sql, $params));
  }

  /** WHERE compartido por listar() y contar(). */
  private static function condiciones(array $filtros) {
    global $wpdb;
    $tabla = self::tabla();
    $where = ['1=1'];
    $params = [];

    if (!empty($filtros['estado']) && CLMK_Estados::es_valido($filtros['estado'])) {
      $where[] = 'estado = %s';
      $params[] = $filtros['estado'];
    }
    if (!empty($filtros['busqueda'])) {
      $like = '%'.$wpdb->esc_like($filtros['busqueda']).'%';
      $where[] = '(nombres LIKE %s OR apellidos LIKE %s)';
      $params[] = $like;
      $params[] = $like;
    }
    if (isset($filtros['revisada']) && is_bool($filtros['revisada'])) {
      $where[] = ($filtros['revisada'] ? 'EXISTS' : 'NOT EXISTS')
        ." (SELECT 1 FROM {$wpdb->usermeta} um WHERE um.user_id = {$tabla}.user_id AND um.meta_key = %s)";
      $params[] = self::META_REVISION;
    }
    return [$where, $params];
  }

  /**
   * Segunda validacion de "publicable" contra la tabla propia, aplicada
   * DESPUES de que WP_Query ya filtro por post_status=publish y taxonomia.
   * sync_post_status() deberia garantizar que post_status=publish implica
   * estado=aprobado+activo=1, pero esta consulta no confia en esa
   * implicacion -la revalida- para que un bug futuro en la sincronizacion no
   * exponga un perfil suspendido en el directorio publico.
   *
   * Devuelve las filas en el mismo orden que $post_ids.
   */
  public static function listar_publicos_por_post_ids(array $post_ids) {
    if (empty($post_ids)) return [];

    global $wpdb;
    $placeholders = implode(',', array_fill(0, count($post_ids), '%d'));
    $filas = $wpdb->get_results($wpdb->prepare(
      'SELECT * FROM '.self::tabla()." WHERE post_id IN ({$placeholders}) AND estado = %s AND activo = 1",
      array_merge($post_ids, [CLMK_Estados::APROBADO])
    ));

    $por_post_id = [];
    foreach ($filas as $fila) {
      $por_post_id[(int) $fila->post_id] = $fila;
    }

    $ordenadas = [];
    foreach ($post_ids as $post_id) {
      if (isset($por_post_id[$post_id])) $ordenadas[] = $por_post_id[$post_id];
    }
    return $ordenadas;
  }

  /**
   * Candidatos aprobados+activos compatibles con un conjunto de habilidades
   * (y opcionalmente una zona), sin filtrar todavia por disponibilidad
   * horaria -eso lo hace CLMK_Disponibilidad::filtrar_disponibles() sobre el
   * resultado, para no mezclar la interseccion de habilidades (WP_Query +
   * taxonomia) con el calculo de solapamiento (SQL propio sobre las tablas
   * de disponibilidad/bloqueo/reserva).
   */
  public static function candidatos_por_habilidad(array $habilidad_ids, $zona_id = null, $limite = 100) {
    if (empty($habilidad_ids)) return [];

    $tax_query = [[
      'taxonomy' => CLMK_Taxonomias::HABILIDAD,
      'field' => 'term_id',
      'terms' => array_map('absint', $habilidad_ids),
    ]];
    if ($zona_id) {
      $tax_query[] = ['taxonomy' => CLMK_Taxonomias::ZONA, 'field' => 'term_id', 'terms' => [absint($zona_id)]];
    }

    $consulta = new WP_Query([
      'post_type' => CLMK_CPT::TYPE,
      'post_status' => 'publish',
      'posts_per_page' => max(1, absint($limite)),
      'fields' => 'ids',
      'tax_query' => $tax_query,
      'no_found_rows' => true,
      'ignore_sticky_posts' => true,
    ]);

    return self::listar_publicos_por_post_ids($consulta->posts);
  }

  public static function contar(array $filtros = []) {
    global $wpdb;
    [$where, $params] = self::condiciones($filtros);
    $sql = 'SELECT COUNT(*) FROM '.self::tabla().' WHERE '.implode(' AND ', $where);
    if (empty($params)) return (int) $wpdb->get_var($sql);
    return (int) $wpdb->get_var($wpdb->prepare($sql, $params));
  }

  /* -----------------------------------------------------------------------
   * Gestion desde ControlApp ("Solicitudes de la web"). Sin tablas nuevas: la
   * marca de revision vive en el usuario de WordPress del postulante.
   * --------------------------------------------------------------------- */

  /** ['en' => 'Y-m-d H:i:s' (UTC), 'por' => nombre en ControlApp]. */
  const META_REVISION = 'clmk_revision_controlapp';

  /** Marca de revision de ControlApp, o null si nadie la ha marcado. */
  public static function revision($operario) {
    if (!$operario || empty($operario->user_id)) return null;
    $revision = get_user_meta((int) $operario->user_id, self::META_REVISION, true);
    return is_array($revision) && !empty($revision['en']) ? $revision : null;
  }

  /**
   * "Ya la revisamos": solo para que el equipo sepa a quien ya miro. No
   * cambia el estado de la solicitud (aprobar o rechazar sigue en wp-admin).
   */
  public static function marcar_revision($operario_id, $revisada, $por = '') {
    $operario = self::obtener($operario_id);
    if (!$operario) return new WP_Error('clmk_no_encontrado', 'No encontramos esa postulación.', ['status' => 404]);

    if ($revisada) {
      update_user_meta((int) $operario->user_id, self::META_REVISION, [
        'en' => current_time('mysql', true),
        'por' => (string) $por,
      ]);
    } else {
      delete_user_meta((int) $operario->user_id, self::META_REVISION);
    }
    CLMK_Auditoria::registrar(
      $revisada ? 'operario.revisado_controlapp' : 'operario.revision_quitada_controlapp',
      'operario',
      $operario->id,
      ['por' => (string) $por]
    );
    return self::obtener($operario_id);
  }

  /**
   * Borra una postulacion completa: usuario de WordPress, perfil (CPT), la
   * fila del operario y lo que cuelga de ella (documentos, disponibilidad,
   * estadisticas). No borra a quien ya tiene servicios en la pagina (eso se
   * rechaza o suspende en wp-admin, para no perder el historial) ni cuentas
   * de administradores.
   *
   * Devuelve ['drive_file_ids' => [...]] -los documentos que ya estaban en
   * Drive; ControlApp los manda a la papelera de Drive- o WP_Error.
   */
  public static function eliminar($operario_id, $por = '') {
    global $wpdb;
    $operario = self::obtener($operario_id);
    if (!$operario) return new WP_Error('clmk_no_encontrado', 'No encontramos esa postulación. Puede que ya la hayan borrado.', ['status' => 404]);

    $prefijo = $wpdb->prefix.'clmk_';
    $reservas = (int) $wpdb->get_var($wpdb->prepare(
      "SELECT COUNT(*) FROM {$prefijo}reserva WHERE operario_id = %d",
      $operario->id
    ));
    if ($reservas > 0) {
      return new WP_Error(
        'clmk_tiene_servicios',
        'Esta persona ya tiene servicios en la página. En lugar de borrarla, recházala o suspéndela en WordPress para no perder el historial.',
        ['status' => 409]
      );
    }
    $user_id = (int) $operario->user_id;
    if ($user_id && (user_can($user_id, 'manage_options') || user_can($user_id, 'manage_woocommerce'))) {
      return new WP_Error('clmk_cuenta_protegida', 'Esta cuenta es de un administrador de la página y no se puede borrar desde ControlApp.', ['status' => 409]);
    }

    $drive_ids = [];
    foreach (CLMK_Documentos::listar_por_operario($operario->id) as $documento) {
      $ruta = (string) $documento->ruta_relativa;
      $drive_id = CLMK_Documentos::drive_file_id($ruta);
      if ($drive_id) {
        $drive_ids[] = $drive_id;
      } elseif (CLMK_Documentos::en_cola_drive($ruta)) {
        // Todavia en la cola del puente: se descarta para que no suba despues.
        if (class_exists('ControlApp_Archivos_Drive') && method_exists('ControlApp_Archivos_Drive', 'descartar')) {
          ControlApp_Archivos_Drive::descartar(substr($ruta, strlen(CLMK_Documentos::PREFIJO_DRIVE_PENDIENTE)));
        }
      } else {
        CLMK_Documentos::eliminar($ruta);
      }
    }
    @rmdir(CLMK_Documentos::private_dir().'operario-'.absint($operario->id));

    foreach (['documento', 'disponibilidad', 'bloqueo', 'calificacion', 'operario_stats'] as $tabla) {
      $wpdb->delete($prefijo.$tabla, ['operario_id' => $operario->id], ['%d']);
    }
    $wpdb->delete(self::tabla(), ['id' => $operario->id], ['%d']);

    if ($operario->post_id) {
      // Foto de perfil vieja (antes de Drive era una imagen destacada).
      $foto = (int) get_post_thumbnail_id((int) $operario->post_id);
      if ($foto) wp_delete_attachment($foto, true);
      wp_delete_post((int) $operario->post_id, true);
    }
    if ($user_id) {
      require_once ABSPATH.'wp-admin/includes/user.php';
      wp_delete_user($user_id);
    }

    CLMK_Auditoria::registrar('operario.eliminado_controlapp', 'operario', $operario->id, [
      'por' => (string) $por,
      'nombre' => trim($operario->nombres.' '.$operario->apellidos),
      'archivos_drive' => count($drive_ids),
    ]);
    return ['drive_file_ids' => $drive_ids];
  }
}
