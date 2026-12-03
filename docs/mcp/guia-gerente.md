# Usar ControlApp desde Claude o ChatGPT (guía para gerentes)

## Qué es

Puedes pedirle a tu asistente de IA cosas como:
- "¿Quién faltó hoy en Serramonte?"
- "Muéstrame las tareas pendientes de esta semana en Altavista."
- "¿Qué insumos están por agotarse?"
- "Pasa a Juan Pérez de Serramonte a Altavista."
- "Crea estos 12 operarios y ponlos en las plazas vacantes de Torres del Parque."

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
  - Para lo que mueve personas o estructura, siempre te mostrará antes qué va a pasar y te pedirá que confirmes.
  - Para publicar cronogramas y crear más de 10 operarios, además debes **aprobarlo en ControlApp** (te llega a la campanita y a Integraciones IA → "Pendientes de tu aprobación").
- **Nunca podrá** eliminar nada, cambiar permisos, roles ni contraseñas, ni ver cédulas, datos de salud, pagos, residentes o documentos. Eso se hace en ControlApp.
- Los operarios que cree quedan sin contraseña utilizable. Para darles acceso, restablece su contraseña en ControlApp y entrégasela; al entrar deberán crear una nueva.

## Buenas prácticas

- Lee el resumen antes de confirmar. Si el asistente confunde a dos personas con el mismo nombre, corrígelo.
- Desconfía si el asistente propone algo que no pediste. Puede pasar si leyó un texto malicioso, por ejemplo en una observación. Simplemente no confirmes.
- No mezcles en el mismo chat el conector de ControlApp con navegación web u otros conectores cuando vayas a hacer cambios.
- Usa planes empresariales de Claude o ChatGPT con el uso de datos para entrenamiento desactivado: lo que consultas incluye información de tu personal (Ley 1581 de 2012).

## Revocar

ControlApp → **Integraciones IA** → **Revocar** en la integración. El asistente pierde el acceso en menos de 30 segundos. Ahí mismo ves la actividad de cada asistente y puedes quitarle permisos.
