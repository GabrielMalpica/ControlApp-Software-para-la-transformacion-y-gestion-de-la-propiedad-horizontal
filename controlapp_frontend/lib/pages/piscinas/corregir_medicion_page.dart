import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';

/// Formulario lleno con lo que se anotó en [m]: los parámetros de esa
/// medición, su bitácora y las observaciones. [configurados] trae los que se
/// miden hoy, para el rango y los decimales; uno que ya no se mide sale con
/// el rango con que se evaluó.
CapturaTomaPiscina capturaDeMedicion(
  MedicionVista m,
  String nombre,
  List<ParametroMedicion> configurados, {
  String tipo = '',
}) {
  final porId = {for (final p in configurados) p.id: p};
  final captura = CapturaTomaPiscina(
    FormularioPiscinaToma(
      piscinaId: m.piscinaId,
      nombre: nombre,
      tipo: tipo,
      parametros: [
        for (final r in m.resultados)
          porId[r.parametroId] ??
              ParametroMedicion.fromJson({
                'id': r.parametroId,
                'nombre': r.parametro,
                'unidad': r.unidad,
                if (r.minimo != null || r.maximo != null)
                  'rango': {'minimo': r.minimo, 'maximo': r.maximo},
              }),
      ],
    ),
  )..observaciones = m.observaciones ?? '';
  for (final l in captura.lecturas) {
    final r = m.valorDe(l.parametro.id)!;
    l.estado = switch (r.estadoDato) {
      'MEDIDO' => EstadoDato.medido,
      'INVALIDO' => EstadoDato.invalido,
      _ => EstadoDato.noMedido,
    };
    if (r.medido) l.valor = '${r.valor}'.replaceAll('.', ',');
    l.motivo = r.motivo ?? '';
  }
  final o = m.operacion;
  if (o != null) {
    String txt(String k) => o[k] == null ? '' : '${o[k]}'.replaceAll('.', ',');
    captura.bitacora
      ..banistas = txt('banistas')
      ..retrolavado = o['retrolavado'] as bool?
      ..retrolavadoMin = txt('retrolavadoMin')
      ..horasBomba = txt('horasBomba')
      ..aguaReposicionM3 = txt('aguaReposicionM3')
      ..presionFiltro = txt('presionFiltro')
      ..fondoVisible = o['fondoVisible'] as bool?
      ..averias = '${o['averias'] ?? ''}'
      ..mantenimientos = '${o['mantenimientos'] ?? ''}';
  }
  return captura;
}

/// Corrige una medición mal anotada. La original no se borra: queda anulada
/// con el motivo y se registra otra con la misma fecha, actividad y persona.
/// Devuelve true si se guardó.
class CorregirMedicionPage extends StatefulWidget {
  const CorregirMedicionPage({
    super.key,
    required this.medicion,
    required this.piscinaNombre,
    this.api,
  });

  final MedicionVista medicion;
  final String piscinaNombre;
  final PiscinasApi? api;

  @override
  State<CorregirMedicionPage> createState() => _CorregirMedicionPageState();
}

class _CorregirMedicionPageState extends State<CorregirMedicionPage> {
  late final PiscinasApi _api = widget.api ?? PiscinasApi();
  final _motivo = TextEditingController();
  CapturaTomaPiscina? _captura;
  List<ParametroMedicion> _faltantes = const [];
  bool _cargando = true;
  bool _guardando = false;
  bool _mostrarErrores = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  @override
  void dispose() {
    _motivo.dispose();
    super.dispose();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      // El formulario pide el permiso de medir; quien solo verifica corrige
      // con los parámetros de la medición.
      Map<String, dynamic> datos = const {};
      try {
        datos = await _api.formularioMedicionCrudo(widget.medicion.piscinaId);
      } catch (_) {}
      final configurados = listaMapas(
        datos['parametros'],
      ).map(ParametroMedicion.fromJson).toList();
      if (!mounted) return;
      setState(() {
        _captura = capturaDeMedicion(
          widget.medicion,
          widget.piscinaNombre,
          configurados,
          tipo: '${mapa(datos['piscina'])['tipo'] ?? ''}',
        );
        _faltantes = configurados
            .where((p) => widget.medicion.valorDe(p.id) == null)
            .toList();
      });
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  void _agregar(ParametroMedicion p) {
    setState(() {
      _captura!.lecturas.add(LecturaCaptura(p));
      _faltantes = _faltantes.where((x) => x.id != p.id).toList();
    });
  }

  Future<void> _guardar() async {
    final c = _captura!;
    setState(() => _mostrarErrores = true);
    final errores = [
      ...c.errores,
      if (_motivo.text.trim().length < 5) 'Escribe por qué se corrige.',
    ];
    if (errores.isNotEmpty) {
      AppFeedback.showError(context, message: errores.first);
      return;
    }
    setState(() => _guardando = true);
    try {
      await _api.corregirMedicion(
        widget.medicion.id,
        motivo: _motivo.text.trim(),
        lecturas: c.lecturas,
        operacion: c.bitacora.vacia ? null : c.bitacora.toJson(),
        observaciones: c.observaciones.trim(),
      );
      if (!mounted) return;
      AppFeedback.showInfo(
        context,
        title: 'Listo',
        message: 'Medición corregida. La anterior quedó anulada.',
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

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        foregroundColor: Colors.white,
        title: const Text('Corregir medición'),
      ),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: _captura == null ? const SizedBox.shrink() : _formulario(),
      ),
    );
  }

  Widget _formulario() {
    final m = widget.medicion;
    final sinMotivo = _mostrarErrores && _motivo.text.trim().length < 5;
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 760),
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Text(
              'Medición del ${formatoFecha(m.fechaHora, conHora: true)}'
              '${m.medidaPor == null ? '' : ' · ${m.medidaPor}'}',
              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
            ),
            const SizedBox(height: 4),
            const Text(
              'La medición original no se borra: queda anulada con el motivo, y esta toma su lugar con la misma fecha y persona.',
              style: TextStyle(color: AppTheme.textMuted),
            ),
            const SizedBox(height: 14),
            TextField(
              controller: _motivo,
              maxLength: 400,
              minLines: 1,
              maxLines: 3,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                labelText: '¿Por qué se corrige?',
                helperText: 'Ejemplo: se anotó 74 en vez de 7,4.',
                errorText: sinMotivo ? 'Escribe por qué se corrige.' : null,
                counterText: '',
              ),
            ),
            const SizedBox(height: 14),
            FormularioTomaParametros(
              deAntes: true,
              capturas: [_captura!],
              mostrarErrores: _mostrarErrores,
              onCambio: () => setState(() {}),
            ),
            if (_faltantes.isNotEmpty) ...[
              const Text(
                '¿Faltó alguno?',
                style: TextStyle(fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final p in _faltantes)
                    ActionChip(
                      avatar: const Icon(Icons.add, size: 18),
                      label: Text(p.nombre),
                      onPressed: () => _agregar(p),
                    ),
                ],
              ),
              const SizedBox(height: 14),
            ],
            FilledButton.icon(
              onPressed: _guardando ? null : _guardar,
              icon: _guardando
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.check),
              label: Text(_guardando ? 'Guardando…' : 'Guardar corrección'),
            ),
            const SizedBox(height: 24),
          ],
        ),
      ),
    );
  }
}
