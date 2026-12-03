# Entorno local (Docker) — WordPress + ControlApp, para probar antes de producción

Este entorno ahora levanta **todo el stack**: WordPress+WooCommerce, los 4 plugins de Control SAS,
y el backend de ControlApp (con su propia base de datos Postgres), conectados entre sí. La idea es
que puedas correr `docker compose up -d` una vez, probar el flujo completo (reserva en la web →
aparece en ControlApp), y solo cuando veas que todo funciona, subir los cambios a producción — ya
no hace falta probar directo ahí.

## Servicios

| Servicio | URL | Para qué |
|---|---|---|
| WordPress | http://localhost:8080 | Tu tienda, con los 4 plugins de Control SAS |
| wp-admin | http://localhost:8080/wp-admin | Panel de WordPress |
| phpMyAdmin | http://localhost:8081 | Ver la base de datos de WordPress |
| Backend ControlApp (pruebas Woo) | http://localhost:3001 | La API, con recarga en vivo (`npm run dev` dentro del contenedor) |
| Postgres | localhost:5433 | Base de datos de ControlApp (propia, nunca la de producción) |
| Caddy | (interno) | Puente HTTPS para que el backend pueda hablar con WooCommerce local |

El backend habla con el WordPress local automáticamente (vía Caddy, con credenciales generadas
para este entorno) — no necesitas configurar nada para que se vean entre sí. Tu `.env` real de
`contorlapp_backend/` **no se toca ni se usa aquí**: todo lo del backend local se pasa por variables
de entorno propias del contenedor `backend` en `docker-compose.yml`.

**Importante — por qué 3001 y no 3000:** tu backend "real" (el que corres en tu máquina con
`npm run dev`, conectado a tu base de datos de desarrollo `controlapp-postgres` en el puerto
`55432`) escucha en el puerto `3000`. Este stack de Docker usa un backend y una base de datos
**completamente aparte** (Postgres en `:5433`, vacía/de prueba), y por eso publica el suyo en
`3001` — para que puedas tener los dos corriendo a la vez sin que se pisen. Si alguna vez ves que
"cambian las credenciales" al entrar a la app, revisa a qué puerto está apuntando
(`API_BASE_URL`): `3000` es tu backend real, `3001` es el de pruebas de WooCommerce con datos
aislados.

## Documentos de la web a Google Drive (plugin puente)

El plugin `controlapp-archivos-drive` va montado en `wordpress`, `wpcli` y `cron`. Envía los documentos del
registro de conjuntos y de las postulaciones al backend, que los sube a Drive.

- Por defecto apunta a tu backend de la PC (`http://host.docker.internal:4000`), con el secreto
  `local-web-secret-de-pruebas`.
- Agrega `CONTROLAPP_WEB_SECRET=local-web-secret-de-pruebas` a `contorlapp_backend/.env` y reinicia el backend.
  Sin eso los documentos quedan en cola (`wp-content/controlapp-pendientes/`).
- Para apuntar a otro backend:
  ```
  CONTROLAPP_WEB_URL=http://host.docker.internal:3001 docker compose up -d wordpress wpcli cron
  ```
- Detalle: `docs/solicitudes-web-drive.md`.

## Pagos con Bre-B (Factus Pay)

El plugin `controlapp-factus-pay` apunta por defecto al backend de tu PC
(`http://host.docker.internal:4000`), que es el que tiene `FACTUS_PAY_*` (sandbox).

- El secreto es el `CONTROLAPP_PAGOS_SECRET` de `contorlapp_backend/.env`, copiado en
  `docker/wordpress-local/.env` (no se sube a git):
  ```
  CONTROLAPP_PAGOS_SECRET=<el mismo valor del backend>
  ```
  Luego `docker compose up -d wordpress wpcli cron`. Sin el secreto el metodo no aparece.
- Para apuntar a otro backend: `CONTROLAPP_PAGOS_URL=http://host.docker.internal:3001` en ese `.env`.
- Pagar en el sandbox: https://pay-api-sandbox.factus.com.co/simulator lee el QR con la camara
  (monto, llave y "Payment ID"; el QR trae `id`, `key_value` y `value` en centavos).
