# Expediente laboral

Cada persona del equipo interno (gerente, jefe de operaciones, supervisor y
operario) tiene en ControlApp un expediente digital con sus documentos
laborales: contrato, afiliaciones, cédula, hoja de vida, cursos, examen de
ingreso, retiro… Con cada documento se sabe qué falta, qué vence y qué cambió,
y la historia se conserva aunque la persona cambie de rol, de conjunto o se
retire.

Estado (2026-12-03): **F0 a F5 terminadas en local, sin publicar.** Backend
(F2), pantallas (F3), contratación e integraciones (F4) y soportes heredados
(F5). Falta la puesta en producción (ver abajo). Plan completo: fases F0–F5
en el plan del 2026-12-02.

## Quién lo ve

| Permiso | Gerente | Jefe de operaciones | Supervisor | Operario, administrador, residente |
|---|---|---|---|---|
| `expedientes.ver`: lista, expediente, versiones, historial, abrir archivos | Sí | Sí (por defecto) | Delegable | **Bloqueado** |
| `expedientes.cargar`: subir, reemplazar, corregir datos | Sí | Sí (por defecto) | Delegable | **Bloqueado** |
| `expedientes.anular`: anular y ver los anulados | Sí | Delegable | Delegable | **Bloqueado** |
| `expedientes.configurar`: tipos de documento y obligatorios | Sí | Delegable | Delegable | **Bloqueado** |
| Purgar un anulado | Solo el rol gerente, fuera de la matriz | — | — | — |

- `cargar` y `anular` incluyen `ver` (`PERMISSIONS_THAT_GRANT_ACCESS`).
- **No delegables** (`PERMISOS_NO_DELEGABLES` en `PermissionService`):
  - La matriz no puede dar `expedientes.*` a operario, administrador ni residente: `PUT /gerente/permisos` responde 400.
  - Una fila vieja en `PermisoRol` tampoco cuenta: `aplicarOverrides` la ignora.
  - `GET /gerente/permisos` devuelve `bloqueados` por rol, para que la pantalla muestre esos interruptores apagados.
- Además del permiso, el router exige rol `gerente`, `jefe_operaciones` o `supervisor`.
- Alcance:
  - Solo la empresa de quien consulta, y solo personal interno de ella o personas con documentos en ella.
  - La jerarquía de `src/utils/jerarquiaRoles.ts`: quien no es gerente solo actúa sobre roles inferiores.
  - Fuera de alcance responde 404, sin decir si la persona existe.
- El expediente propio: quien no es gerente lo ve pero no lo modifica (403 `EXPEDIENTE_PROPIO`).
- El trabajador no ve su expediente en esta etapa, ni el administrador (cliente) ve documentos laborales. Son decisiones del 2026-12-02.

## Reglas

### Estado de cada requisito

La función pura `calcularEstadoExpediente` (`src/services/expediente/estadoExpediente.ts`) da el estado. La usan la API y, desde la F4, la planilla y los avisos.

| Estado | Cuándo |
|---|---|
| `CARGADO` | Hay una versión vigente al día |
| `POR_VENCER` | Vence dentro de `diasAvisoVencimiento`. Un documento que vence hoy todavía sirve hoy |
| `VENCIDO` | La fecha de vencimiento ya pasó (días de Bogotá) |
| `ACTUALIZAR` | `requiereActualizacion`: por ejemplo, cambió la EPS en la hoja de vida |
| `PENDIENTE` | Obligatorio y sin documento vigente |
| `PENDIENTE_SOPORTE` | El curso o examen está marcado en el operario pero no tiene archivo |

**Cuándo un tipo es obligatorio:**
- El rol de la persona está en `requeridoParaRoles`, o alguna de sus funciones está en `requeridoParaFunciones`.
- Los de categoría Retiro solo se exigen a personas inactivas.
- Un tipo desactivado no se exige, pero sus documentos vigentes siguen saliendo.

**Semáforo:**
- **Rojo:** falta un obligatorio, o uno obligatorio está vencido o pendiente de soporte.
- **Amarillo:** algo por vencer, por actualizar, vencido no obligatorio o pendiente de soporte.
- **Verde:** todo al día.

