import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/modulo_piscinas.dart';
import 'package:flutter_application_1/pages/piscinas/nueva_piscina_page.dart';
import 'package:flutter_application_1/pages/piscinas/piscina_detalle_page.dart';
import 'package:flutter_application_1/pages/piscinas/registrar_medicion_page.dart';
import 'package:flutter_application_1/pages/piscinas/tomas_pendientes_page.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';

enum _FiltroInicio { todas, alerta, pendientes, sinPiscina }

/// "Todas las piscinas" del módulo para gerente, jefe de operaciones y
/// supervisor (línea visual de Inventario): cómo están hoy, y los conjuntos
/// con varias piscinas o ninguna.
class PiscinasInicioPage extends StatefulWidget {
  const PiscinasInicioPage({super.key, this.api, this.puede});

  final PiscinasApi? api;

  /// Permisos (pruebas); por defecto los de la sesión.
  final bool Function(String permiso)? puede;

  @override
  State<PiscinasInicioPage> createState() => _PiscinasInicioPageState();
}

class _PiscinasInicioPageState extends State<PiscinasInicioPage> {
  late final PiscinasApi _api = widget.api ?? PiscinasApi();
  final _buscar = TextEditingController();

  bool _cargando = true;
  String? _error;
  List<PiscinaHoy> _hoy = const [];
  List<ConjuntoPiscinas> _conjuntos = const [];
  int _atrasadas = 0;
  _FiltroInicio _filtro = _FiltroInicio.todas;

