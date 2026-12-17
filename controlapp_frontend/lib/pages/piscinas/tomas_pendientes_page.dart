import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/toma_tardia_page.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';

enum _FiltroPendientes { todas, cerradas, vencidas }

/// Actividades con "Requiere toma de parámetros" que quedaron sin su toma en
/// los últimos 45 días: cerradas sin medición o vencidas sin cerrar. Desde
/// aquí el gerente (o jefe o supervisor) registra lo que se midió.
class TomasPendientesPage extends StatefulWidget {
  const TomasPendientesPage({
    super.key,
    this.conjuntoId,
    this.piscinaId,
    this.titulo,
    this.api,
    this.cargarInventario,
  });

  final String? conjuntoId;
  final int? piscinaId;

  /// Nombre de la piscina o del conjunto para el título (opcional).
  final String? titulo;
  final PiscinasApi? api;

  /// Para las pruebas; ver [TomaTardiaPage.cargarInventario].
  final CargarInventarioConjunto? cargarInventario;

  @override
  State<TomasPendientesPage> createState() => _TomasPendientesPageState();
}

class _TomasPendientesPageState extends State<TomasPendientesPage> {
  late final PiscinasApi _api = widget.api ?? PiscinasApi();
  final _buscar = TextEditingController();

  bool _cargando = true;
  String? _error;
  List<TomaPendiente> _lista = const [];
  _FiltroPendientes _filtro = _FiltroPendientes.todas;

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
      final datos = await _api.tomasPendientes(
        conjuntoId: widget.conjuntoId,
        piscinaId: widget.piscinaId,
      );
      if (!mounted) return;
      setState(
        () => _lista = listaMapas(
          datos['pendientes'],
        ).map(TomaPendiente.fromJson).toList(),
      );
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _registrar(TomaPendiente p) async {
    final listo = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => TomaTardiaPage(
          pendiente: p,
          api: _api,
          cargarInventario: widget.cargarInventario,
        ),
      ),
    );
    if (listo == true) _cargar();
  }

  List<TomaPendiente> get _visibles {
    final q = _buscar.text.trim().toLowerCase();
    return _lista.where((p) {
      final porFiltro = switch (_filtro) {
        _FiltroPendientes.todas => true,
        _FiltroPendientes.cerradas => !p.vencidaSinCerrar,
        _FiltroPendientes.vencidas => p.vencidaSinCerrar,
      };
      if (!porFiltro) return false;
      if (q.isEmpty) return true;
      return '${p.conjuntoNombre} ${p.descripcion} ${p.lugar} ${p.piscinasFaltantes.map((x) => x.nombre).join(' ')}'
          .toLowerCase()
          .contains(q);
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        foregroundColor: Colors.white,
        title: Text(
          widget.titulo == null
              ? 'Tomas pendientes'
              : 'Tomas pendientes · ${widget.titulo}',
        ),
        actions: [
          IconButton(
            tooltip: 'Actualizar',
            onPressed: _cargando ? null : _cargar,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: RefreshIndicator(onRefresh: _cargar, child: _contenido()),
      ),
    );
  }

  Widget _contenido() {
    final visibles = _visibles;
    final cerradas = _lista.where((p) => !p.vencidaSinCerrar).length;
    final vencidas = _lista.length - cerradas;
    final porConjunto = <String, List<TomaPendiente>>{};
    for (final p in visibles) {
      porConjunto.putIfAbsent(p.conjuntoNombre, () => []).add(p);
    }
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
      children: [
        const Text(
          'Actividades con toma de parámetros que quedaron sin registrar en los últimos 45 días. Registra lo que se midió, quién y cuándo, para que el libro de la piscina quede completo.',
          style: TextStyle(color: AppTheme.textMuted),
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            _chip(_FiltroPendientes.todas, 'Todas (${_lista.length})'),
            _chip(_FiltroPendientes.cerradas, 'Cerradas sin toma ($cerradas)'),
            _chip(
              _FiltroPendientes.vencidas,
              'Vencidas sin cerrar ($vencidas)',
            ),
          ],
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _buscar,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(
            hintText: 'Buscar conjunto, actividad o piscina',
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
        const SizedBox(height: 16),
        if (_lista.isEmpty)
          const _Vacio(
            icono: Icons.task_alt,
            titulo: 'Todo al día',
            texto: 'No hay tomas de parámetros pendientes.',
          )
        else if (visibles.isEmpty)
          const _Vacio(
            icono: Icons.filter_alt_off,
            titulo: 'Nada con este filtro',
            texto: 'Prueba con otro filtro o búsqueda.',
          )
        else
          for (final entrada in porConjunto.entries) ...[
            Padding(
              padding: const EdgeInsets.only(bottom: 8, top: 4),
              child: Row(
                children: [
                  const Icon(
                    Icons.apartment,
                    size: 18,
                    color: AppTheme.primary,
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      entrada.key,
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                      ),
                    ),
                  ),
                  PildoraToma(
                    texto: '${entrada.value.length}',
                    color: AppTheme.primary,
                  ),
                ],
              ),
            ),
            LayoutBuilder(
              builder: (context, c) {
                final columnas = c.maxWidth >= 900
                    ? 3
                    : c.maxWidth >= 560
                    ? 2
                    : 1;
                final ancho = (c.maxWidth - (columnas - 1) * 12) / columnas;
                return Wrap(
                  spacing: 12,
                  runSpacing: 12,
                  children: [
                    for (final p in entrada.value)
                      SizedBox(
                        width: ancho,
                        child: _TarjetaPendiente(
                          pendiente: p,
                          onRegistrar: () => _registrar(p),
                        ),
                      ),
                  ],
                );
              },
            ),
            const SizedBox(height: 16),
          ],
      ],
    );
  }

  Widget _chip(_FiltroPendientes f, String texto) => ChoiceChip(
    label: Text(texto),
    selected: _filtro == f,
    onSelected: (_) => setState(() => _filtro = f),
  );
}

