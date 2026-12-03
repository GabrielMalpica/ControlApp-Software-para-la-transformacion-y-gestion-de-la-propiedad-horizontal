# Convenciones de seguridad de ControlApp

Este documento complementa `AGENTS.md`. La fuente de verdad ejecutable está en
`contorlapp_backend/src/index.ts`, `contorlapp_backend/src/routes/Rutas.ts`, los routers de
`contorlapp_backend/src/routes/` y el singleton de Prisma de
`contorlapp_backend/src/db/prisma.ts`.

## Autenticación y autorización

La API aplica defensa en profundidad:

1. `authRequiredUnlessPublic` se instala antes de `Rutas.ts` y cierra cualquier ruta nueva que no
   esté expresamente en la allowlist pública.
2. Cada router declara `authRequired`, el rol con `requireRoles(...)` y el permiso de negocio con
   `requirePermission(...)` según corresponda.
3. Antes del controller se aplica el scope del recurso con `requireEmpresaScope`,
   `requireConjuntoScope`, `requireBodyConjuntoScope`, `requireSelfScope` o
   `requireResourceScope`.

La allowlist (`isPublicRequest` en `src/middlewares/auth.middleware.ts`) se limita a `GET /`,
`GET /ping`, `POST /auth/login`, `POST /auth/recuperar-contrasena` (responde 410), `POST /auth/refresh`
y `POST /auth/logout` (se autentican con la cookie de sesión o un bearer opcional),
`GET /commerce/catalogo*` y las rutas server-to-server firmadas (webhooks de WooCommerce y Factus,
plugin de archivos y plugin de pagos de la tienda, cada una con su HMAC o llave). El catálogo usa
`authOptional` para personalizar una respuesta si llega un token válido. Todo lo demás requiere
bearer JWT.

## Sesiones

- El JWT se firma y verifica solo en `src/utils/jwtSesion.ts`: HS256, `iss` y `aud`
  `controlapp-api`, `jti` y `sv` (versión de sesión). Un token de otro emisor o audiencia (por
  ejemplo el futuro MCP, que usará otra clave) se rechaza.
- En cada petición `authRequired` contrasta el token con la BD (`SesionService`, caché de 30 s):
  usuario existente y `activo`, mismo `rol` y misma `Usuario.versionSesion`. Subir esa versión
  (`cerrarTodasLasSesiones`) cierra las sesiones en todos los dispositivos; se hace al cambiar la
  propia contraseña, al restablecerla otro usuario y con `POST /auth/logout-todas`.
- Con `requiereCambioContrasena` el token solo sirve para `GET /auth/me`,
  `POST /auth/cambiar-contrasena-inicial` y cerrar sesión (403 `CAMBIO_CONTRASENA_REQUERIDO`).
- El login rechaza usuarios inactivos (después de validar la contraseña, para no revelar si existen).
- `POST /auth/logout` revoca el `jti` del token y la cookie web.
- La recuperación con correo + cédula está desactivada (410 `RECUPERACION_DESACTIVADA`): quien
  conocía esos dos datos tomaba la cuenta. La restablece un usuario con `usuarios.gestionar` sobre
  roles inferiores al suyo (un gerente, sobre cualquiera); queda temporal y se audita en
  `AuditoriaEvento` (módulo `SEGURIDAD`).

Ejemplo de ruta protegida, siguiendo `src/routes/Cronograma.ts`:

```ts
router.use("/conjuntos/:nit", authRequired, requireConjuntoScope("nit"));

router.get(
  "/conjuntos/:nit/cronograma",
  requireRoles("gerente", "jefe_operaciones", "administrador"),
  requirePermission("cronograma.ver"),
  controller.listar,
);
```

No se debe confiar únicamente en el cierre global: la declaración de rol, permiso y scope sigue
siendo obligatoria en cada operación.

## Identidad del tenant y scope

La empresa se obtiene exclusivamente de `req.user.empresaId` y se vuelve a contrastar contra la
tabla del rol mediante `PermissionService.resolveEmpresaIdForUser`. No se acepta identidad de
tenant desde `x-empresa-id`, `x-nit`, `x-admin-id`, `x-conjunto-id` ni query `nit`. Un identificador
de path o body sirve para seleccionar un recurso, nunca para establecer autorización.

