import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/alertas_vista.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/ayuda_vista.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/historial_vista.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/inventario_vista.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/laboratorio_vista.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/mediciones_vista.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/modulo_piscinas.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/resumen_vista.dart';
import 'package:flutter_application_1/pages/piscinas/nueva_piscina_page.dart';
import 'package:flutter_application_1/pages/piscinas/piscinas_config_page.dart';
import 'package:flutter_application_1/pages/piscinas/piscinas_inicio_page.dart';
import 'package:flutter_application_1/pages/piscinas/piscinas_reportes_page.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/panel_piscina.dart';

/// Módulo Piscinas de gerente, jefe de operaciones y supervisor: menú lateral
/// (cajón en pantallas angostas) y la sección elegida. Abre en el panel de
/// una piscina (docs/piscinas.md, "Panel de la piscina").
class PiscinasModuloPage extends StatefulWidget {
  const PiscinasModuloPage({
    super.key,
    this.api,
    this.puede,
    this.conjuntoId,
    this.inicial = SeccionPiscinas.resumen,
  });

  final PiscinasApi? api;

  /// Permisos (pruebas); por defecto los de la sesión.
  final bool Function(String permiso)? puede;

  /// Conjunto elegido en el tablero: se abre en una piscina suya si tiene.
  final String? conjuntoId;
  final SeccionPiscinas inicial;

  @override
  State<PiscinasModuloPage> createState() => _PiscinasModuloPageState();
}

class _PiscinasModuloPageState extends State<PiscinasModuloPage> {
  static const _claveUltima = 'piscinas.ultima_vista';
  static const _anchoConMenu = 1000.0;

  late final PiscinasApi _api = widget.api ?? PiscinasApi();
  final _andamio = GlobalKey<ScaffoldState>();

  late SeccionPiscinas _seccion = widget.inicial;
  bool _soloEsta = false;

  /// Cambia para volver a armar la sección ("Actualizar").
  int _vuelta = 0;
  List<PiscinaHoy> _hoy = const [];
  List<ConjuntoPiscinas> _conjuntos = const [];
  int? _piscinaId;
  bool _cargando = true;
  String? _error;

  bool _can(String p) =>
      (widget.puede ?? PermissionService.instance.can).call(p);

