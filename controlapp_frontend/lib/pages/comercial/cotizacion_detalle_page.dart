import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:flutter_application_1/api/comercial_api.dart';
import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/pages/comercial/comercial_page.dart';
import 'package:flutter_application_1/pages/comercial/cotizacion_form_page.dart';
import 'package:flutter_application_1/pages/comercial/orden_servicio_detalle_page.dart';
import 'package:flutter_application_1/pdf/pdf_actions.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Detalle de una cotización con sus versiones, envíos, respuesta del cliente
/// y las acciones que permite su estado (el servidor vuelve a validar todo).
class CotizacionDetallePage extends StatefulWidget {
  const CotizacionDetallePage({super.key, required this.cotizacionId});

  final int cotizacionId;

  @override
  State<CotizacionDetallePage> createState() => _CotizacionDetallePageState();
}

class _CotizacionDetallePageState extends State<CotizacionDetallePage> {
  final ComercialApi _api = ComercialApi();
  Map<String, dynamic> _c = const {};
  bool _cargando = true;
  String? _error;

  bool _can(String p) => PermissionService.instance.can(p);
  int get _id => widget.cotizacionId;
  Map<String, dynamic> get _actual => mapa(_c['actual']);
  String get _estado => '${_c['estado'] ?? ''}';
  String get _estadoVisible => '${_c['estadoVisible'] ?? _estado}';
  bool get _borrador => _actual['estado'] == 'BORRADOR';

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
      final c = await _api.cotizacion(_id);
      if (mounted) setState(() => _c = c);
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _accion(Future<void> Function() accion, String exito) async {
    final ok = await ejecutarAccion(context, () async {
      await accion();
      return true;
    }, exito: exito);
    if (ok == true && mounted) await _cargar();
  }

  Future<void> _verPdf({bool vistaPrevia = false, int? version}) async {
    final bytes = await ejecutarAccion(
      context,
      () => vistaPrevia
          ? _api.vistaPrevia(_id)
          : _api.pdfCotizacion(_id, version: version),
    );
    if (bytes == null) return;
    final sufijo = vistaPrevia
        ? 'vista_previa'
        : 'v${version ?? _actual['numero']}';
    await openOrDownloadPdf(bytes, '${_c['codigo']}_$sufijo.pdf');
  }

