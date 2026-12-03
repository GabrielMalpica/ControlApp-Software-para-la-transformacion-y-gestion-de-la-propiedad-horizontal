# Agenda de recursos (maquinaria y herramientas)

Capa de planificación sobre el inventario existente. **No crea activos**: las unidades siguen siendo `Maquinaria` y `HerramientaItem`, y los tipos `TipoMaquinariaCatalogo` y `Herramienta`.

## Conceptos

| Concepto | Dónde vive | Notas |
|---|---|---|
| Tipo de recurso | `TipoMaquinariaCatalogo` / `Herramienta` | catálogo de la empresa (admite tipos propios) |
| Unidad física | `Maquinaria` / `HerramientaItem` | identificada por `codigoInterno` |
| Propietario | `propietarioTipo` + `conjuntoPropietarioId` | EMPRESA o CONJUNTO |
| Estado de la unidad | `estado` (inventario) | solo `OPERATIVA` + `APROBADA` + no retirada es reservable |
| **Necesidad** | `NecesidadRecursoTarea` | qué tipo y cuántas pide una tarea publicada; `obligatorio` |
| **Reserva** | `ReservaRecurso` | qué unidad, cuándo y dónde; tipos `TAREA`, `PRESTAMO`, `MANTENIMIENTO` |

Disponible, en uso, en traslado, prestado y mantenimiento **se derivan** de las reservas y del estado de la unidad; no se guardan.

## Ciclo de vida

1. **Preventiva**: declara la necesidad en `maquinariaPlanJson` (`{tipoCatalogoId, cantidad, obligatorio}`; el formato antiguo `{tipo}` se sigue leyendo) y `herramientasPlanJson` (`{herramientaId, cantidad, obligatorio}`).
2. **Borrador**: copia el plan a la tarea. **No reserva nada.** Muestra el aviso "recursos insuficientes proyectados" (`GET /recursos/conjuntos/:nit/capacidad-borrador`).
3. **Publicar**: crea las `NecesidadRecursoTarea`, en la misma transacción. Tampoco reserva.
4. **Asignar (manual)**: desde el Centro de recursos o la vista del conjunto. El orden de los candidatos es:
   1. del conjunto;
   2. ya prestada al conjunto (custodia);
   3. de la empresa.

   Dentro de cada grupo van primero las que ya estarán en el conjunto y luego las menos usadas. Las no disponibles se muestran con su motivo y no se pueden elegir.
5. **Cambios de la tarea**:
   - **Fechas o conjunto**: las reservas se mueven. Si una unidad no está libre se responde **409 `RECURSO_OCUPADO`** y la tarea no se mueve, salvo que el usuario envíe `liberarRecursosOcupados: true`, en cuyo caso esas reservas quedan CANCELADAS con su motivo.
   - **Estado**: un trigger de BD (`Tarea_reserva_recurso_estado`) finaliza las reservas al cerrar la tarea (COMPLETADA, PENDIENTE_APROBACION, APROBADA, RECHAZADA) y las cancela con NO_COMPLETADA o PENDIENTE_REPROGRAMACION.
   - **Borrado**: el trigger `Tarea_reserva_recurso_borrado` cancela las reservas. La FK `SET NULL` y los snapshots conservan el histórico.
6. Las reservas **nunca se borran**: quedan RESERVADA, FINALIZADA o CANCELADA.

## Ventanas (regla híbrida)

- **Recurso del conjunto**, propio o en custodia: se bloquea solo en las horas de la tarea.
- **Recurso de la empresa**: sale el día de entrega anterior y vuelve el día de recogida siguiente, saltando festivos. Los días son `Empresa.diasEntregaRecursos`, por defecto lunes, miércoles y sábado.
- Si no hay días configurados, la empresa trabaja "por horas" y cada uso se bloquea con `margenTrasladoMinutos` antes y después.

## Garantía contra doble reserva