  bool _can(String p) =>
      (widget.puede ?? PermissionService.instance.can).call(p);

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  @override
  void dispose() {
    _buscar.dispose();
    super.dispose();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final r = await Future.wait([
        _api.hoy(),
        _api.conjuntos(),
        _api.tomasPendientes().catchError((_) => <String, dynamic>{}),
      ]);
      if (!mounted) return;
      setState(() {
        _hoy = r[0] as List<PiscinaHoy>;
        _conjuntos = r[1] as List<ConjuntoPiscinas>;
        _atrasadas =
            ((r[2] as Map<String, dynamic>)['total'] as num?)?.toInt() ?? 0;
      });
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _abrir(Widget pagina) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => pagina));
    if (!mounted) return;
    PiscinasEmbebida.de(context)?.alCambiar();
    _cargar();
  }

  /// En el módulo abre el panel de la piscina; suelta, su ficha.
  void _verPiscina(PiscinaHoy p) {
    final embebida = PiscinasEmbebida.de(context);
    if (embebida != null) {
      embebida.abrirPiscina(p);
    } else {
      _abrir(PiscinaDetallePage(piscinaId: p.id));
    }
  }

  /// Conjuntos a mostrar con sus piscinas de hoy, según filtro y búsqueda.
  List<(ConjuntoPiscinas?, String, List<PiscinaHoy>)> get _grupos {
    final q = _buscar.text.trim().toLowerCase();
    bool coincide(String texto) => q.isEmpty || texto.toLowerCase().contains(q);
    final porConjunto = <String, List<PiscinaHoy>>{};
    for (final p in _hoy) {
      porConjunto.putIfAbsent(p.conjuntoId, () => []).add(p);
    }
    final out = <(ConjuntoPiscinas?, String, List<PiscinaHoy>)>[];
    final vistos = <String>{};
    for (final c in _conjuntos) {
      vistos.add(c.nit);
      var piscinas = porConjunto[c.nit] ?? const <PiscinaHoy>[];
      if (!coincide(c.nombre)) {
        piscinas = piscinas.where((p) => coincide(p.nombre)).toList();
        if (piscinas.isEmpty) continue;
      }
      switch (_filtro) {
        case _FiltroInicio.todas:
          if (piscinas.isEmpty && !(c.servicioPiscina || q.isNotEmpty)) {
            continue;
          }
        case _FiltroInicio.alerta:
          piscinas = piscinas.where((p) => p.conAlerta).toList();
          if (piscinas.isEmpty) continue;
        case _FiltroInicio.pendientes:
          piscinas = piscinas.where((p) => p.tomasPendientes > 0).toList();
          if (piscinas.isEmpty) continue;
        case _FiltroInicio.sinPiscina:
          if (!c.sinPiscina) continue;
          piscinas = const [];
      }
      out.add((c, c.nombre, piscinas));
    }
    // Piscinas de conjuntos que no vinieron en el resumen (por si acaso).
    if (_filtro != _FiltroInicio.sinPiscina) {
      for (final e in porConjunto.entries) {
        if (vistos.contains(e.key)) continue;
        final lista = e.value.where((p) {
          final porFiltro = switch (_filtro) {
            _FiltroInicio.alerta => p.conAlerta,
            _FiltroInicio.pendientes => p.tomasPendientes > 0,
            _ => true,
          };
          return porFiltro &&
              (coincide(p.conjuntoNombre) || coincide(p.nombre));
        }).toList();
        if (lista.isNotEmpty) {
          out.add((null, lista.first.conjuntoNombre, lista));
        }
      }
    }
    return out;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: PiscinasEmbebida.de(context) != null
          ? null
          : AppBar(
              backgroundColor: AppTheme.primary,
              foregroundColor: Colors.white,
              title: const Text('Piscinas'),
              actions: [
                IconButton(
                  tooltip: 'Actualizar',
                  onPressed: _cargando ? null : _cargar,
                  icon: const Icon(Icons.refresh),
                ),
              ],
            ),
      floatingActionButton: _can('piscinas.gestionar')
          ? FloatingActionButton.extended(
              onPressed: () => _abrir(const NuevaPiscinaPage()),
              icon: const Icon(Icons.add),
              label: const Text('Nueva piscina'),
            )
          : null,
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: RefreshIndicator(onRefresh: _cargar, child: _contenido()),
      ),
    );
  }

  Widget _contenido() {
    final total = _hoy.length;
    final alDia = _hoy.where((p) => p.alDia).length;
    final conAlerta = _hoy.where((p) => p.conAlerta).length;
    final previstas = _hoy.fold<int>(0, (a, p) => a + p.tomasPrevistas);
    final hechas = _hoy.fold<int>(0, (a, p) => a + p.tomasHechas);
    final pendientesHoy = _hoy.where((p) => p.tomasPendientes > 0).length;
    final sinPiscina = _conjuntos.where((c) => c.sinPiscina).length;
    final servicioSinPiscina = _conjuntos
        .where((c) => c.servicioPiscina && c.sinPiscina)
        .length;
    final grupos = _grupos;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 96),
      children: [
        const Text(
          'Así están las piscinas hoy',
          style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 4),
        Text(
          formatoFecha(DateTime.now()),
          style: const TextStyle(color: AppTheme.textMuted),
        ),
        const SizedBox(height: 14),
        LayoutBuilder(
          builder: (context, c) {
            final columnas = c.maxWidth >= 900
                ? 4
                : c.maxWidth >= 560
                ? 2
                : 1;
            final ancho = (c.maxWidth - (columnas - 1) * 12) / columnas;
            Widget kpi(Widget w) => SizedBox(width: ancho, child: w);
            return Wrap(
              spacing: 12,
              runSpacing: 12,
              children: [
                kpi(
                  _Kpi(
                    icono: Icons.verified_outlined,
                    color: AppTheme.green,
                    titulo: 'Piscinas al día',
                    valor: '$alDia de $total',
                    detalle: 'Sin alertas rojas ni tomas por hacer hoy',
                  ),
                ),
                kpi(
                  _Kpi(
                    icono: Icons.warning_amber_rounded,
                    color: conAlerta > 0 ? AppTheme.red : AppTheme.textMuted,
                    titulo: 'Con alerta',
                    valor: '$conAlerta',
                    detalle: 'Parámetros fuera de rango sin cerrar',
                    onTap: conAlerta > 0
                        ? () => setState(() => _filtro = _FiltroInicio.alerta)
                        : null,
                  ),
                ),
                kpi(
                  _Kpi(
                    icono: Icons.water_drop_outlined,
                    color: const Color(0xFF0C4A6E),
                    titulo: 'Tomas de hoy',
                    valor: previstas == 0 ? '—' : '$hechas de $previstas',
                    detalle: previstas == 0
                        ? 'No hay actividades de toma hoy'
                        : 'Actividades con toma de parámetros',
                    onTap: pendientesHoy > 0
                        ? () =>
                              setState(() => _filtro = _FiltroInicio.pendientes)
                        : null,
                  ),
                ),
                kpi(
                  _Kpi(
                    icono: Icons.pending_actions,
                    color: _atrasadas > 0
                        ? const Color(0xFFB7791F)
                        : AppTheme.textMuted,
                    titulo: 'Tomas atrasadas',
                    valor: '$_atrasadas',
                    detalle: 'Últimos 45 días, para completar',
                    onTap: () => _abrir(const TomasPendientesPage()),
                  ),
                ),
              ],
            );
          },
        ),
        if (servicioSinPiscina > 0) ...[
          const SizedBox(height: 12),
          _Aviso(
            texto:
                '${cuantos(servicioSinPiscina, 'conjunto tiene', 'conjuntos tienen')} el servicio de piscina, pero sin piscinas registradas.',
            accion: 'Ver',
            onTap: () => setState(() => _filtro = _FiltroInicio.sinPiscina),
          ),
        ],
        const SizedBox(height: 16),
        TextField(
          controller: _buscar,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(
            hintText: 'Buscar conjunto o piscina',
            prefixIcon: const Icon(Icons.search),
            filled: true,
            fillColor: Colors.white,
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: BorderSide(color: Colors.grey.shade300),
            ),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: BorderSide(color: Colors.grey.shade300),
            ),
          ),
        ),
        const SizedBox(height: 10),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            _chip(_FiltroInicio.todas, 'Todas ($total)'),
            _chip(_FiltroInicio.alerta, 'Con alerta ($conAlerta)'),
            _chip(_FiltroInicio.pendientes, 'Pendientes hoy ($pendientesHoy)'),
            _chip(_FiltroInicio.sinPiscina, 'Sin piscina ($sinPiscina)'),
          ],
        ),
        const SizedBox(height: 16),
        if (_hoy.isEmpty && _filtro == _FiltroInicio.todas && grupos.isEmpty)
          _Vacio(
            titulo: 'Aún no hay piscinas registradas',
            texto:
                'Agrega cada piscina y jacuzzi por separado, en el lugar del conjunto donde está.',
            accion: _can('piscinas.gestionar') ? 'Agregar piscina' : null,
            onTap: () => _abrir(const NuevaPiscinaPage()),
          )
        else if (grupos.isEmpty)
          const _Vacio(
            titulo: 'Nada con este filtro',
            texto: 'Prueba con otro filtro o búsqueda.',
          )
        else
          for (final (conjunto, nombre, piscinas) in grupos)
            Padding(
              padding: const EdgeInsets.only(bottom: 14),
              child: _SeccionConjunto(
                nombre: nombre,
                conjunto: conjunto,
                piscinas: piscinas,
                puedeMedir: _can('piscinas.medir'),
                puedeAgregar: _can('piscinas.gestionar'),
                onAgregar: () =>
                    _abrir(NuevaPiscinaPage(conjuntoId: conjunto?.nit)),
                onVer: _verPiscina,
                onRegistrar: (p) => _abrir(
                  RegistrarMedicionPage(piscinaId: p.id, nombre: p.nombre),
                ),
              ),
            ),
      ],
    );
  }

  Widget _chip(_FiltroInicio f, String texto) => ChoiceChip(
    label: Text(texto),
    selected: _filtro == f,
    onSelected: (_) => setState(() => _filtro = f),
  );
}

