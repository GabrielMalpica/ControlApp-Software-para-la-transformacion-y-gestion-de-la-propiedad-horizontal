<?php
/**
 * Insumo para ControlApp: como se suma un producto de la tienda al inventario
 * de un conjunto cuando el administrador confirma que el pedido llego completo.
 *
 * Pestana "Insumo ControlApp" del producto, con los MISMOS dos modos del modal
 * "Agregar insumo personalizado" de la app:
 *
 *  - Por unidades: se cuenta en piezas (escobas, sillas, pares, kits).
 *  - Por empaques con contenido: tarros, cajas, galones; cada empaque trae
 *    una cantidad medible (1,8 L, 500 g) que ControlApp muestra como total.
 *
 * Si el producto declara el modo (y sus datos), ControlApp crea el insumo solo
 * y NO pide mapear el producto a mano al confirmar la recepcion.
 *
 * PRODUCTOS VARIABLES (varias variaciones/tamanos). Ahi no existe un unico
 * "cada tarro contiene": cada variacion trae algo distinto. Hay dos caminos:
 *
 *  1. Por unidades + "todas las variaciones suman al mismo insumo": es UN solo
 *     insumo (ej. Sanitabs, contado en pastillas) y cada variacion dice cuantas
 *     trae (la de 60 trae 60, la de 120 trae 120).
 *  2. Cada variacion es su propio insumo: por empaques (tarro de 1,8 L y tarro
 *     de 3,8 L son insumos distintos, cada uno con su contenido), o por
 *     unidades sin marcar "mismo insumo".
 *
 * En el producto variable se define el modo y el nombre del empaque/unidad
 * (compartido por todas); el contenido o la cantidad de cada tamano se
 * escribe en cada variacion... o NO hace falta escribirlo: si esta vacio se
 * toma AUTOMATICAMENTE de los atributos de la variacion (la que ya define el
 * precio por cantidad: "60", "x60 pastillas", "1,8 L"), ver
 * deducir_de_atributos(). Un valor escrito a mano siempre gana.
 */

if (!defined('ABSPATH')) exit;

final class CLX_Insumo_ControlApp
{
    const META_MODO = '_clx_insumo_modo';                 // '' | 'unidad' | 'empaque'
    const META_UNIDAD = '_clx_insumo_unidad';             // "unidad", "par"... o "tarro", "caja"...
    const META_CONTENIDO = '_clx_insumo_contenido';       // solo empaque: 1.8
    const META_UNIDAD_CONTENIDO = '_clx_insumo_unidad_contenido'; // solo empaque: "L"
    const META_FACTOR = '_clx_factor_inventario';         // cuantas unidades/empaques trae cada unidad vendida
    const META_CATEGORIA = '_clx_insumo_categoria';
    const META_UMBRAL = '_clx_insumo_umbral';
    const META_COMPARTIDO = '_clx_insumo_compartido';     // 'yes' | 'no' (solo producto variable, por unidades)
    // Solo a nivel de PRODUCTO (no por variacion: el proveedor no suele
    // cambiar entre tamanos del mismo producto). Independiente del modo -se
    // guarda aunque el producto no tenga el mapeo de inventario configurado-.
    // La usa clx-order-pdf/code.php para generar, por pedido, un PDF que solo
    // lleve lo que le corresponde a cada proveedor.
    const META_PROVEEDOR = '_clx_insumo_proveedor';

    const MODOS = ['unidad', 'empaque'];

    // Valores identicos al enum CategoriaInsumo de ControlApp (Prisma) -no
    // traducir ni reordenar sin cambiar tambien alla.
    const CATEGORIAS = [
        'LIMPIEZA' => 'Limpieza',
        'JARDINERIA' => 'Jardinería',
        'PISCINA' => 'Piscina',
        'FERRETERIA' => 'Ferretería',
        'OTROS' => 'Otros',
    ];

    // Mismas sugerencias que el modal de la app.
    const SUGERENCIAS_UNIDAD = ['unidad', 'par', 'resma', 'kit', 'juego'];
    const SUGERENCIAS_EMPAQUE = ['tarro', 'caja', 'paquete', 'rollo', 'bulto', 'botella', 'galón', 'saco'];
    const SUGERENCIAS_MEDIDA = ['L', 'ml', 'gal', 'kg', 'g', 'oz'];

    public static function init()
    {
        add_filter('woocommerce_product_data_tabs', [__CLASS__, 'agregar_pestana']);
        add_action('woocommerce_product_data_panels', [__CLASS__, 'panel_producto']);
        add_action('woocommerce_process_product_meta', [__CLASS__, 'guardar_producto']);

        add_action('woocommerce_product_after_variable_attributes', [__CLASS__, 'campos_variacion'], 10, 3);
        add_action('woocommerce_save_product_variation', [__CLASS__, 'guardar_variacion'], 10, 2);
        add_filter('woocommerce_rest_prepare_product_variation_object', [__CLASS__, 'exponer_variacion_rest'], 10, 3);

        add_action('admin_head', [__CLASS__, 'estilos']);
        add_action('admin_footer', [__CLASS__, 'script']);
    }

    // ------------------------------------------------------------------
    // Lectura (compartida por el formulario y por la API)
    // ------------------------------------------------------------------