- El aviso (webhook) de Factus solo llega por HTTPS publico: hace falta un tunel
  (`cloudflared tunnel --url http://localhost:4000`) y poner esa URL +
  `/commerce/webhooks/factus-pay` en el panel de Factus (la cuenta sandbox tiene una sola URL).
  Sin tunel, el pago igual se confirma con "Ya pague" o con el worker, o simulando el aviso:
  ```bash
  curl -X POST "http://localhost:4000/commerce/webhooks/factus-pay?key=<FACTUS_PAY_WEBHOOK_KEY>" -H "Content-Type: application/json" -d '{"data":{"reference_code":"WC-...","amount":18000.0,"status":"paid"}}'
  ```
  El backend igual consulta la API de Factus antes de confirmar: el aviso solo, no paga nada.

La carpeta del plugin de conjuntos se llama `plugins-woocommerce/control_registro_conjuntos` (antes
`prueba plugin`). Si vuelve a cambiar de nombre, actualiza los montajes del compose y ejecuta
`docker compose up -d`. Si no, el plugin queda vacío dentro del contenedor, WordPress lo desactiva y desaparece la
pestaña "Insumo ControlApp" de los productos.

## Webhook de pagos (WooCommerce -> ControlApp)

Cuando confirmas un pago en wp-admin (pedido a "Procesando"/"Completado"), WooCommerce avisa al
backend por el webhook **Order updated**; el backend pasa el pedido a `PAGADO`, y crea la
notificacion (campanita) a quien pago. Hay **dos webhooks** porque hay **dos backends** con bases de
datos distintas, y el pedido solo existe en la base del backend que lo creo:

| Webhook | Entrega a | Sirve para |
|---|---|---|
| `ControlApp - Pago confirmado` | `http://backend:3000/...` | el backend de Docker (`API_BASE_URL=...:3001`) |
| `ControlApp - Pago confirmado (backend en mi PC)` | `http://host.docker.internal:4000/...` | tu `npm run dev` (`API_BASE_URL=...:4000`) |

Ambos usan el secreto `local-webhook-secret-de-pruebas`. Para tu backend en la PC, agrega a
`contorlapp_backend/.env`: `WOOCOMMERCE_WEBHOOK_SECRET=local-webhook-secret-de-pruebas` (sin esto
responde 503 y el pedido nunca cambia).

Crear el segundo webhook (una sola vez):

```bash
docker exec wordpress-local-wpcli-1 wp wc webhook create --user=1   --name="ControlApp - Pago confirmado (backend en mi PC)" --topic=order.updated   --delivery_url=http://host.docker.internal:4000/commerce/webhooks/woocommerce   --secret=local-webhook-secret-de-pruebas --status=active --path=/var/www/html
```

Comprobar que responde (debe decir `PING OK`; un 401/503 lo dejaria desactivado en wp-admin):

```bash
docker exec wordpress-local-wpcli-1 wp eval '$r = wc_get_webhook(2)->deliver_ping(); echo is_wp_error($r) ? $r->get_error_message() : "PING OK";' --path=/var/www/html
```

WordPress bloquea por defecto las llamadas salientes a IPs privadas; el mu-plugin
`mu-plugins/controlapp-local-webhook.php` (montado en el compose) permite `backend` y
`host.docker.internal`. La entrega es asincrona: el contenedor `cron` empuja la cola cada 15 s, asi
que tras cambiar el estado puede tardar hasta ~15 s. Si dejas de recibir avisos, revisa
`wc-logs/webhooks-delivery-*.log` dentro de `wp-content/uploads`.

En **produccion** solo hay un backend: crea un unico webhook (WooCommerce -> Ajustes -> Avanzado
-> Webhooks) con tema *Order updated*, URL `https://<tu-backend>/commerce/webhooks/woocommerce` y
un secreto propio, el mismo que pongas en `WOOCOMMERCE_WEBHOOK_SECRET` de Railway.

### Estados del pedido en WordPress (plugin `control-pagos-manuales`)

El plugin `plugins-woocommerce/control-pagos-manuales` agrega a WooCommerce los estados que coinciden con lo que ve el
cliente en la app. El pedido se lleva desde su pantalla de edicion en wp-admin (desplegable **Estado** + *Actualizar*, o
la accion masiva en la lista de pedidos). Cada cambio dispara el webhook: el pedido cambia en la app y le llega la
notificacion a quien lo hizo (tocarla abre el pedido).

