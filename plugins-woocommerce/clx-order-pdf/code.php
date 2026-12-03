<?php
/*
Plugin Name: Control SAS – PDF Pedido (Admin)
Description: En la lista de pedidos (admin) deja solo Pedido, Fecha, Estado
             pago, Estado envío, Total y PDF -separa el "Estado" nativo (que
             mezclaba pago y envío) en dos columnas, y quita las que no se
             usan (Origen, direcciones)-. El PDF trae logo y tabla
             Producto/Cantidad (sin precios). En la pantalla de un pedido,
             si algun producto tiene "Proveedor" (pestaña Insumo ControlApp,
             control_registro_conjuntos/insumo-controlapp.php), se puede descargar un PDF
             por proveedor -solo con lo que a cada uno le corresponde-.
Version: 1.2.0
Author: Control S.A.S.
*/

if (!defined('ABSPATH')) exit;

// === EDITA AQUÍ ===
define('CLX_PDF_LOGO_URL', 'https://controlsas.com.co/wp-content/uploads/2025/07/Mesa-de-trabajo-3@3x-1.png'); // <-- cambia por tu logo
define('CLX_PDF_COLOR_R', 0);   // Verde corporativo (RGB)
define('CLX_PDF_COLOR_G', 150);
define('CLX_PDF_COLOR_B', 70);
// ===================

add_action('admin_init', function () {
  // Endpoint de descarga
  add_action('admin_post_clx_download_order_pdf', 'clx_download_order_pdf');
});

/**
 * Proveedor de un producto (o de su variacion: siempre el del producto
 * padre, ver CLX_Insumo_ControlApp::proveedor_de_producto). Si el plugin de
 * insumos no esta activo, no hay proveedores que filtrar.
 */
function clx_producto_proveedor($product) {
  if (class_exists('CLX_Insumo_ControlApp')) {
    return CLX_Insumo_ControlApp::proveedor_de_producto($product);
  }
  if (!$product || !is_object($product) || !method_exists($product, 'get_id')) return '';
  $id = method_exists($product, 'is_type') && $product->is_type('variation') && method_exists($product, 'get_parent_id')
    ? $product->get_parent_id()
    : $product->get_id();
  return trim((string) get_post_meta($id, '_clx_insumo_proveedor', true));
}

/** Proveedores distintos entre los productos de un pedido, ordenados. */
function clx_proveedores_del_pedido($order) {
  $vistos = [];
  foreach ($order->get_items('line_item') as $item) {
    $proveedor = clx_producto_proveedor($item->get_product());
    if ($proveedor !== '' && !in_array($proveedor, $vistos, true)) $vistos[] = $proveedor;
  }
  sort($vistos, SORT_STRING | SORT_FLAG_CASE);
  return $vistos;
}

/** URL firmada para descargar el PDF completo, o solo de un proveedor. */
function clx_pdf_download_url($order_id, $proveedor = '') {
  $args = ['action' => 'clx_download_order_pdf', 'order_id' => absint($order_id)];
  if ($proveedor !== '') $args['proveedor'] = rawurlencode($proveedor);
  return wp_nonce_url(add_query_arg($args, admin_url('admin-post.php')), 'clx_pdf_' . absint($order_id));
}

/**
 * Caja lateral en la pantalla de un pedido: el PDF completo y, si hay
 * proveedores declarados en sus productos, uno por cada proveedor -para no
 * mandarle a alguien un PDF con insumos que no maneja-.
 */
add_action('add_meta_boxes', function () {
  $pantalla = function_exists('wc_get_page_screen_id') ? wc_get_page_screen_id('shop-order') : 'shop_order';
  add_meta_box('clx_pdf_metabox', 'PDF del pedido', 'clx_pdf_metabox_render', $pantalla, 'side', 'default');
});

