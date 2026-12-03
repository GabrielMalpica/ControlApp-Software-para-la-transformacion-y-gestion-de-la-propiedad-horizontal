import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/comercial_api.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Costo unitario de los insumos del catálogo (permiso
/// `cotizaciones.costos_ver`). Se usa en el costo de los químicos de cada
/// piscina (informe interno), el faltante de "Necesidades de químicos" y el
/// costo de los materiales de las órdenes de servicio. Nunca sale en
/// documentos del cliente ni en los listados de inventario.
class CostosInsumosPage extends StatefulWidget {
  const CostosInsumosPage({super.key, this.soloQuimicos = false});

  /// Abre filtrado a los productos químicos de piscina.
  final bool soloQuimicos;

  @override
  State<CostosInsumosPage> createState() => _CostosInsumosPageState();
}

class _CostosInsumosPageState extends State<CostosInsumosPage> {
  final ComercialApi _api = ComercialApi();
  final TextEditingController _buscar = TextEditingController();
  List<Map<String, dynamic>> _insumos = const [];
  late bool _soloQuimicos = widget.soloQuimicos;
  bool _soloSinCosto = false;
  bool _cargando = true;
  String? _error;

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
      final lista = await _api.costosInsumos();
      if (mounted) setState(() => _insumos = lista);
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  List<Map<String, dynamic>> get _visibles {
    final texto = _buscar.text.trim().toLowerCase();
    return _insumos.where((i) {
      if (_soloQuimicos && i['esQuimicoPiscina'] != true) return false;
      if (_soloSinCosto && i['costoUnitario'] != null) return false;
      return texto.isEmpty || '${i['nombre']}'.toLowerCase().contains(texto);
    }).toList();
  }

  Future<void> _editar(Map<String, dynamic> insumo) async {
    final valor = TextEditingController(
      text: insumo['costoUnitario'] == null
          ? ''
          : '${num.tryParse('${insumo['costoUnitario']}')?.round() ?? ''}',
    );
    final nota = TextEditingController(text: '${insumo['nota'] ?? ''}');
    String? error;
    final accion = await showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: Text('Costo de ${insumo['nombre']}'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: valor,
                autofocus: true,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: InputDecoration(
                  labelText: 'Costo por ${insumo['unidad']} (pesos)',
                  prefixText: r'$ ',
                  errorText: error,
                ),
              ),
              TextField(
                controller: nota,
                decoration: const InputDecoration(
                  labelText: 'Soporte (proveedor, factura, fecha)',
                ),
              ),
            ],
          ),
          actions: [
            if (insumo['costoUnitario'] != null)
              TextButton(
                onPressed: () => Navigator.pop(ctx, 'quitar'),
                child: const Text('Quitar costo'),
              ),
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: () {
                final limpio = valor.text
                    .trim()
                    .replaceAll('.', '')
                    .replaceAll(',', '.');
                final n = num.tryParse(limpio);
                if (n == null || n < 0) {
                  set(() => error = 'Escriba un valor en pesos (0 o más).');
                  return;
                }
                Navigator.pop(ctx, 'guardar');
              },
              child: const Text('Guardar'),
            ),
          ],
        ),
      ),
    );
    final costo = num.tryParse(
      valor.text.trim().replaceAll('.', '').replaceAll(',', '.'),
    );
    final textoNota = nota.text.trim().isEmpty ? null : nota.text.trim();
    valor.dispose();
    nota.dispose();
    if (accion == null || !mounted) return;
    try {
      await _api.fijarCostoInsumo(
        (insumo['id'] as num).toInt(),
        costoUnitario: accion == 'quitar' ? null : costo,
        nota: textoNota,
      );
      if (!mounted) return;
      AppFeedback.showInfo(
        context,
        title: 'Listo',
        message: accion == 'quitar' ? 'Costo quitado.' : 'Costo guardado.',
      );
      await _cargar();
    } catch (e) {
      if (mounted) {
        AppFeedback.showError(context, message: AppError.messageOf(e));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final visibles = _visibles;
    final sinCosto = _insumos.where((i) => i['costoUnitario'] == null).length;
    return Scaffold(
      appBar: AppBar(title: const Text('Costos de insumos')),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: RefreshIndicator(
          onRefresh: _cargar,
          child: ListView(
            padding: const EdgeInsets.all(12),
            children: [
              const Text(
                'Costo interno por unidad de cada insumo del catálogo. Se usa para el costo de químicos por piscina, '
                'el faltante de químicos y los materiales de las órdenes. No lo ven los clientes ni los operarios.',
                style: TextStyle(fontSize: 12),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _buscar,
                decoration: const InputDecoration(
                  prefixIcon: Icon(Icons.search),
                  hintText: 'Buscar insumo',
                ),
                onChanged: (_) => setState(() {}),
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 8,
                children: [
                  FilterChip(
                    label: const Text('Solo químicos de piscina'),
                    selected: _soloQuimicos,
                    onSelected: (v) => setState(() => _soloQuimicos = v),
                  ),
                  FilterChip(
                    label: Text('Sin costo ($sinCosto)'),
                    selected: _soloSinCosto,
                    onSelected: (v) => setState(() => _soloSinCosto = v),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              if (visibles.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(24),
                  child: Text(
                    'No hay insumos con ese filtro.',
                    textAlign: TextAlign.center,
                  ),
                ),
              for (final i in visibles)
                Card(
                  child: ListTile(
                    title: Text('${i['nombre']}'),
                    subtitle: Text(
                      i['costoUnitario'] == null
                          ? 'Sin costo registrado · ${i['unidad']}'
                          : '${formatoPesos(i['costoUnitario'])} por ${i['unidad']}'
                                '${i['actualizadoEn'] == null ? '' : ' · ${formatoFecha(i['actualizadoEn'])}'}'
                                '${i['actualizadoPor'] == null ? '' : ' · ${i['actualizadoPor']}'}'
                                '${i['nota'] == null ? '' : '\n${i['nota']}'}',
                    ),
                    isThreeLine: i['nota'] != null,
                    trailing: const Icon(Icons.edit_outlined),
                    onTap: () => _editar(i),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
