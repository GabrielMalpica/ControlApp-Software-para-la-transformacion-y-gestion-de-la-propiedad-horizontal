import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

import 'package:flutter_application_1/api/expediente_api.dart';
import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/model/expediente_laboral_model.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Lo que se llenó en el formulario de un documento laboral.
class DatosDocumento {
  const DatosDocumento({
    required this.tipo,
    required this.archivo,
    this.fechaExpedicion,
    this.fechaVencimiento,
    this.observaciones,
  });

  final TipoDocumentoLaboral tipo;
  final ArchivoSubida archivo;
  final DateTime? fechaExpedicion;
  final DateTime? fechaVencimiento;
  final String? observaciones;
}

/// Envía el documento. Con `confirmarDuplicado` la persona ya aceptó que el
/// mismo archivo está en otro expediente.
typedef EnviarDocumento =
    Future<void> Function(DatosDocumento datos, {bool confirmarDuplicado});

const int _maxBytesDocumento = 20 * 1024 * 1024;

/// Formulario para subir o reemplazar un documento: tipo, archivo (o varias
/// fotos, que se unen en un PDF), fechas y observaciones.
///
/// Con [enviar] lo sube él mismo (errores en el formulario, pregunta si el
/// archivo ya está en otro expediente) y devuelve los datos al terminar. Sin
/// [enviar] solo los devuelve (crear trabajador: se suben después).
Future<DatosDocumento?> mostrarFormularioDocumento(
  BuildContext context, {
  required List<TipoDocumentoLaboral> tipos,
  TipoDocumentoLaboral? tipoInicial,
  String titulo = 'Agregar documento',
  String accion = 'Subir',
  EnviarDocumento? enviar,
  DatosDocumento? inicial,
}) {
  return showModalBottomSheet<DatosDocumento>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (_) => FormularioDocumento(
      tipos: tipos,
      tipoInicial: tipoInicial ?? inicial?.tipo,
      titulo: titulo,
      accion: accion,
      enviar: enviar,
      inicial: inicial,
    ),
  );
}

class FormularioDocumento extends StatefulWidget {
  const FormularioDocumento({
    super.key,
    required this.tipos,
    required this.titulo,
    required this.accion,
    this.tipoInicial,
    this.enviar,
    this.inicial,
  });

  final List<TipoDocumentoLaboral> tipos;
  final TipoDocumentoLaboral? tipoInicial;
  final String titulo;
  final String accion;
  final EnviarDocumento? enviar;
  final DatosDocumento? inicial;

  @override
  State<FormularioDocumento> createState() => _FormularioDocumentoState();
}

