import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/comercial_api.dart';
import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/model/comercial_models.dart';
import 'package:flutter_application_1/pages/comercial/clientes_comerciales_page.dart';
import 'package:flutter_application_1/pages/comercial/cotizacion_detalle_page.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/searchable_select_field.dart';

/// Crear o editar el borrador de una cotización. Los totales que se ven son
/// una vista previa con las mismas reglas del servidor; el servidor recalcula.
class CotizacionFormPage extends StatefulWidget {
  const CotizacionFormPage({super.key, this.cotizacion, this.solicitud});

  /// Detalle de una cotización para editar su borrador.
  final Map<String, dynamic>? cotizacion;

  /// Solicitud de cotización de la que nace (opcional).
  final Map<String, dynamic>? solicitud;

  @override
  State<CotizacionFormPage> createState() => _CotizacionFormPageState();
}

class _CotizacionFormPageState extends State<CotizacionFormPage> {
  final ComercialApi _api = ComercialApi();
  final Map<String, TextEditingController> _c = {
    for (final k in [
      'titulo',
      'objeto',
      'alcance',
      'condiciones',
      'inclusiones',
      'exclusiones',
      'formaPago',
      'tiempoEjecucion',
      'garantia',
      'observaciones',
      'vigenciaDias',
    ])
      k: TextEditingController(),
  };
  List<LineaNegocio> _lineas = const [];
  List<TratamientoTributario> _tratamientos = const [];
  List<ClienteVista> _clientes = const [];
  List<Map<String, dynamic>> _conceptos = const [];
  String? _lineaCodigo;
  String? _clienteClave;
  List<ItemEdicion> _items = [ItemEdicion()];
  List<Map<String, dynamic>> _costos = [];
  bool _cargando = true;
  bool _guardando = false;
  String? _error;

  bool get _edicion => widget.cotizacion != null;
  bool get _verCostos =>
      PermissionService.instance.can('cotizaciones.costos_ver');

  @override
  void initState() {
    super.initState();
    final c = widget.cotizacion;
    if (c != null) {
      final actual = mapa(c['actual']);
      for (final k in _c.keys) {
        _c[k]!.text = '${actual[k] ?? ''}';
      }
      _lineaCodigo = '${mapa(c['linea'])['codigo']}';
      final cliente = mapa(c['cliente']);
      _clienteClave = 'c${cliente['id']}';
      _items = listaMapas(actual['items'])
          .map(
            (i) => ItemEdicion(
              conceptoId: (i['conceptoId'] as num?)?.toInt(),
              descripcion: '${i['descripcion']}',
              unidad: '${i['unidad']}',
              cantidad: '${i['cantidad']}',
              precioUnitario: '${i['precioUnitario']}',
              descuento: '${i['descuento']}',
              tratamientoId: (i['tratamientoId'] as num?)?.toInt(),
            ),
          )
          .toList();
      _costos = listaMapas(actual['costos']);
    }
    final s = widget.solicitud;
    if (s != null) {
      _c['titulo']!.text = '${s['descripcion']}'.split('\n').first;
      _c['alcance']!.text = '${s['descripcion']}';
      _clienteClave = 'c${mapa(s['cliente'])['id']}';
      _lineaCodigo = s['lineaCodigo'] as String?;
    }
    _cargar();
  }

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final r = await Future.wait<dynamic>([
        _api.lineas(),
        _api.tratamientos(),
        _api.clientes(),
        _api.conceptos(),
      ]);
      if (!mounted) return;
      setState(() {
        _lineas = (r[0] as List<LineaNegocio>).where((l) => l.activo).toList();
        _tratamientos = (r[1] as List<TratamientoTributario>)
            .where((t) => t.activo)
            .toList();
        _clientes = r[2] as List<ClienteVista>;
        _conceptos = r[3] as List<Map<String, dynamic>>;
        _lineaCodigo ??= _lineas.isEmpty ? null : _lineas.first.codigo;
      });
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<int?> _resolverClienteId() async {
    final cliente = _clientes
        .where((c) => c.clave == _clienteClave)
        .firstOrNull;
    if (cliente == null) return null;
    if (cliente.id != null) return cliente.id;
    final ficha = await _api.clienteDesdeConjunto(cliente.conjuntoId!);
    return ficha.id;
  }