    /** Datos normalizados de un producto o variacion, tal como los usa ControlApp. */
    public static function leer($post_id)
    {
        $modo = (string) get_post_meta($post_id, self::META_MODO, true);
        $unidad = (string) get_post_meta($post_id, self::META_UNIDAD, true);
        // Productos guardados antes de existir el selector de modo (no tienen
        // ni siquiera la meta): con unidad declarada eran "por unidad". Si la
        // meta existe, manda lo que diga, incluso vacio.
        if (!metadata_exists('post', $post_id, self::META_MODO)) {
            $modo = $unidad !== '' ? 'unidad' : '';
        } elseif (!in_array($modo, self::MODOS, true)) {
            $modo = '';
        }

        $contenido = get_post_meta($post_id, self::META_CONTENIDO, true);
        $factor = get_post_meta($post_id, self::META_FACTOR, true);
        $umbral = get_post_meta($post_id, self::META_UMBRAL, true);
        $categoria = (string) get_post_meta($post_id, self::META_CATEGORIA, true);
        $medida = (string) get_post_meta($post_id, self::META_UNIDAD_CONTENIDO, true);
        $proveedor = trim((string) get_post_meta($post_id, self::META_PROVEEDOR, true));

        return [
            'modo' => $modo !== '' ? $modo : null,
            'unidad' => $unidad !== '' ? $unidad : null,
            'contenido' => is_numeric($contenido) && (float) $contenido > 0 ? (float) $contenido : null,
            'unidad_contenido' => $medida !== '' ? $medida : null,
            'factor' => is_numeric($factor) && (float) $factor > 0 ? (float) $factor : null,
            'categoria' => array_key_exists($categoria, self::CATEGORIAS) ? $categoria : null,
            'umbral' => is_numeric($umbral) ? (int) $umbral : null,
            'compartido' => get_post_meta($post_id, self::META_COMPARTIDO, true) === 'yes',
            'proveedor' => $proveedor !== '' ? $proveedor : null,
        ];
    }

    /**
     * Proveedor de un producto o variacion (siempre el del PRODUCTO: no se
     * declara por variacion). Usado por clx-order-pdf/code.php.
     */
    public static function proveedor_de_producto($product)
    {
        if (!$product || !is_object($product) || !method_exists($product, 'get_id')) return '';
        $id = method_exists($product, 'is_type') && $product->is_type('variation') && method_exists($product, 'get_parent_id')
            ? $product->get_parent_id()
            : $product->get_id();
        return trim((string) get_post_meta($id, self::META_PROVEEDOR, true));
    }

    // ------------------------------------------------------------------
    // Cantidad tomada de los atributos de la variacion
    // ------------------------------------------------------------------

    /** "1,8" -> 1.8, "1.000" -> 1000, "60" -> 60. Un solo separador con 3 digitos detras es de miles. */
    private static function numero_desde_texto($texto)
    {
        $t = trim($texto);
        if ($t === '' || !preg_match('/^\d+([.,]\d+)*$/', $t)) return null;
        $tiene_punto = strpos($t, '.') !== false;
        $tiene_coma = strpos($t, ',') !== false;
        if ($tiene_punto && $tiene_coma) {
            $decimal = strrpos($t, '.') > strrpos($t, ',') ? '.' : ',';
            $miles = $decimal === '.' ? ',' : '.';
            $t = str_replace($miles, '', $t);
            $t = str_replace($decimal, '.', $t);
        } elseif ($tiene_punto || $tiene_coma) {
            $sep = $tiene_punto ? '.' : ',';
            $partes = explode($sep, $t);
            if (count($partes) > 2 || strlen($partes[count($partes) - 1]) === 3) {
                $t = implode('', $partes); // miles
            } else {
                $t = str_replace($sep, '.', $t); // decimal
            }
        }
        $n = (float) $t;
        return $n > 0 ? $n : null;
    }

    /** Unidad de medida normalizada a las mismas que ofrece la app (L, ml, gal, kg, g, oz), o null. */
    private static function medida_desde_texto($texto)
    {
        $m = strtolower(trim($texto));
        $mapa = [
            'l' => 'L', 'lt' => 'L', 'lts' => 'L', 'litro' => 'L', 'litros' => 'L',
            'ml' => 'ml', 'mililitro' => 'ml', 'mililitros' => 'ml',
            'gal' => 'gal', 'galon' => 'gal', 'galones' => 'gal', 'galón' => 'gal',
            'kg' => 'kg', 'kgs' => 'kg', 'kilo' => 'kg', 'kilos' => 'kg',
            'g' => 'g', 'gr' => 'g', 'grs' => 'g', 'gramo' => 'g', 'gramos' => 'g',
            'oz' => 'oz', 'onza' => 'oz', 'onzas' => 'oz',
        ];
        return $mapa[$m] ?? null;
    }

    /**
     * Cantidad que aparece en un texto de atributo: "60", "x60 pastillas",
     * "Caja x 12", "1,8 L", "500 g". Devuelve ['numero' => float|null,
     * 'medida' => 'L'|...|null]. Si el texto trae varias cantidades prefiere
     * la que va con una unidad de medida conocida; si no, la primera.
     */
    public static function extraer_cantidad($texto)
    {
        $vacio = ['numero' => null, 'medida' => null];
        if (!is_string($texto) || !preg_match_all('/(\d+(?:[.,]\d+)*)\s*([\p{L}]{0,12})/u', $texto, $m, PREG_SET_ORDER)) return $vacio;

        $primero = null;
        foreach ($m as $hallazgo) {
            $numero = self::numero_desde_texto($hallazgo[1]);
            if ($numero === null) continue;
            $medida = self::medida_desde_texto($hallazgo[2] ?? '');
            if ($medida !== null) return ['numero' => $numero, 'medida' => $medida];
            if ($primero === null) $primero = ['numero' => $numero, 'medida' => null];
        }
        return $primero ?? $vacio;
    }

    /**
     * Lo que ya define el precio por cantidad -los atributos de la variacion
     * (pastillas = 60)- sirve tambien para el inventario, asi que no hay que
     * escribirlo dos veces. Prefiere el atributo que trae unidad de medida.
     */
    public static function deducir_de_atributos($variation_id)
    {
        $vacio = ['numero' => null, 'medida' => null, 'texto' => null];
        if (!function_exists('wc_get_product')) return $vacio;
        $variacion = wc_get_product($variation_id);
        if (!$variacion || !method_exists($variacion, 'get_attributes')) return $vacio;

        $mejor = null;
        foreach ((array) $variacion->get_attributes() as $taxonomia => $valor) {
            $valor = (string) $valor;
            if ($valor === '') continue;
            $texto = $valor;
            if (taxonomy_exists($taxonomia)) {
                $termino = get_term_by('slug', $valor, $taxonomia);
                if ($termino && !is_wp_error($termino)) $texto = $termino->name;
            }
            $cantidad = self::extraer_cantidad($texto);
            if ($cantidad['numero'] === null) continue;
            $cantidad['texto'] = $texto;
            if ($cantidad['medida'] !== null) return $cantidad;
            if ($mejor === null) $mejor = $cantidad;
        }
        return $mejor ?? $vacio;
    }

