<?php
/**
 * Plugin Name: Control SAS - Estados de pedido (ControlApp)
 * Description: Estados de pedido que corresponden a lo que ve el cliente en la
 *              app de ControlApp, para llevar el pedido desde su pantalla de
 *              edicion: Confirmado - OCR, Confirmado - manual, En preparacion,
 *              En camino, Recibido y Entregado. Cambiar el estado aqui avisa a
 *              ControlApp (webhook) y el cliente lo ve en su pedido y en su
 *              campanita.
 * Version: 2.0.0
 * Author: Control SAS
 * Text Domain: control-pagos-manuales
 * Requires Plugins: woocommerce
 *
 * Se cambian desde el desplegable "Estado" del pedido o desde el cuadro
 * "Acciones del pedido" (Confirmado - manual, En preparacion, En camino).
 *
 * Quien cambia cada estado:
 *  - Confirmado - OCR    -> lo pone ControlApp solo (lectura automatica del
 *                           comprobante coincide). No confirma el pago.
 *  - Confirmado - manual -> tu, tras revisar el pago. Confirma el pago.
 *  - En preparacion      -> tu.
 *  - En camino           -> tu, al despachar.
 *  - Recibido            -> lo pone ControlApp cuando el administrador del
 *                           conjunto confirma que llego completo (ahi se suma
 *                           al inventario del conjunto). No lo cambies a mano:
 *                           ControlApp ignora ese cambio.
 *  - Entregado           -> igual que Recibido, lo confirma el cliente.
 */

if (!defined('ABSPATH')) exit;

final class CLPM_Pagos_Manuales {
  // Sin el prefijo "wc-": asi los ven la API REST y los webhooks. El limite
  // de WooCommerce para el slug completo (con "wc-") es de 20 caracteres.
  const OCR = 'pago-ocr';
  const MANUAL = 'pago-manual';
  const PREPARACION = 'en-preparacion';
  const CAMINO = 'en-camino';
  const RECIBIDO = 'recibido';
  const ENTREGADO = 'entregado';

  /** Estados en el orden en que aparecen en los desplegables. */
  private static function estados() {
    return [
      self::OCR => 'Confirmado - OCR',
      self::MANUAL => 'Confirmado - manual',
      self::PREPARACION => 'En preparación',
      self::CAMINO => 'En camino',
      self::RECIBIDO => 'Recibido',
      self::ENTREGADO => 'Entregado',
    ];
  }

  /** Estados en los que el pedido ya esta pagado (todos menos el de OCR). */
  private static function estados_pagados_propios() {
    return [self::MANUAL, self::PREPARACION, self::CAMINO, self::RECIBIDO, self::ENTREGADO];
  }

  /** Estados que el equipo puede aplicar en masa desde la lista de pedidos. */
  private static function estados_masivos() {
    return [self::MANUAL, self::PREPARACION, self::CAMINO];
  }

  public static function init() {
    add_action('before_woocommerce_init', [__CLASS__, 'declarar_compatibilidad_hpos']);
    add_action('init', [__CLASS__, 'registrar_estados']);
    add_filter('wc_order_statuses', [__CLASS__, 'agregar_a_lista']);

    // "Confirmado - OCR" NO cuenta como pagado: sigue esperando la revision
    // de una persona. Del pago manual en adelante si.
    add_filter('woocommerce_order_is_paid_statuses', [__CLASS__, 'estados_pagados']);
    add_filter('woocommerce_reports_order_statuses', [__CLASS__, 'estados_pagados']);
    foreach (self::estados_pagados_propios() as $estado) {
      // Idempotente (usa la marca _order_stock_reduced): si se salta de
      // "Confirmado - manual" directo a "En camino", el stock igual se
      // descuenta una sola vez.
      add_action('woocommerce_order_status_'.$estado, 'wc_maybe_reduce_stock_levels');
    }

    // Cuadro "Acciones del pedido" (derecha de la pantalla de edicion).
    add_filter('woocommerce_order_actions', [__CLASS__, 'acciones_del_pedido']);
    foreach (self::estados_masivos() as $estado) {
      add_action('woocommerce_order_action_clpm_'.$estado, [__CLASS__, 'ejecutar_accion_del_pedido']);
    }

    add_filter('bulk_actions-edit-shop_order', [__CLASS__, 'acciones_masivas']);
    add_filter('bulk_actions-woocommerce_page_wc-orders', [__CLASS__, 'acciones_masivas']);
    add_filter('handle_bulk_actions-edit-shop_order', [__CLASS__, 'procesar_masivas'], 10, 3);
    add_filter('handle_bulk_actions-woocommerce_page_wc-orders', [__CLASS__, 'procesar_masivas'], 10, 3);

    add_action('admin_head', [__CLASS__, 'estilos_admin']);
  }

