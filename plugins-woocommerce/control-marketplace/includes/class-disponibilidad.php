<?php
/**
 * Motor de disponibilidad. Responde dos preguntas:
 *
 *  - esta_disponible($operario_id, $fecha, $inicio, $fin, $buffer)
 *     ¿puede ESTE operario tomar un trabajo en este rango?
 *  - operarios_disponibles($habilidades, $zona, $fecha, $inicio, $fin, $buffer)
 *     de los operarios compatibles con un servicio, ¿cuáles están libres?
 *     Usada por el selector de operario en el carrito (Fase 5). Un numero
 *     FIJO de consultas (no una por operario) para no caer en N+1 cuando
 *     haya cientos de operarios -ver "Rendimiento" en el plan.
 *
 * Reglas de solapamiento:
 *  - El horario declarado en wp_clmk_disponibilidad (por dia de la semana)
 *    NO se expande por el buffer: son las horas en las que el operario
 *    aceptó trabajar, punto.
 *  - Los bloqueos (wp_clmk_bloqueo) y las reservas activas SI se comparan
 *    contra el rango solicitado expandido por el buffer -el buffer modela
 *    el desplazamiento entre un trabajo y el siguiente, no el horario
 *    laboral en si.
 *  - Una reserva sin hora_inicio/hora_fin (un "slot" con nombre, tipo el
 *    turno de cl-servicios-reserva, sin mapeo a hora exacta todavia) se
 *    trata como si ocupara el dia completo -es la opcion conservadora
 *    mientras Fase 5 no defina como traducir cada slot a un rango horario.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Disponibilidad {
  private static function tabla_disponibilidad() {
    global $wpdb;
    return $wpdb->prefix.'clmk_disponibilidad';
  }

  private static function tabla_bloqueo() {
    global $wpdb;
    return $wpdb->prefix.'clmk_bloqueo';
  }

  private static function tabla_reserva() {
    global $wpdb;
    return $wpdb->prefix.'clmk_reserva';
  }

  /* -----------------------------------------------------------------------
   * CRUD disponibilidad semanal
   * --------------------------------------------------------------------- */

  /**
   * Reemplaza toda la disponibilidad semanal de un operario. $ventanas es un
   * array de ['dia_semana' => 1-7, 'hora_inicio' => 'HH:MM', 'hora_fin' => 'HH:MM'].
   * Se reemplaza completo (no se hace merge) para que la pantalla que llama
   * -admin en Fase 4, el propio operario en Fase 6- pueda tratar el formulario
   * como el estado final deseado, no como una lista de altas.
   */
  public static function establecer_semana($operario_id, array $ventanas) {
    global $wpdb;
    $operario_id = absint($operario_id);
    $tabla = self::tabla_disponibilidad();

    $validas = [];
    foreach ($ventanas as $ventana) {
      $dia = absint($ventana['dia_semana'] ?? 0);
      $inicio = self::normalizar_hora($ventana['hora_inicio'] ?? '');
      $fin = self::normalizar_hora($ventana['hora_fin'] ?? '');
      if ($dia < 1 || $dia > 7 || !$inicio || !$fin) continue;
      if (self::hora_a_minutos($inicio) >= self::hora_a_minutos($fin)) continue;
      $validas[] = ['dia_semana' => $dia, 'hora_inicio' => $inicio, 'hora_fin' => $fin];
    }

    $wpdb->query($wpdb->prepare("DELETE FROM {$tabla} WHERE operario_id = %d", $operario_id));

    $ahora = current_time('mysql', true);
    foreach ($validas as $ventana) {
      $wpdb->insert($tabla, [
        'operario_id' => $operario_id,
        'dia_semana' => $ventana['dia_semana'],
        'hora_inicio' => $ventana['hora_inicio'],
        'hora_fin' => $ventana['hora_fin'],
        'creado_en' => $ahora,
      ], ['%d', '%d', '%s', '%s', '%s']);
    }

    CLMK_Auditoria::registrar('operario.disponibilidad_actualizada', 'operario', $operario_id, ['ventanas' => count($validas)]);
    return count($validas);
  }

  public static function listar_semana($operario_id) {
    global $wpdb;
    return $wpdb->get_results($wpdb->prepare(
      'SELECT * FROM '.self::tabla_disponibilidad().' WHERE operario_id = %d ORDER BY dia_semana ASC, hora_inicio ASC',
      absint($operario_id)
    ));
  }

  /* -----------------------------------------------------------------------
   * CRUD bloqueos
   * --------------------------------------------------------------------- */

  public static function crear_bloqueo($operario_id, $fecha_inicio, $fecha_fin, $motivo = '') {
    global $wpdb;
    $inicio = self::normalizar_datetime($fecha_inicio);
    $fin = self::normalizar_datetime($fecha_fin);
    if (!$inicio || !$fin || strtotime($inicio) >= strtotime($fin)) {
      return new WP_Error('clmk_bloqueo_invalido', 'El rango de fechas del bloqueo no es válido.');
    }

    $insertado = $wpdb->insert(self::tabla_bloqueo(), [
      'operario_id' => absint($operario_id),
      'fecha_inicio' => $inicio,
      'fecha_fin' => $fin,
      'motivo' => sanitize_text_field($motivo),
      'creado_en' => current_time('mysql', true),
    ], ['%d', '%s', '%s', '%s', '%s']);

    if (!$insertado) return new WP_Error('clmk_bloqueo_fallido', 'No fue posible crear el bloqueo.');

    $bloqueo_id = (int) $wpdb->insert_id;
    CLMK_Auditoria::registrar('operario.bloqueo_creado', 'bloqueo', $bloqueo_id, ['operario_id' => (int) $operario_id]);
    return $bloqueo_id;
  }

  public static function eliminar_bloqueo($bloqueo_id, $operario_id) {
    global $wpdb;
    $eliminado = $wpdb->delete(self::tabla_bloqueo(), [
      'id' => absint($bloqueo_id),
      'operario_id' => absint($operario_id), // nunca borrar el bloqueo de otro operario
    ], ['%d', '%d']);

    if ($eliminado) {
      CLMK_Auditoria::registrar('operario.bloqueo_eliminado', 'bloqueo', $bloqueo_id, ['operario_id' => (int) $operario_id]);
    }
    return (bool) $eliminado;
  }

  public static function listar_bloqueos($operario_id, $solo_futuros = true) {
    global $wpdb;
    $tabla = self::tabla_bloqueo();
    if ($solo_futuros) {
      return $wpdb->get_results($wpdb->prepare(
        "SELECT * FROM {$tabla} WHERE operario_id = %d AND fecha_fin >= %s ORDER BY fecha_inicio ASC",
        absint($operario_id),
        current_time('mysql', true)
      ));
    }
    return $wpdb->get_results($wpdb->prepare(
      "SELECT * FROM {$tabla} WHERE operario_id = %d ORDER BY fecha_inicio DESC",
      absint($operario_id)
    ));
  }

  /* -----------------------------------------------------------------------
   * Motor de solapamiento
   * --------------------------------------------------------------------- */

  /**
   * @param string $fecha  'YYYY-MM-DD'
   * @param string|null $hora_inicio 'HH:MM'; null = dia completo
   * @param string|null $hora_fin
   * @param int $buffer_minutos desplazamiento antes/despues del trabajo
   * @param int|null $excluir_reserva_id ignora esta reserva (edicion/reprogramacion)
   */
  public static function esta_disponible($operario_id, $fecha, $hora_inicio, $hora_fin, $buffer_minutos = 0, $excluir_reserva_id = null) {
    $operario_id = absint($operario_id);
    if (!self::fecha_valida($fecha)) return false;

    // Sin hora especifica ("dame el dia completo"): NO significa "debe estar
    // libre las 24 horas" -eso no lo cumple nadie-, significa "tiene alguna
    // ventana declarada ese dia que este libre, aunque sea parcialmente".
    // Se evalua cada ventana declarada con su propio rango exacto y basta
    // con que una sobreviva.
    if ($hora_inicio === null && $hora_fin === null) {
      foreach (self::ventanas_del_dia($operario_id, $fecha) as $ventana) {
        $libre = self::esta_disponible(
          $operario_id,
          $fecha,
          substr($ventana->hora_inicio, 0, 5),
          substr($ventana->hora_fin, 0, 5),
          $buffer_minutos,
          $excluir_reserva_id
        );
        if ($libre) return true;
      }
      return false;
    }

    $inicio = self::normalizar_hora($hora_inicio) ?: '00:00:00';
    $fin = self::normalizar_hora($hora_fin) ?: '23:59:59';
    if (self::hora_a_minutos($inicio) >= self::hora_a_minutos($fin)) return false;

    if (!self::dentro_de_horario_declarado($operario_id, $fecha, $inicio, $fin)) return false;

    [$buf_inicio, $buf_fin] = self::rango_con_buffer($inicio, $fin, $buffer_minutos);

    if (self::tiene_bloqueo_solapado($operario_id, $fecha, $buf_inicio, $buf_fin)) return false;
    if (self::tiene_reserva_solapada($operario_id, $fecha, $buf_inicio, $buf_fin, $excluir_reserva_id)) return false;

    return true;
  }

  private static function ventanas_del_dia($operario_id, $fecha) {
    global $wpdb;
    return $wpdb->get_results($wpdb->prepare(
      'SELECT hora_inicio, hora_fin FROM '.self::tabla_disponibilidad().' WHERE operario_id = %d AND dia_semana = %d',
      $operario_id,
      self::dia_semana_iso($fecha)
    ));
  }

  private static function dentro_de_horario_declarado($operario_id, $fecha, $inicio, $fin) {
    global $wpdb;
    $dia_semana = self::dia_semana_iso($fecha);
    $existe = $wpdb->get_var($wpdb->prepare(
      'SELECT COUNT(*) FROM '.self::tabla_disponibilidad().'
       WHERE operario_id = %d AND dia_semana = %d AND hora_inicio <= %s AND hora_fin >= %s',
      $operario_id,
      $dia_semana,
      $inicio,
      $fin
    ));
    return ((int) $existe) > 0;
  }

  private static function tiene_bloqueo_solapado($operario_id, $fecha, $buf_inicio, $buf_fin) {
    global $wpdb;
    $rango_inicio = $fecha.' '.$buf_inicio;
    $rango_fin = $fecha.' '.$buf_fin;

    $existe = $wpdb->get_var($wpdb->prepare(
      'SELECT COUNT(*) FROM '.self::tabla_bloqueo().'
       WHERE operario_id = %d AND fecha_inicio < %s AND fecha_fin > %s',
      $operario_id,
      $rango_fin,
      $rango_inicio
    ));
    return ((int) $existe) > 0;
  }

  private static function tiene_reserva_solapada($operario_id, $fecha, $buf_inicio, $buf_fin, $excluir_reserva_id) {
    global $wpdb;
    $tabla = self::tabla_reserva();
    $placeholders = implode(',', array_fill(0, count(CLMK_Reserva_Estados::ACTIVOS), '%s'));

    $sql = "SELECT COUNT(*) FROM {$tabla}
            WHERE operario_id = %d AND fecha = %s AND estado IN ({$placeholders})
              AND (
                    (hora_inicio IS NULL OR hora_fin IS NULL)
                    OR (hora_inicio < %s AND hora_fin > %s)
                  )";
    $params = array_merge([$operario_id, $fecha], CLMK_Reserva_Estados::ACTIVOS, [$buf_fin, $buf_inicio]);

    if ($excluir_reserva_id) {
      $sql .= ' AND id != %d';
      $params[] = absint($excluir_reserva_id);
    }

    $existe = $wpdb->get_var($wpdb->prepare($sql, $params));
    return ((int) $existe) > 0;
  }

  /**
   * Version por lotes de esta_disponible(), para el selector de operario:
   * de los candidatos compatibles con un servicio (ya filtrados por
   * habilidad/zona/estado en CLMK_Directorio o CLMK_Operario_Repo), devuelve
   * solo los operario_id realmente libres en el rango pedido. Tres consultas
   * fijas, nunca una por candidato.
   */
  public static function filtrar_disponibles(array $operario_ids, $fecha, $hora_inicio, $hora_fin, $buffer_minutos = 0) {
    $operario_ids = array_values(array_unique(array_map('absint', $operario_ids)));
    if (empty($operario_ids) || !self::fecha_valida($fecha)) return [];

    // Sin hora especifica: no se puede resolver con la misma consulta de
    // rango fijo de abajo -exigiria cubrir las 24 horas, que nadie cumple-.
    // Se resuelve en un metodo aparte que evalua ventana por ventana, pero
    // sigue siendo un numero FIJO de consultas (no una por candidato): trae
    // todas las ventanas/bloqueos/reservas del lote en 3 consultas y decide
    // en PHP, igual que la version con hora especifica.
    if ($hora_inicio === null && $hora_fin === null) {
      return self::filtrar_disponibles_dia_completo($operario_ids, $fecha, $buffer_minutos);
    }

    $inicio = self::normalizar_hora($hora_inicio) ?: '00:00:00';
    $fin = self::normalizar_hora($hora_fin) ?: '23:59:59';
    if (self::hora_a_minutos($inicio) >= self::hora_a_minutos($fin)) return [];

    global $wpdb;
    $placeholders_ids = implode(',', array_fill(0, count($operario_ids), '%d'));
    $dia_semana = self::dia_semana_iso($fecha);

    $con_horario = $wpdb->get_col($wpdb->prepare(
      'SELECT DISTINCT operario_id FROM '.self::tabla_disponibilidad()."
       WHERE operario_id IN ({$placeholders_ids}) AND dia_semana = %d AND hora_inicio <= %s AND hora_fin >= %s",
      array_merge($operario_ids, [$dia_semana, $inicio, $fin])
    ));
    $con_horario = array_map('intval', $con_horario);
    if (empty($con_horario)) return [];

    [$buf_inicio, $buf_fin] = self::rango_con_buffer($inicio, $fin, $buffer_minutos);
    $rango_inicio_dt = $fecha.' '.$buf_inicio;
    $rango_fin_dt = $fecha.' '.$buf_fin;

    $placeholders_horario = implode(',', array_fill(0, count($con_horario), '%d'));

    $con_bloqueo = $wpdb->get_col($wpdb->prepare(
      'SELECT DISTINCT operario_id FROM '.self::tabla_bloqueo()."
       WHERE operario_id IN ({$placeholders_horario}) AND fecha_inicio < %s AND fecha_fin > %s",
      array_merge($con_horario, [$rango_fin_dt, $rango_inicio_dt])
    ));
    $con_bloqueo = array_map('intval', $con_bloqueo);

    $placeholders_estados = implode(',', array_fill(0, count(CLMK_Reserva_Estados::ACTIVOS), '%s'));
    $con_reserva = $wpdb->get_col($wpdb->prepare(
      'SELECT DISTINCT operario_id FROM '.self::tabla_reserva()."
       WHERE operario_id IN ({$placeholders_horario}) AND fecha = %s AND estado IN ({$placeholders_estados})
         AND ((hora_inicio IS NULL OR hora_fin IS NULL) OR (hora_inicio < %s AND hora_fin > %s))",
      array_merge($con_horario, [$fecha], CLMK_Reserva_Estados::ACTIVOS, [$buf_fin, $buf_inicio])
    ));
    $con_reserva = array_map('intval', $con_reserva);

    $ocupados = array_flip(array_merge($con_bloqueo, $con_reserva));
    return array_values(array_diff($con_horario, array_keys($ocupados)));
  }

  /**
   * Variante de filtrar_disponibles() para "cualquier hora ese dia": trae
   * todas las ventanas/bloqueos/reservas del lote en 3 consultas y evalua en
   * PHP si CADA candidato tiene al menos una ventana libre -no exige cubrir
   * el dia completo, a diferencia de un intento ingenuo con hora_inicio/fin
   * fijos en 00:00/23:59 (eso descarta a cualquiera que no trabaje 24h).
   */
  private static function filtrar_disponibles_dia_completo(array $operario_ids, $fecha, $buffer_minutos) {
    global $wpdb;
    $placeholders = implode(',', array_fill(0, count($operario_ids), '%d'));
    $dia_semana = self::dia_semana_iso($fecha);

    $ventanas = $wpdb->get_results($wpdb->prepare(
      'SELECT operario_id, hora_inicio, hora_fin FROM '.self::tabla_disponibilidad()."
       WHERE operario_id IN ({$placeholders}) AND dia_semana = %d",
      array_merge($operario_ids, [$dia_semana])
    ));
    if (empty($ventanas)) return [];

    $candidatos_con_ventana = array_unique(array_map(function ($v) { return (int) $v->operario_id; }, $ventanas));
    $placeholders_candidatos = implode(',', array_fill(0, count($candidatos_con_ventana), '%d'));

    $bloqueos = $wpdb->get_results($wpdb->prepare(
      'SELECT operario_id, fecha_inicio, fecha_fin FROM '.self::tabla_bloqueo()."
       WHERE operario_id IN ({$placeholders_candidatos}) AND fecha_inicio < %s AND fecha_fin > %s",
      array_merge($candidatos_con_ventana, [$fecha.' 23:59:59', $fecha.' 00:00:00'])
    ));

    $placeholders_estados = implode(',', array_fill(0, count(CLMK_Reserva_Estados::ACTIVOS), '%s'));
    $reservas = $wpdb->get_results($wpdb->prepare(
      'SELECT operario_id, hora_inicio, hora_fin FROM '.self::tabla_reserva()."
       WHERE operario_id IN ({$placeholders_candidatos}) AND fecha = %s AND estado IN ({$placeholders_estados})",
      array_merge($candidatos_con_ventana, [$fecha], CLMK_Reserva_Estados::ACTIVOS)
    ));

    $bloqueos_por_operario = [];
    foreach ($bloqueos as $b) $bloqueos_por_operario[(int) $b->operario_id][] = $b;
    $reservas_por_operario = [];
    foreach ($reservas as $r) $reservas_por_operario[(int) $r->operario_id][] = $r;

    $disponibles = [];
    foreach ($ventanas as $ventana) {
      $operario_id = (int) $ventana->operario_id;
      if (in_array($operario_id, $disponibles, true)) continue; // ya confirmado libre por otra ventana

      [$buf_inicio, $buf_fin] = self::rango_con_buffer(
        substr($ventana->hora_inicio, 0, 5),
        substr($ventana->hora_fin, 0, 5),
        $buffer_minutos
      );
      $rango_inicio_dt = $fecha.' '.$buf_inicio;
      $rango_fin_dt = $fecha.' '.$buf_fin;

      $bloqueada = false;
      foreach ($bloqueos_por_operario[$operario_id] ?? [] as $b) {
        if ($b->fecha_inicio < $rango_fin_dt && $b->fecha_fin > $rango_inicio_dt) { $bloqueada = true; break; }
      }
      if ($bloqueada) continue;

      foreach ($reservas_por_operario[$operario_id] ?? [] as $r) {
        if ($r->hora_inicio === null || $r->hora_fin === null) { $bloqueada = true; break; }
        if ($r->hora_inicio < $buf_fin && $r->hora_fin > $buf_inicio) { $bloqueada = true; break; }
      }
      if ($bloqueada) continue;

      $disponibles[] = $operario_id;
    }

    return $disponibles;
  }

  /* -----------------------------------------------------------------------
   * Helpers
   * --------------------------------------------------------------------- */

  private static function fecha_valida($fecha) {
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) $fecha)) return false;
    [$anio, $mes, $dia] = array_map('intval', explode('-', $fecha));
    return checkdate($mes, $dia, $anio);
  }

  private static function dia_semana_iso($fecha) {
    // 1=lunes..7=domingo, igual que la convención ya usada en cl-servicios-reserva.
    return (int) date('N', strtotime($fecha.' 00:00:00'));
  }

  private static function normalizar_hora($valor) {
    $valor = trim((string) $valor);
    if ($valor === '') return '';
    if (preg_match('/^\d{2}:\d{2}$/', $valor)) return $valor.':00';
    if (preg_match('/^\d{2}:\d{2}:\d{2}$/', $valor)) return $valor;
    return '';
  }

  private static function hora_a_minutos($hora) {
    $partes = array_map('intval', explode(':', $hora));
    return ($partes[0] ?? 0) * 60 + ($partes[1] ?? 0);
  }

  private static function minutos_a_hora($minutos) {
    $minutos = max(0, min(1439, (int) $minutos));
    return sprintf('%02d:%02d:00', intdiv($minutos, 60), $minutos % 60);
  }

  private static function rango_con_buffer($inicio, $fin, $buffer_minutos) {
    $buffer_minutos = max(0, absint($buffer_minutos));
    $buf_inicio = self::minutos_a_hora(self::hora_a_minutos($inicio) - $buffer_minutos);
    $buf_fin = self::minutos_a_hora(self::hora_a_minutos($fin) + $buffer_minutos);
    return [$buf_inicio, $buf_fin];
  }

  private static function normalizar_datetime($valor) {
    $ts = strtotime((string) $valor);
    if (!$ts) return '';
    return gmdate('Y-m-d H:i:s', $ts);
  }
}
