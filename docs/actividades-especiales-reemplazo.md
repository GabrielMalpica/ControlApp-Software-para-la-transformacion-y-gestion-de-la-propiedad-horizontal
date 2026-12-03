# Actividades especiales (correctivas): ubicar y reemplazar

Aplica a gerente, jefe de operaciones y administrador (ruta `POST /gerente/tareas*` con
`tareas.crear` o `cronograma.correctivas_programar`). El administrador las ve como
"Actividad especial"; el resto, como "Correctiva". En la base siguen siendo `CORRECTIVA`.

## Flujo

1. **Más opciones → Creación actividad especial** (`CorrectivaSchedulerForm` en modo pendiente):
   - Operarios: solo quienes **ocupan hoy una plaza activa** del conjunto (`operariosParaAsignar`
     en `crear_tarea_page.dart`); la relación conjunto-operario conserva a quien ya rotó. Si el
     conjunto no tiene plazas ocupadas se ofrecen todos; al editar se conservan los de la tarea.
   - Máquinas: las de la empresa libres para prestar **y las propias del conjunto**
     (`GET /empresa/:nit/maquinaria/disponible?conjuntoId=`).
2. **Arrastrar** la tarjeta (o **Ubicar** + tocar) en la vista semanal (Planeación). Mientras se
   arrastra, la cuadrícula muestra (cálculo local, `utils/cronograma/impacto_especial.dart`):
   - dónde queda (la hora del punto donde se suelta; si se pasa del almuerzo o del cierre se
     corre para caber), con una etiqueta: libre, "Reemplaza N tareas de M personas" o qué lo impide;
   - en ámbar las tareas que se reemplazarían, **de todos los operarios de la actividad**
     (aunque la vista esté filtrada: "+N fuera del filtro"); en rojo las que lo impiden; el resto
     del día atenuado.
   Lo que ocupa a otro operario ya no impide ubicarla (antes cualquier tarea del día bloqueaba).
3. **Al soltar** se pide `POST /gerente/tareas/reemplazo/impacto` (no escribe nada). Libre y sin
   avisos → se guarda de una vez. Si no, `ImpactoEspecialDialog` muestra por persona qué tareas
   pierde, los **huecos** que le quedan (≥ 60 min = "hueco grande"), quien pierde una tarea
   compartida sin estar en la actividad, lo que lo impide y un **horario libre sugerido**
   ("Usar este horario"). Al confirmar se envían todas las ids a `POST /gerente/tareas/reemplazo`
   (`accionReemplazadas: CANCELAR`, motivo opcional de 3+ caracteres).

## Atajo: reemplazar una tarea puntual

En el detalle de una tarea publicada (hoja de detalle o panel de la vista Diaria) sale
**"Reemplazar con correctiva"** si la tarea no es correctiva, está `ASIGNADA` o `EN_PROCESO`,
tiene operarios, no ha terminado y el usuario puede programar correctivas
(`_puedeReemplazarConEspecial` en `cronograma_page.dart`).

- Abre el mismo `CorrectivaSchedulerForm` en modo pendiente con `reemplazaA`: aviso de qué tarea
  reemplaza; lugar, prioridad y supervisor precargados (editables); **duración y operarios fijos**
  (los de la tarea). Para otro horario u otros operarios se usa "Nueva correctiva" y se arrastra.
- Al guardar ("Guardar y reemplazar") se programa en el inicio de la tarea con
  `_programarActividadEspecial`: misma previsualización, `ImpactoEspecialDialog` y
  `POST /gerente/tareas/reemplazo`.
- Si se cancela la revisión o no se puede (otra correctiva, prioridad más alta, recurso ocupado...),
  la actividad queda en la agenda de Planeación para ubicarla en otro horario.

## Editar

- **Pendiente de la bandeja**: botón del lápiz → el mismo formulario precargado (`pendienteInicial`);
  al guardar reemplaza la tarjeta (mismo `localId`).
- **Ya programada**: detalle de la actividad → "Editar …" (`CorrectivaSchedulerForm` con
  `existingTask`): hora, duración, operarios, prioridad, lugar, observaciones. Al guardar se pide la
  previsualización con `tareaId` (no cuenta la propia tarea como choque ni en el límite semanal) y,
  si ahora pisa otras tareas, sale la misma revisión. `PATCH /gerente/tareas/:id` acepta
  `reemplazarIds` + `motivoReemplazo` y cancela esas preventivas en la misma transacción (antes de
  mover las reservas de la correctiva). Sin ellas responde `HAY_SOLAPE_CON_TAREAS_EXISTENTES`
  diciendo con qué tarea choca.
- Máquinas y herramientas de una programada se cambian desde la agenda de recursos; al editar, sus
  reservas se mueven con la tarea (si un recurso no queda libre se ofrece liberarlo).

## Reglas

| Caso | Resultado |
|---|---|
| Choca con preventivas `ASIGNADA`/`EN_PROCESO` de prioridad permitida (P1 → todas, P2 → P2/P3, P3 → P3) | Se reemplazan todas (quedan `NO_COMPLETADA`) |
| Choca con otra correctiva o con una preventiva de prioridad más alta | No se puede; se sugiere otro horario |
| Tarea compartida con alguien que no está en la actividad | Se cancela completa; se avisa su hueco |
| Festivo y no todas las plazas trabajan festivos | No se puede |
| Supera el límite semanal (sin contar las horas reemplazadas) | No se puede; dice quién y cuántas horas |
| Máquina o herramienta (por código) ocupada a esa hora | No se puede; la previsualización prueba la reserva en una transacción que se deshace (la de una tarea reemplazada se libera) |
| Fuera de la jornada del operario/conjunto | Aviso, se puede programar |
| Borradores (`borrador: true`) | No ocupan la agenda publicada |

Si la agenda cambia entre la revisión y el guardado, el backend responde
`REEMPLAZOS_NO_LIBERAN_ESPACIO` con `conflictosRestantes` y la app vuelve a revisar.

## Pruebas

- Backend: `npx jest tests/unit/correctiva-impacto.unit.test.ts --runInBand`
  (lógica pura `src/utils/impactoCorrectiva.ts`, previsualización y reemplazo).
- Frontend: `flutter test test/impacto_especial_test.dart`.