Para evitar enumeración entre tenants, un recurso ajeno se responde como no encontrado. Toda
consulta por `:id`, `:nit`, `:conjuntoId`, `:operarioId` o equivalente debe incluir el filtro de
empresa/conjunto, incluso si el middleware ya lo comprobó. Ejemplo de handler:

```ts
async function obtenerMaquinaria(req: Request, res: Response) {
  const empresaId = await empresaIdAutenticada(req);
  const maquinaria = await prisma.maquinaria.findFirst({
    where: { id: Number(req.params.id), empresaId },
  });
  if (!maquinaria) throw httpError(404, "Recurso no encontrado");
  res.json(maquinaria);
}
```

Las relaciones indirectas también deben quedar dentro del mismo tenant. Antes de asignar un
operario, supervisor, maquinaria, tarea, solicitud o elemento de inventario se comprueba que el
recurso y su conjunto pertenecen a la empresa autenticada. Nunca se debe usar el primer registro de
empresa o rol como fallback. `TareaService` valida en una sola frontera el conjunto, su
ubicación/elemento y las asignaciones humanas; `ReporteService` recibe obligatoriamente la empresa
autenticada y aplica el mismo filtro a agregaciones y detalles.

### Alcance por rol de las tareas

Dentro de la empresa, cada rol lee y modifica solo ciertas tareas (`src/services/TareaServices.ts`):

| Rol | Lee (`GET /tarea`, `GET /tarea/:id`) | Modifica (editar, eliminar, corregir cierre) |
| --- | --- | --- |
| gerente, jefe de operaciones | toda la empresa | toda la empresa |
| administrador | sus conjuntos | sus conjuntos; no puede mover una tarea a un conjunto ajeno |
| supervisor | las que tiene a cargo (`Tarea.supervisorId`) | las que tiene a cargo |
| operario | las suyas publicadas | nunca por estas rutas (403); inicia y cierra por las suyas |
| otro rol | 403 | 403 |

`alcanceMutacionTareasPorRol` reutiliza `alcanceTareasPorRol`: nadie modifica una tarea que no
puede ver, y una fuera de alcance responde 404 "Recurso no encontrado", igual que si no existiera.
Lo aplican `PATCH`/`DELETE /tarea/:id`, `POST /tarea/:id/corregir-cierre`,
`PATCH`/`DELETE /gerente/tareas/:tareaId` y `PATCH /tarea-correctiva/tareas/:id`. El permiso
(`tareas.crear`, `cronograma.correctivas_programar`, `tareas.editar_cierre`) lo sigue exigiendo la
ruta; el alcance solo acota sobre qué tareas se usa. Si una edición cambia el conjunto, el destino
también debe estar en el alcance (`exigirConjuntoDestinoEnAlcance`).

Al crear una tarea (`POST /tarea`, `POST /gerente/tareas`, `POST /gerente/tareas/reemplazo`,
`POST /tarea-correctiva/conjuntos/:nit/tareas`), el supervisor que no elige supervisor queda a cargo
(`conSupervisorPorDefecto`); si no, no podría mover ni editar la correctiva que acaba de crear en su
cronograma. `GerenteService` sin actor (llamadas internas, p. ej. revertir una tarea recién creada)
solo filtra por empresa; las rutas HTTP siempre le pasan el actor.

Los ids que llegan al crear o editar deben ser de la tarea (`validarRelacionesDeTarea`): la
ubicación del conjunto, el elemento de esa ubicación, el supervisor de la empresa y los operarios de
la empresa asignados al conjunto (los que ofrece el formulario). Si no, 404 "Recurso no encontrado".
`POST /tarea` revisa todo; `PATCH /gerente/tareas/:tareaId` y `PATCH /tarea-correctiva/tareas/:id`
solo lo que cambia (una tarea con datos antiguos se sigue moviendo de horario) y, si cambia el
conjunto, todo lo que queda en ella. Al crear por `GerenteService` (`/gerente/tareas`,
`/gerente/tareas/reemplazo`, `/tarea-correctiva/conjuntos/:nit/tareas`) el conjunto debe estar en el
alcance del actor (`exigirConjuntoDestinoEnAlcance`: el administrador, solo los suyos), antes de
consultar la agenda. Sin empresa (el cronograma, que parte de datos del conjunto) no se revisa.

