# Módulo 01: Gestión integral de piscinas

Gestión técnica de piscinas y jacuzzis de los conjuntos: ficha técnica y volumen, mediciones, diagnóstico por reglas versionadas, tratamientos químicos con fórmulas validadas, correctivas automáticas dentro del sistema de tareas, verificación, laboratorio, estado operativo e informes.

Diagnóstico, arquitectura y fases: [`modulos/piscinas-comercial.md`](modulos/piscinas-comercial.md).

## Reglas que no se negocian

- Rangos, fórmulas, dosis y tiempos de espera **no van en el código**: los carga un usuario con `piscinas.configurar`, con fuente y versión. Una evaluación o dosis histórica conserva la versión que usó.
- Sin volumen validado o sin fórmula **VALIDADA**, el sistema no calcula: muestra "Se requiere revisión técnica antes de determinar la dosificación" y crea una tarea de revisión.
- Un resultado microbiológico desfavorable nunca produce una dosis automática.
- Una correctiva química no se da por cumplida al aplicar el producto: se verifica con una medición nueva.
- La IA puede explicar resultados en lenguaje sencillo; nunca inventa tratamientos ni cantidades.
- Nada viene precargado: ni parámetros ni rangos. La empresa los crea (nombre, unidad y decimales; el código sale solo del nombre) y les pone el rango con su fuente.
- El índice de saturación (ISL) y el cloro combinado no se calculan solos (serían fórmulas en el código): se crean como parámetros normales, medidos o traídos del laboratorio.

## Permisos

| Clave | Para qué |
|---|---|
| `piscinas.ver` | Ver piscinas, mediciones, alertas y tratamientos de los conjuntos a su alcance |
| `piscinas.gestionar` | Crear y editar piscinas, zonas y ficha técnica; confirmar volumen |
| `piscinas.medir` | Registrar mediciones |
| `piscinas.configurar` | Parámetros, rangos, productos químicos y fórmulas |
| `piscinas.aprobar_tratamiento` | Autorizar tratamientos que requieren aprobación |
| `piscinas.verificar` | Verificar tratamientos y cerrar alertas |
| `piscinas.restringir` | Restringir, cerrar y reabrir piscinas |
| `piscinas.laboratorio` | Registrar y revisar resultados de laboratorio |
| `piscinas.informes` | Generar informes de piscinas |
| `piscinas.cliente_ver` | Administrador (cliente): consultar el estado de las piscinas de sus conjuntos, sus mediciones y el informe mensual, sin datos internos. Es el único permiso de estos módulos que tiene el administrador por defecto |

## La piscina en su lugar del conjunto

- Cada piscina o jacuzzi es una ficha aparte, ligada 1:1 a un **lugar real** del conjunto (`Piscina.elementoId`): el área que ya existe ("Piscina adultos") o una zona. Un conjunto puede no tener piscinas o tener varias.
- **Crear** (`POST /piscinas`) exige el lugar: `elementoId` de un área o zona existente, o `lugar: { ubicacion, zona, area? }` por nombres, que crea lo que falte como la carga masiva. Ya no se crea la ubicación "Zona húmeda" por su cuenta. `GET /piscinas/conjuntos/:nit/lugares` da el árbol ubicación → zona → área con las que ya son piscina (`piscinaId`) y las que lo parecen por el nombre (`pareceEstanque`).
- **Cambiar lugar** (`POST /piscinas/:id/lugar`, con versión): con `moverActividades` pasan también las preventivas activas y las tareas abiertas del lugar anterior; el historial cerrado se queda. Si el anterior era la "Zona húmeda" automática y queda vacía, se borra. Se audita (`CAMBIAR_LUGAR`).
- **Resumen por conjunto** (`GET /piscinas/conjuntos`): cuántas piscinas tiene cada conjunto, los que tienen el servicio PISCINA marcado y ninguna piscina, y los que tienen piscinas sin el servicio. Las sedes técnicas no salen.
- **Volumen en vivo** al crear: `POST /piscinas/volumen/vista-previa` usa el mismo cálculo que la ficha (`calcularVolumen`).

## Toma de parámetros en las tareas

