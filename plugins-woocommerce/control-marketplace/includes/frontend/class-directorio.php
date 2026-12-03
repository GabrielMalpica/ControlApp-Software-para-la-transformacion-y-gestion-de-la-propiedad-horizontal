<?php
/**
 * Directorio publico y perfil publico de operarios.
 *
 *   [clmk_directorio_operarios servicio="123" por_pagina="12"]
 *     Lista operarios aprobados+activos. Si "servicio" es un product_id de
 *     WooCommerce, filtra por interseccion con las habilidades de ese
 *     producto -asi un cliente que pidio "aseo" nunca ve un electricista.
 *     Sin "servicio", el visitante puede filtrar por habilidad/zona via
 *     parametros GET. El filtrado SIEMPRE ocurre en el servidor (WP_Query +
 *     revalidacion contra wp_clmk_operario): nunca se envia la lista
 *     completa al navegador para filtrarla ahi (ver R6 del diagnostico).
 *
 *   [clmk_perfil_operario id="123"]
 *     Tarjeta de perfil de un operario especifico, con los mismos campos
 *     publicos que el directorio (CLMK_Perfil_Publico::datos_publicos()).
 *
 * El directorio tambien muestra el perfil individual cuando la URL trae
 * ?clmk_operario=ID, para no depender del CPT siendo publicly_queryable
 * (que Fase 1 dejo deliberadamente en false para no exponer nada por la
 * REST API nativa de WordPress).
 */

if (!defined('ABSPATH')) exit;

class CLMK_Directorio {
  public static function init() {
    add_shortcode('clmk_directorio_operarios', [__CLASS__, 'shortcode_directorio']);
    add_shortcode('clmk_perfil_operario', [__CLASS__, 'shortcode_perfil']);
  }

  /**
   * Desde 0.11.0 el directorio y los perfiles publicos estan ocultos: la
   * pagina de trabajadores es solo para postularse y el equipo asigna a cada
   * servicio (ver CLMK_Selector). Para volver a mostrarlos:
   *   add_filter('clmk_directorio_publico', '__return_true');
   */
  public static function publico() {
    return (bool) apply_filters('clmk_directorio_publico', false);
  }

  private static function aviso_oculto() {
    return '<p>Esta sección no está disponible. Si quieres trabajar con nosotros, postúlate desde la página "Trabaja con nosotros".</p>';
  }

  public static function shortcode_directorio($atts) {
    if (!self::publico()) return self::aviso_oculto();
    $atts = shortcode_atts([
      'servicio' => '',
      'por_pagina' => 12,
    ], $atts, 'clmk_directorio_operarios');

    $operario_id_url = isset($_GET['clmk_operario']) ? absint($_GET['clmk_operario']) : 0;
    if ($operario_id_url) {
      return self::render_perfil($operario_id_url);
    }

    return self::render_lista($atts);
  }

  public static function shortcode_perfil($atts) {
    if (!self::publico()) return self::aviso_oculto();
    $atts = shortcode_atts(['id' => 0], $atts, 'clmk_perfil_operario');
    return self::render_perfil(absint($atts['id']));
  }

  private static function render_perfil($operario_id) {
    $operario = CLMK_Operario_Repo::obtener($operario_id);
    if (!$operario || $operario->estado !== CLMK_Estados::APROBADO || !$operario->activo) {
      return '<p>Este perfil no está disponible.</p>';
    }

    $datos = CLMK_Perfil_Publico::datos_publicos($operario);
    ob_start();
    self::render_tarjeta($datos, true);

    $comentarios = CLMK_Perfil_Publico::calificaciones_recientes($operario->id, 10);
    if (!empty($comentarios)) {
      echo '<h4 style="margin-top:16px;">Opiniones de clientes</h4>';
      foreach ($comentarios as $comentario) {
        printf(
          '<div style="border-top:1px solid #eee;padding:8px 0;"><strong>%s</strong> — %s <div style="color:#555;">%s</div></div>',
          str_repeat('⭐', $comentario['puntuacion']),
          esc_html($comentario['fecha']),
          esc_html($comentario['comentario'])
        );
      }
    }

    return ob_get_clean();
  }