function clx_pdf_metabox_render($post_o_pedido) {
  $order = $post_o_pedido instanceof WC_Order
    ? $post_o_pedido
    : (isset($post_o_pedido->ID) ? wc_get_order($post_o_pedido->ID) : null);
  if (!$order) {
    echo '<p>No se pudo cargar el pedido.</p>';
    return;
  }

  echo '<p><a class="button" href="' . esc_url(clx_pdf_download_url($order->get_id())) . '" target="_blank" rel="noopener noreferrer">Descargar PDF completo</a></p>';

  $proveedores = clx_proveedores_del_pedido($order);
  if (!$proveedores) {
    echo '<p class="description">Ningún producto de este pedido tiene proveedor configurado (pestaña "Insumo ControlApp" del producto).</p>';
    return;
  }

  echo '<p style="margin-bottom:4px;"><strong>PDF por proveedor</strong> (solo sus productos):</p>';
  echo '<ul style="margin:0 0 0 2px;">';
  foreach ($proveedores as $proveedor) {
    echo '<li style="margin-bottom:6px;"><a class="button button-small" href="'
      . esc_url(clx_pdf_download_url($order->get_id(), $proveedor))
      . '" target="_blank" rel="noopener noreferrer">' . esc_html($proveedor) . '</a></li>';
  }
  echo '</ul>';
}

/**
 * 1) Columnas del listado de pedidos (admin): se reemplaza el set completo
 * -clasico y HPOS (admin.php?page=wc-orders)- para que quede solo Pedido,
 * Fecha, Estado pago, Estado envío, Total y PDF. Prioridad 40 para correr
 * despues de que WooCommerce (y su columna nativa "Origen"/order attribution)
 * ya registro las suyas.
 */
function clx_columnas_pedidos($columnas) {
  $nuevas = [];
  if (isset($columnas['cb'])) $nuevas['cb'] = $columnas['cb'];
  $nuevas['order_number'] = $columnas['order_number'] ?? 'Pedido';
  $nuevas['order_date'] = $columnas['order_date'] ?? 'Fecha';
  $nuevas['clx_estado_pago'] = 'Estado pago';
  $nuevas['clx_estado_envio'] = 'Estado envío';
  $nuevas['order_total'] = $columnas['order_total'] ?? 'Total';
  $nuevas['clx_pdf'] = 'PDF';
  return $nuevas;
}
add_filter('manage_edit-shop_order_columns', 'clx_columnas_pedidos', 40);
add_filter('manage_woocommerce_page_wc-orders_columns', 'clx_columnas_pedidos', 40);

add_action('manage_shop_order_posts_custom_column', function ($column, $post_id) {
  if ($column === 'clx_pdf') {
    echo clx_pdf_button_html($post_id);
    return;
  }
  if (in_array($column, ['clx_estado_pago', 'clx_estado_envio'], true)) {
    $order = wc_get_order($post_id);
    if ($order) clx_render_estado_columna($column, $order->get_status());
  }
}, 30, 2);

add_action('manage_woocommerce_page_wc-orders_custom_column', function ($column, $order) {
  if ($column === 'clx_pdf') {
    $order_id = is_object($order) && method_exists($order, 'get_id') ? $order->get_id() : 0;
    if ($order_id) echo clx_pdf_button_html($order_id);
    return;
  }
  if (in_array($column, ['clx_estado_pago', 'clx_estado_envio'], true) && is_object($order) && method_exists($order, 'get_status')) {
    clx_render_estado_columna($column, $order->get_status());
  }
}, 30, 2);

/**
 * Un solo status de WooCommerce (que aqui mezcla pago y envio: "pago-ocr",
 * "en-camino", "entregado", etc. -ver control-pagos-manuales/
 * control-pagos-manuales.php-) se separa en dos textos independientes.
 */