  Future<void> _guardar() async {
    if (_c['titulo']!.text.trim().length < 3) {
      AppFeedback.showError(
        context,
        message: 'Escriba el título del servicio.',
      );
      return;
    }
    if (_items.isEmpty ||
        _items.any(
          (i) =>
              i.descripcion.trim().isEmpty ||
              i.tratamientoId == null ||
              i.cantidadNum <= 0,
        )) {
      AppFeedback.showError(
        context,
        message:
            'Cada concepto necesita descripción, cantidad mayor que cero y tratamiento tributario.',
      );
      return;
    }
    setState(() => _guardando = true);
    try {
      final contenido = <String, dynamic>{
        for (final k in [
          'titulo',
          'objeto',
          'alcance',
          'condiciones',
          'inclusiones',
          'exclusiones',
          'formaPago',
          'tiempoEjecucion',
          'garantia',
          'observaciones',
        ])
          k: _c[k]!.text.trim().isEmpty ? null : _c[k]!.text.trim(),
        if (int.tryParse(_c['vigenciaDias']!.text.trim()) != null)
          'vigenciaDias': int.parse(_c['vigenciaDias']!.text.trim()),
        'items': _items.map((i) => i.toJson()).toList(),
        if (_verCostos) 'costos': _costos,
      };
      Map<String, dynamic> resultado;
      if (_edicion) {
        resultado = await _api.editarCotizacion(
          (widget.cotizacion!['id'] as num).toInt(),
          {...contenido, 'version': widget.cotizacion!['version']},
        );
      } else {
        final clienteId = await _resolverClienteId();
        if (clienteId == null) throw Exception('Elija el cliente.');
        resultado = await _api.crearCotizacion({
          ...contenido,
          'lineaCodigo': _lineaCodigo,
          'clienteId': clienteId,
          if (widget.solicitud != null) 'solicitudId': widget.solicitud!['id'],
        });
      }
      if (!mounted) return;
      final id = (resultado['id'] as num).toInt();
      if (_edicion) {
        Navigator.pop(context, true);
      } else {
        Navigator.pushReplacement(
          context,
          MaterialPageRoute(
            builder: (_) => CotizacionDetallePage(cotizacionId: id),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        AppFeedback.showError(context, message: AppError.messageOf(e));
      }
    } finally {
      if (mounted) setState(() => _guardando = false);
    }
  }

  Widget _texto(String clave, String etiqueta, {int lineas = 1}) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: TextField(
      controller: _c[clave],
      minLines: lineas,
      maxLines: lineas == 1 ? 1 : lineas + 4,
      decoration: InputDecoration(labelText: etiqueta),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final porId = {for (final t in _tratamientos) t.id: t};
    final totales = calcularTotalesEstimados(_items, porId);
    return Scaffold(
      appBar: AppBar(
        title: Text(
          _edicion
              ? 'Editar ${widget.cotizacion!['codigo']}'
              : 'Nueva cotización',
        ),
      ),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (_tratamientos.isEmpty)
              const Card(
                color: Color(0xFFFFF8DB),
                child: Padding(
                  padding: EdgeInsets.all(12),
                  child: Text(
                    'No hay tratamientos tributarios. Pida a quien configura lo comercial que cree y valide con contabilidad los de AIU e IVA.',
                  ),
                ),
              ),
            if (!_edicion) ...[
              DropdownButtonFormField<String>(
                initialValue: _lineaCodigo,
                decoration: const InputDecoration(
                  labelText: 'Línea de negocio',
                ),
                items: _lineas
                    .map(
                      (l) => DropdownMenuItem(
                        value: l.codigo,
                        child: Text('${l.codigo} · ${l.nombre}'),
                      ),
                    )
                    .toList(),
                onChanged: (v) => setState(() => _lineaCodigo = v),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: SearchableSelectField<String>(
                      label: 'Cliente',
                      value: _clienteClave,
                      options: _clientes
                          .map(
                            (c) => SearchableSelectOption(
                              value: c.clave,
                              label: c.nombre,
                              subtitle:
                                  '${etiquetaEstado(c.estado)}${c.documento == null ? '' : ' · ${c.documento}'}',
                            ),
                          )
                          .toList(),
                      onChanged: (v) => setState(() => _clienteClave = v),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Nuevo prospecto o cliente',
                    icon: const Icon(Icons.person_add_alt),
                    onPressed: () async {
                      final nuevo = await mostrarFormularioCliente(context);
                      if (nuevo == null) return;
                      await _cargar();
                      setState(() => _clienteClave = nuevo.clave);
                    },
                  ),
                ],
              ),
              const SizedBox(height: 10),
            ],
            _texto('titulo', 'Título del servicio'),
            _texto('objeto', 'Objeto', lineas: 2),
            _texto('alcance', 'Alcance', lineas: 3),
            const Text(
              'Conceptos',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
            ),
            for (final (i, item) in _items.indexed) _itemEditor(i, item),
            TextButton.icon(
              onPressed: () => setState(
                () => _items.add(
                  ItemEdicion(tratamientoId: _items.lastOrNull?.tratamientoId),
                ),
              ),
              icon: const Icon(Icons.add),
              label: const Text('Agregar concepto'),
            ),
            Card(
              color: const Color(0xFFEDF6EF),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _filaTotal('Subtotal', totales.subtotal),
                    if (totales.descuentos > 0)
                      _filaTotal('Descuentos', -totales.descuentos),
                    _filaTotal('AIU', totales.aiu),
                    _filaTotal('IVA', totales.iva),
                    const Divider(),
                    _filaTotal(
                      'TOTAL (vista previa)',
                      totales.total,
                      grande: true,
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 10),
            _texto('condiciones', 'Condiciones comerciales', lineas: 2),
            _texto('inclusiones', 'Incluye', lineas: 2),
            _texto('exclusiones', 'No incluye', lineas: 2),
            _texto('formaPago', 'Forma de pago (si aplica)'),
            _texto('tiempoEjecucion', 'Tiempo estimado de ejecución'),
            _texto('garantia', 'Garantía (si aplica)'),
            _texto('observaciones', 'Observaciones', lineas: 2),
            _texto('vigenciaDias', 'Vigencia en días (vacío = la de la línea)'),
            if (_verCostos) _costosEditor(),
            const SizedBox(height: 12),
            FilledButton.icon(
              onPressed: _guardando ? null : _guardar,
              icon: const Icon(Icons.save),
              label: Text(_guardando ? 'Guardando…' : 'Guardar borrador'),
            ),
            const SizedBox(height: 24),
          ],
        ),
      ),
    );
  }

  Widget _filaTotal(String etiqueta, int valor, {bool grande = false}) =>
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: Row(
          children: [
            Expanded(
              child: Text(
                etiqueta,
                style: TextStyle(
                  fontWeight: grande ? FontWeight.w800 : FontWeight.w500,
                ),
              ),
            ),
            Text(
              formatoPesos(valor),
              style: TextStyle(
                fontWeight: FontWeight.w800,
                fontSize: grande ? 18 : 14,
              ),
            ),
          ],
        ),
      );

  Widget _itemEditor(int indice, ItemEdicion item) {
    return Card(
      key: ObjectKey(item),
      child: Padding(
        padding: const EdgeInsets.all(10),
        child: Column(
          children: [
            if (_conceptos.isNotEmpty)
              SearchableSelectField<int>(
                label: 'Del catálogo (opcional)',
                value: item.conceptoId,
                options: _conceptos
                    .map(
                      (c) => SearchableSelectOption(
                        value: (c['id'] as num).toInt(),
                        label: '${c['nombre']}',
                        subtitle:
                            '${c['unidad']} · ${formatoPesos(c['precioReferencia'])}',
                      ),
                    )
                    .toList(),
                onChanged: (v) {
                  final c = _conceptos
                      .where((x) => (x['id'] as num).toInt() == v)
                      .firstOrNull;
                  setState(() {
                    item.conceptoId = v;
                    if (c != null) {
                      item.descripcion = '${c['nombre']}';
                      item.unidad = '${c['unidad']}';
                      item.precioUnitario = '${c['precioReferencia']}';
                      if (c['tratamientoId'] != null) {
                        item.tratamientoId = (c['tratamientoId'] as num)
                            .toInt();
                      }
                    }
                  });
                },
              ),
            TextFormField(
              key: ValueKey('desc-${item.hashCode}-${item.conceptoId}'),
              initialValue: item.descripcion,
              decoration: const InputDecoration(labelText: 'Descripción'),
              onChanged: (v) => item.descripcion = v,
            ),
            Row(
              children: [
                Expanded(
                  child: TextFormField(
                    initialValue: item.cantidad,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    decoration: const InputDecoration(labelText: 'Cant.'),
                    onChanged: (v) => setState(() => item.cantidad = v),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: TextFormField(
                    key: ValueKey('uni-${item.hashCode}-${item.conceptoId}'),
                    initialValue: item.unidad,
                    decoration: const InputDecoration(labelText: 'Unidad'),
                    onChanged: (v) => item.unidad = v,
                  ),
                ),
              ],
            ),
            Row(
              children: [
                Expanded(
                  flex: 2,
                  child: TextFormField(
                    key: ValueKey('precio-${item.hashCode}-${item.conceptoId}'),
                    initialValue: item.precioUnitario,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    decoration: const InputDecoration(
                      labelText: 'Valor unitario',
                    ),
                    onChanged: (v) => setState(() => item.precioUnitario = v),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: TextFormField(
                    initialValue: item.descuento,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(
                      labelText: 'Descuento \$',
                    ),
                    onChanged: (v) => setState(() => item.descuento = v),
                  ),
                ),
              ],
            ),
            Row(
              children: [
                Expanded(
                  child: DropdownButtonFormField<int>(
                    initialValue:
                        _tratamientos.any((t) => t.id == item.tratamientoId)
                        ? item.tratamientoId
                        : null,
                    isExpanded: true,
                    decoration: const InputDecoration(
                      labelText: 'Tratamiento tributario',
                    ),
                    items: _tratamientos
                        .map(
                          (t) => DropdownMenuItem(
                            value: t.id,
                            child: Text(
                              '${t.nombre}${t.validado ? '' : ' (sin validar)'}',
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        )
                        .toList(),
                    onChanged: (v) => setState(() => item.tratamientoId = v),
                  ),
                ),
                IconButton(
                  tooltip: 'Quitar concepto',
                  onPressed: _items.length == 1
                      ? null
                      : () => setState(() => _items.removeAt(indice)),
                  icon: const Icon(Icons.delete_outline),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _costosEditor() {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Costos internos (no salen en el documento del cliente)',
              style: TextStyle(fontWeight: FontWeight.w800),
            ),
            for (final (i, c) in _costos.indexed)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(
                  '${etiquetaEstado('${c['categoria']}')}: ${c['descripcion']}',
                ),
                subtitle: Text(
                  '${c['cantidad']} × ${formatoPesos(c['costoUnitario'])}',
                ),
                trailing: IconButton(
                  onPressed: () => setState(() => _costos.removeAt(i)),
                  icon: const Icon(Icons.delete_outline),
                ),
              ),
            TextButton.icon(
              onPressed: () async {
                final descripcion = TextEditingController();
                final cantidad = TextEditingController(text: '1');
                final costo = TextEditingController();
                String categoria = 'MANO_OBRA';
                final ok = await showDialog<bool>(
                  context: context,
                  builder: (ctx) => StatefulBuilder(
                    builder: (ctx, set) => AlertDialog(
                      title: const Text('Costo interno'),
                      content: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          DropdownButtonFormField<String>(
                            initialValue: categoria,
                            items:
                                const [
                                      'MANO_OBRA',
                                      'MATERIALES',
                                      'HERRAMIENTAS',
                                      'EQUIPOS',
                                      'TRANSPORTE',
                                      'PROVEEDORES',
                                      'SUBCONTRATISTAS',
                                      'OTROS_DIRECTOS',
                                      'INDIRECTOS',
                                    ]
                                    .map(
                                      (c) => DropdownMenuItem(
                                        value: c,
                                        child: Text(etiquetaEstado(c)),
                                      ),
                                    )
                                    .toList(),
                            onChanged: (v) =>
                                set(() => categoria = v ?? categoria),
                          ),
                          TextField(
                            controller: descripcion,
                            decoration: const InputDecoration(
                              labelText: 'Descripción',
                            ),
                          ),
                          TextField(
                            controller: cantidad,
                            keyboardType: TextInputType.number,
                            decoration: const InputDecoration(
                              labelText: 'Cantidad',
                            ),
                          ),
                          TextField(
                            controller: costo,
                            keyboardType: TextInputType.number,
                            decoration: const InputDecoration(
                              labelText: 'Costo unitario',
                            ),
                          ),
                        ],
                      ),
                      actions: [
                        TextButton(
                          onPressed: () => Navigator.pop(ctx, false),
                          child: const Text('Cancelar'),
                        ),
                        FilledButton(
                          onPressed: () => Navigator.pop(ctx, true),
                          child: const Text('Agregar'),
                        ),
                      ],
                    ),
                  ),
                );
                if (ok == true && descripcion.text.trim().isNotEmpty) {
                  setState(
                    () => _costos.add({
                      'categoria': categoria,
                      'descripcion': descripcion.text.trim(),
                      'cantidad':
                          num.tryParse(cantidad.text.replaceAll(',', '.')) ?? 1,
                      'costoUnitario':
                          num.tryParse(costo.text.replaceAll(',', '.')) ?? 0,
                    }),
                  );
                }
                descripcion.dispose();
                cantidad.dispose();
                costo.dispose();
              },
              icon: const Icon(Icons.add),
              label: const Text('Agregar costo'),
            ),
          ],
        ),
      ),
    );
  }
}
