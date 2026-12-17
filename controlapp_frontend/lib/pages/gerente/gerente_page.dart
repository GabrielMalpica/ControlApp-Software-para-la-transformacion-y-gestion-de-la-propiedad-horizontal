import 'package:flutter/material.dart';

import '../../api/gerente_api.dart';
import 'package:flutter_application_1/model/conjunto_model.dart';
import 'package:flutter_application_1/model/inventario_activo_model.dart';
import 'package:flutter_application_1/pages/cumpleanos_page.dart';
import 'package:flutter_application_1/pages/commerce_catalog_page.dart';
import 'package:flutter_application_1/pages/mora_clientes_page.dart';
import 'package:flutter_application_1/pages/pagos_admin_page.dart';
import 'package:flutter_application_1/pages/solicitudes_web_page.dart';
import 'package:flutter_application_1/pages/conjunto_orders_page.dart';
import 'package:flutter_application_1/pages/compartidos/reportes_dashboard_page.dart';
import 'package:flutter_application_1/pages/festivos_page.dart';
import 'package:flutter_application_1/pages/recursos/centro_recursos_page.dart';
import 'package:flutter_application_1/pages/recursos/recursos_conjunto_page.dart';
import 'package:flutter_application_1/pages/gerente/catalogo_operativo_page.dart';
import 'package:flutter_application_1/pages/gerente/compromisos_page.dart';
import 'package:flutter_application_1/pages/gerente/compromisos_por_conjunto_page.dart';
import 'package:flutter_application_1/pages/gerente/consignas_valor_agregado_page.dart';
import 'package:flutter_application_1/pages/gerente/gestion_permisos_page.dart';
import 'package:flutter_application_1/pages/gerente/integraciones_ia_page.dart';
import 'package:flutter_application_1/pages/gerente/mapa_conjunto_page.dart';
import 'package:flutter_application_1/pages/gerente/carga_residentes_page.dart';
import 'package:flutter_application_1/pages/gerente/carga_conjunto_page.dart';
import 'package:flutter_application_1/pages/gerente/crear_insumo_page.dart';
import 'package:flutter_application_1/pages/gerente/crear_residente_page.dart';
import 'package:flutter_application_1/pages/gerente/residentes_page.dart';
import 'package:flutter_application_1/pages/gerente/lista_conjuntos_page.dart';
import 'package:flutter_application_1/pages/gerente/lista_insumos_page.dart';
import 'package:flutter_application_1/pages/gerente/reportes_general_dashboard_page.dart';
import 'package:flutter_application_1/pages/gerente/usuarios_conjunto_page.dart';
import 'package:flutter_application_1/pages/gerente/zonificacion_page.dart';
import 'package:flutter_application_1/pages/inventario_activos_page.dart';
import 'package:flutter_application_1/pages/inventario_page.dart';
import 'package:flutter_application_1/pages/preventivas_page.dart';
import 'package:flutter_application_1/pages/comercial/comercial_page.dart';
import 'package:flutter_application_1/pages/expedientes/expedientes_page.dart';
import 'package:flutter_application_1/pages/novedades/novedades_page.dart';
import 'package:flutter_application_1/pages/piscinas/piscinas_modulo_page.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/logout.dart';
import 'package:flutter_application_1/service/app_constants.dart';
import 'package:flutter_application_1/widgets/cambiar_contrasena_action.dart';
import 'package:flutter_application_1/widgets/cumpleanos_banner.dart';
import 'package:flutter_application_1/widgets/dashboard_tile.dart';
import 'package:flutter_application_1/widgets/dashboard_shell.dart';
import 'package:flutter_application_1/widgets/notificaciones_action.dart';
import 'package:flutter_application_1/widgets/perfil_action.dart';
import 'package:flutter_application_1/widgets/responsive_appbar_actions.dart';
import 'package:flutter_application_1/widgets/skeleton.dart';

import '../../service/theme.dart';
import 'crear_usuario_page.dart';
import 'lista_usuarios_page.dart';
import '../cronograma_page.dart';
import '../cronograma_impresion_page.dart';
import '../crear_cronograma_page.dart';
import '../plan_esperanza_page.dart';
import 'crear_conjunto_page.dart';
import '../asistencia_grid_page.dart';
import '../asistencia_qr_page.dart';
import '../turnos_extra_page.dart';

import 'package:flutter_application_1/service/app_feedback.dart';

/// ---------- TOP LEVEL HELPERS (para que no rompa en Flutter Web) ----------

class _Tile {
  final String title;
  final IconData icon;
  final Color color;
  final VoidCallback onTap;
  _Tile(this.title, this.icon, this.color, this.onTap);
}