`GET /tarea-correctiva/conjuntos/:nit/tareas` lleva el mismo tope de `GET /tarea`: `limite`
opcional de 1 a 500 (por defecto 500, más → 400), en orden `fechaInicio asc, id asc`.

## Validación, errores y Prisma

- Los parámetros, query y body externos se validan con Zod en el controller o middleware de
  frontera. Los servicios reciben valores ya tipados y aplican reglas de negocio.
- Se usa únicamente `src/db/prisma.ts`. No se crean `PrismaClient` ad hoc.
- Las escrituras relacionadas que deben ser atómicas usan `$transaction`.
- Los mensajes al cliente son accionables, pero no exponen stack, SQL, secretos ni nombres de
  variables de entorno. El log de producción omite el mensaje interno no controlado.
- El body JSON global está limitado a 1 MB.

PostgreSQL RLS no está implementado. Por ello, el scope de aplicación descrito arriba es obligatorio
en middleware y consulta. Si se añade RLS, debe usar contexto de transacción verificable y pruebas
de aislamiento antes de considerarse una capa adicional; nunca debe reemplazar estos filtros.

## Archivos y Google Drive

`src/middlewares/upload_evidencias.ts` acepta solo `.jpg`, `.jpeg`, `.png` y `.pdf`. Extensión y MIME
deben coincidir (AND), y después de Multer se validan magic bytes de JPEG, PNG o PDF. El límite es
10 MB por archivo y 10 archivos por petición. Las evidencias y la ruta del jefe de operaciones
reutilizan este middleware; la carga del mapa usa `uploadImagenMemoria` con validación JPEG/PNG.
Las importaciones Excel conservan un middleware separado, limitado a un archivo de 10 MB y a los
tipos esperados. No se deben crear instancias de `multer({ dest: ... })` sin filtro. Todo archivo
temporal debe eliminarse en `finally`, tanto en éxito como en error. Cada subida envuelve su
middleware con `conTopeDeTamano(handler, MB, "El archivo")`, que responde 413 con el tope de esa
subida (evidencias 10 MB, foto de inventario 5 MB, comprobantes 25 MB…); el mensaje global de
`src/index.ts` no da cifra porque no sabe qué subida falló.

Drive usa el scope mínimo `drive.file` y ya no crea permisos `type: "anyone"`. Las URLs almacenadas
apuntan a archivos privados y no se muestran directo: la app los lee por el backend, que revisa
quién pide qué. No se debe volver a hacer público un archivo para resolver nada.

- `GET /evidencias/:fileId` solo sirve archivos de una entidad que el usuario ya puede ver
  (`EvidenciaAccesoService`). Las cabeceras de caché (30 días) se ponen después de leer Drive, así
  un error no queda guardado en el navegador.
- `GET /commerce/web/archivos/:fileId` (Solicitudes de la web) solo sirve archivos que estén en
  `raíz/Página web/{caso}/{carpeta}/` (`esArchivoDePaginaWeb`, compara ids de carpeta, no nombres);
  con cualquier otro id responde 404 sin bajarlo.
- Los archivos marcados con `appProperties.controlapp = "expediente"` (documentos laborales) nunca
  salen por `getEvidenciaStream` ni `getEvidenciaBuffer` (404), aunque una tarea cite su enlace:
  solo los sirve su propia ruta, que revisa los permisos del expediente.
- Expediente laboral (`docs/expediente-laboral.md`): raíz de Drive propia
  (`DRIVE_EXPEDIENTES_ROOT_ID`, sin ella 503; nunca la de evidencias), la API nunca devuelve el id
  de Drive ni la huella, el archivo sale con `Cache-Control: no-store`, y los permisos
  `expedientes.*` no se pueden delegar a operario, administrador ni residente
  (`PERMISOS_NO_DELEGABLES`). La historia la protege la base (triggers y `CHECK`).
