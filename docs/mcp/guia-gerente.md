# Usar ControlApp desde Claude o ChatGPT (guía para gerentes)

## Qué es

Puedes pedirle a tu asistente de IA cosas como:
- "¿Quién faltó hoy en Serramonte?"
- "Muéstrame las tareas pendientes de esta semana en Altavista."
- "¿Qué insumos están por agotarse?"
- "Pasa a Juan Pérez de Serramonte a Altavista."
- "Crea estos 12 operarios y ponlos en las plazas vacantes de Torres del Parque."
- "Carga estos 3 conjuntos con sus ubicaciones, zonas, operarios y preventivas" (por ejemplo, pegando la información de un Excel).
- "Programa estas 20 correctivas para la próxima semana" o "Crea estas 40 preventivas en Altavista."
- "Crea estos compromisos de la reunión de ayer" o "Cierra estos 15 compromisos con esta observación."
- "Crea estos administradores y asígnales sus conjuntos."

El asistente usa ControlApp **con tus permisos**, nunca más.

## Conectar

1. Pide al equipo técnico que habilite la conexión con IA para tu cuenta.
2. Copia la dirección que aparece en ControlApp → **Integraciones IA**.
3. En Claude o ChatGPT, agrega un conector personalizado con esa dirección (`docs/mcp/despliegue.md`, paso 6).
4. Se abre una página de ControlApp: inicia sesión **ahí**. Nunca le des tu contraseña al asistente.
5. Elige los permisos. Empieza solo con los de consulta; los que cambian datos puedes darlos después.

## Lo que puede hacer y lo que no

- **Consultar** conjuntos, personal, plazas, asistencia, tareas, inventario, maquinaria, solicitudes, compromisos e indicadores.
- **Cambiar** (si se lo permites) novedades de asistencia, movimientos de inventario y compromisos. También trasladar operarios, asignar o liberar plazas, crear operarios y conjuntos, y publicar cronogramas.
  - **En lote:** cargar conjuntos completos (ubicaciones, zonas, áreas, horarios, operarios, preventivas con sus insumos y máquinas, administrador y supervisor), crear preventivas y correctivas, crear compromisos y registrar sus avances o cerrarlos, y crear administradores y supervisores.
  - **Cotizaciones y órdenes de servicio:** configurar líneas, impuestos, catálogo y clientes; crear, emitir y hacer seguimiento a cotizaciones; crear, programar y cerrar órdenes. Los totales los calcula ControlApp, no el asistente.
  - **Piscinas:** configurar parámetros, rangos, productos, fórmulas y fichas de piscinas; registrar mediciones, tratamientos y laboratorios. Los rangos y fórmulas se los das tú: el asistente no los inventa.
  - **Hoja de vida de operarios** (permiso aparte, opcional): crear operarios con su hoja de vida o actualizar EPS, ARL, caja, contacto de emergencia, tallas, contrato, cursos y fechas. El asistente escribe esos datos, pero ControlApp nunca se los muestra.
  - Para empezar en Cotizaciones o Piscinas, pídele "¿qué falta configurar?": consulta la guía del módulo y te dice el orden.
  - Un lote se revisa completo con las reglas de ControlApp: si una fila tiene un error, no se guarda ninguna y el asistente te dice cuál corregir.
  - Para lo que mueve personas o estructura, siempre te mostrará antes qué va a pasar y te pedirá que confirmes.
  - Para publicar cronogramas y para los lotes grandes (más de 10 operarios, más de 3 conjuntos, más de 25 preventivas, más de 10 correctivas, etc.) o que reemplazan a un administrador, además debes **aprobarlo en ControlApp** (te llega a la campanita y a Integraciones IA → "Pendientes de tu aprobación").
  - También pasa por esa aprobación lo sanitario de las piscinas (rangos, fórmulas, volumen, mediciones, tratamientos, reabrir) y lo contractual o contable de las cotizaciones y órdenes (respuesta del cliente, anular, cancelar, verificar, cerrar, facturas, validar impuestos).
  - Si conectaste el asistente antes del 10 de diciembre de 2026, **desconéctalo y vuelve a conectarlo** para darle los permisos nuevos (Cotizaciones, Piscinas, hoja de vida).
- **Nunca podrá** eliminar nada, cambiar permisos, roles ni contraseñas, ni ver cédulas, datos de salud, pagos, residentes o documentos, ni generar PDF o enlaces públicos de cotizaciones. Eso se hace en ControlApp.
- Los operarios, administradores y supervisores que cree quedan sin contraseña utilizable. Para darles acceso, restablece su contraseña en ControlApp y entrégasela; al entrar deberán crear una nueva.

## Buenas prácticas

- Lee el resumen antes de confirmar. Si el asistente confunde a dos personas con el mismo nombre, corrígelo.
- Desconfía si el asistente propone algo que no pediste. Puede pasar si leyó un texto malicioso, por ejemplo en una observación. Simplemente no confirmes.
- No mezcles en el mismo chat el conector de ControlApp con navegación web u otros conectores cuando vayas a hacer cambios.
- Usa planes empresariales de Claude o ChatGPT con el uso de datos para entrenamiento desactivado: lo que consultas incluye información de tu personal (Ley 1581 de 2012).

## Revocar

ControlApp → **Integraciones IA** → **Revocar** en la integración. El asistente pierde el acceso en menos de 30 segundos. Ahí mismo ves la actividad de cada asistente y puedes quitarle permisos.
