import 'package:flutter/material.dart';

import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/modulo_piscinas.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/panel_piscina.dart';
import 'package:flutter_application_1/widgets/piscinas/tarjeta_alerta.dart';

/// Chips "Todas las piscinas" / la elegida, comunes a Alertas, Acciones y
/// Laboratorio. Con una sola piscina no hay nada que escoger.
class FiltroPiscina extends StatelessWidget {
  const FiltroPiscina({
    super.key,
    required this.modulo,
    required this.soloEsta,
    required this.onCambio,
  });

  final ModuloPiscinas modulo;
  final bool soloEsta;
  final void Function(bool soloEsta) onCambio;

  @override
  Widget build(BuildContext context) {
    final p = modulo.piscina;
    if (p == null || modulo.hoy.length < 2) return const SizedBox.shrink();
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        ChoiceChip(
          label: const Text('Todas las piscinas'),
          selected: !soloEsta,
          onSelected: (_) => onCambio(false),
        ),
        ChoiceChip(
          label: Text('${p.nombre} · ${p.conjuntoNombre}'),
          selected: soloEsta,
          onSelected: (_) => onCambio(true),
        ),
      ],
    );
  }
}

/// Lo que está fuera de rango o por acabarse, con lo que se puede hacer.
class AlertasVista extends StatefulWidget {
  const AlertasVista({super.key, required this.modulo});

  final ModuloPiscinas modulo;

  @override
  State<AlertasVista> createState() => _AlertasVistaState();
}

class _AlertasVistaState extends State<AlertasVista> {
  static const _porPagina = 30;

  ModuloPiscinas get _m => widget.modulo;

  late bool _soloEsta = _m.soloEsta;
  bool _cerradas = false;
  int _visibles = _porPagina;
  List<Map<String, dynamic>> _alertas = const [];
  bool _cargando = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  Future<void> _cargar() async {
    final (cerradas, soloEsta) = (_cerradas, _soloEsta);
    bool vigente() => mounted && cerradas == _cerradas && soloEsta == _soloEsta;
    final piscinaId = soloEsta ? _m.piscina?.id : null;
    setState(() {
      _cargando = true;
      _error = null;
      _visibles = _porPagina;
    });
    try {
      var alertas = await _m.api.alertas(
        piscinaId: piscinaId,
        soloAbiertas: !cerradas,
      );
      if (!vigente()) return;
      if (cerradas) {
        alertas = alertas.where((a) => a['cerradaEn'] != null).toList()
          ..sort((a, b) => '${b['cerradaEn']}'.compareTo('${a['cerradaEn']}'));
      }
      setState(() => _alertas = alertas);
    } catch (e) {
      if (vigente()) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (vigente()) setState(() => _cargando = false);
    }
  }

  Future<void> _refrescar() async {
    await Future.wait([_cargar(), _m.recargar()]);
  }

  /// Químicos por acabarse: del conjunto de la piscina elegida o de todos.
  List<(ConjuntoPiscinas, QuimicoBajo)> get _bajos => [
    if (!_cerradas)
      for (final c in _m.conjuntos)
        if (!_soloEsta || c.nit == _m.piscina?.conjuntoId)
          for (final q in c.quimicosBajos) (c, q),
  ];

  /// Abre el inventario del conjunto de ese químico.
  void _verInventario(ConjuntoPiscinas c) {
    final suyas = _m.piscinasDe(c.nit);
    if (c.nit != _m.piscina?.conjuntoId && suyas.isNotEmpty) {
      _m.elegir(suyas.first.id);
    }
    _m.ir(SeccionPiscinas.inventario);
  }

