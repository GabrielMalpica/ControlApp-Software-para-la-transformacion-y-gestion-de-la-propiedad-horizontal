<?php
/**
 * Cifrado del numero de identificacion del operario.
 *
 * No es un sistema de cifrado general del plugin: existe unicamente para que
 * `wp_clmk_operario.num_doc_cifrado` no quede en texto plano si alguien
 * exporta o filtra la base de datos. El valor se puede descifrar (lo
 * necesita la revision administrativa para cotejarlo contra la cedula
 * subida), a diferencia de un hash.
 *
 * Clave: usa CLMK_ENCRYPTION_KEY si wp-config.php la define -recomendado en
 * produccion, una cadena aleatoria de 32+ caracteres propia del plugin-. Si
 * no existe, cae a AUTH_KEY de WordPress. El fallback es deliberadamente
 * "suficiente, no ideal": evita texto plano incluso en un sitio que no
 * configuro la constante dedicada, pero rota si AUTH_KEY rota, lo que
 * volveria irrecuperables los valores cifrados antes del cambio. Se
 * documenta en el README para que la verificacion previa a produccion defina
 * CLMK_ENCRYPTION_KEY explicitamente.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Crypto {
  const METODO = 'aes-256-cbc';

  private static function clave() {
    $material = (defined('CLMK_ENCRYPTION_KEY') && CLMK_ENCRYPTION_KEY)
      ? CLMK_ENCRYPTION_KEY
      : (defined('AUTH_KEY') ? AUTH_KEY : wp_salt('auth'));
    return hash('sha256', $material, true);
  }

  public static function encriptar($texto) {
    $texto = (string) $texto;
    if ($texto === '') return '';

    $iv_len = openssl_cipher_iv_length(self::METODO);
    $iv = openssl_random_pseudo_bytes($iv_len);
    $cifrado = openssl_encrypt($texto, self::METODO, self::clave(), OPENSSL_RAW_DATA, $iv);
    if ($cifrado === false) return '';

    return base64_encode($iv.$cifrado);
  }

  public static function desencriptar($valor) {
    $valor = (string) $valor;
    if ($valor === '') return '';

    $datos = base64_decode($valor, true);
    if ($datos === false) return '';

    $iv_len = openssl_cipher_iv_length(self::METODO);
    if (strlen($datos) <= $iv_len) return '';

    $iv = substr($datos, 0, $iv_len);
    $cifrado = substr($datos, $iv_len);
    $texto = openssl_decrypt($cifrado, self::METODO, self::clave(), OPENSSL_RAW_DATA, $iv);

    return $texto === false ? '' : $texto;
  }

  /**
   * HMAC determinista para detectar duplicados (mismo numero de
   * identificacion registrado dos veces) sin poder revertirlo al valor
   * original. No usar para nada que necesite leerse de vuelta.
   */
  public static function hash_busqueda($texto) {
    $texto = trim((string) $texto);
    if ($texto === '') return '';
    return hash_hmac('sha256', strtolower($texto), self::clave());
  }
}