| Estado en wp-admin | Lo cambia | Estado en la app | Aviso al cliente |
|---|---|---|---|
| Pago pendiente | (inicial) | Pendiente de pago | - |
| **Confirmado - OCR** | ControlApp, solo | sin cambio (falta tu revision) | no |
| **Confirmado - manual** | tu, tras revisar el pago | Pagado | "Tu pago fue confirmado" |
| **En preparación** | tu | En preparación | "Estamos preparando tu pedido" |
| **En camino** | tu, al despachar | En camino | "Tu pedido va en camino" |
| **Recibido** | el cliente, en la app | Recibido (suma al inventario del conjunto) | - |
| **Entregado** | el cliente, en la app | Entregado | - |

Reglas:
- **Solo avanza.** Si repites un estado o eliges uno anterior al actual, no pasa nada (los reintentos del webhook son
  inofensivos). Si saltas pasos (de *Pago pendiente* directo a *En camino*) la app aplica los intermedios en orden,
  cada uno con su historial y su aviso.
- **Recibido y Entregado no se cambian a mano en WordPress**: los confirma el administrador del conjunto en la app
  (ahi se suma al inventario). Si los cambias tu, la app los ignora. WordPress los muestra porque la app los refleja.
- **En los dos sentidos:** si el cambio nace en la app (un gerente confirma el pago o despacha, o el cliente confirma
  la recepcion), WordPress queda con el mismo estado.
- Cancelar en la app (solo antes de pagar) deja el pedido *Cancelado* en WordPress.
- "Procesando" y "Completado" nativos siguen confirmando el pago, por si los usas.
- Del pago manual en adelante WooCommerce cuenta el pedido como pagado (reportes y descuento de stock).
  *Confirmado - OCR* no.

Para activarlo en local: `docker exec wordpress-local-wpcli-1 wp plugin activate control-pagos-manuales --path=/var/www/html`
(ya esta montado en el compose). **En produccion hay que subir e instalar ese plugin**; sin el, WooCommerce rechaza estos
estados: el backend lo ignora en silencio y WordPress no mostraria los estados nuevos ni el webhook de "En preparación" /
"En camino" tendria efecto.

## Insumo ControlApp en el producto (plugin `control_registro_conjuntos` = clx-conjuntos-credito)

Al crear o editar un producto en WordPress hay una pestana **Insumo ControlApp** (junto a Inventario, Atributos,
Variaciones...). Ahi se declara como se suma el producto al inventario del conjunto cuando el administrador confirma que
el pedido llego completo. **Si esta completo, ControlApp crea el insumo solo y no pide mapear el producto a mano.**
Son los mismos dos modos del modal "Agregar insumo personalizado" de la app:

| Modo | Para que | Campos |
|---|---|---|
| **Por unidades** | escobas, sillas, pares, kits | unidad de conteo (unidad, par, resma, kit, juego...) |
| **Por empaques con contenido** | tarros, cajas, galones | nombre del empaque (tarro, caja...) + cuanto contiene cada uno (1,8) + unidad de medida (L, ml, gal, kg, g, oz) |

Ademas, en ambos: *Cada unidad que vendes aqui trae* (vacio = 1; una caja de 12 escobas contadas por unidad = 12),
categoria y umbral bajo. Debajo se ve una vista previa ("Al comprar 2 → +2 "tarro" (3,6 L en total)"). Cada variacion
tiene el mismo bloque; vacio = usa lo del producto. Si el formulario queda incompleto (p. ej. empaque sin contenido) no se
guarda nada de lo nuevo, se avisa y se conserva la configuracion anterior. "No configurado" = ControlApp pedira mapearlo
a mano (comportamiento de antes). Los productos guardados antes de esta version (solo con unidad) se leen como
"Por unidades".

### Productos variables (varios tamanos)

En un producto variable no existe un unico "cada tarro contiene": cada variacion trae algo distinto. En el producto se
define el **modo** y el **nombre** del empaque o de la unidad (comun a todas), y en **cada variacion** se escribe lo
propio de ese tamano. Hay dos caminos:

| Caso | Como se configura | Resultado en ControlApp |
|---|---|---|
| **Mismo insumo, distinto tamano** (Sanitabs de 5, 30, 60 y 120 pastillas) | Producto: *Por unidades*, unidad `pastilla`, casilla **"Todas las variaciones suman al mismo insumo"** marcada. Cada variacion trae su cantidad **sola** (5 / 30 / 60 / 120, de sus atributos) | UN insumo "Sanitabs" contado en pastillas; comprar la de 120 suma 120, la de 60 suma 60 |
| **Cada tamano es su propio insumo** (tarro de 1,8 L y tarro de 3,8 L) | Producto: *Por empaques*, empaque `tarro`. Cada variacion toma su contenido **solo** de sus atributos ("1,8 L", "3,8 L") | Un insumo por variacion ("Detergente (1,8 L)", "Detergente (3,8 L)"), cada uno con su contenido |

