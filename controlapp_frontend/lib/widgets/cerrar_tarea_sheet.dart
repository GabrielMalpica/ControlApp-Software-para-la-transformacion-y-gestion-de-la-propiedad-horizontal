import 'package:flutter/foundation.dart'
    show TargetPlatform, defaultTargetPlatform, kIsWeb;
import 'package:flutter/material.dart';

import '../model/tarea_model.dart';
import '../model/inventario_item_model.dart';
import '../model/evidencia_adjunto_model.dart';
import '../api/evidencias_multipart.dart' show maxEvidenciasCierre;
import '../utils/pickers/clipboard_image_capture_bridge.dart';
import '../utils/pickers/galeria_evidencias.dart';
import '../utils/pickers/optimizar_imagen_bridge.dart';
import '../service/evidencia_camara_service.dart';
import 'ayuda_ubicacion.dart';
import '../utils/pickers/selected_upload_file.dart';

import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/offline/piscinas_sin_senal.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';

class CerrarTareaResult {
  final String accion;
  final String? observaciones;
  final List<Map<String, num>> insumosUsados;

  /// ✅ Evidencias listas para multipart:
  /// - Mobile/Desktop: path
  /// - Web: bytes
  final List<EvidenciaAdjunto> evidencias;

  /// Toma de parámetros (tareas de piscina con el check): una entrada por
  /// piscina, lista para el campo `tomaParametros` del cierre.
  final List<Map<String, dynamic>>? tomaParametros;

  CerrarTareaResult({
    required this.accion,
    required this.insumosUsados,
    this.observaciones,
    this.evidencias = const [],
    this.tomaParametros,
  });
}

class CerrarTareaSheet extends StatefulWidget {
  final TareaModel tarea;

  /// ✅ default seguro para evitar null/undefined
  final List<InventarioItemResponse> inventario;

  const CerrarTareaSheet({
    super.key,
    required this.tarea,
    this.inventario = const [],
  });

  @override
  State<CerrarTareaSheet> createState() => _CerrarTareaSheetState();
}

class _CerrarTareaSheetState extends State<CerrarTareaSheet> {
  final _obsCtrl = TextEditingController();
  String _accion = 'COMPLETADA';

  /// filas para consumo
  final List<_ConsumoRow> _rows = [];
  final List<EvidenciaAdjunto> _evidencias = [];

  // Toma de parámetros (tareas de piscina con el check).
  List<CapturaTomaPiscina>? _capturasToma;
  bool _cargandoToma = false;
  String? _errorToma;
  bool _erroresTomaVisibles = false;
  bool _sinToma = false;

  bool get _conToma =>
      widget.tarea.requiereTomaParametros && _accion == 'COMPLETADA';

  List<CapturaTomaPiscina> get _capturasPendientes =>
      (_capturasToma ?? []).where((c) => !c.formulario.yaRegistrada).toList();

