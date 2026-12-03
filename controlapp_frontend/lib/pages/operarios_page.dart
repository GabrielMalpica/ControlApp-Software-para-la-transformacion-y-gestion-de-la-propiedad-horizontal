import 'package:flutter/material.dart';
import 'package:flutter_application_1/api/auth_api.dart';
import 'package:flutter_application_1/model/inventario_activo_model.dart';
import 'package:flutter_application_1/widgets/dashboard_tile.dart';
import 'package:flutter_application_1/widgets/dashboard_shell.dart';

import '../service/permission_service.dart';
import '../service/theme.dart';
import 'cronograma/hoy_operario_card.dart';
import 'cronograma/mis_actividades_page.dart';
import 'recursos/recursos_conjunto_page.dart';
import 'cronograma_impresion_page.dart';
import 'cronograma_claro_page.dart';
import 'inventario_resumen_page.dart';
import 'inventario_activos_page.dart';
import 'jefe_operaciones/jefe_operaciones_pendientes_page.dart';
import 'novedades/novedades_page.dart';
import 'piscinas/mis_piscinas_page.dart';
import 'plan_esperanza_page.dart';
import 'reportes_page.dart';
import 'package:flutter_application_1/service/logout.dart';
import 'package:flutter_application_1/service/app_constants.dart';
import 'package:flutter_application_1/widgets/cambiar_contrasena_action.dart';
import 'package:flutter_application_1/widgets/cumpleanos_banner.dart';
import 'package:flutter_application_1/widgets/notificaciones_action.dart';
import 'package:flutter_application_1/widgets/perfil_action.dart';
import 'package:flutter_application_1/pages/gerente/mapa_conjunto_page.dart';
import 'package:flutter_application_1/pages/gerente/compromisos_page.dart';
import 'package:flutter_application_1/pages/gerente/compromisos_por_conjunto_page.dart';
import 'package:flutter_application_1/pages/gerente/lista_insumos_page.dart';
import 'package:flutter_application_1/pages/asistencia_checkin_page.dart';
import 'package:flutter_application_1/widgets/pendientes_envio_banner.dart';

class OperarioDashboardPage extends StatefulWidget {
  final String nit;
  const OperarioDashboardPage({super.key, required this.nit});

  @override
  State<OperarioDashboardPage> createState() => _OperarioDashboardPageState();
}

class _OperarioDashboardPageState extends State<OperarioDashboardPage> {
  final AuthApi _authApi = AuthApi();

  bool _can(String permission) => PermissionService.instance.can(permission);

  @override
  void initState() {
    super.initState();
    _refreshSessionProfile();
  }

  // Nombre real del conjunto (se resuelve desde el perfil; mientras carga o
  // si falla, se muestra el NIT en vez de un texto genérico).
  String? _nombreConjunto;

  String get _nombreConjuntoMostrado => _nombreConjunto ?? widget.nit;

  Future<void> _refreshSessionProfile() async {
    try {
      await _authApi.me();
      if (mounted) setState(() {});
    } catch (_) {}
    try {
      final perfil = await _authApi.perfilResumen();
      String? nombre;
      for (final c in perfil.conjuntos) {
        if (c.nit == widget.nit && c.nombre.trim().isNotEmpty) {
          nombre = c.nombre.trim();
          break;
        }
      }
      if (mounted && nombre != null) setState(() => _nombreConjunto = nombre);
    } catch (_) {}
  }

  int _gridCountForWidth(double w) {
    if (w >= 1100) return 4;
    if (w >= 820) return 3;
    if (w >= 560) return 2;
    return 1;
  }

  double _gridAspectRatioForCount(int cols) {
    // Con 1 sola columna la tarjeta ocupa todo el ancho, así que se ve
    // mejor (y evita overflow en celulares angostos) con una relación más
    // apaisada en vez del cuadrado usado para 3-4 columnas.
    switch (cols) {
      case 1:
        // Celular: tarjeta en fila (ícono, texto y flecha), baja y legible.
        return 4.4;
      case 2:
        return 1.5;
      default:
        return 1.05;
    }
  }

