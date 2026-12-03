<?php
/**
 * Frontend publico de registro y estado del operario.
 *
 *   [clmk_registro_operario]  formulario de alta (datos, habilidades, zona,
 *                              documentos, consentimiento).
 *   [clmk_estado_operario]    estado de la solicitud + reenvio de documentos
 *                              cuando el admin pidio correcciones.
 *
 * El envio va por admin-post.php (no por 'init', a diferencia del patron
 * observado en "control_registro_conjuntos/code.php" que corre el handler en CADA
 * request del sitio). Los mensajes de resultado se pasan de vuelta a la
 * pagina de origen via un token de un solo uso en un transient de 60s -no se
 * usan sesiones PHP ni se reenvia el POST por la URL.
 */

if (!defined('ABSPATH')) exit;

class CLMK_Registro {
  const NONCE_REGISTRO = 'clmk_registro_operario';
  const NONCE_REENVIO = 'clmk_reenvio_documentos';

  public static function init() {
    add_shortcode('clmk_registro_operario', [__CLASS__, 'shortcode_registro']);
    add_shortcode('clmk_estado_operario', [__CLASS__, 'shortcode_estado']);

    add_action('admin_post_nopriv_clmk_registro_operario', [__CLASS__, 'procesar_registro']);
    add_action('admin_post_clmk_registro_operario', [__CLASS__, 'procesar_registro']);
    add_action('admin_post_clmk_reenviar_documentos', [__CLASS__, 'procesar_reenvio_documentos']);
  }

  /* -----------------------------------------------------------------------
   * Transporte de mensajes entre el redirect de admin-post.php y la pagina
   * que renderiza el shortcode (patron post/redirect/get).
   * --------------------------------------------------------------------- */

  private static function redirigir_con_mensaje($url, $tipo, $texto) {
    $token = wp_generate_password(20, false, false);
    set_transient('clmk_msg_'.$token, ['tipo' => $tipo, 'texto' => $texto], 60);
    wp_safe_redirect(add_query_arg('clmk_msg', $token, $url));
    exit;
  }

  private static function leer_mensaje() {
    $token = isset($_GET['clmk_msg']) ? sanitize_text_field(wp_unslash($_GET['clmk_msg'])) : '';
    return self::tomar_mensaje($token);
  }

  /** Mensaje del ultimo envio (un solo uso). Tambien lo usa el formulario HTML (CLMK_Formulario_Web). */
  public static function tomar_mensaje($token) {
    $token = (string) $token;
    if ($token === '' || !preg_match('/^[A-Za-z0-9]{20}$/', $token)) return null;
    $mensaje = get_transient('clmk_msg_'.$token);
    if ($mensaje) delete_transient('clmk_msg_'.$token);
    return $mensaje ?: null;
  }

  private static function render_mensaje() {
    $mensaje = self::leer_mensaje();
    if (!$mensaje) return null;
    $clase = $mensaje['tipo'] === 'exito' ? '#e7f6e7;color:#1e4620;border-color:#bfe3bf' : '#fdeaea;color:#7a1f1f;border-color:#f3bcbc';
    printf(
      '<div style="margin:0 0 16px;padding:12px 14px;border:1px solid;border-radius:8px;background:%s">%s</div>',
      esc_attr($clase),
      wp_kses_post(nl2br(esc_html($mensaje['texto'])))
    );
    return $mensaje;
  }

  /* -----------------------------------------------------------------------
   * [clmk_registro_operario]
   * --------------------------------------------------------------------- */

