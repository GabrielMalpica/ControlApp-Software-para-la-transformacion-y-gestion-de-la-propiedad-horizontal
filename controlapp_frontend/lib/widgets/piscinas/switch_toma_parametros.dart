import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';

/// Interruptor "Requiere toma de parámetros" de preventivas y tareas. Solo
/// aparece cuando el lugar elegido es una piscina del conjunto (o una zona
/// con piscinas): al cerrar esas tareas se piden los parámetros de cada una.
/// Si quedó marcado en un lugar que ya no es piscina, avisa para quitarlo
/// (el servidor lo rechaza con `LUGAR_SIN_PISCINA`).
class SwitchTomaParametros extends StatefulWidget {
  const SwitchTomaParametros({
    super.key,
    required this.conjuntoId,
    required this.elementoId,
    required this.value,
    required this.onChanged,
    this.api,
  });

  final String? conjuntoId;
  final int? elementoId;
  final bool value;
  final ValueChanged<bool> onChanged;
  final PiscinasApi? api;

  /// Piscinas que cubre ese lugar: la del área o todas las de la zona.
  static List<PiscinaResumen> piscinasDelLugar(
    List<PiscinaResumen> piscinas,
    int? elementoId,
  ) {
    if (elementoId == null) return const [];
    return piscinas
        .where(
          (p) =>
              p.activo &&
              (p.elementoId == elementoId || p.zonaId == elementoId),
        )
        .toList();
  }

  @override
  State<SwitchTomaParametros> createState() => _SwitchTomaParametrosState();
}

class _SwitchTomaParametrosState extends State<SwitchTomaParametros> {
  // Una consulta por conjunto mientras la app está abierta: el formulario
  // cambia de lugar muchas veces sin volver a preguntar.
  static final Map<String, Future<List<PiscinaResumen>>> _cache = {};

  Future<List<PiscinaResumen>>? _piscinas;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  @override
  void didUpdateWidget(covariant SwitchTomaParametros oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.conjuntoId != widget.conjuntoId) _cargar();
  }

  void _cargar() {
    final nit = widget.conjuntoId?.trim() ?? '';
    if (nit.isEmpty) {
      _piscinas = null;
      return;
    }
    _piscinas = _cache.putIfAbsent(nit, () async {
      try {
        return await (widget.api ?? PiscinasApi()).listar(conjuntoId: nit);
      } catch (_) {
        // Sin permiso o sin señal: no se ofrece el interruptor.
        _cache.remove(nit);
        return const <PiscinaResumen>[];
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final futuro = _piscinas;
    if (futuro == null) return const SizedBox.shrink();
    return FutureBuilder<List<PiscinaResumen>>(
      future: futuro,
      builder: (context, snap) {
        if (!snap.hasData) return const SizedBox.shrink();
        final cubiertas = SwitchTomaParametros.piscinasDelLugar(
          snap.data!,
          widget.elementoId,
        );
        if (cubiertas.isEmpty) {
          if (!widget.value) return const SizedBox.shrink();
          return _contenedor(
            color: Colors.orange,
            child: SwitchListTile(
              value: true,
              onChanged: (v) => widget.onChanged(v),
              secondary: const Icon(Icons.warning_amber_rounded),
              title: const Text('Requiere toma de parámetros'),
              subtitle: const Text(
                'Este lugar no es una piscina. Desmárcalo o elige el lugar de la piscina.',
              ),
            ),
          );
        }
        final nombres = cubiertas.map((p) => p.nombre).join(', ');
        return _contenedor(
          color: Colors.blue,
          child: SwitchListTile(
            value: widget.value,
            onChanged: widget.onChanged,
            secondary: const Icon(Icons.water_drop_outlined),
            title: const Text('Requiere toma de parámetros'),
            subtitle: Text(
              widget.value
                  ? 'Al cerrar se piden los parámetros de: $nombres.'
                  : 'Márcalo si en esta actividad se miden los parámetros de $nombres.',
            ),
          ),
        );
      },
    );
  }

  /// El fondo va en un [Material] (no en un `Container` con color): así el
  /// `SwitchListTile` pinta su efecto al tocarlo y Flutter no lo reporta.
  Widget _contenedor({required MaterialColor color, required Widget child}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Material(
        color: color.withValues(alpha: 0.06),
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(color: color.withValues(alpha: 0.25)),
        ),
        child: child,
      ),
    );
  }
}