  private static function render_lista(array $atts) {
    $por_pagina = max(1, absint($atts['por_pagina']));
    $pagina = max(1, absint($_GET['clmk_pagina'] ?? 1));

    $tax_query = [];
    $servicio_id = absint($atts['servicio']);

    if ($servicio_id) {
      $habilidad_ids = CLMK_Taxonomias::habilidades_de_producto($servicio_id);
      if (!empty($habilidad_ids)) {
        $tax_query[] = [
          'taxonomy' => CLMK_Taxonomias::HABILIDAD,
          'field' => 'term_id',
          'terms' => $habilidad_ids,
        ];
      }
    } else {
      $habilidad_get = absint($_GET['clmk_habilidad'] ?? 0);
      if ($habilidad_get) {
        $tax_query[] = ['taxonomy' => CLMK_Taxonomias::HABILIDAD, 'field' => 'term_id', 'terms' => [$habilidad_get]];
      }
      $zona_get = absint($_GET['clmk_zona'] ?? 0);
      if ($zona_get) {
        $tax_query[] = ['taxonomy' => CLMK_Taxonomias::ZONA, 'field' => 'term_id', 'terms' => [$zona_get]];
      }
    }

    // Orden por ranking (Fase 7): clmk_score se recalcula por evento
    // (CLMK_Stats::recalcular) y se refleja en postmeta para poder ordenar
    // por el aqui via WP_Query sin una consulta SQL a mano. Un operario sin
    // stats todavia (recien aprobado, sin servicios) no tiene ese meta, asi
    // que cae al final del orden por score -por eso la primera pagina
    // reserva cupos para los recien aprobados mas abajo.
    $reservar_nuevos = ($pagina === 1) ? 2 : 0;
    $por_ranking = max(1, $por_pagina - $reservar_nuevos);

    $consulta = new WP_Query([
      'post_type' => CLMK_CPT::TYPE,
      'post_status' => 'publish',
      'posts_per_page' => $por_ranking,
      'paged' => $pagina,
      'meta_key' => 'clmk_score',
      'orderby' => ['meta_value_num' => 'DESC', 'date' => 'DESC'],
      'tax_query' => $tax_query,
      'no_found_rows' => false,
      'ignore_sticky_posts' => true,
    ]);

    $post_ids = wp_list_pluck($consulta->posts, 'ID');

    if ($reservar_nuevos > 0) {
      $consulta_nuevos = new WP_Query([
        'post_type' => CLMK_CPT::TYPE,
        'post_status' => 'publish',
        'posts_per_page' => $reservar_nuevos,
        'orderby' => 'date',
        'order' => 'DESC',
        'tax_query' => $tax_query,
        'post__not_in' => $post_ids,
        'no_found_rows' => true,
        'ignore_sticky_posts' => true,
      ]);
      $post_ids = array_merge($post_ids, wp_list_pluck($consulta_nuevos->posts, 'ID'));
    }

    $operarios = CLMK_Operario_Repo::listar_publicos_por_post_ids($post_ids);

    ob_start();

    if (!$servicio_id) {
      self::render_filtros();
    }

    if (empty($operarios)) {
      echo '<p>No encontramos operarios disponibles con estos criterios.</p>';
      return ob_get_clean();
    }

    echo '<div class="clmk-directorio" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:16px;">';
    foreach ($operarios as $operario) {
      self::render_tarjeta(CLMK_Perfil_Publico::datos_publicos($operario), false);
    }
    echo '</div>';

    // max_num_pages viene de la consulta de la pagina 1, que pide 2 items
    // menos que las demas paginas (reservados para operarios nuevos) -el
    // conteo total de paginas puede quedar sobreestimado en, como mucho, una
    // pagina. Simplificacion deliberada: no amerita una segunda consulta
    // COUNT(*) solo para ese ajuste cosmetico.
    self::render_paginacion($pagina, (int) $consulta->max_num_pages);

    return ob_get_clean();
  }

