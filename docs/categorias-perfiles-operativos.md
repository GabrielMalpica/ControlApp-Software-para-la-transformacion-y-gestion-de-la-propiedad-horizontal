# Categorías, perfiles operativos y asignación por capacidades

Resumen de cómo el generador del cronograma borrador usa categorías de tarea y perfiles.

## Dos prioridades independientes

| Prioridad | Dónde vive | Qué decide |
|---|---|---|
| **De selección** | `DefinicionTareaPreventiva.prioridad` (1 alta · 2 media · 3 baja) | Qué tareas entran primero al mes. No cambió. |
| **De programación** | `CategoriaTarea.ordenProgramacion` + `DefinicionTareaPreventiva.ordenEnCategoria` | En qué orden se ejecutan dentro del día. Nunca cambia qué tareas se seleccionan. |

## Modelo

- `CategoriaTarea` (por empresa): nombre, `ordenProgramacion` (1 = primero), color, palabras clave (para sugerir), `activa`.
- `PerfilOperativo` (por empresa): nombre, roles, `activo` y sus categorías permitidas (`PerfilOperativoCategoria`). **Es la única fuente de verdad de las capacidades**: nunca se infieren por el nombre del cargo.
- `ConjuntoNecesidadOperario.perfilId`: cada plaza usa un perfil del catálogo (se conserva `roles`, sincronizado con el perfil).
- `DefinicionTareaPreventiva.categoriaId` / `ordenEnCategoria`; la `Tarea` guarda una copia (snapshot) más `reasignadaAutomaticamente` y `necesidadPrevistaId`.

Administración: **Atajos → Categorías y perfiles** (categorías arrastrables; perfiles con sus categorías).

## Algoritmo del generador (`generarBorradorMensual`)

1. **Selección y colocación con el responsable**: sin cambios (cola P1/P2/P3, fecha objetivo, rescate mensual, reemplazos).
2. **Rescate por capacidades** (`rescatarExcluidasPorCapacidad`): para cada excluida de esa corrida por falta de cupo (`SIN_HUECO`, `SIN_CANDIDATAS`, `SIN_CAPACIDAD_P1`, `NECESIDAD_SIN_OPERARIO`, `REEMPLAZO_PRIORIDAD`) se buscan otras plazas del conjunto, ocupadas, con perfil activo que tenga la categoría. Se prueba con el mismo rescate mensual que usa el responsable (fecha objetivo → días cercanos/menos cargados) respetando horario de la plaza, festivos, descanso compensatorio, disponibilidad, solapes, tope semanal y la regla de no repetir. Gana la opción más cercana a la fecha, con menos fragmentos y menos carga (luego orden e id de la plaza). Solo puede **reducir** las excluidas.
   - No aplica a: cuadrillas (varios responsables), tareas de varios días, definiciones sin categoría activa, ni a FESTIVO_OMITIDO / DESCANSO_COMPENSATORIO (reglas de negocio).
   - Sin capacidades configuradas en ningún perfil, el generador se comporta como antes.
3. **Orden del día** (`reordenarBorradorGeneradoPorCategoria`, solo modo RESET): por día y por grupo de operarios que comparten tareas, reempaca desde la apertura por **categoría → orden interno → prioridad de selección → definición → horario previo → id** (orden total, determinista). Sin categoría = al final. Los bloques de una misma ocurrencia partidos por el almuerzo el mismo día quedan fijos. Si el orden estricto no cabe en bloques contiguos (días muy saturados), se conserva el horario válido previo y se informa en el evento `ORDEN_CATEGORIAS_APLICADO`.

La zona (`ConfiguracionZonaCronograma`) **ya no ordena**: solo se conserva su color.

## Validaciones de preventivas

- `categoriaId` debe ser de la empresa y estar activa (al cambiarla).
- Si la plaza (o la plaza que ocupa el operario directo) tiene un perfil con categorías configuradas y no incluye la categoría → 400. Un perfil sin categorías configuradas no bloquea.
- Asignación en lote: las incompatibles se omiten y se reportan.

## Migración `20261007000000_categorias_perfiles_operativos`

Aditiva, sin borrar datos: crea las 3 tablas, columnas nuevas opcionales, siembra 7 categorías por empresa, un perfil por combinación de roles de las plazas existentes y las enlaza. Los perfiles quedan **sin categorías** (se configuran a mano). Rollback: `docs/rollback-categorias-perfiles.sql`.