function clx_estado_pago_datos($status) {
  switch ($status) {
    case 'pending':   return ['Pendiente', '#fff3cd', '#7a5d00'];
    case 'pago-ocr':  return ['Por confirmar', '#fff3cd', '#7a5d00'];
    case 'on-hold':   return ['En espera', '#f8dcb4', '#7a4a00'];
    case 'failed':    return ['Fallido', '#f8d0d0', '#7a1a1a'];
    case 'cancelled': return ['Cancelado', '#e2e2e2', '#555555'];
    case 'refunded':  return ['Reembolsado', '#e2e2e2', '#555555'];
    // Del pago confirmado en adelante (ver estados_pagados_propios() en
    // control-pagos-manuales.php): "pago-manual" es la confirmacion manual
    // de siempre; "processing" es como Factus Pay marca el pago automatico.
    case 'pago-manual':
    case 'processing':
    case 'completed':
    case 'en-preparacion':
    case 'en-camino':
    case 'recibido':
    case 'entregado':
      return ['Pagado', '#c6e1c6', '#2c4700'];
    default:
      $nombre = function_exists('wc_get_order_status_name') ? wc_get_order_status_name($status) : $status;
      return [$nombre, '#e2e2e2', '#555555'];
  }
}

function clx_estado_envio_datos($status) {
  switch ($status) {
    case 'en-preparacion': return ['En preparación', '#d6e9f8', '#0b4a75'];
    case 'en-camino':      return ['En camino', '#e3d9f5', '#4b2a86'];
    case 'recibido':       return ['Recibido', '#cdeee2', '#0b5c43'];
    case 'entregado':
    case 'completed':
      return ['Entregado', '#b7e4b4', '#1c5a1a'];
    case 'cancelled':
      return ['Cancelado', '#e2e2e2', '#555555'];
    case 'pago-manual':
    case 'processing':
      // Ya esta pagado, todavia no se marco "En preparacion".
      return ['Por preparar', '#f3f3f3', '#666666'];
    default:
      // Pago pendiente/fallido/etc.: todavia no hay nada que enviar.
      return ['—', '#f3f3f3', '#999999'];
  }
}

function clx_render_estado_columna($column, $status) {
  if ($column === 'clx_estado_pago') {
    [$texto, $fondo, $color] = clx_estado_pago_datos($status);
  } elseif ($column === 'clx_estado_envio') {
    [$texto, $fondo, $color] = clx_estado_envio_datos($status);
  } else {
    return;
  }
  printf(
    '<mark style="display:inline-block;padding:2px 10px;border-radius:12px;font-size:12px;font-weight:600;background:%s;color:%s;">%s</mark>',
    esc_attr($fondo),
    esc_attr($color),
    esc_html($texto)
  );
}

function clx_pdf_button_html($order_id){
  if (!current_user_can('manage_woocommerce')) return '';
  return '<a class="button" href="' . esc_url(clx_pdf_download_url($order_id)) . '" target="_blank" rel="noopener noreferrer">Descargar PDF</a>';
}

/**
 * utf8_decode() esta obsoleta desde PHP 8.2 (y se quita en PHP 9): en un
 * servidor con display_errors activo, ese aviso se imprime ANTES de los
 * header() de abajo y el navegador descarga un archivo de texto con el
 * error en vez de un PDF ("no me esta sirviendo, esta mandando errores").
 * FPDF sigue esperando Latin-1 (ISO-8859-1); mb_convert_encoding hace la
 * misma conversion sin el aviso.
 */
function clx_pdf_txt($str) {
  $str = (string) $str;
  if (function_exists('mb_convert_encoding')) {
    return mb_convert_encoding($str, 'ISO-8859-1', 'UTF-8');
  }
  return $str;
}

/**
 * 2) Generar y descargar el PDF
 */