"Completo" significa que todos los obligatorios están cargados (al día, por vencer o por actualizar).

### Versiones, anulación y purga

- **Reemplazar** crea la versión `n+1` en la misma cadena (`cadenaId`). La anterior queda `REEMPLAZADO`, con su archivo.
  - Es condicional: si otro se adelantó, responde 409 `DOCUMENTO_CAMBIADO`.
  - La versión nueva empieza sin marca de "por actualizar".
- **Corregir datos** (fechas y observaciones) solo en la versión vigente. El archivo no cambia nunca.
- **Tipos de uno solo:** si ya hay uno vigente, subir otro responde 409 `TIPO_YA_CARGADO` ("usa Reemplazar").
- **Huella (sha256):**
  - El mismo archivo vigente en la misma persona: 409 `DOCUMENTO_DUPLICADO`.
  - En otra persona de la empresa: 409 `DOCUMENTO_DUPLICADO_OTRA_PERSONA`, salvo que se envíe `confirmarDuplicado=true`.
- **Anular** es borrado lógico, con motivo (5–500 caracteres) y solo de la versión vigente.
  - El archivo se conserva.
  - Si esa versión había reemplazado a otra, **la anterior vuelve a quedar vigente**: anular deshace un reemplazo hecho por error.
  - Los anulados solo los ve quien tiene `expedientes.anular`. Para los demás no existen, ni siquiera el archivo (404).
- **Purgar** es solo para el rol gerente y solo para anulados (409 `DOCUMENTO_NO_ANULADO`). Es para documentos subidos a quien no era.
  - Borra la fila y manda el archivo a la papelera de Drive, donde se puede recuperar durante 30 días.
  - Deja registro estricto en auditoría.
- Concurrencia: candado `pg_advisory_xact_lock` por empresa y persona, más actualizaciones condicionales. Dos subidas o reemplazos a la vez:
  - Gana uno.
  - El otro responde 409.
  - Su archivo se borra de Drive.

### Integración con usuarios

- **Cursos y examen** (`CURSO_SALVAMENTO_ACUATICO`, `CURSO_ALTURAS`, `EXAMEN_INGRESO`):
  - Al subir un documento vigente se enciende el interruptor del `Operario`, en la misma transacción.
  - Con soporte vigente, el interruptor no se apaga desde el formulario (409 `INTERRUPTOR_CON_SOPORTE`): primero se anula el documento.
  - Anular no apaga el interruptor. El curso queda "pendiente de soporte" hasta que alguien suba otro o lo apague a mano.
- **Afiliaciones:**
  - Si en la edición del usuario cambia la EPS, la ARL, el fondo o la caja y hay certificado vigente, este queda por actualizar. El motivo dice, por ejemplo: "Cambió la EPS de SANITAS a SURA el 03/12/2026".
  - Cada certificado marcado deja un evento de auditoría.
  - La entidad actual se lee de `Usuario` (no se copia).
- **Cambio de rol:**
  - Los documentos cuelgan de `Usuario`, no del rol, y se quedan.
  - Los requisitos se recalculan con el rol nuevo.
  - Al volver a operario, los interruptores se reconstruyen desde los documentos vigentes (`sincronizarPerfilRol`).
- **Traslado de conjunto:** no toca el expediente.
- **Desactivación:** el expediente sigue completo (filtro `estado=retirados`) y pasan a exigirse los de Retiro.
- **Eliminar usuario** con documentos de cualquier estado:
  - Responde 409 `USUARIO_CON_EXPEDIENTE` ("desactívala en lugar de eliminarla").
  - Además, la base tiene `Restrict`.
- `PATCH /gerente/operarios/:id` ahora aplica y audita lo que antes ignoraba en silencio: cursos, examen, fecha de ingreso, fecha de retiro, vacaciones y observaciones.
  - Responde 400 si el retiro es anterior al ingreso.
  - Responde 404 si la persona no es operario.

### Lo que la base garantiza

Migración `20261203120000_expediente_laboral`:

