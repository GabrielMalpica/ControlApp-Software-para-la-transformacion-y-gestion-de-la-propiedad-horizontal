# Documentos de la página web en Google Drive + "Solicitudes de la web" en ControlApp

Los formularios de la página web ya no guardan archivos en el servidor de WordPress:

- **Registro de conjuntos** (`[clx_registro_conjunto]`, plugin `control_registro_conjuntos`): RUT, cédula del
  representante legal y Cámara de Comercio.
- **Postulación de trabajadores** (`[clmk_registro_operario]` en "Trabaja con nosotros", plugin
  `control-marketplace`): cédula (frente y reverso), documentos opcionales y una **foto opcional** del postulante.
  La foto del panel "Mi perfil de operario" también va a Drive.

Todo llega a la misma cuenta de servicio de Google Drive que ya usan las evidencias, **una carpeta por caso**:

```
{DRIVE_REGISTROS_ROOT_ID o DRIVE_EVIDENCIAS_ROOT_ID}/
  Página web/
    Conjuntos registrados/
      900123456-7 - Conjunto Torres del Llano/   RUT - 2026-10-14.pdf, Cédula representante legal - 2026-10-14.png …
    Postulaciones de trabajadores/
      Ana María Ruiz - #12/                     Cédula (frente) - 2026-10-14.jpg, Foto - 2026-10-14.jpg …
```

En ControlApp, **gerente y jefe de operaciones** tienen el mosaico **"Solicitudes de la web"**. Muestra dos pestañas:
- **Trabajadores**: postulantes con su foto, contacto (llamar / WhatsApp / correo), habilidades y documentos.
- **Conjuntos**: conjuntos y empresas registrados, con sus documentos.

Las imágenes y los PDF se ven en el visor de la app (por el proxy autenticado, sin abrir Drive). Aprobar y rechazar se sigue haciendo en
wp-admin → Control SAS. No hay tablas nuevas en ControlApp; los datos viven en WordPress y los archivos en Drive.

Los formularios de las dos páginas ahora son HTML pegado en Elementor, con la estética de la landing: ver
`docs/formularios-web/README.md`.

## Gestión de postulaciones desde la app (permiso `web.solicitudes.gestionar`)

En la pestaña **Trabajadores**:
- Los filtros son **Sin revisar** (abre por defecto), **Revisadas** y **Todas**.
- Cada tarjeta dice "Revisada" o "Sin revisar".
- En el detalle están los botones **Marcar como revisada** (o deshacerlo) y **Borrar postulación**.

**Revisada** es una marca del equipo para saber a quién ya miraron:
- Guarda quién y cuándo, con el nombre del usuario de ControlApp.
- No cambia el estado de la solicitud en WordPress.
- Vive en el usuario de WordPress del postulante (user meta `clmk_revision_controlapp`), sin tablas nuevas.

**Borrar** pide confirmación y quita todo lo de esa persona en la página:
- Su usuario de WordPress, el perfil (CPT) y la fila de `wp_clmk_operario`, con sus documentos, disponibilidad y
  estadísticas.
- Los archivos que siguen en la cola del puente se descartan.
- Los documentos que ya estaban en Drive pasan a la **papelera de Drive**, donde se recuperan durante 30 días.
- Queda constancia en `wp_clmk_log` (`operario.eliminado_controlapp`).
- WordPress se niega (409, con el mensaje en la app) en dos casos: si la persona ya tiene servicios (reservas),
  porque eso se rechaza o suspende en wp-admin para no perder el historial, o si la cuenta es de un administrador.

Rutas:

```
ControlApp ─JWT─► POST   /commerce/web/postulaciones/:id/revision {revisada}  ─► POST   clmk/v1/postulaciones/{id}/revision {revisada, por}
           ─JWT─► DELETE /commerce/web/postulaciones/:id                     ─► DELETE clmk/v1/postulaciones/{id}?por=  (+ papelera de Drive)
           ─JWT─► GET    /commerce/web/postulaciones?revision=pendientes|revisadas
```