**No hay que escribir la cantidad dos veces.** El precio por cantidad ya se define en los atributos de cada variacion
(`pastillas = 60`), y el inventario toma de ahi el mismo dato: si dejas vacio *Esta variacion trae* /
*Cada "tarro" contiene*, se usa lo del atributo. Entiende `60`, `x60 pastillas`, `Caja x 12`, `1,8 L`, `3.8 litros`,
`500 g`, `1.000 ml`... (con unidad de medida reconocida -L, ml, gal, kg, g, oz- tambien llena la unidad). Un valor escrito
a mano siempre gana. Se aplica tambien a las variaciones que ya existian, sin volver a guardarlas. Si el atributo no trae
un numero ("Rojo"), no se inventa nada: la pantalla de la variacion avisa que hay que escribirlo (por unidades, vacio = 1).
Es la propia REST del plugin la que entrega el valor ya resuelto (`clx_factor_inventario`, `clx_insumo_contenido`), asi el
backend no necesita cambios.

Si quieres que tarros de distinto contenido sumen juntos, cuentalos por unidades en la medida (`L`) y usa el primer caso:
cada variacion trae 1,8 / 3,8. Por empaques nunca se comparte (el contenido es de cada insumo). Sin marcar "mismo
insumo", por unidades tambien queda un insumo por variacion (como antes). "Mas opciones" de cada variacion permite
cambiar el modo, el nombre o la categoria solo en esa variacion.

Detalle tecnico: el codigo esta en `plugins-woocommerce/control_registro_conjuntos/insumo-controlapp.php` (archivo nuevo: **al subir el
plugin a produccion hay que subir la carpeta completa**, no solo `code.php`). Los datos viajan por la Store API en
`extensions.clx_catalogo` (`insumo_modo`, `insumo_unidad`, `insumo_contenido`, `insumo_unidad_contenido`,
`factor_inventario`...) y por la REST v3 de variaciones (`clx_insumo_*`). Antes, ese campo no se registraba nunca (el gancho
`woocommerce_blocks_loaded` ya habia pasado cuando el plugin se inicializaba), por eso WordPress no entregaba nada y
siempre se pedia mapeo. Comprobarlo: `curl http://localhost:8080/wp-json/wc/store/v1/products/<id>` debe traer
`extensions.clx_catalogo`.

## Lectura automatica de comprobantes (OCR)

Al subir un comprobante Nequi/Bre-B (JPG, PNG o PDF, hasta 25 MB) el backend lo lee en segundo
plano con Tesseract (imagenes) o directamente del texto (PDF) y guarda si el valor, la referencia,
la fecha y el metodo coinciden con el pedido. Corre dentro del propio backend: no necesita otro
contenedor, solo `npm install` (el contenedor `backend` lo hace al arrancar; reinicialo con
`docker restart wordpress-local-backend-1` tras bajar cambios que agreguen dependencias).
Variables opcionales: `COMPROBANTE_DESTINO_NEQUI` / `COMPROBANTE_DESTINO_BREB` (destino del
negocio), `COMPROBANTE_OCR_IDLE_MS` (apagado del worker, 60000) y `COMPROBANTE_OCR_TIMEOUT_MS`.

## Estado actual: tu sitio real YA está clonado aquí (2026-09-14)

Ya se hizo la migración completa. Datos reales de producción (productos, categorías, usuarios,
pedidos) están en este WordPress local, con el tema real (Blocksy) y los 4 plugins de Control SAS
activos.

- **wp-admin local**: http://localhost:8080/wp-admin — usuario `root`, clave `local12345`
  (clave solo para este entorno local; tu cuenta real en producción no se tocó).
- **Backend de ControlApp** ya lee el catálogo real a través de este WordPress local
  (`http://localhost:3001/commerce/catalogo` devuelve tus 47 productos reales).