## Pruebas

- Unitarias: `orden-programacion`, `capacidad-candidatos`, `sugerencia-categoria`, `scheduler-reasignacion-capacidad`.
- Contra PostgreSQL real (se omite sin variable): `TEST_DATABASE_URL=postgresql://.../<base_con_test> npx jest tests/integration/catalogo-operativo.db.test.ts --runInBand`. Solo corre contra bases cuyo nombre contenga "test".

## Migrar preventivas de operarios directos a plazas

Las preventivas antiguas asignan operarios directos. El motor ya reasigna con ellas (resuelve la plaza del operario), pero **requiere que el operario ocupe una plaza** con perfil; sin plazas no hay reasignación. Para unificar:

```
cd contorlapp_backend
npm run vincular-preventivas-plazas                      # simulación (no escribe)
npm run vincular-preventivas-plazas -- --apply           # aplica
npm run vincular-preventivas-plazas -- --conjunto <nit>  # un solo conjunto
```

1. Crea una plaza por cada operario del conjunto que no tenga (roles = sus funciones; perfil del catálogo; horario general, sin horario especial).
2. Vincula cada preventiva activa a las plazas de sus operarios (los operarios directos se conservan como respaldo).

Es idempotente, no toca tareas ya generadas y solo vincula una preventiva si todos sus operarios tienen plaza (las demás se reportan con motivo). Contra una base no local exige `--permitir-remoto`. Verificado: la generación queda idéntica antes y después de migrar.

## Cambio de titular de una plaza (rotación de personal)

Las actividades guardan quién las hace (`Tarea.operarios`) y la plaza de donde salieron (`Tarea.necesidades`). Cuando cambia quien ocupa una plaza, las actividades **pendientes** pasan al nuevo titular, en el cronograma publicado y en el borrador (`src/services/PlazaTitularSync.ts`, en la misma transacción del cambio):

- Solo se tocan actividades `ASIGNADA` o `PENDIENTE_REPROGRAMACION` que empiezan de ahora en adelante. Lo ya trabajado, en curso o vencido conserva a su responsable (es historia).
- **Reemplazar** (botón en la plaza ocupada, `POST .../necesidades/:id/operario` con `reemplazar: true`): sale el anterior y entra el nuevo en un paso.
- **Liberar**: las actividades dejan de estar a nombre de quien se va; las que no tenían a nadie más quedan sin operario hasta que se asigne a alguien, y **Asignar** se las entrega.
- **Mover a alguien de plaza** (Cambiar vacante, o asignar a quien ya ocupaba otra): la plaza que deja pierde sus actividades pendientes y la nueva se las da.
- Actividades compartidas entre varias plazas: solo cambia el puesto de la plaza que cambió. Si a una actividad se le asignó a mano otra persona (excepción), se respeta.
- Las excluidas pendientes del borrador cambian igual su operario sugerido.
- Cada actividad cambiada queda en auditoría (`REASIGNAR_OPERARIO`, motivo `CAMBIO_TITULAR_PLAZA`). La respuesta trae `cronograma: { tareasActualizadas, tareasSinOperario, excluidasActualizadas }` y la tarjeta de plazas lo muestra.
- Trasladar a un operario a otro conjunto libera sus plazas con la misma regla.

## Orden recomendado para ponerlo en marcha (por entorno)

Todos son simulación por defecto (`-- --apply` para aplicar; contra una base remota exigen `--permitir-remoto`) e idempotentes:

1. `npm run vincular-preventivas-plazas` — plazas + vínculo de las preventivas de operarios directos. Al final lista "A REVISAR": preventivas cuyas plazas no coinciden con sus operarios directos (p. ej. una cuadrilla de 3 a la que se le eligió un solo cargo al editar). No las modifica.
2. `npm run categorizar-preventivas` — categoría a las que no tienen (no pisa las existentes; poda y guadaña van en Jardinería; lo no reconocido queda sin categoría y se lista).
3. `npm run configurar-capacidades-perfiles` — capacidades de los perfiles que aún no tienen ninguna.
4. **Regenerar el borrador** de los meses abiertos (RESET): las tareas ya generadas conservan los operarios y categorías de cuando se generaron.
