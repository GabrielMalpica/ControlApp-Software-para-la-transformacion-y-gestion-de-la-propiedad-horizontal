import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/personas_modulos_api.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/searchable_select_field.dart';

/// Crear o editar la ficha técnica de una piscina. El volumen lo calcula el
/// backend (rectangular, circular o por zonas); el confirmado se registra
/// aparte, en el detalle.
class PiscinaFormPage extends StatefulWidget {
  const PiscinaFormPage({super.key, this.ficha});

  final PiscinaFicha? ficha;

  @override
  State<PiscinaFormPage> createState() => _PiscinaFormPageState();
}

class _PiscinaFormPageState extends State<PiscinaFormPage> {
  final PiscinasApi _api = PiscinasApi();
  final PersonasModulosApi _personasApi = PersonasModulosApi();
  final _form = GlobalKey<FormState>();
  final Map<String, TextEditingController> _c = {};
  String? _conjuntoId;
  String _tipo = 'PISCINA';
  String _forma = 'RECTANGULAR';
  String? _supervisorId;
  Set<String> _operarios = {};
  List<ZonaPiscina> _zonas = [];
  List<ConjuntoBasico> _conjuntos = const [];
  List<PersonaBasica> _todosOperarios = const [];
  List<PersonaBasica> _supervisores = const [];
  bool _guardando = false;

  static const _campos = [
    'nombre',
    'largoM',
    'anchoM',
    'diametroM',
    'profundidadMinM',
    'profundidadMaxM',
    'profundidadPromedioM',
    'revestimiento',
    'sistemaFiltracion',
    'bombas',
    'capacidadFiltracion',
    'sistemaDesinfeccion',
    'horarioFuncionamiento',
    'observaciones',
  ];

  bool get _edicion => widget.ficha != null;

  @override
  void initState() {
    super.initState();
    for (final campo in _campos) {
      _c[campo] = TextEditingController(text: widget.ficha?.campo(campo) ?? '');
    }
    final f = widget.ficha;
    if (f != null) {
      _conjuntoId = f.conjuntoId;
      _tipo = f.tipo;
      _forma = f.forma;
      _supervisorId = f.campo('supervisorId');
      _operarios = f.operarios.map((o) => '${o['id']}').toSet();
      _zonas = f.zonas
          .map(
            (z) => ZonaPiscina(
              nombre: z.nombre,
              areaM2: z.areaM2,
              profundidadPromedioM: z.profundidadPromedioM,
            ),
          )
          .toList();
    }
    _cargarListas();
  }

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _cargarListas() async {
    try {
      final resultados = await Future.wait([
        _personasApi.conjuntos(),
        _personasApi.personas(),
      ]);
      if (!mounted) return;
      final (operarios, supervisores) =
          resultados[1] as (List<PersonaBasica>, List<PersonaBasica>);
      setState(() {
        _conjuntos = resultados[0] as List<ConjuntoBasico>;
        _todosOperarios = operarios;
        _supervisores = supervisores;
      });
    } catch (e) {
      if (mounted) {
        AppFeedback.showError(context, message: AppError.messageOf(e));
      }
    }
  }

  num? _num(String campo) =>
      num.tryParse(_c[campo]!.text.trim().replaceAll(',', '.'));
  String? _txt(String campo) =>
      _c[campo]!.text.trim().isEmpty ? null : _c[campo]!.text.trim();

