import 'dart:math';

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'package:flutter_application_1/api/api_error.dart';
import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/evidencia_adjunto_model.dart';
import 'package:flutter_application_1/model/medicion_pendiente_model.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/offline/cierre_tarea_offline_store.dart';
import 'package:flutter_application_1/service/offline/connectivity_service.dart';
import 'package:flutter_application_1/service/offline/error_classifier.dart';
import 'package:flutter_application_1/service/offline/evidencia_persistencia.dart';
import 'package:flutter_application_1/service/offline/piscinas_sin_senal.dart';
import 'package:flutter_application_1/service/offline/tarea_sync_engine.dart';
import 'package:flutter_application_1/service/reloj_confiable.dart';
import 'package:flutter_application_1/service/session_service.dart';
import 'package:flutter_application_1/service/tarea_cierre_service.dart'
    show SinSenalConocida;
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Registro de mediciones en una sola pantalla, pensado para el celular:
/// por parámetro, el valor o "No medido" / "Inválido" (cero es un valor
/// medido). El sistema evalúa y, si algo sale fuera de rango, crea la alerta
/// y la corrección. El identificador del envío evita duplicados al reintentar.
///
/// Sin señal (o si el envío falla por red, servidor o sesión) la medición se
/// guarda en el teléfono con su hora y sus fotos y la cola la envía sola
/// (`TareaSyncEngine`); los parámetros salen de la copia guardada.
class RegistrarMedicionPage extends StatefulWidget {
  const RegistrarMedicionPage({
    super.key,
    required this.piscinaId,
    required this.nombre,
  });

  final int piscinaId;
  final String nombre;

  @override
  State<RegistrarMedicionPage> createState() => _RegistrarMedicionPageState();
}

