# Landing de inicio optimizada (SEO local + motores de IA)

Nueva versión de la página **Pruebas** (ID 2327), pensada para reemplazar la página de inicio actual.
Ya está aplicada en el WordPress local (`http://localhost:8080/pruebas/`).

| Archivo | Qué es |
|---|---|
| `landing-inicio.html` | Código completo del widget **HTML** de Elementor (estilos + contenido + schema + carrusel). Es lo que se pega en producción. |
| `respaldo-pruebas-elementor-data.json` | Respaldo del `_elementor_data` de la página antes del cambio (versión v6), por si hay que volver atrás. |
| `imagenes/controlito-saludo-uniforme-oscuro.png` | Controlito del inicio con el uniforme oscuro, sin fondo, 800 px de ancho. **Es la que se sube a Medios.** |
| `imagenes/controlito-saludo-uniforme-oscuro-alta.png` | La misma imagen sin fondo en alta resolución (1306 × 2237), para redes, impresos o editar. |

## Cómo pasarla a producción (Hostinger)

1. **Medios → Añadir nuevo** → sube `imagenes/controlito-saludo-uniforme-oscuro.png` sin cambiarle el nombre. Si la
   subes en octubre de 2026 queda en `.../wp-content/uploads/2026/10/controlito-saludo-uniforme-oscuro.png`, que es
   la dirección que ya trae la landing. Si la subes otro mes, copia la URL del archivo en Medios y reemplázala en el
   `<img class="cs-hero__mascota" ...>`. Mientras no exista, la landing muestra el Controlito anterior (no queda rota).
2. En `controlsas.com.co/wp-admin` → Páginas → **Pruebas** → *Editar con Elementor*.
3. Clic en el widget HTML → borra todo su contenido → pega el contenido completo de `landing-inicio.html` → **Actualizar**.
4. LiteSpeed Cache → *Purgar todo*.

**Junto con la landing hay que subir el plugin actualizado** `plugins-woocommerce/control-marketplace/` (versión
0.10.0, carpeta completa): es el que hace que el cliente ya no elija operario al agendar y agrega la asignación
interna (recuadro **Operario del servicio** en cada pedido y **Control SAS → Servicios por asignar**). La landing
ya dice "nuestro equipo asigna al operario"; sin el plugin nuevo, la ficha del servicio seguiría mostrando el
selector.

Todos los enlaces e imágenes usan la URL completa de producción (`https://controlsas.com.co/...`), WhatsApp va a
`https://wa.me/573212275000` (el mismo número y formato del sitio) y el mapa a la ficha de Google Maps: se pega tal
cual, sin cambiar enlaces uno a uno. Los 25 destinos internos se comprobaron el 2026-10-12 y responden 200 sin
redirecciones. En el WordPress local esos enlaces abren producción.

## AIOSEO (solo existe en producción)

En el editor de la página → pestaña de AIOSEO:

| Campo | Valor |
|---|---|
| Título SEO (60) | `Aseo, Mantenimiento e Insumos en Villavicencio \| Control SAS` |
| Meta descripción (154) | `Aseo, jardinería, piscinas, salvavidas y mantenimiento locativo en Villavicencio, Puerto López, Restrepo y Acacías. Venta de insumos de aseo. ¡Cotiza hoy!` |
| Frase clave principal | `aseo en Villavicencio` |
| Frases adicionales | `insumos de aseo Villavicencio`, `mantenimiento locativo Villavicencio`, `aseo Puerto López`, `aseo Restrepo Meta`, `aseo Acacías`, `mantenimiento de piscinas Villavicencio`, `salvavidas para piscinas` |
| Título para redes (OG) | `Control S.A.S. — Aseo, mantenimiento e insumos en Villavicencio` |
| Descripción para redes | `Empresa de aseo, mantenimiento e insumos de limpieza en Villavicencio y el Meta: conjuntos, empresas y hogares. Precios en línea y atención por WhatsApp.` |
| Imagen para redes | `2025/07/Imagen-de-WhatsApp-2025-02-25-a-las-11.25.18_d0c2e183.jpg` (foto real de aseo) |
| Schema de AIOSEO para la página | *Ninguno* / Página web normal: el schema del negocio, los servicios y las FAQ ya va dentro del widget. No agregues otro FAQPage ni LocalBusiness desde AIOSEO para no duplicarlos. |

**Importante:** si no se llena la meta descripción, AIOSEO la arma con el texto de la página y vuelve a salir CSS
(es lo que pasaba antes: la descripción y el `llms.txt` decían "Vista previa del rediseño /* ====").

### Ajustes generales de AIOSEO que conviene corregir

- *Ajustes de búsqueda → Gráfico de conocimiento / Redes sociales*: los perfiles están mal escritos
  (`https://facebook.com/Control SAS`, `https://x.com/Control SAS`…). Reemplázalos por los reales:
  - Facebook: `https://www.facebook.com/p/Control-limpieza-100086427751407/`
  - Instagram: `https://www.instagram.com/controllimpieza`
  - TikTok: `https://www.tiktok.com/@controllimpieza`
  - YouTube: `https://www.youtube.com/channel/UCWJK9qDq_1Ja626aYeC0tMA`
  - Borra X y Pinterest si no existen esas cuentas.
- La descripción de la organización dice "villavicenio" (sin la c).

## Convertirla en la página de inicio

1. Renombra la página de "Pruebas" a **Inicio** (el nombre sale en las migas de pan y en algunos títulos).
2. *Ajustes → Lectura → Tu página de inicio muestra → Una página estática → Portada:* la nueva página.
   WordPress redirige solo `/pruebas/` a `/`.
