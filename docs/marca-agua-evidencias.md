# Marca de agua de auditoría en las evidencias

Toda foto (JPG/PNG) que se sube al cerrar una tarea queda en Drive con una marca
de agua abajo a la derecha, al estilo de las apps de "cámara con fecha", pero
estampada por el backend. Los PDF no se tocan.

## Qué muestra

De arriba hacia abajo:

1. **Hora de la foto** (`5 oct 2026 5:41:22 p. m.`, hora de Colombia): la del
   botón "Tomar foto" de la app, o la del EXIF si se eligió de la galería.
2. **`Subida …`**: cuándo llegó al servidor. Aparece si la foto se subió más de
   10 minutos después de tomarla (fotos viejas de la galería) o si no se sabe
   cuándo se tomó (imagen pegada, foto de WhatsApp o sin EXIF): en ese caso no
   se inventa. Si el cierre vino de la cola sin señal de la app Android dice
   **`Enviada … (sin señal)`**, y la hora de la foto se corrige si el reloj del
   celular estaba mal (ver `docs/app-android-sin-conexion.md`).
3. Nombre del conjunto.
4. **Calle, barrio y ciudad donde se tomó la foto**, según su GPS
   (geocodificación inversa de OpenStreetMap). Si no hay GPS o el servicio no
   respondió a tiempo, la dirección registrada del conjunto.
5. `a N m del conjunto`, si hay GPS y el conjunto tiene ubicación configurada
   (la misma que usa la asistencia).

No se muestra quién la subió: el sistema ya registra quién cerró la tarea.

## Rendimiento (el cierre no se puede demorar)

- **La app reduce las fotos a 1920 px (JPG 82 %) al agregarlas**, no al
  cerrar: en web con el canvas del navegador (`OptimizadorImagen`,
  `lib/utils/pickers/optimizar_imagen_web.dart`), en la app nativa con
  `image_picker` (`maxWidth/maxHeight`). Una foto de cámara pasa de 3-6 MB a
  ~0,3-0,6 MB; con datos móviles esto era lo que más demoraba los cierres con
  varias evidencias (y podía pasar el límite de 30 s y caer a la cola sin
  conexión). También convierte PNG/WebP a JPG. Si el navegador no puede leer
  el archivo, se sube el original.
- **Drive**: los ids de las carpetas (conjunto y mes) quedan en caché 10 min en
  `drive_evidencias.ts`; antes cada foto hacía 2 búsquedas antes de subirse.
  Si la carpeta guardada ya no existe, se vuelve a buscar una vez.
- **Subidas en paralelo**: `subirEvidenciasConMarca` sube hasta 3 fotos a la
  vez y estampa las siguientes mientras tanto; si una falla, no empieza las
  que faltan. Con Drive simulado (búsqueda 250 ms, subida ~1,5 s por 3 MB):
  5 fotos pasan de ~11,7 s a ~3,7 s en el servidor, y a ~1,4 s con las fotos
  ya reducidas por la app.
- La cola sin conexión no vuelve a comprimir fotos de menos de 900 KB (en web
  esa compresión corre en Dart en el hilo principal y congela la pantalla).
- Cada foto de 12 MP tarda ~110–140 ms en estamparse (sin filtros de
  desenfoque, que eran lo más costoso).
- La dirección se pide **cuando se toma la foto**: la app llama en segundo
  plano a `GET /evidencias/direccion?lat=&lng=` y el backend la deja en caché.
  Al cerrar, el backend la encuentra lista; si no, espera como máximo 700 ms y
  sigue con la dirección del conjunto.
- En la app, si hay una ubicación de menos de 2 minutos se usa al instante; si
  no, se espera al GPS máximo 4 s después de tomar la foto. Al abrir el cierre
  se pide el permiso de ubicación (si nunca se había preguntado) y se deja una
  posición lista, para que el diálogo de permiso no aparezca en medio de la
  cámara. Si el permiso está negado, el cierre muestra un aviso naranja
  ("Sin permiso de ubicación…") con los pasos para activarlo
  (`AvisoUbicacionEvidencias`, `lib/widgets/ayuda_ubicacion.dart`).

## Cómo viaja

- Frontend: `EvidenciaCamara.tomarFoto()` (`lib/service/evidencia_camara_service.dart`)
  abre la cámara y adjunta `CapturaEvidencia` (hora de la toma + GPS) a la foto.
  En web la hora es la fecha del archivo que entrega la cámara, solo si es de
  los últimos 10 minutos (en un PC el mismo botón abre un selector de archivos).
  El GPS es de mejor esfuerzo: sin permiso o sin señal la foto se agrega igual.
  En web el navegador solo da la ubicación por HTTPS.
