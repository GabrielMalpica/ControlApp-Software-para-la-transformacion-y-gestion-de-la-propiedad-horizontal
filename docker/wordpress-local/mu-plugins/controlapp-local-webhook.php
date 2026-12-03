<?php
/**
 * Solo para este entorno de Docker local: WordPress bloquea por defecto las
 * solicitudes HTTP salientes a puertos que no sean 80/443/8080 (proteccion
 * SSRF, ver wp_http_validate_url() en wp-includes/http.php). El backend de
 * ControlApp escucha en el puerto 3000 dentro de la red de Docker, asi que
 * sin esto el webhook "Order updated" hacia el backend siempre fallaba con
 * "No se ha facilitado una URL valida".
 *
 * Vive en mu-plugins (no en plugins-woocommerce/, que si se sube a
 * produccion) y solo en el volumen de este Docker -no esta en el repo de
 * Git, asi que nunca llega a controlsas.com.co.
 */
add_filter('http_allowed_safe_ports', function ($ports) {
    $ports[] = 3000;
    return $ports;
});

// El filtro anterior (http_allowed_safe_ports) no bastaba: wp_http_validate_url()
// primero revisa si el host resuelve a una IP privada (la red interna de
// Docker cae ahi) y, si es asi, exige este filtro -WP_ACCESSIBLE_HOSTS NO
// lo usa, eso es para WP_Http::block_request(), un chequeo distinto.
add_filter('http_request_host_is_external', function ($is_external, $host) {
    if (in_array($host, array('backend', 'host.docker.internal'), true)) return true;
    return $is_external;
}, 10, 2);