    /**
     * Datos de una variacion tal como los usara ControlApp: lo escrito a mano
     * gana; lo que falte se toma de sus atributos segun el modo (heredado del
     * producto si la variacion no cambia el suyo).
     * - por unidades: la cantidad que trae ("60") -> factor.
     * - por empaques: el contenido ("1,8 L") -> contenido y unidad de medida.
     */
    public static function leer_variacion_efectivo($variation_id, $parent_id)
    {
        $d = self::leer($variation_id);
        $padre = $parent_id ? self::leer($parent_id) : null;
        $d['modo_efectivo'] = $d['modo'] ?? ($padre['modo'] ?? null);
        $auto = self::deducir_de_atributos($variation_id);
        $d['auto'] = $auto;

        if ($d['modo_efectivo'] === 'unidad' && $d['factor'] === null && $auto['numero'] !== null) {
            $d['factor'] = $auto['numero'];
        }
        if ($d['modo_efectivo'] === 'empaque') {
            if ($d['contenido'] === null && $auto['numero'] !== null) $d['contenido'] = $auto['numero'];
            if ($d['unidad_contenido'] === null && $auto['medida'] !== null) $d['unidad_contenido'] = $auto['medida'];
        }
        return $d;
    }

    /** Campos para la Store API (namespace clx_catalogo) del producto. */
    public static function datos_store_api($product_id)
    {
        $d = self::leer($product_id);
        return [
            'insumo_modo' => $d['modo'],
            'insumo_unidad' => $d['unidad'],
            'insumo_contenido' => $d['contenido'],
            'insumo_unidad_contenido' => $d['unidad_contenido'],
            'factor_inventario' => $d['factor'],
            'insumo_categoria' => $d['categoria'],
            'insumo_umbral' => $d['umbral'],
            'insumo_compartido' => $d['compartido'],
        ];
    }

    public static function esquema_store_api()
    {
        return [
            'insumo_modo' => [
                'description' => 'Como se cuenta el insumo en ControlApp: "unidad" o "empaque" (con contenido).',
                'type' => ['string', 'null'],
                'readonly' => true,
            ],
            'insumo_unidad' => [
                'description' => 'Unidad de conteo (o nombre del empaque) del insumo (ControlApp).',
                'type' => ['string', 'null'],
                'readonly' => true,
            ],
            'insumo_contenido' => [
                'description' => 'Solo por empaques: cantidad medible que trae cada empaque (ControlApp).',
                'type' => ['number', 'null'],
                'readonly' => true,
            ],
            'insumo_unidad_contenido' => [
                'description' => 'Solo por empaques: unidad de medida del contenido, ej. L, kg (ControlApp).',
                'type' => ['string', 'null'],
                'readonly' => true,
            ],
            'factor_inventario' => [
                'description' => 'Unidades (o empaques) de inventario que trae cada unidad vendida (ControlApp).',
                'type' => ['number', 'null'],
                'readonly' => true,
            ],
            'insumo_categoria' => [
                'description' => 'Categoria del insumo (ControlApp).',
                'type' => ['string', 'null'],
                'readonly' => true,
            ],
            'insumo_umbral' => [
                'description' => 'Umbral bajo del insumo (ControlApp).',
                'type' => ['integer', 'null'],
                'readonly' => true,
            ],
            'insumo_compartido' => [
                'description' => 'Producto variable: todas las variaciones suman al mismo insumo (ControlApp).',
                'type' => 'boolean',
                'readonly' => true,
            ],
        ];
    }

    /** Mismos campos por variacion en la REST v3 (lo que consume ControlApp). */
    public static function exponer_variacion_rest($response, $object, $request)
    {
        if (!($response instanceof WP_REST_Response) || !is_object($object) || !method_exists($object, 'get_id')) {
            return $response;
        }
        // Con lo que falte tomado de los atributos de la variacion.
        $d = self::leer_variacion_efectivo($object->get_id(), method_exists($object, 'get_parent_id') ? $object->get_parent_id() : 0);
        $data = $response->get_data();
        $data['clx_insumo_modo'] = $d['modo'];
        $data['clx_insumo_unidad'] = $d['unidad'];
        $data['clx_insumo_contenido'] = $d['contenido'];
        $data['clx_insumo_unidad_contenido'] = $d['unidad_contenido'];
        $data['clx_factor_inventario'] = $d['factor'];
        $data['clx_insumo_categoria'] = $d['categoria'];
        $data['clx_insumo_umbral'] = $d['umbral'];
        $response->set_data($data);
        return $response;
    }

    // ------------------------------------------------------------------
    // Formulario del producto: pestana "Insumo ControlApp"
    // ------------------------------------------------------------------

    public static function agregar_pestana($tabs)
    {
        $tabs['clx_insumo'] = [
            'label' => 'Insumo ControlApp',
            'target' => 'clx_insumo_data',
            'class' => ['show_if_simple', 'show_if_variable'],
            'priority' => 65,
        ];
        return $tabs;
    }

    /** Chips clicables que rellenan un campo (como en el modal de la app). $destino = clase del input. */
    private static function chips($lista, $destino, $extra_clase = '')
    {
        echo '<span class="clx-chips ' . esc_attr($extra_clase) . '" data-destino="' . esc_attr($destino) . '">';
        foreach ($lista as $item) {
            echo '<button type="button" class="button button-small clx-chip" data-valor="' . esc_attr($item) . '">' . esc_html($item) . '</button> ';
        }
        echo '</span>';
    }