  Future<void> _cargarToma() async {
    setState(() {
      _cargandoToma = true;
      _errorToma = null;
    });
    try {
      final lectura = await PiscinasSinSenal.instance.formularioToma(
        widget.tarea.id,
        widget.tarea.piscinasToma.map((p) => p.id).toList(),
      );
      if (!mounted) return;
      setState(() {
        _capturasToma = lectura.datos.map(CapturaTomaPiscina.new).toList();
        _sinToma = false;
      });
    } catch (e) {
      if (mounted) {
        setState(
          () => _errorToma = AppError.messageOf(
            e,
            fallback: 'No se pudo cargar el formulario de la piscina.',
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _cargandoToma = false);
    }
  }

  Widget _seccionToma() {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      margin: const EdgeInsets.only(bottom: 12),
      decoration: BoxDecoration(
        color: Colors.blue.withValues(alpha: 0.05),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: Colors.blue.withValues(alpha: 0.2)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Row(
            children: [
              Icon(Icons.water_drop_outlined),
              SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Parámetros de la piscina',
                  style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          const Text(
            'Esta tarea pide la toma de parámetros: cada parámetro se mide o se marca "No se pudo medir" con su motivo.',
            style: TextStyle(fontSize: 12),
          ),
          const SizedBox(height: 10),
          if (_cargandoToma)
            const Center(child: CircularProgressIndicator())
          else if (_capturasToma == null) ...[
            Text(
              _sinToma
                  ? 'Se cerrará sin la toma: quedará pendiente para registrarla después.'
                  : (_errorToma ?? 'No se pudo cargar el formulario.'),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                OutlinedButton.icon(
                  onPressed: _cargarToma,
                  icon: const Icon(Icons.refresh),
                  label: const Text('Reintentar'),
                ),
                if (!_sinToma)
                  TextButton(
                    onPressed: () => setState(() => _sinToma = true),
                    child: const Text('Cerrar sin la toma'),
                  ),
              ],
            ),
          ] else if (_capturasPendientes.isEmpty)
            const Text('La toma de esta tarea ya está registrada.')
          else
            FormularioTomaParametros(
              capturas: _capturasPendientes,
              mostrarErrores: _erroresTomaVisibles,
              onCambio: () => setState(() {}),
            ),
        ],
      ),
    );
  }

  bool get _esMovil =>
      defaultTargetPlatform == TargetPlatform.android ||
      defaultTargetPlatform == TargetPlatform.iOS;

  // En web (celular/tablet abriendo la app desde el navegador) usamos un
  // <input type="file" capture="environment"> que abre la cámara trasera
  // directamente; si el dispositivo no tiene cámara, el navegador degrada
  // solo a un selector de archivos normal. No podemos confiar en
  // `defaultTargetPlatform` aquí: iPadOS reporta un user-agent de
  // escritorio por defecto y se detecta como macOS, ocultando el botón.
  bool get _puedeTomarFoto => kIsWeb || _esMovil;
  bool get _puedePegarImagen => kIsWeb && ClipboardImageCapture.isSupported;

  /// Texto de stock disponible: si el insumo tiene contenido medible por
  /// unidad (ej. cada tarro = 1.8 L), muestra el total real primero (ej.
  /// "7.2 L") y el conteo entre paréntesis; si no, solo el conteo.
  String _stockLabel(InventarioItemResponse item) {
    final total = item.totalDisponibleTexto;
    if (total == null) return item.disponibleTexto;
    return '$total (${item.disponibleTexto})';
  }

  ClipboardImageDispose? _disposeClipboardListener;
  bool _esperandoPegado = false;

  @override
  void initState() {
    super.initState();
    // Si hay inventario, arrancamos con una fila para facilitar
    if (widget.inventario.isNotEmpty) _rows.add(_ConsumoRow());
    if (widget.tarea.requiereTomaParametros) _cargarToma();
    // La hora y el GPS de cada foto van en su marca de agua de auditoría.
    if (_puedeTomarFoto) EvidenciaCamara.precalentarUbicacion();
    if (_puedePegarImagen) {
      _disposeClipboardListener = ClipboardImageCapture.registerPasteListener(
        _onClipboardImagePasted,
      );
    }
  }

  @override
  void dispose() {
    _obsCtrl.dispose();
    for (final r in _rows) {
      r.qtyCtrl.dispose();
    }
    _disposeClipboardListener?.call();
    super.dispose();
  }

  Future<void> _pickEvidencias() async {
    final restantes = maxEvidenciasCierre - _evidencias.length;
    if (restantes <= 0) {
      _avisarMaximo();
      return;
    }
    // Web: selector de archivos (fotos y PDF) con bytes. App: galería de
    // fotos reducidas a 1920 px como JPG. En ambos casos se lee la hora de
    // toma del EXIF.
    final elegidos = await GaleriaEvidencias.elegir(maximo: restantes);
    if (elegidos.isEmpty) return;
    final optimizados = await EvidenciaCamara.prepararDeGaleria(
      elegidos.where((f) => f.hasBytes || f.hasPath),
    );
    if (!mounted) return;
    _agregarEvidencias(_evidenciasDesdeSeleccion(optimizados));
  }

  void _avisarMaximo() {
    if (!mounted) return;
    AppFeedback.showFromSnackBar(
      context,
      const SnackBar(
        content: Text(
          'Máximo $maxEvidenciasCierre evidencias por cierre. Quita alguna para agregar otra.',
        ),
      ),
    );
  }

  Future<void> _tomarFoto() async {
    if (!_puedeTomarFoto) return;

    try {
      final captura = await EvidenciaCamara.tomarFoto();
      if (captura == null) return;

      _agregarEvidencias(_evidenciasDesdeSeleccion([captura]));
    } catch (e) {
      if (!mounted) return;
      AppFeedback.showFromSnackBar(
        context,
        SnackBar(content: Text('No se pudo abrir la camara: $e')),
      );
    }
  }

  void _activarPegado() {
    setState(() => _esperandoPegado = true);
    AppFeedback.showFromSnackBar(
      context,
      const SnackBar(
        content: Text(
          'Copia la imagen y presiona Ctrl+V dentro de esta ventana para adjuntarla.',
        ),
      ),
    );
  }

  Future<void> _onClipboardImagePasted(SelectedUploadFile file) async {
    final optimizada = await OptimizadorImagen.optimizar(file);
    if (!mounted) return;
    _agregarEvidencias(_evidenciasDesdeSeleccion([optimizada]));
    setState(() => _esperandoPegado = false);
    AppFeedback.showFromSnackBar(
      context,
      const SnackBar(content: Text('Imagen pegada desde el portapapeles.')),
    );
  }

  void _agregarEvidencias(List<EvidenciaAdjunto> nuevos) {
    if (nuevos.isEmpty) {
      if (!mounted) return;
      AppFeedback.showFromSnackBar(
        context,
        const SnackBar(
          content: Text('No se pudieron leer evidencias seleccionadas.'),
        ),
      );
      return;
    }

    var sobran = false;
    setState(() {
      for (final e in nuevos) {
        if (_evidencias.length >= maxEvidenciasCierre) {
          sobran = true;
          break;
        }
        final exists = _evidencias.any((x) {
          if (!kIsWeb) return (x.path ?? '') == (e.path ?? '');
          final xl = x.bytes?.length ?? 0;
          final el = e.bytes?.length ?? 0;
          return (x.nombre == e.nombre) && (xl == el) && xl > 0;
        });
        if (!exists) _evidencias.add(e);
      }
    });
    if (sobran) _avisarMaximo();
  }

  List<EvidenciaAdjunto> _evidenciasDesdeSeleccion(
    List<SelectedUploadFile> archivos,
  ) {
    final nuevos = <EvidenciaAdjunto>[];

    for (final archivo in archivos) {
      final nombre = archivo.name.trim().isEmpty
          ? 'archivo'
          : archivo.name.trim();

      if (kIsWeb) {
        final bytes = archivo.bytes;
        if (bytes != null && bytes.isNotEmpty) {
          nuevos.add(
            EvidenciaAdjunto(
              path: null,
              nombre: nombre,
              bytes: bytes,
              captura: archivo.captura,
            ),
          );
        }
        continue;
      }

      final path = archivo.path;
      if (path != null && path.trim().isNotEmpty) {
        nuevos.add(
          EvidenciaAdjunto(
            path: path.trim(),
            nombre: nombre,
            bytes: null,
            captura: archivo.captura,
          ),
        );
      }
    }

    return nuevos;
  }

  /// El operario escribe la cantidad usada en la medida real del insumo (ej.
  /// litros) cuando el insumo la tiene configurada; aquí se convierte a la
  /// unidad de conteo (ej. tarros) que es la que de verdad se descuenta del
  /// stock. Si el insumo se cuenta simple (sin contenido medible), se manda
  /// tal cual.
  List<Map<String, num>> _buildInsumosUsados() {
    final out = <Map<String, num>>[];
    for (final r in _rows) {
      if (r.insumoId == null) continue;
      final qtyIngresada = num.tryParse(r.qtyCtrl.text.trim());
      if (qtyIngresada == null || qtyIngresada <= 0) continue;

      InventarioItemResponse? item;
      try {
        item = widget.inventario.firstWhere((x) => x.insumoId == r.insumoId);
      } catch (_) {
        item = null;
      }

      final contenido = item?.contenidoPorUnidad;
      final cantidadADescontar = (contenido != null && contenido > 0)
          ? qtyIngresada / contenido
          : qtyIngresada;

      out.add({'insumoId': r.insumoId!, 'cantidad': cantidadADescontar});
    }
    return out;
  }

  bool get _requiereObservacionNoCompletada => _accion == 'NO_COMPLETADA';

  String _displayName(EvidenciaAdjunto e) {
    // En mobile podemos mostrar filename desde path si viene, si no el nombre
    final p = e.path;
    if (p != null && p.trim().isNotEmpty) {
      final norm = p.replaceAll('\\', '/');
      final idx = norm.lastIndexOf('/');
      return idx >= 0 ? norm.substring(idx + 1) : norm;
    }
    return e.nombre;
  }

  @override
  Widget build(BuildContext context) {
    final mq = MediaQuery.of(context);
    // El framework ya empuja el sheet hacia arriba cuando aparece el
    // teclado (AnimatedPadding sobre viewInsets.bottom en showModalBottomSheet).
    // Por eso el alto máximo se calcula sobre el espacio que queda visible
    // (pantalla - teclado - status bar), no sobre el alto total de la
    // pantalla; así nunca pedimos más alto del que realmente cabe.
    final alturaVisible =
        mq.size.height - mq.viewInsets.bottom - mq.padding.top;
    // OJO: no usar `.clamp(280.0, alturaVisible)` — si alturaVisible < 280
    // (ventana angosta y corta, o teclado cubriendo casi toda la pantalla)
    // el límite inferior queda por encima del superior y Dart lanza una
    // excepción, tumbando el sheet completo antes de poder pintarlo.
    final objetivo = alturaVisible * 0.92;
    final alto = objetivo < 280.0 ? 280.0 : objetivo;
    final inv = widget.inventario; // ✅ nunca null

    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: alto),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  const Expanded(
                    child: Text(
                      'Cerrar tarea',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close),
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
              Text(
                widget.tarea.descripcion,
                style: TextStyle(color: Colors.grey.shade700),
              ),
              const SizedBox(height: 12),

              SegmentedButton<String>(
                segments: const [
                  ButtonSegment(value: 'COMPLETADA', label: Text('Completada')),
                  ButtonSegment(
                    value: 'NO_COMPLETADA',
                    label: Text('No completada'),
                  ),
                ],
                selected: {_accion},
                onSelectionChanged: (value) {
                  setState(() => _accion = value.first);
                },
              ),
              const SizedBox(height: 12),

              if (_requiereObservacionNoCompletada)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: Colors.orange.withValues(alpha: 0.08),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(
                      color: Colors.orange.withValues(alpha: 0.22),
                    ),
                  ),
                  child: const Text(
                    'Marca la tarea como no completada e indica el motivo u observación. Esto alimenta informes y gráficas.',
                    style: TextStyle(fontSize: 12),
                  ),
                ),
              if (_requiereObservacionNoCompletada) const SizedBox(height: 12),
              if (_conToma) _seccionToma(),

