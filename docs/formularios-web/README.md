# Formularios de la página web en HTML (Elementor)

Dos formularios hechos en HTML, con la misma estética de la landing de inicio (verde `#00975A`, ámbar `#FDCD2B`,
Baloo 2 + Plus Jakarta Sans, Controlito en el hero). Cada uno va en **un solo widget HTML de Elementor** y se
copia y pega igual en el WordPress local y en producción:

| Archivo | Página | Envía a |
|---|---|---|
| `trabaja-con-nosotros.html` | "Trabaja con nosotros" | `admin-post.php` → `CLMK_Registro::procesar_registro` (plugin `control-marketplace`) |
| `registro-conjunto.html` | "Registro Conjunto" (`/registro-conjunto/`) | la misma página → `CLX_Conjuntos_Credito::handle_form_submit` (plugin "Control SAS – Conjuntos + Crédito Mensual") |

Reemplazan a los shortcodes `[clmk_registro_operario]` y `[clx_registro_conjunto]`, que siguen funcionando si se
quieren usar.

## Por qué se pueden copiar y pegar sin tocar nada

El HTML no trae nada que cambie entre sitios. Al cargar la página pide por `admin-ajax.php` lo que sí cambia:

- **Trabajadores** → `clmk_formulario_registro`: nonce vigente, tipos de documento, habilidades y zonas (con los ids
  de **ese** WordPress), documentos obligatorios y opcionales, límite de tamaño, rango de fechas y URL de envío.
  Después del envío, `clmk_formulario_mensaje` entrega el resultado (`?clmk_msg=<token>`, de un solo uso).
- **Conjuntos** → `clx_formulario_registro`: nonce, documentos, límite de tamaño y el estado de quien visita
  (`registro`, `correccion` si le rechazaron la solicitud, `pendiente`, `aprobado` o `sesion` si entró con otra
  cuenta). El resultado llega como `?clx_ok=1` o `?clx_err=<código>` y el HTML lo traduce a un mensaje claro.

Así, aunque LiteSpeed guarde la página en caché, el nonce nunca vence. Las dos respuestas salen con
`nocache_headers()` y `litespeed_control_set_nocache`. Los `<script>` llevan `data-no-optimize="1"` para que
LiteSpeed no los retrase.

Qué hace cada formulario:
- Valida antes de enviar, con mensajes debajo de cada campo: obligatorios, correo, contraseña, mayoría de edad,
  al menos una habilidad, tipo y peso de cada archivo.
- Si el servidor rechaza el envío, lo explica y vuelve a llenar lo escrito. Usa `sessionStorage` y nunca guarda
  contraseñas ni archivos.
- Al terminar, muestra la confirmación en lugar del formulario.

Los archivos siguen yendo a Google Drive por el puente `controlapp-archivos-drive` (ver `docs/solicitudes-web-drive.md`).

## Pasar a producción

1. Sube los plugins **completos**:
   - `control-marketplace` 0.12.0
   - `control_registro_conjuntos` 1.2.0 (en el sitio es "Control SAS – Conjuntos + Crédito Mensual")
   - `controlapp-archivos-drive` 1.1.0

   **Sin el plugin nuevo, el HTML muestra "No pudimos cargar el formulario".**
2. En Elementor, abre la página **"Trabaja con nosotros"**:
   - Borra lo que tenga: el bloque HTML viejo y el contenedor con el shortcode.
   - Agrega un widget **HTML** y pega todo `trabaja-con-nosotros.html`.
   - Publica.
3. Haz lo mismo en **"Registro Conjunto"** con `registro-conjunto.html`.
4. Purga la caché de LiteSpeed.
5. Prueba cada formulario con un registro de prueba y bórralo después:
   - El de trabajadores se borra desde la app ("Solicitudes de la web" → Borrar postulación).
   - El de conjuntos se borra en wp-admin → Usuarios.

No hace falta poner clases CSS en el contenedor ni ajustar márgenes: el CSS va dentro del HTML, solo aplica en la
página que lo contiene (`.csf` y `:has(.csf)`) y lleva la sección de borde a borde, igual que la landing.

## Probarlo en local

Para volver a cargar los dos HTML en las páginas locales (2364 y 1544), usa `wp eval-file` con un script que guarde
el `_elementor_data` como un contenedor con un widget `html`. Hay que correrlo con `--user=1`: sin un usuario con
permisos, Elementor no guarda.

Probado en local (2026-10-14):
- Postulación completa con foto y cédula, y el aviso cuando el correo ya existe (los datos escritos se conservan).
- Validación con el formulario vacío.
- Registro de conjunto y el error `correo_existe`.
- Vista de escritorio y de celular (375 px, sin desplazamiento lateral).
