import 'dart:math' as math;

import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/inventario_api.dart';
import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/inventario_item_model.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';
import 'package:flutter_application_1/widgets/piscinas/insumos_usados.dart';

/// Motivos frecuentes de una toma registrada después.
const motivosTomaTardia = [
  'Se midió pero no se registró en la app',
  'Se anotó en papel',
  'No había señal en el sitio',
  'Se cerró la actividad sin llenar la toma',
];

typedef CargarInventarioConjunto =
    Future<List<InventarioItemResponse>> Function(String nit);

/// Días hacia atrás que acepta el servidor para una toma atrasada.
const diasTomaTardia = 45;

/// El gerente (o jefe o supervisor) registra la toma de parámetros que quedó
/// sin hacer en una actividad: cuándo se midió, quién midió y por qué se
/// registra después. Queda marcada como "Registrada después".
class TomaTardiaPage extends StatefulWidget {
  const TomaTardiaPage({
    super.key,
    required this.pendiente,
    this.api,
    this.cargarInventario,
  });

  final TomaPendiente pendiente;
  final PiscinasApi? api;

  /// Inventario del conjunto por NIT (pruebas). Por defecto, el de la API.
  final CargarInventarioConjunto? cargarInventario;

  @override
  State<TomaTardiaPage> createState() => _TomaTardiaPageState();
}

class _TomaTardiaPageState extends State<TomaTardiaPage> {
  late final PiscinasApi _api = widget.api ?? PiscinasApi();
  final _motivo = TextEditingController();

  List<CapturaTomaPiscina>? _capturas;
  bool _cargando = true;
  String? _error;
  late DateTime _fechaHora = _limitar(widget.pendiente.horaSugerida);
  String? _medidaPorId;
  late bool _cerrarTarea = widget.pendiente.vencidaSinCerrar;
  bool _mostrarErrores = false;
  bool _enviando = false;

  final _insumos = InsumosUsadosCaptura();
  List<InventarioItemResponse> _inventario = const [];
  bool _inventarioFallo = false;

  /// Piscinas ya guardadas en este intento (si una falla, no se repiten).
  final Set<int> _guardadas = {};

  @override
  void initState() {
    super.initState();
    final operarios = widget.pendiente.operarios;
    if (operarios.length == 1) _medidaPorId = operarios.single.id;
    _cargar();
    if (widget.pendiente.vencidaSinCerrar) _cargarInventario();
  }

  @override
  void dispose() {
    _motivo.dispose();
    _insumos.dispose();
    super.dispose();
  }

  /// Los químicos solo salen del inventario al cerrar la actividad.
  bool get _pideInsumos =>
      widget.pendiente.vencidaSinCerrar && _cerrarTarea && _guardadas.isEmpty;

  /// Aparte del formulario: si falla, la toma se puede guardar igual.
  Future<void> _cargarInventario() async {
    final cargar =
        widget.cargarInventario ?? InventarioApi().listarInventarioConjunto;
    setState(() => _inventarioFallo = false);
    try {
      final items = await cargar(widget.pendiente.conjuntoNit);
      if (mounted) {
        setState(
          () => _inventario = items.where((x) => x.cantidad > 0).toList(),
        );
      }
    } catch (_) {
      if (mounted) setState(() => _inventarioFallo = true);
    }
  }

  static DateTime _limitar(DateTime f) {
    final ahora = DateTime.now();
    final minimo = ahora.subtract(const Duration(days: diasTomaTardia));
    if (f.isAfter(ahora)) return ahora;
    if (f.isBefore(minimo)) return minimo.add(const Duration(minutes: 5));
    return f;
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final datos = await _api.formularioTomaCrudo(widget.pendiente.tareaId);
      final faltan = widget.pendiente.piscinasFaltantes
          .map((p) => p.id)
          .toSet();
      final capturas = listaMapas(datos['piscinas'])
          .map(FormularioPiscinaToma.fromJson)
          .where((f) => !f.yaRegistrada && faltan.contains(f.piscinaId))
          .map(CapturaTomaPiscina.new)
          .toList();
      if (mounted) setState(() => _capturas = capturas);
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _elegirFecha() async {
    final ahora = DateTime.now();
    final dia = await showDatePicker(
      context: context,
      initialDate: _fechaHora,
      firstDate: ahora.subtract(const Duration(days: diasTomaTardia - 1)),
      lastDate: ahora,
      helpText: '¿Qué día se midió?',
    );
    if (dia == null || !mounted) return;
    final hora = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(_fechaHora),
      helpText: '¿A qué hora?',
    );
    if (hora == null) return;
    setState(
      () => _fechaHora = _limitar(
        DateTime(dia.year, dia.month, dia.day, hora.hour, hora.minute),
      ),
    );
  }

