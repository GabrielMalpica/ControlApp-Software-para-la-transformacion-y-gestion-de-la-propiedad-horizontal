<?php
/**
 * CPT del perfil publico del operario (foto, nombre de pila, bio,
 * experiencia). Deliberadamente NO expone PII: la identidad, documentos y
 * datos sensibles viven en wp_clmk_operario / wp_clmk_documento, nunca en
 * post meta de este CPT.
 *
 * public=false + show_in_rest=false cierran las dos vias por las que
 * WordPress expondria esto sin que lo pidamos: la REST API nativa de
 * wp/v2/clmk_operario, y cualquier URL publica del CPT. El directorio
 * publico de operarios (Fase 3) y el namespace REST clmk/v1 (Fase 9) leen de
 * aqui con selects explicitos de campos publicos, nunca sirviendo el post
 * completo.
 */

if (!defined('ABSPATH')) exit;

class CLMK_CPT {
  const TYPE = 'clmk_operario';

  public static function register() {
    register_post_type(self::TYPE, [
      'labels' => [
        'name' => 'Operarios (Marketplace)',
        'singular_name' => 'Operario',
        'menu_name' => 'Marketplace',
        'add_new_item' => 'Nuevo operario',
        'edit_item' => 'Editar operario',
        'view_item' => 'Ver operario',
        'search_items' => 'Buscar operarios',
        'not_found' => 'No se encontraron operarios',
      ],
      'public' => false,
      'publicly_queryable' => false,
      'exclude_from_search' => true,
      'show_ui' => true,
      // String, no true: cuelga el editor nativo del CPT (y las pantallas de
      // termino de clmk_habilidad/clmk_zona, que se adjuntan a el) como
      // submenu de "Control SAS" en vez de crear su propio item de
      // top-level -confirmado con una instalacion real que sin esto
      // aparecia un "Marketplace" duplicado, separado del menu agrupado.
      'show_in_menu' => defined('CONTROL_SAS_MENU_SLUG') ? CONTROL_SAS_MENU_SLUG : true,
      'show_in_admin_bar' => false,
      'show_in_nav_menus' => false,
      'show_in_rest' => false,
      'supports' => ['title', 'editor', 'thumbnail', 'author'],
      // capability_type por defecto ('post'): cualquier usuario con
      // capabilities de post estandar (administrator, y shop_manager de
      // WooCommerce) puede gestionarlo en wp-admin. El rol clmk_operario NO
      // recibe ninguna capability de post -su unica via de escritura es el
      // panel propio del operario (Fase 6), que siempre valida propiedad
      // contra el user_id de la sesion antes de tocar cualquier fila.
      'has_archive' => false,
      'rewrite' => false,
      'query_var' => false,
      'can_export' => false,
    ]);
  }

  /**
   * Deriva el post_status del CPT a partir del estado en wp_clmk_operario.
   * Unica funcion que decide visibilidad "publica" del perfil a nivel de
   * post: publish solo si esta aprobado y activo, draft en cualquier otro
   * caso. Las consultas publicas (Fase 3+) ademas filtran por estado/activo
   * directamente en wp_clmk_operario -defensa en profundidad, no se confia
   * en un solo control.
   */
  public static function sync_post_status($post_id, $estado, $activo) {
    $status = ($estado === 'aprobado' && $activo) ? 'publish' : 'draft';
    wp_update_post([
      'ID' => $post_id,
      'post_status' => $status,
    ]);
  }
}
