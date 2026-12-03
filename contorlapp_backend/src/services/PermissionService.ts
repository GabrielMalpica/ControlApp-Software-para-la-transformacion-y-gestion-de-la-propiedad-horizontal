import { Prisma, Rol, type PrismaClient } from "@prisma/client";
import {
  AccionAuditoria,
  EntidadAuditoria,
  ModuloAuditoria,
  type ActorAuditoria,
} from "../model/Auditoria";
import { describirActor } from "../utils/auditoria";
import { AuditoriaService } from "./AuditoriaService";
import { cached, cacheDelete } from "./RedisService";

type PermissionDefinition = {
  key: string;
  module: string;
  moduleLabel: string;
  label: string;
  description: string;
};

type PermissionMatrixInput = Partial<Record<Rol, Partial<Record<string, boolean>>>>;

const ROLE_ORDER: Rol[] = [
  Rol.gerente,
  Rol.administrador,
  Rol.jefe_operaciones,
  Rol.supervisor,
  Rol.operario,
  Rol.residente,
];

const MANAGED_ROLE_ORDER: Rol[] = ROLE_ORDER.filter((rol) => rol !== Rol.gerente);

const PERMISSION_CATALOG: PermissionDefinition[] = [
  {
    key: "tareas.crear",
    module: "tareas",
    moduleLabel: "Tareas",
    label: "Crear tareas correctivas",
    description: "Permite crear nuevas tareas correctivas.",
  },
  {
    key: "tareas.ver",
    module: "tareas",
    moduleLabel: "Tareas",
    label: "Ver tareas",
    description: "Permite entrar a las pantallas y listados de tareas.",
  },
  {
    key: "tareas.cerrar",
    module: "tareas",
    moduleLabel: "Tareas",
    label: "Cerrar tareas",
    description: "Permite cerrar tareas desde cronograma o listados.",
  },
  {
    key: "tareas.veredicto",
    module: "tareas",
    moduleLabel: "Tareas",
    label: "Dar veredicto final",
    description: "Permite aprobar o rechazar tareas pendientes de veredicto.",
  },
  {
    key: "tareas.editar_cierre",
    module: "tareas",
    moduleLabel: "Tareas",
    label: "Corregir cierre de tareas",
    description:
      "Permite corregir evidencias e insumos de tareas ya cerradas (aprobadas, no completadas o rechazadas), con ajuste del inventario.",
  },
  {
    key: "cronograma.ver",
    module: "cronograma",
    moduleLabel: "Cronogramas",
    label: "Ver cronogramas",
    description: "Permite abrir y consultar el cronograma del conjunto.",
  },
  {
    key: "cronograma.imprimir",
    module: "cronograma",
    moduleLabel: "Cronogramas",
    label: "Imprimir cronograma",
    description: "Permite usar la vista imprimible del cronograma.",
  },
  {
    key: "cronograma.publicar",
    module: "cronograma",
    moduleLabel: "Cronogramas",
    label: "Publicar cronograma",
    description: "Permite publicar el cronograma preventivo generado.",
  },
  {
    key: "cronograma.eliminar_publicado",
    module: "cronograma",
    moduleLabel: "Cronogramas",
    label: "Eliminar cronograma publicado",
    description: "Permite borrar las tareas publicadas del cronograma.",
  },
  {
    key: "cronograma.correctivas_programar",
    module: "cronograma",
    moduleLabel: "Cronogramas",
    label: "Programar correctivas en cronograma",
    description:
      "Permite crear y programar tareas correctivas directamente desde la vista semanal del cronograma.",
  },
  {
    key: "cronograma.excluidas_ver",
    module: "cronograma",
    moduleLabel: "Cronogramas",
    label: "Ver excluidas en cronograma",
    description:
      "Permite consultar las preventivas excluidas en standby desde la agenda semanal del cronograma.",
  },
  {
    key: "solicitudes.ver",
    module: "solicitudes",
    moduleLabel: "Solicitudes",
    label: "Ver solicitudes",
    description: "Permite consultar solicitudes de tareas, insumos y maquinaria.",
  },
  {
    key: "solicitudes.crear",
    module: "solicitudes",
    moduleLabel: "Solicitudes",
    label: "Crear solicitudes",
    description: "Permite solicitar tareas, insumos, maquinaria y herramientas.",
  },
  {
    key: "solicitudes.gestionar",
    module: "solicitudes",
    moduleLabel: "Solicitudes",
    label: "Gestionar solicitudes",
    description: "Permite aprobar, rechazar, editar o eliminar solicitudes.",
  },
  {
    key: "inventario.ver",
    module: "inventario",
    moduleLabel: "Inventario",
    label: "Ver inventario",
    description: "Permite consultar el inventario del conjunto.",
  },
  {
    key: "maquinaria.ver",
    module: "maquinaria",
    moduleLabel: "Maquinaria",
    label: "Ver agenda de maquinaria",
    description: "Permite consultar la agenda y disponibilidad de maquinaria.",
  },
  {
    key: "maquinaria.asignar",
    module: "maquinaria",
    moduleLabel: "Maquinaria",
    label: "Asignar maquinaria al cronograma",
    description:
      "Permite asignar y liberar máquinas concretas sobre las necesidades del cronograma.",
  },
  {
    key: "maquinaria.crear",
    module: "maquinaria",
    moduleLabel: "Maquinaria",
    label: "Registrar maquinaria",
    description: "Permite registrar unidades de maquinaria en inventario.",
  },
  {
    key: "maquinaria.editar",
    module: "maquinaria",
    moduleLabel: "Maquinaria",
    label: "Editar maquinaria",
    description: "Permite editar unidades aprobadas y sus datos administrativos.",
  },
  {
    key: "maquinaria.aprobar",
    module: "maquinaria",
    moduleLabel: "Maquinaria",
    label: "Aprobar maquinaria",
    description: "Permite aprobar o rechazar altas pendientes de maquinaria.",
  },
  {
    key: "maquinaria.gestionar_estado",
    module: "maquinaria",
    moduleLabel: "Maquinaria",
    label: "Gestionar estado de maquinaria",
    description: "Permite cambiar el estado físico o retirar maquinaria.",
  },
  {
    key: "maquinaria.prestar",
    module: "maquinaria",
    moduleLabel: "Maquinaria",
    label: "Prestar maquinaria de empresa",
    description: "Permite entregar y devolver maquinaria empresarial a conjuntos.",
  },
  {
    key: "herramientas.ver",
    module: "herramientas",
    moduleLabel: "Herramientas",
    label: "Ver agenda de herramientas",
    description: "Permite consultar la agenda y disponibilidad de herramientas.",
  },
  {
    key: "herramientas.asignar",
    module: "herramientas",
    moduleLabel: "Herramientas",
    label: "Asignar herramientas al cronograma",
    description:
      "Permite asignar y liberar herramientas concretas sobre las necesidades del cronograma.",
  },
  {
    key: "herramientas.crear",
    module: "herramientas",
    moduleLabel: "Herramientas",
    label: "Registrar herramientas",
    description: "Permite registrar unidades físicas de herramientas.",
  },
  {
    key: "herramientas.editar",
    module: "herramientas",
    moduleLabel: "Herramientas",
    label: "Editar herramientas",
    description: "Permite editar herramientas aprobadas y sus datos administrativos.",
  },
  {
    key: "herramientas.aprobar",
    module: "herramientas",
    moduleLabel: "Herramientas",
    label: "Aprobar herramientas",
    description: "Permite aprobar o rechazar altas pendientes de herramientas.",
  },
  {
    key: "herramientas.gestionar_estado",
    module: "herramientas",
    moduleLabel: "Herramientas",
    label: "Gestionar estado de herramientas",
    description: "Permite cambiar el estado físico o retirar herramientas.",
  },
  {
    key: "herramientas.prestar",
    module: "herramientas",
    moduleLabel: "Herramientas",
    label: "Prestar herramientas de empresa",
    description: "Permite entregar y devolver herramientas empresariales a conjuntos.",
  },
  {
    key: "empresa.gestionar",
    module: "empresa",
    moduleLabel: "Empresa",
    label: "Gestionar empresa",
    description: "Permite modificar la configuracion general de la empresa.",
  },
  {
    key: "usuarios.gestionar",
    module: "usuarios",
    moduleLabel: "Usuarios",
    label: "Gestionar usuarios",
    description: "Permite crear, editar, asignar roles y retirar usuarios de la empresa.",
  },
  {
    key: "conjuntos.ver",
    module: "conjuntos",
    moduleLabel: "Conjuntos",
    label: "Ver conjuntos",
    description: "Permite consultar el listado y el detalle de los conjuntos de la empresa.",
  },
  {
    key: "conjuntos.gestionar",
    module: "conjuntos",
    moduleLabel: "Conjuntos",
    label: "Gestionar conjuntos",
    description: "Permite crear, editar y eliminar conjuntos de la empresa.",
  },
  {
    key: "inventario.gestionar",
    module: "inventario",
    moduleLabel: "Inventario",
    label: "Gestionar inventario",
    description: "Permite modificar catalogos y existencias de inventario.",
  },
  {
    key: "inventario.crear_insumo_personalizado",
    module: "inventario",
    moduleLabel: "Inventario",
    label: "Crear insumos personalizados",
    description:
      "Permite crear insumos propios del conjunto directamente en su inventario. Queda registrado en el kardex quien lo creo.",
  },
  {
    key: "inventario.eliminar_insumo_personalizado",
    module: "inventario",
    moduleLabel: "Inventario",
    label: "Eliminar insumos personalizados",
    description:
      "Permite eliminar del inventario los insumos personalizados de un conjunto.",
  },
  {
    key: "herramientas.gestionar",
    module: "herramientas",
    moduleLabel: "Herramientas",
    label: "Gestionar herramientas",
    description: "Permite crear herramientas y ajustar sus existencias.",
  },
  {
    key: "mapa_areas.ver",
    module: "mapa_areas",
    moduleLabel: "Mapa de areas",
    label: "Ver mapa de areas",
    description: "Permite consultar el mapa e informacion visual del conjunto.",
  },
  {
    key: "mapa_areas.gestionar",
    module: "mapa_areas",
    moduleLabel: "Mapa de areas",
    label: "Gestionar mapa de areas",
    description: "Permite cargar el plano y modificar ubicaciones o areas.",
  },
  {
    key: "compromisos.ver",
    module: "compromisos",
    moduleLabel: "Compromisos y PQRS",
    label: "Ver compromisos",
    description: "Permite consultar compromisos o PQRS del conjunto.",
  },
  {
    key: "compromisos.gestionar",
    module: "compromisos",
    moduleLabel: "Compromisos y PQRS",
    label: "Gestionar compromisos",
    description: "Permite crear, editar o eliminar compromisos o PQRS.",
  },
  {
    key: "compromisos.seguimiento.gestionar",
    module: "compromisos",
    moduleLabel: "Compromisos y PQRS",
    label: "Actualizar seguimiento de PQRS",
    description: "Permite a gerentes y jefes de operaciones registrar avances, estados y evidencias de PQRS.",
  },
  {
    key: "compromisos.globales_ver",
    module: "compromisos",
    moduleLabel: "Compromisos y PQRS",
    label: "Ver compromisos globales",
    description: "Permite consultar la vista global por conjunto.",
  },
  {
    key: "reportes.ver",
    module: "reportes",
    moduleLabel: "Reportes",
    label: "Ver reportes",
    description: "Permite abrir dashboards y analitica del sistema.",
  },
  {
    key: "cumpleanos.ver",
    module: "cumpleanos",
    moduleLabel: "Cumpleanos",
    label: "Ver cumpleanos",
    description: "Permite ver el banner y la pantalla de cumpleanos.",
  },
  {
    key: "residentes.ver",
    module: "residentes",
    moduleLabel: "Residentes",
    label: "Ver residentes",
    description: "Permite consultar y listar residentes por conjunto.",
  },
  {
    key: "residentes.crear",
    module: "residentes",
    moduleLabel: "Residentes",
    label: "Crear residentes manualmente",
    description: "Permite registrar residentes individuales y generar su acceso inicial.",
  },
  {
    key: "residentes.editar",
    module: "residentes",
    moduleLabel: "Residentes",
    label: "Editar residentes",
    description: "Permite actualizar datos y estado de residentes existentes.",
  },
  {
    key: "residentes.eliminar",
    module: "residentes",
    moduleLabel: "Residentes",
    label: "Eliminar residentes",
    description: "Permite eliminar residentes y sus credenciales asociadas.",
  },
  {
    key: "residentes.cargar_masivo",
    module: "residentes",
    moduleLabel: "Residentes",
    label: "Cargar residentes masivamente",
    description: "Permite importar residentes desde archivos Excel o CSV y generar reportes de fallos.",
  },
  {
    key: "plan_esperanza.acceso",
    module: "plan_esperanza",
    moduleLabel: "Plan Esperanza",
    label: "Acceder a Plan Esperanza",
    description: "Permite ver, iniciar y completar diagnosticos del Plan Esperanza.",
  },
  {
    key: "plan_esperanza.configurar",
    module: "plan_esperanza",
    moduleLabel: "Plan Esperanza",
    label: "Configurar periodicidad",
    description: "Permite cambiar el intervalo de meses del Plan Esperanza.",
  },
  {
    key: "asistencia.marcar",
    module: "asistencia",
    moduleLabel: "Asistencia",
    label: "Marcar asistencia por QR",
    description: "Permite al operario (o supervisor, en sus visitas) registrar su propia entrada y salida escaneando el QR del conjunto.",
  },
  {
    key: "asistencia.ver",
    module: "asistencia",
    moduleLabel: "Asistencia",
    label: "Ver reporte de asistencia",
    description: "Permite consultar el grid mensual y el resumen de asistencia de los operarios.",
  },
  {
    key: "asistencia.registrar_manual",
    module: "asistencia",
    moduleLabel: "Asistencia",
    label: "Asignar novedades manualmente",
    description:
      "Permite asignar o corregir el concepto de un dia (falta, permiso, vacaciones, incapacidad, etc).",
  },
  {
    key: "asistencia.eliminar_registro",
    module: "asistencia",
    moduleLabel: "Asistencia",
    label: "Eliminar registros de asistencia",
    description: "Permite al gerente eliminar un registro diario de asistencia o una novedad manual.",
  },
  {
    key: "asistencia.qr.gestionar",
    module: "asistencia",
    moduleLabel: "Asistencia",
    label: "Gestionar QR de asistencia",
    description: "Permite ver y regenerar el codigo QR de asistencia de un conjunto.",
  },
  {
    key: "asistencia.turnos_extra.gestionar",
    module: "asistencia",
    moduleLabel: "Asistencia",
    label: "Gestionar turnos extra",
    description: "Permite registrar, editar y eliminar turnos extra y reemplazos.",
  },
  {
    key: "asistencia.exportar",
    module: "asistencia",
    moduleLabel: "Asistencia",
    label: "Exportar reporte de asistencia",
    description: "Permite exportar el reporte mensual de asistencia a Excel.",
  },
  {
    key: "comercio.pedidos.ver",
    module: "comercio",
    moduleLabel: "Compra de insumos",
    label: "Ver pedidos de conjunto",
    description:
      "Permite consultar el listado y el detalle de los pedidos de insumos hechos por conjuntos.",
  },
  {
    key: "comercio.pedidos.gestionar",
    module: "comercio",
    moduleLabel: "Compra de insumos",
    label: "Gestionar pedidos de conjunto",
    description:
      "Permite confirmar el pago (tras revisar el comprobante), mapear insumos, confirmar recepcion y avanzar el estado de los pedidos de conjunto.",
  },
  {
    key: "comercio.mora.ver",
    module: "comercio",
    moduleLabel: "Compra de insumos",
    label: "Ver clientes en mora",
    description:
      "Permite ver quién debe el saldo de un servicio ya prestado (nombre, contacto y dirección) y está bloqueado para pedir.",
  },
  {
    key: "comercio.mora.gestionar",
    module: "comercio",
    moduleLabel: "Compra de insumos",
    label: "Registrar pagos de saldo por fuera",
    description:
      "Permite marcar como pagado el saldo de un servicio que se pagó por fuera (efectivo, transferencia directa), lo que levanta el bloqueo.",
  },
  {
    key: "web.solicitudes.ver",
    module: "web",
    moduleLabel: "Página web",
    label: "Ver solicitudes de la página web",
    description:
      "Permite consultar las postulaciones de trabajadores y los conjuntos registrados en la página web, con sus fotos y documentos. Las aprobaciones se hacen en WordPress.",
  },
  {
    key: "web.solicitudes.gestionar",
    module: "web",
    moduleLabel: "Página web",
    label: "Gestionar postulaciones de la página web",
    description:
      "Permite marcar postulaciones de trabajadores como revisadas y borrar las que no sirven (se borra la cuenta en la página y sus documentos pasan a la papelera de Drive).",
  },
  // Expediente laboral (docs/expediente-laboral.md). Datos sensibles: nunca
  // para administrador, residente ni operario (PERMISOS_NO_DELEGABLES).
  {
    key: "expedientes.ver",
    module: "expedientes",
    moduleLabel: "Expedientes laborales",
    label: "Ver expedientes laborales",
    description:
      "Permite consultar los documentos laborales (contrato, afiliaciones, certificados) del personal de roles inferiores, sus versiones y su historial.",
  },
  {
    key: "expedientes.cargar",
    module: "expedientes",
    moduleLabel: "Expedientes laborales",
    label: "Cargar documentos laborales",
    description: "Permite subir y reemplazar documentos del expediente y corregir sus fechas y observaciones.",
  },
  {
    key: "expedientes.anular",
    module: "expedientes",
    moduleLabel: "Expedientes laborales",
    label: "Anular documentos laborales",
    description:
      "Permite anular un documento cargado por error (el archivo se conserva) y consultar los anulados.",
  },
  {
    key: "expedientes.configurar",
    module: "expedientes",
    moduleLabel: "Expedientes laborales",
    label: "Configurar tipos de documento",
    description: "Permite crear y editar los tipos de documento laboral y cuáles son obligatorios por rol o función.",
  },
  // Novedades operativas compartidas por Piscinas y Comercial.
  {
    key: "novedades.ver",
    module: "novedades",
    moduleLabel: "Novedades operativas",
    label: "Ver novedades",
    description: "Permite consultar las novedades de campo reportadas en los conjuntos a su alcance.",
  },
  {
    key: "novedades.reportar",
    module: "novedades",
    moduleLabel: "Novedades operativas",
    label: "Reportar novedades",
    description: "Permite reportar una novedad (falla, trabajo adicional, condición insegura) con fotos.",
  },
  {
    key: "novedades.gestionar",
    module: "novedades",
    moduleLabel: "Novedades operativas",
    label: "Clasificar y resolver novedades",
    description:
      "Permite clasificar una novedad (ordinaria, adicional o de seguridad), pedir su cotización y cerrarla.",
  },
  // Módulo 01: Gestión integral de piscinas (docs/piscinas.md).
  {
    key: "piscinas.ver",
    module: "piscinas",
    moduleLabel: "Piscinas",
    label: "Ver piscinas",
    description:
      "Permite consultar las piscinas, mediciones, alertas y tratamientos de los conjuntos a su alcance.",
  },
  {
    key: "piscinas.gestionar",
    module: "piscinas",
    moduleLabel: "Piscinas",
    label: "Gestionar fichas de piscinas",
    description: "Permite crear y editar piscinas, zonas de profundidad y ficha técnica, y confirmar el volumen.",
  },
  {
    key: "piscinas.medir",
    module: "piscinas",
    moduleLabel: "Piscinas",
    label: "Registrar mediciones",
    description: "Permite registrar mediciones de parámetros del agua en las piscinas asignadas.",
  },
  {
    key: "piscinas.configurar",
    module: "piscinas",
    moduleLabel: "Piscinas",
    label: "Configurar parámetros, productos y fórmulas",
    description:
      "Permite cambiar rangos de parámetros, productos químicos y fórmulas de dosificación. Cada cambio crea una versión nueva; el historial no se altera.",
  },
  {
    key: "piscinas.aprobar_tratamiento",
    module: "piscinas",
    moduleLabel: "Piscinas",
    label: "Autorizar tratamientos químicos",
    description: "Permite autorizar los tratamientos que requieren aprobación técnica antes de aplicarse.",
  },
  {
    key: "piscinas.verificar",
    module: "piscinas",
    moduleLabel: "Piscinas",
    label: "Verificar tratamientos",
    description: "Permite verificar la efectividad de un tratamiento y cerrar sus alertas.",
  },
  {
    key: "piscinas.restringir",
    module: "piscinas",
    moduleLabel: "Piscinas",
    label: "Restringir y reabrir piscinas",
    description: "Permite restringir o cerrar una piscina por condiciones inseguras y autorizar su reapertura.",
  },
  {
    key: "piscinas.laboratorio",
    module: "piscinas",
    moduleLabel: "Piscinas",
    label: "Gestionar resultados de laboratorio",
    description: "Permite registrar y revisar análisis fisicoquímicos y microbiológicos con su informe original.",
  },
  {
    key: "piscinas.informes",
    module: "piscinas",
    moduleLabel: "Piscinas",
    label: "Generar informes de piscinas",
    description: "Permite generar los informes mensuales por piscina, por cliente y el informe interno.",
  },
  {
    key: "piscinas.cliente_ver",
    module: "piscinas",
    moduleLabel: "Piscinas",
    label: "Consultar sus piscinas (cliente)",
    description:
      "Permite al administrador ver el estado de las piscinas de sus conjuntos, sus mediciones y el informe mensual, sin datos internos.",
  },
  // Módulo 02: Cotizaciones y órdenes de servicio (docs/comercial.md).
  {
    key: "cotizaciones.ver",
    module: "cotizaciones",
    moduleLabel: "Cotizaciones",
    label: "Ver cotizaciones",
    description: "Permite consultar cotizaciones, solicitudes y el directorio de clientes y prospectos.",
  },
  {
    key: "cotizaciones.crear",
    module: "cotizaciones",
    moduleLabel: "Cotizaciones",
    label: "Crear y editar borradores",
    description: "Permite crear cotizaciones, editar borradores, duplicarlas y registrar prospectos.",
  },
  {
    key: "cotizaciones.costos_ver",
    module: "cotizaciones",
    moduleLabel: "Cotizaciones",
    label: "Ver costos internos y márgenes",
    description:
      "Permite ver y editar los costos internos, la utilidad y el margen. Nunca salen en el documento ni en el enlace del cliente.",
  },
  {
    key: "cotizaciones.autorizar",
    module: "cotizaciones",
    moduleLabel: "Cotizaciones",
    label: "Autorizar cotizaciones y descuentos",
    description: "Permite autorizar descuentos y cotizaciones que requieren revisión interna antes del envío.",
  },
  {
    key: "cotizaciones.emitir",
    module: "cotizaciones",
    moduleLabel: "Cotizaciones",
    label: "Emitir, reemitir y anular",
    description: "Permite emitir versiones al cliente, reemitirlas, anularlas y registrar envíos.",
  },
  {
    key: "cotizaciones.aprobacion_registrar",
    module: "cotizaciones",
    moduleLabel: "Cotizaciones",
    label: "Registrar la respuesta del cliente",
    description: "Permite registrar la aprobación o el rechazo del cliente con su soporte.",
  },
  {
    key: "comercial.configurar",
    module: "comercial",
    moduleLabel: "Configuración comercial",
    label: "Configurar líneas, catálogo e impuestos",
    description:
      "Permite cambiar líneas de negocio, el catálogo de servicios y los tratamientos tributarios (AIU e IVA) validados por contabilidad.",
  },
  {
    key: "ordenes_servicio.ver",
    module: "ordenes_servicio",
    moduleLabel: "Órdenes de servicio",
    label: "Ver órdenes de servicio",
    description: "Permite consultar las órdenes de servicio y su programación.",
  },
  {
    key: "ordenes_servicio.crear",
    module: "ordenes_servicio",
    moduleLabel: "Órdenes de servicio",
    label: "Preparar órdenes",
    description: "Permite preparar la orden de servicio de una cotización aprobada.",
  },
  {
    key: "ordenes_servicio.programar",
    module: "ordenes_servicio",
    moduleLabel: "Órdenes de servicio",
    label: "Programar y reprogramar",
    description: "Permite asignar personal, fechas, actividades y recursos, emitir la orden y reprogramarla con motivo.",
  },
  {
    key: "ordenes_servicio.cancelar",
    module: "ordenes_servicio",
    moduleLabel: "Órdenes de servicio",
    label: "Cancelar órdenes",
    description: "Permite cancelar órdenes con motivo; libera sus tareas y reservas.",
  },
  {
    key: "ordenes_servicio.verificar",
    module: "ordenes_servicio",
    moduleLabel: "Órdenes de servicio",
    label: "Verificar y cerrar",
    description: "Permite verificar la ejecución, confirmar la entrega al cliente y cerrar la orden.",
  },
  {
    key: "ordenes_servicio.facturacion",
    module: "ordenes_servicio",
    moduleLabel: "Órdenes de servicio",
    label: "Solicitar facturación",
    description: "Permite crear la solicitud de facturación y registrar el número de la factura emitida en el sistema externo.",
  },
];