class _FormularioDocumentoState extends State<FormularioDocumento> {
  TipoDocumentoLaboral? _tipo;
  final List<ArchivoSubida> _archivos = [];
  DateTime? _expedicion;
  DateTime? _vencimiento;
  final TextEditingController _observaciones = TextEditingController();
  bool _enviando = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final inicial = widget.inicial;
    _tipo =
        widget.tipoInicial ??
        (widget.tipos.length == 1 ? widget.tipos.first : null);
    if (inicial != null) {
      _archivos.add(inicial.archivo);
      _expedicion = inicial.fechaExpedicion;
      _vencimiento = inicial.fechaVencimiento;
      _observaciones.text = inicial.observaciones ?? '';
    }
  }

  @override
  void dispose() {
    _observaciones.dispose();
    super.dispose();
  }

  bool get _hayPdf =>
      _archivos.any((a) => a.nombre.toLowerCase().endsWith('.pdf'));

  Future<void> _elegirArchivo() async {
    final elegidos = await elegirArchivos(soloImagenes: false, varios: true);
    if (elegidos.isEmpty || !mounted) return;
    _agregar(elegidos);
  }

  Future<void> _tomarFoto() async {
    try {
      final foto = await ImagePicker().pickImage(
        source: ImageSource.camera,
        maxWidth: 2200,
        maxHeight: 2200,
        imageQuality: 85,
      );
      if (foto == null || !mounted) return;
      final bytes = await foto.readAsBytes();
      final nombre = foto.name.trim().isEmpty
          ? 'foto-${DateTime.now().millisecondsSinceEpoch}.jpg'
          : foto.name;
      _agregar([ArchivoSubida(nombre: nombre, bytes: bytes)]);
    } catch (e) {
      if (mounted) {
        setState(
          () => _error = AppError.messageOf(
            e,
            fallback: 'No se pudo abrir la cámara.',
          ),
        );
      }
    }
  }

  void _agregar(List<ArchivoSubida> nuevos) {
    setState(() {
      _error = null;
      final pdfs = nuevos.where((a) => a.nombre.toLowerCase().endsWith('.pdf'));
      if (pdfs.isNotEmpty) {
        // Un PDF va solo: reemplaza lo que hubiera.
        _archivos
          ..clear()
          ..add(pdfs.first);
        if (nuevos.length > 1) {
          _error = 'Un PDF se sube solo; se dejó "${pdfs.first.nombre}".';
        }
        return;
      }
      if (_hayPdf) _archivos.clear();
      _archivos.addAll(nuevos);
    });
  }

  Future<DateTime?> _elegirFecha(DateTime? actual, {bool futura = true}) {
    final hoy = DateTime.now();
    return showDatePicker(
      context: context,
      initialDate: actual ?? hoy,
      firstDate: DateTime(1950),
      lastDate: futura ? DateTime(hoy.year + 30) : hoy,
    );
  }

  /// El archivo a subir: el único, o las fotos unidas en un PDF.
  Future<ArchivoSubida> _archivoFinal() async {
    if (_archivos.length == 1) return _archivos.first;
    final doc = pw.Document();
    for (final foto in _archivos) {
      final imagen = pw.MemoryImage(foto.bytes);
      doc.addPage(
        pw.Page(
          pageFormat: PdfPageFormat.a4,
          margin: const pw.EdgeInsets.all(24),
          build: (_) =>
              pw.Center(child: pw.Image(imagen, fit: pw.BoxFit.contain)),
        ),
      );
    }
    final base = (_tipo?.nombre ?? 'documento')
        .replaceAll(RegExp(r'[\\/:*?"<>|]'), '-')
        .trim();
    return ArchivoSubida(nombre: '$base.pdf', bytes: await doc.save());
  }

  String? _validar() {
    if (_tipo == null) return 'Escoge el tipo de documento.';
    if (_archivos.isEmpty) return 'Adjunta el archivo (PDF, JPG o PNG).';
    if (_tipo!.manejaVencimiento && _vencimiento == null) {
      return 'Este documento vence: escribe la fecha de vencimiento.';
    }
    if (_expedicion != null &&
        _vencimiento != null &&
        _vencimiento!.isBefore(_expedicion!)) {
      return 'El vencimiento no puede ser antes de la expedición.';
    }
    return null;
  }

  Future<void> _guardar() async {
    final problema = _validar();
    if (problema != null) {
      setState(() => _error = problema);
      return;
    }
    setState(() {
      _enviando = true;
      _error = null;
    });
    try {
      final archivo = await _archivoFinal();
      if (archivo.bytes.length > _maxBytesDocumento) {
        throw const ErrorModulo(
          'El archivo pesa más de 20 MB. Escanéalo con menos resolución o '
          'súbelo por partes.',
          status: 413,
        );
      }
      final datos = DatosDocumento(
        tipo: _tipo!,
        archivo: archivo,
        fechaExpedicion: _expedicion,
        fechaVencimiento: _tipo!.manejaVencimiento ? _vencimiento : null,
        observaciones: _observaciones.text.trim().isEmpty
            ? null
            : _observaciones.text.trim(),
      );
      final enviar = widget.enviar;
      if (enviar != null) {
        try {
          await enviar(datos);
        } on ErrorModulo catch (e) {
          if (e.codigo != ExpedienteApi.duplicadoOtraPersona || !mounted) {
            rethrow;
          }
          final seguir = await confirmar(
            context,
            titulo: '¿Es el documento correcto?',
            mensaje:
                '${e.mensaje}\n\nRevisa que sea de esta persona antes de '
                'subirlo.',
            accion: 'Subirlo de todas formas',
          );
          if (!seguir) return;
          await enviar(datos, confirmarDuplicado: true);
        }
      }
      if (mounted) Navigator.pop(context, datos);
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _enviando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tipo = _tipo;
    final porCategoria = <String, List<TipoDocumentoLaboral>>{};
    for (final t in widget.tipos) {
      porCategoria.putIfAbsent(t.categoriaEtiqueta, () => []).add(t);
    }
    return Padding(
      padding: EdgeInsets.only(
        bottom: MediaQuery.of(context).viewInsets.bottom,
      ),
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              widget.titulo,
              style: Theme.of(
                context,
              ).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 16),
            if (widget.tipos.length > 1)
              DropdownButtonFormField<int>(
                initialValue: tipo?.id,
                isExpanded: true,
                decoration: const InputDecoration(
                  labelText: 'Tipo de documento',
                  border: OutlineInputBorder(),
                ),
                items: [
                  for (final entrada in porCategoria.entries)
                    for (final t in entrada.value)
                      DropdownMenuItem(
                        value: t.id,
                        child: Text(
                          '${t.nombre} · ${entrada.key}',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                ],
                onChanged: _enviando
                    ? null
                    : (id) => setState(() {
                        _tipo = widget.tipos.firstWhere((t) => t.id == id);
                        _error = null;
                      }),
              )
            else if (tipo != null)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.description_outlined),
                title: Text(
                  tipo.nombre,
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                subtitle: Text(tipo.categoriaEtiqueta),
              ),
            if (tipo?.descripcion != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(
                  tipo!.descripcion!,
                  style: TextStyle(color: AppTheme.textMuted),
                ),
              ),
            const SizedBox(height: 16),
            Text('Archivo', style: Theme.of(context).textTheme.titleSmall),
            const SizedBox(height: 8),
            for (var i = 0; i < _archivos.length; i++)
              Card(
                margin: const EdgeInsets.only(bottom: 6),
                child: ListTile(
                  dense: true,
                  leading: Icon(
                    _archivos[i].nombre.toLowerCase().endsWith('.pdf')
                        ? Icons.picture_as_pdf_outlined
                        : Icons.image_outlined,
                  ),
                  title: Text(
                    _archivos[i].nombre,
                    overflow: TextOverflow.ellipsis,
                  ),
                  subtitle: Text(tamanoLegible(_archivos[i].bytes.length)),
                  trailing: IconButton(
                    tooltip: 'Quitar ${_archivos[i].nombre}',
                    icon: const Icon(Icons.close),
                    onPressed: _enviando
                        ? null
                        : () => setState(() => _archivos.removeAt(i)),
                  ),
                ),
              ),
            if (_archivos.length > 1)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text(
                  'Las ${_archivos.length} fotos se unirán en un solo PDF, '
                  'en este orden.',
                  style: TextStyle(color: AppTheme.textMuted),
                ),
              ),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                OutlinedButton.icon(
                  onPressed: _enviando ? null : _elegirArchivo,
                  icon: const Icon(Icons.attach_file),
                  label: Text(
                    _archivos.isEmpty ? 'Elegir archivo' : 'Agregar otra foto',
                  ),
                ),
                OutlinedButton.icon(
                  onPressed: _enviando ? null : _tomarFoto,
                  icon: const Icon(Icons.photo_camera_outlined),
                  label: const Text('Tomar foto'),
                ),
              ],
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                Expanded(
                  child: _CampoFecha(
                    etiqueta: 'Fecha de expedición',
                    fecha: _expedicion,
                    onElegir: _enviando
                        ? null
                        : () async {
                            final f = await _elegirFecha(
                              _expedicion,
                              futura: false,
                            );
                            if (f != null) setState(() => _expedicion = f);
                          },
                    onBorrar: () => setState(() => _expedicion = null),
                  ),
                ),
                if (tipo?.manejaVencimiento == true) ...[
                  const SizedBox(width: 12),
                  Expanded(
                    child: _CampoFecha(
                      etiqueta: 'Vence el *',
                      fecha: _vencimiento,
                      onElegir: _enviando
                          ? null
                          : () async {
                              final f = await _elegirFecha(_vencimiento);
                              if (f != null) setState(() => _vencimiento = f);
                            },
                      onBorrar: () => setState(() => _vencimiento = null),
                    ),
                  ),
                ],
              ],
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _observaciones,
              enabled: !_enviando,
              minLines: 1,
              maxLines: 4,
              maxLength: 1000,
              decoration: const InputDecoration(
                labelText: 'Observaciones (opcional)',
                border: OutlineInputBorder(),
              ),
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text(
                  _error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(
                  onPressed: _enviando ? null : () => Navigator.pop(context),
                  child: const Text('Cancelar'),
                ),
                const SizedBox(width: 8),
                FilledButton.icon(
                  onPressed: _enviando ? null : _guardar,
                  icon: _enviando
                      ? const SizedBox.square(
                          dimension: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.cloud_upload_outlined),
                  label: Text(_enviando ? 'Enviando…' : widget.accion),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _CampoFecha extends StatelessWidget {
  const _CampoFecha({
    required this.etiqueta,
    required this.fecha,
    required this.onElegir,
    required this.onBorrar,
  });

  final String etiqueta;
  final DateTime? fecha;
  final VoidCallback? onElegir;
  final VoidCallback onBorrar;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onElegir,
      borderRadius: BorderRadius.circular(4),
      child: InputDecorator(
        decoration: InputDecoration(
          labelText: etiqueta,
          border: const OutlineInputBorder(),
          suffixIcon: fecha == null
              ? const Icon(Icons.event_outlined)
              : IconButton(
                  tooltip: 'Borrar $etiqueta',
                  icon: const Icon(Icons.close),
                  onPressed: onElegir == null ? null : onBorrar,
                ),
        ),
        child: Text(fecha == null ? 'Sin fecha' : fechaCorta(fecha)),
      ),
    );
  }
}