- **El check.** Cualquier actividad de piscina puede llevar "Requiere toma de parámetros" (`DefinicionTareaPreventiva.requiereTomaParametros`, también en tareas manuales y correctivas). Solo se acepta si el lugar es una piscina o una zona con piscinas (si no, 400 `LUGAR_SIN_PISCINA`). La tarea lo copia de su definición con un trigger de la base, y cambiar el check en la definición lo lleva a sus tareas abiertas.
- **Al cerrar** (operario en "Cerrar actividad", supervisor, jefe o gerente en el cierre del cronograma), si la tarea está marcada y se hizo, la app pide los parámetros de **cada piscina de su lugar** (la del área, o todas las de la zona) y la **bitácora del día** de la Res. 234 de 2026, art. 16: bañistas, retrolavado y sus minutos, horas de bomba, agua de reposición, presión del filtro, fondo visible, averías y mantenimientos (`RegistroOperacionPiscina`). Los químicos no se vuelven a escribir: son los insumos del cierre. Lo que no se pudo medir va como "No se pudo medir" con su motivo. Formulario: `GET /piscinas/tareas/:tareaId/formulario-toma`.
- **En el servidor**, la toma (`tomaParametros`, JSON en el multipart del cierre) se valida **antes** de cerrar y se registra **después**, con la hora del cierre y un id fijo `cierre-<clienteCierreId>-<piscinaId>`: un reintento no la duplica. Un cierre que llega sin toma (APK viejo, cola sin señal) no se rechaza: la tarea queda como **toma faltante**.
- **Sin señal**: el formulario de la tarea se guarda en el teléfono y la toma viaja con el cierre en la misma cola (`CierreTareaPendiente`).

## Tomas registradas después

- `GET /piscinas/tomas-pendientes` lista las tareas marcadas cerradas sin toma (`CERRADA_SIN_TOMA`) y las vencidas sin cerrar (`VENCIDA_SIN_CERRAR`), con sus operarios y las piscinas que faltan.
- `POST /piscinas/tomas-tardias` (gerente, jefe de operaciones o supervisor con `piscinas.medir`): fecha y hora reales (hasta 45 días atrás, nunca futura), quién midió (`medidaPorId`), motivo obligatorio, resultados y bitácora. Queda `tardia = true` y, si la tarea seguía abierta y se pide, la cierra como completada. Una segunda toma de la misma tarea y piscina responde 409 `TOMA_YA_REGISTRADA` (si estaba mal, se anula y se registra otra).
- **Químicos de ese día** (`insumosUsados`, opcional): solo cuando la toma cierra la tarea. Se descuentan del inventario del conjunto con la fecha de la toma y salen en el libro, igual que en un cierre normal. Si la tarea ya estaba cerrada responde 409 `INSUMOS_EN_CIERRE` (van en su cierre); si el insumo no está en el inventario o no alcanza, 409 `INSUMO_NO_EN_INVENTARIO` o `STOCK_INSUFICIENTE` y no se cierra nada.
- En la app, "Tomas pendientes" sale en el inicio y en el detalle de cada piscina; los reportes marcan estas tomas como "Registrada después".

## Químicos e inventario del conjunto

El químico es un insumo normal: se crea una vez en el catálogo y cada conjunto tiene sus existencias.

1. **Crear**: Piscinas → "Configurar parámetros" → productos. La ficha química se liga a un insumo del catálogo o lo crea (`insumoNuevo`).
2. **Ingresar a un conjunto**: desde la tarjeta del producto ("Ingresar a un conjunto") o desde el inventario del conjunto ("Ingresar del catálogo"). Queda una ENTRADA en el kárdex. El servidor solo acepta insumos del catálogo de la empresa o propios de ese conjunto (si no, 404).
3. **Usar**: al cerrar la tarea (operario) o en la toma tardía que la cierra (gerente). Queda una SALIDA con la tarea, quién la registró y la fecha.
4. **Consultar**: existencias por conjunto en la tarjeta del producto (`existencias` en `GET /piscinas/catalogo/productos`, para gerente, jefe y supervisor), kárdex del conjunto y columna de químicos del libro de registro.

## Panel de la piscina

El mosaico "Piscinas" de gerente, jefe y supervisor abre `PiscinasModuloPage`: un menú lateral fijo desde 1000 px de ancho, o un cajón en pantallas angostas. Recuerda la última piscina vista; si no hay una, abre la del conjunto elegido en el tablero o la que está peor.