class _Kpi extends StatelessWidget {
  const _Kpi({
    required this.icono,
    required this.color,
    required this.titulo,
    required this.valor,
    required this.detalle,
    this.onTap,
  });

  final IconData icono;
  final Color color;
  final String titulo;
  final String valor;
  final String detalle;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: Colors.grey.shade300),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              CircleAvatar(
                radius: 22,
                backgroundColor: color.withValues(alpha: 0.12),
                child: Icon(icono, color: color),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      titulo,
                      style: const TextStyle(
                        color: AppTheme.textMuted,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    Text(
                      valor,
                      style: TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w800,
                        color: color,
                      ),
                    ),
                    Text(
                      detalle,
                      style: const TextStyle(
                        fontSize: 12,
                        color: AppTheme.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
              if (onTap != null)
                const Icon(Icons.chevron_right, color: AppTheme.textMuted),
            ],
          ),
        ),
      ),
    );
  }
}

class _SeccionConjunto extends StatelessWidget {
  const _SeccionConjunto({
    required this.nombre,
    required this.conjunto,
    required this.piscinas,
    required this.puedeMedir,
    required this.puedeAgregar,
    required this.onAgregar,
    required this.onVer,
    required this.onRegistrar,
  });

  final String nombre;
  final ConjuntoPiscinas? conjunto;
  final List<PiscinaHoy> piscinas;
  final bool puedeMedir;
  final bool puedeAgregar;
  final VoidCallback onAgregar;
  final void Function(PiscinaHoy) onVer;
  final void Function(PiscinaHoy) onRegistrar;

