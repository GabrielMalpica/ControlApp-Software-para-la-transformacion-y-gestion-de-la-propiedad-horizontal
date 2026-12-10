# Planilla de personal (vista de tabla de usuarios)

Estado (2026-10-22): implementada con pruebas de backend (servicio y alcance),
de la lógica pura del frontend y del widget. No se ha probado todavía con una
sesión real de gerente contra el backend: solo con datos de ejemplo en el
navegador.

## Qué resuelve

Sacar rápido los datos del personal para copiarlos y pegarlos en Excel. Es una
tabla tipo hoja de cálculo con **todos los datos de cada persona** y una
columna de **días para vacaciones** conectada con Asistencia.

Está en dos lugares, con el selector **Lista / Tabla (todos los datos)** arriba
de la pantalla:

- **Gestión de usuarios** (`ListaUsuariosPage`): respeta los mismos filtros de
  rol, conjunto y búsqueda que la lista.
- **Usuarios del conjunto** (`UsuariosConjuntoPage`): el administrador y las
  personas **activas** del conjunto (las mismas de la lista), agrupadas por rol
  por defecto.

## Columnas

Nombre, Cédula, Rol, Estado, Conjunto(s), Plaza, Funciones, Teléfono, Correo,
Dirección, Contacto de emergencia, Parentesco del contacto, Teléfono del
contacto, Fecha de nacimiento, Edad, Fecha de ingreso, Antigüedad, **Días para
vacaciones**, Últimas vacaciones, Fecha de retiro, Tipo de contrato, Jornada,
Patrón de media jornada, Día de descanso (del período de disponibilidad que
rige hoy), EPS, Fondo de pensiones, ARL, Caja de compensación, Tipo de sangre,
Estado civil, Número de hijos, Padres vivos, Tallas (camisa, pantalón,
calzado), Curso de alturas, Curso de salvamento acuático, Examen de ingreso,
**Expediente laboral** y Observaciones.

Las definiciones viven en `lib/utils/planilla/planilla_tabla.dart`
(`columnasPlanilla`); el texto de cada celda es el mismo que se copia.

`Usuario.nombre` es el **nombre completo**: el apellido no va aparte (decisión
del 2026-10-22, para no tocar búsquedas, PDF ni cargas masivas).

Solo los **operarios** tienen fecha de ingreso, retiro, cursos, examen,
observaciones, funciones y plazas (modelo `Operario`). Para los demás roles
esas celdas quedan vacías.

**Expediente laboral** (`docs/expediente-laboral.md`): semáforo y resumen,
por ejemplo "Incompleto · 8 de 11 obligatorios · 1 vencido".
- El backend agrega `expediente` a cada fila solo si quien consulta tiene
  `expedientes.ver`. Sin el permiso el campo no viene y la tabla no ofrece la
  columna (ni en el menú de columnas).
- "No aplica" para roles sin expediente (administrador) y "—" para quien
  tiene expediente pero quien consulta no puede verlo (un rol superior).
- Nunca trae documentos ni enlaces: solo los conteos.

## ARL, caja de compensación y contacto de emergencia

Datos de hoja de vida de cualquier usuario, todos **opcionales**
(migración `20261022130000_usuario_hoja_vida`):

| Campo (`Usuario`) | Tipo | Dónde se llena |
|---|---|---|
| `arl` | Lista (enum `ARL`): Sura, Positiva, Colmena, Seguros Bolívar, AXA Colpatria, La Equidad, Seguros Alfa, HDI (antes Liberty), Mapfre, Aurora | Crear/editar usuario, edición rápida del administrador, carga masiva |
| `cajaCompensacion` | Lista (enum `CajaCompensacion`): las 42 cajas del país | Igual |
| `contactoEmergenciaNombre` | Texto, hasta 120 | Igual |
| `contactoEmergenciaParentesco` | Texto libre, hasta 60 (madre, esposo, vecina…) | Igual |
| `contactoEmergenciaTelefono` | Texto: números, espacios, `+`, `-`, paréntesis; de 7 a 15 números | Igual |

- **Formularios** (`CrearUsuarioPage`, `EditarUsuarioPage`): ARL y caja van en
  "Información familiar y salud" con buscador y opción "Sin … registrada" para
  borrarlas; el contacto va en su propia tarjeta. Si se escribe el nombre del
  contacto se pide el teléfono, y al revés. Widgets compartidos en
  `lib/widgets/usuario/hoja_vida_campos.dart`; nombres para mostrar en
  `lib/utils/enums/hoja_vida_etiquetas.dart`. El texto vacío se envía como
  `null` (así se borra un dato guardado).
- **Detalle** (`DetalleUsuarioPage`): ARL y caja en "Información familiar y
  salud" y una sección "Contacto de emergencia".
- **Backend**: `CrearUsuarioDTO`, `EditarUsuarioDTO` y `EditarAdministradorDTO`
  (`contactoEmergenciaCampos` en `src/model/Usuario.ts`), `usuarioPublicSelect`
  (lista de usuarios, de donde salen editar y detalle), auditoría de cambios
  (`usuarioAuditoriaSelect`) y `GET /meta/enums/usuario` (`arl`,
  `cajaCompensacion`). **No** se agregaron a `usuarioSinContrasenaSelect`
  (ficha del conjunto), para no mostrar el contacto de emergencia en más
  pantallas de las necesarias.