  Future<void> _generarEnlace() async {
    final r = await ejecutarAccion(context, () => _api.generarEnlace(_id));
    if (r == null || !mounted) return;
    final url = '${r['url']}';
    final cliente = mapa(_c['cliente']);
    final mensaje =
        'Hola${cliente['contactoNombre'] == null ? '' : ' ${cliente['contactoNombre']}'}, le compartimos la cotización ${_c['codigo']} '
        '(${_actual['titulo']}). Puede consultarla y responder aquí: $url';
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Enlace para el cliente'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SelectableText(url),
            const SizedBox(height: 8),
            Text(
              'Vence el ${formatoFecha(r['expiraEn'])}. ${r['nota'] ?? ''}',
              style: const TextStyle(fontSize: 12),
            ),
            const SizedBox(height: 8),
            const Text(
              'Compartir el enlace no registra el envío: anótelo con "Registrar envío".',
              style: TextStyle(fontSize: 12),
            ),
          ],
        ),
        actions: [
          TextButton.icon(
            onPressed: () async {
              await Clipboard.setData(ClipboardData(text: url));
              if (ctx.mounted) {
                AppFeedback.showInfo(
                  ctx,
                  message: 'Enlace copiado.',
                  title: 'Listo',
                );
              }
            },
            icon: const Icon(Icons.copy),
            label: const Text('Copiar'),
          ),
          TextButton.icon(
            onPressed: () {
              final telefono = '${cliente['telefono'] ?? ''}'.replaceAll(
                RegExp(r'[^0-9]'),
                '',
              );
              final destino = telefono.length == 10 ? '57$telefono' : telefono;
              launchUrl(
                Uri.parse(
                  'https://wa.me/$destino?text=${Uri.encodeComponent(mensaje)}',
                ),
                mode: LaunchMode.externalApplication,
              );
            },
            icon: const Icon(Icons.chat_outlined),
            label: const Text('WhatsApp'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cerrar'),
          ),
        ],
      ),
    );
    if (mounted) _cargar();
  }

  Future<void> _registrarEnvio() async {
    final cliente = mapa(_c['cliente']);
    final destinatario = TextEditingController(
      text: '${cliente['correo'] ?? cliente['telefono'] ?? ''}',
    );
    final observaciones = TextEditingController();
    String canal = 'CORREO';
    bool confirmada = false;
    List<ArchivoSubida> evidencias = const [];
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Registrar envío'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: canal,
                  decoration: const InputDecoration(labelText: 'Canal'),
                  items:
                      const [
                            'CORREO',
                            'WHATSAPP',
                            'ENLACE',
                            'PRESENCIAL',
                            'OTRO',
                          ]
                          .map(
                            (c) => DropdownMenuItem(
                              value: c,
                              child: Text(etiquetaEstado(c)),
                            ),
                          )
                          .toList(),
                  onChanged: (v) => set(() => canal = v ?? canal),
                ),
                TextField(
                  controller: destinatario,
                  decoration: const InputDecoration(
                    labelText: 'Destinatario (correo, número o persona)',
                  ),
                ),
                TextField(
                  controller: observaciones,
                  decoration: const InputDecoration(labelText: 'Observaciones'),
                ),
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  value: confirmada,
                  onChanged: (v) => set(() => confirmada = v ?? false),
                  title: const Text('El cliente confirmó que lo recibió'),
                  subtitle: const Text(
                    'Exige adjuntar la evidencia (captura, acuse).',
                  ),
                ),
                OutlinedButton.icon(
                  onPressed: () async {
                    final archivos = await elegirArchivos(soloImagenes: false);
                    set(() => evidencias = archivos);
                  },
                  icon: const Icon(Icons.attach_file),
                  label: Text(
                    evidencias.isEmpty
                        ? 'Adjuntar evidencia'
                        : '${evidencias.length} archivo(s)',
                  ),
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
              child: const Text('Registrar'),
            ),
          ],
        ),
      ),
    );
    final datos = (destinatario.text.trim(), observaciones.text.trim());
    destinatario.dispose();
    observaciones.dispose();
    if (ok != true) return;
    await _accion(
      () => _api.registrarEnvio(
        _id,
        canal: canal,
        destinatario: datos.$1,
        entregaConfirmada: confirmada,
        observaciones: datos.$2.isEmpty ? null : datos.$2,
        evidencias: evidencias,
      ),
      'Envío registrado.',
    );
  }

  Future<void> _registrarDecision() async {
    final c = {
      for (final k in [
        'nombre',
        'identificacion',
        'cargo',
        'medio',
        'soporteReferencia',
        'observaciones',
      ])
        k: TextEditingController(),
    };
    String decision = 'APROBADA';
    bool confirmo = false;
    List<ArchivoSubida> evidencias = const [];
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: Text(
            'Respuesta del cliente a la versión ${_actual['numero']}',
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: decision,
                  decoration: const InputDecoration(labelText: 'Respuesta'),
                  items: const [
                    DropdownMenuItem(value: 'APROBADA', child: Text('Aprobó')),
                    DropdownMenuItem(
                      value: 'RECHAZADA',
                      child: Text('Rechazó'),
                    ),
                    DropdownMenuItem(
                      value: 'MODIFICACION_SOLICITADA',
                      child: Text('Pidió cambios'),
                    ),
                  ],
                  onChanged: (v) => set(() => decision = v ?? decision),
                ),
                TextField(
                  controller: c['nombre'],
                  decoration: const InputDecoration(
                    labelText: 'Nombre de quien respondió',
                  ),
                ),
                TextField(
                  controller: c['identificacion'],
                  decoration: const InputDecoration(
                    labelText: 'Identificación (opcional)',
                  ),
                ),
                TextField(
                  controller: c['cargo'],
                  decoration: const InputDecoration(
                    labelText: 'Cargo (opcional)',
                  ),
                ),
                TextField(
                  controller: c['medio'],
                  decoration: const InputDecoration(
                    labelText: 'Medio (correo, WhatsApp, documento firmado…)',
                  ),
                ),
                TextField(
                  controller: c['soporteReferencia'],
                  decoration: const InputDecoration(
                    labelText: 'Referencia del soporte (opcional)',
                  ),
                ),
                TextField(
                  controller: c['observaciones'],
                  decoration: const InputDecoration(labelText: 'Observaciones'),
                ),
                OutlinedButton.icon(
                  onPressed: () async {
                    final archivos = await elegirArchivos(soloImagenes: false);
                    set(() => evidencias = archivos);
                  },
                  icon: const Icon(Icons.attach_file),
                  label: Text(
                    evidencias.isEmpty
                        ? 'Adjuntar soporte'
                        : '${evidencias.length} archivo(s)',
                  ),
                ),
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  value: confirmo,
                  onChanged: (v) => set(() => confirmo = v ?? false),
                  title: const Text(
                    'Confirmo que recibí una respuesta válida del cliente',
                  ),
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
              onPressed: confirmo ? () => Navigator.pop(ctx, true) : null,
              child: const Text('Registrar'),
            ),
          ],
        ),
      ),
    );
    final datos = <String, String?>{
      'decision': decision,
      for (final e in c.entries)
        e.key: e.value.text.trim().isEmpty ? null : e.value.text.trim(),
      'confirmacion': confirmo ? 'true' : 'false',
    };
    for (final ctrl in c.values) {
      ctrl.dispose();
    }
    if (ok != true) return;
    await _accion(
      () => _api.registrarDecision(_id, datos, evidencias),
      'Respuesta registrada.',
    );
  }

  Future<void> _crearOrden() async {
    final direccion = await showDialog<String?>(
      context: context,
      builder: (ctx) {
        final ctrl = TextEditingController(
          text: '${mapa(_c['cliente'])['direccion'] ?? ''}',
        );
        return AlertDialog(
          title: const Text('Preparar orden de servicio'),
          content: TextField(
            controller: ctrl,
            decoration: const InputDecoration(
              labelText: 'Dirección donde se presta el servicio',
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, ctrl.text.trim()),
              child: const Text('Crear orden'),
            ),
          ],
        );
      },
    );
    if (direccion == null || !mounted) return;
    final orden = await ejecutarAccion(
      context,
      () => _api.crearOrden(
        _id,
        direccionServicio: direccion.isEmpty ? null : direccion,
      ),
    );
    if (orden == null || !mounted) return;
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) =>
            OrdenServicioDetallePage(ordenId: (orden['id'] as num).toInt()),
      ),
    );
    if (mounted) _cargar();
  }

  List<Widget> _acciones() {
    final acciones = <Widget>[];
    void agregar(
      String texto,
      IconData icono,
      VoidCallback onPressed, {
      bool principal = false,
    }) {
      acciones.add(
        principal
            ? FilledButton.icon(
                onPressed: onPressed,
                icon: Icon(icono),
                label: Text(texto),
              )
            : OutlinedButton.icon(
                onPressed: onPressed,
                icon: Icon(icono),
                label: Text(texto),
              ),
      );
    }

    final editable =
        _borrador &&
        const [
          'BORRADOR',
          'EN_REVISION',
          'AUTORIZADA',
          'REQUIERE_MODIFICACION',
        ].contains(_estado);
    // Estados guardados por el servidor: una versión emitida deja la
    // cotización en AUTORIZADA y el primer envío la pasa a ENVIADA
    // ("Emitida" y "Pendiente de respuesta" son solo estados visibles).
    final esperandoRespuesta =
        const ['AUTORIZADA', 'ENVIADA'].contains(_estado) && !_borrador;
    if (editable && _can('cotizaciones.crear')) {
      agregar('Editar', Icons.edit_outlined, () async {
        final cambio = await Navigator.push<bool>(
          context,
          MaterialPageRoute(builder: (_) => CotizacionFormPage(cotizacion: _c)),
        );
        if (cambio == true && mounted) _cargar();
      });
      if (_estado != 'EN_REVISION' && _estado != 'AUTORIZADA') {
        agregar(
          'Enviar a revisión',
          Icons.rate_review_outlined,
          () => _accion(
            () => _api.enviarARevision(_id),
            'Enviada a revisión interna.',
          ),
        );
      }
    }
    if (editable && _estado != 'AUTORIZADA' && _can('cotizaciones.autorizar')) {
      agregar(
        'Autorizar',
        Icons.verified_outlined,
        () => _accion(
          () => _api.autorizar(_id),
          'Cotización autorizada para emitir.',
        ),
      );
    }
    if (editable && _estado != 'EN_REVISION' && _can('cotizaciones.emitir')) {
      agregar('Emitir', Icons.send_outlined, () async {
        final ok = await confirmar(
          context,
          titulo: 'Emitir versión ${_actual['numero']}',
          mensaje:
              'Se congela esta versión con sus precios e impuestos y se archiva el PDF. Después, cualquier cambio exige una versión nueva.',
          accion: 'Emitir',
        );
        if (ok) await _accion(() => _api.emitir(_id), 'Versión emitida.');
      }, principal: true);
    }
    if (_borrador) {
      agregar(
        'Vista previa PDF',
        Icons.preview_outlined,
        () => _verPdf(vistaPrevia: true),
      );
    }
    if (!_borrador) {
      agregar('PDF emitido', Icons.picture_as_pdf_outlined, () => _verPdf());
    }
    if (esperandoRespuesta && _can('cotizaciones.emitir')) {
      if (_estadoVisible != 'VENCIDA') {
        agregar('Enlace para el cliente', Icons.link, _generarEnlace);
      }
      agregar('Registrar envío', Icons.outgoing_mail, _registrarEnvio);
    }
    if (esperandoRespuesta &&
        _estadoVisible != 'VENCIDA' &&
        _can('cotizaciones.aprobacion_registrar')) {
      agregar(
        'Registrar respuesta',
        Icons.how_to_reg_outlined,
        _registrarDecision,
        principal: true,
      );
    }
    final reemitible =
        !_borrador && !const ['APROBADA', 'ANULADA'].contains(_estado);
    if (reemitible && _can('cotizaciones.emitir')) {
      agregar('Nueva versión', Icons.difference_outlined, () async {
        final motivo = await pedirTexto(
          context,
          titulo: 'Nueva versión',
          etiqueta: 'Motivo del cambio',
          ayuda:
              'La versión emitida queda archivada tal cual; la nueva empieza como borrador.',
        );
        if (motivo != null) {
          await _accion(
            () => _api.nuevaVersion(_id, motivo),
            'Versión nueva creada en borrador.',
          );
        }
      });
    }
    if (_estado == 'APROBADA' &&
        _c['orden'] == null &&
        _can('ordenes_servicio.crear')) {
      agregar(
        'Preparar orden de servicio',
        Icons.assignment_outlined,
        _crearOrden,
        principal: true,
      );
    }
    if (_c['orden'] != null) {
      final orden = mapa(_c['orden']);
      agregar(
        'Ver orden ${orden['codigo']}',
        Icons.assignment_turned_in_outlined,
        () async {
          await Navigator.push(
            context,
            MaterialPageRoute(
              builder: (_) => OrdenServicioDetallePage(
                ordenId: (orden['id'] as num).toInt(),
              ),
            ),
          );
          if (mounted) _cargar();
        },
      );
    }
    if (_can('cotizaciones.crear')) {
      agregar('Duplicar', Icons.copy_all_outlined, () async {
        final nueva = await ejecutarAccion(
          context,
          () => _api.duplicar(_id),
          exito: 'Copia creada con un código nuevo.',
        );
        if (nueva != null && mounted) {
          Navigator.pushReplacement(
            context,
            MaterialPageRoute(
              builder: (_) => CotizacionDetallePage(
                cotizacionId: (nueva['id'] as num).toInt(),
              ),
            ),
          );
        }
      });
    }
    if (!const ['APROBADA', 'ANULADA'].contains(_estado) &&
        _can('cotizaciones.emitir')) {
      agregar('Anular', Icons.block_outlined, () async {
        final motivo = await pedirTexto(
          context,
          titulo: 'Anular ${_c['codigo']}',
          etiqueta: 'Motivo de la anulación',
          confirmar: 'Anular',
        );
        if (motivo != null) {
          await _accion(() => _api.anular(_id, motivo), 'Cotización anulada.');
        }
      });
    }
    return acciones;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text('${_c['codigo'] ?? 'Cotización'}')),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: RefreshIndicator(onRefresh: _cargar, child: _contenido()),
      ),
    );
  }

  Widget _contenido() {
    final cliente = mapa(_c['cliente']);
    final linea = mapa(_c['linea']);
    final totales = mapa(_actual['totales']);
    final rent = mapa(_actual['rentabilidad']);
    final decision = mapa(_actual['decision']);
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                '${_actual['titulo'] ?? ''}',
                style: Theme.of(context).textTheme.titleLarge,
              ),
            ),
            EstadoChip(_estadoVisible, color: colorCotizacion(_estadoVisible)),
          ],
        ),
        const SizedBox(height: 8),
        DatosLista([
          ('Línea', '${linea['codigo']} · ${linea['nombre']}'),
          ('Cliente', '${cliente['nombre']}'),
          ('Documento', cliente['documento'] as String?),
          ('Contacto', cliente['contactoNombre'] as String?),
          (
            'Versión',
            '${_actual['numero']} (${etiquetaEstado('${_actual['estado']}')})',
          ),
          (
            'Emitida',
            _actual['fechaEmision'] == null
                ? null
                : formatoFecha(_actual['fechaEmision']),
          ),
          (
            'Vence',
            _actual['fechaVencimiento'] == null
                ? null
                : formatoFecha(_actual['fechaVencimiento']),
          ),
          ('Motivo del cambio', _actual['motivoCambio'] as String?),
          ('Motivo de anulación', _c['anuladaMotivo'] as String?),
        ]),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: _acciones()),
        const SizedBox(height: 16),
        const Text(
          'Conceptos',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
        ),
        for (final i in listaMapas(_actual['items']))
          ListTile(
            dense: true,
            contentPadding: EdgeInsets.zero,
            title: Text('${i['descripcion']}'),
            subtitle: Text(
              '${i['cantidad']} ${i['unidad']} × ${formatoPesos(i['precioUnitario'])}'
              '${num.tryParse('${i['descuento']}') != 0 ? ' · descuento ${formatoPesos(i['descuento'])}' : ''}'
              ' · ${mapa(i['tratamiento'])['nombre'] ?? ''}',
            ),
            trailing: Text(
              formatoPesos(i['total']),
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
          ),
        Card(
          color: const Color(0xFFEDF6EF),
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              children: [
                _fila('Subtotal', totales['subtotal']),
                if (num.tryParse('${totales['descuentos']}') != 0)
                  _fila('Descuentos', totales['descuentos']),
                _fila('AIU', totales['aiu']),
                _fila('IVA', totales['iva']),
                const Divider(),
                _fila('TOTAL', totales['total'], grande: true),
              ],
            ),
          ),
        ),
        if (rent.isNotEmpty) ...[
          const SizedBox(height: 8),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Rentabilidad estimada (interno)',
                    style: TextStyle(fontWeight: FontWeight.w800),
                  ),
                  DatosLista([
                    (
                      'Costo estimado',
                      rent['costoEstimado'] == null
                          ? 'Sin costos registrados'
                          : formatoPesos(rent['costoEstimado']),
                    ),
                    (
                      'Precio antes de impuestos',
                      formatoPesos(rent['precioAntesImpuestos']),
                    ),
                    (
                      'Utilidad estimada',
                      rent['utilidadEstimada'] == null
                          ? null
                          : formatoPesos(rent['utilidadEstimada']),
                    ),
                    (
                      'Margen',
                      rent['margenPct'] == null
                          ? null
                          : '${rent['margenPct']} %',
                    ),
                  ]),
                  Text(
                    '${rent['nota'] ?? ''}',
                    style: const TextStyle(fontSize: 12),
                  ),
                ],
              ),
            ),
          ),
        ],
        const SizedBox(height: 12),
        for (final (clave, titulo) in const [
          ('objeto', 'Objeto'),
          ('alcance', 'Alcance'),
          ('condiciones', 'Condiciones'),
          ('inclusiones', 'Incluye'),
          ('exclusiones', 'No incluye'),
          ('formaPago', 'Forma de pago'),
          ('tiempoEjecucion', 'Tiempo de ejecución'),
          ('garantia', 'Garantía'),
          ('observaciones', 'Observaciones'),
        ])
          if ('${_actual[clave] ?? ''}'.trim().isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    titulo,
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  Text('${_actual[clave]}'),
                ],
              ),
            ),
        if (decision.isNotEmpty) ...[
          const Divider(),
          const Text(
            'Respuesta del cliente',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
          DatosLista([
            ('Respuesta', etiquetaEstado('${decision['decision']}')),
            (
              'Quién',
              '${decision['nombre']}${decision['cargo'] == null ? '' : ' (${decision['cargo']})'}',
            ),
            ('Medio', decision['medio'] as String?),
            ('Canal', etiquetaEstado('${decision['canal']}')),
            ('Fecha', formatoFecha(decision['fecha'], conHora: true)),
            ('Observaciones', decision['observaciones'] as String?),
          ]),
        ],
        if (listaMapas(_actual['envios']).isNotEmpty) ...[
          const Divider(),
          const Text(
            'Envíos registrados',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
          for (final e in listaMapas(_actual['envios']))
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              leading: Icon(
                e['entregaConfirmada'] == true
                    ? Icons.mark_email_read_outlined
                    : Icons.outgoing_mail,
              ),
              title: Text(
                '${etiquetaEstado('${e['canal']}')} a ${e['destinatario']}',
              ),
              subtitle: Text(
                '${formatoFecha(e['fecha'], conHora: true)} · ${e['entregaConfirmada'] == true ? 'entrega confirmada' : 'registro manual, sin confirmación de entrega'}',
              ),
            ),
        ],
        for (final enlace in listaMapas(_actual['enlacesActivos']))
          Text(
            'Enlace activo: vence ${formatoFecha(enlace['expiraEn'])} · ${enlace['accesos'] ?? 0} consulta(s)',
            style: const TextStyle(fontSize: 12),
          ),
        if (listaMapas(_c['versiones']).length > 1) ...[
          const Divider(),
          const Text(
            'Versiones',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
          for (final v in listaMapas(_c['versiones']))
            ListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: Text(
                'Versión ${v['numero']} · ${etiquetaEstado('${v['estado']}')} · ${formatoPesos(v['total'])}',
              ),
              subtitle: Text(
                [
                  if (v['fechaEmision'] != null)
                    'emitida ${formatoFecha(v['fechaEmision'])}',
                  if (v['motivoCambio'] != null) '${v['motivoCambio']}',
                ].join(' · '),
              ),
              trailing: v['pdfSha256'] == null
                  ? null
                  : IconButton(
                      tooltip: 'PDF de esta versión',
                      icon: const Icon(Icons.picture_as_pdf_outlined),
                      onPressed: () =>
                          _verPdf(version: (v['numero'] as num).toInt()),
                    ),
            ),
        ],
        const SizedBox(height: 24),
      ],
    );
  }

  Widget _fila(String etiqueta, Object? valor, {bool grande = false}) =>
      Padding(
        padding: const EdgeInsets.symmetric(vertical: 2),
        child: Row(
          children: [
            Expanded(
              child: Text(
                etiqueta,
                style: TextStyle(
                  fontWeight: grande ? FontWeight.w800 : FontWeight.w500,
                ),
              ),
            ),
            Text(
              formatoPesos(valor),
              style: TextStyle(
                fontWeight: FontWeight.w800,
                fontSize: grande ? 18 : 14,
              ),
            ),
          ],
        ),
      );
}