  @override
  Widget build(BuildContext context) {
    final aviso = conjunto?.aviso;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.grey.shade300),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              CircleAvatar(
                backgroundColor: AppTheme.primary.withValues(alpha: 0.1),
                child: const Icon(Icons.apartment, color: AppTheme.primary),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      nombre,
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                      ),
                    ),
                    Text(
                      piscinas.isEmpty
                          ? 'Sin piscinas registradas'
                          : piscinas.length == 1
                          ? '1 piscina'
                          : '${piscinas.length} piscinas',
                      style: const TextStyle(color: AppTheme.textMuted),
                    ),
                  ],
                ),
              ),
              if (puedeAgregar && conjunto != null)
                IconButton(
                  tooltip: 'Agregar piscina a este conjunto',
                  onPressed: onAgregar,
                  icon: const Icon(Icons.add_circle_outline),
                  color: AppTheme.primary,
                ),
            ],
          ),
          if (aviso != null) ...[
            const SizedBox(height: 8),
            PildoraToma(texto: aviso, color: const Color(0xFFB7791F)),
          ],
          const SizedBox(height: 12),
          if (piscinas.isEmpty)
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: AppTheme.background,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Column(
                children: [
                  const Text(
                    'Este conjunto no tiene piscinas registradas.',
                    textAlign: TextAlign.center,
                  ),
                  if (puedeAgregar) ...[
                    const SizedBox(height: 8),
                    FilledButton.tonalIcon(
                      onPressed: onAgregar,
                      icon: const Icon(Icons.add),
                      label: const Text('Agregar piscina'),
                    ),
                  ],
                ],
              ),
            )
          else
            LayoutBuilder(
              builder: (context, c) {
                final columnas = c.maxWidth >= 860
                    ? 3
                    : c.maxWidth >= 520
                    ? 2
                    : 1;
                final ancho = (c.maxWidth - (columnas - 1) * 12) / columnas;
                return Wrap(
                  spacing: 12,
                  runSpacing: 12,
                  children: [
                    for (final p in piscinas)
                      SizedBox(
                        width: ancho,
                        child: TarjetaPiscinaHoy(
                          piscina: p,
                          onVer: () => onVer(p),
                          onRegistrar: puedeMedir ? () => onRegistrar(p) : null,
                        ),
                      ),
                  ],
                );
              },
            ),
        ],
      ),
    );
  }
}