const ALL_PERMISSION_KEYS = new Set(PERMISSION_CATALOG.map((item) => item.key));

// Un permiso de accion incluye el acceso de lectura minimo necesario para
// poder ejecutar esa accion. La matriz conserva los interruptores separados:
// desactivar "ver" sigue ocultando el modulo si tampoco hay una accion activa.
const PERMISSIONS_THAT_GRANT_ACCESS: Readonly<Record<string, readonly string[]>> = {
  "tareas.ver": ["tareas.crear", "tareas.cerrar", "tareas.veredicto", "tareas.editar_cierre"],
  "cronograma.ver": [
    "cronograma.imprimir",
    "cronograma.publicar",
    "cronograma.eliminar_publicado",
    "cronograma.correctivas_programar",
    "cronograma.excluidas_ver",
  ],
  "solicitudes.ver": ["solicitudes.crear", "solicitudes.gestionar"],
  "inventario.ver": [
    "inventario.gestionar",
    "inventario.crear_insumo_personalizado",
    "inventario.eliminar_insumo_personalizado",
  ],
  "maquinaria.ver": [
    "maquinaria.asignar",
    "maquinaria.crear",
    "maquinaria.editar",
    "maquinaria.aprobar",
    "maquinaria.gestionar_estado",
    "maquinaria.prestar",
  ],
  "herramientas.ver": [
    "herramientas.gestionar",
    "herramientas.asignar",
    "herramientas.crear",
    "herramientas.editar",
    "herramientas.aprobar",
    "herramientas.gestionar_estado",
    "herramientas.prestar",
  ],
  "conjuntos.ver": ["conjuntos.gestionar"],
  "mapa_areas.ver": ["mapa_areas.gestionar"],
  "compromisos.ver": ["compromisos.gestionar"],
  "residentes.ver": [
    "residentes.crear",
    "residentes.editar",
    "residentes.eliminar",
    "residentes.cargar_masivo",
  ],
  "plan_esperanza.acceso": ["plan_esperanza.configurar"],
  "comercio.pedidos.ver": ["comercio.pedidos.gestionar"],
  "comercio.mora.ver": ["comercio.mora.gestionar"],
  "web.solicitudes.ver": ["web.solicitudes.gestionar"],
  "expedientes.ver": ["expedientes.cargar", "expedientes.anular"],
  "asistencia.ver": [
    "asistencia.registrar_manual",
    "asistencia.qr.gestionar",
    "asistencia.turnos_extra.gestionar",
    "asistencia.exportar",
  ],
  "novedades.ver": ["novedades.reportar", "novedades.gestionar"],
  "piscinas.ver": [
    "piscinas.gestionar",
    "piscinas.medir",
    "piscinas.configurar",
    "piscinas.aprobar_tratamiento",
    "piscinas.verificar",
    "piscinas.restringir",
    "piscinas.laboratorio",
    "piscinas.informes",
  ],
  "cotizaciones.ver": [
    "cotizaciones.crear",
    "cotizaciones.costos_ver",
    "cotizaciones.autorizar",
    "cotizaciones.emitir",
    "cotizaciones.aprobacion_registrar",
    "comercial.configurar",
  ],
  "ordenes_servicio.ver": [
    "ordenes_servicio.crear",
    "ordenes_servicio.programar",
    "ordenes_servicio.cancelar",
    "ordenes_servicio.verificar",
    "ordenes_servicio.facturacion",
  ],
};