  List<CapturaTomaPiscina> get _porGuardar => (_capturas ?? [])
      .where(
        (c) => !c.sinParametros && !_guardadas.contains(c.formulario.piscinaId),
      )
      .toList();

  Future<void> _guardar() async {
    final motivo = _motivo.text.trim();
    final errores = <String>[
      if (motivo.length < 5) 'Escribe por qué se registra después.',
      ...erroresToma(_porGuardar),
      if (_pideInsumos) ?_insumos.error(_inventario),
    ];
    if (errores.isNotEmpty) {
      setState(() => _mostrarErrores = true);
      AppFeedback.showError(context, message: errores.first);
      return;
    }
    if (_porGuardar.isEmpty) return;
    setState(() => _enviando = true);
    var cerrar = _cerrarTarea;
    final insumos = _pideInsumos
        ? _insumos.paraEnviar(_inventario)
        : const <Map<String, num>>[];
    try {
      for (final c in _porGuardar) {
        await _api.registrarTomaTardia({
          ...c.toJson(),
          'tareaId': widget.pendiente.tareaId,
          'fechaHora': _fechaHora.toUtc().toIso8601String(),
          'medidaPorId': ?_medidaPorId,
          'motivoTardia': motivo,
          'cerrarTarea': cerrar,
          if (cerrar && insumos.isNotEmpty) 'insumosUsados': insumos,
        });
        _guardadas.add(c.formulario.piscinaId);
        // La actividad se cierra una sola vez (con la primera piscina).
        cerrar = false;
      }
      if (!mounted) return;
      AppFeedback.showInfo(
        context,
        title: 'Listo',
        message: 'La toma quedó registrada como "Registrada después".',
      );
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      // Si la actividad ya se cerró con una piscina, no se vuelve a pedir.
      if (_guardadas.isNotEmpty) _cerrarTarea = false;
      AppFeedback.showError(context, message: AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _enviando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.pendiente;
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        foregroundColor: Colors.white,
        title: const Text('Registrar toma atrasada'),
      ),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: ListView(
          // En pantallas anchas el formulario no pasa de 760.
          padding: EdgeInsets.fromLTRB(
            math.max(16, (MediaQuery.sizeOf(context).width - 760) / 2),
            16,
            math.max(16, (MediaQuery.sizeOf(context).width - 760) / 2),
            32,
          ),
          children: [
            _Tarjeta(
              titulo: 'Actividad',
              icono: Icons.event_note_outlined,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    p.descripcion,
                    style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 15,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    [
                      p.conjuntoNombre,
                      p.lugar,
                    ].where((t) => t.isNotEmpty).join(' · '),
                    style: const TextStyle(color: AppTheme.textMuted),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      PildoraToma(
                        texto: p.motivoTexto,
                        color: p.vencidaSinCerrar
                            ? AppTheme.red
                            : const Color(0xFFB7791F),
                      ),
                      PildoraToma(
                        texto:
                            'Programada: ${formatoFecha(p.fechaInicio, conHora: true)}',
                        color: AppTheme.textMuted,
                      ),
                      if (p.fechaCierre != null)
                        PildoraToma(
                          texto:
                              'Cerrada: ${formatoFecha(p.fechaCierre, conHora: true)}',
                          color: AppTheme.textMuted,
                        ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            _Tarjeta(
              titulo: '¿Cuándo y quién midió?',
              icono: Icons.schedule,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  OutlinedButton.icon(
                    onPressed: _enviando ? null : _elegirFecha,
                    icon: const Icon(Icons.edit_calendar_outlined),
                    label: Text(
                      'Se midió el ${formatoFecha(_fechaHora, conHora: true)}',
                    ),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Solo se aceptan tomas de los últimos 45 días.',
                    style: TextStyle(fontSize: 12, color: AppTheme.textMuted),
                  ),
                  const SizedBox(height: 18),
                  DropdownButtonFormField<String?>(
                    initialValue: _medidaPorId,
                    isExpanded: true,
                    decoration: _decoracion('¿Quién midió?'),
                    items: [
                      for (final o in p.operarios)
                        DropdownMenuItem(value: o.id, child: Text(o.nombre)),
                      const DropdownMenuItem<String?>(
                        value: null,
                        child: Text('Otra persona / no se sabe'),
                      ),
                    ],
                    onChanged: _enviando
                        ? null
                        : (v) => setState(() => _medidaPorId = v),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _motivo,
                    maxLines: 2,
                    onChanged: (_) => setState(() {}),
                    decoration: _decoracion(
                      '¿Por qué se registra después? (obligatorio)',
                      error: _mostrarErrores && _motivo.text.trim().length < 5
                          ? 'Escribe el motivo (al menos 5 letras).'
                          : null,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      for (final m in motivosTomaTardia)
                        ActionChip(
                          label: Text(m),
                          onPressed: () => setState(() => _motivo.text = m),
                        ),
                    ],
                  ),
                  if (p.vencidaSinCerrar) ...[
                    const SizedBox(height: 8),
                    SwitchListTile(
                      contentPadding: EdgeInsets.zero,
                      value: _cerrarTarea,
                      onChanged: _enviando
                          ? null
                          : (v) => setState(() => _cerrarTarea = v),
                      title: const Text(
                        'Cerrar también la actividad como hecha',
                      ),
                      subtitle: const Text(
                        'Sigue abierta en el cronograma. Se cierra con la fecha de la toma.',
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 12),
            if ((_capturas ?? []).isEmpty)
              const _Tarjeta(
                titulo: 'Parámetros',
                icono: Icons.task_alt,
                child: Text(
                  'Las piscinas de esta actividad ya tienen su toma registrada.',
                ),
              )
            else
              FormularioTomaParametros(
                deAntes: true,
                capturas: _capturas!
                    .where((c) => !_guardadas.contains(c.formulario.piscinaId))
                    .toList(),
                mostrarErrores: _mostrarErrores,
                onCambio: () => setState(() {}),
              ),
            if (_pideInsumos) ...[
              const SizedBox(height: 12),
              _Tarjeta(
                titulo: 'Químicos usados ese día (opcional)',
                icono: Icons.science_outlined,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Text(
                      'Se descuentan del inventario del conjunto y salen en el libro de la piscina.',
                      style: TextStyle(fontSize: 12, color: AppTheme.textMuted),
                    ),
                    const SizedBox(height: 10),
                    if (_inventarioFallo)
                      Align(
                        alignment: Alignment.centerLeft,
                        child: TextButton.icon(
                          onPressed: _cargarInventario,
                          icon: const Icon(Icons.refresh),
                          label: const Text(
                            'No se pudo traer el inventario. Reintentar',
                          ),
                        ),
                      )
                    else
                      InsumosUsadosEditor(
                        captura: _insumos,
                        inventario: _inventario,
                        habilitado: !_enviando,
                        error: _mostrarErrores
                            ? _insumos.error(_inventario)
                            : null,
                        onCambio: () => setState(() {}),
                      ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 16),
            FilledButton.icon(
              onPressed: _enviando || _porGuardar.isEmpty ? null : _guardar,
              style: FilledButton.styleFrom(
                minimumSize: const Size.fromHeight(52),
              ),
              icon: _enviando
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.save_outlined),
              label: const Text('Guardar toma'),
            ),
          ],
        ),
      ),
    );
  }
}

InputDecoration _decoracion(String etiqueta, {String? error}) =>
    InputDecoration(
      labelText: etiqueta,
      errorText: error,
      filled: true,
      fillColor: Colors.white,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
    );

class _Tarjeta extends StatelessWidget {
  const _Tarjeta({
    required this.titulo,
    required this.icono,
    required this.child,
  });

  final String titulo;
  final IconData icono;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    // Material (no una caja con color) para que el interruptor pinte su efecto.
    return Material(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: Colors.grey.shade300),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                CircleAvatar(
                  radius: 16,
                  backgroundColor: AppTheme.primary.withValues(alpha: 0.1),
                  child: Icon(icono, size: 18, color: AppTheme.primary),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    titulo,
                    style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 15,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            child,
          ],
        ),
      ),
    );
  }
}