  public static function declarar_compatibilidad_hpos() {
    if (class_exists('\Automattic\WooCommerce\Utilities\FeaturesUtil')) {
      \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility(
        'custom_order_tables',
        __FILE__,
        true
      );
    }
  }

  public static function registrar_estados() {
    foreach (self::estados() as $slug => $nombre) {
      $conteo = _n_noop($nombre.' <span class="count">(%s)</span>', $nombre.' <span class="count">(%s)</span>');
      register_post_status('wc-'.$slug, [
        'label' => $nombre,
        'public' => false,
        'exclude_from_search' => false,
        'show_in_admin_all_list' => true,
        'show_in_admin_status_list' => true,
        'label_count' => $conteo,
      ]);
    }
  }

  /** Los deja justo despues de "Pago pendiente" en los desplegables, en orden de flujo. */
  public static function agregar_a_lista($lista) {
    $propios = [];
    foreach (self::estados() as $slug => $nombre) $propios['wc-'.$slug] = $nombre;

    $resultado = [];
    foreach ($lista as $slug => $etiqueta) {
      if (isset($propios[$slug])) continue; // se reinsertan abajo, sin duplicar
      $resultado[$slug] = $etiqueta;
      if ($slug === 'wc-pending') {
        foreach ($propios as $propio => $nombre) $resultado[$propio] = $nombre;
      }
    }
    // Si "Pago pendiente" no existe (tienda personalizada), van al final.
    foreach ($propios as $propio => $nombre) {
      if (!isset($resultado[$propio])) $resultado[$propio] = $nombre;
    }
    return $resultado;
  }

  public static function estados_pagados($estados) {
    foreach (self::estados_pagados_propios() as $estado) {
      if (!in_array($estado, $estados, true)) $estados[] = $estado;
    }
    return $estados;
  }

  /**
   * Las acciones que llevan el pedido en el flujo aparecen en "Acciones del
   * pedido". Solo se ofrecen las que avanzan respecto al estado actual, para
   * no invitar a retroceder (ControlApp ignora los retrocesos).
   */
  public static function acciones_del_pedido($acciones) {
    global $theorder;
    $pedido = $theorder instanceof WC_Order ? $theorder : null;
    $orden = array_keys(self::estados());
    $actual = $pedido ? array_search($pedido->get_status(), $orden, true) : false;

    foreach (self::estados_masivos() as $estado) {
      // Si el pedido ya esta en un estado propio, solo se ofrecen los siguientes.
      if ($actual !== false && array_search($estado, $orden, true) <= $actual) continue;
      $acciones['clpm_'.$estado] = 'Estado: '.self::estados()[$estado];
    }
    return $acciones;
  }

  public static function ejecutar_accion_del_pedido($pedido) {
    $accion = current_action(); // woocommerce_order_action_clpm_<estado>
    $estado = substr($accion, strlen('woocommerce_order_action_clpm_'));
    if (!in_array($estado, self::estados_masivos(), true)) return;
    if (!current_user_can('edit_shop_orders')) return;
    $pedido->update_status($estado, 'Estado cambiado desde "Acciones del pedido" a '.self::estados()[$estado].'.', true);
  }

  public static function acciones_masivas($acciones) {
    foreach (self::estados_masivos() as $estado) {
      $acciones['mark_'.$estado] = 'Cambiar estado a '.self::estados()[$estado];
    }
    return $acciones;
  }

  public static function procesar_masivas($redirect, $accion, $ids) {
    foreach (self::estados_masivos() as $estado) {
      if ($accion !== 'mark_'.$estado) continue;
      if (!current_user_can('edit_shop_orders')) return $redirect;

      $cambiados = 0;
      foreach ((array) $ids as $id) {
        $pedido = wc_get_order($id);
        if (!$pedido) continue;
        $pedido->update_status($estado, 'Cambio de estado en masa a '.self::estados()[$estado].'.', true);
        $cambiados++;
      }
      return add_query_arg(['bulk_action' => 'marked_'.$estado, 'changed' => $cambiados], $redirect);
    }
    return $redirect;
  }

  public static function estilos_admin() {
    $colores = [
      self::OCR => ['#fff3cd', '#7a5d00'],
      self::MANUAL => ['#c6e1c6', '#2c4700'],
      self::PREPARACION => ['#d6e9f8', '#0b4a75'],
      self::CAMINO => ['#e3d9f5', '#4b2a86'],
      self::RECIBIDO => ['#cdeee2', '#0b5c43'],
      self::ENTREGADO => ['#b7e4b4', '#1c5a1a'],
    ];
    echo '<style>';
    foreach ($colores as $slug => $c) {
      echo '.order-status.status-'.$slug.'{background:'.$c[0].';color:'.$c[1].';}';
    }
    echo '</style>';
  }
}

CLPM_Pagos_Manuales::init();
