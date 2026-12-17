import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/inventario_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/searchable_select_field.dart';

typedef _Ingreso = ({ConjuntoPiscinas conjunto, num cantidad, String? nota});

/// Registra la entrada de un químico al inventario de un conjunto: queda en
/// el kárdex con quién la hizo y la observación (factura, proveedor).
/// Devuelve true si se guardó.
Future<bool> ingresarQuimico(
  BuildContext context, {
  required int insumoId,
  required String producto,
  required String unidad,
  required List<ConjuntoPiscinas> conjuntos,
  String? conjuntoId,
}) async {
  if (conjuntos.isEmpty) {
    AppFeedback.showInfo(
      context,
      title: 'Sin conjuntos',
      message: 'No hay conjuntos para ingresar el producto.',
    );
    return false;
  }
  final ingreso = await showDialog<_Ingreso>(
    context: context,
    barrierDismissible: false,
    builder: (_) => _IngresoQuimicoDialog(
      producto: producto,
      unidad: unidad,
      conjuntos: conjuntos,
      conjuntoId: conjuntoId,
    ),
  );
  if (ingreso == null || !context.mounted) return false;
  final listo = await ejecutarAccion(
    context,
    () async {
      await InventarioApi().agregarStock(
        conjuntoNit: ingreso.conjunto.nit,
        insumoId: insumoId,
        cantidad: ingreso.cantidad,
        observacion: ingreso.nota,
      );
      return true;
    },
    exito:
        'Ingresaron ${numeroVisible(ingreso.cantidad)} $unidad a ${ingreso.conjunto.nombre}.',
  );
  return listo == true;
}

/// Es dueño de sus campos: los libera él mismo cuando termina de cerrarse.
class _IngresoQuimicoDialog extends StatefulWidget {
  const _IngresoQuimicoDialog({
    required this.producto,
    required this.unidad,
    required this.conjuntos,
    this.conjuntoId,
  });

  final String producto;
  final String unidad;
  final List<ConjuntoPiscinas> conjuntos;
  final String? conjuntoId;

  @override
  State<_IngresoQuimicoDialog> createState() => _IngresoQuimicoDialogState();
}

class _IngresoQuimicoDialogState extends State<_IngresoQuimicoDialog> {
  final _formKey = GlobalKey<FormState>();
  final _cantidad = TextEditingController();
  final _observacion = TextEditingController();
  late final List<ConjuntoPiscinas> _conjuntos;
  late String _conjuntoId;

  @override
  void initState() {
    super.initState();
    // Primero los que tienen piscina.
    _conjuntos = [...widget.conjuntos]
      ..sort((a, b) {
        final pa = a.sinPiscina ? 1 : 0;
        final pb = b.sinPiscina ? 1 : 0;
        return pa != pb ? pa - pb : a.nombre.compareTo(b.nombre);
      });
    _conjuntoId = _conjuntos.any((c) => c.nit == widget.conjuntoId)
        ? widget.conjuntoId!
        : _conjuntos.first.nit;
  }

  @override
  void dispose() {
    _cantidad.dispose();
    _observacion.dispose();
    super.dispose();
  }

  num? get _valor => num.tryParse(_cantidad.text.trim().replaceAll(',', '.'));

  void _ingresar() {
    if (!_formKey.currentState!.validate()) return;
    final nota = _observacion.text.trim();
    Navigator.pop<_Ingreso>(context, (
      conjunto: _conjuntos.firstWhere((c) => c.nit == _conjuntoId),
      cantidad: _valor!,
      nota: nota.isEmpty ? null : nota,
    ));
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text('Ingresar ${widget.producto}'),
      content: SizedBox(
        width: 440,
        child: Form(
          key: _formKey,
          child: ListView(
            shrinkWrap: true,
            children: [
              const Text(
                'Registra lo que llegó al conjunto. Queda como entrada en su inventario.',
                style: TextStyle(color: AppTheme.textMuted),
              ),
              const SizedBox(height: 12),
              SearchableSelectField<String>(
                label: 'Conjunto',
                value: _conjuntoId,
                options: [
                  for (final c in _conjuntos)
                    SearchableSelectOption(
                      value: c.nit,
                      label: c.nombre,
                      subtitle: c.sinPiscina
                          ? 'Sin piscina registrada'
                          : cuantos(
                              c.piscinas.where((x) => x.activo).length,
                              'piscina',
                              'piscinas',
                            ),
                    ),
                ],
                onChanged: (v) {
                  if (v != null) setState(() => _conjuntoId = v);
                },
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _cantidad,
                autofocus: true,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: InputDecoration(
                  labelText: 'Cantidad que entra (${widget.unidad})',
                  border: const OutlineInputBorder(),
                ),
                validator: (_) => _valor == null || _valor! <= 0
                    ? 'Ingresa un número mayor a 0'
                    : null,
              ),
              const SizedBox(height: 12),
              TextFormField(
                controller: _observacion,
                maxLength: 500,
                decoration: const InputDecoration(
                  labelText: 'Observación (opcional)',
                  helperText:
                      'Factura, remisión o proveedor. Queda en el kárdex.',
                  border: OutlineInputBorder(),
                  counterText: '',
                ),
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancelar'),
        ),
        FilledButton.icon(
          onPressed: _ingresar,
          icon: const Icon(Icons.move_to_inbox_outlined),
          label: const Text('Ingresar'),
        ),
      ],
    );
  }
}