const DEFAULT_PERMISSIONS_BY_ROLE: Record<Rol, Set<string>> = {
  [Rol.gerente]: new Set(PERMISSION_CATALOG.map((item) => item.key)),
  [Rol.administrador]: new Set([
    "residentes.ver",
    "solicitudes.crear",
    "cronograma.ver",
    "inventario.ver",
    "inventario.gestionar",
    "inventario.crear_insumo_personalizado",
    "maquinaria.ver",
    "maquinaria.crear",
    "herramientas.ver",
    "herramientas.crear",
    "mapa_areas.ver",
    "compromisos.ver",
    "compromisos.gestionar",
    "reportes.ver",
    "cumpleanos.ver",
    "residentes.crear",
    "residentes.editar",
    "residentes.eliminar",
    "residentes.cargar_masivo",
    "comercio.pedidos.ver",
    "comercio.pedidos.gestionar",
    "asistencia.ver",
    "asistencia.qr.gestionar",
    "piscinas.cliente_ver",
  ]),
  [Rol.jefe_operaciones]: new Set([
    "conjuntos.ver",
    "tareas.ver",
    "tareas.cerrar",
    "tareas.veredicto",
    "tareas.editar_cierre",
    "cronograma.ver",
    "cronograma.imprimir",
    "solicitudes.ver",
    "solicitudes.crear",
    "solicitudes.gestionar",
    "inventario.ver",
    "inventario.gestionar",
    "inventario.crear_insumo_personalizado",
    "inventario.eliminar_insumo_personalizado",
    "maquinaria.ver",
    "maquinaria.asignar",
    "maquinaria.crear",
    "maquinaria.editar",
    "maquinaria.aprobar",
    "maquinaria.gestionar_estado",
    "maquinaria.prestar",
    "herramientas.ver",
    "herramientas.gestionar",
    "herramientas.asignar",
    "herramientas.crear",
    "herramientas.editar",
    "herramientas.aprobar",
    "herramientas.gestionar_estado",
    "herramientas.prestar",
    "mapa_areas.ver",
    "mapa_areas.gestionar",
    "compromisos.ver",
    "compromisos.gestionar",
    "compromisos.seguimiento.gestionar",
    "compromisos.globales_ver",
    "cumpleanos.ver",
    "asistencia.ver",
    "asistencia.registrar_manual",
    "asistencia.qr.gestionar",
    "asistencia.turnos_extra.gestionar",
    "asistencia.exportar",
    "comercio.pedidos.ver",
    "comercio.pedidos.gestionar",
    "comercio.mora.ver",
    "comercio.mora.gestionar",
    "web.solicitudes.ver",
    "web.solicitudes.gestionar",
    // Expediente laboral: ve y carga; anular y configurar quedan en el gerente.
    "expedientes.ver",
    "expedientes.cargar",
    // Piscinas y comercial: todo menos la configuración tributaria, que por
    // defecto queda solo en el gerente (se puede delegar en la matriz).
    "novedades.ver",
    "novedades.reportar",
    "novedades.gestionar",
    "piscinas.ver",
    "piscinas.gestionar",
    "piscinas.medir",
    "piscinas.configurar",
    "piscinas.aprobar_tratamiento",
    "piscinas.verificar",
    "piscinas.restringir",
    "piscinas.laboratorio",
    "piscinas.informes",
    "cotizaciones.ver",
    "cotizaciones.crear",
    "cotizaciones.costos_ver",
    "cotizaciones.autorizar",
    "cotizaciones.emitir",
    "cotizaciones.aprobacion_registrar",
    "ordenes_servicio.ver",
    "ordenes_servicio.crear",
    "ordenes_servicio.programar",
    "ordenes_servicio.cancelar",
    "ordenes_servicio.verificar",
    "ordenes_servicio.facturacion",
  ]),
  [Rol.supervisor]: new Set([
    "asistencia.marcar",
    "conjuntos.ver",
    "tareas.crear",
    "tareas.ver",
    "tareas.cerrar",
    "cronograma.ver",
    "cronograma.imprimir",
    "cronograma.correctivas_programar",
    "solicitudes.ver",
    "solicitudes.crear",
    "inventario.ver",
    "maquinaria.ver",
    "herramientas.ver",
    "mapa_areas.ver",
    "compromisos.ver",
    "compromisos.gestionar",
    "compromisos.globales_ver",
    "reportes.ver",
    "plan_esperanza.acceso",
    "asistencia.ver",
    "asistencia.registrar_manual",
    "asistencia.turnos_extra.gestionar",
    "piscinas.ver",
    "piscinas.medir",
    "piscinas.verificar",
    "ordenes_servicio.ver",
    "ordenes_servicio.programar",
    "ordenes_servicio.verificar",
    "novedades.ver",
    "novedades.reportar",
    "novedades.gestionar",
  ]),
  [Rol.operario]: new Set([
    "tareas.ver",
    "tareas.cerrar",
    "solicitudes.ver",
    "solicitudes.crear",
    "mapa_areas.ver",
    "cumpleanos.ver",
    "asistencia.marcar",
    "piscinas.medir",
    "novedades.reportar",
  ]),
  [Rol.residente]: new Set([
  ]),
};