- **Trigger `DocumentoLaboral_inmutable`:**
  - Nunca cambian la empresa, la persona, el tipo, la cadena, la versión, el archivo (id, nombre, tipo, tamaño, huella), el origen, quién lo subió ni cuándo.
  - Una versión anulada no cambia.
  - Una reemplazada solo puede volver a vigente.
- **Trigger `DocumentoLaboral_solo_purga_anulado`:** solo se borra una fila anulada.
- **`CHECK`:**
  - Archivo de Drive **o** enlace externo heredado, nunca ambos ni ninguno.
  - Versión ≥ 1 y tamaño ≥ 0.
  - Un anulado tiene fecha y motivo.
  - Días de aviso entre 0 y 365.
- **`Restrict`** de `DocumentoLaboral` hacia `Usuario`, `Empresa` y `TipoDocumentoLaboral`.
- Para borrar datos de prueba hay que anularlos primero (ver `limpiar()` en la prueba con base real).

## Google Drive

- **Raíz propia obligatoria:** `DRIVE_EXPEDIENTES_ROOT_ID`.
  - Va aparte de la de evidencias y la crea la cuenta de servicio, así no hereda permisos compartidos.
  - Sin la variable, subir o abrir responde 503 `EXPEDIENTES_SIN_ALMACENAMIENTO`. Nunca usa la raíz de evidencias.
  - Para crearla: `npx tsx scripts/crear-carpeta-expedientes.ts` muestra la cuenta, la cuota y la raíz actual; con `--crear`, la crea y muestra el id. No la comparte con nadie.
- **Estructura:** `{raíz}/{NIT empresa}/{cédula}/{Tipo} - {AAAA-MM-DD} - v{n}.{ext}`. La categoría vive en la base.
- **Marca:** cada archivo lleva `appProperties { controlapp: "expediente", empresa }`.
  - `getEvidenciaStream`/`getEvidenciaBuffer` (`/evidencias` y el proxy web) los rechazan con 404.
  - `leerDocumentoExpediente` exige la marca y que el archivo no esté en la papelera.
- **Sin enlaces públicos:** nunca `permissions.create`. La API nunca devuelve `driveFileId` ni la huella, tampoco en auditoría.
- **Orden de la subida:**
  - El archivo se sube antes de la transacción. Si la transacción falla, se borra de Drive.
  - El temporal de multer se borra siempre.
- **Subida (`uploadDocumentoLaboral`):** 20 MB, un archivo, PDF/JPG/PNG con extensión, MIME y bytes mágicos.

## API (`/expedientes`)

| Ruta | Permiso | Qué hace |
|---|---|---|
| `GET /expedientes?q=&filtro=&estado=` | `ver` | Personas con resumen y contadores. `filtro`: `incompletos`, `por_vencer`, `vencidos`, `por_actualizar` o `al_dia`. `estado`: `activos` (por defecto), `retirados` o `todos`. Orden: rojo, amarillo, verde |
| `GET /expedientes/requisitos?rol=&funciones=` | `cargar` | Tipos activos con `obligatorio` para un rol y funciones (formulario de crear trabajador) |
| `GET /expedientes/config/tipos` | `configurar` o `cargar` | Catálogo con `documentosVigentes` |
| `POST /expedientes/config/tipos`, `PATCH /expedientes/config/tipos/:id` | `configurar` | Crear o editar tipos. Los de sistema no cambian de categoría. Pasar a "uno solo" con personas que tienen varios vigentes responde 409 |
| `GET /expedientes/:usuarioId` | `ver` | Persona, resumen, categorías con requisitos y documentos, anulados (solo con `anular`), tipos disponibles y `acciones` permitidas |
| `GET /expedientes/:usuarioId/historial` | `ver` | Eventos de auditoría del expediente (sin anular/purgar si no tiene `anular`) |
| `POST /expedientes/:usuarioId/documentos` (multipart `archivo`) | `cargar` | Subir. Campos: `tipoDocumentoId`, `fechaExpedicion`, `fechaVencimiento` (`AAAA-MM-DD`), `observaciones`, `confirmarDuplicado`, `origen` |
| `PATCH /expedientes/documentos/:id` | `cargar` | Corregir fechas y observaciones de la versión vigente |
| `POST /expedientes/documentos/:id/reemplazar` (multipart) | `cargar` | Nueva versión |
| `POST /expedientes/documentos/:id/anular` `{motivo}` | `anular` | Anulación lógica (restaura la versión anterior si la hay) |
| `DELETE /expedientes/documentos/:id` `{motivo}` | rol gerente | Purga de un anulado |
| `GET /expedientes/documentos/:id/versiones` | `ver` | Cadena de versiones |
| `GET /expedientes/documentos/:id/archivo[?descarga=1]` | `ver` (anulado: `anular`) | Stream desde Drive (ver abajo) |