  @override
  Widget build(BuildContext context) {
    final bajos = _bajos;
    final variosConjuntos = _m.conjuntosConPiscina.length > 1;
    return CuerpoSeccion(
      onRefrescar: _refrescar,
      hijos: [
        FiltroPiscina(
          modulo: _m,
          soloEsta: _soloEsta,
          onCambio: (v) {
            _soloEsta = v;
            _cargar();
          },
        ),
        if (_m.hoy.length > 1) const SizedBox(height: 10),
        Wrap(
          spacing: 8,
          children: [
            for (final (v, texto) in const [
              (false, 'Abiertas'),
              (true, 'Cerradas'),
            ])
              ChoiceChip(
                label: Text(texto),
                selected: _cerradas == v,
                onSelected: (_) {
                  _cerradas = v;
                  _cargar();
                },
              ),
          ],
        ),
        const SizedBox(height: 16),
        if (_cargando || _error != null)
          CargaModulo(
            cargando: _cargando,
            error: _error,
            onReintentar: _cargar,
            child: const SizedBox.shrink(),
          )
        else ...[
          if (bajos.isNotEmpty) ...[
            TarjetaPanel(
              titulo: 'Químicos por acabarse',
              contador: bajos.length,
              relleno: const EdgeInsets.only(top: 6, bottom: 4),
              child: Column(
                children: [
                  for (final (c, q) in bajos)
                    FilaAlerta.quimico(
                      q,
                      conjunto: variosConjuntos ? c.nombre : null,
                      onTap: () => _verInventario(c),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 14),
          ],
          if (_alertas.isEmpty && bajos.isEmpty)
            TarjetaVacia(
              icono: Icons.check_circle_outline,
              titulo: _cerradas
                  ? 'Todavía no hay alertas cerradas'
                  : 'Nada por atender',
              texto: _cerradas
                  ? 'Aquí quedan las alertas resueltas o descartadas.'
                  : 'Cuando una medición salga fuera de rango, aparece aquí con su corrección.',
            ),
          for (final a in _alertas.take(_visibles)) ...[
            TarjetaAlerta(
              key: ValueKey('alerta-${a['id']}'),
              alerta: a,
              api: _m.api,
              puede: _m.puede,
              alCambiar: _refrescar,
            ),
            const SizedBox(height: 12),
          ],
          if (_alertas.length > _visibles)
            TextButton(
              onPressed: () => setState(() => _visibles += _porPagina),
              child: Text(
                'Mostrar más (faltan ${_alertas.length - _visibles})',
              ),
            ),
        ],
      ],
    );
  }
}

/// Correcciones (tratamientos) agrupadas por lo que falta hacer.
class AccionesVista extends StatefulWidget {
  const AccionesVista({super.key, required this.modulo});

  final ModuloPiscinas modulo;

  @override
  State<AccionesVista> createState() => _AccionesVistaState();
}

class _AccionesVistaState extends State<AccionesVista> {
  static const _porPagina = 20;

  ModuloPiscinas get _m => widget.modulo;

  late bool _soloEsta = _m.soloEsta;
  bool _terminadas = false;
  int _visibles = _porPagina;
  List<Map<String, dynamic>> _lista = const [];
  bool _cargando = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  Future<void> _cargar() async {
    final soloEsta = _soloEsta;
    bool vigente() => mounted && soloEsta == _soloEsta;
    setState(() {
      _cargando = true;
      _error = null;
      _visibles = _porPagina;
    });
    try {
      final lista = await _m.api.tratamientos(
        piscinaId: soloEsta ? _m.piscina?.id : null,
      );
      if (vigente()) setState(() => _lista = lista);
    } catch (e) {
      if (vigente()) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (vigente()) setState(() => _cargando = false);
    }
  }

  Future<void> _refrescar() async {
    await Future.wait([_cargar(), _m.recargar()]);
  }

  static String _estado(Map<String, dynamic> t) => '${t['estadoVisible']}';

  /// Qué significa cada grupo para quien lo lee.
  static String _ayuda(String estado) => switch (estado) {
    'PENDIENTE_APROBACION' =>
      'Revisa el producto y la cantidad antes de que alguien la aplique.',
    'REVISION_TECNICA' =>
      'Falta un dato para calcular la cantidad: volumen, fórmula o una condición.',
    'AUTORIZADO' => 'El trabajador la tiene en sus actividades.',
    'PENDIENTE_VERIFICACION' =>
      'Ya se aplicó. Se necesita una medición nueva para saber si funcionó.',
    _ => '',
  };

  Widget _tarjeta(Map<String, dynamic> t) {
    final id = (t['piscinaId'] as num?)?.toInt();
    String? conjunto;
    for (final p in _m.hoy) {
      if (p.id == id) conjunto = p.conjuntoNombre;
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: TarjetaCorreccion(
        key: ValueKey('correccion-${t['id']}'),
        tratamiento: t,
        api: _m.api,
        puede: _m.puede,
        conjunto: conjunto,
        alCambiar: _refrescar,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final abiertas = [
      for (final t in _lista)
        if (correccionesAbiertas.contains(_estado(t))) t,
    ];
    final terminadas = [
      for (final t in _lista)
        if (!correccionesAbiertas.contains(_estado(t))) t,
    ];
    final visibles = _terminadas ? terminadas : abiertas;
    return CuerpoSeccion(
      onRefrescar: _refrescar,
      hijos: [
        FiltroPiscina(
          modulo: _m,
          soloEsta: _soloEsta,
          onCambio: (v) {
            _soloEsta = v;
            _cargar();
          },
        ),
        if (_m.hoy.length > 1) const SizedBox(height: 10),
        Wrap(
          spacing: 8,
          children: [
            ChoiceChip(
              label: Text('En curso (${abiertas.length})'),
              selected: !_terminadas,
              onSelected: (_) => setState(() => _terminadas = false),
            ),
            ChoiceChip(
              label: Text('Terminadas (${terminadas.length})'),
              selected: _terminadas,
              onSelected: (_) => setState(() => _terminadas = true),
            ),
          ],
        ),
        const SizedBox(height: 16),
        if (_cargando || _error != null)
          CargaModulo(
            cargando: _cargando,
            error: _error,
            onReintentar: _cargar,
            child: const SizedBox.shrink(),
          )
        else if (visibles.isEmpty)
          TarjetaVacia(
            icono: Icons.build_outlined,
            titulo: _terminadas
                ? 'Todavía no hay correcciones terminadas'
                : 'No hay correcciones en curso',
            texto:
                'Cuando una medición sale fuera de rango, la corrección propuesta aparece aquí hasta que se verifica.',
          )
        else if (_terminadas) ...[
          for (final t in terminadas.take(_visibles)) _tarjeta(t),
          if (terminadas.length > _visibles)
            TextButton(
              onPressed: () => setState(() => _visibles += _porPagina),
              child: Text(
                'Mostrar más (faltan ${terminadas.length - _visibles})',
              ),
            ),
        ] else
          for (final estado in correccionesAbiertas)
            if (abiertas.any((t) => _estado(t) == estado)) ...[
              Padding(
                padding: const EdgeInsets.only(top: 6, bottom: 10),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Flexible(
                          child: Semantics(
                            header: true,
                            child: Text(
                              textoCorreccion(estado),
                              style: const TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        InsigniaConteo(
                          abiertas.where((t) => _estado(t) == estado).length,
                        ),
                      ],
                    ),
                    Text(
                      _ayuda(estado),
                      style: const TextStyle(color: AppTheme.textMuted),
                    ),
                  ],
                ),
              ),
              for (final t in abiertas)
                if (_estado(t) == estado) _tarjeta(t),
            ],
      ],
    );
  }
}