/**
 * Permisos que la matriz nunca puede dar a ciertos roles (prefijos). Los
 * documentos laborales son datos sensibles del personal: el cliente
 * (administrador), el residente y el operario no los ven aunque alguien
 * active el interruptor. Se aplica al guardar la matriz y al calcular los
 * permisos efectivos (por si la tabla se tocó a mano).
 */
const PERMISOS_NO_DELEGABLES: Readonly<Partial<Record<Rol, readonly string[]>>> = {
  [Rol.administrador]: ["expedientes."],
  [Rol.residente]: ["expedientes."],
  [Rol.operario]: ["expedientes."],
};

function esPermisoBloqueado(role: Rol, permission: string): boolean {
  return (PERMISOS_NO_DELEGABLES[role] ?? []).some((prefijo) => permission.startsWith(prefijo));
}

function normalizeRole(value: string | Rol | null | undefined): Rol | null {
  const role = String(value ?? "").trim().toLowerCase();
  return ROLE_ORDER.find((item) => item === role) ?? null;
}

/** Permisos efectivos: los del rol por defecto con las excepciones guardadas de la empresa. */
function aplicarOverrides(
  role: Rol,
  defaults: ReadonlySet<string>,
  overrides: ReadonlyArray<{ permiso: string; permitido: boolean }>,
): Set<string> {
  const effective = new Set(defaults);
  for (const override of overrides) {
    if (!PermissionService.isValidPermission(override.permiso)) continue;
    if (override.permitido && esPermisoBloqueado(role, override.permiso)) continue;
    if (override.permitido) {
      effective.add(override.permiso);
    } else {
      effective.delete(override.permiso);
    }
  }
  return effective;
}