Respuesta del archivo:
- `Content-Type` sale de la base, no de lo que diga Drive.
- `Content-Disposition` lleva `filename*` (RFC 5987), así el nombre conserva tildes y eñes. El nombre es "{Tipo} - {Persona} (v{n})".
- `Cache-Control: no-store`, `Pragma: no-cache` y `nosniff`.
- CORS expone `Content-Disposition`.
- Cada consulta y descarga queda en auditoría.

Cada documento en JSON trae `archivoUrl` (`/expedientes/documentos/:id/archivo`), nunca el id de Drive.

## Pantallas (app)

Código en `controlapp_frontend/lib/pages/expedientes/`, `lib/widgets/expediente/`, `lib/model/expediente_laboral_model.dart` y `lib/api/expediente_api.dart` (sobre `ModulosHttp`).

- **"Expedientes laborales"** (`ExpedientesPage`):
  - Mosaico en los tableros de gerente, jefe de operaciones y supervisor, solo con `expedientes.ver`. El jefe no tiene `usuarios.gestionar`: esta es su entrada.
  - Buscador por nombre o cédula, Activos / Retirados / Todos, filtros con contadores (incompletos, vencidos, por vencer, por actualizar, al día) y una fila por persona con su semáforo.
  - Sirve de reporte de cumplimiento documental.
- **Expediente de una persona** (`ExpedienteLaboralPage`):
  - Encabezado con persona, conjuntos, ingreso/retiro, semáforo y barra de obligatorios.
  - Filtros: Todos, Pendientes, Por vencer o vencidos, Por actualizar.
  - Requisitos por categoría, con su estado y la entidad de la hoja de vida en seguridad social.
  - Menú de cada documento: Ver, Descargar, Reemplazar, Editar datos, Versiones, Anular. Cada acción sale solo si el servidor la permite (`acciones`); la app no decide permisos.
  - "Anulados" (solo con `anular`) y Purgar (solo el rol gerente).
  - Historial de cambios (auditoría) y, con `configurar`, "Tipos de documento".
- **Abrir un documento:** el visor universal (`abrirVisorArchivo`) con la sesión, por `/expedientes/documentos/:id/archivo`. Descargar usa `?descarga=1`. Un enlace heredado se abre afuera solo después de confirmar (necesita acceso a ese Drive).
- **Subir:** foto con la cámara o archivo (PDF, JPG, PNG, hasta 20 MB). Varias fotos (la cédula por ambos lados) se unen en un PDF en el celular o el navegador. Si el archivo ya está en el expediente de otra persona, pide confirmación.
- **"Tipos de documento"** (`TiposDocumentoPage`, `configurar`): nombre, categoría (fija en los del sistema), descripción, admite varios, vence y días de aviso, obligatorio por rol y por función, activo.
- **Detalle del usuario:** tarjeta "Expediente laboral" con semáforo, resumen y "Ver expediente". No sale sin `expedientes.ver`, para roles sin expediente ni si el servidor responde 403/404.
- **Campanita:** el aviso de un documento por vencer o vencido abre el expediente de esa persona.

## Contratación e integraciones (F4)