    private static function campo_unidad($n, $d)
    {
        echo '<p class="form-field clx-campo-unidad"><label class="clx-lbl-unidad">Unidad de conteo</label>';
        echo '<input type="text" class="clx-unidad short" name="' . esc_attr($n('clx_insumo_unidad')) . '" value="' . esc_attr($d['unidad'] ?? '') . '" placeholder="Ej: unidad, par, resma" autocomplete="off" />';
        self::chips(self::SUGERENCIAS_UNIDAD, '.clx-unidad', 'clx-chips-unidad');
        self::chips(self::SUGERENCIAS_EMPAQUE, '.clx-unidad', 'clx-chips-empaque');
        echo '</p>';
    }

    private static function campos_contenido($n, $d, $clase_contenedor)
    {
        echo '<div class="' . esc_attr($clase_contenedor) . '">';
        echo '<p class="form-field"><label class="clx-lbl-contenido">Cada empaque contiene</label>';
        echo '<input type="number" step="any" min="0" class="clx-contenido short" name="' . esc_attr($n('clx_insumo_contenido')) . '" value="' . esc_attr($d['contenido'] ?? '') . '" placeholder="Ej: 1.8" />';
        echo ' <input type="text" class="clx-medida short" name="' . esc_attr($n('clx_insumo_unidad_contenido')) . '" value="' . esc_attr($d['unidad_contenido'] ?? '') . '" placeholder="Unidad de medida: L, kg" autocomplete="off" />';
        self::chips(self::SUGERENCIAS_MEDIDA, '.clx-medida');
        echo '</p></div>';
    }

    private static function campo_factor($n, $d, $clase_contenedor, $variacion)
    {
        echo '<p class="form-field ' . esc_attr($clase_contenedor) . '"><label class="clx-lbl-factor">Cada unidad que vendes aquí trae</label>';
        echo '<input type="number" step="any" min="0" class="clx-factor short" name="' . esc_attr($n('clx_factor_inventario')) . '" value="' . esc_attr($d['factor'] ?? '') . '" placeholder="1" />';
        echo '<span class="clx-factor-sufijo"></span>';
        echo '<span class="description clx-ayuda-factor">' . ($variacion
            ? 'Déjalo vacío para usar la cantidad de los atributos de la variación.'
            : 'Vacío = 1. Si aquí vendes una caja de 12 escobas y las cuentas por unidad, escribe 12: comprar 2 cajas suma 24.') . '</span></p>';
    }

    private static function campos_categoria_umbral($n, $d, $variacion)
    {
        echo '<p class="form-field"><label>Categoría</label><select class="short" name="' . esc_attr($n('clx_insumo_categoria')) . '">';
        if ($variacion) echo '<option value="">(usar la del producto)</option>';
        foreach (self::CATEGORIAS as $valor => $nombre) {
            $actual = $d['categoria'] ?? ($variacion ? '' : 'OTROS');
            echo '<option value="' . esc_attr($valor) . '"' . selected($actual, $valor, false) . '>' . esc_html($nombre) . '</option>';
        }
        echo '</select></p>';

        echo '<p class="form-field"><label>Umbral bajo (opcional)</label>';
        echo '<input type="number" step="1" min="0" class="short" name="' . esc_attr($n('clx_insumo_umbral')) . '" value="' . esc_attr($d['umbral'] ?? '') . '" />';
        echo '<span class="description">Cantidad mínima antes de avisar que el insumo está bajo. Vacío = sin aviso.</span></p>';
    }

    private static function selector_modo($n, $d, $variacion)
    {
        echo '<p class="form-field"><label>¿Cómo se cuenta?</label>';
        echo '<select class="clx-modo" name="' . esc_attr($n('clx_insumo_modo')) . '">';
        echo '<option value=""' . selected($d['modo'] ?? '', '', false) . '>' . ($variacion ? '(usar lo del producto)' : 'No configurado — ControlApp pedirá mapearlo a mano') . '</option>';
        echo '<option value="unidad"' . selected($d['modo'] ?? '', 'unidad', false) . '>Por unidades — escobas, sillas, pares, kits</option>';
        echo '<option value="empaque"' . selected($d['modo'] ?? '', 'empaque', false) . '>Por empaques con contenido — tarros, cajas, galones</option>';
        echo '</select></p>';
    }

    /** Solo a nivel de producto (ver META_PROVEEDOR). Independiente del modo:
     * siempre visible, aunque el producto no tenga el mapeo configurado. */
    private static function campo_proveedor($n, $d)
    {
        echo '<p class="form-field"><label>Proveedor</label>';
        echo '<input type="text" class="clx-proveedor" name="' . esc_attr($n('clx_insumo_proveedor')) . '" value="' . esc_attr($d['proveedor'] ?? '') . '" placeholder="Ej: Distribuciones ABC" autocomplete="off" />';
        echo '<span class="description">A quién se le compra este producto. Al generar el PDF de un pedido desde "Pedidos", se puede pedir uno que incluya solo lo de este proveedor.</span></p>';
    }

    /** Bloque del PRODUCTO (simple o variable). */
    private static function bloque_producto($d)
    {
        $n = function ($campo) { return $campo; };
        echo '<div class="clx-insumo-box" data-variacion="0">';
        self::campo_proveedor($n, $d);
        self::selector_modo($n, $d, false);

        echo '<div class="clx-detalle">';
        self::campo_unidad($n, $d);

        // Datos que en un producto SIMPLE se escriben aqui y en uno VARIABLE
        // se escriben en cada variacion (cada tamano trae algo distinto).
        self::campos_contenido($n, $d, 'clx-solo-empaque clx-nivel-producto');
        self::campo_factor($n, $d, 'clx-nivel-producto', false);

        // Solo producto variable + por unidades.
        echo '<div class="clx-solo-variable-unidad">';
        echo '<p class="form-field"><label>¿Un solo insumo?</label>';
        echo '<input type="hidden" name="clx_insumo_compartido" value="no" />';
        echo '<label class="clx-check"><input type="checkbox" class="clx-compartido" name="clx_insumo_compartido" value="yes"' . checked(!empty($d['compartido']) || !isset($d['modo']), true, false) . ' /> Todas las variaciones suman al <strong>mismo insumo</strong></label>';
        echo '<span class="description">Actívalo cuando las variaciones son solo tamaños de lo mismo (ej: Sanitabs de 30, 60 y 120 pastillas: todo se cuenta en pastillas). '
            . 'Desactivado, cada variación es un insumo aparte.</span></p>';
        echo '</div>';

        echo '<p class="form-field clx-aviso-variable"><span class="clx-aviso-texto"></span></p>';

        self::campos_categoria_umbral($n, $d, false);
        echo '<p class="form-field clx-vista-previa-wrap"><label>Así se sumará</label><span class="clx-vista-previa"></span></p>';
        echo '</div>'; // .clx-detalle
        echo '</div>'; // .clx-insumo-box
    }