function ensureEmpresaId(value: string | null | undefined): string {
  const empresaId = String(value ?? "").trim();
  if (!empresaId) {
    throw new Error("No se pudo resolver la empresa para consultar permisos.");
  }

  return empresaId;
}

export class PermissionService {
  constructor(private prisma: PrismaClient) {}

  static roleOrder(): Rol[] {
    return [...ROLE_ORDER];
  }

  static managedRoles(): Rol[] {
    return [...MANAGED_ROLE_ORDER];
  }

  static catalog(): PermissionDefinition[] {
    return PERMISSION_CATALOG.map((item) => ({ ...item }));
  }

  static isValidPermission(permission: string): boolean {
    return ALL_PERMISSION_KEYS.has(permission);
  }

  static hasAnyPermission(
    effectivePermissions: ReadonlySet<string>,
    requiredPermissions: readonly string[],
  ): boolean {
    return requiredPermissions.some((required) => {
      if (effectivePermissions.has(required)) return true;
      return (PERMISSIONS_THAT_GRANT_ACCESS[required] ?? []).some((grant) =>
        effectivePermissions.has(grant),
      );
    });
  }

  /** ¿La matriz puede darle este permiso a este rol? */
  static isPermissionBlockedForRole(role: Rol, permission: string): boolean {
    return esPermisoBloqueado(role, permission);
  }