- **Crear trabajador** (`CrearUsuarioPage`, solo con `expedientes.cargar`):
  - Bajo cada interruptor de curso o examen encendido: "Adjuntar soporte (opcional)". Apagar el interruptor quita el soporte.
  - Tarjeta "Documentos de contratación (opcional)": los obligatorios del rol y funciones elegidos (`GET /expedientes/requisitos`, se recalcula al cambiarlos) y "Agregar otro documento".
  - Al guardar se crea el usuario y su rol como antes; después se suben los documentos uno por uno, con origen `CREACION_USUARIO` y progreso.
  - Si alguno falla **no se deshace el usuario**: resumen con "Reintentar" o "Terminar después". Lo que falte se sube desde el expediente.
- **Editar operario** (`EditarUsuarioPage`): interruptores de cursos y examen, fecha de ingreso, fecha de retiro (se puede quitar) y observaciones, por `PATCH /gerente/operarios/:id`.
  - La consulta de usuarios del gerente (`usuarioPublicSelect`) trae esos campos del operario, nunca las `urlEvidencia*`.
  - Solo se muestran si la persona ya era operario. Un curso con soporte vigente no se apaga aquí (409 `INTERRUPTOR_CON_SOPORTE`).
- **Planilla de personal:** columna "Expediente laboral" (ver `docs/planilla-personal.md`).
  - `GET /gerente/usuarios/planilla` agrega `expediente` a cada fila solo si quien consulta tiene `expedientes.ver` (`resumenesPara`, misma visibilidad que la API).
  - `null` si la persona no tiene expediente o quien consulta no puede verla. Sin el permiso, el campo no viene y la columna no se ofrece.
- **Avisos de vencimiento** (`src/services/expediente/avisosVencimiento.ts`, en la tarea horaria de `TareasProgramadasModulos`):
  - Un aviso en la campanita por documento, estado (por vencer, vencido) y destinatario; nunca se repite. Al reemplazar el documento, el nuevo tiene sus propios avisos.
  - Lo reciben los gerentes y, si su rol tiene `expedientes.ver` en la matriz de la empresa, jefes y supervisores, siempre dentro de la jerarquía.
  - Solo personas activas. `MODULOS_TAREAS_ENABLED=false` los apaga con los demás avisos de los módulos.
- **Plaza de salvavidas sin curso:** al asignar una plaza con función SALVAVIDAS a alguien sin curso de salvamento vigente, la respuesta trae `advertencias` y la app las muestra. **No bloquea.** Solo para quien tiene `expedientes.ver`.
  - Al crear un trabajador con su plaza, la app no lo muestra: sus documentos se suben justo después.

## Soportes heredados (F5)

Antes, los soportes de cursos y examen se guardaban como enlace en `Operario.urlEvidenciaSalvamento`, `urlEvidenciaAlturas` y `urlEvidenciaExamenIngreso` (solo por la carga masiva). Reglas en `src/services/expediente/soportesHeredados.ts` y `migracionSoportes.ts`.

- **Carga masiva:** además de guardar las columnas como antes, cada enlace queda en el expediente como **enlace heredado** (origen `CARGA_MASIVA`) "por actualizar", y enciende el interruptor.
  - El mismo enlace no se registra dos veces.
  - Si ya hay un documento vigente de ese tipo, manda el real y el enlace no se registra (`YA_HAY_VIGENTE`).
- **Migración** de los enlaces existentes: `scripts/migrar-soportes-operario-expediente.ts` (desde `contorlapp_backend`).
  - **Simulación por defecto:** no escribe nada; solo lee metadatos en Drive y muestra qué haría con cada enlace.
  - `--apply` (con `DRIVE_EXPEDIENTES_ROOT_ID`): si el archivo es de la cuenta de servicio, legible, no está en la papelera, pesa hasta 20 MB y es PDF/JPG/PNG por sus bytes, hace una **copia privada** y marcada en la raíz de expedientes (origen `MIGRACION`, con huella). Si no, lo deja como enlace heredado "por actualizar".
  - `--limite N` y `--usuario <cédula>` (repetible) para ir por partes.
  - Es idempotente: lo ya registrado se salta antes de tocar Drive. Si la transacción falla, borra la copia.
  - **Nunca** borra las columnas viejas ni cambia los permisos del archivo original.
