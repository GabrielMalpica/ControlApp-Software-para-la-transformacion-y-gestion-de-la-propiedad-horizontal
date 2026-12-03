# Informe detallado personalizable (PDF)

El PDF "Detallado" de Reportes → pestaña **Informes** se arma en el backend con
pdfkit, en segundo plano. Antes de generarlo, un panel deja elegir qué tareas
entran, qué se muestra de cada una, cómo se organiza y cuántas fotos lleva.
Pensado para clientes que pasan auditorías: el informe es rastreable (ID en cada
página, con quién lo generó), dice si está filtrado y trae cumplimiento,
novedades y anexo. Por ahora no lleva hoja de firmas ni aprobación.

## Quién lo usa

- Gerente, supervisor y **administrador del conjunto** (los que ya tenían la
  pestaña Informes con descarga). El administrador solo ve el Detallado; el de
  Gestión (gráficas) sigue oculto para él (`mostrarInformeGestion: false` en
  `administrador_page.dart`).
- Al administrador nunca se le entrega información interna: **motivo de
  rechazo** y **quién cerró la tarea**. La pantalla no los ofrece y el backend
  los fuerza en `false` (`normalizarOpciones`) aunque el cliente los envíe.
- Para el administrador las correctivas se llaman "actividades especiales".

## Opciones

| Grupo | Opciones |
| --- | --- |
| Plantilla | Estándar (el de siempre), Auditoría, Fotográfico, Ejecutivo (sin fotos). Si se toca algo pasa a "Personalizado". |
| Organización | Por actividad (como siempre), por ubicación, tarea por tarea (cronológico, una barra por día). |
| Filtros | Tipo, estado, frecuencia (solo preventivas), ubicación, solo con evidencia. |
| Secciones | Resumen, tabla de cumplimiento, detalle, novedades y pendientes, reemplazadas, consolidado de recursos, anexo (una fila por tarea). |
| Datos por tarea | Ubicación, fechas, responsables, cifras, estado, puntualidad, insumos, maquinaria, herramientas, observaciones, reemplazos, # de tarea; internos: motivo de rechazo, quién cerró. |
| Fotos | Incluir sí/no, fotos por tarea (1-6 o todas, tope 12), registros con foto por actividad (automático, 3, 5, 10, todos), tamaño (2, 3 o 4 por fila), calidad (liviana 600 px, estándar 800 px, alta 1200 px). |
| Textos | Título y observaciones generales (portada). |

- Sin `opciones` (o con `{}`) el backend genera el mismo informe de antes.
- Siempre se imprime la caja **Parámetros del informe** en la portada:
  organización, filtros, fotos, quién lo generó e ID corto (también en el pie).
- Con filtros, la caja va en rojo, las actividades del cronograma sin tareas que
  cumplan el filtro se omiten y el archivo termina en `_filtrado.pdf`.
- Puntualidad: "a tiempo" es cerrar (`fechaFinalizarTarea`) el mismo día
  programado o antes. Una tarea cerrada después en el sistema (por ejemplo, un
  cierre retroactivo) aparece con retraso.
- El PDF trae marcadores (panel lateral del lector) por sección, actividad,
  ubicación o día.

La app recuerda la última configuración (SharedPreferences,
`informe_detallado_opciones_v1`) **sin** filtros ni observaciones generales,
para no generar por error un informe filtrado o con notas de otro mes.

## Rendimiento y doble clic

- El botón "Detallado (PDF)" queda bloqueado mientras el panel está abierto o
  hay un informe generándose; "Generar PDF" del panel solo cierra una vez.
- La clave del trabajo incluye un hash de las opciones normalizadas: la misma
  petición dos veces devuelve el mismo trabajo; una distinta mientras otra está
  en curso responde 409 y la app retoma la que está en curso.
- `GET /reporte/informe-mensual/pdf/activo` devuelve el informe en curso del
  usuario o el último listo sin descargar (204 si no hay). La página lo consulta
  al abrir la pestaña: sigue el avance o muestra "Tu informe está listo —
  Descargar". Salir y volver no dispara un segundo informe.
- Tope de fotos por informe: 400 (liviana/estándar) o 250 (alta). Si se pasa,
  se recortan de forma pareja entre actividades y la portada lo dice.
- El panel estima tareas, fotos, MB y tiempo con las tareas ya cargadas (sin
  peticiones extra) y no deja generar si no queda ninguna tarea.
- Se mantienen la cola en memoria (2 a la vez, 1 por usuario, TTL 30 min,
  timeout 10 min) y las 6 descargas de fotos simultáneas en todo el servidor.
- Medido con datos locales (Balcones de Emaús, junio 2026, 301 tareas, 55
  fotos): Estándar 14 s / 3,7 MB; Auditoría 14 s / 3,8 MB (41 páginas);
  cronológico con todas las fotos 23 s / 6,3 MB. El tiempo lo domina Drive.

## Archivos

- Backend: `src/services/InformeMensualOpciones.ts` (esquema Zod, normalización
  por rol, hash), `InformeMensualModelo.ts` (filtros, fotos, organización,
  cumplimiento, novedades, consolidado, anexo, puntualidad),
  `InformeMensualPdf.ts` (render), `InformeMensualService.ts`,
  `InformeMensualJobs.ts`, `ReporteController.ts`, `routes/Reportes.ts`.
- Frontend: `lib/model/informe_detallado_opciones.dart` (opciones, plantillas,
  estimación), `lib/widgets/informe_detallado_opciones_sheet.dart` (panel),
  `lib/api/reporte_api.dart`, `lib/pages/compartidos/reportes_dashboard_page.dart`.

## Pruebas

- Backend: `npx jest tests/unit/informe-mensual.unit.test.ts tests/unit/informe-mensual-opciones.unit.test.ts tests/integration/informe-mensual-pdf.integration.test.ts --runInBand`
- Frontend: `flutter test test/informe_detallado_opciones_test.dart` y
  `flutter test test/informe_detallado_opciones_sheet_test.dart`.