- **Resumen** (`GET /piscinas/:id/resumen`, `ResumenPiscinaService`): última lectura de cada parámetro contra su rango vigente y por qué lado se salió, tendencia con la banda del rango, alertas activas y últimas mediciones. Todo respeta el alcance de las piscinas visibles; fuera de él, 404.
- **Todas las piscinas**, **Mediciones** (con lo previsto hoy, lo que falta registrar y las anuladas), **Historial**, **Alertas**, **Acciones correctivas** (revisión técnica, por autorizar, por aplicar, por verificar), **Inventario**, **Informes**, **Laboratorio**, **Configuración** (con `piscinas.configurar`) y **Ayuda**.
- **Número de alertas** (menú, campana y tarjeta): alertas de parámetros abiertas más los químicos por acabarse. Los químicos salen de `quimicosBajosDe` (`quimicosBajos.ts`), con el mismo umbral del inventario (`umbralBajoEfectivo`), en el resumen y en `GET /piscinas/conjuntos`. Solo los reciben gerente, jefe y supervisor; el operario recibe la lista vacía.
- **Qué se creará al guardar**: al anotar una medición, el formulario dice qué alertas saldrían con esos valores (`AvisoSeCreara`).
- **Corregir una medición** (lápiz; `POST /piscinas/mediciones/:id/corregir`, con `piscinas.gestionar` o `piscinas.verificar`): la original no se borra, queda anulada con el motivo, y otra toma su lugar con la misma fecha, tarea, bitácora y persona. Si el valor corregido está en rango y es la medición más reciente, su alerta se cierra sola. Solo hasta 45 días atrás.
- Los números se muestran con coma decimal (`numeroVisible`).

## Pantallas (línea visual de Inventario)

- **Todas las piscinas** (`PiscinasInicioPage`, sección del módulo): piscinas al día, con alerta, tomas de hoy y tomas atrasadas; tarjeta "Hoy" por piscina con semáforo, últimos valores contra su rango, quién midió y "Pendiente hoy"; conjuntos agrupados con búsqueda y filtros, y el aviso de los que tienen el servicio sin piscina. La vista anterior sigue como "vista técnica" y se abre desde Ayuda.
- **Nueva piscina** (`NuevaPiscinaPage`): conjunto → lugar (con sugerencias) → nombre, tipo y medidas con el volumen en vivo → qué medir, cada cuánto y quiénes; opcionalmente crea la tarea diaria "Toma de parámetros" con el check.
- **Configurar parámetros**: nuevo parámetro con nombre, unidad y decimales; rango con una barra roja, amarilla y verde que se ve mientras se escribe, y su fuente.
- **Detalle**: lugar con "Cambiar lugar", tareas de toma de parámetros, tomas pendientes y acceso a los reportes. Las actividades preventivas sugeridas van de diaria a mensual, con el día de la semana o del mes; las de cada dos meses o más se crean en Preventivas del conjunto.

## Reportes, libro de registro y cartel

- **Cumplimiento aparte de las desviaciones** ("registrar no es lo mismo que cumplir"). Una toma prevista es una tarea marcada publicada por cada piscina que cubre; está hecha si tiene su medición con esa tarea, hecha después si fue tardía, faltante si venció o no se hizo, y por hacer si aún está a tiempo. Repetir una medición no suma. Cumplimiento = (hechas + después) / (previstas − por hacer). Las desviaciones son los resultados ROJO y AMARILLO, por parámetro.
- `GET /piscinas/reportes/calendario` (mes `AAAA-MM`, o desde/hasta hasta 93 días; conjunto y piscina): estado de cada día por piscina (cumplido, registrada después, parcial, faltó, en curso, por hacer, medición sin actividad).
- `GET /piscinas/reportes/tendencia?piscinaId&mes`: valores de cada parámetro con el rango con que se evaluó cada uno (`evaluacionJson`).
- `GET /piscinas/:id/libro?mes&formato=pdf|xlsx` (`piscinas.informes`): **libro de registro** del mes con el formato del art. 16: una fila por toma con quién midió y cada parámetro (marcas D = registrada después y S = sin señal), la operación del día con los químicos del cierre, y los cambios de estado.
- `GET /piscinas/:id/cartel?mes`: **cartel** de una hoja para publicar en un lugar visible: estado, días con control, últimos valores con su estado, resultados del mes y tendencias, sin nombres.
- El informe mensual (`POST /piscinas/informes`) suma las tomas previstas, el cumplimiento y las registradas después.
- **Administrador**: `GET /piscinas/cliente/piscinas/:id/libro` y `/cartel` (`piscinas.cliente_ver`), sin quién midió, observaciones del personal ni químicos.
- App: "Reportes" en el inicio y en el detalle (`PiscinasReportesPage`: filtros de mes, conjunto y piscina, tarjetas de cumplimiento y desviaciones, calendario por piscina y tendencia con la banda del rango); el administrador descarga libro y cartel desde su piscina.

## Vista del administrador (cliente)