class _TarjetaPendiente extends StatelessWidget {
  const _TarjetaPendiente({required this.pendiente, required this.onRegistrar});

  final TomaPendiente pendiente;
  final VoidCallback onRegistrar;

  @override
  Widget build(BuildContext context) {
    final p = pendiente;
    final color = p.vencidaSinCerrar ? AppTheme.red : const Color(0xFFB7791F);
    final hechaPor = p.operarios.map((o) => o.nombre).join(', ');
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.grey.shade300),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 8,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              PildoraToma(texto: p.motivoTexto, color: color),
              Text(
                formatoFecha(p.fechaInicio, conHora: true),
                style: const TextStyle(fontSize: 12, color: AppTheme.textMuted),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            p.descripcion,
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
          ),
          if (p.lugar.isNotEmpty) ...[
            const SizedBox(height: 4),
            Row(
              children: [
                const Icon(
                  Icons.place_outlined,
                  size: 16,
                  color: AppTheme.textMuted,
                ),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    p.lugar,
                    style: const TextStyle(color: AppTheme.textMuted),
                  ),
                ),
              ],
            ),
          ],
          if (hechaPor.isNotEmpty) ...[
            const SizedBox(height: 2),
            Text(
              'A cargo de: $hechaPor',
              style: const TextStyle(fontSize: 13, color: AppTheme.textMuted),
            ),
          ],
          const SizedBox(height: 8),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final piscina in p.piscinasFaltantes)
                PildoraToma(
                  texto: 'Falta: ${piscina.nombre}',
                  color: const Color(0xFF0C4A6E),
                ),
            ],
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            child: FilledButton.icon(
              onPressed: onRegistrar,
              icon: const Icon(Icons.water_drop_outlined),
              label: const Text('Registrar toma'),
            ),
          ),
        ],
      ),
    );
  }
}

class _Vacio extends StatelessWidget {
  const _Vacio({
    required this.icono,
    required this.titulo,
    required this.texto,
  });

  final IconData icono;
  final String titulo;
  final String texto;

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
            child: Icon(icono, color: AppTheme.primary, size: 28),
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
        ],
      ),
    );
  }
}