**Cómo se hizo** (para la próxima vez que haga falta repetir esto): se exportó el sitio completo con
"All-in-One WP Migration" (2GB, incluye medios). La restauración de un `.wpress` completo está
bloqueada tras un plugin de pago (Unlimited Extension) tanto en la interfaz como por WP-CLI — no se
usó ninguna versión pirateada. En su lugar, se extrajo directamente `database.sql` de ese mismo
archivo (formato documentado públicamente, ~65MB, sin los medios) y se importó por WP-CLI
(`wp db import` + `wp search-replace` para las URLs). El tema (Blocksy) y WooCommerce se instalaron
limpios desde WordPress.org; los demás plugins de terceros (Elementor, WPForms, AIOSEO, etc.) que
viste en producción **no están instalados aquí** — sus archivos no se copiaron (solo la base de
datos), así que si su ausencia causa algún aviso en pantallas que no uses no es motivo de alarma.

**Cosas a tener en cuenta:**
- La imagen/librería de medios (fotos, logos) NO se trajo — son ~2GB que no hacían falta para
  probar la lógica del marketplace. Las imágenes de producto no cargarán.
- La sustitución del prefijo de tabla (paso técnico intermedio) no fue "segura para datos
  serializados" — es posible que algún ajuste específico de un plugin de terceros (no de
  WooCommerce ni de los plugins de Control SAS) necesite reconfigurarse si lo usas. El contenido
  real (productos, pedidos, usuarios, comentarios) está intacto porque vive en sus propias tablas.
- **Datos reales de clientes** (correos, pedidos) ahora están en tu Docker local. Es tu propia
  copia en tu propio computador, pero vale la pena saberlo.
- Elementor Pro y otros plugins de pago que uses en producción no se pueden reinstalar aquí sin su
  licencia — si tu sitio depende visualmente de ellos, algunas páginas armadas con Elementor podrían
  no verse bien en local (el contenido/lógica de WooCommerce y de los plugins de Control SAS no
  depende de esto).

## Cómo traer tu WordPress REAL de producción aquí (si hay que repetirlo)

Hasta ahora este WordPress local es uno limpio (solo los 4 plugins propios, sin tu tema real, tus
productos reales ni tus otros plugins de terceros). Para clonar tu sitio real:

**Opción recomendada — un plugin de migración** (no necesita FTP ni SSH):
1. En tu sitio real (`controlsas.com.co`), instala **All-in-One WP Migration** (gratis, en el
   directorio de plugins de WordPress).
2. Herramientas → All-in-One WP Migration → Exportar → Archivo. Descarga el `.wpress` generado
   (puede pesar bastante si tienes muchas imágenes).
3. Instala el mismo plugin aquí en local:
   ```
   docker compose exec wpcli wp plugin install all-in-one-wp-migration --activate --path=/var/www/html
   ```
4. Copia el archivo `.wpress` descargado a `docker/wordpress-local/import/` (crea esa carpeta) y
   avísame — lo importo desde ahí.
5. Después de importar, hay que corregir las URLs (tu sitio real dice `controlsas.com.co`, el local
   dice `localhost:8080`):
   ```
   docker compose exec wpcli wp search-replace 'controlsas.com.co' 'localhost:8080' --all-tables --path=/var/www/html
   ```

**Si prefieres que yo lo haga por ti**: dame acceso a tu wp-admin real en el navegador (Chrome con
la sesión iniciada) y yo instalo/ejecuto el plugin de migración ahí mismo con la herramienta de
navegador — evitas tener que hacer estos pasos tú.

**Nota de privacidad**: esto trae datos reales (clientes, pedidos, correos) a tu máquina local. Es
tu propia copia, en tu propio computador, pero vale la pena saberlo — no es un WordPress "de
mentiras" una vez importado.

## Cómo correr también el frontend de ControlApp (Flutter) contra este backend local

Con el backend ya arriba en `http://localhost:3001`:
```
cd controlapp_frontend
flutter run -d chrome --dart-define=API_BASE_URL=http://localhost:3001
```
Esto abre la app en Chrome, hablando con el backend de pruebas de WooCommerce (que a su vez habla
con tu WordPress local) — **no** con tu backend real ni con tus datos reales de desarrollo. Todo el
círculo cerrado sin tocar producción ni tu entorno normal.

Si en cambio quieres seguir usando tu app normal (contra tu backend real en `:3000` y
`controlapp-postgres`), simplemente no cambies el `API_BASE_URL` — el valor por defecto ya apunta
ahí. Puedes tener ambos backends corriendo a la vez sin conflicto.

---

# WordPress local (Docker) — solo para pruebas