              Card(
                elevation: 0,
                color: Colors.amber.shade50,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        '📸 Evidencias de cierre',
                        style: TextStyle(fontWeight: FontWeight.w700),
                      ),
                      if (_puedePegarImagen && _esperandoPegado) ...[
                        const SizedBox(height: 8),
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: Colors.blue.withValues(alpha: 0.08),
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(
                              color: Colors.blue.withValues(alpha: 0.22),
                            ),
                          ),
                          child: const Text(
                            'Modo pegado activo: copia la imagen y presiona Ctrl+V mientras este panel siga abierto.',
                            style: TextStyle(fontSize: 12),
                          ),
                        ),
                      ],
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          if (_puedeTomarFoto)
                            OutlinedButton.icon(
                              onPressed: _tomarFoto,
                              icon: const Icon(Icons.photo_camera),
                              label: const Text('Tomar foto'),
                            ),
                          if (_puedePegarImagen)
                            OutlinedButton.icon(
                              onPressed: _activarPegado,
                              icon: const Icon(Icons.content_paste_rounded),
                              label: Text(
                                _esperandoPegado
                                    ? 'Esperando Ctrl+V'
                                    : 'Pegar imagen',
                              ),
                            ),
                          OutlinedButton.icon(
                            onPressed: _pickEvidencias,
                            icon: const Icon(Icons.attach_file),
                            label: const Text('Agregar archivos'),
                          ),
                          Padding(
                            padding: const EdgeInsets.symmetric(vertical: 12),
                            child: Text('${_evidencias.length} evidencia(s)'),
                          ),
                        ],
                      ),
                      if (_puedeTomarFoto) const AvisoUbicacionEvidencias(),
                      if (_evidencias.isNotEmpty) ...[
                        const SizedBox(height: 6),
                        ..._evidencias.map((e) {
                          return Row(
                            children: [
                              const Icon(Icons.insert_drive_file, size: 16),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  _displayName(e),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(fontSize: 12),
                                ),
                              ),
                              IconButton(
                                tooltip: 'Quitar',
                                onPressed: () =>
                                    setState(() => _evidencias.remove(e)),
                                icon: const Icon(Icons.close, size: 18),
                              ),
                            ],
                          );
                        }),
                      ],
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 12),

              // Maquinaria
              if (widget.tarea.maquinariasAsignadas.isNotEmpty) ...[
                const Text(
                  'Maquinaria asignada',
                  style: TextStyle(fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: widget.tarea.maquinariasAsignadas
                      .map(
                        (m) => Chip(
                          avatar: const Icon(
                            Icons.precision_manufacturing,
                            size: 18,
                          ),
                          label: Text(m.nombre),
                        ),
                      )
                      .toList(),
                ),
                const SizedBox(height: 12),
              ] else ...[
                Text(
                  'Maquinaria asignada: ninguna.',
                  style: TextStyle(fontSize: 12, color: Colors.grey.shade700),
                ),
                const SizedBox(height: 12),
              ],

              // Herramientas
              if (widget.tarea.herramientasAsignadas.isNotEmpty) ...[
                const Text(
                  'Herramientas asignadas',
                  style: TextStyle(fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 8),
                Column(
                  children: widget.tarea.herramientasAsignadas.map((h) {
                    final qty = h.cantidad;
                    final estado = (h.estado ?? '').toUpperCase();

                    return ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      leading: const Icon(Icons.handyman, size: 20),
                      title: Text(h.nombre),
                      subtitle: estado.isEmpty ? null : Text('Estado: $estado'),
                      trailing: Text('x$qty'),
                    );
                  }).toList(),
                ),
                const SizedBox(height: 12),
              ] else ...[
                Text(
                  'Herramientas asignadas: ninguna.',
                  style: TextStyle(fontSize: 12, color: Colors.grey.shade700),
                ),
                const SizedBox(height: 12),
              ],

              Row(
                children: [
                  const Text(
                    'Insumos usados',
                    style: TextStyle(fontWeight: FontWeight.w800),
                  ),
                  const Spacer(),
                  TextButton.icon(
                    onPressed: inv.isEmpty
                        ? null
                        : () => setState(() => _rows.add(_ConsumoRow())),
                    icon: const Icon(Icons.add, size: 18),
                    label: const Text('Agregar'),
                  ),
                ],
              ),

              if (inv.isEmpty)
                Text(
                  'No hay inventario disponible (o no se pudo cargar). Puedes cerrar sin insumos.',
                  style: TextStyle(color: Colors.grey.shade700),
                )
              else if (_requiereObservacionNoCompletada)
                Text(
                  'Si la tarea queda no completada no es necesario registrar consumo de insumos.',
                  style: TextStyle(color: Colors.grey.shade700),
                )
              else
                ListView.separated(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: _rows.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (_, i) {
                    final row = _rows[i];

                    InventarioItemResponse? item;
                    if (row.insumoId != null) {
                      try {
                        item = inv.firstWhere(
                          (x) => x.insumoId == row.insumoId,
                        );
                      } catch (_) {
                        item = null;
                      }
                    }

                    return Card(
                      elevation: 1,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Padding(
                        padding: const EdgeInsets.all(12),
                        child: Column(
                          children: [
                            DropdownButtonFormField<int>(
                              initialValue: row.insumoId,
                              decoration: const InputDecoration(
                                labelText: 'Insumo',
                                border: OutlineInputBorder(),
                                isDense: true,
                              ),
                              items: inv
                                  .map(
                                    (x) => DropdownMenuItem<int>(
                                      value: x.insumoId,
                                      child: Text(
                                        '${x.nombre} (${_stockLabel(x)})',
                                      ),
                                    ),
                                  )
                                  .toList(),
                              onChanged: (v) =>
                                  setState(() => row.insumoId = v),
                            ),
                            const SizedBox(height: 10),
                            TextField(
                              controller: row.qtyCtrl,
                              keyboardType:
                                  const TextInputType.numberWithOptions(
                                    decimal: true,
                                  ),
                              decoration: InputDecoration(
                                labelText: 'Cantidad usada',
                                hintText: item == null
                                    ? 'Ej: 0.5'
                                    : (item.contenidoPorUnidad != null
                                          ? 'En ${item.unidadContenido}'
                                          : 'En ${item.unidad}'),
                                border: const OutlineInputBorder(),
                                isDense: true,
                              ),
                            ),
                            const SizedBox(height: 8),
                            Row(
                              children: [
                                if (item != null)
                                  Expanded(
                                    child: Text(
                                      'Stock: ${_stockLabel(item)}',
                                      style: TextStyle(
                                        fontSize: 12,
                                        color: Colors.grey.shade700,
                                      ),
                                    ),
                                  ),
                                IconButton(
                                  tooltip: 'Quitar',
                                  onPressed: () => setState(() {
                                    row.qtyCtrl.dispose();
                                    _rows.removeAt(i);
                                  }),
                                  icon: const Icon(Icons.delete_outline),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),

              const SizedBox(height: 10),
              TextField(
                controller: _obsCtrl,
                maxLines: 3,
                decoration: InputDecoration(
                  labelText: _requiereObservacionNoCompletada
                      ? 'Motivo / observación (obligatorio)'
                      : 'Observaciones (opcional)',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 12),

              SizedBox(
                width: double.infinity,
                child: ElevatedButton.icon(
                  onPressed: () {
                    final observacion = _obsCtrl.text.trim();
                    if (_requiereObservacionNoCompletada &&
                        observacion.length < 3) {
                      AppFeedback.showFromSnackBar(
                        context,
                        const SnackBar(
                          content: Text(
                            'Debes indicar un motivo u observación de al menos 3 caracteres.',
                          ),
                        ),
                      );
                      return;
                    }
                    List<Map<String, dynamic>>? toma;
                    if (_conToma && !_sinToma) {
                      if (_cargandoToma || _capturasToma == null) {
                        AppFeedback.showFromSnackBar(
                          context,
                          const SnackBar(
                            content: Text(
                              'Falta la toma de parámetros de la piscina.',
                            ),
                          ),
                        );
                        return;
                      }
                      final errores = erroresToma(_capturasPendientes);
                      if (errores.isNotEmpty) {
                        setState(() => _erroresTomaVisibles = true);
                        AppFeedback.showFromSnackBar(
                          context,
                          SnackBar(content: Text(errores.first)),
                        );
                        return;
                      }
                      toma = tomaParaCierre(_capturasPendientes);
                    }
                    Navigator.pop(
                      context,
                      CerrarTareaResult(
                        accion: _accion,
                        insumosUsados: _requiereObservacionNoCompletada
                            ? const []
                            : _buildInsumosUsados(),
                        observaciones: observacion.isEmpty ? null : observacion,
                        evidencias: _evidencias, // ✅ listo para web+mobile
                        tomaParametros: toma,
                      ),
                    );
                  },
                  icon: const Icon(Icons.send),
                  label: Text(
                    _requiereObservacionNoCompletada
                        ? 'Marcar no completada'
                        : 'Cerrar y enviar',
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ConsumoRow {
  int? insumoId;
  final TextEditingController qtyCtrl = TextEditingController();
}
