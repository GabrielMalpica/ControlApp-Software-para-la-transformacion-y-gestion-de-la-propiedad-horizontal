# Módulo 01: Gestión integral de piscinas

Gestión técnica de piscinas y jacuzzis de los conjuntos: ficha técnica y volumen, mediciones, diagnóstico por reglas versionadas, tratamientos químicos con fórmulas validadas, correctivas automáticas dentro del sistema de tareas, verificación, laboratorio, estado operativo e informes.

Diagnóstico, arquitectura y fases: [`modulos/piscinas-comercial.md`](modulos/piscinas-comercial.md).

## Reglas que no se negocian

- Rangos, fórmulas, dosis y tiempos de espera **no van en el código**: los carga un usuario con `piscinas.configurar`, con fuente y versión. Una evaluación o dosis histórica conserva la versión que usó.
- Sin volumen validado o sin fórmula **VALIDADA**, el sistema no calcula: muestra "Se requiere revisión técnica antes de determinar la dosificación" y crea una tarea de revisión.
- Un resultado microbiológico desfavorable nunca produce una dosis automática.
- Una correctiva química no se da por cumplida al aplicar el producto: se verifica con una medición nueva.
- La IA puede explicar resultados en lenguaje sencillo; nunca inventa tratamientos ni cantidades.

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

## Vista del administrador (cliente)

- **Rutas**: `GET /piscinas/cliente/piscinas`, `GET /piscinas/cliente/piscinas/:id` y `POST /piscinas/cliente/informe` (`PortalClientePiscinasService`).
- **Alcance**: solo sus conjuntos (`filtroPiscinasVisibles`); una piscina ajena responde 404.
- **Qué ve**:
  - Estado de uso.
  - Últimas lecturas y mediciones del último mes, cada una con valor, semáforo y rango.
  - Cambios de estado, sin el motivo interno.
  - Informe mensual de una piscina o del conjunto, nunca el interno.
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
| Operaciones | Todo lo de la app salvo archivos: parámetros y rangos por versión, productos químicos e incompatibilidades, fórmulas (crear, validar, retirar), fichas de piscina, volumen, parámetros por piscina, preventivas sugeridas, mediciones, alertas, tratamientos, laboratorio, estado operativo, pedido de químicos y todas las consultas |
| ¿Exponer? | **Sí** (desde 2026-12-10). La IA prepara; el gerente confirma en el chat y lo sanitario lo aprueba además en ControlApp |
| Herramientas | `consultar_piscinas` (lectura; `que='guia'` dice qué falta configurar y en qué orden), `previsualizar_configuracion_piscinas` y `previsualizar_operacion_piscinas` (lotes de hasta 100 acciones con alias `@x`) → `confirmar_operacion` |
| Scope | `piscinas:read`, `piscinas:write` |
| Riesgo | Lotes: previsualizar + confirmar. Aprobación en la app (alto riesgo) si hay más de 25 acciones o alguna sanitaria: nueva versión de rango, validar producto o fórmula, confirmar volumen, registrar o anular medición, descartar alerta, aprobar o verificar tratamiento, laboratorio con concepto FAVORABLE y reabrir (`HABILITADA`) |
| Confirmación | Impacto con la dosis y las alertas que calcula el motor real dentro de la transacción que se deshace; al confirmar se vuelve a calcular y debe coincidir |
| Fuera del MCP | Informes PDF, fotos de mediciones y tratamientos, adjuntos de laboratorio, quitar incompatibilidades (es un borrado) y la vista del administrador (cliente) |
| Auditoría | `AuditoriaEvento` módulo `PISCINAS` con origen MCP: cambios de ficha y volumen, rangos, fórmulas, mediciones corregidas, autorizaciones, verificaciones, cambios de estado operativo |
| Minimización | `minimizarSalida` (`src/mcp/minimizar.ts`): operarios como `op_…`, sin ids de usuario, fotos, GPS ni enlaces (salvo fichas técnicas y hojas de seguridad); texto escrito por personas como `textoLibre_*`. Nunca se inventan rangos ni fórmulas: los da el gerente |
| Pruebas | `tests/unit/mcp-modulos.unit.test.ts`, `tests/integration/mcp-modulos.db.test.ts`, `tests/unit/mcp-catalogo.unit.test.ts` |

## Dónde está

- **Backend**:
  - Rutas `/piscinas` (`src/routes/Piscinas.ts`) y servicios en `src/services/piscinas/`.
  - Motores puros (volumen, evaluación con semáforo, dosificación) en `src/utils/piscinas/`.
  - Informe PDF en `InformePiscinasService.ts`.
  - Avisos de mediciones vencidas en `src/services/TareasProgramadasModulos.ts`.
- **App**:
  - Gerencia: `lib/pages/piscinas/`. Incluye `PiscinasPage` (panel, alertas, tratamientos por autorizar o verificar), ficha y detalle, y configuración de parámetros, rangos, productos y fórmulas.
  - Operario: "Mis piscinas" → `RegistrarMedicionPage`, con medido, no medido o inválido y foto.
  - Mosaicos en los tableros de gerente, jefe de operaciones, supervisor y operario, según permisos.
- **Novedades de campo** (`/novedades`, `lib/pages/novedades/`):
  - El operario la reporta desde su tablero.
  - Una novedad de SEGURIDAD restringe la piscina al instante.
  - Una ADICIONAL abre una solicitud de cotización.

## Pruebas

- Backend: `npx jest tests/unit/piscinas-motores.unit.test.ts tests/unit/evidencia-acceso.unit.test.ts tests/unit/pdf-modulo.unit.test.ts tests/unit/base-modulos.unit.test.ts --runInBand`.
- Con base real: `TEST_DATABASE_URL=<base con "test"> npx jest tests/integration/piscinas.db.test.ts --runInBand`. Cubre el caso 69 del plan, la vista del administrador, la medición sin señal y la ficha química con insumo nuevo.
- Frontend:
  - `flutter test test/comercial_calculo_test.dart`, que incluye la captura de mediciones.
  - `flutter test test/sync_engine_sin_senal_test.dart test/piscinas_sin_senal_test.dart`, para la cola y la copia sin señal.