class _RegistrarMedicionPageState extends State<RegistrarMedicionPage> {
  final PiscinasApi _api = PiscinasApi();
  final TextEditingController _observaciones = TextEditingController();
  final TextEditingController _equipo = TextEditingController();
  final Map<int, TextEditingController> _valores = {};
  List<LecturaCaptura> _lecturas = const [];
  List<ArchivoSubida> _fotos = const [];
  bool _cargando = true;
  bool _enviando = false;
  bool _mostrarErrores = false;
  String? _error;
  Map<String, dynamic>? _resultado;
  DateTime? _copiaDel;
  bool _guardadaEnTelefono = false;
  // Mismo id en los reintentos de este formulario: el backend no duplica.
  late final String _clienteMedicionId =
      'med-${widget.piscinaId}-${DateTime.now().millisecondsSinceEpoch}-${Random.secure().nextInt(1 << 30)}';

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  @override
  void dispose() {
    _observaciones.dispose();
    _equipo.dispose();
    for (final c in _valores.values) {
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
      final lectura = await PiscinasSinSenal.instance.formulario(
        widget.piscinaId,
      );
      final parametros = listaMapas(
        lectura.datos['parametros'],
      ).map(ParametroMedicion.fromJson).toList();
      if (!mounted) return;
      setState(() {
        _copiaDel = lectura.copiaDel;
        _lecturas = parametros.map(LecturaCaptura.new).toList();
        for (final l in _lecturas) {
          _valores[l.parametro.id] = TextEditingController();
        }
      });
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _enviar() async {
    setState(() => _mostrarErrores = true);
    for (final l in _lecturas) {
      l.valor = _valores[l.parametro.id]!.text;
    }
    final conError = _lecturas.where((l) => l.error != null).toList();
    if (conError.isNotEmpty) {
      AppFeedback.showError(
        context,
        message:
            'Revise: ${conError.map((l) => l.parametro.nombre).join(', ')}.',
      );
      return;
    }
    if (_lecturas.isEmpty) return;
    setState(() => _enviando = true);
    final ahora = DateTime.now();
    final medicion = MedicionPendiente(
      clienteMedicionId: _clienteMedicionId,
      usuarioId: (await SessionService().getUserId())?.trim() ?? '',
      piscinaId: widget.piscinaId,
      piscinaNombre: widget.nombre,
      resultados: _lecturas.map((l) => l.toJson()).toList(),
      observaciones: _observaciones.text.trim().isEmpty
          ? null
          : _observaciones.text.trim(),
      equipo: _equipo.text.trim().isEmpty ? null : _equipo.text.trim(),
      fechaHoraLocal: ahora,
      fechaHoraEstimada: await RelojConfiable.instance.estimarAhora(),
      creadoEn: ahora,
    );
    final fotos = _fotos
        .map((f) => EvidenciaAdjunto(nombre: f.nombre, bytes: f.bytes))
        .toList();
    try {
      // La app ya sabe que no hay señal: se guarda sin hacer esperar.
      if (!kIsWeb && !ConnectivityService.instance.enLinea.value) {
        throw const SinSenalConocida();
      }
      final resultado = await _api.enviarMedicion(medicion, fotos);
      if (mounted) setState(() => _resultado = resultado);
    } catch (e) {
      // Un rechazo del servidor por el contenido se muestra ya; red,
      // servidor, sesión o app desactualizada: se guarda y se envía sola.
      if (clasificarError(e) == ClaseError.negocio ||
          medicion.usuarioId.isEmpty) {
        if (mounted) {
          AppFeedback.showError(
            context,
            message: e is ApiError
                ? e.mensaje
                : AppError.messageOf(
                    e,
                    fallback:
                        'No se pudo enviar. Puede reintentar: no se duplicará.',
                  ),
          );
        }
      } else {
        await _guardarEnTelefono(medicion, fotos);
      }
    } finally {
      if (mounted) setState(() => _enviando = false);
    }
  }

  Future<void> _guardarEnTelefono(
    MedicionPendiente medicion,
    List<EvidenciaAdjunto> fotos,
  ) async {
    try {
      final guardadas = await EvidenciaPersistencia.persistir(
        clienteCierreId: medicion.clienteMedicionId,
        evidencias: fotos,
      );
      await CierreTareaOfflineStore.instance.guardarMedicion(
        MedicionPendiente(
          clienteMedicionId: medicion.clienteMedicionId,
          usuarioId: medicion.usuarioId,
          piscinaId: medicion.piscinaId,
          piscinaNombre: medicion.piscinaNombre,
          resultados: medicion.resultados,
          observaciones: medicion.observaciones,
          equipo: medicion.equipo,
          fechaHoraLocal: medicion.fechaHoraLocal,
          fechaHoraEstimada: medicion.fechaHoraEstimada,
          fotos: guardadas,
          creadoEn: medicion.creadoEn,
        ),
      );
      await TareaSyncEngine.instance.programarEnvio();
      if (mounted) setState(() => _guardadaEnTelefono = true);
    } catch (e) {
      if (mounted) {
        AppFeedback.showError(
          context,
          message:
              'No se pudo enviar ni guardar en el teléfono: ${AppError.messageOf(e)}',
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text('Medición · ${widget.nombre}')),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: _guardadaEnTelefono
            ? _vistaGuardada()
            : _resultado != null
            ? _vistaResultado()
            : _formulario(),
      ),
    );
  }

  Widget _formulario() {
    if (_lecturas.isEmpty) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text('Esta piscina no tiene parámetros configurados.'),
        ),
      );
    }
    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        if (_copiaDel != null)
          Card(
            color: const Color(0xFFFFF8DB),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Text(PiscinasSinSenal.avisoCopia(_copiaDel!)),
            ),
          ),
        for (final l in _lecturas) _tarjetaParametro(l),
        const SizedBox(height: 8),
        TextField(
          controller: _equipo,
          decoration: const InputDecoration(
            labelText: 'Equipo o kit usado (opcional)',
          ),
        ),
        const SizedBox(height: 8),
        TextField(
          controller: _observaciones,
          minLines: 2,
          maxLines: 4,
          decoration: const InputDecoration(
            labelText: 'Observaciones (opcional)',
          ),
        ),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          onPressed: () async {
            final fotos = await elegirArchivos();
            if (fotos.isNotEmpty && mounted) {
              setState(() => _fotos = [..._fotos, ...fotos].take(6).toList());
            }
          },
          icon: const Icon(Icons.photo_camera_outlined),
          label: Text(
            _fotos.isEmpty
                ? 'Agregar fotos (opcional)'
                : '${_fotos.length} foto(s) — agregar más',
          ),
        ),
        const SizedBox(height: 16),
        FilledButton.icon(
          onPressed: _enviando ? null : _enviar,
          icon: _enviando
              ? const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.send),
          label: Text(_enviando ? 'Enviando…' : 'Enviar medición'),
        ),
        const SizedBox(height: 24),
      ],
    );
  }

  Widget _tarjetaParametro(LecturaCaptura l) {
    final p = l.parametro;
    final ultima = p.ultimaLectura;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    p.nombre,
                    style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 16,
                    ),
                  ),
                ),
                if (p.obligatorio)
                  const Text('Obligatorio', style: TextStyle(fontSize: 12)),
              ],
            ),
            Text(p.rangoTexto, style: const TextStyle(fontSize: 12)),
            if (ultima != null)
              Text(
                'Última: ${ultima['valor']} ${p.unidad} · ${formatoFecha(ultima['fechaHora'], conHora: true)}',
                style: const TextStyle(fontSize: 12),
              ),
            const SizedBox(height: 8),
            SegmentedButton<EstadoDato>(
              segments: const [
                ButtonSegment(value: EstadoDato.medido, label: Text('Medido')),
                ButtonSegment(
                  value: EstadoDato.noMedido,
                  label: Text('No medido'),
                ),
                ButtonSegment(
                  value: EstadoDato.invalido,
                  label: Text('Inválido'),
                ),
              ],
              selected: {l.estado},
              onSelectionChanged: (s) => setState(() => l.estado = s.first),
            ),
            if (l.estado == EstadoDato.medido) ...[
              const SizedBox(height: 8),
              TextField(
                controller: _valores[p.id],
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                inputFormatters: [
                  FilteringTextInputFormatter.allow(RegExp(r'[0-9.,]')),
                ],
                decoration: InputDecoration(
                  labelText: 'Resultado',
                  suffixText: p.unidad,
                  errorText: _mostrarErrores
                      ? (l..valor = _valores[p.id]!.text).error
                      : null,
                ),
                onChanged: (_) => _mostrarErrores ? setState(() {}) : null,
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _vistaGuardada() {
    return ListView(
      padding: const EdgeInsets.all(24),
      children: [
        const Icon(Icons.cloud_upload_outlined, size: 56, color: Colors.orange),
        const SizedBox(height: 12),
        const Text(
          'Medición guardada en el teléfono',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 8),
        const Text(
          'No había señal (o el servidor no respondió). Se enviará sola, con la hora en que la hizo, '
          'apenas vuelva la conexión, aunque cierre la app. Al llegar, el sistema la evalúa y, si algo '
          'está fuera de rango, crea la corrección.',
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 8),
        const Text(
          'Puede ver lo pendiente en el aviso "guardados en el teléfono" de su panel.',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 12),
        ),
        const SizedBox(height: 16),
        FilledButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Listo'),
        ),
      ],
    );
  }

  Widget _vistaResultado() {
    final medicion = mapa(_resultado!['medicion']);
    final resultados = listaMapas(medicion['resultados']);
    final alertas = listaMapas(_resultado!['alertasAbiertas']);
    final recomendaciones =
        (_resultado!['recomendaciones'] as List? ?? const [])
            .map((e) => '$e')
            .toList();
    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        Text(
          _resultado!['duplicada'] == true
              ? 'Esta medición ya estaba registrada.'
              : 'Medición registrada',
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 8),
        for (final r in resultados)
          Card(
            child: ListTile(
              title: Text(
                '${r['parametro']}: ${r['valor'] ?? etiquetaEstado('${r['estadoDato']}')} ${r['valor'] == null ? '' : r['unidad']}',
              ),
              subtitle: Text('${r['mensaje'] ?? ''}'),
              trailing: SemaforoChip('${r['semaforo']}'),
            ),
          ),
        if (recomendaciones.isNotEmpty) ...[
          const SizedBox(height: 8),
          const Text(
            'Recomendaciones',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          for (final r in recomendaciones)
            ListTile(leading: const Icon(Icons.info_outline), title: Text(r)),
        ],
        if (alertas.isNotEmpty) ...[
          const SizedBox(height: 8),
          const Text(
            'Alertas abiertas de esta piscina',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          for (final a in alertas)
            Card(
              child: ListTile(
                leading: SemaforoChip('${a['nivel']}'),
                title: Text('${a['mensaje']}'),
                subtitle: Text(_textoTratamiento(mapa(a['tratamiento']))),
              ),
            ),
        ],
        const SizedBox(height: 16),
        FilledButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Listo'),
        ),
      ],
    );
  }

  String _textoTratamiento(Map<String, dynamic> t) {
    if (t.isEmpty) return 'Sin tratamiento todavía.';
    switch (t['estadoVisible']) {
      case 'AUTORIZADO':
        return 'Corrección autorizada: ${t['cantidadAutorizada']} ${t['unidad'] ?? ''} de ${t['producto']}. Está en "Mis actividades".';
      case 'PENDIENTE_APROBACION':
        return 'Tratamiento propuesto, esperando aprobación del supervisor.';
      case 'REVISION_TECNICA':
        return 'Requiere revisión técnica: ${t['motivoRevision'] ?? ''}';
      case 'PENDIENTE_VERIFICACION':
        return 'Tratamiento aplicado: falta verificar con una nueva medición.';
      default:
        return etiquetaEstado('${t['estadoVisible']}');
    }
  }
}