class _TileSection {
  final String title;
  final List<_Tile> tiles;
  const _TileSection(this.title, this.tiles);
}

/// Acciones del menú superior (AppBar)
enum _QuickAction {
  // Usuarios y residentes
  usuariosGestion,
  usuarioCrear,
  expedientesLaborales,
  residentesGestion,
  residenteCrear,
  residentesCarga,
  permisosGestion,

  // Comercio
  catalogoComercial,
  catalogoInsumosEcommerce,
  pedidosConjunto,

  // Conjuntos
  conjuntoCrear,
  conjuntoCarga,
  conjuntosGestion,

  // Catálogos
  catalogoInsumos,
  catalogoMaquinaria,
  catalogoHerramientas,
  stockHerramientasEmpresa,
  catalogoOperativo,

  // Creación
  crearInsumo,
  crearMaquinaria,
  crearHerramienta,

  // Planeación y tareas
  tareaCrear,
  cronogramaCrear,
  agendaRecursos,
  agendaGeneralRecursos,
  festivosCrear,

  // Solicitudes y agenda
  solicitudInsumo,

  // Extras
  cumpleanos,
  asistenciaGeneral,
}

class GerenteDashboardPage extends StatefulWidget {
  const GerenteDashboardPage({super.key});

  @override
  State<GerenteDashboardPage> createState() => _GerenteDashboardPageState();
}

class _GerenteDashboardPageState extends State<GerenteDashboardPage> {
  final GerenteApi _gerenteApi = GerenteApi();

  List<Conjunto> _conjuntos = [];
  String? _conjuntoSeleccionadoNit;
  bool _cargandoConjuntos = true;
  String? _errorConjuntos;

  Conjunto? get _conjuntoSeleccionado {
    if (_conjuntoSeleccionadoNit == null) return null;
    try {
      return _conjuntos.firstWhere((c) => c.nit == _conjuntoSeleccionadoNit);
    } catch (_) {
      return _conjuntos.isNotEmpty ? _conjuntos.first : null;
    }
  }

  bool get _hayConjunto => _conjuntoSeleccionado != null;

  @override
  void initState() {
    super.initState();
    _cargarConjuntos();
  }