  /// 🔹 Tarjeta simple
  Widget _simpleCard(
    String title,
    Color color,
    IconData icon, {
    VoidCallback? onTap,
  }) {
    return DashboardTile(title: title, color: color, icon: icon, onTap: onTap);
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

  Future<void> _confirmLogout() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Cerrar sesión'),
        content: const Text('¿Seguro que quieres salir?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancelar'),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Salir'),
          ),
        ],
      ),
    );

    if (ok == true && mounted) logout(context);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        // En celular, con los 4 íconos de la barra, "Panel del Operario" se
        // cortaba.
        title: Text(
          MediaQuery.sizeOf(context).width < 480
              ? 'Mi panel'
              : 'Panel del Operario',
          style: const TextStyle(color: Colors.white),
        ),
        actions: [
          const PerfilAction(),
          const NotificacionesAction(),
          const CambiarContrasenaAction(),
          IconButton(
            tooltip: 'Cerrar sesión',
            icon: const Icon(Icons.logout, color: Colors.white),
            onPressed: _confirmLogout,
          ),
        ],
      ),
      body: DashboardScaffold(
        title: 'Panel del operario',
        headline: '',
        description: '',
        leadingBadge: null,
        trailing: LayoutBuilder(
          builder: (context, constraints) {
            final cards = <Widget>[
              DashboardStatusCard(
                label: 'Conjunto vinculado',
                value: _nombreConjuntoMostrado,
                icon: Icons.apartment_rounded,
                color: AppTheme.primary,
              ),
            ];

            return cards[0];
          },
        ),
        child: DashboardSurface(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              // El conjunto ya está arriba ("Conjunto vinculado"): repetirlo
              // aquí empujaba la tarjeta de Hoy fuera de la pantalla del
              // celular. Lo guardado sin señal y, sobre todo, lo que el
              // servidor rechazó: el operario lo ve apenas entra.
              const PendientesEnvioBanner(padding: EdgeInsets.only(bottom: 18)),
              if (_can('tareas.ver')) ...[
                HoyOperarioCard(nit: widget.nit),
                const SizedBox(height: 18),
              ],
              if (_can('cumpleanos.ver')) ...[
                const CumpleanosBanner(),
                const SizedBox(height: 18),
              ],
              Text(
                'Panel general',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 18),
              LayoutBuilder(
                builder: (context, c) {
                  final cols = _gridCountForWidth(c.maxWidth);
                  final cards = <Widget>[
                    if (_can('asistencia.marcar'))
                      _simpleCard(
                        'Marcar asistencia',
                        AppTheme.green,
                        Icons.qr_code_scanner_rounded,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => const AsistenciaCheckinPage(),
                            ),
                          );
                        },
                      ),
                    if (_can('tareas.ver'))
                      _simpleCard(
                        'Mis actividades',
                        AppTheme.green,
                        Icons.assignment,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) =>
                                  MisActividadesPage(nit: widget.nit),
                            ),
                          );
                        },
                      ),
                    if (_can('piscinas.medir'))
                      _simpleCard(
                        'Mis piscinas',
                        Colors.lightBlue,
                        Icons.pool_outlined,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => const MisPiscinasPage(),
                            ),
                          );
                        },
                      ),
                    if (_can('novedades.reportar'))
                      _simpleCard(
                        'Reportar novedad',
                        Colors.orange,
                        Icons.report_problem_outlined,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) =>
                                  ReportarNovedadPage(conjuntoId: widget.nit),
                            ),
                          );
                        },
                      ),
                    if (_can('tareas.veredicto'))
                      _simpleCard(
                        'Veredictos de tareas',
                        AppTheme.green,
                        Icons.fact_check_outlined,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => JefeOperacionesPendientesPage(
                                conjuntoId: widget.nit,
                              ),
                            ),
                          );
                        },
                      ),
                    if (_can('mapa_areas.ver'))
                      _simpleCard(
                        'Mapa de áreas',
                        Colors.teal,
                        Icons.account_tree_outlined,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) =>
                                  MapaConjuntoPage(conjuntoNit: widget.nit),
                            ),
                          );
                        },
                      ),
                    if (_can('compromisos.ver'))
                      _simpleCard(
                        'Compromisos',
                        Colors.indigo,
                        Icons.checklist_rounded,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => CompromisosPage(
                                nit: widget.nit,
                                nombreConjunto: _nombreConjuntoMostrado,
                              ),
                            ),
                          );
                        },
                      ),
                    if (_can('cronograma.ver'))
                      _simpleCard(
                        'Cronograma',
                        Colors.purple,
                        Icons.calendar_month,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) =>
                                  CronogramaClaroPage(nit: widget.nit),
                            ),
                          );
                        },
                      ),
                    if (_can('inventario.ver'))
                      _simpleCard(
                        'Inventario',
                        AppTheme.yellow,
                        Icons.inventory_2_outlined,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => InventarioResumenPage(
                                nit: widget.nit,
                                empresaId: AppConstants.empresaNit,
                              ),
                            ),
                          );
                        },
                      ),
                    if (_can('maquinaria.ver') || _can('herramientas.ver'))
                      _simpleCard(
                        'Recursos del conjunto',
                        AppTheme.red,
                        Icons.precision_manufacturing,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => RecursosConjuntoPage(
                                conjuntoId: widget.nit,
                                empresaNit: AppConstants.empresaNit,
                              ),
                            ),
                          );
                        },
                      ),
                    if (_can('plan_esperanza.acceso'))
                      _simpleCard(
                        'Plan Esperanza',
                        AppTheme.primary,
                        Icons.health_and_safety,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => PlanEsperanzaPage(
                                nit: widget.nit,
                                nombreConjunto: _nombreConjuntoMostrado,
                              ),
                            ),
                          );
                        },
                      ),
                    if (_can('reportes.ver'))
                      _simpleCard(
                        'Reportes',
                        Colors.teal,
                        Icons.bar_chart,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => ReportesPage(
                                nit: widget.nit,
                                soloResumenTipos: true,
                              ),
                            ),
                          );
                        },
                      ),
                    if (_can('cronograma.imprimir'))
                      _simpleCard(
                        'Imprimir cronograma',
                        Colors.deepOrange,
                        Icons.print,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) =>
                                  CronogramaImpresionPage(nit: widget.nit),
                            ),
                          );
                        },
                      ),
                    if (_can('compromisos.globales_ver'))
                      _simpleCard(
                        'Compromisos globales',
                        Colors.indigo.shade300,
                        Icons.rule_folder_outlined,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) =>
                                  const CompromisosPorConjuntoPage(),
                            ),
                          );
                        },
                      ),
                    if (_can('inventario.gestionar'))
                      _simpleCard(
                        'Gestionar insumos',
                        AppTheme.yellow,
                        Icons.inventory_outlined,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => const ListaInsumosPage(),
                            ),
                          );
                        },
                      ),
                    if (_can('maquinaria.asignar')) ...[
                      _simpleCard(
                        'Gestionar maquinaria',
                        AppTheme.red,
                        Icons.construction,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => InventarioActivosPage(
                                empresaId: AppConstants.empresaNit,
                                conjuntoId: widget.nit,
                              ),
                            ),
                          );
                        },
                      ),
                      if (!_can('maquinaria.ver') && !_can('herramientas.ver'))
                        _simpleCard(
                          'Recursos del conjunto',
                          AppTheme.red,
                          Icons.event_repeat,
                          onTap: () {
                            Navigator.push(
                              context,
                              MaterialPageRoute(
                                builder: (_) => RecursosConjuntoPage(
                                  conjuntoId: widget.nit,
                                  empresaNit: AppConstants.empresaNit,
                                ),
                              ),
                            );
                          },
                        ),
                    ],
                    if (_can('herramientas.gestionar'))
                      _simpleCard(
                        'Stock de herramientas',
                        Colors.orange,
                        Icons.home_repair_service_outlined,
                        onTap: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) => InventarioActivosPage(
                                empresaId: AppConstants.empresaNit,
                                conjuntoId: widget.nit,
                                initialClase: ClaseActivoInventario.herramienta,
                              ),
                            ),
                          );
                        },
                      ),
                  ];

                  if (cards.isEmpty) {
                    return const Padding(
                      padding: EdgeInsets.only(top: 12),
                      child: Text(
                        'Este rol no tiene accesos activos. Pidele al gerente que habilite permisos para continuar.',
                      ),
                    );
                  }

                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      _sectionHeader('Operación diaria'),
                      GridView.count(
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        crossAxisCount: cols,
                        crossAxisSpacing: 12,
                        mainAxisSpacing: 12,
                        childAspectRatio: _gridAspectRatioForCount(cols),
                        children: cards,
                      ),
                    ],
                  );
                },
              ),
            ],
          ),
        ),
      ),
    );
  }
}
