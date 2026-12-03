import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/empresa_api.dart';
import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/insumo_model.dart';
import 'package:flutter_application_1/pages/comercial/costos_insumos_page.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/searchable_select_field.dart';

/// Catálogo técnico de piscinas: parámetros con rangos versionados y
/// productos químicos con fórmulas validadas. Ningún valor normativo ni
/// fórmula vive en el código: se cargan aquí desde la normativa vigente y las
/// fichas técnicas reales, y cada cambio crea una versión nueva.
class PiscinasConfigPage extends StatefulWidget {
  const PiscinasConfigPage({super.key});

  @override
  State<PiscinasConfigPage> createState() => _PiscinasConfigPageState();
}

class _PiscinasConfigPageState extends State<PiscinasConfigPage> {
  final PiscinasApi _api = PiscinasApi();
  List<Map<String, dynamic>> _parametros = const [];
  List<Map<String, dynamic>> _productos = const [];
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
      final r = await Future.wait([_api.parametros(), _api.productos()]);
      if (!mounted) return;
      setState(() {
        _parametros = r[0];
        _productos = r[1];
      });
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _hacer(Future<void> Function() accion, String? exito) async {
    await ejecutarAccion(context, accion, exito: exito);
    if (mounted) _cargar();
  }

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Configuración de piscinas'),
          bottom: const TabBar(
            labelColor: Colors.white,
            unselectedLabelColor: Colors.white70,
            indicatorColor: Colors.white,
            tabs: [
              Tab(text: 'Parámetros y rangos'),
              Tab(text: 'Productos y fórmulas'),
            ],
          ),
        ),
        body: CargaModulo(
          cargando: _cargando,
          error: _error,
          onReintentar: _cargar,
          child: TabBarView(children: [_vistaParametros(), _vistaProductos()]),
        ),
      ),
    );
  }

  Widget _vistaParametros() {
    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        const Text(
          'Los rangos deben venir de la normativa colombiana vigente y de los protocolos aprobados por CONTROL SAS.',
          style: TextStyle(fontSize: 12),
        ),
        const SizedBox(height: 8),
        FilledButton.icon(
          onPressed: _nuevoParametro,
          icon: const Icon(Icons.add),
          label: const Text('Nuevo parámetro'),
        ),
        for (final p in _parametros)
          Card(
            child: ExpansionTile(
              title: Text(
                '${p['nombre']} (${p['unidad']})${p['activo'] == false ? ' · inactivo' : ''}',
              ),
              subtitle: Text(
                'Código ${p['codigo']} · ${listaMapas(p['rangosVigentes']).isEmpty ? 'sin rango vigente' : 'rango vigente'}',
              ),
              children: [
                for (final r in listaMapas(p['rangosVigentes']))
                  ListTile(
                    dense: true,
                    title: Text(
                      'v${r['version']}${r['tipoEstanque'] == null ? '' : ' · ${etiquetaEstado('${r['tipoEstanque']}')}'}: ${r['minimo'] ?? '—'} a ${r['maximo'] ?? '—'} · objetivo ${r['objetivo'] ?? '—'}',
                    ),
                    subtitle: Text(
                      'Críticos ${r['criticoMinimo'] ?? '—'} / ${r['criticoMaximo'] ?? '—'} · Fuente: ${r['fuente']}',
                    ),
                  ),
                TextButton.icon(
                  onPressed: () => _nuevoRango(p),
                  icon: const Icon(Icons.history_edu),
                  label: const Text('Nueva versión del rango'),
                ),
              ],
            ),
          ),
      ],
    );
  }

  Future<void> _nuevoParametro() async {
    final datos = await _formulario('Nuevo parámetro', const [
      ('codigo', 'Código (ej. CLORO_LIBRE)', false),
      ('nombre', 'Nombre', false),
      ('unidad', 'Unidad (ej. mg/L)', false),
      ('decimales', 'Decimales', true),
    ]);
    if (datos == null) return;
    await _hacer(
      () => _api.crearParametro({
        ...datos,
        'decimales': int.tryParse('${datos['decimales'] ?? 2}') ?? 2,
      }),
      'Parámetro creado.',
    );
  }

  Future<void> _nuevoRango(Map<String, dynamic> parametro) async {
    final datos = await _formulario('Rango de ${parametro['nombre']}', const [
      ('minimo', 'Mínimo', true),
      ('maximo', 'Máximo', true),
      ('objetivo', 'Valor objetivo', true),
      ('criticoMinimo', 'Crítico mínimo (opcional)', true),
      ('criticoMaximo', 'Crítico máximo (opcional)', true),
      ('fuente', 'Fuente normativa o protocolo', false),
      ('accionesRecomendadas', 'Acciones recomendadas (opcional)', false),
      (
        'restriccionesUso',
        'Restricciones de uso si es crítico (opcional)',
        false,
      ),
    ]);
    if (datos == null) return;
    final cuerpo = <String, dynamic>{
      for (final k in [
        'minimo',
        'maximo',
        'objetivo',
        'criticoMinimo',
        'criticoMaximo',
      ])
        if ((datos[k] ?? '').toString().isNotEmpty)
          k: num.tryParse('${datos[k]}'.replaceAll(',', '.')),
      'fuente': datos['fuente'],
      if ((datos['accionesRecomendadas'] ?? '').toString().isNotEmpty)
        'accionesRecomendadas': datos['accionesRecomendadas'],
      if ((datos['restriccionesUso'] ?? '').toString().isNotEmpty)
        'restriccionesUso': datos['restriccionesUso'],
    };
    await _hacer(
      () => _api.nuevoRango((parametro['id'] as num).toInt(), cuerpo),
      'Nueva versión del rango guardada.',
    );
  }

  Widget _vistaProductos() {
    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        const Text(
          'Las fórmulas se toman de las fichas técnicas reales. Solo las validadas calculan dosis.',
          style: TextStyle(fontSize: 12),
        ),
        const SizedBox(height: 8),
        FilledButton.icon(
          onPressed: _nuevoProducto,
          icon: const Icon(Icons.add),
          label: const Text('Ficha de producto químico'),
        ),
        if (PermissionService.instance.can('cotizaciones.costos_ver'))
          TextButton.icon(
            onPressed: () => Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => const CostosInsumosPage(soloQuimicos: true),
              ),
            ),
            icon: const Icon(Icons.price_change_outlined),
            label: const Text('Costos de los productos'),
          ),
        for (final p in _productos)
          Card(
            child: ExpansionTile(
              title: Text('${p['nombre']}'),
              subtitle: Text(
                '${etiquetaEstado('${p['categoria']}')} · ${p['validadoEn'] == null ? 'ficha sin validar' : 'ficha validada'}',
              ),
              children: [
                DatosLista([
                  ('Principio activo', '${p['principioActivo'] ?? ''}'),
                  ('Concentración', '${p['concentracion'] ?? ''}'),
                  ('EPP', (p['epp'] as List? ?? const []).join(', ')),
                  ('Restricciones', '${p['restricciones'] ?? ''}'),
                ]),
                for (final f in listaMapas(p['formulas']))
                  ListTile(
                    dense: true,
                    title: Text(
                      '${mapa(f['parametro'])['nombre'] ?? ''} · ${etiquetaEstado('${f['direccion']}')} · v${f['version']} · ${etiquetaEstado('${f['estado']}')}',
                    ),
                    subtitle: Text(
                      '${f['dosisReferencia']} ${f['unidadDosis']} por ${f['volumenReferenciaM3']} m³ cambian ${f['cambioReferencia']} · ${f['fuente']}',
                    ),
                    trailing: f['estado'] == 'BORRADOR'
                        ? TextButton(
                            onPressed: () => _hacer(
                              () =>
                                  _api.validarFormula((f['id'] as num).toInt()),
                              'Fórmula validada.',
                            ),
                            child: const Text('Validar'),
                          )
                        : f['estado'] == 'VALIDADA'
                        ? TextButton(
                            onPressed: () => _hacer(
                              () =>
                                  _api.retirarFormula((f['id'] as num).toInt()),
                              'Fórmula retirada.',
                            ),
                            child: const Text('Retirar'),
                          )
                        : null,
                  ),
                Wrap(
                  spacing: 8,
                  children: [
                    if (p['validadoEn'] == null)
                      OutlinedButton(
                        onPressed: () => _hacer(
                          () => _api.validarProducto((p['id'] as num).toInt()),
                          'Ficha validada.',
                        ),
                        child: const Text('Validar ficha'),
                      ),
                    OutlinedButton(
                      onPressed: () => _nuevaFormula(p),
                      child: const Text('Nueva fórmula'),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
              ],
            ),
          ),
      ],
    );
  }

  Future<void> _nuevoProducto() async {
    final catalogo = await ejecutarAccion(
      context,
      () => EmpresaApi().listarCatalogo(),
    );
    if (catalogo == null || !mounted) return;
    // Los que ya tienen ficha no se ofrecen; los de piscina van primero.
    final conFicha = {
      for (final p in _productos) (p['insumoId'] as num?)?.toInt(),
    };
    final insumos = catalogo.where((i) => !conFicha.contains(i.id)).toList()
      ..sort((a, b) {
        final pa = a.categoria == CategoriaInsumo.PISCINA ? 0 : 1;
        final pb = b.categoria == CategoriaInsumo.PISCINA ? 0 : 1;
        return pa != pb
            ? pa - pb
            : a.nombre.toLowerCase().compareTo(b.nombre.toLowerCase());
      });
    int? insumoId;
    // Sin insumos disponibles se empieza directo en "crear uno nuevo".
    bool crearInsumo = insumos.isEmpty;
    String? errorInsumo;
    String categoria = 'DESINFECTANTE';
    final nombreNuevo = TextEditingController();
    final unidadNueva = TextEditingController(text: 'kg');
    const etiquetas = {
      'fabricante': 'Fabricante',
      'principioActivo': 'Principio activo',
      'concentracion': 'Concentración (ej. 70 %)',
      'presentacion': 'Presentación (ej. balde de 45 kg)',
      'restricciones': 'Restricciones de uso',
      'tiempoEspera': 'Tiempo de espera antes de usar la piscina',
      'epp': 'EPP (separados por coma)',
    };
    final campos = {for (final k in etiquetas.keys) k: TextEditingController()};
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Ficha de producto químico'),
          content: SizedBox(
            width: 420,
            child: ListView(
              shrinkWrap: true,
              children: [
                if (!crearInsumo) ...[
                  SearchableSelectField<int>(
                    label: 'Insumo del catálogo',
                    value: insumoId,
                    options: insumos
                        .map(
                          (i) => SearchableSelectOption(
                            value: i.id,
                            label: i.nombre,
                            subtitle: '${i.unidad} · ${i.categoria.label}',
                          ),
                        )
                        .toList(),
                    onChanged: (v) => set(() {
                      insumoId = v;
                      errorInsumo = null;
                    }),
                  ),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton.icon(
                      onPressed: () => set(() {
                        crearInsumo = true;
                        errorInsumo = null;
                      }),
                      icon: const Icon(Icons.add),
                      label: const Text('¿No está? Crear el insumo aquí'),
                    ),
                  ),
                ] else ...[
                  const Text(
                    'Insumo nuevo: se agrega al catálogo de la empresa (categoría Piscina) al guardar la ficha.',
                    style: TextStyle(fontSize: 12),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: nombreNuevo,
                    autofocus: true,
                    decoration: const InputDecoration(
                      labelText: 'Nombre del insumo (ej. Cloro granulado 70 %)',
                    ),
                    onChanged: (_) => set(() => errorInsumo = null),
                  ),
                  Autocomplete<String>(
                    initialValue: unidadNueva.value,
                    optionsBuilder: (v) => const [
                      'kg',
                      'g',
                      'L',
                      'ml',
                      'galón',
                      'unidad',
                    ].where((u) => u.startsWith(v.text.toLowerCase())),
                    onSelected: (u) => unidadNueva.text = u,
                    fieldViewBuilder: (context, controller, foco, alEnviar) =>
                        TextField(
                          controller: controller,
                          focusNode: foco,
                          onChanged: (u) => unidadNueva.text = u,
                          decoration: const InputDecoration(
                            labelText: 'Unidad en que se maneja en inventario',
                          ),
                        ),
                  ),
                  if (insumos.isNotEmpty)
                    Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton(
                        onPressed: () => set(() {
                          crearInsumo = false;
                          errorInsumo = null;
                        }),
                        child: const Text('Elegir uno del catálogo'),
                      ),
                    ),
                ],
                if (errorInsumo != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Text(
                      errorInsumo!,
                      style: TextStyle(color: Theme.of(ctx).colorScheme.error),
                    ),
                  ),
                DropdownButtonFormField<String>(
                  initialValue: categoria,
                  decoration: const InputDecoration(labelText: 'Categoría'),
                  items:
                      const [
                            'INCREMENTADOR_PH',
                            'REDUCTOR_PH',
                            'INCREMENTADOR_ALCALINIDAD',
                            'DESINFECTANTE',
                            'ALGICIDA',
                            'CLARIFICANTE',
                            'FLOCULANTE',
                            'CORRECTOR_DUREZA',
                            'ESTABILIZADOR',
                            'OTRO',
                          ]
                          .map(
                            (c) => DropdownMenuItem(
                              value: c,
                              child: Text(etiquetaEstado(c)),
                            ),
                          )
                          .toList(),
                  onChanged: (v) => set(() => categoria = v ?? categoria),
                ),
                for (final e in campos.entries)
                  TextField(
                    controller: e.value,
                    decoration: InputDecoration(labelText: etiquetas[e.key]),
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
              onPressed: () {
                final falta = crearInsumo
                    ? (nombreNuevo.text.trim().length < 2
                          ? 'Escriba el nombre del insumo.'
                          : unidadNueva.text.trim().isEmpty
                          ? 'Escriba la unidad del insumo.'
                          : null)
                    : (insumoId == null
                          ? 'Elija el insumo o créelo aquí.'
                          : null);
                if (falta != null) {
                  set(() => errorInsumo = falta);
                  return;
                }
                Navigator.pop(ctx, true);
              },
              child: const Text('Guardar'),
            ),
          ],
        ),
      ),
    );
    final datos = {for (final e in campos.entries) e.key: e.value.text.trim()};
    final nuevo = (nombreNuevo.text.trim(), unidadNueva.text.trim());
    for (final c in [...campos.values, nombreNuevo, unidadNueva]) {
      c.dispose();
    }
    if (ok != true) return;
    await _hacer(() async {
      final creado = await _api.crearProducto({
        if (crearInsumo)
          'insumoNuevo': {'nombre': nuevo.$1, 'unidad': nuevo.$2}
        else
          'insumoId': insumoId,
        'categoria': categoria,
        for (final e in datos.entries)
          if (e.key != 'epp' && e.value.isNotEmpty) e.key: e.value,
        'epp': datos['epp']!
            .split(',')
            .map((s) => s.trim())
            .where((s) => s.isNotEmpty)
            .toList(),
      });
      if (creado['insumoCreado'] == true && mounted) {
        AppFeedback.showInfo(
          context,
          title: 'Listo',
          message:
              'Ficha creada. "${nuevo.$1}" quedó en el catálogo de insumos (categoría Piscina).',
        );
      }
    }, crearInsumo ? null : 'Ficha creada.');
  }

  Future<void> _nuevaFormula(Map<String, dynamic> producto) async {
    int? parametroId;
    String direccion = 'SUBIR';
    bool requiereAprobacion = false;
    final campos = {
      for (final k in [
        'dosisReferencia',
        'unidadDosis',
        'volumenReferenciaM3',
        'cambioReferencia',
        'dosisMaximaPorM3',
        'tiempoEsperaHoras',
        'fuente',
        'condicion',
      ])
        k: TextEditingController(),
    };
    final etiquetas = {
      'dosisReferencia': 'Dosis de referencia',
      'unidadDosis': 'Unidad de la dosis (g, kg, ml, L)',
      'volumenReferenciaM3': 'Volumen de referencia (m³)',
      'cambioReferencia': 'Cambio que produce en el parámetro',
      'dosisMaximaPorM3': 'Dosis máxima por m³ (opcional)',
      'tiempoEsperaHoras': 'Espera para volver a medir (h, opcional)',
      'fuente': 'Ficha técnica o manual de origen',
      'condicion': 'Condición previa (ej. ALCALINIDAD:80:120, opcional)',
    };
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: Text('Fórmula · ${producto['nombre']}'),
          content: SizedBox(
            width: 420,
            child: ListView(
              shrinkWrap: true,
              children: [
                DropdownButtonFormField<int>(
                  initialValue: parametroId,
                  decoration: const InputDecoration(
                    labelText: 'Parámetro que corrige',
                  ),
                  items: _parametros
                      .map(
                        (p) => DropdownMenuItem(
                          value: (p['id'] as num).toInt(),
                          child: Text('${p['nombre']}'),
                        ),
                      )
                      .toList(),
                  onChanged: (v) => set(() => parametroId = v),
                ),
                DropdownButtonFormField<String>(
                  initialValue: direccion,
                  decoration: const InputDecoration(labelText: 'Efecto'),
                  items: const [
                    DropdownMenuItem(
                      value: 'SUBIR',
                      child: Text('Sube el parámetro'),
                    ),
                    DropdownMenuItem(
                      value: 'BAJAR',
                      child: Text('Baja el parámetro'),
                    ),
                  ],
                  onChanged: (v) => set(() => direccion = v ?? direccion),
                ),
                for (final e in campos.entries)
                  TextField(
                    controller: e.value,
                    decoration: InputDecoration(labelText: etiquetas[e.key]),
                  ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Siempre requiere aprobación'),
                  value: requiereAprobacion,
                  onChanged: (v) => set(() => requiereAprobacion = v),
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
              child: const Text('Guardar en borrador'),
            ),
          ],
        ),
      ),
    );
    final v = {
      for (final e in campos.entries)
        e.key: e.value.text.trim().replaceAll(',', '.'),
    };
    for (final c in campos.values) {
      c.dispose();
    }
    if (ok != true || parametroId == null) return;
    final condicion = v['condicion']!.split(':');
    await _hacer(
      () => _api.crearFormula((producto['id'] as num).toInt(), {
        'parametroId': parametroId,
        'direccion': direccion,
        'dosisReferencia': num.tryParse(v['dosisReferencia']!),
        'unidadDosis': v['unidadDosis'],
        'volumenReferenciaM3': num.tryParse(v['volumenReferenciaM3']!),
        'cambioReferencia': num.tryParse(v['cambioReferencia']!),
        if (v['dosisMaximaPorM3']!.isNotEmpty)
          'dosisMaximaPorM3': num.tryParse(v['dosisMaximaPorM3']!),
        if (v['tiempoEsperaHoras']!.isNotEmpty)
          'tiempoEsperaHoras': int.tryParse(v['tiempoEsperaHoras']!),
        'fuente': v['fuente'],
        'requiereAprobacion': requiereAprobacion,
        'condiciones': [
          if (condicion.length == 3 && condicion[0].isNotEmpty)
            {
              'parametroCodigo': condicion[0].toUpperCase(),
              'minimo': num.tryParse(condicion[1]),
              'maximo': num.tryParse(condicion[2]),
            },
        ],
      }),
      'Fórmula guardada en borrador: valídela para que calcule.',
    );
  }

  /// Formulario simple de textos. Devuelve null si se cancela.
  Future<Map<String, String>?> _formulario(
    String titulo,
    List<(String, String, bool)> campos,
  ) async {
    final controladores = {
      for (final c in campos) c.$1: TextEditingController(),
    };
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(titulo),
        content: SizedBox(
          width: 420,
          child: ListView(
            shrinkWrap: true,
            children: [
              for (final (clave, etiqueta, numero) in campos)
                TextField(
                  controller: controladores[clave],
                  keyboardType: numero
                      ? const TextInputType.numberWithOptions(
                          decimal: true,
                          signed: true,
                        )
                      : null,
                  decoration: InputDecoration(labelText: etiqueta),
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
            child: const Text('Guardar'),
          ),
        ],
      ),
    );
    final valores = {
      for (final e in controladores.entries) e.key: e.value.text.trim(),
    };
    for (final c in controladores.values) {
      c.dispose();
    }
    return ok == true ? valores : null;
  }
}