- **Carga masiva de conjuntos** (hoja Operarios): columnas "Contacto de
  emergencia", "Parentesco del contacto" y "Teléfono del contacto" después de
  "Padres vivos", y "ARL" y "Caja de compensación" con lista después de "Fondo
  de pensiones". Son opcionales: un archivo viejo sin esas columnas sigue
  sirviendo. La plantilla versionada (`docs/plantillas/plantilla_conjunto.xlsx`)
  se regenera con `npx tsx scripts/generar-plantilla-conjunto.ts` desde
  `contorlapp_backend`.
- Agregar una ARL o caja nueva: valor nuevo en el enum de
  `prisma/schema.prisma` (migración) y su nombre en `hoja_vida_etiquetas.dart`;
  mientras tanto la app lo muestra con mayúscula inicial.

## Días para vacaciones

Cada año, en el **aniversario de la fecha de ingreso**, a la persona le tocan
vacaciones. Lógica pura en `lib/utils/planilla/vacaciones_planilla.dart`
(`calcularEstadoVacaciones`).

Fuentes:

- **Asistencia**: cada día marcado con el concepto de vacaciones (código `V`
  del catálogo por defecto, o un concepto de la empresa cuyo nombre diga
  "vacaciones"). Se registra día por día (`RegistroAsistencia`); el backend los
  junta en rangos `desde..hasta`. Dos días de vacaciones separados por hasta 2
  días sin marcar (un fin de semana o un festivo con otro concepto) son el mismo
  rango. Se envían los últimos 400 días y todo lo programado hacia adelante.
- **Hoja de vida**: `Operario.fechaUltimasVacaciones` (se llena al crear el
  operario o en la carga masiva), si no es futura.

Se evalúa en este orden; gana el primero que aplique:

| Estado | Cuándo | Texto de la celda |
|---|---|---|
| Sin fecha de ingreso | No tiene fecha de ingreso (todos los que no son operarios). Para el administrador (cliente) dice "No aplica". | `Sin fecha de ingreso` |
| Retirado | Fecha de retiro hoy o antes. | `Retirado el 03/05/2026` |
| De vacaciones | Hoy cae en un rango de vacaciones. | `De vacaciones hasta el 15/11` |
| Programadas | Hay un rango de vacaciones que empieza después de hoy. | `Programadas del 10/12 al 24/12 · en 49 días` |
| Primer año | Aún no cumple su primer aniversario. | `Primer año · le tocan en 161 días` |
| Ya tomó | Algún día de vacaciones (o la fecha de últimas vacaciones) es igual o posterior al último aniversario. | `Ya tomó las de este año · faltan 191 días` |
| Pendientes | Cumplió otro año y no ha tomado vacaciones desde ese aniversario. | `Pendientes desde el 01/05/2026 · hace 174 días` (el mismo día: `Le tocan desde hoy`) |

"Faltan N días" siempre cuenta hasta el **próximo aniversario** de ingreso.
Quien entró un 29 de febrero cumple el 28 en los años no bisiestos. La celda
se colorea según el estado (pendientes en rojo, de vacaciones en amarillo,
programadas en azul, al día en verde).

Aproximaciones deliberadas:

- Solo se mira el **período actual** (desde el último aniversario). No se
  acumulan períodos anteriores sin vacaciones: Asistencia solo tiene historia
  desde que se empezó a usar, y los años viejos parecerían pendientes sin
  serlo.
- Vacaciones tomadas **por completo antes** del aniversario (anticipadas) no
  cuentan para el período nuevo; si el rango termina el día del aniversario o
  después, sí.
- No se cuentan días hábiles ni cuántos días de vacaciones lleva: solo si las
  tomó.

## Cómo se usa la tabla

- **Un solo scroll**: la tabla es un sliver dentro del `CustomScrollView` de la
  página (sin scroll vertical propio). La fila de títulos queda fija arriba;
  las columnas se desplazan juntas hacia los lados con la barra bajo los
  títulos, las flechas del aviso amarillo o deslizando. La primera columna
  visible queda fija a la izquierda.
- **Esconder columnas**: botón **Columnas (N de M)**, abre debajo del botón un
  menú con casillas, "Mostrar todas" y "Orden original". La última columna
  visible no se puede ocultar.
- **Reordenar**: arrastrar el título de una columna sobre otra (queda en su
  lugar: antes si venía de la derecha, después si venía de la izquierda). Con
  mouse se arrastra de inmediato; con el dedo hay que **mantener presionado**
  primero, así deslizar sigue moviendo la tabla. Cerca del borde la tabla se
  desplaza sola. Las flechas del menú de columnas hacen lo mismo sin arrastrar.
- **Agrupar**: Sin agrupar / Por conjunto / Por rol, con encabezado y conteo
  (`Bosque · 12 personas`). Por conjunto, quien está en varios aparece en cada
  uno (sus conjuntos vinculados y los de sus plazas); quien no tiene ninguno va
  al final en "Sin conjunto".