function clx_download_order_pdf(){
  if (!current_user_can('manage_woocommerce')) wp_die('No autorizado');

  $order_id = isset($_GET['order_id']) ? absint($_GET['order_id']) : 0;
  if (!$order_id) wp_die('Pedido inválido');

  check_admin_referer('clx_pdf_' . $order_id);

  if (!class_exists('WooCommerce')) wp_die('WooCommerce no está activo');

  $order = wc_get_order($order_id);
  if (!$order) wp_die('No se encontró el pedido');

  // Sin proveedor -> PDF completo (compatibilidad con el boton de siempre).
  // Con proveedor -> solo los items de ese producto (ver clx_pdf_metabox_render).
  $proveedor = isset($_GET['proveedor']) ? sanitize_text_field(wp_unslash($_GET['proveedor'])) : '';

  // Cargar FPDF
  $fpdf_path = plugin_dir_path(__FILE__) . 'lib/fpdf/fpdf.php';
  if (!file_exists($fpdf_path)) {
    wp_die('Falta la librería FPDF. Debes colocar: lib/fpdf/fpdf.php');
  }
  require_once $fpdf_path;

  // Crear PDF
  $pdf = new FPDF('P', 'mm', 'A4');
  $pdf->AddPage();
  $pdf->SetAutoPageBreak(true, 15);

  // Header con franja verde
  $pdf->SetFillColor(CLX_PDF_COLOR_R, CLX_PDF_COLOR_G, CLX_PDF_COLOR_B);
  $pdf->Rect(0, 0, 210, 22, 'F');

  // Logo (si carga). El logo nunca debe tumbar el PDF completo: si algo
  // falla (red, formato no soportado por FPDF) se omite y se sigue.
  $logo_tmp = clx_pdf_download_logo_temp(CLX_PDF_LOGO_URL);
  if ($logo_tmp) {
    try {
      $pdf->SetFillColor(255, 255, 255);
      $pdf->Rect(10, 5, 35, 12, 'F');
      $pdf->Image($logo_tmp, 11, 6, 33, 10);
    } catch (\Throwable $e) {
      // Best-effort: el resto del PDF se genera igual, sin logo.
    }
  }

  // Título
  $pdf->SetTextColor(255,255,255);
  $pdf->SetFont('Arial', 'B', 14);
  $pdf->SetXY(50, 7);
  // Guion normal, no raya "—": esta fuera del rango de ISO-8859-1 y
  // mb_convert_encoding la cambiaria por "?" en el PDF.
  $titulo = $proveedor !== '' ? 'Resumen de pedido - Proveedor: ' . $proveedor : 'Resumen de pedido (para proveedor)';
  $pdf->Cell(150, 8, clx_pdf_txt($titulo), 0, 1, 'L');

  // Info pedido
  $pdf->Ln(6);
  $pdf->SetTextColor(0,0,0);
  $pdf->SetFont('Arial', 'B', 12);
  $pdf->Cell(0, 7, clx_pdf_txt('Pedido #' . $order->get_order_number()), 0, 1);

  $pdf->SetFont('Arial', '', 10);
  $date = $order->get_date_created() ? $order->get_date_created()->date_i18n('Y-m-d H:i') : '';
  $pdf->Cell(0, 6, clx_pdf_txt('Fecha: ' . $date), 0, 1);

  $customer = trim($order->get_billing_first_name() . ' ' . $order->get_billing_last_name());
  if (!$customer) $customer = $order->get_billing_company();
  if ($customer) $pdf->Cell(0, 6, clx_pdf_txt('Cliente: ' . $customer), 0, 1);

  // Dirección de envío (opcional). get_formatted_shipping_address() separa
  // cada linea (direccion, ciudad, etc.) con "<br/>"; quitar las etiquetas
  // sin reemplazarlas por algo deja todo pegado ("...MoreliaVillavicencio").
  // Se convierten a ", " antes de quitar el resto de etiquetas.
  $ship = $order->get_formatted_shipping_address();
  if ($ship) {
    $ship_texto = preg_replace('#<br\s*/?>#i', ', ', $ship);
    $ship_texto = wp_strip_all_tags($ship_texto);
    $ship_texto = preg_replace('/,(\s*,)+/', ',', $ship_texto); // linea vacia -> coma doble
    $ship_texto = trim($ship_texto, " ,\t\n\r");
    if ($ship_texto !== '') {
      $pdf->MultiCell(0, 5, clx_pdf_txt("Envío:\n" . $ship_texto), 0, 'L');
    }
  }

  $pdf->Ln(4);

  // Tabla Productos / Cantidad
  $pdf->SetFont('Arial', 'B', 10);
  $pdf->SetFillColor(245,245,245);
  $pdf->Cell(150, 8, clx_pdf_txt('Producto / Servicio'), 1, 0, 'L', true);
  $pdf->Cell(40, 8, clx_pdf_txt('Cantidad'), 1, 1, 'C', true);

  $pdf->SetFont('Arial', '', 10);
  $hubo_items = false;
  foreach ($order->get_items('line_item') as $item_id => $item) {
    // Con proveedor: solo sus productos -para no mandarle items que no maneja-.
    if ($proveedor !== '' && clx_producto_proveedor($item->get_product()) !== $proveedor) continue;
    $hubo_items = true;

    $name = $item->get_name();
    $qty  = $item->get_quantity();

    // filas
    $pdf->Cell(150, 7, clx_pdf_txt($name), 1, 0, 'L');
    $pdf->Cell(40, 7, (string)$qty, 1, 1, 'C');
  }
  if ($proveedor !== '' && !$hubo_items) {
    $pdf->SetFont('Arial', 'I', 10);
    $pdf->Cell(190, 8, clx_pdf_txt('Este pedido no tiene productos de "' . $proveedor . '".'), 1, 1, 'L');
  }

  // Nota final
  $pdf->Ln(6);
  $pdf->SetFont('Arial', 'I', 9);
  $pdf->SetTextColor(80,80,80);
  $pdf->MultiCell(0, 5, clx_pdf_txt('Nota: Este documento no incluye precios. Se utiliza únicamente para alistamiento y despacho de productos.'), 0, 'L');

  // Descargar
  $filename = 'pedido-' . $order->get_order_number() . ($proveedor !== '' ? '-' . sanitize_title($proveedor) : '') . '.pdf';

  // Limpieza de TODOS los buffers (WordPress suele anidar varios): si queda
  // uno solo con un aviso de otro plugin, igual corrompe la descarga.
  while (ob_get_level() > 0) {
    ob_end_clean();
  }

  header('Content-Type: application/pdf');
  header('Content-Disposition: attachment; filename="' . $filename . '"');
  header('Cache-Control: private, max-age=0, must-revalidate');
  header('Pragma: public');

  $pdf->Output('D', $filename);

  // borrar logo temp
  if ($logo_tmp && file_exists($logo_tmp)) @unlink($logo_tmp);
  exit;
}