  Future<void> _guardar() async {
    if (!_form.currentState!.validate()) return;
    if (!_edicion && _conjuntoId == null) {
      AppFeedback.showError(context, message: 'Elija el conjunto.');
      return;
    }
    final datos = <String, dynamic>{
      'nombre': _txt('nombre'),
      'tipo': _tipo,
      'forma': _forma,
      'largoM': _num('largoM'),
      'anchoM': _num('anchoM'),
      'diametroM': _num('diametroM'),
      'profundidadMinM': _num('profundidadMinM'),
      'profundidadMaxM': _num('profundidadMaxM'),
      'profundidadPromedioM': _num('profundidadPromedioM'),
      'zonas': _zonas.map((z) => z.toJson()).toList(),
      'revestimiento': _txt('revestimiento'),
      'sistemaFiltracion': _txt('sistemaFiltracion'),
      'bombas': _txt('bombas'),
      'capacidadFiltracion': _txt('capacidadFiltracion'),
      'sistemaDesinfeccion': _txt('sistemaDesinfeccion'),
      'horarioFuncionamiento': _txt('horarioFuncionamiento'),
      'observaciones': _txt('observaciones'),
      'operariosIds': _operarios.toList(),
      'supervisorId': _supervisorId,
    }..removeWhere((k, v) => v == null && !['supervisorId'].contains(k));
    setState(() => _guardando = true);
    try {
      final respuesta = _edicion
          ? await _api.actualizar(widget.ficha!.id, {
              ...datos,
              'version': widget.ficha!.version,
            })
          : await _api.crear({...datos, 'conjuntoId': _conjuntoId});
      final advertencias = (respuesta['advertencias'] as List? ?? const [])
          .map((e) => '$e')
          .toList();
      if (!mounted) return;
      AppFeedback.showInfo(
        context,
        title: 'Guardado',
        message: advertencias.isEmpty
            ? 'Ficha guardada.'
            : advertencias.join('\n'),
      );
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) {
        AppFeedback.showError(context, message: AppError.messageOf(e));
      }
    } finally {
      if (mounted) setState(() => _guardando = false);
    }
  }

  Widget _campo(
    String clave,
    String etiqueta, {
    bool numero = false,
    bool requerido = false,
    int lineas = 1,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: TextFormField(
      controller: _c[clave],
      keyboardType: numero
          ? const TextInputType.numberWithOptions(decimal: true)
          : null,
      minLines: lineas,
      maxLines: lineas == 1 ? 1 : lineas + 2,
      decoration: InputDecoration(labelText: etiqueta),
      validator: (v) {
        final t = (v ?? '').trim();
        if (requerido && t.isEmpty) return 'Obligatorio';
        if (numero &&
            t.isNotEmpty &&
            (num.tryParse(t.replaceAll(',', '.')) ?? -1) <= 0) {
          return 'Debe ser mayor que cero';
        }
        return null;
      },
    ),
  );

  @override
  Widget build(BuildContext context) {
    final operariosVisibles = _conjuntoId == null
        ? _todosOperarios
        : _todosOperarios
              .where(
                (o) =>
                    o.conjuntos.contains(_conjuntoId) ||
                    _operarios.contains(o.id),
              )
              .toList();
    return Scaffold(
      appBar: AppBar(
        title: Text(
          _edicion ? 'Editar ${widget.ficha!.nombre}' : 'Nueva piscina',
        ),
      ),
      body: Form(
        key: _form,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (!_edicion)
              SearchableSelectField<String>(
                label: 'Conjunto (cliente)',
                value: _conjuntoId,
                options: _conjuntos
                    .map(
                      (c) => SearchableSelectOption(
                        value: c.nit,
                        label: c.nombre,
                        subtitle: c.nit,
                      ),
                    )
                    .toList(),
                onChanged: (v) => setState(() => _conjuntoId = v),
              ),
            const SizedBox(height: 10),
            _campo('nombre', 'Nombre (ej. Piscina adultos)', requerido: true),
            DropdownButtonFormField<String>(
              initialValue: _tipo,
              decoration: const InputDecoration(labelText: 'Tipo de estanque'),
              items:
                  const [
                        'PISCINA',
                        'PISCINA_INFANTIL',
                        'JACUZZI',
                        'CHAPOTEADERO',
                        'OTRO',
                      ]
                      .map(
                        (t) => DropdownMenuItem(
                          value: t,
                          child: Text(etiquetaEstado(t)),
                        ),
                      )
                      .toList(),
              onChanged: (v) => setState(() => _tipo = v ?? _tipo),
            ),
            const SizedBox(height: 10),
            DropdownButtonFormField<String>(
              initialValue: _forma,
              decoration: const InputDecoration(labelText: 'Forma'),
              items: const ['RECTANGULAR', 'CIRCULAR', 'IRREGULAR']
                  .map(
                    (t) => DropdownMenuItem(
                      value: t,
                      child: Text(etiquetaEstado(t)),
                    ),
                  )
                  .toList(),
              onChanged: (v) => setState(() => _forma = v ?? _forma),
            ),
            const SizedBox(height: 10),
            if (_forma == 'RECTANGULAR') ...[
              _campo('largoM', 'Largo (m)', numero: true),
              _campo('anchoM', 'Ancho (m)', numero: true),
            ],
            if (_forma == 'CIRCULAR')
              _campo('diametroM', 'Diámetro (m)', numero: true),
            _campo('profundidadMinM', 'Profundidad mínima (m)', numero: true),
            _campo('profundidadMaxM', 'Profundidad máxima (m)', numero: true),
            _campo(
              'profundidadPromedioM',
              'Profundidad promedio (m)',
              numero: true,
            ),
            _zonasEditor(),
            const Divider(height: 28),
            _campo('revestimiento', 'Revestimiento'),
            _campo('sistemaFiltracion', 'Sistema de filtración'),
            _campo('bombas', 'Bombas'),
            _campo('capacidadFiltracion', 'Capacidad de filtración'),
            _campo('sistemaDesinfeccion', 'Sistema de desinfección'),
            _campo('horarioFuncionamiento', 'Horario de funcionamiento'),
            SearchableSelectField<String>(
              label: 'Supervisor',
              value: _supervisorId,
              options: _supervisores
                  .map(
                    (s) => SearchableSelectOption(value: s.id, label: s.nombre),
                  )
                  .toList(),
              onChanged: (v) => setState(() => _supervisorId = v),
            ),
            const SizedBox(height: 10),
            const Text(
              'Trabajadores asignados',
              style: TextStyle(fontWeight: FontWeight.w700),
            ),
            Wrap(
              spacing: 6,
              children: [
                for (final o in operariosVisibles)
                  FilterChip(
                    label: Text(o.nombre),
                    selected: _operarios.contains(o.id),
                    onSelected: (s) => setState(
                      () => s ? _operarios.add(o.id) : _operarios.remove(o.id),
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 10),
            _campo('observaciones', 'Observaciones técnicas', lineas: 2),
            const SizedBox(height: 12),
            FilledButton.icon(
              onPressed: _guardando ? null : _guardar,
              icon: const Icon(Icons.save),
              label: Text(_guardando ? 'Guardando…' : 'Guardar ficha'),
            ),
          ],
        ),
      ),
    );
  }

  Widget _zonasEditor() {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Zonas de profundidad (opcional)',
              style: TextStyle(fontWeight: FontWeight.w700),
            ),
            const Text(
              'Para estanques con varias profundidades. Si no conoce la superficie de una zona, déjela vacía: se reparte la superficie y el volumen queda como estimado.',
              style: TextStyle(fontSize: 12),
            ),
            for (final (i, z) in _zonas.indexed)
              Row(
                children: [
                  Expanded(
                    child: TextFormField(
                      initialValue: z.nombre,
                      decoration: const InputDecoration(labelText: 'Zona'),
                      onChanged: (v) => z.nombre = v,
                    ),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: TextFormField(
                      initialValue: z.areaM2,
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                      decoration: const InputDecoration(labelText: 'Área m²'),
                      onChanged: (v) => z.areaM2 = v.replaceAll(',', '.'),
                    ),
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: TextFormField(
                      initialValue: z.profundidadPromedioM,
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                      decoration: const InputDecoration(labelText: 'Prof. m'),
                      onChanged: (v) =>
                          z.profundidadPromedioM = v.replaceAll(',', '.'),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Quitar zona',
                    onPressed: () => setState(() => _zonas.removeAt(i)),
                    icon: const Icon(Icons.delete_outline),
                  ),
                ],
              ),
            TextButton.icon(
              onPressed: () => setState(
                () => _zonas.add(
                  ZonaPiscina(
                    nombre: 'Zona ${_zonas.length + 1}',
                    profundidadPromedioM: '',
                  ),
                ),
              ),
              icon: const Icon(Icons.add),
              label: const Text('Agregar zona'),
            ),
          ],
        ),
      ),
    );
  }
}