- **Enlaces públicos viejos:** `scripts/revocar-enlaces-publicos-drive.ts` (F0). La simulación encontró 391 archivos públicos; `--apply` solo con aprobación.

## Catálogo base

Cada empresa recibe este catálogo al consultar por primera vez (`asegurarCatalogo`, idempotente: nunca toca tipos existentes). Todo es editable después.

| Código | Nombre | Categoría | Vence | Obligatorio por defecto |
|---|---|---|---|---|
| `CONTRATO_LABORAL` | Contrato laboral firmado | Contratación | No | Operario, supervisor, jefe |
| `OTROSI` (varios) | Otrosí o modificación del contrato | Contratación | No | — |
| `DOCUMENTO_IDENTIDAD` | Documento de identidad | Identificación y hoja de vida | No | Todos los internos |
| `HOJA_VIDA` | Hoja de vida | Identificación y hoja de vida | No | Todos los internos |
| `CERT_EPS`, `CERT_ARL`, `CERT_PENSION`, `CERT_CAJA` (sistema) | Certificados de afiliación | Seguridad social | No | Todos los internos |
| `EXAMEN_INGRESO` (sistema) | Certificado de aptitud del examen de ingreso | Salud ocupacional | No | Operario |
| `CURSO_SALVAMENTO_ACUATICO` (sistema) | Curso de salvamento acuático | Formación | Sí, aviso 30 días | Función SALVAVIDAS |
| `CURSO_ALTURAS` (sistema) | Curso de trabajo en alturas | Formación | Sí, aviso 30 días | — |
| `CERT_LABORAL`, `CERT_ACADEMICO` (varios) | Certificaciones laborales y académicas | Formación | No | — |
| `TERMINACION_CONTRATO` (varios) | Terminación o liquidación del contrato | Retiro | No | Operario, supervisor, jefe (solo inactivos) |
| `OTRO` (varios) | Otro documento | Otros | No | — |

Sobre el examen de ingreso: por la Resolución 2346 de 2007 el empleador recibe el **certificado de aptitud**, no la historia clínica. Así se describe el tipo.

## Auditoría

Todos los eventos van en `AuditoriaEvento`, módulo `PERSONAL`.

**Expediente** (entidad `ExpedienteLaboral`, `entidadId` = cédula):
- Estrictos, dentro de la transacción: `CREAR`, `REEMPLAZAR`, `EDITAR`, `ANULAR` y `PURGAR`. También el `EDITAR` que deja un certificado por actualizar.
- De mejor esfuerzo: `CONSULTAR_DOCUMENTO` y `DESCARGAR_DOCUMENTO`.

**Catálogo** (entidad `TipoDocumentoLaboral`): `CREAR` y `EDITAR`, solo con los campos que cambiaron.

## Ficha MCP

| Campo | Contenido |
|---|---|
| Módulo | `expedientes` (`expedientes.ver`, `expedientes.cargar`, `expedientes.anular`, `expedientes.configurar`) |
| Operaciones | Listar expedientes con resumen; ver un expediente; ver versiones e historial; abrir o descargar archivos; subir, reemplazar, corregir, anular y purgar documentos; configurar tipos |
| ¿Exponer? | **No, ninguna.** Contratos, cédulas, afiliaciones, certificados médicos y de cursos son datos personales y sensibles (Ley 1581 de 2012). La guía bloquea datos sensibles y descargas de archivos. Tampoco el resumen de cumplimiento: dice qué le falta a una persona concreta |
| Herramientas | Ninguna |
| Scope / Riesgo / Confirmación | No aplica (bloqueado) |
| Auditoría | Ver "Auditoría" arriba. Sin MCP no hay `McpInvocacion` |
| Minimización | Ya aplica en la API: nunca `driveFileId` ni sha256; los anulados solo para quien puede anular |
| Pruebas | `tests/unit/mcp-catalogo.unit.test.ts` (decisión registrada) |

La decisión está en `DECISIONES_POR_MODULO.expedientes` (`src/mcp/catalogo.ts`).

## Puesta en producción (pendiente; la hace el equipo)