/**
 * Descarga el logo a un archivo temporal para que FPDF lo pueda usar.
 *
 * FPDF adivina el tipo de imagen (PNG/JPG/GIF) por la EXTENSION del archivo,
 * no por su contenido -y wp_tempnam() genera un nombre sin extension util
 * (algo como ".tmp")-. Sin esto, FPDF lanza "Unsupported image type: tmp" y
 * tumba TODO el PDF (error critico de WordPress). Por eso aqui se detecta el
 * tipo real de la imagen descargada y se renombra con la extension correcta.
 */
function clx_pdf_download_logo_temp($url){
  if (!$url) return '';
  $response = wp_remote_get($url, ['timeout' => 8]);
  if (is_wp_error($response)) return '';
  $code = wp_remote_retrieve_response_code($response);
  if ($code !== 200) return '';
  $body = wp_remote_retrieve_body($response);
  if (!$body) return '';

  $tmp = wp_tempnam('clx_logo');
  if (!$tmp) return '';
  file_put_contents($tmp, $body);

  $info = @getimagesize($tmp);
  $mime = $info['mime'] ?? '';
  if ($mime === 'image/png') {
    $ext = 'png';
  } elseif ($mime === 'image/jpeg') {
    $ext = 'jpg';
  } elseif ($mime === 'image/gif') {
    $ext = 'gif';
  } else {
    // Formato que FPDF no soporta (webp, svg, etc.): se omite el logo en
    // vez de tumbar el PDF.
    @unlink($tmp);
    return '';
  }

  $con_extension = $tmp . '.' . $ext;
  if (@rename($tmp, $con_extension)) {
    return $con_extension;
  }
  @unlink($tmp);
  return '';
}