- **Rutas**: `GET /piscinas/cliente/piscinas`, `GET /piscinas/cliente/piscinas/:id` y `POST /piscinas/cliente/informe` (`PortalClientePiscinasService`).
- **Alcance**: solo sus conjuntos (`filtroPiscinasVisibles`); una piscina ajena responde 404.
- **Qué ve**:
  - Estado de uso.
  - Últimas lecturas y mediciones del último mes, cada una con valor, semáforo y rango.
  - Cambios de estado, sin el motivo interno.
  - Informe mensual de una piscina o del conjunto, nunca el interno.
  - Libro de registro (PDF o Excel) y cartel del mes, sin datos internos.
- **Qué no ve**: tratamientos, dosis, productos o fórmulas; quién midió, fotos, GPS u observaciones del personal; costos. Con este permiso no entra a `/piscinas/alertas`, `/tratamientos`, `/catalogo/*` ni `/panel` (403).
- **App**: mosaico "Piscinas" en su tablero (`lib/pages/piscinas/piscinas_cliente_page.dart`).

## Mediciones sin señal

- **En la app**: "Mis piscinas" y el formulario de cada piscina se guardan en el teléfono (`lib/service/offline/piscinas_sin_senal.dart`, también al abrir la app con señal). Sin señal se muestra esa copia con su fecha.
- **Al registrar**: si no hay señal, o el envío falla por red, servidor o sesión, la medición y sus fotos se guardan con su hora (`MedicionPendiente`). La envía la misma cola de cierres y asistencia (`TareaSyncEngine`, tercer grupo), también con la app cerrada. Un rechazo por el contenido se muestra al momento. Lo rechazado en la cola queda en "Guardado en el teléfono" con Reintentar y Descartar.
- **En el servidor**: `POST /piscinas/mediciones` acepta `sinConexion`, `horaEstimada` y `horaDispositivoEnvio`.
  - La hora se resuelve como en los cierres (`resolverHora`).
  - Más de 45 días → `FECHA_MEDICION_ANTIGUA`.
  - El reenvío con el mismo `clienteMedicionId` no duplica.
  - Si ya hay una medición más reciente de un parámetro, la que llega tarde queda solo en el historial: no abre ni cierra alertas, no verifica tratamientos y lo dice en `recomendaciones`.
  - Cada medición se evalúa con el rango vigente en su hora.

## Ficha MCP

| Campo | Contenido |
|---|---|
| Módulo | `piscinas` (permisos de la tabla anterior; el caso de uso los revisa acción por acción) |
| Operaciones | Todo lo de la app salvo archivos: parámetros y rangos por versión, productos químicos e incompatibilidades, fórmulas (crear, validar, retirar), fichas de piscina con su lugar (`crear_piscina` con `elementoId` o `lugar`, `cambiar_lugar`), volumen, parámetros por piscina, preventivas sugeridas con el check (`requiereTomaParametros`, `marcar_toma_preventiva`), mediciones, **tomas de parámetros pendientes en bloque** (`consultar_piscinas que='tomas_pendientes'` → `registrar_toma_parametros`, que queda como registrada después, con `medidaPorRef` y la bitácora, y cierra la tarea si sigue abierta), alertas, tratamientos, laboratorio, estado operativo, pedido de químicos y las consultas (`conjuntos`, `lugares` y `resumen`, el panel de una piscina, incluidas) |
| ¿Exponer? | **Sí** (desde 2026-12-10). La IA prepara; el gerente confirma en el chat y lo sanitario lo aprueba además en ControlApp |
| Herramientas | `consultar_piscinas` (lectura; `que='guia'` dice qué falta configurar y en qué orden), `previsualizar_configuracion_piscinas` y `previsualizar_operacion_piscinas` (lotes de hasta 100 acciones con alias `@x`) → `confirmar_operacion` |
| Scope | `piscinas:read`, `piscinas:write` |
| Riesgo | Lotes: previsualizar + confirmar. Aprobación en la app (alto riesgo) si hay más de 25 acciones o alguna sanitaria: nueva versión de rango, validar producto o fórmula, confirmar volumen, registrar una medición o una toma de parámetros, anular o corregir una medición (`corregir_medicion`), descartar alerta, aprobar o verificar tratamiento, laboratorio con concepto FAVORABLE y reabrir (`HABILITADA`) |
| Confirmación | Impacto con la dosis y las alertas que calcula el motor real dentro de la transacción que se deshace; al confirmar se vuelve a calcular y debe coincidir |
| Fuera del MCP | Informes PDF, libro de registro y cartel, reportes de cumplimiento, fotos de mediciones y tratamientos, adjuntos de laboratorio, quitar incompatibilidades (es un borrado) y la vista del administrador (cliente) |
| Auditoría | `AuditoriaEvento` módulo `PISCINAS` con origen MCP: cambios de ficha y volumen, rangos, fórmulas, mediciones corregidas, autorizaciones, verificaciones, cambios de estado operativo |
| Minimización | `minimizarSalida` (`src/mcp/minimizar.ts`): operarios como `op_…`, sin ids de usuario, fotos, GPS ni enlaces (salvo fichas técnicas y hojas de seguridad); texto escrito por personas como `textoLibre_*`. Nunca se inventan rangos ni fórmulas: los da el gerente |
| Pruebas | `tests/unit/mcp-modulos.unit.test.ts`, `tests/integration/mcp-modulos.db.test.ts`, `tests/unit/mcp-catalogo.unit.test.ts` |