  Future<void> _cargarConjuntos() async {
    try {
      final lista = await _gerenteApi.listarConjuntos();
      if (!mounted) return;
      final seleccionadoActual = _conjuntoSeleccionadoNit;
      setState(() {
        _conjuntos = lista;
        _cargandoConjuntos = false;
        _errorConjuntos = null;
        if (_conjuntos.isNotEmpty) {
          final existeSeleccionado =
              seleccionadoActual != null &&
              _conjuntos.any((c) => c.nit == seleccionadoActual);
          _conjuntoSeleccionadoNit = existeSeleccionado
              ? seleccionadoActual
              : _conjuntos.first.nit;
        } else {
          _conjuntoSeleccionadoNit = null;
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _cargandoConjuntos = false;
        _errorConjuntos = AppError.messageOf(e);
      });
    }
  }

  Future<void> _abrirYRecargar(Widget page) async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => page));
    if (!mounted) return;
    await _cargarConjuntos();
  }

  void _snack(String msg) {
    AppFeedback.showFromSnackBar(context, SnackBar(content: Text(msg)));
  }

  bool _requiereConjuntoOrWarn() {
    if (_hayConjunto) return true;
    _snack("Primero crea un conjunto (en Atajos) para usar esta opción.");
    return false;
  }

  // =========================
  // UI helpers (igual a foto)
  // =========================

  int _gridCountForWidth(double w) {
    if (w >= 1100) return 4;
    if (w >= 800) return 4;
    if (w >= 520) return 3;
    return 2;
  }

  Widget _dashboardCard({
    required String title,
    required IconData icon,
    required Color accent,
    VoidCallback? onTap,
  }) {
    return DashboardTile(title: title, color: accent, icon: icon, onTap: onTap);
  }

  Widget _sectionHeader(String title) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(
        children: [
          Container(
            width: 8,
            height: 8,
            decoration: const BoxDecoration(
              shape: BoxShape.circle,
              color: AppTheme.primary,
            ),
          ),
          const SizedBox(width: 8),
          Text(
            title,
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
          ),
        ],
      ),
    );
  }

  Widget _sectionGrid(List<_Tile> tiles, int crossAxisCount) {
    return GridView.builder(
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: crossAxisCount,
        crossAxisSpacing: 14,
        mainAxisSpacing: 14,
        childAspectRatio: 1.05,
      ),
      itemCount: tiles.length,
      itemBuilder: (_, i) {
        final t = tiles[i];
        return _dashboardCard(
          title: t.title,
          icon: t.icon,
          accent: t.color,
          onTap: t.onTap,
        );
      },
    );
  }

  // =========================
  // PopupMenu (Atajos)
  // =========================

  List<PopupMenuEntry<_QuickAction>> _buildQuickMenuItems({
    required bool enabledNit,
  }) {
    PopupMenuItem<_QuickAction> item(
      _QuickAction v,
      String text,
      IconData icon, {
      bool enabled = true,
    }) {
      return PopupMenuItem<_QuickAction>(
        value: v,
        enabled: enabled,
        child: Row(
          children: [
            Icon(icon, size: 18, color: enabled ? null : Colors.grey),
            const SizedBox(width: 10),
            Expanded(child: Text(text)),
          ],
        ),
      );
    }

    PopupMenuItem<_QuickAction> header(String text, IconData icon) {
      return PopupMenuItem<_QuickAction>(
        enabled: false,
        child: Row(
          children: [
            Icon(icon, size: 18, color: Colors.black54),
            const SizedBox(width: 10),
            Text(
              text,
              style: const TextStyle(
                fontWeight: FontWeight.bold,
                color: Colors.black54,
              ),
            ),
          ],
        ),
      );
    }

    return [
      header("Usuarios y residentes", Icons.people_alt_outlined),
      item(
        _QuickAction.usuariosGestion,
        "Gestión de usuarios",
        Icons.people,
        enabled: enabledNit,
      ),
      item(
        _QuickAction.usuarioCrear,
        "Crear usuario",
        Icons.person_add_alt_1,
        enabled: enabledNit,
      ),
      if (PermissionService.instance.can('expedientes.ver'))
        item(
          _QuickAction.expedientesLaborales,
          "Expedientes laborales",
          Icons.folder_shared_outlined,
        ),
      item(
        _QuickAction.residentesGestion,
        "Gestion residentes",
        Icons.groups_2_outlined,
        enabled: enabledNit,
      ),
      item(
        _QuickAction.residenteCrear,
        "Crear residente",
        Icons.person_add,
        enabled: enabledNit,
      ),
      item(
        _QuickAction.residentesCarga,
        "Carga masiva residentes",
        Icons.upload_file,
        enabled: enabledNit,
      ),
      item(
        _QuickAction.permisosGestion,
        "Gestionar permisos",
        Icons.admin_panel_settings_outlined,
      ),

      const PopupMenuDivider(),

      header("Comercio", Icons.storefront),
      item(_QuickAction.catalogoComercial, "Explorar tienda", Icons.storefront),
      item(
        _QuickAction.catalogoInsumosEcommerce,
        "Comprar insumos",
        Icons.inventory_2,
      ),
      item(
        _QuickAction.pedidosConjunto,
        "Pedidos de conjunto",
        Icons.receipt_long_outlined,
        enabled: enabledNit,
      ),

      const PopupMenuDivider(),

      header("Conjuntos", Icons.apartment),
      item(_QuickAction.conjuntoCrear, "Crear conjunto", Icons.add_business),
      item(_QuickAction.conjuntoCarga, "Cargar desde Excel", Icons.upload_file),
      item(
        _QuickAction.conjuntosGestion,
        "Gestión de conjuntos",
        Icons.business,
      ),

      const PopupMenuDivider(),

      header("Catálogos", Icons.list_alt_outlined),
      item(
        _QuickAction.catalogoInsumos,
        "Catálogo de insumos",
        Icons.inventory_2_outlined,
        enabled: true,
      ),
      item(
        _QuickAction.catalogoMaquinaria,
        "Catálogo de maquinaria",
        Icons.precision_manufacturing_outlined,
        enabled: true,
      ),
      item(
        _QuickAction.catalogoHerramientas,
        "Catálogo de herramientas",
        Icons.handyman_outlined,
        enabled: true,
      ),
      item(
        _QuickAction.stockHerramientasEmpresa,
        "Stock herramientas empresa",
        Icons.inventory_2,
        enabled: true,
      ),
      item(
        _QuickAction.catalogoOperativo,
        "Categorías y perfiles",
        Icons.category_outlined,
        enabled: true,
      ),

      const PopupMenuDivider(),

      header("Creación", Icons.add_circle_outline),
      item(
        _QuickAction.crearInsumo,
        "Crear insumo",
        Icons.inventory,
        enabled: enabledNit,
      ),
      item(
        _QuickAction.crearMaquinaria,
        "Crear maquinaria",
        Icons.build,
        enabled: true,
      ),
      item(
        _QuickAction.crearHerramienta,
        "Crear herramienta",
        Icons.handyman,
        enabled: enabledNit,
      ),

      const PopupMenuDivider(),

      header("Planeación y tareas", Icons.calendar_month),
      item(
        _QuickAction.tareaCrear,
        "Crear tarea",
        Icons.add_task,
        enabled: enabledNit,
      ),
      item(
        _QuickAction.cronogramaCrear,
        "Crear cronograma",
        Icons.calendar_today,
        enabled: enabledNit,
      ),
      item(
        _QuickAction.agendaRecursos,
        "Centro de recursos (asignar maquinaria y herramientas)",
        Icons.event_repeat,
      ),
      item(
        _QuickAction.agendaGeneralRecursos,
        "Agenda general de recursos (dónde está cada equipo)",
        Icons.view_timeline_outlined,
      ),
      item(_QuickAction.festivosCrear, "Crear días festivos", Icons.event),

      const PopupMenuDivider(),

      header("Solicitudes y agenda", Icons.shopping_cart_outlined),
      item(
        _QuickAction.solicitudInsumo,
        "Solicitudes de insumos",
        Icons.inventory_2_outlined,
        enabled: enabledNit,
      ),

      const PopupMenuDivider(),

      header("Extras", Icons.more_horiz),
      item(
        _QuickAction.cumpleanos,
        "Cumpleaños del mes",
        Icons.cake_outlined,
        enabled: true,
      ),
      item(
        _QuickAction.asistenciaGeneral,
        "Asistencia (todos los conjuntos)",
        Icons.fact_check_outlined,
        enabled: true,
      ),
    ];
  }

  Future<void> _handleQuickAction(_QuickAction action) async {
    final String? nit = _conjuntoSeleccionado?.nit;

    Future<void> go(Widget page) async {
      final changed = await Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => page),
      );

      if (!mounted) return;
      if (changed == true) {
        await _cargarConjuntos();
        if (mounted) {
          _snack("Cambios guardados correctamente.");
        }
      }
    }

    switch (action) {
      case _QuickAction.usuariosGestion:
        if (!_requiereConjuntoOrWarn()) return;
        await go(ListaUsuariosPage(nit: nit!));
        return;

      case _QuickAction.usuarioCrear:
        if (!_requiereConjuntoOrWarn()) return;
        await go(CrearUsuarioPage(nit: nit!));
        return;

      case _QuickAction.expedientesLaborales:
        await go(const ExpedientesPage());
        return;

      case _QuickAction.residentesGestion:
        if (!_requiereConjuntoOrWarn()) return;
        await go(
          ResidentesPage(
            conjuntoFijoNit: nit,
            conjuntoFijoNombre: _conjuntoSeleccionado?.nombre,
          ),
        );
        return;

      case _QuickAction.residenteCrear:
        if (!_requiereConjuntoOrWarn()) return;
        await go(
          CrearResidentePage(
            conjuntoFijoNit: nit,
            conjuntoFijoNombre: _conjuntoSeleccionado?.nombre,
          ),
        );
        return;

      case _QuickAction.residentesCarga:
        if (!_requiereConjuntoOrWarn()) return;
        await go(
          CargaResidentesPage(
            conjuntoFijoNit: nit,
            conjuntoFijoNombre: _conjuntoSeleccionado?.nombre,
          ),
        );
        return;

      case _QuickAction.permisosGestion:
        await go(const GestionPermisosPage());
        return;

      case _QuickAction.catalogoComercial:
        await go(const CommerceCatalogPage(title: 'Tienda'));
        return;

      case _QuickAction.catalogoInsumosEcommerce:
        await go(
          CommerceCatalogPage(
            title: 'Comprar insumos',
            initialScope: CommerceCatalogScope.conjunto,
            enableCart: true,
            initialConjuntoId: nit,
            initialConjuntoNombre: _conjuntoSeleccionado?.nombre,
          ),
        );
        return;

      case _QuickAction.pedidosConjunto:
        if (!_requiereConjuntoOrWarn()) return;
        await go(ConjuntoOrdersPage(initialConjuntoId: nit));
        return;

      case _QuickAction.conjuntoCrear:
        await go(CrearConjuntoPage(nit: AppConstants.empresaNit));
        return;

      case _QuickAction.conjuntoCarga:
        await go(const CargaConjuntoPage());
        return;

      case _QuickAction.conjuntosGestion:
        await go(ListaConjuntosPage(nit: nit ?? ''));
        return;

      case _QuickAction.crearInsumo:
        if (!_requiereConjuntoOrWarn()) return;
        await go(CrearInsumoPage(nit: nit!));
        return;

      case _QuickAction.crearMaquinaria:
        await go(
          InventarioActivosPage(
            empresaId: AppConstants.empresaNit,
            soloEmpresa: true,
            abrirCreacionInicial: true,
          ),
        );
        return;

      case _QuickAction.crearHerramienta:
        await go(
          InventarioActivosPage(
            empresaId: AppConstants.empresaNit,
            initialClase: ClaseActivoInventario.herramienta,
            soloEmpresa: true,
            abrirCreacionInicial: true,
          ),
        );
        return;

      case _QuickAction.catalogoInsumos:
        await go(const ListaInsumosPage());
        return;

      case _QuickAction.catalogoMaquinaria:
        await go(
          InventarioActivosPage(
            empresaId: AppConstants.empresaNit,
            soloEmpresa: true,
          ),
        );
        return;

      case _QuickAction.catalogoHerramientas:
        await go(
          InventarioActivosPage(
            empresaId: AppConstants.empresaNit,
            initialClase: ClaseActivoInventario.herramienta,
            soloEmpresa: true,
          ),
        );
        return;

      case _QuickAction.catalogoOperativo:
        await go(const CatalogoOperativoPage());
        return;

      case _QuickAction.stockHerramientasEmpresa:
        await go(
          InventarioActivosPage(
            empresaId: AppConstants.empresaNit,
            initialClase: ClaseActivoInventario.herramienta,
            soloEmpresa: true,
          ),
        );
        return;

      case _QuickAction.tareaCrear:
        if (!_requiereConjuntoOrWarn()) return;
        await go(
          CronogramaPage(
            nit: nit!,
            conjuntoNombre: _conjuntoSeleccionado?.nombre,
          ),
        );
        return;

      case _QuickAction.solicitudInsumo:
        if (!_requiereConjuntoOrWarn()) return;
        // go(SolicitudInsumoPage(nit: nit!));
        return;

      case _QuickAction.agendaRecursos:
        await go(CentroRecursosPage(empresaNit: AppConstants.empresaNit));
        return;

      case _QuickAction.agendaGeneralRecursos:
        await go(
          CentroRecursosPage(
            empresaNit: AppConstants.empresaNit,
            pestanaInicial: 1,
          ),
        );
        return;

      case _QuickAction.cumpleanos:
        await go(const CumpleanosPage());
        return;

      case _QuickAction.cronogramaCrear:
        if (!_requiereConjuntoOrWarn()) return;
        await go(CrearCronogramaPage(nit: nit!));
        return;

      case _QuickAction.festivosCrear:
        await go(FestivosPage());
        return;

      case _QuickAction.asistenciaGeneral:
        await go(const AsistenciaGridPage());
        return;
    }
  }

  Widget _buildBody() {
    if (_cargandoConjuntos) {
      return const DashboardScaffold(
        title: 'Panel del gerente',
        headline: 'Todo el control del servicio en un solo tablero.',
        description:
            'Accede más rápido a la operación diaria, la planeación y el seguimiento del conjunto.',
        leadingBadge: 'Vision ejecutiva y operativa',
        child: SkeletonDashboardGrid(tiles: 8, padding: EdgeInsets.zero),
      );
    }

    if (_errorConjuntos != null) {
      return DashboardScaffold(
        title: 'Panel del gerente',
        headline: 'No pudimos cargar los conjuntos.',
        description:
            'Revisa la conexion o intenta de nuevo para continuar con la gestion del servicio.',
        leadingBadge: 'Vision ejecutiva y operativa',
        child: DashboardEmptyStateCard(
          title: 'Carga pendiente',
          message: _errorConjuntos!,
          icon: Icons.wifi_off_rounded,
        ),
      );
    }

    if (_conjuntoSeleccionado == null) {
      return const DashboardScaffold(
        title: 'Panel del gerente',
        headline: 'Aún no hay conjuntos configurados.',
        description:
            'Crea el primer conjunto desde Atajos para habilitar tareas, inventario, cronogramas y reportes.',
        leadingBadge: 'Vision ejecutiva y operativa',
        child: DashboardEmptyStateCard(
          title: 'Sin conjuntos',
          message:
              'Cuando registres el primer conjunto, aqui aparecera el panel principal.',
          icon: Icons.apartment_rounded,
        ),
      );
    }

    final Conjunto conjunto = _conjuntoSeleccionado!;
    final String nit = conjunto.nit;
    final String nombreConjunto = conjunto.nombre;

    final sections = <_TileSection>[
      _TileSection("Operacion diaria", [
        _Tile(
          "Plan Esperanza",
          Icons.health_and_safety,
          AppTheme.primary,
          () => _abrirYRecargar(
            PlanEsperanzaPage(nit: nit, nombreConjunto: nombreConjunto),
          ),
        ),
        _Tile(
          "Consignas especiales diarias",
          Icons.checklist_rounded,
          Colors.indigo,
          () {
            Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) =>
                    CompromisosPage(nit: nit, nombreConjunto: nombreConjunto),
              ),
            );
          },
        ),
        _Tile(
          "Consignas especiales inicio contrato",
          Icons.fact_check_outlined,
          AppTheme.accent,
          () => Navigator.push(
            context,
            MaterialPageRoute(
              builder: (_) => ConsignasValorAgregadoPage(conjunto: conjunto),
            ),
          ),
        ),
        _Tile("Mapa de areas", Icons.account_tree_outlined, Colors.teal, () {
          _abrirYRecargar(MapaConjuntoPage(conjuntoNit: nit));
        }),
      ]),
      _TileSection("Planeacion y recursos", [
        _Tile(
          "Definir tarea preventiva",
          Icons.build_circle_outlined,
          Colors.deepOrange,
          () => _abrirYRecargar(PreventivasPage(nit: nit)),
        ),
        _Tile("Cronograma", Icons.calendar_month, Colors.purple, () {
          _abrirYRecargar(
            CronogramaPage(nit: nit, conjuntoNombre: conjunto.nombre),
          );
        }),
        _Tile("Recursos del conjunto", Icons.event_repeat, AppTheme.yellow, () {
          Navigator.push(
            context,
            MaterialPageRoute(
              builder: (_) => RecursosConjuntoPage(
                conjuntoId: nit,
                empresaNit: AppConstants.empresaNit,
              ),
            ),
          );
        }),
        _Tile(
          "Inventario de insumos",
          Icons.inventory_2_outlined,
          Colors.teal,
          () {
            Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => InventarioPage(
                  nit: nit,
                  empresaId: AppConstants.empresaNit,
                  soloInsumos: true,
                ),
              ),
            );
          },
        ),
        _Tile(
          "Inventario de maquinaria",
          Icons.precision_manufacturing_outlined,
          AppTheme.yellow,
          () {
            Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => InventarioActivosPage(
                  empresaId: AppConstants.empresaNit,
                  conjuntoId: nit,
                  claseFija: true,
                ),
              ),
            );
          },
        ),
        _Tile(
          "Inventario de herramientas",
          Icons.handyman_outlined,
          Colors.orange,
          () {
            Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => InventarioActivosPage(
                  empresaId: AppConstants.empresaNit,
                  conjuntoId: nit,
                  initialClase: ClaseActivoInventario.herramienta,
                  claseFija: true,
                ),
              ),
            );
          },
        ),
      ]),
      _TileSection("Gestion de conjunto", [
        _Tile("Usuarios", Icons.people_outline, AppTheme.green, () {
          _abrirYRecargar(UsuariosConjuntoPage(conjuntoNit: nit));
        }),
        if (PermissionService.instance.can('expedientes.ver'))
          _Tile(
            "Expedientes laborales",
            Icons.folder_shared_outlined,
            Colors.indigo,
            () => _abrirYRecargar(const ExpedientesPage()),
          ),
        _Tile(
          "Gestion residentes",
          Icons.groups_2_outlined,
          AppTheme.primaryDark,
          () {
            _abrirYRecargar(
              ResidentesPage(
                conjuntoFijoNit: nit,
                conjuntoFijoNombre: nombreConjunto,
              ),
            );
          },
        ),
        _Tile("Crear residente", Icons.person_add_alt_1, Colors.cyan, () {
          _abrirYRecargar(
            CrearResidentePage(
              conjuntoFijoNit: nit,
              conjuntoFijoNombre: nombreConjunto,
            ),
          );
        }),
        _Tile("Carga residentes", Icons.upload_file, Colors.blue, () {
          _abrirYRecargar(
            CargaResidentesPage(
              conjuntoFijoNit: nit,
              conjuntoFijoNombre: nombreConjunto,
            ),
          );
        }),
        _Tile(
          "Permisos por rol",
          Icons.admin_panel_settings_outlined,
          Colors.blueGrey,
          () => Navigator.push(
            context,
            MaterialPageRoute(builder: (_) => const GestionPermisosPage()),
          ),
        ),
        _Tile(
          "Integraciones IA",
          Icons.smart_toy_outlined,
          Colors.deepPurple,
          () => Navigator.push(
            context,
            MaterialPageRoute(builder: (_) => const IntegracionesIaPage()),
          ),
        ),
      ]),
      _TileSection("Analisis y control", [
        _Tile("Comprar insumos", Icons.storefront, AppTheme.primaryDark, () {
          _abrirYRecargar(
            CommerceCatalogPage(
              title: 'Insumos para conjuntos',
              initialScope: CommerceCatalogScope.conjunto,
              enableCart: true,
              initialConjuntoId: nit,
              initialConjuntoNombre: nombreConjunto,
            ),
          );
        }),
        _Tile(
          "Pedidos de conjunto",
          Icons.receipt_long_outlined,
          Colors.deepOrange,
          () => _abrirYRecargar(ConjuntoOrdersPage(initialConjuntoId: nit)),
        ),
        _Tile(
          "Pagos",
          Icons.qr_code_2_rounded,
          AppTheme.primaryDark,
          () => _abrirYRecargar(const PagosAdminPage()),
        ),
        if (PermissionService.instance.can('comercio.mora.ver'))
          _Tile(
            "Clientes en mora",
            Icons.account_balance_wallet_outlined,
            Colors.redAccent,
            () => _abrirYRecargar(
              MoraClientesPage(
                puedeGestionar: PermissionService.instance.can(
                  'comercio.mora.gestionar',
                ),
              ),
            ),
          ),
        _Tile(
          "Solicitudes de la web",
          Icons.how_to_reg_outlined,
          Colors.indigo,
          () => _abrirYRecargar(const SolicitudesWebPage()),
        ),
        _Tile("Reporte conjunto", Icons.bar_chart, AppTheme.green, () {
          Navigator.push(
            context,
            MaterialPageRoute(
              builder: (_) => ReportesDashboardPage(conjuntoIdInicial: nit),
            ),
          );
        }),
        _Tile("Imprimir cronograma", Icons.print, Colors.deepOrange, () {
          Navigator.push(
            context,
            MaterialPageRoute(
              builder: (_) => CronogramaImpresionPage(nit: nit),
            ),
          );
        }),
        _Tile(
          "Reportes generales",
          Icons.analytics_outlined,
          AppTheme.yellow,
          () {
            Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => const ReportesGeneralDashboardPage(),
              ),
            );
          },
        ),
        _Tile(
          "Compromisos por conjunto",
          Icons.rule_folder_outlined,
          Colors.indigo,
          () {
            Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => const CompromisosPorConjuntoPage(),
              ),
            );
          },
        ),
        _Tile("Zonificacion", Icons.map_outlined, Colors.teal, () {
          Navigator.push(
            context,
            MaterialPageRoute(builder: (_) => const ZonificacionPage()),
          );
        }),
        _Tile("Cumpleaños", Icons.cake_outlined, AppTheme.accent, () {
          Navigator.push(
            context,
            MaterialPageRoute(builder: (_) => const CumpleanosPage()),
          );
        }),
      ]),
      _TileSection("Asistencia", [
        _Tile("Asistencia", Icons.fact_check_outlined, AppTheme.green, () {
          Navigator.push(
            context,
            MaterialPageRoute(
              builder: (_) => AsistenciaGridPage(
                conjuntoId: nit,
                conjuntoNombre: nombreConjunto,
              ),
            ),
          );
        }),
        _Tile("Turnos extra", Icons.swap_horiz_rounded, AppTheme.primary, () {
          Navigator.push(
            context,
            MaterialPageRoute(builder: (_) => const TurnosExtraPage()),
          );
        }),
        _Tile("QR de asistencia", Icons.qr_code_2_rounded, Colors.teal, () {
          Navigator.push(
            context,
            MaterialPageRoute(
              builder: (_) => AsistenciaQrPage(
                conjuntoId: nit,
                conjuntoNombre: nombreConjunto,
              ),
            ),
          );
        }),
      ]),
      _TileSection("Piscinas y comercial", [
        if (PermissionService.instance.can('piscinas.ver'))
          _Tile("Piscinas", Icons.pool_outlined, Colors.lightBlue, () {
            _abrirYRecargar(PiscinasModuloPage(conjuntoId: nit));
          }),
        if (PermissionService.instance.can('cotizaciones.ver') ||
            PermissionService.instance.can('ordenes_servicio.ver'))
          _Tile(
            "Cotizaciones y órdenes",
            Icons.request_quote_outlined,
            AppTheme.primary,
            () {
              _abrirYRecargar(const ComercialPage());
            },
          ),
        if (PermissionService.instance.can('novedades.ver'))
          _Tile(
            "Novedades de campo",
            Icons.report_problem_outlined,
            Colors.orange,
            () {
              _abrirYRecargar(const NovedadesPage());
            },
          ),
      ]),
    ].where((section) => section.tiles.isNotEmpty).toList();

    return DashboardScaffold(
      title: 'Panel del gerente',
      headline: '',
      description: '',
      leadingBadge: null,
      trailing: LayoutBuilder(
        builder: (context, constraints) {
          final compact = constraints.maxWidth < 420;
          // Sin Expanded aquí: cuando compact==true estas cards se apilan
          // en un Column dentro de un LayoutBuilder con alto no acotado
          // (el hero vive dentro de un scroll), y un Expanded ahí revienta
          // con "incoming height constraints are unbounded". Expanded solo
          // tiene sentido para repartir ANCHO en la fila horizontal.
          final cards = <Widget>[
            DashboardStatusCard(
              label: 'Conjuntos cargados',
              value: _conjuntos.length.toString(),
              icon: Icons.domain_rounded,
              color: AppTheme.primary,
            ),
            DashboardStatusCard(
              label: 'Conjunto activo',
              value: compact ? conjunto.nit : conjunto.nombre,
              icon: Icons.apartment_rounded,
              color: AppTheme.green,
            ),
          ];

          if (compact) {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                cards[0],
                const SizedBox(height: 12),
                cards[1],
              ],
            );
          }

          return Row(
            children: <Widget>[
              Expanded(child: cards[0]),
              const SizedBox(width: 12),
              Expanded(child: cards[1]),
            ],
          );
        },
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          ConjuntoSelectorCard(
            conjuntoActual: conjunto,
            conjuntos: _conjuntos.where((c) => c.activo).toList(),
            selectedNit: _conjuntoSeleccionadoNit,
            onChanged: (v) => setState(() => _conjuntoSeleccionadoNit = v),
          ),
          const SizedBox(height: 18),
          const CumpleanosBanner(),
          const SizedBox(height: 18),
          DashboardSurface(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(
                  'Panel general',
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                const SizedBox(height: 18),
                LayoutBuilder(
                  builder: (context, constraints) {
                    final count = _gridCountForWidth(constraints.maxWidth);
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: sections
                          .map(
                            (s) => Padding(
                              padding: const EdgeInsets.only(bottom: 18),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: <Widget>[
                                  _sectionHeader(s.title),
                                  _sectionGrid(s.tiles, count),
                                ],
                              ),
                            ),
                          )
                          .toList(),
                    );
                  },
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bool enabledNit = _hayConjunto;

    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        elevation: 0,
        title: const Text(
          "Panel del Gerente",
          style: TextStyle(color: Colors.white, fontWeight: FontWeight.w700),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
        actions: [
          ResponsiveAppBarActions(
            background: AppTheme.primary,
            actions: [
              const PerfilAction(),
              const NotificacionesAction(),
              const CambiarContrasenaAction(),
              IconButton(
                tooltip: "Recargar conjuntos",
                onPressed: _cargarConjuntos,
                icon: const Icon(Icons.refresh, color: Colors.white),
              ),
              PopupMenuButton<_QuickAction>(
                tooltip: "Atajos",
                icon: const Icon(Icons.apps_rounded, color: Colors.white),
                onSelected: _handleQuickAction,
                itemBuilder: (_) =>
                    _buildQuickMenuItems(enabledNit: enabledNit),
              ),
              const SizedBox(width: 6),
              IconButton(
                tooltip: 'Cerrar sesión',
                icon: const Icon(Icons.logout, color: Colors.white),
                onPressed: () async {
                  final ok = await showDialog<bool>(
                    context: context,
                    builder: (dialogContext) => AlertDialog(
                      title: const Text('Cerrar sesión'),
                      content: const Text('¿Seguro que quieres salir?'),
                      actions: [
                        TextButton(
                          onPressed: () => Navigator.pop(dialogContext, false),
                          child: const Text('Cancelar'),
                        ),
                        ElevatedButton(
                          onPressed: () => Navigator.pop(dialogContext, true),
                          child: const Text('Salir'),
                        ),
                      ],
                    ),
                  );

                  if (!context.mounted) return;
                  if (ok == true) logout(context);
                },
              ),
              const SizedBox(width: 6),
            ],
          ),
        ],
      ),
      body: _buildBody(),
    );
  }
}
