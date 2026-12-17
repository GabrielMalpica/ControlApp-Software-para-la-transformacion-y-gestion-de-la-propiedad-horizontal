// src/routes/Piscinas.ts — módulo 01 (docs/piscinas.md).
// Las rutas fijas van antes de "/:id" (Express 5 no admite expresiones en
// parámetros). El alcance por rol lo aplica el servicio (404 si no le toca).
import { Router } from "express";

import { PiscinasController } from "../controller/PiscinasController";
import { authRequired } from "../middlewares/auth.middleware";
import { requirePermission } from "../middlewares/permission.middleware";
import { uploadComprobante, uploadEvidencias } from "../middlewares/upload_evidencias";

const router = Router();
const ctrl = new PiscinasController();

router.use(authRequired);

// Panel, indicadores e informes
router.get("/panel", requirePermission("piscinas.ver"), ctrl.panel);
router.get("/hoy", requirePermission("piscinas.ver"), ctrl.hoy);
router.get("/indicadores", requirePermission("piscinas.ver"), ctrl.indicadores);
router.post("/informes", requirePermission("piscinas.informes"), ctrl.informe);
router.get("/reportes/calendario", requirePermission("piscinas.ver"), ctrl.calendarioReporte);
router.get("/reportes/tendencia", requirePermission("piscinas.ver"), ctrl.tendenciaReporte);
router.get("/necesidades-quimicos", requirePermission("piscinas.ver"), ctrl.necesidadesQuimicos);
router.post("/solicitudes-quimicos", requirePermission("piscinas.gestionar"), ctrl.generarSolicitudQuimicos);
router.get("/actividades-sugeridas", requirePermission("piscinas.ver"), ctrl.actividadesSugeridas);

// Vista del administrador (cliente): solo lectura y datos reducidos
router.get("/cliente/piscinas", requirePermission("piscinas.cliente_ver"), ctrl.listarCliente);
router.get("/cliente/piscinas/:id", requirePermission("piscinas.cliente_ver"), ctrl.detalleCliente);
router.post("/cliente/informe", requirePermission("piscinas.cliente_ver"), ctrl.informeCliente);
router.get("/cliente/piscinas/:id/libro", requirePermission("piscinas.cliente_ver"), ctrl.libroCliente);
router.get("/cliente/piscinas/:id/cartel", requirePermission("piscinas.cliente_ver"), ctrl.cartelCliente);

// Catálogo técnico
router.get("/catalogo/parametros", requirePermission("piscinas.ver"), ctrl.listarParametros);
router.post("/catalogo/parametros", requirePermission("piscinas.configurar"), ctrl.crearParametro);
router.patch("/catalogo/parametros/:id", requirePermission("piscinas.configurar"), ctrl.editarParametro);
router.get("/catalogo/parametros/:id/rangos", requirePermission("piscinas.ver"), ctrl.listarRangos);
router.post("/catalogo/parametros/:id/rangos", requirePermission("piscinas.configurar"), ctrl.nuevaVersionRango);
router.get("/catalogo/productos", requirePermission("piscinas.ver"), ctrl.listarProductos);
router.post("/catalogo/productos", requirePermission("piscinas.configurar"), ctrl.crearProducto);
router.patch("/catalogo/productos/:id", requirePermission("piscinas.configurar"), ctrl.editarProducto);
router.post("/catalogo/productos/:id/validar", requirePermission("piscinas.configurar"), ctrl.validarProducto);
router.post("/catalogo/productos/:id/incompatibilidades", requirePermission("piscinas.configurar"), ctrl.agregarIncompatibilidad);
router.delete("/catalogo/productos/:id/incompatibilidades/:otroId", requirePermission("piscinas.configurar"), ctrl.quitarIncompatibilidad);
router.post("/catalogo/productos/:id/formulas", requirePermission("piscinas.configurar"), ctrl.crearFormula);
router.post("/catalogo/formulas/:id/validar", requirePermission("piscinas.configurar"), ctrl.validarFormula);
router.post("/catalogo/formulas/:id/retirar", requirePermission("piscinas.configurar"), ctrl.retirarFormula);

