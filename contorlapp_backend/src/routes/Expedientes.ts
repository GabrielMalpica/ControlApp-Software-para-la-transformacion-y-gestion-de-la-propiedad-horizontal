// src/routes/Expedientes.ts — expediente laboral (docs/expediente-laboral.md).
// Solo el equipo interno que gestiona personal: gerente, jefe de operaciones y
// supervisor, cada uno con su permiso. Las rutas fijas van antes de /:usuarioId.
import { Router } from "express";

import { ExpedienteLaboralController } from "../controller/ExpedienteLaboralController";
import { authRequired } from "../middlewares/auth.middleware";
import { requirePermission } from "../middlewares/permission.middleware";
import { requireRoles } from "../middlewares/role.middleware";
import { uploadDocumentoLaboral } from "../middlewares/upload_evidencias";

const router = Router();
const controller = new ExpedienteLaboralController();

router.use(authRequired, requireRoles("gerente", "jefe_operaciones", "supervisor"));

router.get("/", requirePermission("expedientes.ver"), controller.listar);
router.get("/requisitos", requirePermission("expedientes.cargar"), controller.requisitos);

router.get("/config/tipos", requirePermission("expedientes.configurar", "expedientes.cargar"), controller.listarTipos);
router.post("/config/tipos", requirePermission("expedientes.configurar"), controller.crearTipo);
router.patch("/config/tipos/:id", requirePermission("expedientes.configurar"), controller.editarTipo);

router.get("/documentos/:id/versiones", requirePermission("expedientes.ver"), controller.versiones);
router.get("/documentos/:id/archivo", requirePermission("expedientes.ver"), controller.archivo);
router.patch("/documentos/:id", requirePermission("expedientes.cargar"), controller.editar);
router.post(
  "/documentos/:id/reemplazar",
  requirePermission("expedientes.cargar"),
  ...uploadDocumentoLaboral.single("archivo"),
  controller.reemplazar,
);
router.post("/documentos/:id/anular", requirePermission("expedientes.anular"), controller.anular);
// Purga: solo el rol gerente, fuera de la matriz de permisos.
router.delete("/documentos/:id", requireRoles("gerente"), controller.purgar);

router.get("/:usuarioId", requirePermission("expedientes.ver"), controller.obtener);
router.get("/:usuarioId/historial", requirePermission("expedientes.ver"), controller.historial);
router.post(
  "/:usuarioId/documentos",
  requirePermission("expedientes.cargar"),
  ...uploadDocumentoLaboral.single("archivo"),
  controller.subir,
);

export default router;