1. Decidir los puntos de abajo.
2. Crear la raíz de Drive con `npx tsx scripts/crear-carpeta-expedientes.ts --crear`, desde `contorlapp_backend`, con las credenciales de producción.
3. Poner `DRIVE_EXPEDIENTES_ROOT_ID` en el servicio de la API.
4. Aplicar la migración (`prisma migrate deploy`). Es aditiva y sin datos.
5. La F0 (proxy web validado y marca `expediente`) debe estar publicada antes, o junto con esta fase.
6. Publicar la web y la APK (las pantallas de la F3 y la F4).
7. Soportes heredados: correr `npx tsx scripts/migrar-soportes-operario-expediente.ts` (simulación), revisar la lista y, **con aprobación**, `--apply` (se puede empezar con `--limite 5`).
8. Enlaces públicos: `npx tsx scripts/revocar-enlaces-publicos-drive.ts` (simulación) y, **con aprobación**, `--apply`. Conviene hacerlo después del paso 7: un soporte que la migración no pudo copiar queda como enlace heredado y, sin enlace público, solo se abre con una cuenta que tenga acceso a ese archivo.

## Decisiones pendientes (no están en el código)

1. **Compartir la raíz de Drive:** ¿se comparte, solo lectura, con una cuenta de la empresa, para continuidad y respaldo?
   - Recomendado: sí, con una sola cuenta y nunca por enlace.
   - Hoy solo la ve la cuenta de servicio.
2. **Obligatorios del catálogo base:**
   - Qué funciones exigen el curso de alturas (hoy ninguna).
   - Si los cursos vencen y con cuántos días de aviso (hoy sí, 30 días).
   - Si el gerente debe tener contrato en el expediente (hoy no se le exige).
3. **Retención** de expedientes de ex trabajadores: no se borra nada automáticamente mientras no se defina. La purga es solo para errores.
4. **Legal (asesor):** autorización del trabajador para el tratamiento de datos sensibles (Ley 1581 de 2012) y política de retención.

## Desviaciones del plan

- **`reemplazaAId` no es único.** Si lo fuera, anular un reemplazo y volver a reemplazar la versión restaurada chocaría con la fila anulada. Dos reemplazos simultáneos ya los frena el candado más la actualización condicional (409).
- **`TERMINACION_CONTRATO`** se exige a operario, supervisor y jefe inactivos, no al gerente. El contrato tampoco se le exige.

## Pruebas

- Backend, reglas del estado (función pura): `npx jest tests/unit/expediente-estado.unit.test.ts --runInBand`
- Backend, permisos (defaults, implicaciones, no delegables, matriz): `npx jest tests/unit/expediente-permisos.unit.test.ts --runInBand`
- Backend, rutas por HTTP (roles, purga, cabeceras del archivo, subida y temporal): `npx jest tests/unit/expediente-http.unit.test.ts --runInBand`
- Backend, borrar usuario con expediente: `npx jest tests/unit/jerarquia-roles.unit.test.ts --runInBand`
- Con base real:

  ```
  TEST_DATABASE_URL=<base con "test"> npx jest tests/integration/expediente-laboral.db.test.ts --runInBand
  ```

  Cubre versiones, anular que restaura, purga, triggers y CHECK, alcance por empresa y jerarquía, duplicados, interruptores, afiliación por actualizar, concurrencia con limpieza de Drive, `Restrict` y cambio de rol. También las integraciones: enlaces de la carga masiva, migración de soportes (simulación, copia, enlace, error, idempotencia, limpieza de la copia), avisos de vencimiento, columna de la planilla y aviso de plaza de salvavidas.
  Nunca la base de desarrollo.
- App, modelo (parseo, textos, filtros, planilla, datos del operario, avisos de plaza): `flutter test test/expediente_laboral_model_test.dart`
- App, pantallas (acciones según permisos, anulados y purga, filtros, letra al 200 %, guías de accesibilidad, lista con filtros): `flutter test test/expediente_widgets_test.dart`
- App, columna de la planilla: `flutter test test/planilla_usuarios_widgets_test.dart`
