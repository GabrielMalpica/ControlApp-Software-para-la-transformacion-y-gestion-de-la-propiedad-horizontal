import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/comercial_api.dart';
import 'package:flutter_application_1/model/comercial_models.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Configuración comercial (permiso `comercial.configurar`): líneas de
/// negocio, tratamientos tributarios (AIU/IVA) y catálogo de conceptos.
/// Los tratamientos los define y valida quien lleva la contabilidad: la app no
/// trae tarifas ni reglas tributarias propias.
class ConfiguracionComercialPage extends StatefulWidget {
  const ConfiguracionComercialPage({super.key});

  @override
  State<ConfiguracionComercialPage> createState() =>
      _ConfiguracionComercialPageState();
}

class _ConfiguracionComercialPageState
    extends State<ConfiguracionComercialPage> {
  final ComercialApi _api = ComercialApi();
  List<LineaNegocio> _lineas = const [];
  List<TratamientoTributario> _tratamientos = const [];
  List<Map<String, dynamic>> _conceptos = const [];
  bool _cargando = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _cargar();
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
        _api.conceptos(),
      ]);
      if (!mounted) return;
      setState(() {
        _lineas = r[0] as List<LineaNegocio>;
        _tratamientos = r[1] as List<TratamientoTributario>;
        _conceptos = r[2] as List<Map<String, dynamic>>;
      });
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _accion(Future<void> Function() accion, String exito) async {
    final ok = await ejecutarAccion(context, () async {
      await accion();
      return true;
    }, exito: exito);
    if (ok == true && mounted) await _cargar();
  }

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 3,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Configuración comercial'),
          bottom: const TabBar(
            labelColor: Colors.white,
            unselectedLabelColor: Colors.white70,
            indicatorColor: Colors.white,
            isScrollable: true,
            tabs: [
              Tab(text: 'Líneas'),
              Tab(text: 'Tratamientos tributarios'),
              Tab(text: 'Catálogo'),
            ],
          ),
        ),
        body: CargaModulo(
          cargando: _cargando,
          error: _error,
          onReintentar: _cargar,
          child: TabBarView(
            children: [_vistaLineas(), _vistaTratamientos(), _vistaConceptos()],
          ),
        ),
      ),
    );
  }

  Widget _vistaLineas() {
    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        for (final l in _lineas)
          Card(
            child: ListTile(
              title: Text('${l.codigo} · ${l.nombre}'),
              subtitle: Text(
                'Vigencia ${l.vigenciaDias} días${l.requiereAutorizacionInterna ? ' · exige autorización interna' : ''}${l.activo ? '' : ' · inactiva'}',
              ),
              trailing: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  IconButton(
                    tooltip: 'Subir logo',
                    icon: const Icon(Icons.image_outlined),
                    onPressed: () async {
                      final archivos = await elegirArchivos(varios: false);
                      if (archivos.isEmpty) return;
                      await _accion(
                        () => _api.subirLogoLinea(l.id, archivos.first),
                        'Logo actualizado.',
                      );
                    },
                  ),
                  IconButton(
                    tooltip: 'Editar',
                    icon: const Icon(Icons.edit_outlined),
                    onPressed: () => _editarLinea(l),
                  ),
                ],
              ),
            ),
          ),
      ],
    );
  }

  Future<void> _editarLinea(LineaNegocio l) async {
    final nombre = TextEditingController(text: l.nombre);
    final vigencia = TextEditingController(text: '${l.vigenciaDias}');
    var autorizacion = l.requiereAutorizacionInterna;
    var activo = l.activo;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: Text('Línea ${l.codigo}'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: nombre,
                decoration: const InputDecoration(labelText: 'Nombre'),
              ),
              TextField(
                controller: vigencia,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(
                  labelText: 'Vigencia por defecto (días)',
                ),
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: autorizacion,
                onChanged: (v) => set(() => autorizacion = v),
                title: const Text(
                  'Exigir autorización interna antes de emitir',
                ),
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: activo,
                onChanged: (v) => set(() => activo = v),
                title: const Text('Activa'),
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
              child: const Text('Guardar'),
            ),
          ],
        ),
      ),
    );
    final datos = {
      'nombre': nombre.text.trim(),
      'vigenciaDias': int.tryParse(vigencia.text.trim()) ?? l.vigenciaDias,
      'requiereAutorizacionInterna': autorizacion,
      'activo': activo,
    };
    nombre.dispose();
    vigencia.dispose();
    if (ok != true) return;
    await _accion(() => _api.editarLinea(l.id, datos), 'Línea actualizada.');
  }

  Widget _vistaTratamientos() {
    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        const Card(
          color: Color(0xFFFFF8DB),
          child: Padding(
            padding: EdgeInsets.all(12),
            child: Text(
              'Defina aquí cada forma de liquidar AIU e IVA que use la empresa, tal como la indique el contador. '
              'Una cotización solo se emite con tratamientos validados. ControlApp no trae tarifas por defecto.',
            ),
          ),
        ),
        Align(
          alignment: Alignment.centerRight,
          child: FilledButton.icon(
            onPressed: _crearTratamiento,
            icon: const Icon(Icons.add),
            label: const Text('Nuevo tratamiento'),
          ),
        ),
        for (final t in _tratamientos)
          Card(
            child: ListTile(
              title: Text('${t.nombre} (${t.codigo})'),
              subtitle: Text(t.resumen),
              trailing: t.validado
                  ? const EstadoChip('VALIDADO', color: Colors.green)
                  : TextButton(
                      onPressed: () async {
                        final nota = await pedirTexto(
                          context,
                          titulo: 'Validar ${t.codigo}',
                          etiqueta: 'Quién lo revisó y con qué soporte',
                          ayuda:
                              'Valídelo solo si contabilidad confirmó la base y las tarifas.',
                          confirmar: 'Validar',
                        );
                        if (nota != null) {
                          await _accion(
                            () => _api.validarTratamiento(t.id, nota: nota),
                            'Tratamiento validado.',
                          );
                        }
                      },
                      child: const Text('Validar'),
                    ),
            ),
          ),
      ],
    );
  }

  Future<void> _crearTratamiento() async {
    final c = {
      for (final k in [
        'codigo',
        'nombre',
        'descripcion',
        'administracionPct',
        'imprevistosPct',
        'utilidadPct',
        'tarifaIvaPct',
        'notaContable',
      ])
        k: TextEditingController(),
    };
    var modoAiu = 'NO_APLICA';
    var baseIva = 'NINGUNA';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Nuevo tratamiento tributario'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: c['codigo'],
                  decoration: const InputDecoration(
                    labelText: 'Código (ej. AIU_OBRA)',
                  ),
                ),
                TextField(
                  controller: c['nombre'],
                  decoration: const InputDecoration(labelText: 'Nombre'),
                ),
                TextField(
                  controller: c['descripcion'],
                  decoration: const InputDecoration(labelText: 'Descripción'),
                ),
                DropdownButtonFormField<String>(
                  initialValue: modoAiu,
                  decoration: const InputDecoration(labelText: 'AIU'),
                  items: const [
                    DropdownMenuItem(
                      value: 'NO_APLICA',
                      child: Text('No aplica'),
                    ),
                    DropdownMenuItem(
                      value: 'ADICIONADO',
                      child: Text('Se suma al subtotal'),
                    ),
                    DropdownMenuItem(
                      value: 'INCLUIDO',
                      child: Text('Incluido en el precio'),
                    ),
                  ],
                  onChanged: (v) => set(() => modoAiu = v ?? modoAiu),
                ),
                if (modoAiu != 'NO_APLICA')
                  Row(
                    children: [
                      for (final (k, e) in const [
                        ('administracionPct', 'A %'),
                        ('imprevistosPct', 'I %'),
                        ('utilidadPct', 'U %'),
                      ])
                        Expanded(
                          child: Padding(
                            padding: const EdgeInsets.only(right: 6),
                            child: TextField(
                              controller: c[k],
                              keyboardType:
                                  const TextInputType.numberWithOptions(
                                    decimal: true,
                                  ),
                              decoration: InputDecoration(labelText: e),
                            ),
                          ),
                        ),
                    ],
                  ),
                DropdownButtonFormField<String>(
                  initialValue: baseIva,
                  decoration: const InputDecoration(labelText: 'Base del IVA'),
                  items: const [
                    DropdownMenuItem(value: 'NINGUNA', child: Text('Sin IVA')),
                    DropdownMenuItem(value: 'AIU', child: Text('Sobre el AIU')),
                    DropdownMenuItem(
                      value: 'UTILIDAD',
                      child: Text('Sobre la utilidad'),
                    ),
                    DropdownMenuItem(
                      value: 'SUBTOTAL',
                      child: Text('Sobre el subtotal'),
                    ),
                    DropdownMenuItem(
                      value: 'SUBTOTAL_AIU',
                      child: Text('Sobre subtotal + AIU'),
                    ),
                  ],
                  onChanged: (v) => set(() => baseIva = v ?? baseIva),
                ),
                if (baseIva != 'NINGUNA')
                  TextField(
                    controller: c['tarifaIvaPct'],
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    decoration: const InputDecoration(
                      labelText: 'Tarifa de IVA %',
                    ),
                  ),
                TextField(
                  controller: c['notaContable'],
                  decoration: const InputDecoration(
                    labelText: 'Nota contable (soporte o concepto)',
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Crear'),
            ),
          ],
        ),
      ),
    );
    num pct(String k) =>
        num.tryParse(c[k]!.text.trim().replaceAll(',', '.')) ?? 0;
    String? txt(String k) =>
        c[k]!.text.trim().isEmpty ? null : c[k]!.text.trim();
    final datos = {
      'codigo': c['codigo']!.text.trim(),
      'nombre': c['nombre']!.text.trim(),
      'descripcion': txt('descripcion'),
      'modoAiu': modoAiu,
      'administracionPct': modoAiu == 'NO_APLICA'
          ? 0
          : pct('administracionPct'),
      'imprevistosPct': modoAiu == 'NO_APLICA' ? 0 : pct('imprevistosPct'),
      'utilidadPct': modoAiu == 'NO_APLICA' ? 0 : pct('utilidadPct'),
      'baseIva': baseIva,
      'tarifaIvaPct': baseIva == 'NINGUNA' ? 0 : pct('tarifaIvaPct'),
      'notaContable': txt('notaContable'),
    };
    for (final ctrl in c.values) {
      ctrl.dispose();
    }
    if (ok != true) return;
    await _accion(
      () => _api.crearTratamiento(datos),
      'Tratamiento creado (pendiente de validar).',
    );
  }

  Widget _vistaConceptos() {
    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        Align(
          alignment: Alignment.centerRight,
          child: FilledButton.icon(
            onPressed: _tratamientos.isEmpty && _lineas.isEmpty
                ? null
                : _crearConcepto,
            icon: const Icon(Icons.add),
            label: const Text('Nuevo concepto'),
          ),
        ),
        if (_conceptos.isEmpty)
          const Padding(
            padding: EdgeInsets.all(16),
            child: Text(
              'El catálogo está vacío. Los conceptos agilizan las cotizaciones: el precio se copia y se puede ajustar.',
            ),
          ),
        for (final c in _conceptos)
          Card(
            child: ListTile(
              title: Text('${c['codigo']} · ${c['nombre']}'),
              subtitle: Text(
                '${c['unidad']} · ${formatoPesos(c['precioReferencia'])}${c['costoReferencia'] == null ? '' : ' · costo ${formatoPesos(c['costoReferencia'])}'}',
              ),
              trailing: c['activo'] == false
                  ? const EstadoChip('INACTIVO', color: Colors.grey)
                  : null,
            ),
          ),
      ],
    );
  }

  Future<void> _crearConcepto() async {
    final c = {
      for (final k in [
        'codigo',
        'nombre',
        'unidad',
        'precioReferencia',
        'costoReferencia',
      ])
        k: TextEditingController(),
    };
    c['unidad']!.text = 'UND';
    int? lineaId;
    int? tratamientoId;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Nuevo concepto'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: c['codigo'],
                  decoration: const InputDecoration(labelText: 'Código'),
                ),
                TextField(
                  controller: c['nombre'],
                  decoration: const InputDecoration(labelText: 'Nombre'),
                ),
                TextField(
                  controller: c['unidad'],
                  decoration: const InputDecoration(labelText: 'Unidad'),
                ),
                TextField(
                  controller: c['precioReferencia'],
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Precio de referencia',
                  ),
                ),
                TextField(
                  controller: c['costoReferencia'],
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Costo de referencia (interno, opcional)',
                  ),
                ),
                DropdownButtonFormField<int?>(
                  initialValue: lineaId,
                  decoration: const InputDecoration(
                    labelText: 'Línea (opcional)',
                  ),
                  items: [
                    const DropdownMenuItem<int?>(
                      value: null,
                      child: Text('Todas'),
                    ),
                    for (final l in _lineas)
                      DropdownMenuItem<int?>(
                        value: l.id,
                        child: Text('${l.codigo} · ${l.nombre}'),
                      ),
                  ],
                  onChanged: (v) => set(() => lineaId = v),
                ),
                DropdownButtonFormField<int?>(
                  initialValue: tratamientoId,
                  isExpanded: true,
                  decoration: const InputDecoration(
                    labelText: 'Tratamiento sugerido (opcional)',
                  ),
                  items: [
                    const DropdownMenuItem<int?>(
                      value: null,
                      child: Text('Ninguno'),
                    ),
                    for (final t in _tratamientos)
                      DropdownMenuItem<int?>(
                        value: t.id,
                        child: Text(t.nombre, overflow: TextOverflow.ellipsis),
                      ),
                  ],
                  onChanged: (v) => set(() => tratamientoId = v),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Crear'),
            ),
          ],
        ),
      ),
    );
    num? numero(String k) => num.tryParse(
      c[k]!.text.trim().replaceAll('.', '').replaceAll(',', '.'),
    );
    final datos = {
      'codigo': c['codigo']!.text.trim(),
      'nombre': c['nombre']!.text.trim(),
      'unidad': c['unidad']!.text.trim(),
      'precioReferencia': numero('precioReferencia') ?? 0,
      'costoReferencia': numero('costoReferencia'),
      'lineaId': lineaId,
      'tratamientoId': tratamientoId,
    };
    for (final ctrl in c.values) {
      ctrl.dispose();
    }
    if (ok != true) return;
    if ('${datos['codigo']}'.isEmpty || '${datos['nombre']}'.length < 2) {
      if (mounted) {
        AppFeedback.showError(
          context,
          message: 'El concepto necesita código y nombre.',
        );
      }
      return;
    }
    await _accion(
      () => _api.crearConcepto(datos),
      'Concepto agregado al catálogo.',
    );
  }
}