    /** Bloque de una VARIACION: lo esencial arriba, lo demas en "mas opciones". */
    private static function bloque_variacion($prefijo, $d, $auto = [])
    {
        $n = function ($campo) use ($prefijo) { return $prefijo . '[' . $campo . ']'; };
        $tiene_propios = !empty($d['modo']) || !empty($d['unidad']);
        $numero = $auto['numero'] ?? null;

        echo '<div class="clx-insumo-box" data-variacion="1"'
            . ' data-auto-numero="' . esc_attr($numero !== null ? (string) $numero : '') . '"'
            . ' data-auto-medida="' . esc_attr($auto['medida'] ?? '') . '"'
            . ' data-auto-texto="' . esc_attr($auto['texto'] ?? '') . '">';
        echo '<p class="clx-var-titulo"><strong>Insumo para ControlApp</strong></p>';
        echo '<p class="clx-var-sin-modo description">Primero elige cómo se cuenta en la pestaña <em>Insumo ControlApp</em> del producto.</p>';

        // Lo que casi siempre se llena: contenido (empaque) o cuantas trae (unidades).
        echo '<div class="clx-var-esencial">';
        self::campos_contenido($n, $d, 'clx-solo-empaque');
        self::campo_factor($n, $d, 'clx-var-factor', true);
        // Se llena con JS: "Automatico: se toma de la variacion (60)" o el aviso de que no se pudo leer.
        echo '<p class="form-field clx-auto-wrap"><span class="description clx-auto-msg"></span></p>';
        echo '<p class="form-field clx-vista-previa-wrap"><label>Así se sumará</label><span class="clx-vista-previa"></span></p>';
        echo '</div>';

        echo '<details class="clx-mas"' . ($tiene_propios ? ' open' : '') . '><summary>Más opciones: usar otro modo, nombre o categoría solo en esta variación</summary>';
        echo '<div class="clx-detalle">';
        self::selector_modo($n, $d, true);
        self::campo_unidad($n, $d);
        self::campos_categoria_umbral($n, $d, true);
        echo '</div></details>';
        echo '</div>';
    }

    public static function panel_producto()
    {
        global $post;
        $id = $post ? (int) $post->ID : 0;
        $d = $id ? self::leer($id) : [];

        echo '<div id="clx_insumo_data" class="panel woocommerce_options_panel hidden">';
        echo '<div class="options_group">';
        echo '<p class="form-field clx-intro"><strong>Insumo para ControlApp.</strong> Define cómo se suma este producto al inventario del conjunto cuando el administrador confirma que el pedido llegó completo. '
            . 'Si lo completas, ControlApp crea el insumo automáticamente y <strong>no pide mapear el producto a mano</strong>. '
            . 'Son los mismos datos que al crear un insumo personalizado en la app.</p>';
        self::bloque_producto($d);
        echo '</div></div>';
    }

    public static function guardar_producto($post_id)
    {
        $es_variable = isset($_POST['product-type']) && wc_clean(wp_unslash($_POST['product-type'])) === 'variable';
        self::guardar_producto_datos($post_id, function ($campo) {
            return isset($_POST[$campo]) ? wc_clean(wp_unslash($_POST[$campo])) : null;
        }, $es_variable);
    }

    // ------------------------------------------------------------------
    // Variaciones
    // ------------------------------------------------------------------

    public static function campos_variacion($loop, $variation_data, $variation)
    {
        $d = self::leer($variation->ID);
        $auto = self::deducir_de_atributos($variation->ID);
        echo '<div class="clx-variacion-wrap">';
        self::bloque_variacion('clx_v[' . (int) $loop . ']', $d, $auto);
        echo '</div>';
    }

    public static function guardar_variacion($variation_id, $i)
    {
        self::guardar_variacion_datos($variation_id, function ($campo) use ($i) {
            if (!isset($_POST['clx_v'][$i][$campo])) return null;
            return wc_clean(wp_unslash($_POST['clx_v'][$i][$campo]));
        });
    }

    // ------------------------------------------------------------------
    // Guardado y validacion
    // ------------------------------------------------------------------

    private static function aviso($mensaje)
    {
        if (class_exists('WC_Admin_Meta_Boxes')) WC_Admin_Meta_Boxes::add_error($mensaje);
    }

    private static function borrar($id, $metas)
    {
        foreach ($metas as $meta) delete_post_meta($id, $meta);
    }

    private static function guardar_comunes($id, $factor, $categoria, $umbral, $es_variacion)
    {
        if (is_numeric($factor) && (float) $factor > 0) update_post_meta($id, self::META_FACTOR, (float) $factor);
        else delete_post_meta($id, self::META_FACTOR);

        if (array_key_exists($categoria, self::CATEGORIAS)) update_post_meta($id, self::META_CATEGORIA, $categoria);
        elseif ($es_variacion) delete_post_meta($id, self::META_CATEGORIA);

        if (is_numeric($umbral) && (int) $umbral >= 0) update_post_meta($id, self::META_UMBRAL, (int) $umbral);
        else delete_post_meta($id, self::META_UMBRAL);
    }