## Dónde está

- **Backend**:
  - Rutas `/piscinas` (`src/routes/Piscinas.ts`) y servicios en `src/services/piscinas/`.
  - Motores puros (volumen, evaluación con semáforo, dosificación) en `src/utils/piscinas/`.
  - Informe PDF en `InformePiscinasService.ts`; reportes, libro (PDF y Excel) y cartel en `ReportesPiscinasService.ts`.
  - Lugar de la piscina en `lugares.ts` y `PiscinaService.ts`; toma de parámetros en `TomaParametrosService.ts` y `tomaParametros.ts`; tarjeta "Hoy" en `HoyPiscinasService.ts`; panel en `ResumenPiscinaService.ts` y `quimicosBajos.ts`.
  - Avisos de mediciones vencidas en `src/services/TareasProgramadasModulos.ts`.
- **App**:
  - Gerencia: `lib/pages/piscinas/`. Entrada `PiscinasModuloPage`, con sus secciones en `modulo/`, y `CorregirMedicionPage`; `PiscinasInicioPage`, `NuevaPiscinaPage`, `PiscinasReportesPage`, `TomasPendientesPage` y `TomaTardiaPage`; `PiscinasPage` queda como vista técnica (panel, alertas, tratamientos, laboratorio); ficha y detalle; configuración (`parametro_editor_page.dart`).
  - Formulario de toma compartido: `lib/widgets/piscinas/formulario_toma_parametros.dart` (también lo usa `RegistrarMedicionPage`); químicos de la toma tardía: `insumos_usados.dart`; el check en los formularios de tareas y preventivas: `switch_toma_parametros.dart`; selector de lugar: `selector_lugar_piscina.dart`.
  - Operario: "Mis piscinas" → `RegistrarMedicionPage`, con medido, no medido o inválido y foto; y el paso "Parámetros de la piscina" al cerrar una tarea marcada.
  - Mosaicos en los tableros de gerente, jefe de operaciones, supervisor y operario, según permisos.
- **Novedades de campo** (`/novedades`, `lib/pages/novedades/`):
  - El operario la reporta desde su tablero.
  - Una novedad de SEGURIDAD restringe la piscina al instante.
  - Una ADICIONAL abre una solicitud de cotización.

## Pruebas

- Backend: `npx jest tests/unit/piscinas-motores.unit.test.ts tests/unit/evidencia-acceso.unit.test.ts tests/unit/pdf-modulo.unit.test.ts tests/unit/base-modulos.unit.test.ts --runInBand`.
- Toma de parámetros, tarjeta "Hoy" y reportes: `npx jest tests/unit/toma-parametros.unit.test.ts tests/unit/hoy-piscinas.unit.test.ts tests/unit/piscinas-reportes.unit.test.ts --runInBand` (con `PDF_SALIDA=<carpeta>` guarda el libro y el cartel de muestra para revisarlos a ojo).
- Panel de la piscina: `npx jest tests/unit/resumen-piscina.unit.test.ts --runInBand`; frontend, `flutter test test/piscinas_modulo_test.dart` (menú ancho y en cajón, resumen, alertas, inventario y corrección).
- Ingreso de insumos al inventario de un conjunto: `npx jest tests/unit/inventario-ingreso-stock.unit.test.ts --runInBand`.
- Con base real: `TEST_DATABASE_URL=<base con "test"> npx jest tests/integration/piscinas.db.test.ts tests/integration/mcp-modulos.db.test.ts --runInBand`. Cubre el caso 69 del plan, la vista del administrador, la medición sin señal, la ficha química con insumo nuevo y el lote MCP de tomas pendientes (incluido el check en una preventiva existente).
- Frontend:
  - `flutter test test/comercial_calculo_test.dart`, que incluye la captura de mediciones.
  - `flutter test test/sync_engine_sin_senal_test.dart test/piscinas_sin_senal_test.dart`, para la cola y la copia sin señal.
  - `flutter test test/toma_parametros_test.dart test/piscinas_inicio_test.dart test/piscinas_reportes_test.dart`, para el formulario de toma, el inicio y los reportes.