  /**
   * Estilos propios de los formularios, para que se vean igual en cualquier
   * pagina sin depender de CSS pegado en Elementor ni de una clase en el
   * contenedor. Se imprimen una sola vez por pagina y todo va bajo
   * .clmk-registro para no tocar el resto del tema. Le ganan a los campos de
   * Blocksy (input:is([type=text]...) = 0,1,1) sin !important.
   */
  private static function estilos() {
    static $impresos = false;
    if ($impresos) return;
    $impresos = true;
    ?>
    <style id="clmk-registro-css">
      .clmk-registro{--clmk-verde:#00945A;--clmk-oscuro:#0B3B24;--clmk-amarillo:#FCCD2B;--clmk-borde:#d3dcd6;box-sizing:border-box;max-width:820px;margin:0 auto 48px;padding:32px;background:#fff;border:1px solid #eef1ef;border-radius:20px;box-shadow:0 10px 30px -18px rgba(11,59,36,.25);color:#2d3a33;font-size:15px;line-height:1.5}
      .clmk-registro *,.clmk-registro *::before,.clmk-registro *::after{box-sizing:border-box}
      /* La pagina ya trae su propia tarjeta (CSS de Elementor): no se duplica. */
      .clmk-page-wrap .clmk-registro{max-width:none;margin:0;padding:0;border:0;border-radius:0;box-shadow:none;background:none}
      .clmk-registro h3{margin:32px 0 8px;padding-top:24px;border-top:1px solid #eef1ef;font-size:22px;font-weight:800;line-height:1.25;color:var(--clmk-oscuro)}
      .clmk-registro h3:first-of-type{margin-top:0;padding-top:0;border-top:0}
      .clmk-registro p{margin:0 0 16px}
      .clmk-registro .clmk-ayuda{margin:0 0 14px;color:#5b6b62;font-size:14px}
      .clmk-registro label{display:block;margin:0;font-weight:600;font-size:14px;color:var(--clmk-oscuro)}
      .clmk-registro input[type=text],.clmk-registro input[type=email],.clmk-registro input[type=tel],.clmk-registro input[type=date],.clmk-registro input[type=password],.clmk-registro select{display:block;width:100%;height:auto;min-height:46px;margin:6px 0 0;padding:11px 14px;border:1.5px solid var(--clmk-borde);border-radius:10px;background-color:#fff;color:#1f2a24;font-family:inherit;font-size:15px;font-weight:400;box-shadow:none}
      .clmk-registro select{padding-right:40px}
      .clmk-registro input:focus,.clmk-registro select:focus{outline:none;border-color:var(--clmk-verde);box-shadow:0 0 0 3px rgba(0,148,90,.15)}
      .clmk-registro input[type=file]{display:block;width:100%;margin:6px 0 0;padding:10px;border:1.5px dashed var(--clmk-borde);border-radius:10px;background-color:#f7faf8;font-family:inherit;font-size:14px;font-weight:400;color:#5b6b62}
      .clmk-registro input[type=file]::file-selector-button{margin-right:12px;padding:8px 16px;border:0;border-radius:999px;background:var(--clmk-verde);color:#fff;font-weight:700;cursor:pointer}
      .clmk-registro .clmk-opciones{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px;margin:0 0 16px}
      .clmk-registro .clmk-opcion{display:flex;align-items:center;gap:10px;padding:11px 14px;border:1.5px solid var(--clmk-borde);border-radius:10px;font-weight:500;color:#2d3a33;cursor:pointer}
      .clmk-registro .clmk-opcion:has(input:checked){border-color:var(--clmk-verde);background:#eef7f1}
      .clmk-registro input[type=checkbox]{position:static;top:0;flex:0 0 auto;margin:0;accent-color:var(--clmk-verde)}
      .clmk-registro .clmk-consentimiento{display:flex;align-items:flex-start;gap:10px;font-weight:400;color:#2d3a33}
      .clmk-registro .clmk-consentimiento input{margin-top:3px}
      .clmk-registro a{color:var(--clmk-verde);text-decoration:underline}
      .clmk-registro button[type=submit]{display:inline-block;padding:13px 32px;border:0;border-radius:999px;background:var(--clmk-amarillo);color:var(--clmk-oscuro);font-family:inherit;font-size:15px;font-weight:700;cursor:pointer}
      .clmk-registro button[type=submit]:hover{opacity:.88}
      @media (max-width:600px){.clmk-registro{padding:20px 16px;border-radius:16px}}
    </style>
    <?php
  }

  public static function shortcode_registro() {
    ob_start();
    self::estilos();

    $usuario_actual = wp_get_current_user();
    if ($usuario_actual->exists() && in_array(CLMK_Roles::ROLE, (array) $usuario_actual->roles, true)) {
      echo '<p>Ya tienes una cuenta de operario. Usa el shortcode de estado de tu solicitud para ver el progreso.</p>';
      return ob_get_clean();
    }

    $mensaje = self::render_mensaje();
    if ($mensaje && $mensaje['tipo'] === 'exito') {
      return ob_get_clean();
    }

    self::render_formulario_registro();
    return ob_get_clean();
  }

  private static function render_formulario_registro() {
    $habilidades = get_terms(['taxonomy' => CLMK_Taxonomias::HABILIDAD, 'hide_empty' => false]);
    $zonas = get_terms(['taxonomy' => CLMK_Taxonomias::ZONA, 'hide_empty' => false]);
    $tipos_doc = CLMK_Operario_Repo::tipos_identificacion();
    $politica_url = function_exists('get_privacy_policy_url') ? get_privacy_policy_url() : '';

    ?>
    <form class="clmk-registro" method="post" enctype="multipart/form-data"
          action="<?php echo esc_url(admin_url('admin-post.php')); ?>">
      <input type="hidden" name="action" value="clmk_registro_operario">
      <input type="hidden" name="_wp_http_referer" value="<?php echo esc_url(remove_query_arg('clmk_msg')); ?>">
      <?php wp_nonce_field(self::NONCE_REGISTRO, 'clmk_nonce'); ?>

      <p style="position:absolute;left:-9999px;" aria-hidden="true">
        <label>Sitio web (dejar vacío)
          <input type="text" name="clmk_web" tabindex="-1" autocomplete="off">
        </label>
      </p>

      <h3>Datos personales</h3>
      <p><label>Nombres <input type="text" name="nombres" required maxlength="150"></label></p>
      <p><label>Apellidos <input type="text" name="apellidos" required maxlength="150"></label></p>
      <p>
        <label>Tipo de identificación
          <select name="tipo_doc" required>
            <option value="">Selecciona…</option>
            <?php foreach ($tipos_doc as $codigo => $etiqueta): ?>
              <option value="<?php echo esc_attr($codigo); ?>"><?php echo esc_html($etiqueta); ?></option>
            <?php endforeach; ?>
          </select>
        </label>
      </p>
      <p><label>Número de identificación <input type="text" name="num_doc" required maxlength="32"></label></p>
      <p>
        <label>Fecha de nacimiento (debes ser mayor de edad)
          <input type="date" name="nacimiento" id="clmk_nacimiento" required
                 min="<?php echo esc_attr(gmdate('Y-m-d', strtotime('-100 years', current_time('timestamp')))); ?>"
                 max="<?php echo esc_attr(gmdate('Y-m-d', strtotime('-18 years', current_time('timestamp')))); ?>">
        </label>
      </p>
      <p><label>Teléfono <input type="tel" name="telefono" required maxlength="20"></label></p>
      <p><label>Correo electrónico <input type="email" name="correo" required></label></p>
      <p><label>Dirección o zona de referencia <input type="text" name="direccion" maxlength="255"></label></p>
      <p>
        <label>Contraseña (mínimo 8 caracteres, con letras y números)
          <input type="password" name="password" id="clmk_password" required minlength="8"
                 pattern="(?=.*[A-Za-z])(?=.*\d).{8,}"
                 autocomplete="new-password">
        </label>
      </p>
      <p>
        <label>Confirmar contraseña
          <input type="password" name="password2" id="clmk_password2" required minlength="8"
                 autocomplete="new-password">
        </label>
      </p>

      <h3>Habilidades</h3>
      <p class="clmk-ayuda">Marca los servicios que puedes prestar. Solo aparecerás para clientes que pidan un servicio compatible.</p>
      <div class="clmk-opciones">
        <?php foreach ($habilidades as $termino): ?>
          <label class="clmk-opcion">
            <input type="checkbox" name="habilidades[]" value="<?php echo esc_attr($termino->term_id); ?>">
            <?php echo esc_html($termino->name); ?>
          </label>
        <?php endforeach; ?>
      </div>

      <h3>Zona de cobertura</h3>
      <div class="clmk-opciones">
        <?php foreach ($zonas as $termino): ?>
          <label class="clmk-opcion">
            <input type="checkbox" name="zonas[]" value="<?php echo esc_attr($termino->term_id); ?>">
            <?php echo esc_html($termino->name); ?>
          </label>
        <?php endforeach; ?>
      </div>

      <h3>Tu foto</h3>
      <p>
        <label>Una foto tuya, de frente y con buena luz (opcional, JPG o PNG)
          <input type="file" name="documentos[foto]" accept=".jpg,.jpeg,.png">
        </label>
      </p>

      <h3>Documentos</h3>
      <p class="clmk-ayuda">Formatos permitidos: PDF, JPG o PNG. Máximo 8MB por archivo.</p>
      <?php foreach (CLMK_Documentos::tipos_requeridos() as $tipo): ?>
        <p>
          <label><?php echo esc_html(self::etiqueta_tipo_documento($tipo)); ?> (obligatorio)
            <input type="file" name="documentos[<?php echo esc_attr($tipo); ?>]" required accept=".pdf,.jpg,.jpeg,.png">
          </label>
        </p>
      <?php endforeach; ?>
      <?php foreach (CLMK_Documentos::tipos_opcionales() as $tipo): ?>
        <p>
          <label><?php echo esc_html(self::etiqueta_tipo_documento($tipo)); ?> (opcional)
            <input type="file" name="documentos[<?php echo esc_attr($tipo); ?>]" accept=".pdf,.jpg,.jpeg,.png">
          </label>
        </p>
      <?php endforeach; ?>

      <h3>Autorización de datos</h3>
      <p>
        <label class="clmk-consentimiento">
          <input type="checkbox" name="consentimiento" value="1" required>
          <span>Autorizo a Control SAS el tratamiento de mis datos personales conforme a la
          <?php if ($politica_url): ?>
            <a href="<?php echo esc_url($politica_url); ?>" target="_blank" rel="noopener">política de tratamiento de datos</a>.
          <?php else: ?>
            política de tratamiento de datos.
          <?php endif; ?></span>
        </label>
      </p>

      <p><button type="submit">Enviar solicitud</button></p>
    </form>
    <script>
      (function () {
        var nacimiento = document.getElementById('clmk_nacimiento');
        if (nacimiento) {
          var validarNacimiento = function () {
            if (nacimiento.validity.rangeOverflow) {
              nacimiento.setCustomValidity('Debes ser mayor de edad (18 años cumplidos) para registrarte.');
            } else if (nacimiento.validity.rangeUnderflow) {
              nacimiento.setCustomValidity('Revisa la fecha de nacimiento, no parece válida.');
            } else if (nacimiento.validity.valueMissing) {
              nacimiento.setCustomValidity('Ingresa tu fecha de nacimiento.');
            } else {
              nacimiento.setCustomValidity('');
            }
          };
          nacimiento.addEventListener('input', validarNacimiento);
          nacimiento.addEventListener('invalid', validarNacimiento);
        }

        var password = document.getElementById('clmk_password');
        var password2 = document.getElementById('clmk_password2');
        if (password && password2) {
          var validarPassword = function () {
            if (password.validity.patternMismatch || password.validity.tooShort) {
              password.setCustomValidity('La contraseña debe tener mínimo 8 caracteres, con letras y números (es muy débil como está).');
            } else {
              password.setCustomValidity('');
            }
          };
          var validarPassword2 = function () {
            if (password2.value !== password.value) {
              password2.setCustomValidity('Las contraseñas no coinciden.');
            } else {
              password2.setCustomValidity('');
            }
          };
          password.addEventListener('input', function () { validarPassword(); validarPassword2(); });
          password.addEventListener('invalid', validarPassword);
          password2.addEventListener('input', validarPassword2);
          password2.addEventListener('invalid', validarPassword2);
        }
      })();
    </script>
    <?php
  }

  private static function etiqueta_tipo_documento($tipo) {
    return CLMK_Documentos::etiqueta_tipo($tipo);
  }

  public static function procesar_registro() {
    $referer = wp_get_referer() ?: home_url('/');

    if (!isset($_POST['clmk_nonce']) || !wp_verify_nonce($_POST['clmk_nonce'], self::NONCE_REGISTRO)) {
      self::redirigir_con_mensaje($referer, 'error', 'No fue posible validar tu solicitud. Intenta de nuevo.');
    }

    // Honeypot: si un bot lo llena, respondemos como si todo hubiera ido
    // bien sin crear nada, para no revelarle que fue detectado.
    if (!empty($_POST['clmk_web'])) {
      self::redirigir_con_mensaje($referer, 'exito', 'Gracias por tu interés.');
    }

    if (CLMK_Rate_Limit::excedido('registro', 5, HOUR_IN_SECONDS)) {
      self::redirigir_con_mensaje($referer, 'error', 'Demasiados intentos. Intenta de nuevo más tarde.');
    }

    $errores = [];

    $nombres = sanitize_text_field($_POST['nombres'] ?? '');
    $apellidos = sanitize_text_field($_POST['apellidos'] ?? '');
    $tipo_doc = sanitize_text_field($_POST['tipo_doc'] ?? '');
    $num_doc = preg_replace('/[^A-Za-z0-9]/', '', (string) ($_POST['num_doc'] ?? ''));
    $nacimiento = sanitize_text_field($_POST['nacimiento'] ?? '');
    $telefono = preg_replace('/[^0-9]/', '', (string) ($_POST['telefono'] ?? ''));
    $correo = sanitize_email($_POST['correo'] ?? '');
    $direccion = sanitize_text_field($_POST['direccion'] ?? '');
    $password = (string) ($_POST['password'] ?? '');
    $password2 = (string) ($_POST['password2'] ?? '');

    if ($nombres === '' || $apellidos === '') $errores[] = 'Nombres y apellidos son obligatorios.';
    if (!array_key_exists($tipo_doc, CLMK_Operario_Repo::tipos_identificacion())) $errores[] = 'Selecciona un tipo de identificación válido.';
    if (strlen($num_doc) < 4) $errores[] = 'El número de identificación no es válido.';
    if (!self::es_mayor_de_edad($nacimiento)) $errores[] = 'Debes ser mayor de edad y la fecha de nacimiento debe ser válida.';
    if (strlen($telefono) < 7) $errores[] = 'El teléfono no es válido.';
    if (!is_email($correo)) $errores[] = 'El correo electrónico no es válido.';
    if (email_exists($correo)) $errores[] = 'Ya existe una cuenta con ese correo.';
    if (!preg_match('/^(?=.*[A-Za-z])(?=.*\d).{8,}$/', $password)) $errores[] = 'La contraseña debe tener mínimo 8 caracteres, con letras y números.';
    if ($password !== $password2) $errores[] = 'Las contraseñas no coinciden.';
    if (empty($_POST['consentimiento'])) $errores[] = 'Debes autorizar el tratamiento de datos para continuar.';

    $habilidades = self::sanitizar_terminos($_POST['habilidades'] ?? [], CLMK_Taxonomias::HABILIDAD);
    $zonas = self::sanitizar_terminos($_POST['zonas'] ?? [], CLMK_Taxonomias::ZONA);
    if (empty($habilidades)) $errores[] = 'Selecciona al menos una habilidad.';

    $documentos_validados = [];
    foreach (CLMK_Documentos::tipos_requeridos() as $tipo) {
      $archivo = $_FILES['documentos']['name'][$tipo] ?? '';
      if ($archivo === '') {
        $errores[] = 'Falta un documento obligatorio: '.self::etiqueta_tipo_documento($tipo);
        continue;
      }
    }
    if (empty($errores)) {
      foreach (self::extraer_archivos($_FILES['documentos'] ?? []) as $tipo => $archivo) {
        $mime = CLMK_Documentos::validar_archivo($archivo);
        if (!is_wp_error($mime)) {
          $permitido = CLMK_Documentos::validar_tipo_para($tipo, $mime);
          if (is_wp_error($permitido)) $mime = $permitido;
        }
        if (is_wp_error($mime)) {
          $errores[] = self::etiqueta_tipo_documento($tipo).': '.$mime->get_error_message();
          continue;
        }
        $documentos_validados[$tipo] = ['archivo' => $archivo, 'mime' => $mime];
      }
    }

    if (!empty($errores)) {
      self::redirigir_con_mensaje($referer, 'error', implode("\n", $errores));
    }

    $operario_id = CLMK_Operario_Repo::crear([
      'nombres' => $nombres,
      'apellidos' => $apellidos,
      'tipo_doc' => $tipo_doc,
      'num_doc' => $num_doc,
      'nacimiento' => $nacimiento,
      'telefono' => $telefono,
      'correo' => $correo,
      'direccion' => $direccion,
      'password' => $password,
      'habilidades' => $habilidades,
      'zonas' => $zonas,
      'consentimiento_version' => defined('CLMK_POLICY_VERSION') ? CLMK_POLICY_VERSION : '1.0',
      'ip' => sanitize_text_field($_SERVER['REMOTE_ADDR'] ?? ''),
    ]);

    if (is_wp_error($operario_id)) {
      self::redirigir_con_mensaje($referer, 'error', $operario_id->get_error_message());
    }

    foreach ($documentos_validados as $tipo => $info) {
      $guardado = CLMK_Documentos::guardar($info['archivo'], $operario_id, $info['mime'], $tipo);
      if (!is_wp_error($guardado)) {
        CLMK_Documentos::registrar_documento($operario_id, $tipo, $guardado, $info['archivo'], $info['mime']);
      }
    }

    $operario = CLMK_Operario_Repo::obtener($operario_id);
    if ($operario) {
      CLMK_Notificaciones::registro_recibido($operario);
      CLMK_Notificaciones::nueva_solicitud_para_admin($operario);
    }

    self::redirigir_con_mensaje($referer, 'exito', 'Recibimos tu solicitud. Te avisaremos por correo cuando haya una decisión.');
  }

  private static function es_mayor_de_edad($fecha_ymd) {
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $fecha_ymd)) return false;
    [$anio, $mes, $dia] = array_map('intval', explode('-', $fecha_ymd));
    if (!checkdate($mes, $dia, $anio)) return false;

    $nacimiento = mktime(0, 0, 0, $mes, $dia, $anio);
    $hace_18_anios = strtotime('-18 years', current_time('timestamp'));
    return $nacimiento <= $hace_18_anios;
  }

  private static function sanitizar_terminos($valores, $taxonomia) {
    $ids = array_unique(array_map('absint', (array) $valores));
    $validos = [];
    foreach ($ids as $id) {
      if ($id > 0 && get_term($id, $taxonomia)) $validos[] = $id;
    }
    return $validos;
  }

  private static function extraer_archivos($files_documentos) {
    $resultado = [];
    if (empty($files_documentos['name']) || !is_array($files_documentos['name'])) return $resultado;

    foreach ($files_documentos['name'] as $tipo => $nombre) {
      if ($nombre === '' || !in_array($tipo, CLMK_Documentos::tipos_validos(), true)) continue;
      $resultado[$tipo] = [
        'name' => $files_documentos['name'][$tipo],
        'type' => $files_documentos['type'][$tipo],
        'tmp_name' => $files_documentos['tmp_name'][$tipo],
        'error' => $files_documentos['error'][$tipo],
        'size' => $files_documentos['size'][$tipo],
      ];
    }
    return $resultado;
  }

  /* -----------------------------------------------------------------------
   * [clmk_estado_operario]
   * --------------------------------------------------------------------- */

  public static function shortcode_estado() {
    ob_start();
    self::estilos();
    self::render_mensaje();

    if (!is_user_logged_in()) {
      echo '<p>Inicia sesión para ver el estado de tu solicitud.</p>';
      wp_login_form();
      return ob_get_clean();
    }

    $operario = CLMK_Operario_Repo::obtener_por_user(get_current_user_id());
    if (!$operario) {
      echo '<p>No encontramos una solicitud de operario asociada a esta cuenta.</p>';
      return ob_get_clean();
    }

    printf('<p><strong>Estado de tu solicitud:</strong> %s</p>', esc_html(CLMK_Estados::etiqueta($operario->estado)));
    if (trim((string) $operario->observaciones_admin) !== '') {
      printf('<p><strong>Observaciones:</strong> %s</p>', esc_html($operario->observaciones_admin));
    }

    if ($operario->estado === CLMK_Estados::REQUIERE_DOCUMENTOS) {
      self::render_formulario_reenvio($operario);
    }

    return ob_get_clean();
  }

  private static function render_formulario_reenvio($operario) {
    ?>
    <form class="clmk-registro" method="post" enctype="multipart/form-data" action="<?php echo esc_url(admin_url('admin-post.php')); ?>">
      <h3>Reenviar documentos</h3>
      <input type="hidden" name="action" value="clmk_reenviar_documentos">
      <input type="hidden" name="_wp_http_referer" value="<?php echo esc_url(remove_query_arg('clmk_msg')); ?>">
      <?php wp_nonce_field(self::NONCE_REENVIO.'_'.$operario->id, 'clmk_nonce'); ?>
      <?php foreach (CLMK_Documentos::tipos_validos() as $tipo): ?>
        <p>
          <label><?php echo esc_html(self::etiqueta_tipo_documento($tipo)); ?>
            <input type="file" name="documentos[<?php echo esc_attr($tipo); ?>]" accept="<?php echo $tipo === 'foto' ? '.jpg,.jpeg,.png' : '.pdf,.jpg,.jpeg,.png'; ?>">
          </label>
        </p>
      <?php endforeach; ?>
      <p><button type="submit">Reenviar</button></p>
    </form>
    <?php
  }

  public static function procesar_reenvio_documentos() {
    $referer = wp_get_referer() ?: home_url('/');

    if (!is_user_logged_in()) {
      self::redirigir_con_mensaje($referer, 'error', 'Debes iniciar sesión.');
    }

    $operario = CLMK_Operario_Repo::obtener_por_user(get_current_user_id());
    if (!$operario) {
      self::redirigir_con_mensaje($referer, 'error', 'No encontramos tu solicitud de operario.');
    }

    if (!isset($_POST['clmk_nonce']) || !wp_verify_nonce($_POST['clmk_nonce'], self::NONCE_REENVIO.'_'.$operario->id)) {
      self::redirigir_con_mensaje($referer, 'error', 'No fue posible validar tu solicitud. Intenta de nuevo.');
    }

    if ($operario->estado !== CLMK_Estados::REQUIERE_DOCUMENTOS) {
      self::redirigir_con_mensaje($referer, 'error', 'Tu solicitud no está en estado de reenvío de documentos.');
    }

    $archivos = self::extraer_archivos($_FILES['documentos'] ?? []);
    if (empty($archivos)) {
      self::redirigir_con_mensaje($referer, 'error', 'No se recibió ningún archivo.');
    }

    $errores = [];
    $validados = [];
    foreach ($archivos as $tipo => $archivo) {
      $mime = CLMK_Documentos::validar_archivo($archivo);
      if (!is_wp_error($mime)) {
        $permitido = CLMK_Documentos::validar_tipo_para($tipo, $mime);
        if (is_wp_error($permitido)) $mime = $permitido;
      }
      if (is_wp_error($mime)) {
        $errores[] = self::etiqueta_tipo_documento($tipo).': '.$mime->get_error_message();
        continue;
      }
      $validados[$tipo] = ['archivo' => $archivo, 'mime' => $mime];
    }

    if (!empty($errores)) {
      self::redirigir_con_mensaje($referer, 'error', implode("\n", $errores));
    }

    foreach ($validados as $tipo => $info) {
      $guardado = CLMK_Documentos::guardar($info['archivo'], $operario->id, $info['mime'], $tipo);
      if (!is_wp_error($guardado)) {
        CLMK_Documentos::registrar_documento($operario->id, $tipo, $guardado, $info['archivo'], $info['mime']);
      }
    }

    CLMK_Auditoria::registrar('operario.reenvio_documentos', 'operario', $operario->id);

    if (CLMK_Documentos::tiene_documentos_requeridos($operario->id)) {
      CLMK_Operario_Repo::cambiar_estado($operario->id, CLMK_Estados::EN_REVISION, get_current_user_id(), 'Documentos reenviados por el operario.');
    }

    self::redirigir_con_mensaje($referer, 'exito', 'Recibimos tus documentos. Un administrador los revisará pronto.');
  }
}
