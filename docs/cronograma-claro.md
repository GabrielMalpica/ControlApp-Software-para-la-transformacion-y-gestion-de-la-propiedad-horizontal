# Cronograma claro (administrador y operario)

Rediseño de accesibilidad del cronograma pensado para administradores de
propiedad horizontal (muchos adultos mayores) y operarios. Plan y prototipo:
artifact "Cronograma Claro · ControlApp".

## Qué ve cada perfil

El cronograma claro es **solo para el administrador y el operario**. Gerente,
jefe de operaciones y supervisor siguen con la vista técnica de siempre
(`lib/pages/cronograma_page.dart`, `CronogramaPage`), y en `TareasPage` solo
el operario ve los estados en palabras. No unificar las dos vistas sin
preguntar.

Desde el 2026-11-17 `CronogramaPage` y el borrador tienen sus propias vistas
Mensual / Semanal / Diaria (ver `docs/cronograma-vistas.md`); la cuadrícula de
siempre sigue en Semanal → "Planeación".

Excepción pedida por el usuario (2026-10-10): la vista **Semanal** de
`CronogramaPage` usa las mismas tarjetas que la *Planeación* del
administrador (chulito / X / alerta según el estado, ícono de la categoría,
hora antes del nombre si no cabe, escala 30 min por defecto), la agenda del
día usa `ActividadCard` y una semana que cruza de mes carga el mes vecino.
Las correctivas siguen en rojo y con la etiqueta "Correctiva" en esa vista.

**Cronograma claro (`lib/pages/cronograma_claro_page.dart`,
`CronogramaClaroPage`)** abre en la última vista que usó la persona (por
defecto **Hoy**):

- **Hoy**: resumen que filtra (Programadas, Terminadas, Ahora, Pendientes, Con
  novedad), "Ahora mismo" por trabajador y la agenda por hora de inicio o por
  trabajador. En pantallas de 1100 px o más el detalle queda fijo a la derecha.
- **Semana**: *Por trabajador* (filas = personas, columnas = días), *Por
  horas* (un día con una columna por trabajador, o la semana de una persona si
  se elige su nombre) y *Planeación* (la cuadrícula de siempre: arrastrar
  correctivas, excluidas y actividades especiales). En celular: franja de días
  y el día agrupado por trabajador.
- **Mes**: *Resumen* por día (tocar un día abre Hoy), *Matriz detallada* (la
  matriz tipo foto) y *Horas por trabajador* (el informe).

La fecha, la búsqueda (ignora tildes) y "Filtrar por tipo y estado" son los
mismos en las tres vistas. El trabajador **no** se elige en la cabecera: el
botón compacto "Trabajador: Todos ▾" (`TrabajadorFiltro`) aparece al lado de
la opción en el momento en que se elige ("Ordenar: Por trabajador" en Hoy;
"Por trabajador" y "Por horas" en Semana; junto al día en celular). Su lista
siempre se abre debajo del botón (si no cabe, la página sube un poco). Si
queda un trabajador elegido al cambiar de opción, se ve en la barra
"Mostrando: … Quitar filtros".

**Operario**: el panel muestra la tarjeta **Hoy** (progreso y lo que toca) y
el acceso **Mis actividades** (`lib/pages/cronograma/mis_actividades_page.dart`):
progreso del día, Ahora / Después / Terminadas, aviso de días anteriores sin
cerrar, "Iniciar actividad" (opcional) y el **cierre guiado** de 3 pasos
(`cerrar_actividad_page.dart`). El historial completo sigue en `TareasPage`.

## Reglas

- **Estado en palabras** (`utils/cronograma/estado_visual.dart`): Pendiente,
  Le toca ahora (calculado), En curso (`EN_PROCESO`), Terminada, En revisión,
  No se hizo, Devuelta, Por reprogramar, Atrasada (hoy, horario vencido) y Sin
  cerrar (días anteriores). Siempre ícono + texto.
- **Categoría** (`categoria_visual.dart`): color guardado en `CategoriaTarea`
  (se oscurece solo al pintar si no contrasta 4,5:1 con blanco) e ícono
  (`CategoriaTarea.icono`, ver `categoria_iconos.dart`; si falta, se sugiere
  por el nombre). Las **actividades especiales** (tipo `CORRECTIVA`) son
  **moradas** (`#6D28D9`) con la etiqueta "Especial"; el catálogo avisa si una
  categoría usa un morado parecido.
- **Simultáneas** = la misma persona con actividades que se cruzan. Con todo
  el equipo, que varias personas trabajen en paralelo no se marca.
- **Compartida** = una sola tarea con varios operarios; se cuenta una vez y al
  cerrarla queda cerrada para todos (así lo hace el backend).
