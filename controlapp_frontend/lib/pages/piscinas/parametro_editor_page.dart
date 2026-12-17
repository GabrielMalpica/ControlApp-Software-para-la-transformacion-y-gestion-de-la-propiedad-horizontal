import 'package:flutter/material.dart';

import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Unidades frecuentes para escoger con un toque ('' = sin unidad).
const unidadesParametro = <(String, String)>[
  ('mg/L', 'mg/L'),
  ('°C', '°C'),
  ('UNT', 'UNT (turbidez)'),
  ('mV', 'mV (ORP)'),
  ('ppm', 'ppm'),
  ('', 'Sin unidad (pH…)'),
];

/// Código interno a partir del nombre ("Cloro libre" → CLORO_LIBRE), sin
/// repetir uno que ya exista (CLORO_LIBRE_2…). El gerente no lo escribe.
String codigoDesdeNombre(String nombre, Set<String> existentes) {
  const tildes = {
    'Á': 'A',
    'É': 'E',
    'Í': 'I',
    'Ó': 'O',
    'Ú': 'U',
    'Ü': 'U',
    'Ñ': 'N',
  };
  var base = nombre.trim().toUpperCase().split('').map((c) {
    return tildes[c] ?? c;
  }).join();
  base = base
      .replaceAll(RegExp(r'[^A-Z0-9]+'), '_')
      .replaceAll(RegExp(r'^_+|_+$'), '');
  if (base.isEmpty || !RegExp(r'^[A-Z]').hasMatch(base)) base = 'P_$base';
  if (base.length < 2) base = '${base}_X';
  if (base.length > 36) base = base.substring(0, 36);
  base = base.replaceAll(RegExp(r'_+$'), '');
  var codigo = base;
  var n = 2;
  while (existentes.contains(codigo)) {
    codigo = '${base}_$n';
    n++;
  }
  return codigo;
}

InputDecoration _decoracion(String etiqueta, {String? ayuda}) =>
    InputDecoration(
      labelText: etiqueta,
      helperText: ayuda,
      helperMaxLines: 3,
      filled: true,
      fillColor: Colors.white,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
    );

/// Nuevo parámetro: nombre, unidad y decimales. Devuelve el cuerpo para
/// `POST /piscinas/catalogo/parametros`.
class NuevoParametroPage extends StatefulWidget {
  const NuevoParametroPage({super.key, this.codigosExistentes = const {}});

  final Set<String> codigosExistentes;

  @override
  State<NuevoParametroPage> createState() => _NuevoParametroPageState();
}

class _NuevoParametroPageState extends State<NuevoParametroPage> {
  final _nombre = TextEditingController();
  final _otraUnidad = TextEditingController();
  String? _unidad;
  bool _otra = false;
  int _decimales = 2;

  @override
  void dispose() {
    _nombre.dispose();
    _otraUnidad.dispose();
    super.dispose();
  }

