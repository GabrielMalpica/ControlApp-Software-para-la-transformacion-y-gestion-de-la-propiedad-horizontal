# App Android sin conexión (operarios)

Los operarios muchas veces no tienen señal en los conjuntos y la web no abre
sin internet. La app Android (el mismo código Flutter) se instala en el
celular, abre sin señal, deja cerrar actividades y marcar asistencia por QR, y
envía todo sola apenas vuelve internet (aunque la app esté cerrada). La hora
que queda es la de cuando se hizo, no la de cuando llegó.

- Distribución: APK propio en `https://controlapp.controlsas.com.co/descargas/`
  (sin Play Store), compilado en GitHub Actions. Ver "Publicar una versión".
- iPhone: sigue con la web (necesita señal).

## Contrato del backend

### Sesión de la app

- `POST /auth/login` (y `cambiar-contrasena`, `cambiar-contrasena-inicial`)
  con `sesionApp: true` devuelve, además de `token` (8 h) y `user`,
  `refreshToken` y `refreshExpiraEn`. La web sigue con `sesionWeb: true` y la
  cookie `ca_sesion`; nunca recibe el token en el cuerpo.
- `POST /auth/refresh-app` `{ refreshToken }` → misma forma que el login con un
  `refreshToken` nuevo (rotativo: guardar siempre el último). Pública (no lleva
  Bearer ni cookie, no pide `Origin`). Errores: 401 `SESION_INVALIDA`; 409
  `RENOVACION_EN_CURSO` (reintentar en 1 s).
- `POST /auth/logout` acepta `{ refreshToken }` para revocar la sesión de la app.
- Ventanas del canal `app` (`SesionRefresh.canal`): `SESION_APP_INACTIVIDAD_DIAS`
  (30, máx. 90) y `SESION_APP_MAX_DIAS` (90, máx. 365). Un token de la web no
  sirve en `refresh-app` ni al revés.
- Respuesta perdida por mala señal: si la app vuelve a presentar el token
  anterior y el sucesor nunca se usó, durante 10 min se reemplaza el sucesor en
  vez de tratarlo como robo (solo en la app). Fuera de eso, el reuso revoca la
  familia como en la web.
- Cada petición sigue validando `versionSesion`, activo y rol: "cerrar todas las
  sesiones" o desactivar al usuario corta también la app.

### Cierre de actividades

`POST /operario/operarios/:id/tareas/:tareaId/cerrar` (multipart):

| Campo | Qué es |
|---|---|
| `clienteCierreId` (+ cabecera `X-Cliente-Cierre-Id`) | UUID del cierre en el celular; deduplica reenvíos |
| `fechaFinalizarTarea` | Hora del cierre según el celular, ISO en UTC |
| `sinConexion` | `"true"` si sale de la cola sin señal |
| `horaDispositivoEnvio` | Reloj del celular al enviar (mide cuánto está corrido) |
| `horaEstimada` | Hora del cierre según el reloj monotónico del celular (ver "Hora oficial") |
| `evidenciasCaptura[i].tomadaEnEstimada` | Igual, por foto |

- Respuesta `{ ok: true }`, o `{ ok: true, duplicado: true }` si ese
  `clienteCierreId` ya había entrado (no se reprocesa nada). Con la cabecera,
  el servidor responde antes de guardar las fotos.
- `GET /operario/operarios/:id/cierres/:clienteCierreId` → `{ procesado }`: la
  cola pregunta antes de reenviar fotos de un cierre cuya respuesta se perdió.
- Dos copias del mismo cierre a la vez: la segunda responde `duplicado` y borra
  de Drive las fotos que alcanzó a subir.
- Rechazos (el operario ve el motivo, las fotos quedan en su celular; nada se
  acepta "a medias"):

| `code` | HTTP | Cuándo |
|---|---|---|
| `TAREA_ELIMINADA` | 404 | La borraron mientras estaba sin señal |
| `TAREA_REASIGNADA` | 409 | Ya no está entre los operarios de la tarea |
| `TAREA_YA_CERRADA` | 409 | Ya la cerró alguien (dice quién y cuándo) |
| `TAREA_REPROGRAMADA` | 409 | Quedó pendiente de reprogramación |
| `STOCK_INSUFICIENTE`, `INSUMO_NO_EN_INVENTARIO` | 409 | El inventario cambió |
| `FECHA_CIERRE_INVALIDA` | 400 | Fecha ilegible o de hace más de 45 días |
| `CIERRE_ID_REUTILIZADO` | 409 | El mismo `clienteCierreId` para otra tarea |