/// Editar fechas y observaciones de la versión vigente (sin cambiar el
/// archivo). Devuelve true si guardó.
Future<bool> editarDatosDocumento(
  BuildContext context, {
  required DocumentoLaboral documento,
  required TipoDocumentoLaboral tipo,
  required ExpedienteApi api,
}) async {
  var expedicion = documento.fechaExpedicion;
  var vencimiento = documento.fechaVencimiento;
  final observaciones = TextEditingController(text: documento.observaciones);
  final guardado = await showDialog<bool>(
    context: context,
    builder: (ctx) {
      String? error;
      var guardando = false;
      return StatefulBuilder(
        builder: (ctx, setStateDialog) {
          Future<void> elegir(bool esVencimiento) async {
            final hoy = DateTime.now();
            final actual = esVencimiento ? vencimiento : expedicion;
            final f = await showDatePicker(
              context: ctx,
              initialDate: actual ?? hoy,
              firstDate: DateTime(1950),
              lastDate: esVencimiento ? DateTime(hoy.year + 30) : hoy,
            );
            if (f == null) return;
            setStateDialog(() {
              if (esVencimiento) {
                vencimiento = f;
              } else {
                expedicion = f;
              }
            });
          }

          return AlertDialog(
            title: Text('Editar datos: ${tipo.nombre}'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _CampoFecha(
                    etiqueta: 'Fecha de expedición',
                    fecha: expedicion,
                    onElegir: guardando ? null : () => elegir(false),
                    onBorrar: () => setStateDialog(() => expedicion = null),
                  ),
                  if (tipo.manejaVencimiento) ...[
                    const SizedBox(height: 12),
                    _CampoFecha(
                      etiqueta: 'Vence el *',
                      fecha: vencimiento,
                      onElegir: guardando ? null : () => elegir(true),
                      onBorrar: () => setStateDialog(() => vencimiento = null),
                    ),
                  ],
                  const SizedBox(height: 12),
                  TextField(
                    controller: observaciones,
                    minLines: 1,
                    maxLines: 4,
                    maxLength: 1000,
                    decoration: const InputDecoration(
                      labelText: 'Observaciones',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  if (error != null)
                    Text(
                      error!,
                      style: TextStyle(color: Theme.of(ctx).colorScheme.error),
                    ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: guardando ? null : () => Navigator.pop(ctx, false),
                child: const Text('Cancelar'),
              ),
              FilledButton(
                onPressed: guardando
                    ? null
                    : () async {
                        if (tipo.manejaVencimiento && vencimiento == null) {
                          setStateDialog(
                            () => error = 'Escribe la fecha de vencimiento.',
                          );
                          return;
                        }
                        setStateDialog(() {
                          guardando = true;
                          error = null;
                        });
                        try {
                          await api.editar(
                            documento.id,
                            fechaExpedicion: expedicion,
                            fechaVencimiento: tipo.manejaVencimiento
                                ? vencimiento
                                : null,
                            observaciones: observaciones.text,
                          );
                          if (ctx.mounted) Navigator.pop(ctx, true);
                        } catch (e) {
                          setStateDialog(() {
                            guardando = false;
                            error = AppError.messageOf(e);
                          });
                        }
                      },
                child: const Text('Guardar'),
              ),
            ],
          );
        },
      );
    },
  );
  observaciones.dispose();
  return guardado ?? false;
}