// Mediciones, alertas, tratamientos y laboratorio
router.post("/mediciones", requirePermission("piscinas.medir"), ...uploadEvidencias.array("fotos", 6), ctrl.registrarMedicion);
router.post("/mediciones/:id/anular", requirePermission("piscinas.gestionar", "piscinas.verificar"), ctrl.anularMedicion);
router.post("/mediciones/:id/corregir", requirePermission("piscinas.gestionar", "piscinas.verificar"), ctrl.corregirMedicion);
router.get("/alertas", requirePermission("piscinas.ver"), ctrl.listarAlertas);
router.post("/alertas/:id/recalcular", requirePermission("piscinas.aprobar_tratamiento", "piscinas.configurar"), ctrl.recalcularAlerta);
router.post("/alertas/:id/descartar", requirePermission("piscinas.verificar"), ctrl.descartarAlerta);
router.get("/tratamientos", requirePermission("piscinas.ver"), ctrl.listarTratamientos);
router.post("/tratamientos/:id/aprobar", requirePermission("piscinas.aprobar_tratamiento"), ctrl.aprobarTratamiento);
router.post("/tratamientos/:id/verificar", requirePermission("piscinas.verificar"), ctrl.verificarTratamiento);
router.get("/laboratorios", requirePermission("piscinas.ver"), ctrl.listarLaboratorios);
router.post("/laboratorios/:id/revisar", requirePermission("piscinas.laboratorio"), ctrl.revisarLaboratorio);

// Conjuntos y lugares (la piscina es una zona o un área del conjunto)
router.get("/conjuntos", requirePermission("piscinas.ver"), ctrl.resumenConjuntos);
router.get("/conjuntos/:nit/lugares", requirePermission("piscinas.ver"), ctrl.lugaresConjunto);
router.post("/volumen/vista-previa", requirePermission("piscinas.ver"), ctrl.vistaPreviaVolumen);

// Toma de parámetros en las tareas (check "Requiere toma de parámetros")
router.get("/tareas/:tareaId/formulario-toma", requirePermission("piscinas.medir", "tareas.cerrar"), ctrl.formularioToma);
router.get("/tomas-pendientes", requirePermission("piscinas.ver"), ctrl.tomasPendientes);
router.post("/tomas-tardias", requirePermission("piscinas.medir"), ctrl.registrarTomaTardia);

// Piscinas
router.get("/", requirePermission("piscinas.ver"), ctrl.listar);
router.post("/", requirePermission("piscinas.gestionar"), ctrl.crear);
router.get("/:id", requirePermission("piscinas.ver"), ctrl.obtener);
router.get("/:id/resumen", requirePermission("piscinas.ver"), ctrl.resumen);
router.get("/:id/libro", requirePermission("piscinas.informes"), ctrl.libro);
router.get("/:id/cartel", requirePermission("piscinas.informes"), ctrl.cartel);
router.patch("/:id", requirePermission("piscinas.gestionar"), ctrl.actualizar);
router.post("/:id/volumen", requirePermission("piscinas.gestionar"), ctrl.confirmarVolumen);
router.post("/:id/lugar", requirePermission("piscinas.gestionar"), ctrl.cambiarLugar);
router.post("/:id/activo", requirePermission("piscinas.gestionar"), ctrl.cambiarActivo);
router.put("/:id/parametros", requirePermission("piscinas.gestionar"), ctrl.configurarParametros);
router.post("/:id/estado", requirePermission("piscinas.restringir"), ctrl.cambiarEstado);
router.get("/:id/historial", requirePermission("piscinas.ver"), ctrl.historial);
router.post("/:id/preventivas", requirePermission("piscinas.gestionar"), ctrl.crearPreventivas);
router.get("/:id/formulario-medicion", requirePermission("piscinas.medir"), ctrl.formularioMedicion);
router.get("/:id/mediciones", requirePermission("piscinas.ver"), ctrl.listarMediciones);
router.post("/:id/laboratorios", requirePermission("piscinas.laboratorio"), ...uploadComprobante.single("informe"), ctrl.registrarLaboratorio);

export default router;
