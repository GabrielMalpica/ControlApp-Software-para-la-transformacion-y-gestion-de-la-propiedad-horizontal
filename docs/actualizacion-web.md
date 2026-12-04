# Actualización automática de la app web

Después de publicar un cambio del frontend nadie tiene que hacer Ctrl+F5 ni
borrar la caché del celular.

## El problema

`flutter build web` genera siempre los mismos nombres de archivo
(`main.dart.js`, `assets/fonts/MaterialIcons-Regular.otf`,
`assets/FontManifest.json`…). El navegador guarda una copia y, según los
encabezados del servidor, puede seguir usándola horas o días después de
publicar: los usuarios veían la versión vieja (o íconos rotos, porque la fuente
de íconos se recorta en cada compilación con solo los íconos que se usan).

## Cómo se resuelve

1. **Al abrir la app** (`web/flutter_bootstrap.js`, que va incrustado dentro de
   `index.html` con `{{flutter_bootstrap_js}}` para que no quede una copia
   vieja del arranque en caché):
   - Pregunta al servidor la versión de `main.dart.js` con una petición `HEAD`
     sin caché (solo encabezados, unos bytes): su `ETag` o, si no hay,
     `Last-Modified`.
   - Carga `main.dart.js?v=<versión>`: cada publicación es una URL nueva, así
     que el navegador no puede usar la copia vieja.
   - Si la versión cambió desde la última vez que ese navegador abrió la app,
     vuelve a bajar (`fetch` con `cache: 'reload'`) las fuentes de
     `FontManifest.json`, los `AssetManifest` y la página, antes de arrancar.
   - Da de baja service workers que hayan quedado de versiones viejas de
     Flutter.
2. **Con la app ya abierta** (la pestaña que el operario deja abierta días):
   `AvisoVersionNueva` (`lib/widgets/aviso_version_nueva.dart`, envuelve toda
   la app en `MaterialApp.builder`) pregunta lo mismo cada vez que el usuario
   vuelve a la app, máximo una vez cada 5 minutos. Si hay otra versión,
   muestra abajo "Hay una versión nueva de ControlApp… Actualizar". No recarga
   sola: el operario puede estar en medio de un cierre con fotos (volver de la
   cámara también cuenta como volver a la app) y lo perdería.

El puente Dart ↔ JS está en `lib/service/actualizacion_web/` (en la app nativa
no hace nada).

## Saber qué versión tiene alguien

El login y el perfil muestran "Versión de la app: 14 oct 2026, 4:18 p. m.": la
fecha de publicación (Last-Modified de `main.dart.js`) que guardó el arranque
al abrir la app (`VersionWebTexto`). Quien no ve ese texto tiene una versión
anterior a este mecanismo. Que no aparezca el aviso de "Actualizar" no dice
nada: el aviso solo sale si la app estaba abierta y después se publicó otra.

**Quien quedó con una versión anterior** (publicada antes del 14 oct 2026) no
tiene el código del aviso: se actualiza la próxima vez que la página se
recargue de verdad. Basta deslizar hacia abajo en Chrome (o cerrar la app desde
recientes y abrirla otra vez); no hace falta borrar caché, porque `index.html`
siempre se revisa al recargar y desde ahí todo carga con nombres nuevos. Sin
hacer nada, lo viejo que guardó su navegador vence a más tardar 7 días después
de que lo descargó (era el `max-age` de antes).

## Hosting (Hostinger)

El frontend está en Hostinger (`https://controlapp.controlsas.com.co`, detrás de
su CDN `hcdn`). Hostinger entregaba `main.dart.js`, `flutter_bootstrap.js` y
demás con `Cache-Control: public, max-age=604800` (7 días): el CDN podía seguir
respondiendo con la versión vieja aunque se hubiera subido una nueva, y la app no
detectaba el cambio hasta purgar la caché a mano.