Esto es **un WordPress completamente separado** de `controlsas.com.co`. Vive únicamente en tu
máquina, con su propia base de datos, dentro de Docker. No comparte nada con producción salvo
que el código PHP de los plugins es literalmente el mismo (montado en vivo desde
`plugins-woocommerce/`), así que sirve para detectar errores reales de código, formularios rotos,
errores fatales, etc. **antes** de tocar el sitio real.

## Lo que esto NO es

No es una copia de tu sitio real (no trae tu tema, tus productos, tus pedidos ni tus otros
plugins de terceros). Es un WordPress+WooCommerce limpio con **tus 4 plugins propios**
(`cl-servicios-reserva`, `control-marketplace`, `clx-order-pdf`, el de Conjuntos+Crédito)
instalados encima. Sirve muy bien para: "¿esto tiene un error fatal?", "¿el formulario de
registro funciona?", "¿el flujo completo de reserva+operario+calificación cierra sin romperse?".
No sustituye probar contra un clon real de tu sitio (staging) antes de un cambio grande.

## Primera vez

1. Abre **Docker Desktop** (ícono en la bandeja del sistema o el menú de inicio) y espera a que
   diga "Engine running" / el ícono deje de animarse.
2. En una terminal, dentro de esta carpeta:
   ```
   docker compose up -d
   ```
   La primera vez descarga las imágenes (~1-2 min). Las siguientes veces arranca en segundos.
3. Abre **http://localhost:8080** — verás el asistente de instalación de WordPress. Usa
   cualquier usuario/contraseña (es local, no importa). Anótalos, los vas a necesitar.
4. Instala y activa WooCommerce y los 4 plugins propios:
   ```
   docker compose exec wpcli wp plugin install woocommerce --activate --path=/var/www/html
   docker compose exec wpcli wp plugin activate cl-servicios-reserva control-marketplace clx-order-pdf clx-conjuntos-credito --path=/var/www/html
   ```
5. (Opcional pero recomendado) Crea las páginas que usan los shortcodes:
   ```
   docker compose exec wpcli wp post create --post_type=page --post_title="Trabaja con nosotros" --post_status=publish --post_content="[clmk_registro_operario]" --path=/var/www/html
   docker compose exec wpcli wp post create --post_type=page --post_title="Estado de mi solicitud" --post_status=publish --post_content="[clmk_estado_operario]" --path=/var/www/html
   docker compose exec wpcli wp post create --post_type=page --post_title="Operarios" --post_status=publish --post_content="[clmk_directorio_operarios]" --path=/var/www/html
   docker compose exec wpcli wp post create --post_type=page --post_title="Calificar" --post_name="calificar-operario" --post_status=publish --post_content="[clmk_calificar]" --path=/var/www/html
   ```
6. wp-admin: **http://localhost:8080/wp-admin**. phpMyAdmin (ver la base de datos):
   **http://localhost:8081** (usuario `wordpress`, contraseña `wordpress`).

## Uso normal (ya instalado)

```
docker compose up -d      # levantar
docker compose down       # apagar (los datos quedan guardados en volúmenes de Docker)
docker compose logs -f wordpress   # ver errores de PHP en vivo
```

Los archivos de los 4 plugins están **montados en vivo**: cualquier cambio que yo (o tú) hagamos
en `plugins-woocommerce/` se refleja de inmediato en `http://localhost:8080`, sin reiniciar nada.

## Cómo pasa esto a producción

Este entorno local y tu sitio real (`controlsas.com.co`) **no están conectados entre sí**. El
flujo es:

1. Yo pruebo/edito el código aquí, contra este WordPress local.
2. Una vez algo funciona bien localmente, **subes los mismos archivos** (los de
   `plugins-woocommerce/<plugin>/`) a tu sitio real, por el mismo método que ya usas hoy (FTP/SFTP,
   el administrador de archivos de tu hosting, o un despliegue por git si lo tienes configurado).
   El código es idéntico — no hay "build" ni paso de compilación de por medio, son archivos PHP
   planos.
3. Idealmente, antes de un cambio grande (como este marketplace), lo pruebas primero en un
   **staging** real (una copia de tu sitio con tu tema y tus datos reales) si tu hosting lo
   ofrece — este Docker local no reemplaza eso, solo atrapa errores de código antes de llegar
   ahí.

## Reiniciar desde cero

Si quieres borrar todo y empezar de nuevo (por ejemplo, si algo quedó en mal estado):
```
docker compose down -v
docker compose up -d
```
`-v` borra también los volúmenes (base de datos y archivos de WordPress) — vuelves al paso
"Primera vez" de arriba.