3. La página de inicio vieja (ID 10, "Inicio"): pásala a **borrador** (o márcala *noindex* en AIOSEO). Si queda
   publicada, compite con la nueva por las mismas búsquedas ("aseo en Villavicencio").
4. LiteSpeed → *Purgar todo*.
5. Google Search Console → *Inspección de URL* de `https://controlsas.com.co/` → *Solicitar indexación*.
6. Revisa el schema en <https://search.google.com/test/rich-results> y <https://validator.schema.org/>.

## Perfil de Empresa de Google (lo que más pesa en búsquedas locales)

- Nombre, dirección y teléfono idénticos a la web: **Control S.A.S.**, Calle 2A # 30-15, barrio La Coralina,
  Villavicencio, Meta · +57 321 227 5000.
- Categoría principal: *Servicio de limpieza* (o *Empresa de limpieza*); secundarias: *Servicio de jardinería*,
  *Servicio de mantenimiento de piscinas*, *Proveedor de productos de limpieza*, *Servicio de mantenimiento*.
- Zonas de servicio: Villavicencio, Puerto López, Restrepo, Acacías.
- Sitio web: `https://controlsas.com.co/` · Servicios: los mismos de la landing, con precio cuando lo haya.
- Sube las mismas fotos reales del carrusel y pide reseñas a clientes (las reseñas con la ciudad y el servicio
  mencionados ayudan mucho).

## Qué cambió frente a la versión anterior (v6)

- **Ancho completo:** las franjas verdes y blancas van de borde a borde. El propio CSS del widget anula, solo en
  esta página, el contenedor "en caja" de Elementor (1290 px), el límite de 1290 px que Blocksy pone al `<article>`
  en producción (en local no existe), el espacio vertical del tema (60 px arriba y abajo) y el título automático
  de la página; no hay que cambiar ningún ajuste de Elementor en producción. El contenido
  queda centrado a 1280 px (`--cs-ancho-contenido`).
- Se quitaron `<!DOCTYPE>`, `<html>`, `<head>`, `<title>` y `<body>` que estaban dentro del widget (HTML inválido
  dentro de la página y origen de la meta descripción con CSS).
- H1 con la palabra clave: "Aseo, mantenimiento e insumos en Villavicencio, bajo control."; H2 de cada sección
  con términos de búsqueda reales.
- Nuevas secciones: **Empieza aquí** con tres caminos (comprar insumos → `/productos/`, agendar un servicio →
  `/servicios/`, ¿quieres ser aliado? → `/registro-conjunto/`, el formulario del plugin de Conjuntos, más un enlace
  a `/trabaja-con-nosotros/` para operarios), **cobertura por municipio** con ficha de la empresa (dirección,
  teléfono, horario, mapa), y **blog** (4 guías enlazadas).
- Nuevos servicios visibles: **salvavidas** y **mantenimiento locativo**. Las tarjetas de aseo, piscina y jardinería
  ya no apuntan a `#`.
- La galería "Así dejamos cada espacio" ahora es un **carrusel** con 6 fotos reales (aseo, jardinería, piscinas,
  salvavidas, mantenimiento locativo, instalaciones), cada una con su descripción al lado. Avanza solo cada 6,5 s,
  se pausa con el mouse o el foco, tiene botón de pausa (accesibilidad), flechas, puntos, pestañas por servicio,
  teclado y deslizamiento en el celular. Con "reducir movimiento" activado no avanza solo.
- Se eliminaron los textos de relleno: "(Contenido de ejemplo…)", "XXX+" y "+15 años" (el sitio dice desde 2018).
- FAQ ampliadas a 15 (incluye cómo registrar un conjunto) y el JSON-LD repite exactamente el texto visible (antes
  había una pregunta solo en el schema).
- Schema `@graph`: negocio local (dirección, coordenadas, horario, zonas, redes), 7 servicios con precios de
  referencia, ciudades atendidas y FAQPage.
- La mascota del hero carga con prioridad y sin lazy-load (`fetchpriority="high"`, `data-no-lazy`) y se usan las
  versiones de 768 px de las imágenes en lugar de las de 2048 px.

## Datos para confirmar antes de publicar

- **Tiempo mínimo del aseo:** la ficha del producto dice "mínimo 7 h 20 min" pero vende jornadas de 4 h. La landing
  habla de jornadas de 4, 6 u 8 horas; corrige la ficha del producto para que no se contradigan.
- **Salvavidas:** "turnos en fines de semana y festivos" y la mención de la Ley 1209 de 2008.
- **"+30 servicios con precio publicado"** (hoy la tienda tiene 33).
- **Cancelación sin costo con 24 h de anticipación** (venía de la versión anterior).
- Se quitó la pregunta "¿El personal está afiliado a seguridad social?" que estaba solo en el schema: con
  operarios independientes del marketplace no es seguro que aplique a todos. Si es cierto, se puede volver a poner
  como pregunta visible.

## Siguientes pasos de contenido (opcional)

- Una página propia de **salvavidas para piscinas** (hoy no existe y la búsqueda tiene intención clara).
- Páginas por municipio (p. ej. "Aseo y mantenimiento en Acacías") **solo** si tienen contenido propio de verdad
  (clientes, fotos, precios de desplazamiento); copias con el nombre cambiado perjudican.
- Texto introductorio en `/productos/` y en las categorías de insumos (hoy son solo cuadrícula de productos).
- Volver a subir las fotos del carrusel con nombres descriptivos (`aseo-conjunto-residencial-villavicencio.jpg`)
  en lugar de `Imagen-de-WhatsApp-…`.
- El pie de página del tema dice "©2025" y usa H2/H3 para textos del pie; conviene año dinámico y párrafos.