  void _guardar() {
    final nombre = _nombre.text.trim();
    final unidad = _otra ? _otraUnidad.text.trim() : _unidad;
    if (nombre.isEmpty) {
      AppFeedback.showError(context, message: 'Escribe el nombre.');
      return;
    }
    if (unidad == null) {
      AppFeedback.showError(context, message: 'Elige la unidad.');
      return;
    }
    Navigator.pop(context, {
      'codigo': codigoDesdeNombre(nombre, widget.codigosExistentes),
      'nombre': nombre,
      'unidad': unidad,
      'decimales': _decimales,
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        foregroundColor: Colors.white,
        title: const Text('Nuevo parámetro'),
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          TextField(
            controller: _nombre,
            autofocus: true,
            decoration: _decoracion(
              'Nombre',
              ayuda:
                  'Como lo dice el equipo: "Cloro libre", "pH", "Temperatura".',
            ),
          ),
          const SizedBox(height: 16),
          const Text('Unidad', style: TextStyle(fontWeight: FontWeight.w800)),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final (valor, texto) in unidadesParametro)
                ChoiceChip(
                  label: Text(texto),
                  selected: !_otra && _unidad == valor,
                  onSelected: (_) => setState(() {
                    _otra = false;
                    _unidad = valor;
                  }),
                ),
              ChoiceChip(
                label: const Text('Otra'),
                selected: _otra,
                onSelected: (_) => setState(() => _otra = true),
              ),
            ],
          ),
          if (_otra) ...[
            const SizedBox(height: 10),
            TextField(
              controller: _otraUnidad,
              decoration: _decoracion('Unidad (ej. g/m³)'),
            ),
          ],
          const SizedBox(height: 16),
          const Text(
            'Decimales al registrar',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            children: [
              for (final d in [0, 1, 2, 3])
                ChoiceChip(
                  label: Text(
                    d == 0 ? 'Entero (7)' : '$d (${(7).toStringAsFixed(d)})',
                  ),
                  selected: _decimales == d,
                  onSelected: (_) => setState(() => _decimales = d),
                ),
            ],
          ),
          const SizedBox(height: 24),
          FilledButton(
            onPressed: _guardar,
            child: const Text('Crear parámetro'),
          ),
          const SizedBox(height: 8),
          const Text(
            'Después le defines el rango con su fuente.',
            textAlign: TextAlign.center,
            style: TextStyle(color: AppTheme.textMuted),
          ),
        ],
      ),
    );
  }
}

const _tiposRango = <(String?, String)>[
  (null, 'Todas'),
  ('PISCINA', 'Piscina'),
  ('PISCINA_INFANTIL', 'Infantil'),
  ('JACUZZI', 'Jacuzzi'),
  ('CHAPOTEADERO', 'Chapoteadero'),
];

/// Rango de un parámetro (versión nueva) con la barra en vivo. Devuelve el
/// cuerpo para `POST /piscinas/catalogo/parametros/:id/rangos`.
class RangoParametroPage extends StatefulWidget {
  const RangoParametroPage({super.key, required this.parametro});

  final Map<String, dynamic> parametro;

  @override
  State<RangoParametroPage> createState() => _RangoParametroPageState();
}

class _RangoParametroPageState extends State<RangoParametroPage> {
  final Map<String, TextEditingController> _c = {
    for (final k in [
      'minimo',
      'maximo',
      'objetivo',
      'criticoMinimo',
      'criticoMaximo',
      'fuente',
      'accionesRecomendadas',
      'restriccionesUso',
    ])
      k: TextEditingController(),
  };
  String? _tipo;

  @override
  void initState() {
    super.initState();
    _precargar(null);
  }

  /// Parte del rango vigente para ese tipo (si hay): cambiar es más fácil
  /// que volver a escribir todo.
  void _precargar(String? tipo) {
    final vigentes = (widget.parametro['rangosVigentes'] as List? ?? const [])
        .whereType<Map>()
        .toList();
    Map? actual;
    for (final r in vigentes) {
      if (r['tipoEstanque'] == tipo) actual = r;
    }
    for (final e in _c.entries) {
      e.value.text = actual == null || actual[e.key] == null
          ? ''
          : '${actual[e.key]}';
    }
  }

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  num? _n(String k) => num.tryParse(_c[k]!.text.trim().replaceAll(',', '.'));
  String _t(String k) => _c[k]!.text.trim();

  String? get _error {
    final min = _n('minimo');
    final max = _n('maximo');
    final cmin = _n('criticoMinimo');
    final cmax = _n('criticoMaximo');
    final obj = _n('objetivo');
    if (min == null && max == null) {
      return 'Escribe al menos el mínimo o el máximo.';
    }
    if (min != null && max != null && min > max) {
      return 'El mínimo no puede ser mayor que el máximo.';
    }
    if (cmin != null && min != null && cmin > min) {
      return 'El crítico bajo debe ser menor o igual al mínimo.';
    }
    if (cmax != null && max != null && cmax < max) {
      return 'El crítico alto debe ser mayor o igual al máximo.';
    }
    if (obj != null &&
        ((min != null && obj < min) || (max != null && obj > max))) {
      return 'El objetivo debe estar dentro del rango.';
    }
    if (_t('fuente').length < 3) {
      return 'Escribe la fuente (norma o protocolo) del rango.';
    }
    return null;
  }