- La ubicación se lee con `UbicacionDispositivo` (`lib/service/ubicacion_service.dart`),
  no directo con geolocator: geolocator_web 4.1.x le pasa al navegador el
  tiempo límite en microsegundos (10 s → casi 3 horas) y su
  `requestPermission()` reporta cualquier falla como "negado para siempre".
- **Fotos de la galería** (`EvidenciaCamara.prepararDeGaleria`): antes de
  reducirlas (el navegador borra el EXIF al recomprimir) se lee del EXIF la
  hora de toma y, si viene, el GPS (`lib/utils/pickers/exif_captura.dart`). A
  las tomadas hace menos de 30 minutos que no traen GPS (lo normal: Android e
  iPhone lo quitan al entregar la foto a una página web) se les pone la
  ubicación actual del celular, igual que a las de "Tomar foto": el operario
  sigue en el sitio. Las más viejas solo llevan su hora de toma (la marca dice
  además cuándo se subió y usa la dirección del conjunto). Las de WhatsApp no
  traen EXIF: quedan como antes, solo con "Subida …".
- La cola sin conexión guarda la captura junto con la foto (`EvidenciaPendiente.captura`).
- Multipart: campo `evidenciasCaptura`, JSON con una entrada por archivo de
  `files`, en el mismo orden (`null` para adjuntos sin captura). Lo arman
  `adjuntarEvidencias` / `agregarCampoCapturas` (`lib/api/evidencias_multipart.dart`).
- Backend: `subirEvidenciasConMarca` (`src/utils/marca_agua_evidencia.ts`) en los
  cuatro flujos: cierre de operario, cierre de supervisor/gerente/jefe/
  administrador, veredicto del jefe con fotos y corregir cierre. Descarta horas
  del futuro (>10 min) o de hace más de 45 días. Si algo falla, la foto se sube
  sin marca y queda aviso en el log: el cierre nunca falla por la marca.

## Dirección (OpenStreetMap)

- `src/utils/direccion_gps.ts`: Nominatim, gratis y sin API key. Su política de
  uso exige máximo 1 consulta por segundo y un User-Agent que identifique la
  app: hay una fila con turnos (descarta consultas nuevas si hay más de 15
  esperando) y caché `geo:direccion:v1:<lat>,<lng>` (4 decimales ≈ 11 m, 30 días).
- Suele traer calle, barrio y ciudad; la placa (`# 39-37`) casi nunca, porque
  OpenStreetMap tiene pocos números de casa en Colombia.
- Variables opcionales: `NOMINATIM_URL` (otro servidor compatible, p. ej. uno
  propio o LocationIQ) y `NOMINATIM_EMAIL` (contacto que Nominatim recomienda
  enviar).

## Detalles técnicos

- El texto se dibuja como trazos vectoriales con `fontkit` y la fuente Roboto
  Bold, así no depende de que el servidor tenga fuentes instaladas. **La fuente
  va dentro del código**, en base64 (`src/utils/fuente_roboto_bold.ts`), y se
  compila a `dist/` con todo lo demás: no depende de qué carpetas copie el
  despliegue. Antes se leía de `contorlapp_backend/assets/fonts/Roboto-Bold.ttf`
  y del 9 al 14 de octubre de 2026 producción subió todas las evidencias sin
  marca (sin fecha ni dirección) porque el `Dockerfile` de la raíz copiaba
  `src`, `prisma` y `scripts`, pero no `assets` (log: `ENOENT ... Roboto-Bold.ttf`).
  El `.ttf` sigue en `assets/fonts` solo como origen: si se cambia, regenerar el
  módulo con `node scripts/generar-fuente-marca-agua.js` (desde
  `contorlapp_backend`). Al arrancar, `verificarFuenteMarcaAgua()` deja un
  error claro en el log si la fuente no carga.
- Fotos con nombre `TimePhoto_…` vienen de una app de "cámara con fecha" del
  celular, que pinta su propia fecha en la imagen: esas se ven fechadas aunque
  la marca del servidor haya fallado.
- Se respeta la orientación EXIF (la marca queda en la esquina como se ve la
  foto) y se conservan los demás metadatos EXIF.

## Pruebas

- Backend: `npx jest tests/unit/marca-agua-evidencia.unit.test.ts tests/unit/direccion-gps.unit.test.ts tests/unit/drive-carpetas-cache.unit.test.ts --runInBand`
- Frontend: `flutter test test/evidencia_captura_test.dart test/exif_captura_test.dart`
- Frontend, optimizador de fotos en un navegador real:
  `flutter test --platform chrome test/optimizar_imagen_web_test.dart`