- **Copiar**: el texto de las celdas se puede seleccionar (la página va en un
  `SelectionArea`; títulos y botones no se seleccionan). **Copiar tabla** copia
  lo que se ve (títulos, títulos de grupo y filas) separado por tabuladores,
  listo para pegar en Excel o Google Sheets. El botón al inicio de cada fila
  copia esa fila con sus títulos. Tabuladores y saltos de línea dentro de un
  dato se cambian por espacios, y un dato que empieza con `=`, `+`, `-` o `@`
  lleva un espacio delante para que Excel no lo tome como fórmula.
- **Se recuerda por dispositivo** (SharedPreferences, con try/catch): columnas
  ocultas, orden y agrupación, por separado para la gestión general
  (`planilla_usuarios_v1_general`) y la del conjunto
  (`planilla_usuarios_v1_conjunto`). Lo guardado de versiones anteriores se
  corrige solo: columnas que ya no existen se descartan y las nuevas aparecen
  junto a la que las precede por defecto.

## Backend

`GET /gerente/usuarios/planilla` (opcional `?conjuntoId=<nit>`), permiso
`usuarios.gestionar`, en `PlanillaPersonalService`
(`src/services/PlanillaPersonalService.ts`).

- Las mismas personas de `GET /gerente/usuarios`
  (`whereUsuariosDeEmpresa`, compartido con `GerenteService.listarUsuarios`),
  sin residentes.
- Select explícito (`planillaSelect`): nunca `contrasena`, `versionSesion` ni
  URLs de archivos. Las fechas salen como día (`yyyy-MM-dd`, componentes UTC,
  igual para fechas guardadas a medianoche UTC o de Bogotá); "hoy" se calcula
  en America/Bogota.
- Alcance (`alcanceConjuntos`): un administrador con el permiso solo recibe
  personas de sus conjuntos y solo ve esos conjuntos en las filas. Los conjuntos
  de otra empresa nunca salen en las filas (un administrador compartido entre
  empresas no los revela).
- Con `conjuntoId`: el administrador del conjunto y sus operarios (vinculados o
  en una plaza activa). Un conjunto de otra empresa o fuera del alcance
  responde 404.

### Ficha MCP

| Campo | Contenido |
|---|---|
| Módulo | `usuarios` (`usuarios.gestionar`) |
| Operaciones | Leer la planilla de personal; crear o actualizar en lote la hoja de vida de operarios |
| ¿Exponer? | **Solo escritura de la hoja de vida** (desde 2026-12-10). La planilla no se expone. La IA escribe los valores que le da el gerente, pero nunca se los devuelve: el impacto solo nombra los campos ("EPS, ARL, talla de camisa") y la cédula sale enmascarada |
| Herramientas | `previsualizar_hoja_vida_operarios` (hasta 200 filas `crear` o `actualizar`; el operario se indica por `operarioRef` o por cédula) → `confirmar_operacion` |
| Scope / Riesgo | `personal:hoja_vida` (opcional y sensible: no viene en los permisos de lectura). Aprobación en la app si son más de 10 filas o alguna registra una fecha de salida |
| Fuera del MCP | Rol, estado activo, contraseña, empresa, conjuntos de un operario existente y documentos del expediente laboral |
| Auditoría | `AuditoriaEvento` PERSONAL (`usuarioAuditoriaSelect`); la bitácora del MCP redacta los valores (`CAMPOS_REDACTADOS` en `src/mcp/bitacora.ts`) |
| Minimización | Ya aplica en la app: sin contraseña ni datos de sesión; el contacto de emergencia no está en la ficha del conjunto. Por MCP: nada de la hoja de vida sale hacia la IA |
| Pruebas | `tests/unit/planilla-personal.unit.test.ts`, `tests/unit/usuario-hoja-vida.unit.test.ts`, `tests/unit/mcp-modulos.unit.test.ts`, `tests/integration/mcp-modulos.db.test.ts` |

La decisión está en `DECISIONES_POR_MODULO.usuarios` (`src/mcp/catalogo.ts`).

## Pruebas

- Backend: `npx jest tests/unit/planilla-personal.unit.test.ts tests/unit/mcp-catalogo.unit.test.ts --runInBand`
- Backend, ARL/caja/contacto (DTOs, edición rápida, carga masiva y plantilla):
  `npx jest tests/unit/usuario-hoja-vida.unit.test.ts tests/unit/conjunto-excel.unit.test.ts --runInBand`
- Frontend, ARL/caja/contacto (etiquetas, modelo, teléfono, tarjeta del
  formulario): `flutter test test/hoja_vida_usuario_test.dart`
- Frontend, lógica pura (vacaciones, columnas, agrupación, copiar): `flutter test test/planilla_usuarios_test.dart`
- Frontend, widget (menú de columnas, arrastrar con mouse y con el dedo,
  agrupar, copiar, preferencias, letra al 200 %, accesibilidad):
  `flutter test test/planilla_usuarios_widgets_test.dart`
