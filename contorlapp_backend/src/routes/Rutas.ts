import { Router } from "express";
import AdministradorRoutes from "./Administradores"
import AsistenciaRoutes from "./Asistencia"
import CatalogoOperativoRoutes from "./CatalogoOperativo"
import ConjuntoRoutes from "./Conjuntos"
import CronogramaRoutes from "./Cronograma"
import DefinicionPreventivaRoutes from "./DefinicionPreventiva"
import EmpresaRoutes from "./Empresa"
import GerenteRoutes from "./Gerente"
import InventarioRoutes from "./Inventario"
import MaquinariaRoutes from "./Maquinaria"
import MetaRoutes from "./Meta"
import OperarioRoutes from "./Operario"
import ReportesRoutes from "./Reportes"
import SolicitudInsumoRoutes from "./SolicitudesInsumos"
import SolicitudMaquinariaRoutes from "./SolicitudesMaquinaria"
import SolicitudTareaRoutes from "./SolicitudesTarea"
import SupervisorRoutes from "./Supervisores"
import TareaRoutes from "./Tarea"
import TareaCorrectivaRoutes from "./TareasCorrectivas"
import UbicacionesRoutes from "./Ubicaciones"
import HerramientasRoutes from "./Herramienta"
import SolicitudHerramientasRoutes from "./SolicitudHerramienta"
import HerramientasStockRoutes from "./HerramientaStock"
import AuthRoutes from "./auth"
import RecursoAgendaRoutes from "./RecursoAgenda";
import JefeOperacionesRoutes from './JefeOperaciones'
import NotificacionesRoutes from "./Notificaciones";
import PlanEsperanzaRoutes from "./PlanEsperanza";
import CommerceRoutes from "./Commerce";
import EvidenciaRoutes from "./Evidencias";
import IntegracionesIaRoutes from "./IntegracionesIa";
import PiscinasRoutes from "./Piscinas";
import ComercialRoutes from "./Comercial";
import PublicoCotizacionesRoutes from "./PublicoCotizaciones";
import NovedadesRoutes from "./Novedades";
import ExpedientesRoutes from "./Expedientes";

const rutas = Router();

rutas.use('/administrador', AdministradorRoutes);
rutas.use('/asistencia', AsistenciaRoutes);
rutas.use('/catalogo-operativo', CatalogoOperativoRoutes);
rutas.use('/conjunto', ConjuntoRoutes);
rutas.use('/cronograma', CronogramaRoutes);
rutas.use('/definicion-preventiva', DefinicionPreventivaRoutes);
rutas.use('/empresa', EmpresaRoutes);
rutas.use('/gerente', GerenteRoutes);
rutas.use('/inventario', InventarioRoutes);
rutas.use('/maquinarias', MaquinariaRoutes);
rutas.use('/meta', MetaRoutes)
rutas.use('/operario', OperarioRoutes);
rutas.use('/reporte', ReportesRoutes);
rutas.use('/solicitud-insumo', SolicitudInsumoRoutes);
rutas.use('/solicitud-maquinaria', SolicitudMaquinariaRoutes);
rutas.use('/solicitud-tarea', SolicitudTareaRoutes);
rutas.use('/supervisor', SupervisorRoutes);
rutas.use('/tarea', TareaRoutes);
rutas.use('/tarea-correctiva', TareaCorrectivaRoutes);
rutas.use('/ubicacion', UbicacionesRoutes);
rutas.use('/herramientas', HerramientasRoutes);
rutas.use('/solicitud-herramientas', SolicitudHerramientasRoutes);
rutas.use('/herramientas', HerramientasStockRoutes);
rutas.use('/auth', AuthRoutes);
rutas.use('/recursos', RecursoAgendaRoutes);
rutas.use('/jefe-operaciones', JefeOperacionesRoutes);
rutas.use('/notificaciones', NotificacionesRoutes);
rutas.use('/plan-esperanza', PlanEsperanzaRoutes);
rutas.use('/commerce', CommerceRoutes);
rutas.use('/evidencias', EvidenciaRoutes);
rutas.use('/integraciones-ia', IntegracionesIaRoutes);
rutas.use('/piscinas', PiscinasRoutes);
rutas.use('/comercial', ComercialRoutes);
rutas.use('/publico/cotizaciones', PublicoCotizacionesRoutes);
rutas.use('/novedades', NovedadesRoutes);
rutas.use('/expedientes', ExpedientesRoutes);

export default rutas;