- **Progreso del operario** cuenta cerradas (terminadas + no se hizo + cierres
  guardados sin señal).
- **Filtro de trabajador**: con una persona elegida solo se ve su fila
  (Semana), su sección y su "Ahora mismo" (Hoy); sus actividades compartidas
  siguen diciendo "con …" en la tarjeta, pero las compañeras no salen como
  filas o secciones aparte.
- **Por horas sin tarjetas encimadas**: escala base 80 px por hora; si hay
  actividades muy seguidas, la escala sube sola (hasta 480 px por hora) para
  que la más corta mida al menos 40 px, y ninguna tarjeta pasa del inicio de
  la siguiente (`grilla_horas_view.dart`).
- **Un solo scroll**: nunca una tabla con scroll vertical propio dentro de
  una página que también se desplaza. Por trabajador y Por horas son slivers
  (`SemanaTrabajadorSliver`, `GrillaHorasSliver`) dentro del
  `CustomScrollView` de la página, con la fila de días/nombres fija
  (`SliverPersistentHeader`). Las herramientas (Planeación, Matriz) ocupan el
  resto de la pantalla y la página no se desplaza; sus barras de scroll van en
  los bordes visibles. El desplazamiento horizontal compartido entre
  encabezado y filas está en `widgets/cronograma/desplazamiento_enlazado.dart`.
- **Tamaño de letra** de la app (Normal / Grande / Muy grande) en la barra
  superior; se guarda en el dispositivo.

## Íconos de categoría

Las claves válidas viven en `contorlapp_backend/src/utils/categoriaIconos.ts`
y `controlapp_frontend/lib/utils/cronograma/categoria_iconos.dart`. Agregar
una clave exige agregarla en los dos (Flutter web necesita `IconData`
constantes para el tree-shaking de íconos).

## Backend

- `CategoriaTarea.icono` (migración `20261009000000_categoria_icono`).
- `adjuntarCategoriaCronograma` devuelve `categoriaIcono`.
- `GET /operario/operarios/:id/tareas?desde&hasta` (ISO 8601, opcionales)
  incluye compañeros, categoría y `finalizadaPorNombre`.
- `POST /operario/operarios/:id/tareas/:tareaId/iniciar` valida que la tarea
  sea del operario (403), que exista (404) y que esté ASIGNADA (409).

## Impresión (PDF y vista previa)

`CronogramaImpresionPage` imprime la semana o el mes de un operario o de
**todo el equipo**, con la cuadrícula por horas del administrador y la
estética de marca (logo, franja verde, íconos de categoría).

- **Todos los operarios**: portada con las categorías del período
  (actividades y horas), los puestos (plazas agrupadas por perfil) y los
  operarios (iniciales de color, puesto · plaza, íconos, horas); luego las
  hojas de cada uno.
- **Hoja** (A4 horizontal, una por operario y semana): encabezado con
  conjunto · semana · días, nombre, puesto · plaza y horas programadas; una
  columna por día (el domingo solo si tiene actividades) con tarjetas
  ubicadas por hora: ícono y color de la categoría, inicio – fin, lugar ·
  elemento, descripción y una casilla para marcar al terminar (sale marcada
  si ya se cerró y con X si no se hizo). Descanso rayado, espacios libres del
  horario ("Libre", para actividades especiales), días de otro mes rayados y
  festivos en rojo. Firmas en la última hoja de cada semana.
- **Horario de la hoja**: el de la plaza si tiene horario especial; en un
  festivo, solo si la plaza trabaja festivos; si no, el del conjunto. Las
  plazas salen de `GET /conjunto/conjuntos/:nit/necesidades`; si el rol no
  puede leerlas, el puesto es el cargo del operario y el horario el del
  conjunto.
- **Legible siempre**: una tarjeta mide al menos 15 pt. Si hay actividades
  muy seguidas, la semana se parte en varias hojas por franjas horarias
  ("Parte 1 de 2 · 07:00 a 12:15"), cortando donde ninguna actividad quede
  partida si se puede (si no, sale en las dos con "sigue").
- **Íconos en el PDF**: la fuente de íconos de Flutter es CFF y el paquete
  `pdf` no la lee; cada ícono se dibuja con Flutter como imagen
  (`_Iconos` en `cronograma_pdf.dart`). Un ícono de categoría nuevo no pide
  nada más aquí.
- **Vista previa = PDF**: `hoja_impresion.dart` calcula la geometría
  (`MedidasHoja`, `ColoresHoja`, `TextosHoja`) y la usan los dos; si se
  cambia el dibujo del PDF, se cambia igual `hoja_impresion_vista.dart`. La
  vista previa no crece con el tamaño de letra de la app y al tocar una hoja
  se abre en grande con zoom.
