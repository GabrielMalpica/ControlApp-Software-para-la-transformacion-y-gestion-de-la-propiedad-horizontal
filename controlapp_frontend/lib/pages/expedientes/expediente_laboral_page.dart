import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/expediente_api.dart';
import 'package:flutter_application_1/model/expediente_laboral_model.dart';
import 'package:flutter_application_1/pages/expedientes/tipos_documento_page.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/expediente/documento_expediente_acciones.dart';
import 'package:flutter_application_1/widgets/expediente/formulario_documento_sheet.dart';
import 'package:flutter_application_1/widgets/expediente/versiones_historial_sheet.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Expediente laboral de una persona: requisitos por categoría con su estado,
/// documentos vigentes (ver, descargar, reemplazar, editar datos, versiones,
/// anular) y, para quien puede anular, los anulados. Las acciones que se
/// muestran son las que el servidor dice que esta persona puede hacer.
class ExpedienteLaboralPage extends StatefulWidget {
  const ExpedienteLaboralPage({super.key, required this.usuarioId, this.api});

  final String usuarioId;

  /// Para pruebas.
  final ExpedienteApi? api;

  @override
  State<ExpedienteLaboralPage> createState() => _ExpedienteLaboralPageState();
}

class _ExpedienteLaboralPageState extends State<ExpedienteLaboralPage> {
  late final ExpedienteApi _api = widget.api ?? ExpedienteApi();
  ExpedienteLaboral? _expediente;
  bool _cargando = true;
  String? _error;
  String _filtro = 'todos';
  bool _cambio = false;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = _expediente == null;
      _error = null;
    });
    try {
      final datos = await _api.obtener(widget.usuarioId);
      if (mounted) setState(() => _expediente = datos);
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  void _listo(String mensaje) {
    _cambio = true;
    AppFeedback.showInfo(context, title: 'Listo', message: mensaje);
    _cargar();
  }

  /* ------------------------- acciones ------------------------- */

  Future<void> _agregar({TipoDocumentoLaboral? tipo}) async {
    final exp = _expediente!;
    final tipos = tipo != null ? [tipo] : exp.tiposParaAgregar;
    if (tipos.isEmpty) {
      AppFeedback.showError(
        context,
        message: 'Todos los documentos ya están cargados: usa "Reemplazar".',
      );
      return;
    }
    final datos = await mostrarFormularioDocumento(
      context,
      tipos: tipos,
      tipoInicial: tipo,
      titulo: tipo == null ? 'Agregar documento' : 'Adjuntar ${tipo.nombre}',
      enviar: (d, {bool confirmarDuplicado = false}) => _api.subir(
        widget.usuarioId,
        tipoDocumentoId: d.tipo.id,
        archivo: d.archivo,
        fechaExpedicion: d.fechaExpedicion,
        fechaVencimiento: d.fechaVencimiento,
        observaciones: d.observaciones,
        confirmarDuplicado: confirmarDuplicado,
      ),
    );
    if (datos != null && mounted) {
      _listo('Documento guardado en el expediente.');
    }
  }

  Future<void> _reemplazar(
    DocumentoLaboral doc,
    TipoDocumentoLaboral tipo,
  ) async {
    final datos = await mostrarFormularioDocumento(
      context,
      tipos: [tipo],
      tipoInicial: tipo,
      titulo: 'Reemplazar ${tipo.nombre}',
      accion: 'Reemplazar',
      enviar: (d, {bool confirmarDuplicado = false}) => _api.reemplazar(
        doc.id,
        archivo: d.archivo,
        fechaExpedicion: d.fechaExpedicion,
        fechaVencimiento: d.fechaVencimiento,
        observaciones: d.observaciones,
        confirmarDuplicado: confirmarDuplicado,
      ),
    );
    if (datos != null && mounted) {
      _listo('Nueva versión guardada. La anterior queda en "Versiones".');
    }
  }

  Future<void> _editar(DocumentoLaboral doc, TipoDocumentoLaboral tipo) async {
    final ok = await editarDatosDocumento(
      context,
      documento: doc,
      tipo: tipo,
      api: _api,
    );
    if (ok && mounted) _listo('Datos del documento actualizados.');
  }

  Future<void> _anular(DocumentoLaboral doc, String nombreTipo) async {
    final motivo = await pedirTexto(
      context,
      titulo: 'Anular "$nombreTipo"',
      etiqueta: 'Motivo',
      ayuda:
          'El archivo no se borra: queda en "Anulados" con el motivo. Si '
          'había una versión anterior, esa vuelve a quedar vigente.',
      confirmar: 'Anular',
    );
    if (motivo == null || !mounted) return;
    var ok = false;
    int? restaurada;
    await ejecutarAccion(context, () async {
      restaurada = await _api.anular(doc.id, motivo);
      ok = true;
    });
    if (!ok || !mounted) return;
    _listo(
      restaurada == null
          ? 'Documento anulado.'
          : 'Documento anulado. La versión $restaurada vuelve a estar vigente.',
    );
  }

  Future<void> _purgar(DocumentoLaboral doc) async {
    final motivo = await pedirTexto(
      context,
      titulo: 'Purgar documento anulado',
      etiqueta: 'Motivo',
      ayuda:
          'Solo para errores (por ejemplo, el documento de otra persona). '
          'El registro se borra, el archivo va a la papelera de Drive '
          '(30 días) y queda constancia en la auditoría. No se puede deshacer.',
      confirmar: 'Purgar',
    );
    if (motivo == null || !mounted) return;
    var ok = false;
    await ejecutarAccion(context, () async {
      await _api.purgar(doc.id, motivo);
      ok = true;
    });
    if (ok && mounted) _listo('Documento purgado.');
  }

  /* --------------------------- vista --------------------------- */

  @override
  Widget build(BuildContext context) {
    final exp = _expediente;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.pop(context, _cambio);
      },
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Expediente laboral'),
          actions: [
            if (exp != null)
              IconButton(
                tooltip: 'Historial de cambios',
                icon: const Icon(Icons.history),
                onPressed: () => mostrarHistorialExpediente(
                  context,
                  usuarioId: widget.usuarioId,
                  nombre: exp.persona.nombre,
                  api: _api,
                ),
              ),
            if (exp?.acciones.configurar == true)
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
        floatingActionButton: exp?.acciones.cargar == true
            ? FloatingActionButton.extended(
                onPressed: () => _agregar(),
                icon: const Icon(Icons.note_add_outlined),
                label: const Text('Agregar documento'),
              )
            : null,
        body: CargaModulo(
          cargando: _cargando,
          error: _error,
          onReintentar: _cargar,
          child: exp == null
              ? const SizedBox.shrink()
              : RefreshIndicator(
                  onRefresh: _cargar,
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(12, 12, 12, 96),
                    children: [
                      _Encabezado(expediente: exp),
                      const SizedBox(height: 12),
                      _filtros(exp),
                      const SizedBox(height: 4),
                      ..._categorias(exp),
                      if (exp.anulados.isNotEmpty) _anulados(exp),
                    ],
                  ),
                ),
        ),
      ),
    );
  }

  Widget _filtros(ExpedienteLaboral exp) {
    int contar(String filtro) => exp.categorias
        .expand((c) => c.items)
        .where((i) => i.cumpleFiltro(filtro))
        .length;
    final opciones = <(String, String)>[
      ('todos', 'Todos'),
      ('pendientes', 'Pendientes (${contar('pendientes')})'),
      ('vencimientos', 'Por vencer o vencidos (${contar('vencimientos')})'),
      ('actualizar', 'Por actualizar (${contar('actualizar')})'),
    ];
    return Wrap(
      spacing: 8,
      runSpacing: 4,
      children: [
        for (final (valor, etiqueta) in opciones)
          ChoiceChip(
            label: Text(etiqueta),
            selected: _filtro == valor,
            onSelected: (_) => setState(() => _filtro = valor),
          ),
      ],
    );
  }

  List<Widget> _categorias(ExpedienteLaboral exp) {
    final categorias = exp.filtradas(_filtro);
    if (categorias.isEmpty) {
      return [
        const Padding(
          padding: EdgeInsets.all(32),
          child: Center(child: Text('Nada en este filtro.')),
        ),
      ];
    }
    return [
      for (final c in categorias) ...[
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 16, 4, 6),
          child: Semantics(
            header: true,
            child: Text(
              c.etiqueta,
              style: Theme.of(
                context,
              ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
            ),
          ),
        ),
        for (final item in c.items) _requisito(exp, item),
      ],
    ];
  }

  Widget _requisito(ExpedienteLaboral exp, RequisitoExpediente item) {
    final tipo = item.tipo;
    final semaforo = semaforoDeRequisito(
      item.estado,
      obligatorio: item.obligatorio,
    );
    final puedeCargar = exp.acciones.cargar;
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 12, 6, 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        tipo.nombre,
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                      Text(
                        item.obligatorio ? 'Obligatorio' : 'Opcional',
                        style: TextStyle(
                          color: AppTheme.textMuted,
                          fontSize: 12,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                SemaforoChip(
                  semaforo,
                  texto: etiquetaEstadoRequisito(
                    item.estado,
                    obligatorio: item.obligatorio,
                  ),
                ),
                const SizedBox(width: 6),
              ],
            ),
            if (item.entidadActual != null)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  'Entidad en la hoja de vida: ${item.entidadActual}',
                  style: TextStyle(color: AppTheme.textMuted),
                ),
              ),
            if (item.estado == 'PENDIENTE_SOPORTE')
              const Padding(
                padding: EdgeInsets.only(top: 4),
                child: Text(
                  'Está marcado en la ficha del operario, pero falta el '
                  'certificado.',
                ),
              ),
            for (final doc in item.documentos) _documento(exp, doc, tipo),
            if (puedeCargar && (item.documentos.isEmpty || tipo.permiteVarios))
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  onPressed: () => _agregar(tipo: tipo),
                  icon: const Icon(Icons.attach_file),
                  label: Text(
                    item.documentos.isEmpty ? 'Adjuntar' : 'Agregar otro',
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _documento(
    ExpedienteLaboral exp,
    DocumentoLaboral doc,
    TipoDocumentoLaboral tipo,
  ) {
    final detalles = <String>[
      if (doc.creadoEn != null)
        'Subido el ${fechaCorta(doc.creadoEn)}'
            '${doc.subidoPorNombre == null ? '' : ' por ${doc.subidoPorNombre}'}',
      if (doc.version > 1) 'versión ${doc.version}',
      if (doc.etiquetaOrigen != null) doc.etiquetaOrigen!,
    ];
    final vence = doc.textoVence;
    return InkWell(
      onTap: () => verDocumentoLaboral(context, doc, titulo: tipo.nombre),
      borderRadius: BorderRadius.circular(8),
      child: Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 2, right: 10),
              child: Icon(
                doc.esEnlaceExterno
                    ? Icons.link
                    : doc.esPdf
                    ? Icons.picture_as_pdf_outlined
                    : Icons.image_outlined,
                color: AppTheme.primary,
              ),
            ),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    doc.esEnlaceExterno ? 'Enlace heredado' : doc.nombreArchivo,
                    style: const TextStyle(fontWeight: FontWeight.w600),
                    overflow: TextOverflow.ellipsis,
                  ),
                  Text(
                    detalles.join(' · '),
                    style: TextStyle(color: AppTheme.textMuted, fontSize: 12),
                  ),
                  if (vence != null)
                    Text(
                      vence,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: colorSemaforo(
                          semaforoDeRequisito(doc.estadoDocumento),
                        ),
                      ),
                    ),
                  if (doc.requiereActualizacion &&
                      doc.motivoActualizacion != null)
                    Text(
                      doc.motivoActualizacion!,
                      style: TextStyle(
                        fontSize: 12,
                        color: colorSemaforo('AMARILLO'),
                      ),
                    ),
                  if (doc.observaciones != null)
                    Text(
                      doc.observaciones!,
                      style: const TextStyle(fontSize: 12),
                    ),
                ],
              ),
            ),
            PopupMenuButton<String>(
              tooltip: 'Acciones de ${tipo.nombre}',
              onSelected: (accion) => switch (accion) {
                'ver' => verDocumentoLaboral(context, doc, titulo: tipo.nombre),
                'descargar' => descargarDocumentoLaboral(context, doc),
                'reemplazar' => _reemplazar(doc, tipo),
                'editar' => _editar(doc, tipo),
                'versiones' => mostrarVersionesDocumento(
                  context,
                  documentoId: doc.id,
                  api: _api,
                ),
                'anular' => _anular(doc, tipo.nombre),
                _ => null,
              },
              itemBuilder: (_) => [
                _opcion('ver', 'Ver', Icons.visibility_outlined),
                if (!doc.esEnlaceExterno)
                  _opcion('descargar', 'Descargar', Icons.download_outlined),
                if (exp.acciones.cargar) ...[
                  _opcion(
                    'reemplazar',
                    'Reemplazar',
                    Icons.published_with_changes_outlined,
                  ),
                  _opcion('editar', 'Editar datos', Icons.edit_outlined),
                ],
                _opcion('versiones', 'Versiones', Icons.layers_outlined),
                if (exp.acciones.anular)
                  _opcion('anular', 'Anular', Icons.block_outlined),
              ],
            ),
          ],
        ),
      ),
    );
  }

  PopupMenuItem<String> _opcion(String valor, String texto, IconData icono) =>
      PopupMenuItem(
        value: valor,
        child: ListTile(
          contentPadding: EdgeInsets.zero,
          leading: Icon(icono),
          title: Text(texto),
        ),
      );

  Widget _anulados(ExpedienteLaboral exp) {
    return Card(
      margin: const EdgeInsets.only(top: 16),
      child: ExpansionTile(
        leading: const Icon(Icons.block_outlined),
        title: Text('Anulados (${exp.anulados.length})'),
        subtitle: const Text('Se conservan con su motivo; no cuentan.'),
        children: [
          for (final doc in exp.anulados)
            ListTile(
              title: Text(doc.tipoNombre ?? doc.nombreArchivo),
              subtitle: Text(
                [
                  'v${doc.version}',
                  if (doc.anuladoEn != null)
                    'anulado el ${fechaCorta(doc.anuladoEn)}'
                        '${doc.anuladoPorNombre == null ? '' : ' por ${doc.anuladoPorNombre}'}',
                  if (doc.motivoAnulacion != null)
                    'motivo: ${doc.motivoAnulacion}',
                ].join(' · '),
              ),
              onTap: () => verDocumentoLaboral(
                context,
                doc,
                titulo: doc.tipoNombre ?? 'Documento anulado',
              ),
              trailing: exp.acciones.purgar
                  ? IconButton(
                      tooltip: 'Purgar',
                      icon: const Icon(Icons.delete_forever_outlined),
                      onPressed: () => _purgar(doc),
                    )
                  : const Icon(Icons.visibility_outlined),
            ),
        ],
      ),
    );
  }
}