/// Tarjeta "Hoy" de una piscina: semáforo, últimos valores contra el rango,
/// quién midió y cuándo, y las tomas del día.
class TarjetaPiscinaHoy extends StatelessWidget {
  const TarjetaPiscinaHoy({
    super.key,
    required this.piscina,
    required this.onVer,
    this.onRegistrar,
  });

  final PiscinaHoy piscina;
  final VoidCallback onVer;
  final VoidCallback? onRegistrar;

  static String textoSemaforo(String s) => switch (s) {
    'ROJO' => 'Fuera de rango',
    'AMARILLO' => 'En atención',
    'VERDE' => 'Bien',
    'GRIS' => 'Sin evaluar',
    _ => 'Sin tomas',
  };

  @override
  Widget build(BuildContext context) {
    final p = piscina;
    final color = p.semaforo == 'SIN_DATOS'
        ? AppTheme.textMuted
        : colorSemaforo(p.semaforo);
    final medidos = p.resultados.where((r) => r.medido).take(4).toList();
    return Material(
      color: AppTheme.background,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(color: color.withValues(alpha: 0.35)),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onVer,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Icon(
                    p.tipo == 'JACUZZI' ? Icons.hot_tub : Icons.pool,
                    color: color,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      p.nombre,
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 15,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  PildoraToma(texto: textoSemaforo(p.semaforo), color: color),
                  if (p.estadoOperativo != 'HABILITADA')
                    PildoraToma(
                      texto: etiquetaEstado(p.estadoOperativo),
                      color: AppTheme.red,
                    ),
                  if (p.tomasPrevistas > 0)
                    PildoraToma(
                      texto: p.tomasPendientes == 0
                          ? 'Toma de hoy hecha'
                          : p.tomasVencidas > 0
                          ? 'Toma de hoy atrasada'
                          : 'Pendiente hoy',
                      color: p.tomasPendientes == 0
                          ? AppTheme.green
                          : p.tomasVencidas > 0
                          ? AppTheme.red
                          : const Color(0xFFB7791F),
                    )
                  else if (!p.medidaHoy)
                    const PildoraToma(
                      texto: 'Sin medición hoy',
                      color: AppTheme.textMuted,
                    ),
                ],
              ),
              if (p.lugar.isNotEmpty) ...[
                const SizedBox(height: 6),
                Text(
                  p.lugar,
                  style: const TextStyle(
                    fontSize: 12,
                    color: AppTheme.textMuted,
                  ),
                ),
              ],
              const SizedBox(height: 10),
              if (medidos.isEmpty)
                const Text(
                  'Todavía no hay tomas registradas.',
                  style: TextStyle(color: AppTheme.textMuted),
                )
              else
                for (final r in medidos)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: BarraRango(resultado: r),
                  ),
              if (p.ultimaFecha != null)
                Text(
                  'Última: ${formatoFecha(p.ultimaFecha, conHora: true)}'
                  '${p.ultimaMedidaPor == null ? '' : ' · ${p.ultimaMedidaPor}'}'
                  '${p.ultimaTardia ? ' · registrada después' : ''}',
                  style: const TextStyle(
                    fontSize: 12,
                    color: AppTheme.textMuted,
                  ),
                ),
              if (onRegistrar != null) ...[
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: onVer,
                        child: const Text('Ver'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: FilledButton(
                        onPressed: onRegistrar,
                        child: const Text('Registrar'),
                      ),
                    ),
                  ],
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Valor de un parámetro sobre una barra con su rango (verde) y una marca.
class BarraRango extends StatelessWidget {
  const BarraRango({super.key, required this.resultado});

  final ResultadoHoy resultado;