  void _guardar() {
    final error = _error;
    if (error != null) {
      AppFeedback.showError(context, message: error);
      return;
    }
    Navigator.pop(context, <String, dynamic>{
      'tipoEstanque': _tipo,
      for (final k in [
        'minimo',
        'maximo',
        'objetivo',
        'criticoMinimo',
        'criticoMaximo',
      ])
        if (_n(k) != null) k: _n(k),
      'fuente': _t('fuente'),
      if (_t('accionesRecomendadas').isNotEmpty)
        'accionesRecomendadas': _t('accionesRecomendadas'),
      if (_t('restriccionesUso').isNotEmpty)
        'restriccionesUso': _t('restriccionesUso'),
    });
  }

  Widget _numero(String k, String etiqueta) => SizedBox(
    width: 170,
    child: TextField(
      controller: _c[k],
      keyboardType: const TextInputType.numberWithOptions(
        decimal: true,
        signed: true,
      ),
      decoration: _decoracion(etiqueta),
      onChanged: (_) => setState(() {}),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final unidad = '${widget.parametro['unidad'] ?? ''}'.trim();
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        foregroundColor: Colors.white,
        title: Text('Rango de ${widget.parametro['nombre']}'),
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text(
            '¿Para qué piscinas?',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final (valor, texto) in _tiposRango)
                ChoiceChip(
                  label: Text(texto),
                  selected: _tipo == valor,
                  onSelected: (_) => setState(() {
                    _tipo = valor;
                    _precargar(valor);
                  }),
                ),
            ],
          ),
          const SizedBox(height: 16),
          const Text(
            'Bien entre',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              _numero('minimo', 'Mínimo'),
              _numero('maximo', 'Máximo'),
              _numero('objetivo', 'Ideal (opcional)'),
            ],
          ),
          const SizedBox(height: 16),
          const Text(
            'Crítico (opcional): fuera de aquí se restringe o se revisa',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              _numero('criticoMinimo', 'Crítico bajo'),
              _numero('criticoMaximo', 'Crítico alto'),
            ],
          ),
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: Colors.grey.shade300),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text(
                  'Así se verá',
                  style: TextStyle(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 8),
                BarraRangoConfig(
                  minimo: _n('minimo'),
                  maximo: _n('maximo'),
                  criticoMinimo: _n('criticoMinimo'),
                  criticoMaximo: _n('criticoMaximo'),
                  unidad: unidad,
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _c['fuente'],
            onChanged: (_) => setState(() {}),
            decoration: _decoracion(
              'Fuente',
              ayuda:
                  'La norma o el protocolo de donde sale el rango (ej. "Res. 234/2026, anexo").',
            ),
          ),
          const SizedBox(height: 8),
          Theme(
            data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
            child: ExpansionTile(
              tilePadding: EdgeInsets.zero,
              title: const Text('Más opciones'),
              children: [
                TextField(
                  controller: _c['accionesRecomendadas'],
                  minLines: 2,
                  maxLines: 4,
                  decoration: _decoracion(
                    'Qué hacer si sale del rango (opcional)',
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _c['restriccionesUso'],
                  minLines: 2,
                  maxLines: 4,
                  decoration: _decoracion(
                    'Restricción de uso si es crítico (opcional)',
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          FilledButton(onPressed: _guardar, child: const Text('Guardar rango')),
          const SizedBox(height: 6),
          const Text(
            'El rango anterior queda en el historial y las tomas ya hechas conservan el rango con que se evaluaron.',
            textAlign: TextAlign.center,
            style: TextStyle(color: AppTheme.textMuted, fontSize: 12),
          ),
        ],
      ),
    );
  }
}

/// Franjas de un rango: rojo (crítico) · amarillo (fuera) · verde (bien).
class BarraRangoConfig extends StatelessWidget {
  const BarraRangoConfig({
    super.key,
    this.minimo,
    this.maximo,
    this.criticoMinimo,
    this.criticoMaximo,
    this.unidad = '',
  });

  final num? minimo;
  final num? maximo;
  final num? criticoMinimo;
  final num? criticoMaximo;
  final String unidad;

  /// Franjas (desde, hasta, color) en proporciones 0–1. Sin rango, nada.
  static List<(double, double, String)> franjas({
    num? minimo,
    num? maximo,
    num? criticoMinimo,
    num? criticoMaximo,
  }) {
    if (minimo == null && maximo == null) return const [];
    // Puntos en orden con un margen a cada lado.
    final puntos = [
      ?criticoMinimo,
      ?minimo,
      ?maximo,
      ?criticoMaximo,
    ].map((e) => e.toDouble()).toList();
    final lo = puntos.reduce((a, b) => a < b ? a : b);
    final hi = puntos.reduce((a, b) => a > b ? a : b);
    final ancho = (hi - lo).abs() < 1e-9 ? (hi.abs() * 0.5 + 1) : (hi - lo);
    final desde = lo - ancho * 0.25;
    final hasta = hi + ancho * 0.25;
    double pos(num x) => ((x - desde) / (hasta - desde)).clamp(0.0, 1.0);
    final out = <(double, double, String)>[];
    final pMin = minimo == null ? 0.0 : pos(minimo);
    final pMax = maximo == null ? 1.0 : pos(maximo);
    // Lado bajo.
    if (minimo != null) {
      if (criticoMinimo != null) {
        out.add((0, pos(criticoMinimo), 'ROJO'));
        out.add((pos(criticoMinimo), pMin, 'AMARILLO'));
      } else {
        out.add((0, pMin, 'AMARILLO'));
      }
    }
    out.add((pMin, pMax, 'VERDE'));
    if (maximo != null) {
      if (criticoMaximo != null) {
        out.add((pMax, pos(criticoMaximo), 'AMARILLO'));
        out.add((pos(criticoMaximo), 1, 'ROJO'));
      } else {
        out.add((pMax, 1, 'AMARILLO'));
      }
    }
    return out.where((f) => f.$2 > f.$1).toList();
  }

  String _n(num? v) => v == null ? '' : numeroVisible(v);

  @override
  Widget build(BuildContext context) {
    final f = franjas(
      minimo: minimo,
      maximo: maximo,
      criticoMinimo: criticoMinimo,
      criticoMaximo: criticoMaximo,
    );
    if (f.isEmpty) {
      return const Text(
        'Escribe el mínimo o el máximo para ver el rango.',
        style: TextStyle(color: AppTheme.textMuted),
      );
    }
    final u = unidad.isEmpty ? '' : ' $unidad';
    final texto = [
      if (criticoMinimo != null) 'crítico bajo ${_n(criticoMinimo)}',
      minimo != null && maximo != null
          ? 'bien de ${_n(minimo)} a ${_n(maximo)}$u'
          : minimo != null
          ? 'bien desde ${_n(minimo)}$u'
          : 'bien hasta ${_n(maximo)}$u',
      if (criticoMaximo != null) 'crítico alto ${_n(criticoMaximo)}',
    ].join(' · ');
    return Semantics(
      label: 'Rango: $texto',
      excludeSemantics: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(99),
            child: SizedBox(
              height: 12,
              child: LayoutBuilder(
                builder: (context, c) => Stack(
                  children: [
                    for (final (a, b, color) in f)
                      Positioned(
                        left: c.maxWidth * a,
                        width: c.maxWidth * (b - a),
                        top: 0,
                        bottom: 0,
                        child: ColoredBox(
                          color: colorSemaforo(color).withValues(alpha: 0.75),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 4),
          Text(texto, style: const TextStyle(fontSize: 12)),
        ],
      ),
    );
  }
}