class _Encabezado extends StatelessWidget {
  const _Encabezado({required this.expediente});

  final ExpedienteLaboral expediente;

  @override
  Widget build(BuildContext context) {
    final p = expediente.persona;
    final r = expediente.resumen;
    final funciones = p.funciones
        .map((f) => etiquetasFuncionOperario[f] ?? f)
        .join(', ');
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        p.nombre,
                        style: Theme.of(context).textTheme.titleLarge?.copyWith(
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      Text(
                        'C.C. ${p.id} · ${p.rolEtiqueta}'
                        '${funciones.isEmpty ? '' : ' ($funciones)'}',
                      ),
                    ],
                  ),
                ),
                if (!p.activo)
                  const EstadoChip('Retirado', color: Colors.blueGrey),
              ],
            ),
            if (p.conjuntos.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  'Conjuntos: ${p.conjuntos.join(', ')}',
                  style: TextStyle(color: AppTheme.textMuted),
                ),
              ),
            if (p.fechaIngreso != null || p.fechaSalida != null)
              Text(
                [
                  if (p.fechaIngreso != null)
                    'Ingreso: ${fechaCorta(p.fechaIngreso)}',
                  if (p.fechaSalida != null)
                    'Retiro: ${fechaCorta(p.fechaSalida)}',
                ].join(' · '),
                style: TextStyle(color: AppTheme.textMuted),
              ),
            const Divider(height: 24),
            Row(
              children: [
                SemaforoChip(r.semaforo, texto: r.etiqueta),
                const SizedBox(width: 10),
                Expanded(child: Text(r.texto)),
              ],
            ),
            if (r.obligatoriosTotal > 0)
              Padding(
                padding: const EdgeInsets.only(top: 10),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(99),
                  child: LinearProgressIndicator(
                    value: r.obligatoriosCumplidos / r.obligatoriosTotal,
                    minHeight: 8,
                    color: colorSemaforo(r.semaforo),
                    backgroundColor: colorSemaforo(
                      r.semaforo,
                    ).withValues(alpha: 0.15),
                    // El valor lo calcula Flutter en porcentaje: aquí debe
                    // ser un número, no "8 de 11".
                    semanticsLabel:
                        'Obligatorios cumplidos: ${r.obligatoriosCumplidos} '
                        'de ${r.obligatoriosTotal}',
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