`controlapp_frontend/web/.htaccess` lo corrige: tiene las reglas de rutas de
siempre (todo lo que no es un archivo va a `index.html`) y pone
`Cache-Control: no-cache` a los archivos que no cambian de nombre entre
versiones (index.html, main.dart.js, flutter_bootstrap.js, manifest.json,
manifiestos de assets y fuentes de íconos). Flutter lo copia a `build/web` en
cada build, así que se sube con lo demás. Los íconos de la app usan nombres
nuevos (`icons/control-*.png`) cuando cambian, por la misma razón. El mismo
archivo pone la Content-Security-Policy (sección siguiente).

## Content-Security-Policy

Limita lo que la página puede cargar y ejecutar: si alguien logra inyectarle
HTML o un script, el navegador no corre código que no sea de la app ni lo deja
hablar con servidores ajenos. Es la otra mitad de sacar el token de
`localStorage` (ver "Secretos y despliegue" en `convenciones-seguridad.md`).

`web/.htaccess` manda dos cabeceras:

- `Content-Security-Policy` (ya se aplica): `frame-ancestors 'none'`
  (nadie puede meter la app en un iframe para engañar clics),
  `object-src 'none'` y `base-uri 'self'`. No afectan nada de la app.
- `Content-Security-Policy-Report-Only`: la política completa. El navegador
  no bloquea nada, solo escribe en la consola lo que habría bloqueado. Se pasa
  a obligatoria cuando se haya revisado en producción (más abajo).

### Qué permite y por qué

| Directiva | Fuentes | Para qué |
|---|---|---|
| `default-src` | `'self'` | Todo lo que no tenga regla propia: solo del mismo sitio |
| `script-src` | `'self'` | `main.dart.js`, que carga `flutter.js` |
| | `'wasm-unsafe-eval'` | CanvasKit es WebAssembly. Solo permite compilar wasm, no `eval` de JavaScript |
| | `'sha256-…'` (el primero) | El arranque en línea de `index.html`: `flutter.js` + configuración del build + `flutter_bootstrap.js`. Lo calcula `scripts/csp-web.js` |
| | `'sha256-+M0f…'` | La función que el paquete `printing` inyecta para imprimir (`Printing.layoutPdf` en un computador: informe de "Cargar desde Excel" y "Carga residentes"). Sin ella el PDF se abre en una pestaña en vez de imprimirse |
| | `https://www.gstatic.com/flutter-canvaskit/` | CanvasKit: el build lo baja de la CDN de Google, en una carpeta por versión del motor |
| | `https://unpkg.com/@zxing/library@0.21.3` | Lector de QR de `mobile_scanner` 6 en la web (asistencia). Solo ese paquete y versión: cualquier otro de unpkg queda bloqueado |
| `style-src` | `'self' 'unsafe-inline'` | El motor de Flutter crea `<style>` y atributos `style`. CSS no ejecuta código |
| `img-src` | `'self' data: blob:` | `blob:`: la foto recién elegida, que se reduce en el navegador antes de subirla |
| | `https://controlsas.com.co` | Fotos de productos de la tienda (WooCommerce), que se muestran con `<img>` |
| `font-src` | `'self' https://fonts.gstatic.com/s/` | Fuentes |
| `connect-src` | `'self'` | `HEAD` de `main.dart.js` (versión publicada) y los assets |
| | `https://api.controlsas.com.co` | La API en producción (VPS, `docs/despliegue-vps.md`). Las fotos de evidencias también llegan por aquí (`/evidencias/:id`), no directo de Google Drive |
| | `https://thriving-empathy-production-2f17.up.railway.app` | La API anterior en Railway. Quitarla cuando ya no quede ninguna versión publicada que la use |
| | `https://controlsas.com.co` | Fotos de productos que Flutter dibuja en canvas |
| | `https://www.gstatic.com/flutter-canvaskit/` | `canvaskit.wasm` |
| | `https://fonts.gstatic.com/s/` | Roboto y las fuentes de respaldo que Flutter baja cuando falta un carácter (símbolos, emojis) |
| | `blob:` | Leer la foto elegida antes de subirla |
| `frame-src` | `'self' blob:` | `printing` pone el PDF en un iframe `blob:` para imprimirlo |
| `object-src`, `base-uri`, `form-action`, `frame-ancestors` | `'none'`, `'self'`, `'self'`, `'none'` | Sin plugins, sin cambiar `<base>`, formularios solo al mismo sitio, sin iframes ajenos |

