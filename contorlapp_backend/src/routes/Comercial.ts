// src/routes/Comercial.ts — módulo 02 (docs/comercial.md).
// Rutas fijas antes de "/:id" (Express 5). Permisos por acción; el alcance es
// la empresa del token (los servicios responden 404 fuera de ella).
import { Router } from "express";

import { ComercialController } from "../controller/ComercialController";
import { authRequired } from "../middlewares/auth.middleware";
import { requirePermission } from "../middlewares/permission.middleware";
import { uploadEvidencias, uploadImagenMemoria } from "../middlewares/upload_evidencias";

const router = Router();
const ctrl = new ComercialController();

router.use(authRequired);

router.get("/panel", requirePermission("cotizaciones.ver", "ordenes_servicio.ver"), ctrl.panel);
router.get(
  "/personas",
  requirePermission("ordenes_servicio.programar", "piscinas.gestionar", "cotizaciones.crear"),
  ctrl.personas,
);

// Configuración
router.get("/lineas", requirePermission("cotizaciones.ver", "ordenes_servicio.ver"), ctrl.listarLineas);
router.post("/lineas", requirePermission("comercial.configurar"), ctrl.crearLinea);
router.patch("/lineas/:id", requirePermission("comercial.configurar"), ctrl.editarLinea);
router.put("/lineas/:id/logo", requirePermission("comercial.configurar"), ...uploadImagenMemoria.single("logo"), ctrl.guardarLogo);
router.get("/lineas/:id/logo", requirePermission("cotizaciones.ver"), ctrl.logo);
router.get("/tratamientos", requirePermission("cotizaciones.ver"), ctrl.listarTratamientos);
router.post("/tratamientos", requirePermission("comercial.configurar"), ctrl.crearTratamiento);
router.put("/tratamientos/:id", requirePermission("comercial.configurar"), ctrl.editarTratamiento);
router.post("/tratamientos/:id/validar", requirePermission("comercial.configurar"), ctrl.validarTratamiento);
// Costos de insumos: van aparte de Insumo para no salir en sus listados.
router.get("/costos-insumos", requirePermission("cotizaciones.costos_ver"), ctrl.listarCostosInsumos);
router.put("/costos-insumos/:id", requirePermission("cotizaciones.costos_ver"), ctrl.fijarCostoInsumo);
router.get("/conceptos", requirePermission("cotizaciones.ver"), ctrl.listarConceptos);
router.post("/conceptos", requirePermission("comercial.configurar"), ctrl.crearConcepto);
router.patch("/conceptos/:id", requirePermission("comercial.configurar"), ctrl.editarConcepto);

// Clientes y prospectos
router.get("/clientes", requirePermission("cotizaciones.ver"), ctrl.listarClientes);
router.post("/clientes", requirePermission("cotizaciones.crear"), ctrl.crearCliente);
router.post("/clientes/duplicados", requirePermission("cotizaciones.crear"), ctrl.duplicadosCliente);
router.post("/clientes/desde-conjunto/:nit", requirePermission("cotizaciones.crear", "novedades.gestionar"), ctrl.clienteDesdeConjunto);
router.get("/clientes/:id", requirePermission("cotizaciones.ver"), ctrl.obtenerCliente);
router.patch("/clientes/:id", requirePermission("cotizaciones.crear"), ctrl.editarCliente);

// Solicitudes de cotización
router.get("/solicitudes", requirePermission("cotizaciones.ver"), ctrl.listarSolicitudes);
router.post("/solicitudes", requirePermission("cotizaciones.crear", "novedades.gestionar"), ...uploadEvidencias.array("evidencias", 6), ctrl.crearSolicitud);
router.post("/solicitudes/:id/descartar", requirePermission("cotizaciones.crear"), ctrl.descartarSolicitud);

