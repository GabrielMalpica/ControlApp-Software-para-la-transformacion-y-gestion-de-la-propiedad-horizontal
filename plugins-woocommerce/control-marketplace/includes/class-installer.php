<?php
/**
 * Instalador de tablas del marketplace.
 *
 * Igual que cl-servicios-reserva, la migracion NO depende exclusivamente del
 * hook de activacion: estos archivos suelen desplegarse como snippets (via un
 * plugin de tipo "Code Snippets"), donde register_activation_hook nunca se
 * dispara. maybe_upgrade() corre en admin_init y compara la version instalada
 * contra CLMK_DB_VERSION para decidir si hay que ejecutar dbDelta -el mismo
 * patron que ya usa cl-servicios-reserva para su propia tabla de claims.
 *
 * Todas las tablas usan el prefijo wp_clmk_. Los datos sensibles (cedula,
 * documentos) NUNCA van en wp_postmeta ni en post_content: viven en columnas
 * propias de estas tablas, fuera del alcance de la REST API de WordPress.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Installer {
  const OPT_DB_VERSION = 'clmk_db_version';

  public static function activate() {
    self::run_migrations();
  }

  public static function maybe_upgrade() {
    if (get_option(self::OPT_DB_VERSION) === CLMK_DB_VERSION) return;
    self::run_migrations();
  }

  private static function run_migrations() {
    global $wpdb;
    require_once ABSPATH.'wp-admin/includes/upgrade.php';

    $charset_collate = $wpdb->get_charset_collate();
    $prefix = $wpdb->prefix.'clmk_';

    $sql = [];

    // Perfil del operario. PII (cedula, direccion, telefono, nacimiento) vive
    // aqui, nunca en post meta del CPT publico. user_id enlaza con wp_users
    // (identidad/login); post_id enlaza con el CPT de perfil publico.
    //
    // El numero de identificacion se guarda cifrado (num_doc_cifrado, ver
    // CLMK_Crypto) para que un volcado de la base de datos no exponga la
    // cedula en texto plano; num_doc_hash es un HMAC determinista del mismo
    // valor, usado solo para detectar duplicados en el registro (no es
    // reversible, no sirve para leer el numero).
    //
    // consentimiento_* registra la aceptacion del tratamiento de datos
    // (Ley 1581 de 2012): version de la politica aceptada, momento e IP.
    $sql[] = "CREATE TABLE {$prefix}operario (
      id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
      user_id bigint(20) unsigned NOT NULL,
      post_id bigint(20) unsigned NULL,
      estado varchar(32) NOT NULL DEFAULT 'borrador',
      activo tinyint(1) unsigned NOT NULL DEFAULT 1,
      nombres varchar(150) NULL,
      apellidos varchar(150) NULL,
      tipo_doc varchar(32) NULL,
      num_doc_cifrado varchar(255) NULL,
      num_doc_hash char(64) NULL,
      nacimiento date NULL,
      telefono varchar(32) NULL,
      direccion varchar(255) NULL,
      lat decimal(10,7) NULL,
      lng decimal(10,7) NULL,
      consentimiento_version varchar(32) NULL,
      consentimiento_en datetime NULL,
      consentimiento_ip varchar(45) NULL,
      observaciones_admin text NULL,
      verificado_en datetime NULL,
      creado_en datetime NOT NULL,
      actualizado_en datetime NOT NULL,
      PRIMARY KEY  (id),
      UNIQUE KEY user_id (user_id),
      UNIQUE KEY num_doc_hash (num_doc_hash),
      KEY post_id (post_id),
      KEY estado_activo (estado, activo)
    ) {$charset_collate};";

    // Metadatos de documentos subidos. El archivo en si vive fuera del
    // docroot (ver class-documentos.php); esta tabla solo guarda la ruta
    // relativa dentro del directorio privado, nunca una URL publica.
    $sql[] = "CREATE TABLE {$prefix}documento (
      id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
      operario_id bigint(20) unsigned NOT NULL,
      tipo varchar(32) NOT NULL,
      ruta_relativa varchar(255) NOT NULL,
      nombre_original varchar(255) NULL,
      mime varchar(100) NOT NULL,
      tamano bigint(20) unsigned NOT NULL,
      sha256 char(64) NOT NULL,
      estado varchar(32) NOT NULL DEFAULT 'pendiente',
      revisado_por bigint(20) unsigned NULL,
      revisado_en datetime NULL,
      creado_en datetime NOT NULL,
      PRIMARY KEY  (id),
      KEY operario_id (operario_id),
      KEY operario_tipo (operario_id, tipo)
    ) {$charset_collate};";

    // Disponibilidad semanal recurrente (Fase 4).
    $sql[] = "CREATE TABLE {$prefix}disponibilidad (
      id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
      operario_id bigint(20) unsigned NOT NULL,
      dia_semana tinyint(1) unsigned NOT NULL,
      hora_inicio time NOT NULL,
      hora_fin time NOT NULL,
      creado_en datetime NOT NULL,
      PRIMARY KEY  (id),
      KEY operario_dia (operario_id, dia_semana)
    ) {$charset_collate};";

    // Bloqueos puntuales (vacaciones, incapacidad) que anulan disponibilidad
    // en un rango de fechas, sin tocar la tabla de disponibilidad recurrente.
    $sql[] = "CREATE TABLE {$prefix}bloqueo (
      id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
      operario_id bigint(20) unsigned NOT NULL,
      fecha_inicio datetime NOT NULL,
      fecha_fin datetime NOT NULL,
      motivo varchar(255) NULL,
      creado_en datetime NOT NULL,
      PRIMARY KEY  (id),
      KEY operario_rango (operario_id, fecha_inicio, fecha_fin)
    ) {$charset_collate};";

    // Reserva con operario asignado (Fase 5). order_item_id enlaza con el
    // item de linea de WooCommerce que origino la reserva.
    $sql[] = "CREATE TABLE {$prefix}reserva (
      id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
      order_id bigint(20) unsigned NOT NULL,
      order_item_id bigint(20) unsigned NULL,
      product_id bigint(20) unsigned NOT NULL,
      operario_id bigint(20) unsigned NULL,
      customer_id bigint(20) unsigned NULL,
      fecha date NOT NULL,
      hora_inicio time NULL,
      hora_fin time NULL,
      estado varchar(32) NOT NULL DEFAULT 'pendiente',
      creado_en datetime NOT NULL,
      actualizado_en datetime NOT NULL,
      PRIMARY KEY  (id),
      KEY operario_fecha (operario_id, fecha, hora_inicio),
      KEY order_id (order_id),
      KEY producto_fecha (product_id, fecha),
      KEY estado (estado)
    ) {$charset_collate};";

    // Calificacion 1 a 1 con la reserva (Fase 7): una reserva solo puede
    // calificarse una vez, y solo si esta completada (se valida en el
    // servicio, no aqui; la tabla solo impone unicidad).
    $sql[] = "CREATE TABLE {$prefix}calificacion (
      id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
      reserva_id bigint(20) unsigned NOT NULL,
      operario_id bigint(20) unsigned NOT NULL,
      customer_id bigint(20) unsigned NOT NULL,
      puntuacion tinyint(1) unsigned NOT NULL,
      puntualidad tinyint(1) unsigned NULL,
      calidad tinyint(1) unsigned NULL,
      atencion tinyint(1) unsigned NULL,
      presentacion tinyint(1) unsigned NULL,
      comentario text NULL,
      estado varchar(32) NOT NULL DEFAULT 'publicada',
      creado_en datetime NOT NULL,
      PRIMARY KEY  (id),
      UNIQUE KEY reserva_id (reserva_id),
      KEY operario_estado (operario_id, estado)
    ) {$charset_collate};";

    // Estadisticas denormalizadas por operario. El ranking (Fase 7) lee de
    // aqui; nunca se agregan calificaciones/reservas en vivo para ordenar un
    // listado publico. Se recalcula por evento (cierre de servicio, nueva
    // calificacion, cancelacion), no por cron periodico.
    $sql[] = "CREATE TABLE {$prefix}operario_stats (
      operario_id bigint(20) unsigned NOT NULL,
      completados int(10) unsigned NOT NULL DEFAULT 0,
      cancelados int(10) unsigned NOT NULL DEFAULT 0,
      suma_punt int(10) unsigned NOT NULL DEFAULT 0,
      num_calif int(10) unsigned NOT NULL DEFAULT 0,
      ultima_actividad datetime NULL,
      score_cache decimal(10,6) NOT NULL DEFAULT 0,
      actualizado_en datetime NOT NULL,
      PRIMARY KEY  (operario_id),
      KEY score_cache (score_cache)
    ) {$charset_collate};";

    // Auditoria propia del dominio: quien hizo que, sobre que entidad, cuando.
    // No reemplaza los logs de WordPress/WooCommerce.
    $sql[] = "CREATE TABLE {$prefix}log (
      id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
      actor_id bigint(20) unsigned NULL,
      actor_rol varchar(32) NULL,
      accion varchar(64) NOT NULL,
      entidad varchar(64) NOT NULL,
      entidad_id bigint(20) unsigned NULL,
      datos_json longtext NULL,
      ip varchar(45) NULL,
      creado_en datetime NOT NULL,
      PRIMARY KEY  (id),
      KEY entidad (entidad, entidad_id),
      KEY accion (accion)
    ) {$charset_collate};";

    foreach ($sql as $statement) {
      dbDelta($statement);
    }

    update_option(self::OPT_DB_VERSION, CLMK_DB_VERSION);
  }
}