No hacen falta `'unsafe-eval'` (el `main.dart.js` de dart2js no usa `eval`
ni `new Function`), Google Drive ni Google Maps: los enlaces a Maps, WhatsApp
o Drive abren otra pestaña, y la CSP no limita navegar.

### Visor de PDF (pdf.js)

Los PDF (evidencias, PQRS, comprobantes, documentos de la web) se ven con sus
páginas dentro de la app con una copia propia de **pdf.js 4.10.38** en
`web/pdfjs/4.10.38/` (versión, sha256 y cómo actualizarla en su `LEEME.md`).
`lib/widgets/archivos/renderizador_pdf_web.dart` la carga con `import()` solo al
abrir el primer PDF, con `isEvalSupported: false`. Con eso no cambia la CSP:

- `pdf.min.mjs` y su worker `pdf.worker.min.mjs` vienen del mismo sitio
  (`script-src 'self'`; sin `worker-src`, el worker usa esa misma regla).
- Las fuentes estándar (`standard_fonts/`) se piden al mismo sitio
  (`connect-src 'self'`).
- Nada de `eval`, `new Function` ni CDN.

No se usa `Printing.raster`/`PdfPreview` en la web: el paquete `printing` usa
`eval` y baja pdf.js 3.2.146 de unpkg, que tiene el fallo CVE-2024-4367. En
Android las páginas las dibuja el motor nativo (`Printing.raster`).
"Abrir en pestaña nueva" abre el PDF (un `blob:`) en el visor del navegador; la
CSP no limita navegar.

### Después de cada build

Desde `controlapp_frontend`:

```bash
flutter build web --dart-define=API_BASE_URL=https://api.controlsas.com.co
node scripts/csp-web.js --api https://api.controlsas.com.co
```

`csp-web.js` calcula el hash del arranque en `build/web/index.html` y lo
escribe en `build/web/.htaccess` (lo que se sube) y en `web/.htaccess` (si
cambió, hay que hacer commit). Con `--api` falla si `connect-src` no permite
esa API. El hash cambia al actualizar Flutter o al editar
`flutter_bootstrap.js`/`index.html`, no con `--dart-define`. Con la política
obligatoria, un hash viejo deja la app en blanco: por eso el paso no es
opcional.

### Pasarla a obligatoria

1. Publicar con la política en Report-Only. Abrir la app en producción con la
   consola del navegador abierta (F12 → Consola) y recorrer: login y recarga,
   menú del gerente, reportes y abrir una foto, cerrar una tarea con fotos
   (operario), asistencia por QR, tienda con fotos de productos e imprimir el
   informe de "Cargar desde Excel". No debe aparecer ningún mensaje
   "violates the following report-only Content Security Policy directive".
2. Repetirlo en un iPhone o iPad (Safari). Un Safari anterior a la versión 16
   no conoce `'wasm-unsafe-eval'` y bloquearía CanvasKit.
3. En `web/.htaccess`, borrar la línea `Content-Security-Policy
   "frame-ancestors …"` y cambiar `Content-Security-Policy-Report-Only` por
   `Content-Security-Policy`. Compilar, correr `csp-web.js` y publicar.
4. Revisar que llegó:
   `curl -sI https://controlapp.controlsas.com.co/ | grep -i content-security`.

Si algo se rompe, volver a poner `-Report-Only` y publicar: no hay que
recompilar la app.

### Ampliarla

- **Otra API**: agregar su origen (`https://host`, sin ruta) a `connect-src`.
  `csp-web.js --api` avisa si falta.