Las dos primeras exigen rol gerente o jefe de operaciones y el permiso "Gestionar postulaciones de la página web".
El jefe de operaciones lo trae por defecto y el gerente lo tiene siempre. El listado vuelve a pedirse a WordPress
apenas alguien marca o borra: la caché de 30 s cambia de generación.

## Cómo funciona

```
Formulario web ─► plugin puente controlapp-archivos-drive ─(multipart firmado)─► POST /commerce/web/archivos ─► Drive
                    │ si el backend no responde: cola privada + WP-Cron cada 10 min
                    └─ WordPress guarda solo el id de Drive (user meta clx_conjunto_docs / wp_clmk_documento)

ControlApp ─JWT─► GET /commerce/web/postulaciones | /commerce/web/conjuntos ─(clave Woo ck_/cs_)─► REST de WordPress
           ─JWT─► GET /commerce/web/archivos/:fileId  (proxy con rol + permiso web.solicitudes.ver)  ─► Drive
```

- **Firma**: es la misma que usa `controlapp-factus-pay`, más el hash del archivo. HMAC-SHA256 de
  `timestamp.nonce.POST.ruta.{sha256 del archivo}.{campo meta}` con `CONTROLAPP_WEB_SECRET`, más el encabezado
  `X-ControlApp-Content-Sha256`.
  - El backend recalcula el hash del archivo recibido.
  - Rechaza firmas alteradas, con más de 5 minutos y nonces repetidos.
  - Valida el contenido real del archivo (PDF/JPG/PNG, máximo 10 MB).
  - Código: `web-archivos-hmac.middleware.ts`, `upload_evidencias.ts` (`uploadArchivoWeb`) y `drive_evidencias.ts`
    (`uploadArchivoWebToDrive`).
- **Cola**: si el backend está caído, la persona igual queda registrada.
  - El archivo espera en `wp-content/controlapp-pendientes/`, bloqueado para la web.
  - Cuando sube, el puente dispara `controlapp_drive_subido` y cada plugin actualiza su registro.
  - El aviso trae el id del trabajo, así un reenvío posterior no queda pisado.
  - Si falla 10 veces, avisa por correo al administrador.
- **Marketplace**: el documento en Drive se guarda en `wp_clmk_documento.ruta_relativa` como `drive:{id}`, o
  `drive-pendiente:{trabajo}` mientras está en cola. La tabla no cambia.
  - "Ver" en el panel de revisión y `/documentos/{id}/descargar` redirigen a Drive.
- **Datos sensibles**: el número de cédula nunca sale completo, solo los últimos 4 dígitos. El número completo se
  sigue viendo en wp-admin.
- **Sin el puente activo**, ambos plugins siguen guardando como antes. No se rompe nada.
- **Archivos viejos**: los que ya estaban en el servidor se quedan donde están (decisión: solo los nuevos van a
  Drive). En la app aparecen como "En el servidor de la web" o, en conjuntos, con su enlace.

## Directorio público de operarios: oculto

La página de trabajadores es solo para postularse.
- `[clmk_directorio_operarios]` y `[clmk_perfil_operario]` muestran un aviso.
- Las rutas públicas `clmk/v1/operarios*`, `/calificaciones` y `/productos/{id}/operarios-disponibles` responden 404.
- Para volver a mostrarlos: `add_filter('clmk_directorio_publico', '__return_true');`.

## Configuración

| Dónde | Clave | Valor |
|---|---|---|
| Backend (Railway / `.env`) | `CONTROLAPP_WEB_SECRET` | secreto largo y aleatorio (el mismo que en wp-config) |
| Backend (opcional) | `DRIVE_REGISTROS_ROOT_ID` | carpeta raíz propia para estos documentos; si no, `DRIVE_EVIDENCIAS_ROOT_ID` |
| `wp-config.php` | `define('CONTROLAPP_WEB_URL', 'https://<backend>');` | base del backend, sin barra final |
| `wp-config.php` | `define('CONTROLAPP_WEB_SECRET', '...');` | el mismo secreto |

