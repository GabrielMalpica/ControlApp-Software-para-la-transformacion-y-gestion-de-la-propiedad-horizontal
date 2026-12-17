import 'package:flutter/material.dart';

import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';

/// Elige el lugar del conjunto donde está la piscina: primero las
/// sugerencias ("parece piscina"), luego el árbol ubicación → zona → área, o
/// un área nueva por nombres. Un lugar que ya es otra piscina no se puede
/// elegir (cada estanque es un lugar aparte).
class SelectorLugarPiscina extends StatefulWidget {
  const SelectorLugarPiscina({
    super.key,
    required this.lugares,
    required this.elegido,
    required this.onCambio,
    this.piscinaActualId,
  });

  final LugaresConjunto lugares;
  final LugarElegido? elegido;
  final ValueChanged<LugarElegido?> onCambio;

  /// Al mover una piscina: su lugar actual sí se puede ver como elegido.
  final int? piscinaActualId;

  @override
  State<SelectorLugarPiscina> createState() => _SelectorLugarPiscinaState();
}

class _SelectorLugarPiscinaState extends State<SelectorLugarPiscina> {
  late bool _nueva = widget.elegido?.esNuevo ?? false;
  late final _ubicacion = TextEditingController(
    text: widget.elegido?.ubicacion ?? _ubicacionSugerida,
  );
  late final _zona = TextEditingController(text: widget.elegido?.zona ?? '');
  late final _area = TextEditingController(text: widget.elegido?.area ?? '');

  String get _ubicacionSugerida => widget.lugares.ubicaciones.isEmpty
      ? 'Zonas comunes'
      : widget.lugares.ubicaciones.first.nombre;

  @override
  void dispose() {
    _ubicacion.dispose();
    _zona.dispose();
    _area.dispose();
    super.dispose();
  }

  void _avisarNueva() {
    final u = _ubicacion.text.trim();
    final z = _zona.text.trim();
    widget.onCambio(
      u.isEmpty || z.isEmpty
          ? null
          : LugarElegido.nuevo(
              ubicacion: u,
              zona: z,
              area: _area.text.trim().isEmpty ? null : _area.text.trim(),
            ),
    );
  }

  void _elegir(int id) {
    final ruta = widget.lugares.rutaDe(id) ?? '';
    widget.onCambio(LugarElegido.existente(id, ruta));
  }

  bool _ocupado(LugarNodo n) =>
      n.piscinaId != null && n.piscinaId != widget.piscinaActualId;

  @override
  Widget build(BuildContext context) {
    final l = widget.lugares;
    final sugerencias = l.sugerencias;
    final elegidoId = widget.elegido?.elementoId;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SegmentedButton<bool>(
          segments: const [
            ButtonSegment(
              value: false,
              icon: Icon(Icons.place_outlined),
              label: Text('Un lugar que ya existe'),
            ),
            ButtonSegment(
              value: true,
              icon: Icon(Icons.add_location_alt_outlined),
              label: Text('Crear área nueva'),
            ),
          ],
          selected: {_nueva},
          onSelectionChanged: (v) {
            setState(() => _nueva = v.first);
            if (_nueva) {
              _avisarNueva();
            } else {
              widget.onCambio(null);
            }
          },
        ),
        const SizedBox(height: 12),
        if (_nueva) ...[
          const Text(
            'Se crea en el conjunto como cualquier lugar (lo verán también las tareas). Si la ubicación o la zona ya existen, se usan.',
            style: TextStyle(color: AppTheme.textMuted),
          ),
          const SizedBox(height: 10),
          Autocomplete<String>(
            initialValue: TextEditingValue(text: _ubicacion.text),
            optionsBuilder: (v) => l.ubicaciones
                .map((u) => u.nombre)
                .where(
                  (n) => n.toLowerCase().contains(v.text.toLowerCase().trim()),
                ),
            onSelected: (v) {
              _ubicacion.text = v;
              _avisarNueva();
            },
            fieldViewBuilder: (context, controller, foco, alEnviar) =>
                TextField(
                  controller: controller,
                  focusNode: foco,
                  decoration: _decoracion('Ubicación (ej. Zonas comunes)'),
                  onChanged: (v) {
                    _ubicacion.text = v;
                    _avisarNueva();
                  },
                ),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _zona,
            decoration: _decoracion('Zona (ej. Zona húmeda)'),
            onChanged: (_) => _avisarNueva(),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _area,
            decoration: _decoracion('Área (ej. Piscina adultos) — opcional'),
            onChanged: (_) => _avisarNueva(),
          ),
        ] else ...[
          if (sugerencias.isNotEmpty) ...[
            const Text(
              'Sugeridos (parecen piscina)',
              style: TextStyle(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final s in sugerencias)
                  ChoiceChip(
                    avatar: const Icon(Icons.pool, size: 18),
                    label: Text(
                      s.zona == null
                          ? '${s.ubicacion.nombre} / ${s.lugar.nombre}'
                          : '${s.zona!.nombre} / ${s.lugar.nombre}',
                    ),
                    selected: elegidoId == s.lugar.id,
                    onSelected: (_) => _elegir(s.lugar.id),
                  ),
              ],
            ),
            const SizedBox(height: 14),
          ],
          if (l.ubicaciones.isEmpty)
            const Text(
              'El conjunto todavía no tiene lugares. Crea el área nueva.',
              style: TextStyle(color: AppTheme.textMuted),
            ),
          for (final u in l.ubicaciones)
            Container(
              margin: const EdgeInsets.only(bottom: 8),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: Colors.grey.shade300),
              ),
              child: Material(
                type: MaterialType.transparency,
                child: ExpansionTile(
                  shape: const Border(),
                  initiallyExpanded:
                      l.ubicaciones.length == 1 ||
                      u.zonas.any(
                        (z) =>
                            z.id == elegidoId ||
                            z.areas.any((a) => a.id == elegidoId),
                      ),
                  leading: const Icon(Icons.map_outlined),
                  title: Text(
                    u.nombre,
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  childrenPadding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
                  children: [
                    for (final z in u.zonas) ...[
                      _filaLugar(z, nivel: 0, elegidoId: elegidoId),
                      for (final a in z.areas)
                        _filaLugar(a, nivel: 1, elegidoId: elegidoId),
                    ],
                  ],
                ),
              ),
            ),
        ],
      ],
    );
  }

  Widget _filaLugar(LugarNodo n, {required int nivel, int? elegidoId}) {
    final ocupado = _ocupado(n);
    return Padding(
      padding: EdgeInsets.only(left: nivel * 20.0),
      child: RadioGroup<int>(
        groupValue: elegidoId,
        onChanged: (v) {
          if (v != null && !ocupado) _elegir(v);
        },
        child: RadioListTile<int>(
          dense: true,
          contentPadding: EdgeInsets.zero,
          value: n.id,
          enabled: !ocupado,
          title: Text(n.nombre),
          subtitle: ocupado
              ? Text('Ya es la piscina "${n.piscinaNombre}"')
              : n.preventivas > 0
              ? Text(
                  cuantos(
                    n.preventivas,
                    'actividad preventiva',
                    'actividades preventivas',
                  ),
                )
              : null,
          secondary: n.pareceEstanque
              ? const PildoraToma(
                  texto: 'Parece piscina',
                  color: Color(0xFF0C4A6E),
                )
              : null,
        ),
      ),
    );
  }
}

InputDecoration _decoracion(String etiqueta) => InputDecoration(
  labelText: etiqueta,
  filled: true,
  fillColor: Colors.white,
  border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
);