Restricciones de exclusión de PostgreSQL (`btree_gist`), en la migración `20261008000000_agenda_recursos`:

1. `*_uso_excl`: la misma unidad no puede tener usos solapados en ningún conjunto (no aplica a PRESTAMO).
2. `*_ubicacion_excl`: la misma unidad no puede estar en conjuntos distintos con ventanas físicas que se crucen.

El servicio valida antes de escribir (para dar un mensaje claro) y bloquea la necesidad y la unidad con `FOR UPDATE`. Si dos personas reservan al mismo tiempo, la BD rechaza a la segunda y responde 409. Prisma no modela estas restricciones; `prisma migrate diff` no propone quitarlas.

## API (`/recursos`)

| Método | Ruta | Uso |
|---|---|---|
| GET | `/empresas/:nit/agenda?desde&hasta&q&clase&conjuntoId&estado&propietario&soloConReservas` | agenda por unidad (búsqueda "Pulidora", "PUL-02"…) |
| GET | `/empresas/:nit/necesidades?desde&hasta&conjuntoId&clase&cobertura&soloObligatorias&q` | necesidades y su cobertura |
| GET | `/empresas/:nit/necesidades/:id/candidatos` | unidades ordenadas, con motivo si no sirven |
| POST | `/empresas/:nit/reservas` `{necesidadId, unidades[], aplicarAGrupo}` | reservar |
| POST | `/empresas/:nit/reservas/:id/cancelar` `{motivo}` | liberar |
| POST | `/empresas/:nit/reservas/:id/reemplazar` `{unidadId}` | cambiar la unidad |
| POST | `/empresas/:nit/mantenimientos` | bloqueo de mantenimiento programado |
| GET | `/empresas/:nit/alertas` | necesidades sin cubrir, unidad no operativa, reservas heredadas |
| GET | `/empresas/:nit/unidades/:clase/:id/historial` | dónde estuvo, cuándo, para qué tarea y quién la usó |
| GET / PATCH | `/empresas/:nit/configuracion` | días de entrega y margen (PATCH: gerente o jefe de operaciones) |
| GET | `/conjuntos/:nit/semana?desde&dias` | vista del conjunto |

Las fechas `YYYY-MM-DD` se interpretan como **día local**, no como UTC.

## Inventario

- "Prestar a conjunto" crea una reserva PRESTAMO: la unidad queda en el conjunto, ese conjunto la puede usar y los demás no la pueden reservar. "Registrar devolución" la cierra.
- Cambiar una unidad a un estado no operativo devuelve las reservas futuras afectadas; se muestran como alerta para cambiar la unidad.
- Una unidad con reservas en el histórico no se puede eliminar; se retira cambiando su estado.

## Migración de datos existentes

```
npm --prefix contorlapp_backend run migrar-agenda-recursos               # simulación
npm --prefix contorlapp_backend run migrar-agenda-recursos -- --apply    # aplica
```

El script es idempotente y no borra las filas `Uso*`. Hace lo siguiente:
1. Crea las necesidades de las tareas publicadas.
2. Convierte los préstamos vigentes en reservas PRESTAMO.
3. Convierte `UsoMaquinaria` en reservas para **cada** tarea del grupo.
4. Reporta las reservas de herramientas por cantidad (sin unidad física) para asignarlas en la agenda.
5. Reporta, sin forzarlos, los choques entre datos heredados.

## Limitaciones conocidas

- Los endpoints antiguos de préstamo de maquinaria (`/maquinarias/:id/asignar`, `/empresa/:nit/maquinaria`, aprobación de solicitudes de maquinaria) no crean la reserva PRESTAMO. Solo el préstamo desde el inventario lo hace; el script migra los préstamos que ya existen.
- Cambiar el tipo de catálogo de una unidad no revalida sus reservas futuras.
- No hay estados físicos de entrega ni devolución (checklist, foto). Queda como mejora futura.
