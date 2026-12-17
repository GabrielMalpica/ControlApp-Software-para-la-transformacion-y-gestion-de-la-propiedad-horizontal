import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/empresa_api.dart';
import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/insumo_model.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/comercial/costos_insumos_page.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/modulo_piscinas.dart';
import 'package:flutter_application_1/pages/piscinas/parametro_editor_page.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';
import 'package:flutter_application_1/widgets/piscinas/ingreso_quimico.dart';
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
    // Dentro del módulo el título ya está arriba: solo quedan las pestañas.
    final embebida = PiscinasEmbebida.de(context) != null;
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        backgroundColor: AppTheme.background,
        appBar: AppBar(
          automaticallyImplyLeading: !embebida,
          toolbarHeight: embebida ? 0 : null,
          backgroundColor: embebida ? Colors.white : AppTheme.primary,
          foregroundColor: Colors.white,
          title: embebida ? null : const Text('Configuración de piscinas'),
          bottom: TabBar(
            labelColor: embebida ? AppTheme.primary : Colors.white,
            unselectedLabelColor: embebida
                ? AppTheme.textMuted
                : Colors.white70,
            indicatorColor: embebida ? AppTheme.primary : Colors.white,
            tabs: const [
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
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
      children: [
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: const Color(0xFF0C4A6E).withValues(alpha: 0.06),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: const Color(0xFF0C4A6E).withValues(alpha: 0.2),
            ),
          ),
          child: const Text(
            'Crea aquí lo que se mide en las piscinas (cloro libre, pH, temperatura…) y su rango. Los rangos deben salir de la norma vigente o del protocolo de CONTROL SAS: escribe la fuente en cada uno. Cada cambio de rango queda como una versión nueva.',
          ),
        ),
        const SizedBox(height: 12),
        Align(
          alignment: Alignment.centerLeft,
          child: FilledButton.icon(
            onPressed: _nuevoParametro,
            icon: const Icon(Icons.add),
            label: const Text('Nuevo parámetro'),
          ),
        ),
        const SizedBox(height: 12),
        if (_parametros.isEmpty)
          Container(
            padding: const EdgeInsets.all(24),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: Colors.grey.shade300),
            ),
            child: const Column(
              children: [
                Icon(Icons.science_outlined, size: 36, color: AppTheme.primary),
                SizedBox(height: 8),
                Text(
                  'Aún no hay parámetros',
                  style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                ),
                SizedBox(height: 4),
                Text(
                  'Empieza por el primero: solo pide el nombre y la unidad.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: AppTheme.textMuted),
                ),
              ],
            ),
          ),
        for (final p in _parametros) _tarjetaParametro(p),
      ],
    );
  }

  Widget _tarjetaParametro(Map<String, dynamic> p) {
    final rangos = listaMapas(p['rangosVigentes']);
    final unidad = '${p['unidad'] ?? ''}'.trim();
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(color: Colors.grey.shade300),
        ),
        clipBehavior: Clip.antiAlias,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  CircleAvatar(
                    backgroundColor: AppTheme.primary.withValues(alpha: 0.1),
                    child: const Icon(
                      Icons.science_outlined,
                      color: AppTheme.primary,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${p['nombre']}',
                          style: const TextStyle(
                            fontWeight: FontWeight.w800,
                            fontSize: 16,
                          ),
                        ),
                        Wrap(
                          spacing: 6,
                          runSpacing: 4,
                          children: [
                            PildoraToma(
                              texto: unidad.isEmpty ? 'Sin unidad' : unidad,
                              color: AppTheme.textMuted,
                            ),
                            if (p['activo'] == false)
                              const PildoraToma(
                                texto: 'Inactivo',
                                color: AppTheme.red,
                              ),
                            if (rangos.isEmpty)
                              const PildoraToma(
                                texto: 'Sin rango',
                                color: Color(0xFFB7791F),
                              ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              for (final r in rangos) ...[
                const SizedBox(height: 12),
                Text(
                  r['tipoEstanque'] == null
                      ? 'Rango (todas las piscinas) · versión ${r['version']}'
                      : 'Rango para ${etiquetaEstado('${r['tipoEstanque']}')} · versión ${r['version']}',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 6),
                BarraRangoConfig(
                  minimo: _numero(r['minimo']),
                  maximo: _numero(r['maximo']),
                  criticoMinimo: _numero(r['criticoMinimo']),
                  criticoMaximo: _numero(r['criticoMaximo']),
                  unidad: unidad,
                ),
                const SizedBox(height: 4),
                Text(
                  'Fuente: ${r['fuente'] ?? '—'}',
                  style: const TextStyle(
                    fontSize: 12,
                    color: AppTheme.textMuted,
                  ),
                ),
              ],
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton.icon(
                  onPressed: () => _nuevoRango(p),
                  icon: const Icon(Icons.tune),
                  label: Text(
                    rangos.isEmpty ? 'Definir rango' : 'Cambiar rango',
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  static num? _numero(Object? v) => v == null ? null : num.tryParse('$v');

  Future<void> _nuevoParametro() async {
    final existentes = {for (final p in _parametros) '${p['codigo']}'};
    final datos = await Navigator.push<Map<String, dynamic>>(
      context,
      MaterialPageRoute(
        builder: (_) => NuevoParametroPage(codigosExistentes: existentes),
      ),
    );
    if (datos == null) return;
    await _hacer(() => _api.crearParametro(datos), 'Parámetro creado.');
  }

  Future<void> _nuevoRango(Map<String, dynamic> parametro) async {
    final cuerpo = await Navigator.push<Map<String, dynamic>>(
      context,
      MaterialPageRoute(
        builder: (_) => RangoParametroPage(parametro: parametro),
      ),
    );
    if (cuerpo == null) return;
    await _hacer(
      () => _api.nuevoRango((parametro['id'] as num).toInt(), cuerpo),
      'Rango guardado (versión nueva).',
    );
  }

  Widget _vistaProductos() {
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
      children: [
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: const Color(0xFF0C4A6E).withValues(alpha: 0.06),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: const Color(0xFF0C4A6E).withValues(alpha: 0.2),
            ),
          ),
          child: const Text(
            'Cada químico es un insumo del catálogo: lo que llega se ingresa al inventario del conjunto y lo que gastan los operarios al cerrar sus tareas sale de ahí, con la tarea y la persona. Las fórmulas se toman de las fichas técnicas reales y solo las validadas calculan dosis.',
          ),
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            FilledButton.icon(
              onPressed: _nuevoProducto,
              icon: const Icon(Icons.add),
              label: const Text('Nueva ficha de producto'),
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
          ],
        ),
        const SizedBox(height: 12),
        if (_productos.isEmpty)
          Container(
            padding: const EdgeInsets.all(24),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: Colors.grey.shade300),
            ),
            child: const Column(
              children: [
                Icon(
                  Icons.sanitizer_outlined,
                  size: 36,
                  color: AppTheme.primary,
                ),
                SizedBox(height: 8),
                Text(
                  'Aún no hay productos químicos',
                  style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                ),
                SizedBox(height: 4),
                Text(
                  'Crea la ficha del primero (cloro, regulador de pH…): si el insumo no existe, se agrega al catálogo.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: AppTheme.textMuted),
                ),
              ],
            ),
          ),
        for (final p in _productos) _tarjetaProducto(p),
      ],
    );
  }

  Widget _tarjetaProducto(Map<String, dynamic> p) {
    final validada = p['validadoEn'] != null;
    final unidad = '${p['unidadInventario'] ?? ''}';
    final formulas = listaMapas(p['formulas']);
    // Sin la clave (rol sin acceso al inventario de todos) no se muestra.
    final existencias = p.containsKey('existencias')
        ? listaMapas(p['existencias'])
        : null;
    final colorFicha = validada
        ? const Color(0xFF2E7D32)
        : const Color(0xFFB7791F);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(color: Colors.grey.shade300),
        ),
        clipBehavior: Clip.antiAlias,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 14, 14, 4),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  CircleAvatar(
                    backgroundColor: AppTheme.primary.withValues(alpha: 0.1),
                    child: const Icon(
                      Icons.sanitizer_outlined,
                      color: AppTheme.primary,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${p['nombre']}',
                          style: const TextStyle(
                            fontWeight: FontWeight.w800,
                            fontSize: 16,
                          ),
                        ),
                        Text(
                          '${etiquetaEstado('${p['categoria']}')} · se maneja en $unidad',
                          style: const TextStyle(color: AppTheme.textMuted),
                        ),
                      ],
                    ),
                  ),
                  _pildora(
                    validada ? 'Ficha validada' : 'Ficha sin validar',
                    colorFicha,
                  ),
                ],
              ),
              if (existencias != null) ...[
                const SizedBox(height: 12),
                _inventarioProducto(p, existencias, unidad),
              ],
              Theme(
                data: Theme.of(
                  context,
                ).copyWith(dividerColor: Colors.transparent),
                child: ExpansionTile(
                  tilePadding: EdgeInsets.zero,
                  title: Text(
                    formulas.isEmpty
                        ? 'Ficha técnica · sin fórmulas'
                        : 'Ficha técnica y ${formulas.length} fórmula${formulas.length == 1 ? '' : 's'}',
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  children: [
                    DatosLista([
                      ('Principio activo', '${p['principioActivo'] ?? ''}'),
                      ('Concentración', '${p['concentracion'] ?? ''}'),
                      ('Presentación', '${p['presentacion'] ?? ''}'),
                      ('EPP', (p['epp'] as List? ?? const []).join(', ')),
                      ('Restricciones', '${p['restricciones'] ?? ''}'),
                    ]),
                    for (final f in formulas)
                      ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        title: Text(
                          '${mapa(f['parametro'])['nombre'] ?? ''} · ${etiquetaEstado('${f['direccion']}')} · v${f['version']} · ${etiquetaEstado('${f['estado']}')}',
                        ),
                        subtitle: Text(
                          '${f['dosisReferencia']} ${f['unidadDosis']} por ${f['volumenReferenciaM3']} m³ cambian ${f['cambioReferencia']} · ${f['fuente']}',
                        ),
                        trailing: f['estado'] == 'BORRADOR'
                            ? TextButton(
                                onPressed: () => _hacer(
                                  () => _api.validarFormula(
                                    (f['id'] as num).toInt(),
                                  ),
                                  'Fórmula validada.',
                                ),
                                child: const Text('Validar'),
                              )
                            : f['estado'] == 'VALIDADA'
                            ? TextButton(
                                onPressed: () => _hacer(
                                  () => _api.retirarFormula(
                                    (f['id'] as num).toInt(),
                                  ),
                                  'Fórmula retirada.',
                                ),
                                child: const Text('Retirar'),
                              )
                            : null,
                      ),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          if (!validada)
                            OutlinedButton(
                              onPressed: () => _hacer(
                                () => _api.validarProducto(
                                  (p['id'] as num).toInt(),
                                ),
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
                    ),
                    const SizedBox(height: 12),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// Cuánto hay del químico en cada conjunto y el atajo para ingresarlo.
  Widget _inventarioProducto(
    Map<String, dynamic> p,
    List<Map<String, dynamic>> existencias,
    String unidad,
  ) {
    String cifra(Object? v) => numeroVisible(v ?? 0);

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppTheme.background,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'Inventario en los conjuntos',
            style: TextStyle(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 6),
          if (existencias.isEmpty)
            const Text(
              'Aún no está en el inventario de ningún conjunto.',
              style: TextStyle(color: AppTheme.textMuted),
            ),
          for (final e in existencias)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 2),
              child: Row(
                children: [
                  Expanded(child: Text('${e['conjunto']}')),
                  Text(
                    '${cifra(e['disponible'])} $unidad'
                    '${((e['reservado'] as num?) ?? 0) > 0 ? ' libres · ${cifra(e['reservado'])} reservado' : ''}',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      color: ((e['disponible'] as num?) ?? 0) <= 0
                          ? const Color(0xFFC62828)
                          : null,
                    ),
                  ),
                ],
              ),
            ),
          if (PermissionService.instance.can('inventario.gestionar')) ...[
            const SizedBox(height: 6),
            TextButton.icon(
              style: TextButton.styleFrom(padding: EdgeInsets.zero),
              onPressed: () => _ingresarAlInventario(p),
              icon: const Icon(Icons.move_to_inbox_outlined),
              label: const Text('Ingresar a un conjunto'),
            ),
          ],
        ],
      ),
    );
  }

  Widget _pildora(String texto, Color color) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
    decoration: BoxDecoration(
      color: color.withValues(alpha: 0.12),
      borderRadius: BorderRadius.circular(999),
      border: Border.all(color: color.withValues(alpha: 0.25)),
    ),
    child: Text(
      texto,
      style: TextStyle(color: color, fontWeight: FontWeight.w700, fontSize: 12),
    ),
  );

  Future<void> _ingresarAlInventario(Map<String, dynamic> p) async {
    final conjuntos = await ejecutarAccion(context, () => _api.conjuntos());
    if (conjuntos == null || !mounted) return;
    final listo = await ingresarQuimico(
      context,
      insumoId: (p['insumoId'] as num).toInt(),
      producto: '${p['nombre']}',
      unidad: '${p['unidadInventario'] ?? ''}',
      conjuntos: conjuntos,
    );
    if (listo && mounted) _cargar();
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
            width: 460,
            child: ListView(
              shrinkWrap: true,
              children: _conEspacio([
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
              ]),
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
    liberarTrasCerrar([...campos.values, nombreNuevo, unidadNueva]);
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
    liberarTrasCerrar(campos.values);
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
}

/// Separa los campos de un formulario en un diálogo para que las etiquetas
/// no queden montadas unas sobre otras.
List<Widget> _conEspacio(List<Widget> hijos) => [
  for (var i = 0; i < hijos.length; i++) ...[
    if (i > 0) const SizedBox(height: 12),
    hijos[i],
  ],
];
