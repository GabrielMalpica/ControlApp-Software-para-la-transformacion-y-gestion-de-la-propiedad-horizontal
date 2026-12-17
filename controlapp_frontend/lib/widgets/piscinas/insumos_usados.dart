import 'package:flutter/material.dart';

import 'package:flutter_application_1/model/inventario_item_model.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/utils/cronograma/cierre_utils.dart';

/// Químicos (o cualquier insumo de la bodega del conjunto) usados en una
/// actividad que se registra después. Guarda lo escrito y lo convierte a la
/// unidad del inventario, igual que el cierre del operario.
class InsumosUsadosCaptura {
  final List<_Fila> _filas = [];

  bool get vacia => _filas.isEmpty;

  static num _cantidad(_Fila f) =>
      num.tryParse(f.cantidad.text.trim().replaceAll(',', '.')) ?? 0;

  /// Primer error (null si está bien o no se agregó nada).
  String? error(List<InventarioItemResponse> inventario) {
    final vistos = <int>{};
    for (final f in _filas) {
      final id = f.insumoId;
      if (id == null || _cantidad(f) <= 0) {
        return 'Completa el químico y la cantidad, o quita la fila.';
      }
      if (!vistos.add(id)) {
        return 'Cada químico va una sola vez: suma las cantidades.';
      }
    }
    for (final uso in paraEnviar(inventario)) {
      for (final x in inventario) {
        if (x.insumoId == uso['insumoId'] && uso['cantidad']! > x.cantidad) {
          return 'No alcanza ${x.nombre}: hay ${etiquetaStock(x)}.';
        }
      }
    }
    return null;
  }

  List<Map<String, num>> paraEnviar(List<InventarioItemResponse> inventario) =>
      insumosParaCierre([
        for (final f in _filas)
          if (f.insumoId != null) InsumoUsadoEntrada(f.insumoId!, _cantidad(f)),
      ], inventario);

  void dispose() {
    for (final f in _filas) {
      f.cantidad.dispose();
    }
  }
}

class _Fila {
  int? insumoId;
  final cantidad = TextEditingController();
}

/// Lista editable de los químicos usados, con lo que hay en la bodega.
class InsumosUsadosEditor extends StatefulWidget {
  const InsumosUsadosEditor({
    super.key,
    required this.captura,
    required this.inventario,
    this.error,
    this.habilitado = true,
    this.onCambio,
  });

  final InsumosUsadosCaptura captura;
  final List<InventarioItemResponse> inventario;
  final String? error;
  final bool habilitado;
  final VoidCallback? onCambio;

  @override
  State<InsumosUsadosEditor> createState() => _InsumosUsadosEditorState();
}

class _InsumosUsadosEditorState extends State<InsumosUsadosEditor> {
  List<_Fila> get _filas => widget.captura._filas;

  void _cambiar(VoidCallback f) {
    setState(f);
    widget.onCambio?.call();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.inventario.isEmpty) {
      return const Text(
        'El inventario de este conjunto no tiene insumos para descontar.',
        style: TextStyle(color: AppTheme.textMuted),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final fila in _filas) _fila(fila),
        if (widget.error != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Text(
              widget.error!,
              style: const TextStyle(color: AppTheme.red),
            ),
          ),
        TextButton.icon(
          onPressed: widget.habilitado
              ? () => _cambiar(() => _filas.add(_Fila()))
              : null,
          icon: const Icon(Icons.add),
          label: Text(
            _filas.isEmpty ? 'Agregar químico usado' : 'Agregar otro',
          ),
        ),
      ],
    );
  }

  Widget _fila(_Fila fila) {
    InventarioItemResponse? item;
    for (final x in widget.inventario) {
      if (x.insumoId == fila.insumoId) item = x;
    }
    return Padding(
      key: ObjectKey(fila),
      padding: const EdgeInsets.only(bottom: 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            flex: 3,
            child: DropdownButtonFormField<int>(
              initialValue: fila.insumoId,
              isExpanded: true,
              decoration: _decoracion('Químico o insumo'),
              items: [
                for (final x in widget.inventario)
                  DropdownMenuItem(
                    value: x.insumoId,
                    child: Text(
                      '${x.nombre} (hay ${etiquetaStock(x)})',
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
              ],
              onChanged: widget.habilitado
                  ? (v) => _cambiar(() => fila.insumoId = v)
                  : null,
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            flex: 2,
            child: TextField(
              controller: fila.cantidad,
              enabled: widget.habilitado,
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              onChanged: (_) => widget.onCambio?.call(),
              decoration: _decoracion(
                item == null ? 'Cantidad' : 'Cantidad (${unidadEntrada(item)})',
              ),
            ),
          ),
          IconButton(
            tooltip: 'Quitar químico',
            onPressed: widget.habilitado
                ? () {
                    _cambiar(() => _filas.remove(fila));
                    // El campo sigue en pantalla hasta el próximo cuadro.
                    WidgetsBinding.instance.addPostFrameCallback(
                      (_) => fila.cantidad.dispose(),
                    );
                  }
                : null,
            icon: const Icon(Icons.delete_outline),
          ),
        ],
      ),
    );
  }

  InputDecoration _decoracion(String etiqueta) => InputDecoration(
    labelText: etiqueta,
    filled: true,
    fillColor: Colors.white,
    border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
  );
}