// Cotizaciones
router.get("/cotizaciones", requirePermission("cotizaciones.ver"), ctrl.listarCotizaciones);
router.post("/cotizaciones", requirePermission("cotizaciones.crear"), ctrl.crearCotizacion);
router.get("/cotizaciones/:id", requirePermission("cotizaciones.ver"), ctrl.obtenerCotizacion);
router.put("/cotizaciones/:id", requirePermission("cotizaciones.crear"), ctrl.editarCotizacion);
router.post("/cotizaciones/:id/duplicar", requirePermission("cotizaciones.crear"), ctrl.duplicarCotizacion);
router.post("/cotizaciones/:id/revision", requirePermission("cotizaciones.crear"), ctrl.enviarARevision);
router.post("/cotizaciones/:id/autorizar", requirePermission("cotizaciones.autorizar"), ctrl.autorizarCotizacion);
router.post("/cotizaciones/:id/emitir", requirePermission("cotizaciones.emitir"), ctrl.emitirCotizacion);
router.post("/cotizaciones/:id/envios", requirePermission("cotizaciones.emitir"), ...uploadEvidencias.array("evidencias", 6), ctrl.registrarEnvio);
router.post("/cotizaciones/:id/decision", requirePermission("cotizaciones.aprobacion_registrar"), ...uploadEvidencias.array("evidencias", 6), ctrl.registrarDecision);
router.post("/cotizaciones/:id/nueva-version", requirePermission("cotizaciones.emitir"), ctrl.nuevaVersion);
router.post("/cotizaciones/:id/anular", requirePermission("cotizaciones.emitir"), ctrl.anularCotizacion);
router.post("/cotizaciones/:id/enlace", requirePermission("cotizaciones.emitir"), ctrl.generarEnlace);
router.get("/cotizaciones/:id/pdf", requirePermission("cotizaciones.ver"), ctrl.pdfCotizacion);
router.get("/cotizaciones/:id/vista-previa", requirePermission("cotizaciones.ver"), ctrl.vistaPrevia);

// Órdenes de servicio
router.get("/ordenes", requirePermission("ordenes_servicio.ver"), ctrl.listarOrdenes);
router.get("/ordenes/aprobadas-sin-orden", requirePermission("ordenes_servicio.crear"), ctrl.aprobadasSinOrden);
router.post("/ordenes", requirePermission("ordenes_servicio.crear"), ctrl.crearOrden);
router.get("/ordenes/:id", requirePermission("ordenes_servicio.ver"), ctrl.obtenerOrden);
router.put("/ordenes/:id/programacion", requirePermission("ordenes_servicio.programar"), ctrl.programarOrden);
router.post("/ordenes/:id/emitir", requirePermission("ordenes_servicio.programar"), ctrl.emitirOrden);
router.post("/ordenes/:id/reprogramar", requirePermission("ordenes_servicio.programar"), ctrl.reprogramarOrden);
router.post("/ordenes/:id/suspender", requirePermission("ordenes_servicio.programar"), ctrl.suspenderOrden);
router.post("/ordenes/:id/reanudar", requirePermission("ordenes_servicio.programar"), ctrl.reanudarOrden);
router.post("/ordenes/:id/cancelar", requirePermission("ordenes_servicio.cancelar"), ctrl.cancelarOrden);
router.post("/ordenes/:id/recursos", requirePermission("ordenes_servicio.programar"), ctrl.agregarRecurso);
router.post("/ordenes/:id/recursos/:recursoId/estado", requirePermission("ordenes_servicio.programar"), ctrl.estadoRecurso);
router.post("/ordenes/:id/verificar", requirePermission("ordenes_servicio.verificar"), ctrl.verificarOrden);
router.post("/ordenes/:id/entrega", requirePermission("ordenes_servicio.verificar"), ...uploadEvidencias.array("evidencias", 6), ctrl.entregarOrden);
router.post("/ordenes/:id/cerrar", requirePermission("ordenes_servicio.verificar"), ctrl.cerrarOrden);
router.post("/ordenes/:id/facturacion", requirePermission("ordenes_servicio.facturacion"), ctrl.solicitarFacturacion);
router.get("/ordenes/:id/documento/:tipo", requirePermission("ordenes_servicio.ver"), ctrl.documentoOrden);

// Facturación
router.get("/facturacion", requirePermission("ordenes_servicio.facturacion"), ctrl.listarFacturacion);
router.post("/facturacion/:id/factura", requirePermission("ordenes_servicio.facturacion"), ctrl.registrarFactura);

export default router;