  private static function render_filtros() {
    $habilidades = get_terms(['taxonomy' => CLMK_Taxonomias::HABILIDAD, 'hide_empty' => true]);
    $zonas = get_terms(['taxonomy' => CLMK_Taxonomias::ZONA, 'hide_empty' => true]);
    if (empty($habilidades) && empty($zonas)) return;

    echo '<form method="get" style="margin-bottom:16px;">';
    if (!empty($habilidades)) {
      echo '<select name="clmk_habilidad"><option value="">Todas las habilidades</option>';
      foreach ($habilidades as $termino) {
        printf(
          '<option value="%d" %s>%s</option>',
          $termino->term_id,
          selected(absint($_GET['clmk_habilidad'] ?? 0), $termino->term_id, false),
          esc_html($termino->name)
        );
      }
      echo '</select> ';
    }
    if (!empty($zonas)) {
      echo '<select name="clmk_zona"><option value="">Todas las zonas</option>';
      foreach ($zonas as $termino) {
        printf(
          '<option value="%d" %s>%s</option>',
          $termino->term_id,
          selected(absint($_GET['clmk_zona'] ?? 0), $termino->term_id, false),
          esc_html($termino->name)
        );
      }
      echo '</select> ';
    }
    echo '<button type="submit" class="button">Filtrar</button>';
    echo '</form>';
  }

  private static function render_tarjeta(array $datos, $detallado) {
    echo '<div class="clmk-operario-card" style="border:1px solid #eee;border-radius:10px;padding:14px;">';
    if ($datos['foto_url']) {
      printf('<img src="%s" alt="%s" style="width:100%%;border-radius:8px;object-fit:cover;aspect-ratio:1;">', esc_url($datos['foto_url']), esc_attr($datos['nombre']));
    }
    printf('<h3 style="margin:10px 0 4px;">%s%s</h3>', esc_html($datos['nombre']), $datos['verificado'] ? ' ✅' : '');

    if ($datos['calificacion_promedio'] !== null) {
      printf('<div>⭐ %s (%d)</div>', esc_html($datos['calificacion_promedio']), (int) $datos['num_calificaciones']);
    } else {
      echo '<div style="color:#888;">Sin calificaciones aún</div>';
    }

    if (!empty($datos['habilidades'])) {
      printf('<div style="margin-top:6px;color:#555;">%s</div>', esc_html(implode(', ', $datos['habilidades'])));
    }
    if (!empty($datos['zonas'])) {
      printf('<div style="color:#888;font-size:13px;">%s</div>', esc_html(implode(', ', $datos['zonas'])));
    }

    if ($detallado && $datos['bio']) {
      printf('<p style="margin-top:10px;">%s</p>', wp_kses_post($datos['bio']));
    } elseif (!$detallado) {
      $url_perfil = add_query_arg('clmk_operario', $datos['id']);
      printf('<p style="margin-top:10px;"><a href="%s">Ver perfil</a></p>', esc_url($url_perfil));
    }

    echo '</div>';
  }

  private static function render_paginacion($pagina_actual, $total_paginas) {
    if ($total_paginas <= 1) return;
    echo '<div style="margin-top:16px;">';
    for ($p = 1; $p <= $total_paginas; $p++) {
      $url = add_query_arg('clmk_pagina', $p);
      $estilo = $p === $pagina_actual ? 'font-weight:bold;' : '';
      printf('<a style="margin-right:8px;%s" href="%s">%d</a>', esc_attr($estilo), esc_url($url), $p);
    }
    echo '</div>';
  }
}