- Auditoría en `CierreTareaIdempotencia`: `operarioId`, `sinConexion`,
  `recibidoEn`, `desfaseRelojSeg`, `horaAjustada`. El log deja
  `[cierre-sin-senal] tarea #… cerrada … recibida …`.

### Asistencia por QR

`POST /asistencia/checkin` acepta además `clienteRegistroId` (UUID),
`registradaEn`, `registradaEnEstimada`, `sinConexion: true` y
`horaDispositivoEnvio`.

- Sin `sinConexion` manda la hora del servidor, como siempre.
- Con `sinConexion`, el día, festivo, descanso y la hora de entrada/salida
  salen de la hora del escaneo. QR y distancia se validan igual (con el QR
  vigente: si lo regeneraron mientras tanto, `QR_INVALIDO`).
- Ventana: `ASISTENCIA_SIN_SENAL_MAX_HORAS` (168). Más tarde →
  `ASISTENCIA_FUERA_DE_VENTANA` (lo registra el supervisor a mano).
- Reintento con el mismo `clienteRegistroId` → mismo resultado +
  `duplicado: true` (tabla `AsistenciaIdempotencia`). Salida anterior a la
  entrada → `ASISTENCIA_ORDEN_INVALIDO`. Ya marcó entrada y salida →
  `ASISTENCIA_COMPLETA`.
- `RegistroAsistencia.entradaSinConexion/salidaSinConexion`,
  `entradaRecibidaEn/salidaRecibidaEn`, `relojAjustado` (y
  `VisitaSupervisor.entradaSinConexion/salidaSinConexion`); el registro
  serializado trae `entradaSinConexion`/`salidaSinConexion`.

### Hora oficial (`src/utils/horaSinConexion.ts`)

La app manda la hora del reloj del celular, una hora estimada con el reloj
monotónico (`SystemClock.elapsedRealtime()` desde la última respuesta del
servidor; no cambia si alguien mueve la hora, se pierde si se reinicia el
celular) y su reloj al enviar.

1. Si la estimada difiere más de 5 min de la del celular, gana la estimada.
2. Sin estimada, si el reloj estaba corrido más de 5 min al enviar, se corrige
   por ese desfase.
3. Nunca queda en el futuro (en fotos, una hora futura se descarta).

### Marca de agua

La hora de la toma va primero. Si el cierre vino de la cola sin señal y llegó
más de 10 min después, el segundo renglón dice `Enviada <fecha> (sin señal)`
(antes `Subida …`). Para estos cierres la dirección por GPS espera hasta 3 s
(no hay nadie esperando en pantalla). Ver `docs/marca-agua-evidencias.md`.

### Versión mínima

Las peticiones de la app llevan `X-App-Version` (versionCode) y
`X-App-Plataforma: android`. Con `APP_ANDROID_VERSION_MINIMA` en el `.env` del VPS, las
versiones menores reciben 426 `APP_DESACTUALIZADA` (la app obliga a actualizar
y conserva lo guardado sin señal). Sin la variable no se bloquea nada; la web
nunca. `/`, `/ping`, `/healthz` y `/readyz` siempre responden.

## Publicar una versión

La web y el APK salen del mismo código y se publican juntos: el workflow
`.github/workflows/app-android.yml` compila los dos, mete el APK en
`build/web/descargas/` y se sube toda la carpeta `build/web` a Hostinger. No
hace falta el Android SDK en ningún PC.

### Una sola vez

1. **Llave de firma**: `%USERPROFILE%\controlapp-android-firma\`
   (`upload-keystore.p12`, alias `controlapp`), fuera del repo y de OneDrive.
   Su `LEEME.txt` dice qué es, las contraseñas y cómo respaldarla. **Si se
   pierde, ningún celular acepta más actualizaciones**: habría que desinstalar
   la app en cada uno. Respaldarla (gestor de contraseñas + otra copia) antes
   de publicar la primera versión.
2. **Secretos del repositorio** (Settings → Secrets and variables → Actions):
   `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
   `ANDROID_KEY_PASSWORD`. Los comandos exactos (o los pasos en el navegador)
   están en el `LEEME.txt` de la llave.
