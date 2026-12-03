# Vistas Mensual, Semanal y Diaria del cronograma (borrador y definitivo)

Rediseño pedido el 2026-11-17 a partir de tres maquetas (vista mensual de
Bosques de Morelia, semanal del 16 al 22 de noviembre y diaria del martes 17).
Aplica a las dos páginas del equipo que planea:

- **Definitivo** (`lib/pages/cronograma_page.dart`, `CronogramaPage`):
  gerente, jefe de operaciones y supervisor.
- **Borrador** (`lib/pages/cronograma_preventivas_borrador_page.dart`).

El cronograma claro del administrador y del operario
(`CronogramaClaroPage`, ver `docs/cronograma-claro.md`) no cambió.

## Archivos

- Lógica pura: `lib/utils/cronograma/vistas_cronograma.dart` (operarios con
  color e iniciales, matriz mensual, resumen semanal, columnas del día).
- Piezas visuales: `lib/widgets/cronograma/vistas/vista_ui.dart` (paleta por
  operario, indicadores, segmentos, selector de período, pastillas).
- Vistas: `vista_mensual.dart`, `vista_semanal.dart`, `vista_diaria.dart` en
  la misma carpeta. Las dos páginas las usan igual; cada página decide las
  acciones sobre una tarea (`AccionTareaVista`).

## Encabezado y barra

- Encabezado verde: "Cronograma mensual / semanal / diario" (+ insignia
  BORRADOR), subtítulo "Conjunto · NIT" (`conjuntoNombre` lo pasan el panel
  del gerente y la página de preventivas; si no llega se usa el de las tareas
  o solo el NIT) y el selector de período (mes, semana o día). En pantallas
  de menos de 1000 px el período baja encima de la barra.
- "Imprimir" (definitivo, permiso `cronograma.imprimir`) abre
  `CronogramaImpresionPage`.
- Barra: Mensual | Semanal | Diaria | Informe. Mensual agrega "Agrupar por
  Ubicación | Operario" y "Excluidas: N"; Semanal agrega "Por operario |
  Planeación". "Filtros" abre los mismos filtros de siempre.
- En pantallas de menos de 700 px la barra (y los avisos del borrador) se
  desplaza con el contenido para dejarle espacio a la tabla.

## Mensual

- Indicadores: tareas del mes (actividades y ubicaciones); días pasados aún
  sin cerrar (definitivo) o excluidas que no cupieron (borrador, al tocarlo
  las muestra); promedio de tareas en domingos y festivos y quién trabaja
  esos días; rango de tareas por día hábil y los festivos del mes.
- Carga por operario: tareas, días y promedio por día; tocar un nombre
  resalta sus tareas en la tabla.
- Tabla: filas por ubicación (o por operario) y una por actividad
  (elemento + descripción); en cada día las iniciales del responsable en su
  color (agrupando por operario, la hora de inicio). Verde = ejecutada, rojo
  = no ejecutada, gris rayado = excluida, punto naranja = fecha pasada sin
  cerrar, "+n" = más operarios o tareas ese día. Domingo beige, festivo rosa,
  hoy en verde. Columna "Días" y fila "Total tareas del día".
- Tocar un día abre la Diaria; tocar una celda abre el detalle de la tarea.
  El encabezado de días queda fijo y, si no cabe, la tabla se mueve de lado
  con las flechas (`DesplazamientoEnlazado`).

## Semanal

- "Por operario" (nuevo, por defecto): indicadores (tareas, horas
  programadas, día más cargado, carga más baja en día hábil) y una fila por
  operario con una columna por día: "8 tareas · 7h 30m", barra contra el día
  más cargado de la semana (naranja si es menos del 60 %) y la lista
  "07:00 Kiosko · Baños". Tocar un día abre la Diaria.
- "Planeación": la cuadrícula por horas de antes (arrastrar correctivas,
  excluidas y especiales en el definitivo; mover tareas y ubicar excluidas en
  el borrador), con "Enfocar día" y la escala.
- Al entrar desde Mensual se abre la semana de hoy (si hoy es del mes) o la
  primera semana con al menos 4 días del mes.
- Con un día enfocado en Planeación las flechas avanzan de a un día; al
  llegar al borde del mes sueltan el día y pasan a la semana vecina (antes se
  quedaban quietas).

## Diaria

- Una columna por operario con sus tareas por hora; "Sin turno hoy" si no
  tiene; franja "Sin tareas 12:00–13:00" en el descanso del conjunto; línea
  roja de la hora actual. Si hay tareas muy cortas la escala sube sola (110 a
  200 px por hora).
- Pantalla ancha (≥ 1150 px): panel con el detalle de la tarea elegida y sus
  acciones, el avance del día y la ocupación por operario. En pantallas
  angostas, tocar una tarea abre la hoja de detalle de siempre.
- Acciones del definitivo: Cerrar tarea, Reprogramar (solo correctivas, con
  el formulario de siempre) y Corregir cierre. Del borrador: Cambiar
  responsable, Reprogramar (elegir día y hora; mismo guardado que el
  arrastre, el backend valida horario y disponibilidad) y Eliminar.
- En el borrador el día no sale del mes; en el definitivo cambiar de mes
  carga el mes nuevo.

## Lo de siempre, a la mano

Nada de lo que se podía antes se quitó; además quedó visible fuera de
Planeación:

- **Excluidas**: en Mensual, "Excluidas: N" las muestra como filas; en
  Semanal y Diaria sale el bloque "Excluidas de esta semana / de este día"
  (tocar una abre su detalle: en el definitivo "Programar desplazando tareas"
  y "Cambiar operario"; en el borrador "Encontrar hueco", "Dividir en
  minutos", "Cambiar operario" y "Descartar"). "Ubicarlas arrastrando" abre
  Planeación con la agenda en las excluidas del mes.
- **Correctivas / actividades especiales (definitivo)**: botón "Nueva
  correctiva" en la barra de todas las vistas (permiso para programarlas);
  al guardarla se abre Planeación con la agenda, donde queda para
  arrastrarla o "Ubicar". Si queda alguna sin ubicar, la barra muestra
  "N por ubicar". Reprogramar una correctiva publicada: desde su detalle
  (Diaria u hoja de detalle) o arrastrándola en Planeación.
- **Reemplazar una tarea puntual**: en el detalle de una tarea publicada,
  "Reemplazar con correctiva" crea la correctiva con el mismo horario y
  operarios y la programa en su lugar (ver
  `docs/actividades-especiales-reemplazo.md`).
- **Planeación** conserva todo lo de antes: filtros y resumen de horas a la
  izquierda, agenda/excluidas a la derecha, arrastrar, enfocar día y escala.

## Pruebas

`flutter test test/vistas_cronograma_test.dart` (lógica y widgets de las tres
vistas).
