<?php
/**
 * Taxonomias compartidas entre el perfil de operario y el catalogo de
 * WooCommerce.
 *
 * clmk_habilidad se registra tanto en el CPT clmk_operario como en "product":
 * la compatibilidad servicio <-> operario es una interseccion de terminos
 * (indexada de forma nativa en wp_term_relationships), no texto libre
 * comparado a mano. Si el producto tiene el termino "aseo" y el operario
 * tambien, es compatible; si no, no aparece. Esto es lo que evita que un
 * electricista aparezca cuando el cliente pide aseo.
 *
 * clmk_zona modela cobertura como jerarquia (ciudad > barrio). Evoluciona a
 * radio geografico agregando lat/lng en wp_clmk_operario sin migrar esta
 * taxonomia.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Taxonomias {
  const HABILIDAD = 'clmk_habilidad';
  const ZONA = 'clmk_zona';

  public static function register() {
    register_taxonomy(self::HABILIDAD, ['clmk_operario', 'product'], [
      'labels' => [
        'name' => 'Habilidades',
        'singular_name' => 'Habilidad',
        'search_items' => 'Buscar habilidades',
        'all_items' => 'Todas las habilidades',
        'edit_item' => 'Editar habilidad',
        'add_new_item' => 'Nueva habilidad',
        'menu_name' => 'Habilidades',
      ],
      'hierarchical' => true,
      'public' => false,
      'publicly_queryable' => false,
      'show_ui' => true,
      'show_admin_column' => true,
      'show_in_nav_menus' => false,
      'show_in_rest' => false,
      'rewrite' => false,
      'query_var' => false,
    ]);

    register_taxonomy(self::ZONA, ['clmk_operario'], [
      'labels' => [
        'name' => 'Zonas de cobertura',
        'singular_name' => 'Zona',
        'search_items' => 'Buscar zonas',
        'all_items' => 'Todas las zonas',
        'edit_item' => 'Editar zona',
        'add_new_item' => 'Nueva zona',
        'menu_name' => 'Zonas de cobertura',
      ],
      'hierarchical' => true,
      'public' => false,
      'publicly_queryable' => false,
      'show_ui' => true,
      'show_admin_column' => true,
      'show_in_nav_menus' => false,
      'show_in_rest' => false,
      'rewrite' => false,
      'query_var' => false,
    ]);
  }

  /**
   * Terminos clmk_habilidad asignados a un producto de WooCommerce. Es la
   * mitad "servicio" de la interseccion servicio<->operario: un operario es
   * compatible con un producto si comparte al menos uno de estos ids (ver
   * CLMK_Directorio y, en Fase 5, el selector de operario en el carrito).
   *
   * @return int[] term_ids
   */
  public static function habilidades_de_producto($product_id) {
    $terminos = wp_get_post_terms(absint($product_id), self::HABILIDAD, ['fields' => 'ids']);
    return is_wp_error($terminos) ? [] : $terminos;
  }
}