  PiscinaHoy? get _piscina {
    for (final p in _hoy) {
      if (p.id == _piscinaId) return p;
    }
    return ModuloPiscinas.inicial(_hoy, conjuntoId: widget.conjuntoId);
  }

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final r = await Future.wait([_api.hoy(), _api.conjuntos(), _recordada()]);
      if (!mounted) return;
      setState(() {
        _hoy = r[0] as List<PiscinaHoy>;
        _conjuntos = r[1] as List<ConjuntoPiscinas>;
        _piscinaId = ModuloPiscinas.inicial(
          _hoy,
          recordada: _piscinaId ?? r[2] as int?,
          conjuntoId: _piscinaId == null ? widget.conjuntoId : null,
        )?.id;
        _vuelta++;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = AppError.messageOf(e));
      // Con la sección ya en pantalla no se borra lo que muestra.
      if (_vuelta > 0) AppFeedback.showError(context, message: _error!);
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  /// Vuelve a leer los conteos sin tocar la sección. Si falla, quedan los de
  /// antes: la sección ya mostró su propio error.
  Future<void> _recargarConteos() async {
    try {
      final r = await Future.wait([_api.hoy(), _api.conjuntos()]);
      if (!mounted) return;
      setState(() {
        _hoy = r[0] as List<PiscinaHoy>;
        _conjuntos = r[1] as List<ConjuntoPiscinas>;
      });
    } catch (_) {}
  }

  Future<int?> _recordada() async {
    try {
      return (await SharedPreferences.getInstance()).getInt(_claveUltima);
    } catch (_) {
      return null;
    }
  }

  void _elegir(int id) {
    setState(() => _piscinaId = id);
    SharedPreferences.getInstance()
        .then((p) => p.setInt(_claveUltima, id))
        .catchError((_) => false);
  }

  void _ir(SeccionPiscinas s, {bool soloEsta = false}) {
    setState(() {
      _seccion = s;
      _soloEsta = soloEsta;
    });
  }

  Future<void> _nuevaPiscina() async {
    await Navigator.of(
      context,
    ).push(MaterialPageRoute<void>(builder: (_) => const NuevaPiscinaPage()));
    if (mounted) await _cargar();
  }

  List<SeccionPiscinas> get _gestion => [
    SeccionPiscinas.inventario,
    SeccionPiscinas.informes,
    SeccionPiscinas.laboratorio,
  ];

  ModuloPiscinas get _modulo => ModuloPiscinas(
    api: _api,
    puede: _can,
    conjuntos: _conjuntos,
    hoy: _hoy,
    piscina: _piscina,
    elegir: _elegir,
    ir: _ir,
    recargar: _recargarConteos,
    soloEsta: _soloEsta,
  );

  /// Secciones que trabajan sobre una piscina: sin ninguna no tienen qué
  /// mostrar.
  bool get _necesitaPiscina => const {
    SeccionPiscinas.resumen,
    SeccionPiscinas.mediciones,
    SeccionPiscinas.historial,
    SeccionPiscinas.inventario,
  }.contains(_seccion);

  Widget _contenido(ModuloPiscinas m) {
    if (_necesitaPiscina && m.piscina == null) {
      return CuerpoSeccion(
        hijos: [
          TarjetaVacia(
            icono: Icons.pool_outlined,
            titulo: 'Aún no hay piscinas registradas',
            texto:
                'Agrega cada piscina y jacuzzi por separado, en el lugar del conjunto donde está.',
            accion: _can('piscinas.gestionar') ? 'Agregar piscina' : null,
            onAccion: _nuevaPiscina,
          ),
        ],
      );
    }
    final p = m.piscina;
    final vista = switch (_seccion) {
      SeccionPiscinas.resumen => ResumenVista(modulo: m),
      SeccionPiscinas.todas => PiscinasInicioPage(
        api: _api,
        puede: widget.puede,
      ),
      SeccionPiscinas.mediciones => MedicionesVista(modulo: m),
      SeccionPiscinas.historial => HistorialVista(modulo: m),
      SeccionPiscinas.alertas => AlertasVista(modulo: m),
      SeccionPiscinas.acciones => AccionesVista(modulo: m),
      SeccionPiscinas.inventario => InventarioVista(modulo: m),
      SeccionPiscinas.informes => PiscinasReportesPage(
        api: _api,
        puede: widget.puede,
        // De entrada, todo; con una sola piscina, la suya.
        conjuntoId: _hoy.length == 1 ? p?.conjuntoId : null,
        piscinaId: _hoy.length == 1 ? p?.id : null,
      ),
      SeccionPiscinas.laboratorio => LaboratorioVista(modulo: m),
      SeccionPiscinas.configuracion => const PiscinasConfigPage(),
      SeccionPiscinas.ayuda => AyudaVista(modulo: m),
    };
    return PiscinasEmbebida(
      abrirPiscina: (p) {
        _elegir(p.id);
        _ir(SeccionPiscinas.resumen);
      },
      alCambiar: _recargarConteos,
      child: KeyedSubtree(
        key: ValueKey('${_seccion.name}-$_vuelta-$_soloEsta'),
        child: vista,
      ),
    );
  }

  Widget _campana(ModuloPiscinas m, {required Color color}) {
    final n = m.alertasAbiertas;
    return IconButton(
      tooltip: n == 0
          ? 'Sin alertas abiertas'
          : cuantos(n, 'alerta abierta', 'alertas abiertas'),
      onPressed: () => _ir(SeccionPiscinas.alertas),
      icon: Badge(
        isLabelVisible: n > 0,
        label: Text(n > 99 ? '99+' : '$n'),
        backgroundColor: AppTheme.red,
        child: Icon(Icons.notifications_none_rounded, color: color),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final m = _modulo;
    final cuerpo = CargaModulo(
      cargando: _cargando && _vuelta == 0,
      error: _vuelta == 0 ? _error : null,
      onReintentar: _cargar,
      child: _contenido(m),
    );
    final menu = MenuPiscinas(
      actual: _seccion,
      alertas: m.alertasAbiertas,
      gestion: _gestion,
      puedeConfigurar: _can('piscinas.configurar'),
      onIr: (s) {
        _andamio.currentState?.closeDrawer();
        _ir(s);
      },
    );
    // Atrás vuelve primero al Resumen y después sale del módulo.
    return PopScope(
      canPop: _seccion == SeccionPiscinas.resumen,
      onPopInvokedWithResult: (salio, _) {
        if (!salio) _ir(SeccionPiscinas.resumen);
      },
      child: LayoutBuilder(
        builder: (context, c) {
          final conMenu = c.maxWidth >= _anchoConMenu;
          void salir() => Navigator.of(context).pop();
          final actualizar = IconButton(
            tooltip: 'Actualizar',
            onPressed: _cargando ? null : _cargar,
            icon: const Icon(Icons.refresh),
          );
          if (!conMenu) {
            return Scaffold(
              key: _andamio,
              backgroundColor: AppTheme.background,
              drawer: Drawer(
                width: 284,
                shape: const RoundedRectangleBorder(),
                child: menu,
              ),
              appBar: AppBar(
                backgroundColor: AppTheme.primaryDark,
                foregroundColor: Colors.white,
                leadingWidth: 96,
                leading: Row(
                  children: [
                    IconButton(
                      tooltip: 'Salir de Piscinas',
                      onPressed: salir,
                      icon: const Icon(Icons.arrow_back),
                    ),
                    IconButton(
                      tooltip: 'Menú de piscinas',
                      onPressed: () => _andamio.currentState?.openDrawer(),
                      icon: const Icon(Icons.menu),
                    ),
                  ],
                ),
                titleSpacing: 4,
                // En el celular el título largo no cabe.
                title: Text(
                  _seccion == SeccionPiscinas.resumen
                      ? _seccion.titulo
                      : _seccion.menu,
                ),
                actions: [
                  actualizar,
                  _campana(m, color: Colors.white),
                ],
              ),
              body: cuerpo,
            );
          }
          return Scaffold(
            key: _andamio,
            backgroundColor: AppTheme.background,
            body: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SizedBox(width: 236, child: menu),
                Expanded(
                  child: SafeArea(
                    left: false,
                    child: Column(
                      children: [
                        Container(
                          constraints: const BoxConstraints(minHeight: 64),
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            border: Border(
                              bottom: BorderSide(color: Colors.grey.shade300),
                            ),
                          ),
                          child: Row(
                            children: [
                              IconButton(
                                tooltip: 'Salir de Piscinas',
                                onPressed: salir,
                                icon: const Icon(Icons.arrow_back),
                              ),
                              const SizedBox(width: 4),
                              Expanded(
                                child: Semantics(
                                  header: true,
                                  child: Text(
                                    _seccion.titulo,
                                    style: const TextStyle(
                                      fontSize: 19,
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                ),
                              ),
                              actualizar,
                              _campana(m, color: AppTheme.text),
                            ],
                          ),
                        ),
                        Expanded(child: cuerpo),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

/// Menú del módulo: verde oscuro con la sección actual en amarillo.
class MenuPiscinas extends StatelessWidget {
  const MenuPiscinas({
    super.key,
    required this.actual,
    required this.alertas,
    required this.gestion,
    required this.puedeConfigurar,
    required this.onIr,
  });

  final SeccionPiscinas actual;
  final int alertas;
  final List<SeccionPiscinas> gestion;
  final bool puedeConfigurar;
  final void Function(SeccionPiscinas) onIr;

  static const _principales = [
    SeccionPiscinas.resumen,
    SeccionPiscinas.todas,
    SeccionPiscinas.mediciones,
    SeccionPiscinas.historial,
    SeccionPiscinas.alertas,
    SeccionPiscinas.acciones,
  ];

  @override
  Widget build(BuildContext context) {
    Widget titulo(String t) => Padding(
      padding: const EdgeInsets.fromLTRB(22, 18, 16, 8),
      child: Semantics(
        header: true,
        child: Text(
          t,
          style: TextStyle(
            fontSize: 12,
            letterSpacing: 0.3,
            fontWeight: FontWeight.w700,
            color: Colors.white.withValues(alpha: 0.72),
          ),
        ),
      ),
    );
    final linea = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
      child: Divider(height: 1, color: Colors.white.withValues(alpha: 0.16)),
    );
    Widget item(SeccionPiscinas s) => _ItemMenu(
      seccion: s,
      activo: s == actual,
      conteo: s == SeccionPiscinas.alertas ? alertas : 0,
      onTap: () => onIr(s),
    );
    return Material(
      color: AppTheme.primaryDark,
      child: SafeArea(
        child: LayoutBuilder(
          builder: (context, c) => SingleChildScrollView(
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: c.maxHeight),
              child: IntrinsicHeight(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(18, 18, 16, 4),
                      child: Row(
                        children: [
                          Container(
                            width: 34,
                            height: 34,
                            decoration: BoxDecoration(
                              color: AppTheme.accent,
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: const Icon(
                              Icons.waves_rounded,
                              color: AppTheme.primaryDark,
                            ),
                          ),
                          const SizedBox(width: 10),
                          const Flexible(
                            child: Text.rich(
                              TextSpan(
                                text: 'Control',
                                children: [
                                  TextSpan(
                                    text: 'App',
                                    style: TextStyle(color: AppTheme.accent),
                                  ),
                                ],
                              ),
                              style: TextStyle(
                                fontSize: 20,
                                fontWeight: FontWeight.w800,
                                letterSpacing: -0.4,
                                color: Colors.white,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    titulo('Piscinas'),
                    for (final s in _principales) item(s),
                    linea,
                    titulo('Gestión'),
                    for (final s in gestion) item(s),
                    const Spacer(),
                    const SizedBox(height: 16),
                    if (puedeConfigurar) item(SeccionPiscinas.configuracion),
                    item(SeccionPiscinas.ayuda),
                    linea,
                    Padding(
                      padding: const EdgeInsets.fromLTRB(20, 4, 16, 18),
                      child: Row(
                        children: [
                          const Icon(
                            Icons.verified_user_outlined,
                            color: AppTheme.accent,
                            size: 22,
                          ),
                          const SizedBox(width: 10),
                          Flexible(
                            child: Text.rich(
                              TextSpan(
                                text: 'Control SAS\n',
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 13,
                                  fontWeight: FontWeight.w700,
                                ),
                                children: [
                                  TextSpan(
                                    text: 'Entorno privado',
                                    style: TextStyle(
                                      fontSize: 12,
                                      fontWeight: FontWeight.w400,
                                      color: Colors.white.withValues(
                                        alpha: 0.72,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _ItemMenu extends StatelessWidget {
  const _ItemMenu({
    required this.seccion,
    required this.activo,
    required this.conteo,
    required this.onTap,
  });

  final SeccionPiscinas seccion;
  final bool activo;
  final int conteo;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final color = activo ? AppTheme.text : Colors.white;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
      child: Semantics(
        button: true,
        selected: activo,
        child: Material(
          color: activo ? AppTheme.accent : Colors.transparent,
          borderRadius: BorderRadius.circular(10),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onTap,
            hoverColor: Colors.white.withValues(alpha: 0.08),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 44),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 8,
                ),
                child: Row(
                  children: [
                    Icon(seccion.icono, size: 20, color: color),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        seccion.menu,
                        style: TextStyle(
                          fontSize: 14,
                          color: color,
                          fontWeight: activo
                              ? FontWeight.w800
                              : FontWeight.w600,
                        ),
                      ),
                    ),
                    if (conteo > 0)
                      InsigniaConteo(conteo, sobreOscuro: !activo),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