  /// Posición (0 a 1) del valor en una escala que deja margen a los lados del
  /// rango. null si no hay rango con que comparar.
  static ({double ini, double fin, double marca})? escala(
    num valor,
    num? minimo,
    num? maximo,
  ) {
    if (minimo == null && maximo == null) return null;
    final lo = (minimo ?? maximo!).toDouble();
    final hi = (maximo ?? minimo!).toDouble();
    final ancho = (hi - lo).abs() < 1e-9 ? (hi.abs() * 0.5 + 1) : (hi - lo);
    final desde = lo - ancho * 0.6;
    final hasta = hi + ancho * 0.6;
    double pos(double x) => ((x - desde) / (hasta - desde)).clamp(0.0, 1.0);
    return (
      ini: minimo == null ? 0.0 : pos(lo),
      fin: maximo == null ? 1.0 : pos(hi),
      marca: pos(valor.toDouble()),
    );
  }

  @override
  Widget build(BuildContext context) {
    final r = resultado;
    final color = colorSemaforo(r.semaforo);
    final e = escala(r.valor!, r.minimo, r.maximo);
    final valor =
        '${numeroVisible(r.valor)}${r.unidad.isEmpty ? '' : ' ${r.unidad}'}';
    return Semantics(
      label:
          '${r.parametro}: $valor'
          '${r.minimo != null || r.maximo != null ? ', ${conMinuscula(rangoVisible(r.minimo, r.maximo))}' : ''}',
      excludeSemantics: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  r.parametro,
                  style: const TextStyle(fontSize: 13),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              Text(
                valor,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w800,
                  color: color,
                ),
              ),
            ],
          ),
          const SizedBox(height: 3),
          SizedBox(
            height: 8,
            child: LayoutBuilder(
              builder: (context, c) {
                final w = c.maxWidth;
                return Stack(
                  clipBehavior: Clip.none,
                  children: [
                    Positioned.fill(
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          color: Colors.grey.shade300,
                          borderRadius: BorderRadius.circular(99),
                        ),
                      ),
                    ),
                    if (e != null)
                      Positioned(
                        left: w * e.ini,
                        width: (w * (e.fin - e.ini)).clamp(2.0, w),
                        top: 0,
                        bottom: 0,
                        child: DecoratedBox(
                          decoration: BoxDecoration(
                            color: AppTheme.green.withValues(alpha: 0.45),
                            borderRadius: BorderRadius.circular(99),
                          ),
                        ),
                      ),
                    if (e != null)
                      Positioned(
                        left: (w * e.marca - 5).clamp(0.0, w - 10),
                        top: -2,
                        child: Container(
                          width: 10,
                          height: 12,
                          decoration: BoxDecoration(
                            color: color,
                            borderRadius: BorderRadius.circular(3),
                            border: Border.all(color: Colors.white, width: 1.5),
                          ),
                        ),
                      ),
                  ],
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _Aviso extends StatelessWidget {
  const _Aviso({
    required this.texto,
    required this.accion,
    required this.onTap,
  });

  final String texto;
  final String accion;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    const color = Color(0xFFB7791F);
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.3)),
      ),
      child: Row(
        children: [
          const Icon(Icons.info_outline, color: color),
          const SizedBox(width: 8),
          Expanded(child: Text(texto)),
          TextButton(onPressed: onTap, child: Text(accion)),
        ],
      ),
    );
  }
}

class _Vacio extends StatelessWidget {
  const _Vacio({
    required this.titulo,
    required this.texto,
    this.accion,
    this.onTap,
  });

  final String titulo;
  final String texto;
  final String? accion;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.grey.shade300),
      ),
      child: Column(
        children: [
          CircleAvatar(
            radius: 26,
            backgroundColor: AppTheme.primary.withValues(alpha: 0.1),
            child: const Icon(Icons.pool, color: AppTheme.primary, size: 28),
          ),
          const SizedBox(height: 10),
          Text(
            titulo,
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
          ),
          const SizedBox(height: 4),
          Text(
            texto,
            textAlign: TextAlign.center,
            style: const TextStyle(color: AppTheme.textMuted),
          ),
          if (accion != null && onTap != null) ...[
            const SizedBox(height: 12),
            FilledButton.icon(
              onPressed: onTap,
              icon: const Icon(Icons.add),
              label: Text(accion!),
            ),
          ],
        ],
      ),
    );
  }
}