    /**
     * Producto. $leer('campo') devuelve el valor enviado o null si el campo no
     * vino en la peticion (guardado parcial: no se toca nada).
     * $es_variable: en un producto variable el contenido y la cantidad de cada
     * tamano se escriben en cada variacion, asi que aqui no son obligatorios.
     */
    private static function guardar_producto_datos($id, callable $leer, $es_variable)
    {
        $modo = $leer('clx_insumo_modo');
        if ($modo === null) return; // el formulario de insumo no viajo en esta peticion

        // Independiente del modo: se guarda aunque el producto no tenga el
        // mapeo de inventario configurado (ver el early return de abajo).
        $proveedor = trim((string) $leer('clx_insumo_proveedor'));
        if ($proveedor !== '') update_post_meta($id, self::META_PROVEEDOR, $proveedor);
        else delete_post_meta($id, self::META_PROVEEDOR);

        $modo = in_array($modo, self::MODOS, true) ? $modo : '';

        if ($modo === '') {
            // "No configurado" limpia todo (ControlApp pedira mapeo).
            self::borrar($id, [self::META_UNIDAD, self::META_CONTENIDO, self::META_UNIDAD_CONTENIDO, self::META_FACTOR, self::META_CATEGORIA, self::META_UMBRAL, self::META_COMPARTIDO]);
            // Que quede constancia de que se decidio "sin modo" y no se lea como producto antiguo.
            update_post_meta($id, self::META_MODO, '');
            return;
        }

        $unidad = trim((string) $leer('clx_insumo_unidad'));
        $contenido = $leer('clx_insumo_contenido');
        $medida = trim((string) $leer('clx_insumo_unidad_contenido'));

        $error = null;
        if ($unidad === '') {
            $error = $modo === 'empaque' ? 'indica cómo se llama el empaque (tarro, caja...)' : 'indica la unidad de conteo (unidad, par...)';
        } elseif ($modo === 'empaque' && !$es_variable && (!is_numeric($contenido) || (float) $contenido <= 0)) {
            $error = 'indica cuánto contiene cada empaque (un número mayor a 0)';
        } elseif ($modo === 'empaque' && !$es_variable && $medida === '') {
            $error = 'indica la unidad de medida del contenido (L, kg, g...)';
        }
        if ($error) {
            // No se toca nada de lo anterior: un formulario a medio llenar
            // no debe cambiar en silencio como se cuenta el producto.
            self::aviso('Insumo ControlApp de este producto no se guardó: ' . $error . '. Se conservó la configuración anterior.');
            return;
        }

        update_post_meta($id, self::META_MODO, $modo);
        update_post_meta($id, self::META_UNIDAD, $unidad);
        if ($modo === 'empaque' && is_numeric($contenido) && (float) $contenido > 0 && $medida !== '') {
            update_post_meta($id, self::META_CONTENIDO, (float) $contenido);
            update_post_meta($id, self::META_UNIDAD_CONTENIDO, $medida);
        } else {
            self::borrar($id, [self::META_CONTENIDO, self::META_UNIDAD_CONTENIDO]);
        }

        // "Un solo insumo" solo tiene sentido en un producto variable contado por unidades.
        $compartido = $leer('clx_insumo_compartido') === 'yes' && $es_variable && $modo === 'unidad';
        update_post_meta($id, self::META_COMPARTIDO, $compartido ? 'yes' : 'no');

        // En un producto variable el "cuantas trae" es de cada variacion.
        self::guardar_comunes($id, $es_variable ? null : $leer('clx_factor_inventario'), (string) $leer('clx_insumo_categoria'), $leer('clx_insumo_umbral'), false);
    }

    /** Variacion: el modo y el nombre se heredan del producto salvo que se cambien en "Mas opciones". */
    private static function guardar_variacion_datos($id, callable $leer)
    {
        $modo = $leer('clx_insumo_modo');
        if ($modo === null) return;
        $modo = in_array($modo, self::MODOS, true) ? $modo : '';

        $unidad = trim((string) $leer('clx_insumo_unidad'));
        $contenido = $leer('clx_insumo_contenido');
        $medida = trim((string) $leer('clx_insumo_unidad_contenido'));

        // Contenido: siempre va con su unidad de medida.
        $hay_contenido = ($contenido !== null && $contenido !== '') || $medida !== '';
        if ($hay_contenido) {
            if (is_numeric($contenido) && (float) $contenido > 0 && $medida !== '') {
                update_post_meta($id, self::META_CONTENIDO, (float) $contenido);
                update_post_meta($id, self::META_UNIDAD_CONTENIDO, $medida);
            } else {
                self::aviso('Insumo ControlApp de una variación: el contenido necesita un número mayor a 0 y su unidad de medida. Se conservó lo anterior.');
            }
        } else {
            self::borrar($id, [self::META_CONTENIDO, self::META_UNIDAD_CONTENIDO]);
        }

        if ($modo === '') {
            // Hereda modo y nombre del producto.
            self::borrar($id, [self::META_MODO, self::META_UNIDAD]);
        } elseif ($unidad === '') {
            self::aviso('Insumo ControlApp de una variación: si cambias el modo, indica también el nombre de la unidad o del empaque. Se conservó lo anterior.');
        } else {
            update_post_meta($id, self::META_MODO, $modo);
            update_post_meta($id, self::META_UNIDAD, $unidad);
        }

        self::guardar_comunes($id, $leer('clx_factor_inventario'), (string) $leer('clx_insumo_categoria'), $leer('clx_insumo_umbral'), true);
    }

    // ------------------------------------------------------------------
    // Presentacion
    // ------------------------------------------------------------------

    private static function es_pantalla_de_producto()
    {
        $pantalla = function_exists('get_current_screen') ? get_current_screen() : null;
        return $pantalla && $pantalla->post_type === 'product' && $pantalla->base === 'post';
    }