- Antes de agosto de 2026 algunos archivos se publicaron como "cualquiera con el enlace".
  `npx tsx scripts/revocar-enlaces-publicos-drive.ts` (desde `contorlapp_backend`) los cuenta en
  simulación; con `--apply` les quita ese permiso (`--limite N` para probar con pocos). El
  2026-12-02 la simulación encontró 391, todos creados antes de agosto de 2026.

## Secretos y despliegue

- Los secretos solo se inyectan por entorno; `.env` real permanece ignorado y no se modifica.
- `.env.example` enumera nombres y valores ficticios, incluidos `REDIS_URL`,
  `GOOGLE_CREDENTIALS`, `DRIVE_EVIDENCIAS_ROOT_ID`, credenciales WooCommerce y
  `SEED_DEFAULT_PASSWORD`.
- WooCommerce exige HTTPS en todos los entornos porque usa Basic Auth.
- En Flutter web el JWT vive solo en memoria y dura `JWT_WEB_MINUTOS` (15 por defecto).
  `SharedPreferences` conserva datos no secretos del perfil, pero nunca el token. Antes de que venza,
  o tras una recarga, `SessionService.getToken()` lo renueva con `POST /auth/refresh`, que usa la
  cookie HttpOnly `ca_sesion` (path `/auth`, rotativa: reusar una vieja revoca la familia; ver
  `SesionRefresh`). La renovación exige un `Origin` permitido (CSRF). La cookie solo viaja si
  frontend y API son del mismo sitio (p. ej. `app.dominio` y `api.dominio`) con
  `AUTH_COOKIE_SAMESITE=lax`; en sitios distintos hace falta `none` y Safari puede bloquearla, y
  entonces la app pide iniciar sesión al recargar o cuando vence el token. Móvil conserva
  `flutter_secure_storage` y un token de 8 h.
- La web manda una Content-Security-Policy desde `web/.htaccess` (scripts solo del build, el
  arranque por hash, CanvasKit y ZXing por URL exacta; `connect-src` limitado a la API y a lo que
  carga Flutter). Por ahora la parte completa va en `Report-Only`. Ver "Content-Security-Policy"
  en `actualizacion-web.md`.
- Cada escritura y cada lectura fallida deja una línea JSON `tipo:"acceso"` en el log (ruta con ids
  enmascarados, estado, usuario, rol, IP, origen, User-Agent, `X-Request-Id`). Las escrituras tienen
  además un tope por usuario (300 cada 15 min).
- Un build desplegado de Flutter debe recibir
  `--dart-define=API_BASE_URL=https://...`; `EMPRESA_NIT` también se configura con
  `--dart-define=EMPRESA_NIT=...`. No existe una URL Railway ni un NIT productivo por defecto.

## Integridad de comercio

Un residente no puede ejecutar `PENDIENTE_PAGO -> PAGADO`. La confirmación de pago deberá provenir
de un webhook firmado o de una consulta server-to-server; los stubs `verificarPagoEnWooCommerce` y
`validarWebhookWooCommerce` están marcados `TODO` en `CommerceLifecycleService.ts`.

Los puntos solo se acumulan al pasar de `RECIBIDO` a `ENTREGADO`, con entrega verificable y una sola
vez. Los ajustes manuales están limitados a 100 000 puntos en valor absoluto, no incluyen un
autoajuste especial para el actor y generan trazabilidad en `AuditoriaEvento`.

## Integraciones de IA (MCP)

- Solo gerentes con `Gerente.mcpHabilitado`, revisado en el servidor en cada llamada. Ningún otro rol, aunque tenga los mismos permisos en la app.
- El MCP es un servicio aparte con su propia clave (ES256), emisor y audiencia. Sus tokens no sirven en la API ni los de la API en el MCP. Nunca hay passthrough de tokens.
- Las herramientas solo llaman casos de uso de `src/aplicacion/`, que reutilizan los services y las mismas políticas de permiso y alcance. Nada de SQL ni llamadas genéricas a la API.
- Por MCP no se elimina nada, ni se tocan permisos, roles, credenciales, pagos, residentes o documentos. Las personas salen como referencias opacas, nunca con su cédula.
- Toda decisión de exposición de un módulo sigue `docs/mcp/MCP_INTEGRATION_GUIDELINES.md`. Arquitectura completa en `docs/mcp/arquitectura.md`.