- **Imágenes de otro host**: `img-src` si se muestran con
  `WebHtmlElementStrategy.prefer` (`<img>`); `connect-src` si Flutter las
  dibuja (el `Image.network` normal). Si no se sabe, las dos.
- **Un paquete que carga un script de una CDN**: la URL exacta con versión en
  `script-src`, nunca el host entero (`https://unpkg.com` dejaría cargar
  cualquier paquete). Al actualizar `mobile_scanner`, revisar `scriptUrl` en
  `lib/src/web/zxing/zxing_barcode_reader.dart` del paquete.
- **Un script en línea nuevo**: con hash, no con `'unsafe-inline'`. Los de
  `index.html` los calcula `csp-web.js`; los que inyecta un paquete van en
  `SCRIPTS_EN_LINEA_DE_PAQUETES` dentro del script.
- **Compilar con `--wasm`** (skwasm) usa workers: habría que agregar y probar
  `worker-src 'self' blob:`. **CanvasKit local** (`--no-web-resources-cdn`):
  se puede quitar gstatic de `script-src` y `connect-src`.
- La política no tiene `report-uri`: las violaciones solo se ven en la consola
  de cada navegador, no llegan al servidor.

### Verificación (2026-10-20)

Build con `flutter build web` servido por Apache 2.4 (Docker) con este
`.htaccess`, en Chrome 152, contra una copia de la base local. Con la política
completa en modo **obligatorio**, sin ninguna violación: login, recarga
(renovación con la cookie), menú del gerente, reportes con gráficas, abrir una
foto de evidencia a pantalla completa, "Editar evidencias" agregando fotos por
archivo y por cámara (pasan por el optimizador con `blob:` y canvas) y
enviándolo (la petición llegó a la API), el PDF de `printing` en su iframe
`blob:` con su script, ZXing desde unpkg y el bloqueo de iframes ajenos. Se
bloquearon, como debe ser, un script en línea sin hash, otro paquete de unpkg
y una imagen de otro host. Con las dos cabeceras tal como se publican (mínima
+ Report-Only) la app cargó sin avisos.

No se probó: las cabeceras en el servidor real de Hostinger (revisar con el
`curl` de arriba), las fotos de productos de la tienda (el WooCommerce local
estaba apagado), el escáner QR con una cámara de verdad, Safari ni Firefox.

## Qué necesita el hosting

- Que responda `HEAD` y mande `ETag` o `Last-Modified` en `main.dart.js` (todos
  los servidores estáticos comunes lo hacen). Si no, la app carga como antes,
  sin versión.
- Que las rutas de la app (`/login`, `/cronograma`…) devuelvan `index.html`
  (ya lo necesita hoy porque la app usa rutas sin `#`).
- Que sirva los `.mjs` como JavaScript (`AddType text/javascript .mjs` en
  `web/.htaccess`): si no, el navegador no ejecuta pdf.js y el visor muestra
  "No se pudo mostrar este PDF aquí" con el botón Descargar.
- Recomendado, si el hosting lo permite: `Cache-Control: no-cache` para
  `index.html`. Con eso el primer arranque después de publicar ya trae la
  página nueva sin depender de nada más.

La primera vez que se publique este cambio, quien tenga guardada una copia vieja
de la página puede seguir viéndola hasta que su navegador la renueve (o se
cierre la pestaña): a partir de esa versión todo es automático.

## Pruebas

- `flutter test test/aviso_version_nueva_test.dart`
- Visor de archivos: `flutter test test/tipo_archivo_test.dart test/visor_archivo_test.dart test/evidencia_gallery_test.dart`
  (con un motor de PDF falso; el dibujo real con pdf.js se revisa con un build
  web abierto en el navegador).
- Manual (2026-10-13): build de producción servido localmente; tras cambiar la
  fecha de `main.dart.js` el aviso apareció al volver a la pestaña y
  "Actualizar" cargó `main.dart.js?v=<nueva>` y volvió a bajar la fuente de
  íconos.