3. **Publicar en Hostinger por FTP** (obligatorio para el clic de "Run
   workflow"): `HOSTINGER_FTP_SERVER`,
   `HOSTINGER_FTP_USER`, `HOSTINGER_FTP_PASSWORD` y `HOSTINGER_FTP_DIR` (la
   carpeta donde está el `index.html` de la web, relativa a la cuenta FTP y
   terminada en `/`, por ejemplo `public_html/`). Los datos salen de hPanel →
   Archivos → Cuentas FTP. Sin los cuatro el run falla al inicio (antes
   terminaba "bien" sin subir nada: así quedó la web del 10 de noviembre sin
   `descargas/` y el botón "Descargar la app" volvía al inicio); para solo
   compilar se desmarca `publicar`. Va por FTPS; si Hostinger no lo
   acepta, crear la variable (no secreto) `HOSTINGER_FTP_PROTOCOL=ftp`, y si el
   certificado no coincide con el servidor, `HOSTINGER_FTP_SECURITY=loose`.
   `gh secret set HOSTINGER_FTP_PASSWORD` pide el valor sin mostrarlo. La
   subida de la web es incremental: deja en la carpeta
   `.ftp-deploy-sync-state.json` (`web/.htaccess` no deja leerlo) y borra del
   servidor lo que ella misma subió antes y ya no está en el build (APKs
   viejos incluidos); lo que se subió a mano no lo toca. Si el FTP corta la
   conexión, se reintenta una vez a los 30 s.
   **No reemplazar a mano la carpeta de la web.** El 3 dic se subió un build a
   mano, desaparecieron el estado y `descargas/` (APK y `android.json`), y la
   acción falló siempre: sin estado intenta descargarlo, Hostinger cierra la
   conexión de datos y la acción termina con
   `Client is closed because read ECONNRESET (data socket)`, también en el
   reintento. Desde entonces el paso "Preparar el estado de la subida por FTP"
   (`scripts/asegurar-estado-ftp.sh`) revisa el estado con curl antes de subir:
   si falta o está dañado deja uno vacío y esa vez se sube todo el build; si
   el servidor no responde, avisa y no toca nada.
   `android.json` va aparte con `scripts/subir-android-json.sh` (curl, sin
   archivo de estado, 5 reintentos con conexión nueva). Los dos scripts
   comparten la conexión de `scripts/ftp-hostinger.sh` (protocolo, seguridad,
   carpeta y credenciales por stdin) y se prueban con un curl falso:
   `node scripts/ftp-hostinger.test.js` (también corre en el workflow). Antes iba con un
   estado propio (`.ftp-deploy-manifiesto.json`): el 20 nov ese estado y
   `android.json` ya no estaban en el servidor y la subida falló con
   `ECONNRESET`. Hostinger presenta un certificado `*.hstgr.io`, por eso en
   este repositorio `HOSTINGER_FTP_SECURITY=loose` y `HOSTINGER_FTP_DIR=./`
   (la cuenta FTP ya entra en la carpeta de la web).

El workflow solo aparece en Actions cuando el archivo está en `main`. Después
se puede correr desde cualquier rama que lo tenga ("Use workflow from").

### Cada versión

1. Commit y push de la rama (un push a `main` con cambios del backend también
   lo despliega en el VPS: `docs/despliegue-vps.md`).
   **No hace falta tocar `version:` en `pubspec.yaml`**: el workflow usa el
   mayor entre el `versionCode` publicado en `descargas/android.json` + 1, el
   de `pubspec.yaml` y el número de la ejecución, y compila con
   `--build-number`. El número de la ejecución está por si `android.json`
   desaparece del servidor: sin él se volvería a publicar un número que los
   celulares ya tienen y no verían la actualización. El nombre
   (`1.1.0`) sí sale de `pubspec.yaml`: cambiarlo solo si se quiere.
2. GitHub → Actions → **App Android y web** → Run workflow:
   - `api_base_url`: la API que usan la web y la app (por defecto
     `https://api.controlsas.com.co`). Queda fija dentro del APK; el workflow
     comprueba que responda antes de compilar.
   - `descargas_base_url`: dónde queda la web (por defecto
     `https://controlapp.controlsas.com.co`); arma la URL del APK en
     `android.json`.
   - `minima_version_code`: vacío = 1 (ver "Exigir una versión mínima").
   - `notas`: qué cambió, para mostrarlo al ofrecer la actualización.
   - `publicar`: marcado sube a Hostinger; desmarcado solo deja el artefacto.
3. El workflow corre `flutter analyze` y `flutter test`,
   compila la web, pone el hash de la CSP (`scripts/csp-web.js`), compila el
   APK firmado, revisa que quedó firmado con la llave de ControlApp (no con la
   de depuración) y corre `scripts/empaquetar-android.js`, que deja en
   `build/web/descargas/`:
   - `controlapp-<versionName>+<versionCode>.apk`, al que apunta `android.json`.
   - `controlapp.apk`, el mismo archivo con un nombre fijo para compartir el
     enlace de instalación.
   - `android.json` (tabla de abajo).
   - `.htaccess`: `no-cache` para `android.json` y `controlapp.apk` (si no, el
     CDN de Hostinger los guarda 7 días y nadie ve la versión nueva) y el tipo
     de archivo del APK.
4. Con `publicar`, sube todo `build/web` por FTP menos
   `descargas/android.json`, luego `android.json` (así nadie ve la versión
   nueva antes de que el APK esté) y comprueba que el sitio responde con el
   `versionCode` nuevo y `controlapp.apk` como APK (falla si no, p. ej. por
   un `HOSTINGER_FTP_DIR` equivocado). Los celulares con la app ven
   "Actualizar" la próxima vez que la abran o vuelvan a ella (consulta como
   mucho cada 30 min).
5. En la página del run, **Artifacts** →
   `controlapp-web-<versionName>+<versionCode>` (zip, se guarda 30 días). El
   resumen del run muestra versión, URL, sha256 y tamaño del APK.
6. Sin `publicar`: descomprimir y subir el **contenido** a la carpeta de la
   web en Hostinger (hPanel → Administrador de archivos), reemplazando lo que
   haya. Incluye archivos que empiezan con punto (`.htaccess`, también el de
   `descargas/`): que no se queden. Si se sube por partes,
   `descargas/android.json` va de último, para que nadie vea la versión nueva
   antes de que el APK esté.
7. Revisar:

   ```bash
   curl -s https://controlapp.controlsas.com.co/descargas/android.json
   curl -sI https://controlapp.controlsas.com.co/descargas/controlapp.apk
   ```

   El primero muestra la versión nueva; el segundo, `200`,
   `Content-Type: application/vnd.android.package-archive` y
   `Cache-Control: no-cache`.

Instalar por primera vez: abrir `https://controlapp.controlsas.com.co/descargas/controlapp.apk`
en Chrome del celular y permitir "instalar apps desconocidas" para Chrome.

`android.json`:

| Campo | Qué es |
|---|---|
| `versionCode` | Entero: el mayor entre el publicado + 1, el de `pubspec.yaml` y el número de la ejecución |
| `versionName` | El de antes del `+` |
| `url` | URL absoluta del APK con la versión en el nombre (`+` va como `%2B`) |
| `sha256` | Del APK, en hexadecimal, para comprobar la descarga |
| `tamanoBytes` | Tamaño del APK |
| `publicadaEn` | Fecha de compilación, ISO en UTC |
| `minimaVersionCode` | Entero; las versiones menores tienen que actualizar |
| `notas` | Texto libre (puede ser `""`) |

### Exigir una versión mínima

- **En la app**: correr el workflow con `minima_version_code` = N. Las apps
  con un `versionCode` menor que lean ese `android.json` (con señal) obligan a
  actualizar. No puede ser mayor que el `versionCode` que se publica (el
  script lo rechaza). Para cambiarla sin recompilar se puede editar a mano solo
  `minimaVersionCode` en `descargas/android.json` en Hostinger (no tiene
  caché, cuenta de una vez).
- **En el servidor**: `APP_ANDROID_VERSION_MINIMA` = N en el `.env` del VPS (ver
  "Versión mínima"): la API responde 426 a las versiones menores aunque no
  hayan leído `android.json`. Ponerla **después** de que el APK nuevo esté
  publicado y se pueda descargar; si no, las apps viejas quedan bloqueadas sin
  de dónde actualizar.

### Si el workflow falla

| Mensaje | Qué hacer |
|---|---|
| `Ya está publicado el versionCode N…` | Alguien publicó mientras corría: volver a correr el workflow |
| `Faltan los secretos …` | Cargarlos (pasos en el `LEEME.txt` de la llave; FTP en hPanel → Cuentas FTP) |
| `Hostinger no muestra la versión N…` | `HOSTINGER_FTP_DIR` no es la carpeta del `index.html` de la web, o el FTP no subió |
| `La llave no abre …` | Contraseña o alias mal copiados en los secretos |
| `El APK no quedó firmado con la llave de ControlApp` | `android/app/build.gradle.kts` no tomó `android/key.properties` |
| Aviso de `web/.htaccess` (hash del arranque) | El `build/web` ya va bien; correr `node scripts/csp-web.js` local y hacer commit de `web/.htaccess` |
| `HOSTINGER_FTP_DIR debe terminar en /` | Corregir el secreto |

Si falló la subida, correr el workflow otra vez (toma el siguiente
`versionCode`) o subir a mano el artefacto de ese run.

En la web, `/descargas/` no cae en `index.html`: si falta un archivo
responde 404 (`web/.htaccess`). El aviso "Descarga la app" del login
(`lib/widgets/aviso_descarga_app.dart`) lee `descargas/android.json`: no se
muestra si la APK no está publicada, muestra la versión y el tamaño, y revisa
otra vez al tocar "Descargar la app" (`test/aviso_descarga_app_test.dart`).

## App (Flutter, `controlapp_frontend/`)

Mismo código que la web; lo nativo va detrás de `kIsWeb` o de importaciones
condicionales (`*_io.dart` / `*_web.dart`), así que la web no cambia.

### Proyecto Android

- `applicationId`/namespace `co.com.controlsas.controlapp`, nombre
  "ControlApp", íconos desde `web/icons/control-*.png`
  (`dart run flutter_launcher_icons`, configuración en `pubspec.yaml`).
- Permisos: `INTERNET` (antes solo lo tenían debug/profile: la APK de release
  no tenía red), `ACCESS_NETWORK_STATE`, cámara, ubicación y
  `REQUEST_INSTALL_PACKAGES`, más el `FileProvider` de `ota_update`
  (`res/xml/filepaths.xml`).
- Firma: `android/key.properties` (no va a git; `storeFile` relativo a
  `android/app/`, `storeType=pkcs12`). Sin ese archivo el release se firma con
  la llave de depuración (solo desarrollo).
- `MainActivity.kt` expone el canal `controlapp/reloj`
  (`SystemClock.elapsedRealtime()`).

### Sesión y arranque sin señal

- Login y cambios de contraseña mandan `sesionApp: true`; el token y el
  `refreshToken` (siempre el último) van en `flutter_secure_storage` junto con
  perfil, rol, permisos y conjunto (`SessionService`).
- `lib/service/http/cliente_http_app.dart` se instala con `http.runWithClient`
  en `main.dart` (y en el proceso de WorkManager): toda petición nativa lleva
  `X-App-Version`/`X-App-Plataforma`, un 401 de una petición autenticada
  renueva una vez (`/auth/refresh-app`, 409 `RENOVACION_EN_CURSO` → 1 s y
  reintento) y se repite, la cabecera `Date` alimenta el reloj confiable y un
  426 `APP_DESACTUALIZADA` abre la pantalla de actualizar. El multipart de
  cierre repite él mismo tras renovar (`OperarioApi`).
- Arranque (`lib/service/arranque_sesion.dart`): `/auth/me` con 10 s; sin
  respuesta entra con el perfil guardado; solo un 401 tras intentar renovar
  borra la sesión. Cerrar sesión con pendientes avisa y no borra la cola.

### Cola sin señal

- `TareaSyncEngine` envía primero las asistencias (store
  `asistencias_pendientes`), luego los cierres y por último las mediciones de
  piscina (store `mediciones_pendientes`, ver "Mediciones sin señal" en
  `docs/piscinas.md`), cada grupo en orden de creación; una asistencia
  esperando reintento frena las siguientes (la salida no llega antes que la
  entrada).
- Antes de reenviar un cierre con intentos previos pregunta
  `GET /operario/operarios/:id/cierres/:clienteCierreId`; si ya entró, no
  sube las fotos otra vez.
- `sinConexion`, `horaDispositivoEnvio` y la hora estimada solo viajan desde
  la cola; en línea el servidor usa su hora.
- Errores (`lib/service/offline/error_classifier.dart`): red, 408, 429, 5xx →
  backoff (30 s, 2 min, 10 min, 1 h; al volver la señal o la app no se espera
  el backoff); 401 → renovar, si no sirve se pausa hasta el próximo login; 403
  por cambio de contraseña → pausa; 426 → pausa y pantalla de actualizar;
  demás 4xx → rechazo con el `message` del servidor. Lo rechazado queda en el
  teléfono hasta que el operario lo descarte (aviso en el panel del operario,
  en Mis actividades y en Marcar asistencia; hoja "Guardado en el teléfono"
  con las fotos y "Descartar").
- Cuándo envía: apenas se guarda algo, al volver la conexión, al volver la app
  a primer plano, con un temporizador al siguiente reintento y, con la app
  cerrada, WorkManager (`sincronizacion_fondo_io.dart`): un trabajo único con
  restricción de red + uno periódico de 15 min que se cancela con la cola
  vacía. Los envíos de la cola tienen 120 s de tiempo límite.
- sembast no aguanta dos procesos escribiendo: la app cierra la base al irse a
  segundo plano y la reabre al volver; con la app en primer plano (latido en
  SharedPreferences) el proceso de fondo no la abre, y tiene su propio
  candado.
- Si ya se sabe que no hay señal (`ConnectivityService.enLinea`), el cierre y
  la asistencia se guardan sin esperar el tiempo límite.

### Hora y fotos

- `lib/service/reloj_confiable.dart`: hora del servidor de la última
  respuesta + `elapsedRealtime` transcurrido; null si el celular se reinició.
  Se guarda al tomar la foto (`tomadaEnEstimada`), al cerrar (`horaEstimada`)
  y al escanear el QR (`registradaEnEstimada`).
- Galería en Android: `image_picker` (1920 px, calidad 82, JPG; solo fotos),
  hora/GPS del EXIF leídos del archivo, máximo 10 evidencias, `.jpg` después
  de recomprimir; las evidencias que solo traen bytes ya no se descartan.

### Datos sin señal

- Al abrir con señal (operario) se guardan Mis actividades (−14/+16 días) y
  el inventario de cada conjunto de ese rango, con `If-None-Match` (304 = la
  copia sigue). `CronogramaClaroPage` usa la misma caché de inventario.
- Si mide piscinas (`piscinas.medir`), también "Mis piscinas" y el
  formulario de medición de cada una (`PiscinasSinSenal`).
- "Iniciar" se deshabilita sin señal ("puedes cerrarla directamente"); las
  notificaciones no consultan sin señal.

### Actualización

- `lib/service/actualizacion_app_service.dart` lee `APP_DESCARGAS_URL`
  (dart-define; por defecto `.../descargas/android.json`) al abrir y al volver
  (máx. cada 30 min). Más nueva → aviso "Actualizar"; menor que
  `minimaVersionCode` o 426 → pantalla que obliga (`AvisoActualizacionApp`).
  Descarga con progreso, `ota_update` verifica el `sha256` y abre el
  instalador.
- Web desde Android: el login muestra "Descarga la app: funciona sin señal"
  con el enlace a `/descargas/controlapp.apk` y los pasos para permitir la
  instalación. `web/.htaccess` declara el tipo `.apk` y `no-cache` para
  `android.json`.

### Solo se ve en un celular real

No se compila la APK en el PC (no hay Android SDK): lo verifica el workflow.
En un celular hay que revisar: instalación y actualización encima (misma
firma), permiso "instalar apps desconocidas", que WorkManager envíe con la app
cerrada al volver la señal (y en celulares con ahorro de batería agresivo),
la galería con `image_picker` (que el EXIF llegue; el selector de fotos de
Android 13+ quita el GPS), el canal del reloj, la cámara y el QR sin señal, y
que el ícono se vea bien.

## Pruebas

Backend:

```bash
npx jest tests/unit/sesion-app-refresh.unit.test.ts tests/unit/cierre-sin-conexion.unit.test.ts tests/unit/asistencia-sin-senal.unit.test.ts tests/unit/app-version-minima.unit.test.ts tests/unit/cierre-tarea-idempotencia.unit.test.ts --runInBand
```

Publicación (`empaquetar-android.js` con un APK falso, sin Flutter), desde
`controlapp_frontend`:

```bash
node scripts/empaquetar-android.test.js
```

App (Flutter), desde `controlapp_frontend`:

```bash
flutter test test/sync_engine_sin_senal_test.dart test/reloj_confiable_test.dart test/actualizacion_app_test.dart test/arranque_sin_red_test.dart test/cliente_http_app_test.dart test/error_classifier_test.dart
```