  static defaultPermissionsForRole(role: Rol): Set<string> {
    return new Set(DEFAULT_PERMISSIONS_BY_ROLE[role] ?? []);
  }

  async resolveEmpresaIdForUser(userId: string, role: string | Rol): Promise<string> {
    const normalizedRole = normalizeRole(role);
    if (!normalizedRole) {
      throw new Error("El rol del usuario no es valido para resolver permisos.");
    }

    // La empresa de un usuario practicamente nunca cambia entre requests; se
    // resolvia con una consulta a BD en cada request (varias veces por
    // request: auth, tenant scope, permisos). Se cachea 60s.
    return cached(
      `empresa:usuario:v1:${userId}:${normalizedRole}`,
      60,
      () => this._resolveEmpresaIdForUser(userId, normalizedRole),
    );
  }

  private async _resolveEmpresaIdForUser(userId: string, normalizedRole: Rol): Promise<string> {
    switch (normalizedRole) {
      case Rol.gerente: {
        const gerente = await this.prisma.gerente.findUnique({
          where: { id: userId },
          select: { empresaId: true },
        });
        return ensureEmpresaId(gerente?.empresaId);
      }
      case Rol.jefe_operaciones: {
        const jefe = await this.prisma.jefeOperaciones.findUnique({
          where: { id: userId },
          select: { empresaId: true },
        });
        return ensureEmpresaId(jefe?.empresaId);
      }
      case Rol.supervisor: {
        const supervisor = await this.prisma.supervisor.findUnique({
          where: { id: userId },
          select: { empresaId: true },
        });
        return ensureEmpresaId(supervisor?.empresaId);
      }
      case Rol.operario: {
        const operario = await this.prisma.operario.findUnique({
          where: { id: userId },
          select: { empresaId: true },
        });
        return ensureEmpresaId(operario?.empresaId);
      }
      case Rol.administrador: {
        const conjunto = await this.prisma.conjunto.findFirst({
          where: { administradorId: userId },
          select: { empresaId: true },
          orderBy: { nit: "asc" },
        });
        return ensureEmpresaId(conjunto?.empresaId);
      }
      case Rol.residente: {
        const residente = await this.prisma.residente.findUnique({
          where: { id: userId },
          select: { conjunto: { select: { empresaId: true } } },
        });
        return ensureEmpresaId(residente?.conjunto?.empresaId);
      }
    }
  }