Sin el secreto, el backend responde 503 y los documentos quedan en cola en WordPress, que muestra un aviso en el
admin.

## Pasar a producción

1. **Backend**
   - Agregar `CONTROLAPP_WEB_SECRET` (y, si se quiere, `DRIVE_REGISTROS_ROOT_ID`).
   - Desplegar.
   - Comprobar que `POST /commerce/web/archivos` sin firma responde 401, no 503.
2. **WordPress** (Hostinger)
   - Subir **completas** las carpetas:
     - `plugins-woocommerce/controlapp-archivos-drive/` (nuevo)
     - `plugins-woocommerce/control_registro_conjuntos/` (en el sitio es el plugin "Control SAS – Conjuntos + Crédito Mensual")
     - `plugins-woocommerce/control-marketplace/` (versión 0.12.0)
   - Agregar las dos constantes a `wp-config.php`.
   - Activar **"ControlApp - Archivos a Google Drive"**.
3. Quitar del menú, o despublicar, la página **"Operarios"** (el directorio), y purgar LiteSpeed.
4. **App**: desplegar el frontend. Los permisos **"Ver solicitudes de la página web"** y **"Gestionar
   postulaciones de la página web"** aparecen en Permisos (módulo "Página web"); el jefe de operaciones los trae
   por defecto.
5. **Probar** con un registro de prueba en cada formulario:
   - Se crea la carpeta en Drive.
   - En el servidor no aparece nada nuevo en `wp-content/uploads` ni en `wp-content/clmk-private`.
   - La solicitud se ve en ControlApp.
   - Al final, borrar el registro de prueba.

## Entorno local (Docker)

- `docker/wordpress-local/docker-compose.yml` monta el puente y define las constantes.
  - Por defecto: `http://host.docker.internal:4000`, que es tu `npm run dev`, el que tiene `GOOGLE_CREDENTIALS`.
  - El secreto por defecto es `local-web-secret-de-pruebas`: agrégalo como `CONTROLAPP_WEB_SECRET` en
    `contorlapp_backend/.env`, que no se sube a git, y reinicia el backend.
  - Para otro backend:
    ```
    CONTROLAPP_WEB_URL=http://host.docker.internal:3001 docker compose up -d wordpress wpcli cron
    ```
- Cuidado: con tu backend de la PC los archivos de prueba van **al Drive real** configurado en su `.env`. Usa
  `DRIVE_REGISTROS_ROOT_ID` con una carpeta de pruebas si no quieres mezclarlos.

## Pruebas

- Backend:
  ```
  npx jest tests/unit/web-archivos-hmac.unit.test.ts tests/unit/drive-archivos-web.unit.test.ts tests/unit/solicitudes-web.unit.test.ts tests/unit/pagos-woo-hmac.unit.test.ts --runInBand
  ```
- Frontend:
  ```
  flutter test test/solicitudes_web_model_test.dart
  ```
- PHP:
  ```
  docker exec wordpress-local-wordpress-1 php -l /var/www/html/wp-content/plugins/<plugin>/<archivo>
  ```
- Probado de punta a punta en local (2026-10-14):
  - Formularios reales de WordPress contra los middlewares del backend compilado, con un Drive simulado; el hash de
    cada archivo coincidió.
  - Cola con el backend apagado, que se sube sola al volver.
  - Lectura desde el backend de Docker (`:3001`) hacia el REST local, con la cédula enmascarada.

## Pendiente / fuera de alcance

- El comprobante de pago de la cuenta de cobro mensual de conjuntos (`_clx_voucher_url`) sigue yendo al servidor.
  Se puede pasar con el mismo puente si ese flujo se usa (la revisión mostró que podría no estar funcionando).
- Los PDF se ven en el visor de la app (páginas en la web con pdf.js propio, en Android con el motor del sistema) y se
  pueden descargar desde ahí. El proxy `GET /commerce/web/archivos/:fileId` solo sirve archivos de la carpeta
  "Página web" de Drive (ver "Archivos y Google Drive" en `docs/convenciones-seguridad.md`).