    public static function estilos()
    {
        if (!self::es_pantalla_de_producto()) return;
        echo '<style>
            #woocommerce-product-data ul.wc-tabs li.clx_insumo_options a::before{content:"\f174";}
            .clx-insumo-box .clx-modo{min-width:360px;max-width:100%;}
            .clx-insumo-box .form-field label{font-weight:600;}
            .clx-chips{display:inline-block;margin-left:8px;vertical-align:middle;}
            .clx-chips .clx-chip{margin:0 4px 4px 0;}
            .clx-vista-previa{display:inline-block;padding:6px 10px;background:#eef7f0;border:1px solid #c7e3cd;border-radius:4px;color:#1c5a2c;font-style:italic;}
            .clx-intro{margin:12px 12px 4px !important;}
            .clx-aviso-variable .clx-aviso-texto{display:block;padding:8px 12px;background:#fff8e5;border-left:4px solid #dba617;margin-left:162px;}
            .clx-variacion-wrap{padding:8px 12px;border-top:1px solid #eee;}
            .clx-variacion-wrap .form-field label{float:none;width:auto;display:block;margin:6px 0 2px;}
            .clx-variacion-wrap .form-field input,.clx-variacion-wrap .form-field select{margin-left:0 !important;}
            .clx-variacion-wrap .clx-modo{min-width:0;width:100%;}
            .clx-variacion-wrap .clx-mas{margin:8px 0;}
            .clx-variacion-wrap .clx-mas summary{cursor:pointer;color:#2271b1;}
            .clx-variacion-wrap .clx-var-sin-modo{margin:0 0 6px;}
            .clx-insumo-box .description{display:block;clear:both;margin:4px 0 0;}
            .clx-insumo-box .clx-factor-sufijo{display:inline;margin-left:8px;color:#555;font-weight:600;}
            .clx-insumo-box .clx-contenido{width:120px !important;float:none !important;}
            .clx-insumo-box .clx-medida{width:200px !important;float:none !important;margin-left:6px;}
            .clx-insumo-box .clx-solo-empaque .clx-chips{display:block;margin:6px 0 0 162px;}
            .clx-variacion-wrap .clx-solo-empaque .clx-chips{margin-left:0;}
            .clx-variacion-wrap .clx-factor{width:160px !important;}
            .clx-check{float:none !important;width:auto !important;display:inline-block !important;margin:0 !important;font-weight:400 !important;}
            .clx-check input{margin:0 6px 0 0 !important;}
        </style>';
    }

    /**
     * Muestra/oculta campos segun el modo y el tipo de producto, y calcula la
     * vista previa. Delegado: sirve tambien para las variaciones (llegan por AJAX).
     */
    public static function script()
    {
        if (!self::es_pantalla_de_producto()) return;
        ?>
        <script>
        (function () {
            function q(box, sel) { return box.querySelector(sel); }
            function num(v) { var n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? null : n; }
            function fmt(n) { return (Math.round(n * 10000) / 10000).toString().replace('.', ','); }
            function mostrar(el, si) { if (el) el.style.display = si ? '' : 'none'; }
            function esVariable() { var t = document.getElementById('product-type'); return !!t && t.value === 'variable'; }
            function cajaProducto() { return document.querySelector('#clx_insumo_data .clx-insumo-box'); }

            // Valores efectivos: en una variacion, lo que no cambie en "Mas opciones" lo hereda del producto.
            function valores(box) {
                var esVar = box.getAttribute('data-variacion') === '1';
                var p = esVar ? cajaProducto() : null;
                var contenido = q(box, '.clx-contenido'), medida = q(box, '.clx-medida'), factor = q(box, '.clx-factor');
                // Lo que falte en una variacion se toma de sus atributos (calculado en el servidor).
                var autoNum = esVar ? num(box.getAttribute('data-auto-numero') || '') : null;
                var autoMedida = esVar ? (box.getAttribute('data-auto-medida') || '') : '';
                var manualFactor = num(factor ? factor.value : ''), manualContenido = num(contenido ? contenido.value : '');
                var manualMedida = medida ? medida.value.trim() : '';
                return {
                    esVar: esVar,
                    modo: q(box, '.clx-modo').value || (p ? q(p, '.clx-modo').value : ''),
                    unidad: q(box, '.clx-unidad').value.trim() || (p ? q(p, '.clx-unidad').value.trim() : ''),
                    contenido: manualContenido || autoNum,
                    medida: manualMedida || autoMedida,
                    factor: manualFactor || autoNum || 1,
                    autoNum: autoNum, autoTexto: esVar ? (box.getAttribute('data-auto-texto') || '') : '',
                    factorAuto: !manualFactor && autoNum !== null, contenidoAuto: !manualContenido && autoNum !== null,
                    // La casilla vive en el producto: se lee de la propia caja o, en una variacion, de la del producto.
                    compartido: (function () {
                        var chk = q(box, '.clx-compartido') || (p ? q(p, '.clx-compartido') : null);
                        return !!(chk && chk.checked);
                    })()
                };
            }

            function sufijoFactor(v) { return v.unidad ? (v.modo === 'empaque' ? '"' + v.unidad + '"' : v.unidad) : ''; }

            function vistaPrevia(v) {
                if (!v.modo) return '';
                if (!v.unidad) return 'Completa el nombre para ver cómo se sumará.';
                var total = 2 * v.factor;
                if (v.modo === 'empaque') {
                    return (v.contenido && v.medida)
                        ? 'Al comprar 2 → +' + fmt(total) + ' "' + v.unidad + '" (' + fmt(total * v.contenido) + ' ' + v.medida + ' en total)'
                        : 'Completa el contenido y la unidad de medida.';
                }
                return 'Al comprar 2 → +' + fmt(total) + ' ' + v.unidad;
            }

            function actualizarProducto(box) {
                var v = valores(box), variable = esVariable(), emp = v.modo === 'empaque';
                mostrar(q(box, '.clx-detalle'), v.modo !== '');
                q(box, '.clx-lbl-unidad').textContent = emp ? '¿Cómo se llama el empaque?' : 'Unidad de conteo';
                q(box, '.clx-unidad').placeholder = emp ? 'Ej: tarro, caja, galón' : 'Ej: unidad, par, resma';
                mostrar(q(box, '.clx-chips-unidad'), !emp);
                mostrar(q(box, '.clx-chips-empaque'), emp);

                // En un producto variable, contenido y cantidad se escriben en cada variacion.
                mostrar(q(box, '.clx-solo-empaque'), emp && !variable);
                mostrar(q(box, '.clx-nivel-producto:not(.clx-solo-empaque)'), !variable);
                mostrar(q(box, '.clx-solo-variable-unidad'), variable && v.modo === 'unidad');
                q(box, '.clx-lbl-contenido').textContent = v.unidad ? 'Cada "' + v.unidad + '" contiene' : 'Cada empaque contiene';
                q(box, '.clx-factor-sufijo').textContent = sufijoFactor(v);

                var aviso = q(box, '.clx-aviso-variable');
                mostrar(aviso, variable && v.modo !== '');
                if (variable && v.modo !== '') {
                    var t;
                    var auto = ' Se toma solo de los atributos de cada variación (ej: "60" o "1,8 L"); solo escríbelo en la pestaña Variaciones si es distinto.';
                    if (emp) t = 'Producto variable: cada variación es su propio insumo, con el contenido de su tamaño.' + auto;
                    else if (v.compartido) t = 'Producto variable: todas las variaciones suman al mismo insumo' + (v.unidad ? ' (' + v.unidad + ')' : '') + ', cada una con la cantidad que trae.' + auto;
                    else t = 'Producto variable: cada variación es un insumo aparte, con la cantidad que trae.' + auto;
                    q(box, '.clx-aviso-texto').textContent = t;
                }
                q(box, '.clx-vista-previa').textContent = variable ? '' : vistaPrevia(v);
                mostrar(q(box, '.clx-vista-previa-wrap'), !variable && v.modo !== '');
            }

            function actualizarVariacion(box) {
                var v = valores(box), emp = v.modo === 'empaque';
                mostrar(q(box, '.clx-var-sin-modo'), v.modo === '');
                mostrar(q(box, '.clx-var-esencial'), v.modo !== '');
                mostrar(q(box, '.clx-solo-empaque'), emp);
                q(box, '.clx-lbl-contenido').textContent = v.unidad ? 'Cada "' + v.unidad + '" contiene' : 'Cada empaque contiene';
                q(box, '.clx-lbl-factor').textContent = emp ? 'Cada unidad que vendes aquí trae' : (v.compartido ? 'Esta variación trae' : 'Cada unidad que vendes aquí trae');
                q(box, '.clx-factor-sufijo').textContent = sufijoFactor(v);
                // Aviso: de donde sale la cantidad (o por que hay que escribirla).
                var msg = q(box, '.clx-auto-msg'), texto = '';
                if (v.modo === 'unidad') {
                    texto = v.factorAuto
                        ? 'Automático: se toma de la variación ("' + v.autoTexto + '"). Escribe un valor solo si es distinto.'
                        : (v.autoNum === null && !num(q(box, '.clx-factor').value)
                            ? 'No se pudo leer una cantidad en los atributos de esta variación: escríbela (vacío = 1).' : '');
                } else if (emp) {
                    if (v.contenidoAuto) texto = 'Automático: se toma de la variación ("' + v.autoTexto + '")' + (v.medida ? '' : ', pero falta la unidad de medida: escríbela') + '. Escribe un valor solo si es distinto.';
                    else if (v.autoNum === null && !num(q(box, '.clx-contenido').value)) texto = 'No se pudo leer el contenido en los atributos de esta variación: escríbelo con su unidad de medida.';
                }
                msg.textContent = texto;
                mostrar(q(box, '.clx-auto-wrap'), texto !== '');
                q(box, '.clx-factor').placeholder = v.autoNum !== null && v.modo === 'unidad' ? fmt(v.autoNum) : '1';
                q(box, '.clx-contenido').placeholder = v.autoNum !== null && emp ? fmt(v.autoNum) : 'Ej: 1.8';
                q(box, '.clx-medida').placeholder = v.medida && emp ? v.medida : 'Unidad de medida: L, kg';
                // Chips del bloque "Mas opciones": segun el modo propio de la variacion.
                var propioEmp = q(box, '.clx-modo').value === 'empaque';
                mostrar(q(box, '.clx-chips-unidad'), !propioEmp);
                mostrar(q(box, '.clx-chips-empaque'), propioEmp);
                q(box, '.clx-vista-previa').textContent = vistaPrevia(v);
            }

            function actualizar(box) {
                if (box.getAttribute('data-variacion') === '1') actualizarVariacion(box); else actualizarProducto(box);
            }

            function todos() {
                document.querySelectorAll('.clx-insumo-box').forEach(actualizar);
            }

            document.addEventListener('input', function (e) {
                if (e.target.closest && e.target.closest('.clx-insumo-box')) todos();
            });
            document.addEventListener('change', function (e) {
                if (e.target.closest && e.target.closest('.clx-insumo-box')) todos();
                if (e.target.id === 'product-type') todos();
            });
            document.addEventListener('click', function (e) {
                var chip = e.target.closest && e.target.closest('.clx-chip');
                if (!chip) return;
                e.preventDefault();
                var box = chip.closest('.clx-insumo-box');
                var destino = chip.closest('[data-destino]').getAttribute('data-destino');
                var campo = q(box, destino);
                if (campo) { campo.value = chip.getAttribute('data-valor'); campo.dispatchEvent(new Event('input', {bubbles: true})); }
            });

            // Las variaciones se cargan por AJAX al abrir la pestana: se recalcula cuando aparecen.
            if (window.jQuery) {
                window.jQuery(document.body).on('woocommerce_variations_loaded woocommerce_variations_added woocommerce-product-type-change', todos);
            }
            todos();
        })();
        </script>
        <?php
    }
}

CLX_Insumo_ControlApp::init();