  async getEffectivePermissionsForRole(empresaId: string, role: string | Rol): Promise<Set<string>> {
    const normalizedRole = normalizeRole(role);
    if (!normalizedRole) return new Set();

    if (normalizedRole === Rol.gerente) {
      return PermissionService.defaultPermissionsForRole(normalizedRole);
    }

    // permisoRol cambia rarisimo (solo via replacePermissionMatrix) pero se
    // consultaba en cada request autenticado; se cachea 60s y se invalida
    // explicitamente al guardar cambios.
    const effectiveArray = await cached(
      `permisos:rol:v1:${empresaId}:${normalizedRole}`,
      60,
      async () => [...(await this._getEffectivePermissionsForRole(empresaId, normalizedRole))],
    );

    return new Set(effectiveArray);
  }

  private async _getEffectivePermissionsForRole(
    empresaId: string,
    normalizedRole: Rol,
  ): Promise<Set<string>> {
    const defaults = PermissionService.defaultPermissionsForRole(normalizedRole);

    let overrides: Array<{ permiso: string; permitido: boolean }> = [];

    try {
      overrides = await this.prisma.permisoRol.findMany({
        where: { empresaId, rol: normalizedRole },
        select: { permiso: true, permitido: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2021"
      ) {
        return defaults;
      }

      throw error;
    }

    return aplicarOverrides(normalizedRole, defaults, overrides);
  }

  async getEffectivePermissionsForUser(params: {
    userId: string;
    role: string | Rol;
    empresaId?: string | null;
  }): Promise<{ empresaId: string; permissions: string[] }> {
    const normalizedRole = normalizeRole(params.role);
    if (!normalizedRole) {
      return { empresaId: "", permissions: [] };
    }

    const empresaId = params.empresaId?.trim() || (await this.resolveEmpresaIdForUser(params.userId, normalizedRole));
    const permissions = await this.getEffectivePermissionsForRole(empresaId, normalizedRole);

    return {
      empresaId,
      permissions: [...permissions].sort(),
    };
  }

  async getPermissionMatrix(empresaId: string) {
    const matrix: Record<string, Record<string, boolean>> = {};

    for (const role of ROLE_ORDER) {
      const effective = await this.getEffectivePermissionsForRole(empresaId, role);
      matrix[role] = {};
      for (const item of PERMISSION_CATALOG) {
        matrix[role][item.key] = effective.has(item.key);
      }
    }

    const modules = new Map<string, { key: string; label: string; permissions: PermissionDefinition[] }>();
    for (const item of PERMISSION_CATALOG) {
      if (!modules.has(item.module)) {
        modules.set(item.module, {
          key: item.module,
          label: item.moduleLabel,
          permissions: [],
        });
      }
      modules.get(item.module)?.permissions.push({ ...item });
    }

    // Interruptores que la pantalla debe mostrar bloqueados (no delegables).
    const bloqueados: Record<string, string[]> = {};
    for (const role of ROLE_ORDER) {
      const keys = PERMISSION_CATALOG.filter((item) => esPermisoBloqueado(role, item.key)).map((item) => item.key);
      if (keys.length) bloqueados[role] = keys;
    }

    return {
      roles: ROLE_ORDER,
      managedRoles: MANAGED_ROLE_ORDER,
      modules: [...modules.values()],
      matrix,
      bloqueados,
    };
  }

  async replacePermissionMatrix(
    empresaId: string,
    input: PermissionMatrixInput,
    actor?: ActorAuditoria | null,
  ) {
    const payloadRoles = Object.keys(input)
      .map((role) => normalizeRole(role))
      .filter((role): role is Rol => role != null && role !== Rol.gerente);

    if (payloadRoles.length === 0) {
      throw new Error("No se recibieron roles validos para actualizar permisos.");
    }

    const uniqueRoles = [...new Set(payloadRoles)];

    for (const role of uniqueRoles) {
      for (const [permiso, valor] of Object.entries(input[role] ?? {})) {
        if (valor === true && esPermisoBloqueado(role, permiso)) {
          const etiqueta = PERMISSION_CATALOG.find((item) => item.key === permiso)?.label ?? permiso;
          throw Object.assign(
            new Error(
              `"${etiqueta}" no se puede dar al rol ${role}: los documentos laborales son solo para el equipo interno de la empresa.`,
            ),
            { status: 400 },
          );
        }
      }
    }

    await this.prisma.$transaction(async (tx) => {
      let overridesAntes: Array<{ rol: string; permiso: string; permitido: boolean }> = [];
      try {
        overridesAntes = await tx.permisoRol.findMany({
          where: { empresaId, rol: { in: uniqueRoles } },
          select: { rol: true, permiso: true, permitido: true },
        });
        await tx.permisoRol.deleteMany({
          where: {
            empresaId,
            rol: { in: uniqueRoles },
          },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2021"
        ) {
          throw new Error(
            "La tabla de permisos aun no existe en la base de datos. Ejecuta las migraciones del backend antes de usar esta pantalla.",
          );
        }

        throw error;
      }

      const rows: Array<{ empresaId: string; rol: Rol; permiso: string; permitido: boolean }> = [];
      const cambios: Array<{ rol: Rol; permiso: string; antes: boolean; despues: boolean }> = [];

      for (const role of uniqueRoles) {
        const defaults = PermissionService.defaultPermissionsForRole(role);
        const roleMatrix = input[role] ?? {};
        const efectivosAntes = aplicarOverrides(
          role,
          defaults,
          overridesAntes.filter((override) => override.rol === role),
        );

        for (const item of PERMISSION_CATALOG) {
          const rawValue = roleMatrix[item.key];
          const value = rawValue == null ? defaults.has(item.key) : rawValue === true;
          const defaultValue = defaults.has(item.key);
          const valorAntes = efectivosAntes.has(item.key);

          if (value !== valorAntes) {
            cambios.push({ rol: role, permiso: item.key, antes: valorAntes, despues: value });
          }

          if (value !== defaultValue) {
            rows.push({
              empresaId,
              rol: role,
              permiso: item.key,
              permitido: value,
            });
          }
        }
      }

      if (rows.length > 0) {
        try {
          await tx.permisoRol.createMany({ data: rows });
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2021"
          ) {
            throw new Error(
              "La tabla de permisos aun no existe en la base de datos. Ejecuta las migraciones del backend antes de guardar cambios.",
            );
          }

          throw error;
        }
      }

      if (cambios.length > 0) {
        const otorgados = cambios.filter((c) => c.despues).map((c) => `${c.rol}:${c.permiso}`);
        const revocados = cambios.filter((c) => !c.despues).map((c) => `${c.rol}:${c.permiso}`);
        const porRol = (valor: "antes" | "despues") =>
          cambios.reduce<Record<string, Record<string, boolean>>>((acc, c) => {
            (acc[c.rol] ??= {})[c.permiso] = c[valor];
            return acc;
          }, {});

        await new AuditoriaService(tx).registrarEstricto({
          modulo: ModuloAuditoria.SEGURIDAD,
          entidad: EntidadAuditoria.PERMISOS_ROL,
          entidadId: empresaId,
          accion: AccionAuditoria.ACTUALIZAR_PERMISOS,
          empresaId,
          actor: actor ?? null,
          descripcion:
            `${describirActor(actor)} cambió la matriz de permisos: ` +
            [
              otorgados.length ? `otorgó ${otorgados.join(", ")}` : "",
              revocados.length ? `revocó ${revocados.join(", ")}` : "",
            ]
              .filter(Boolean)
              .join("; ") +
            ".",
          datosAntes: porRol("antes"),
          datosDespues: porRol("despues"),
          metadataJson: { roles: uniqueRoles, otorgados, revocados },
        });
      }
    });

    await cacheDelete(
      ...uniqueRoles.map((role) => `permisos:rol:v1:${empresaId}:${role}`),
    );

    return this.getPermissionMatrix(empresaId);
  }
}
