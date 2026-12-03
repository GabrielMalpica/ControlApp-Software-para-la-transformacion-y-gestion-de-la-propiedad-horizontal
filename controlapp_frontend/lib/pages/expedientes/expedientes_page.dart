import 'dart:async';

import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/expediente_api.dart';
import 'package:flutter_application_1/model/expediente_laboral_model.dart';
import 'package:flutter_application_1/pages/expedientes/expediente_laboral_page.dart';
import 'package:flutter_application_1/pages/expedientes/tipos_documento_page.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Expedientes laborales del equipo interno (gerente, jefe de operaciones y
/// supervisor con `expedientes.ver`): buscador, filtros de cumplimiento y una
/// fila por persona con su semáforo. Sirve también de reporte de
/// cumplimiento documental.
class ExpedientesPage extends StatefulWidget {
  const ExpedientesPage({super.key, this.api});

  /// Para pruebas.
  final ExpedienteApi? api;

  @override
  State<ExpedientesPage> createState() => _ExpedientesPageState();
}

class _ExpedientesPageState extends State<ExpedientesPage> {
  late final ExpedienteApi _api = widget.api ?? ExpedienteApi();
  final TextEditingController _busqueda = TextEditingController();
  Timer? _espera;

  ListaExpedientes? _lista;
  bool _cargando = true;
  String? _error;
  String? _filtro;
  String _estado = 'activos';

  static const _filtros = <(String?, String, String)>[
    (null, 'Todos', 'total'),
    ('incompletos', 'Incompletos', 'incompletos'),
    ('vencidos', 'Vencidos', 'vencidos'),
    ('por_vencer', 'Por vencer', 'porVencer'),
    ('por_actualizar', 'Por actualizar', 'porActualizar'),
    ('al_dia', 'Al día', 'alDia'),
  ];

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  @override
  void dispose() {
    _espera?.cancel();
    _busqueda.dispose();
    super.dispose();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = _lista == null;
      _error = null;
    });
    try {
      final lista = await _api.listar(
        q: _busqueda.text,
        filtro: _filtro,
        estado: _estado,
      );
      if (mounted) setState(() => _lista = lista);
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  void _buscar(String _) {
    _espera?.cancel();
    _espera = Timer(const Duration(milliseconds: 400), _cargar);
  }

  Future<void> _abrir(FilaExpediente fila) async {
    final cambio = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) => ExpedienteLaboralPage(usuarioId: fila.id, api: _api),
      ),
    );
    if (cambio == true && mounted) _cargar();
  }

  @override
  Widget build(BuildContext context) {
    final lista = _lista;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Expedientes laborales'),
        actions: [
          if (PermissionService.instance.can('expedientes.configurar'))
            IconButton(
              tooltip: 'Tipos de documento',
              icon: const Icon(Icons.tune),
              onPressed: () async {
                await Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => TiposDocumentoPage(api: _api),
                  ),
                );
                _cargar();
              },
            ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _cargar,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(12, 12, 12, 32),
          children: [
            TextField(
              controller: _busqueda,
              onChanged: _buscar,
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(
                labelText: 'Buscar por nombre o cédula',
                prefixIcon: const Icon(Icons.search),
                border: const OutlineInputBorder(),
                suffixIcon: _busqueda.text.isEmpty
                    ? null
                    : IconButton(
                        tooltip: 'Borrar búsqueda',
                        icon: const Icon(Icons.close),
                        onPressed: () {
                          _busqueda.clear();
                          _cargar();
                        },
                      ),
              ),
            ),
            const SizedBox(height: 10),
            SegmentedButton<String>(
              segments: const [
                ButtonSegment(value: 'activos', label: Text('Activos')),
                ButtonSegment(value: 'retirados', label: Text('Retirados')),
                ButtonSegment(value: 'todos', label: Text('Todos')),
              ],
              selected: {_estado},
              onSelectionChanged: (v) {
                setState(() => _estado = v.first);
                _cargar();
              },
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                for (final (valor, etiqueta, contador) in _filtros)
                  ChoiceChip(
                    label: Text(
                      lista == null
                          ? etiqueta
                          : '$etiqueta (${lista.contadores[contador] ?? 0})',
                    ),
                    selected: _filtro == valor,
                    onSelected: (_) {
                      setState(() => _filtro = valor);
                      _cargar();
                    },
                  ),
              ],
            ),
            const SizedBox(height: 8),
            CargaModulo(
              cargando: _cargando,
              error: _error,
              onReintentar: _cargar,
              child: lista == null || lista.personas.isEmpty
                  ? const Padding(
                      padding: EdgeInsets.all(32),
                      child: Center(
                        child: Text('No hay expedientes con estos filtros.'),
                      ),
                    )
                  : Column(
                      children: [
                        for (final fila in lista.personas)
                          _FilaExpedienteCard(
                            fila: fila,
                            onTap: () => _abrir(fila),
                          ),
                      ],
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

class _FilaExpedienteCard extends StatelessWidget {
  const _FilaExpedienteCard({required this.fila, required this.onTap});

  final FilaExpediente fila;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final detalle = [
      fila.rolEtiqueta,
      if (fila.conjuntos.isNotEmpty) fila.conjuntos.join(', '),
      if (!fila.activo) 'Retirado',
    ].join(' · ');
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      fila.nombre,
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                    Text(detalle, style: TextStyle(color: AppTheme.textMuted)),
                    const SizedBox(height: 4),
                    Text(fila.resumen.texto),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              SemaforoChip(fila.resumen.semaforo, texto: fila.resumen.etiqueta),
              const Icon(Icons.chevron_right),
            ],
          ),
        ),
      ),
    );
  }
}
