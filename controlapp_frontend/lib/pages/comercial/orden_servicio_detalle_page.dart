import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/comercial_api.dart';
import 'package:flutter_application_1/api/empresa_api.dart';
import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/model/insumo_model.dart';
import 'package:flutter_application_1/api/personas_modulos_api.dart';
import 'package:flutter_application_1/pdf/pdf_actions.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/searchable_select_field.dart';

const _estadosProgramables = [
  'BORRADOR',
  'PENDIENTE_PROGRAMACION',
  'PENDIENTE_MATERIALES',
];
const _estadosEnCurso = [
  'PROGRAMADA',
  'PENDIENTE_MATERIALES',
  'CONFIRMADA',
  'EN_EJECUCION',
  'SUSPENDIDA',
];

/// Orden de servicio: programación (las actividades se vuelven tareas del
/// cronograma al emitir), recursos, verificación con evidencia, entrega,
/// cierre y solicitud de facturación.
class OrdenServicioDetallePage extends StatefulWidget {
  const OrdenServicioDetallePage({super.key, required this.ordenId});

  final int ordenId;

  @override
  State<OrdenServicioDetallePage> createState() =>
      _OrdenServicioDetallePageState();
}

class _OrdenServicioDetallePageState extends State<OrdenServicioDetallePage> {
  final ComercialApi _api = ComercialApi();
  Map<String, dynamic> _o = const {};
  bool _cargando = true;
  String? _error;

  bool _can(String p) => PermissionService.instance.can(p);
  int get _id => widget.ordenId;
  String get _estado => '${_o['estado'] ?? ''}';
  List<Map<String, dynamic>> get _conflictos => listaMapas(_o['conflictos']);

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
      final o = await _api.orden(_id);
      if (mounted) setState(() => _o = o);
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

  Future<void> _abrirProgramacion({required bool reprogramar}) async {
    final cambio = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) =>
            _ProgramacionOrdenPage(orden: _o, reprogramar: reprogramar),
      ),
    );
    if (cambio == true && mounted) _cargar();
  }

  Future<void> _emitir() async {
    var aceptar = false;
    if (_conflictos.isNotEmpty) {
      aceptar = await confirmar(
        context,
        titulo: 'Cruces de horario',
        mensaje:
            'Hay ${_conflictos.length} cruce(s) con otras actividades de los trabajadores (se listan en la orden). '
            '¿Emitir de todas formas? Quedará registrado.',
        accion: 'Emitir de todas formas',
      );
      if (!aceptar) return;
    } else {
      final ok = await confirmar(
        context,
        titulo: 'Emitir orden',
        mensaje:
            'Las actividades se crean como tareas en el cronograma de los trabajadores asignados y se les notifica.',
        accion: 'Emitir',
      );
      if (!ok) return;
    }
    await _accion(
      () => _api.emitirOrden(_id, aceptarConflictos: aceptar),
      'Orden emitida: las tareas ya están en el cronograma.',
    );
  }

  Future<void> _verificar() async {
    final concepto = TextEditingController();
    bool aprobado = true;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Verificación del supervisor'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                'Solo se verifica con evidencias en las actividades cerradas.',
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: aprobado,
                onChanged: (v) => set(() => aprobado = v),
                title: Text(
                  aprobado ? 'Trabajo conforme' : 'Requiere correcciones',
                ),
              ),
              TextField(
                controller: concepto,
                minLines: 3,
                maxLines: 6,
                decoration: const InputDecoration(
                  labelText: 'Concepto de la verificación',
                ),
              ),
            ],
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
    final texto = concepto.text.trim();
    concepto.dispose();
    if (ok != true) return;
    await _accion(
      () => _api.verificar(_id, aprobado: aprobado, concepto: texto),
      aprobado ? 'Orden verificada.' : 'Se devolvió para correcciones.',
    );
  }

  Future<void> _entrega() async {
    final nombre = TextEditingController();
    final medio = TextEditingController();
    final obs = TextEditingController();
    bool aceptada = true;
    List<ArchivoSubida> evidencias = const [];
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Entrega al cliente'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  value: aceptada,
                  onChanged: (v) => set(() => aceptada = v),
                  title: Text(
                    aceptada
                        ? 'El cliente aceptó el trabajo'
                        : 'Entrega sin aceptación del cliente',
                  ),
                ),
                TextField(
                  controller: nombre,
                  decoration: const InputDecoration(labelText: 'Quién recibe'),
                ),
                TextField(
                  controller: medio,
                  decoration: const InputDecoration(
                    labelText: 'Medio (firma en acta, correo, WhatsApp…)',
                  ),
                ),
                TextField(
                  controller: obs,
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
    String? v(TextEditingController c) =>
        c.text.trim().isEmpty ? null : c.text.trim();
    final datos = (v(nombre), v(medio), v(obs));
    nombre.dispose();
    medio.dispose();
    obs.dispose();
    if (ok != true) return;
    await _accion(
      () => _api.entregar(
        _id,
        aceptada: aceptada,
        nombreRecibe: datos.$1,
        medio: datos.$2,
        observaciones: datos.$3,
        evidencias: evidencias,
      ),
      'Entrega registrada y acta generada.',
    );
  }

  Future<void> _documento(String tipo, String nombre) async {
    final bytes = await ejecutarAccion(
      context,
      () => _api.documentoOrden(_id, tipo),
    );
    if (bytes != null) {
      await openOrDownloadPdf(bytes, '${_o['codigo']}_$nombre.pdf');
    }
  }

  Future<void> _agregarRecurso() async {
    final descripcion = TextEditingController();
    final cantidad = TextEditingController(text: '1');
    final unidad = TextEditingController(text: 'UND');
    final costo = TextEditingController();
    String tipo = 'MATERIAL';
    // Insumos del catálogo (si no se pueden leer, el recurso va sin insumo).
    List<InsumoResponse> catalogo = const [];
    try {
      catalogo = await EmpresaApi().listarCatalogo();
    } catch (_) {}
    if (!mounted) return;
    int? insumoId;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Recurso de la orden'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: tipo,
                  decoration: const InputDecoration(labelText: 'Tipo'),
                  items:
                      const [
                            'MATERIAL',
                            'HERRAMIENTA',
                            'EQUIPO',
                            'EPP',
                            'SERVICIO_PROVEEDOR',
                            'SUBCONTRATO',
                          ]
                          .map(
                            (t) => DropdownMenuItem(
                              value: t,
                              child: Text(etiquetaEstado(t)),
                            ),
                          )
                          .toList(),
                  onChanged: (v) => set(() {
                    tipo = v ?? tipo;
                    if (tipo != 'MATERIAL' && tipo != 'EPP') insumoId = null;
                  }),
                ),
                if ((tipo == 'MATERIAL' || tipo == 'EPP') &&
                    catalogo.isNotEmpty) ...[
                  SearchableSelectField<int>(
                    label: 'Del inventario (opcional)',
                    value: insumoId,
                    clearLabel: 'Sin insumo del inventario',
                    options: catalogo
                        .map(
                          (i) => SearchableSelectOption(
                            value: i.id,
                            label: i.nombre,
                            subtitle: i.unidad,
                          ),
                        )
                        .toList(),
                    onChanged: (v) => set(() {
                      insumoId = v;
                      final elegido = catalogo
                          .where((i) => i.id == v)
                          .firstOrNull;
                      if (elegido != null) {
                        unidad.text = elegido.unidad;
                        if (descripcion.text.trim().isEmpty) {
                          descripcion.text = elegido.nombre;
                        }
                      }
                    }),
                  ),
                  if (insumoId != null)
                    const Padding(
                      padding: EdgeInsets.only(top: 4),
                      child: Text(
                        'Al marcarlo "Reservado" se aparta del inventario del lugar del servicio '
                        '(solo si hay existencias libres). Si el insumo tiene costo registrado, el estimado se calcula solo.',
                        style: TextStyle(fontSize: 12),
                      ),
                    ),
                ],
                TextField(
                  controller: descripcion,
                  decoration: const InputDecoration(labelText: 'Descripción'),
                ),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: cantidad,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(
                          labelText: 'Cantidad',
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextField(
                        controller: unidad,
                        decoration: const InputDecoration(labelText: 'Unidad'),
                      ),
                    ),
                  ],
                ),
                if (_can('cotizaciones.costos_ver'))
                  TextField(
                    controller: costo,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(
                      labelText: 'Costo estimado (opcional)',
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
              child: const Text('Agregar'),
            ),
          ],
        ),
      ),
    );
    final datos = {
      'tipo': tipo,
      'descripcion': descripcion.text.trim(),
      'cantidad': num.tryParse(cantidad.text.replaceAll(',', '.')) ?? 0,
      'unidad': unidad.text.trim(),
      if (insumoId != null) 'insumoId': insumoId,
      if (num.tryParse(costo.text.replaceAll(',', '.')) != null)
        'costoEstimado': num.parse(costo.text.replaceAll(',', '.')),
    };
    for (final c in [descripcion, cantidad, unidad, costo]) {
      c.dispose();
    }
    if (ok != true) return;
    await _accion(() => _api.agregarRecurso(_id, datos), 'Recurso agregado.');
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

    final programable = _estadosProgramables.contains(_estado);
    final programada =
        (_o['fechaInicio'] != null) && listaMapas(_o['operarios']).isNotEmpty;
    if (_can('ordenes_servicio.programar')) {
      if (programable) {
        agregar(
          programada ? 'Editar programación' : 'Programar',
          Icons.event_note_outlined,
          () => _abrirProgramacion(reprogramar: false),
          principal: !programada,
        );
        if (programada) {
          agregar(
            'Emitir orden',
            Icons.send_outlined,
            _emitir,
            principal: true,
          );
        }
      }
      if (_estadosEnCurso.contains(_estado) && !programable) {
        agregar(
          'Reprogramar',
          Icons.update,
          () => _abrirProgramacion(reprogramar: true),
        );
      }
      if (const [
        'PROGRAMADA',
        'PENDIENTE_MATERIALES',
        'CONFIRMADA',
        'EN_EJECUCION',
      ].contains(_estado)) {
        agregar('Suspender', Icons.pause_circle_outline, () async {
          final motivo = await pedirTexto(
            context,
            titulo: 'Suspender orden',
            etiqueta: 'Motivo',
          );
          if (motivo != null) {
            await _accion(
              () => _api.suspender(_id, motivo),
              'Orden suspendida.',
            );
          }
        });
      }
      if (_estado == 'SUSPENDIDA') {
        agregar('Reanudar', Icons.play_circle_outline, () async {
          final motivo = await pedirTexto(
            context,
            titulo: 'Reanudar orden',
            etiqueta: 'Motivo',
          );
          if (motivo != null) {
            await _accion(() => _api.reanudar(_id, motivo), 'Orden reanudada.');
          }
        });
      }
    }
    if (_can('ordenes_servicio.verificar')) {
      if (_estado == 'PENDIENTE_VERIFICACION') {
        agregar(
          'Verificar',
          Icons.fact_check_outlined,
          _verificar,
          principal: true,
        );
      }
      if (_estado == 'EJECUTADA') {
        agregar(
          'Registrar entrega',
          Icons.handshake_outlined,
          _entrega,
          principal: true,
        );
      }
      if (_estado == 'EJECUTADA' || _estado == 'ENTREGADA') {
        agregar('Cerrar orden', Icons.task_alt, () async {
          final ok = await confirmar(
            context,
            titulo: 'Cerrar orden',
            mensaje:
                'La orden queda cerrada; las novedades que la originaron se marcan resueltas.',
            accion: 'Cerrar',
          );
          if (ok) await _accion(() => _api.cerrar(_id), 'Orden cerrada.');
        });
      }
    }
    if (_can('ordenes_servicio.facturacion') &&
        const ['EJECUTADA', 'ENTREGADA', 'CERRADA'].contains(_estado) &&
        _o['facturacion'] == null) {
      agregar(
        'Solicitar facturación',
        Icons.request_quote_outlined,
        () => _accion(
          () => _api.solicitarFacturacion(_id),
          'Solicitud de facturación creada.',
        ),
      );
    }
    agregar(
      'Orden interna (PDF)',
      Icons.picture_as_pdf_outlined,
      () => _documento('interna', 'orden_interna'),
    );
    agregar(
      'Confirmación al cliente (PDF)',
      Icons.picture_as_pdf_outlined,
      () => _documento('cliente', 'confirmacion_cliente'),
    );
    if (const ['ENTREGADA', 'CERRADA'].contains(_estado)) {
      agregar(
        'Acta de entrega (PDF)',
        Icons.picture_as_pdf_outlined,
        () => _documento('acta', 'acta'),
      );
    }
    if (_can('ordenes_servicio.cancelar') &&
        !const [
          'CERRADA',
          'CANCELADA',
          'ENTREGADA',
          'EJECUTADA',
        ].contains(_estado)) {
      agregar('Cancelar orden', Icons.cancel_outlined, () async {
        final motivo = await pedirTexto(
          context,
          titulo: 'Cancelar ${_o['codigo']}',
          etiqueta: 'Motivo de la cancelación',
          ayuda:
              'Las tareas pendientes se retiran del cronograma; las ya ejecutadas no se tocan.',
          confirmar: 'Cancelar orden',
        );
        if (motivo == null || !mounted) return;
        final notificado = await confirmar(
          context,
          titulo: 'Cliente',
          mensaje: '¿Ya se le avisó al cliente de la cancelación?',
          accion: 'Sí, ya sabe',
        );
        await _accion(
          () => _api.cancelarOrden(
            _id,
            motivo: motivo,
            notificadoCliente: notificado,
          ),
          'Orden cancelada.',
        );
      });
    }
    return acciones;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text('${_o['codigo'] ?? 'Orden de servicio'}')),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: RefreshIndicator(onRefresh: _cargar, child: _contenido()),
      ),
    );
  }

  Widget _contenido() {
    final alcance = mapa(_o['alcanceSnapshot']);
    final cliente = mapa(_o['cliente']);
    final conjunto = mapa(_o['conjunto']);
    final entrega = mapa(_o['entrega']);
    final factura = mapa(_o['facturacion']);
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                '${alcance['titulo'] ?? ''}',
                style: Theme.of(context).textTheme.titleLarge,
              ),
            ),
            EstadoChip(
              _estado,
              color: _estado == 'CANCELADA' ? Colors.grey : null,
            ),
          ],
        ),
        const SizedBox(height: 8),
        DatosLista([
          ('Cliente', '${cliente['nombre']}'),
          (
            'Cotización',
            '${mapa(_o['cotizacion'])['codigo']} v${mapa(_o['versionAprobada'])['numero']} · ${formatoPesos(mapa(_o['versionAprobada'])['total'])}',
          ),
          (
            'Lugar',
            conjunto['esSedeTecnica'] == true
                ? 'Sede técnica · ${mapa(_o['ubicacion'])['nombre'] ?? ''}'
                : '${conjunto['nombre']} · ${mapa(_o['ubicacion'])['nombre'] ?? ''}',
          ),
          ('Dirección', _o['direccionServicio'] as String?),
          (
            'Inicio',
            _o['fechaInicio'] == null
                ? 'Sin programar'
                : formatoFecha(_o['fechaInicio'], conHora: true),
          ),
          (
            'Fin',
            _o['fechaFin'] == null
                ? null
                : formatoFecha(_o['fechaFin'], conHora: true),
          ),
          (
            'Trabajadores',
            listaMapas(_o['operarios']).map((p) => p['nombre']).join(', '),
          ),
          ('Supervisor', _o['supervisorNombre'] as String?),
          ('Motivo de cancelación', _o['canceladaMotivo'] as String?),
        ]),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: _acciones()),
        if (_conflictos.isNotEmpty) ...[
          const SizedBox(height: 12),
          Card(
            color: const Color(0xFFFFF4E5),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${_conflictos.length} cruce(s) de horario',
                    style: const TextStyle(fontWeight: FontWeight.w800),
                  ),
                  for (final c in _conflictos)
                    Text(
                      '• ${c['operario']}: "${c['actividad']}" se cruza con la tarea #${c['tareaId']} ${c['descripcion']} '
                      '(${formatoFecha(c['inicio'], conHora: true)} – ${formatoFecha(c['fin'], conHora: true)})',
                    ),
                ],
              ),
            ),
          ),
        ],
        const SizedBox(height: 16),
        const Text(
          'Actividades',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
        ),
        if (listaMapas(_o['actividades']).isEmpty)
          const Text('Sin actividades: programe la orden.'),
        for (final a in listaMapas(_o['actividades']))
          ListTile(
            dense: true,
            contentPadding: EdgeInsets.zero,
            leading: Icon(
              a['tareaId'] == null
                  ? Icons.radio_button_unchecked
                  : Icons.event_available,
              color: a['estado'] == 'CANCELADA' ? Colors.grey : null,
            ),
            title: Text('${a['descripcion']}'),
            subtitle: Text(
              '${formatoFecha(a['fechaInicio'], conHora: true)} · ${a['duracionMinutos']} min'
              '${a['tarea'] == null ? '' : ' · tarea #${mapa(a['tarea'])['id']} ${etiquetaEstado('${mapa(a['tarea'])['estado']}')} · ${(mapa(a['tarea'])['evidencias'] as List? ?? const []).length} evidencia(s)'}',
            ),
            trailing: EstadoChip('${a['estado']}'),
          ),
        const SizedBox(height: 12),
        Row(
          children: [
            const Expanded(
              child: Text(
                'Recursos',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
              ),
            ),
            if (_can('ordenes_servicio.programar') &&
                !const ['CERRADA', 'CANCELADA'].contains(_estado))
              TextButton.icon(
                onPressed: _agregarRecurso,
                icon: const Icon(Icons.add),
                label: const Text('Agregar'),
              ),
          ],
        ),
        if (listaMapas(_o['recursos']).isEmpty)
          const Text('Sin recursos registrados.'),
        for (final r in listaMapas(_o['recursos']))
          ListTile(
            dense: true,
            contentPadding: EdgeInsets.zero,
            title: Text(
              '${etiquetaEstado('${r['tipo']}')}: ${r['descripcion']}',
            ),
            subtitle: Text(
              '${r['cantidad']} ${r['unidad']}${r['proveedor'] == null ? '' : ' · ${r['proveedor']}'}'
              '${r['costoEstimado'] == null ? '' : ' · estimado ${formatoPesos(r['costoEstimado'])}'}'
              '${r['costoReal'] == null ? '' : ' · real ${formatoPesos(r['costoReal'])}'}',
            ),
            trailing: _can('ordenes_servicio.programar')
                ? PopupMenuButton<String>(
                    tooltip: 'Cambiar estado',
                    onSelected: (estado) async {
                      num? costoReal;
                      if (estado == 'CONSUMIDO' &&
                          _can('cotizaciones.costos_ver')) {
                        final texto = await pedirTexto(
                          context,
                          titulo: 'Costo real (opcional)',
                          etiqueta: 'Valor en pesos',
                          minimo: 0,
                        );
                        costoReal = num.tryParse(
                          (texto ?? '')
                              .replaceAll('.', '')
                              .replaceAll(',', '.'),
                        );
                      }
                      await _accion(
                        () => _api.estadoRecurso(
                          _id,
                          (r['id'] as num).toInt(),
                          estado,
                          costoReal: costoReal,
                        ),
                        'Recurso actualizado.',
                      );
                    },
                    itemBuilder: (_) =>
                        const [
                              'REQUERIDO',
                              'RESERVADO',
                              'ENTREGADO',
                              'DEVUELTO',
                              'CONSUMIDO',
                              'FALTANTE',
                              'CANCELADO',
                            ]
                            .map(
                              (e) => PopupMenuItem(
                                value: e,
                                child: Text(etiquetaEstado(e)),
                              ),
                            )
                            .toList(),
                    child: EstadoChip(
                      '${r['estado']}',
                      color: r['estado'] == 'FALTANTE' ? Colors.red : null,
                    ),
                  )
                : EstadoChip('${r['estado']}'),
          ),
        const SizedBox(height: 12),
        ExpansionTile(
          tilePadding: EdgeInsets.zero,
          title: const Text(
            'Alcance aprobado (no se modifica)',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          children: [
            DatosLista([
              ('Objeto', alcance['objeto'] as String?),
              ('Alcance', alcance['alcance'] as String?),
              ('Incluye', alcance['inclusiones'] as String?),
              ('No incluye', alcance['exclusiones'] as String?),
              (
                'Aprobada por',
                mapa(alcance['aprobacion'])['nombre'] as String?,
              ),
            ]),
            for (final i in listaMapas(alcance['items']))
              ListTile(
                dense: true,
                title: Text('${i['descripcion']}'),
                trailing: Text('${i['cantidad']} ${i['unidad']}'),
              ),
          ],
        ),
        if (entrega.isNotEmpty) ...[
          const Divider(),
          const Text(
            'Verificación y entrega',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
          DatosLista([
            (
              'Concepto del supervisor',
              entrega['conceptoSupervision'] as String?,
            ),
            (
              'Verificada',
              formatoFecha(entrega['verificadoEn'], conHora: true),
            ),
            (
              'Aceptada por el cliente',
              entrega['aceptadaEn'] == null
                  ? 'Pendiente'
                  : (entrega['aceptadaPorCliente'] == true ? 'Sí' : 'No'),
            ),
            ('Recibe', entrega['nombreRecibe'] as String?),
            ('Medio', entrega['medioAceptacion'] as String?),
          ]),
        ],
        if (factura.isNotEmpty) ...[
          const Divider(),
          const Text(
            'Facturación',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
          DatosLista([
            ('Estado', etiquetaEstado('${factura['estado']}')),
            ('Valor', formatoPesos(factura['valor'])),
            (
              'Factura',
              factura['numeroFacturaExterna'] == null
                  ? 'Sin registrar'
                  : '${factura['numeroFacturaExterna']} (${factura['sistemaExterno']})',
            ),
          ]),
        ],
        const Divider(),
        ExpansionTile(
          tilePadding: EdgeInsets.zero,
          title: Text(
            'Historial (${listaMapas(_o['eventos']).length})',
            style: const TextStyle(fontWeight: FontWeight.w800),
          ),
          children: [
            for (final e in listaMapas(_o['eventos']))
              ListTile(
                dense: true,
                title: Text(etiquetaEstado('${e['tipo']}')),
                subtitle: Text(
                  '${formatoFecha(e['creadoEn'], conHora: true)}${e['motivo'] == null ? '' : ' · ${e['motivo']}'}',
                ),
              ),
          ],
        ),
        const SizedBox(height: 24),
      ],
    );
  }
}

class _ActividadEdicion {
  _ActividadEdicion({
    this.id,
    required this.descripcion,
    required this.inicio,
    required this.minutos,
  });

  final int? id;
  String descripcion;
  DateTime inicio;
  int minutos;

  DateTime get fin => inicio.add(Duration(minutes: minutos));
}

/// Programar o reprogramar (con motivo) una orden: fechas, trabajadores de la
/// base de ControlApp, supervisor, instrucciones y actividades.
class _ProgramacionOrdenPage extends StatefulWidget {
  const _ProgramacionOrdenPage({
    required this.orden,
    required this.reprogramar,
  });

  final Map<String, dynamic> orden;
  final bool reprogramar;

  @override
  State<_ProgramacionOrdenPage> createState() => _ProgramacionOrdenPageState();
}

class _ProgramacionOrdenPageState extends State<_ProgramacionOrdenPage> {
  final ComercialApi _api = ComercialApi();
  final _c = {
    for (final k in [
      'instruccionesSeguridad',
      'evidenciasRequeridas',
      'instruccionesAcceso',
      'observaciones',
      'motivo',
    ])
      k: TextEditingController(),
  };
  List<PersonaBasica> _operarios = const [];
  List<PersonaBasica> _supervisores = const [];
  final Set<String> _asignados = {};
  String? _responsable;
  String? _supervisor;
  late DateTime _inicio;
  late DateTime _fin;
  final List<_ActividadEdicion> _actividades = [];
  bool _notificadoCliente = false;
  bool _cargando = true;
  bool _guardando = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final o = widget.orden;
    final manana = DateTime.now().add(const Duration(days: 1));
    _inicio =
        DateTime.tryParse('${o['fechaInicio']}')?.toLocal() ??
        DateTime(manana.year, manana.month, manana.day, 8);
    _fin =
        DateTime.tryParse('${o['fechaFin']}')?.toLocal() ??
        _inicio.add(const Duration(hours: 8));
    _asignados.addAll(
      (o['operariosIds'] as List? ?? const []).map((e) => '$e'),
    );
    _responsable = o['responsableOperarioId'] as String?;
    _supervisor = o['supervisorId'] as String?;
    for (final k in [
      'instruccionesSeguridad',
      'evidenciasRequeridas',
      'instruccionesAcceso',
      'observaciones',
    ]) {
      _c[k]!.text = '${o[k] ?? ''}';
    }
    final existentes = listaMapas(
      o['actividades'],
    ).where((a) => a['estado'] != 'CANCELADA');
    for (final a in existentes) {
      _actividades.add(
        _ActividadEdicion(
          id: widget.reprogramar ? (a['id'] as num).toInt() : null,
          descripcion: '${a['descripcion']}',
          inicio:
              DateTime.tryParse('${a['fechaInicio']}')?.toLocal() ?? _inicio,
          minutos: (a['duracionMinutos'] as num?)?.toInt() ?? 60,
        ),
      );
    }
    if (_actividades.isEmpty) {
      final alcance = mapa(o['alcanceSnapshot']);
      final items = listaMapas(alcance['items']);
      if (items.isEmpty) {
        _actividades.add(
          _ActividadEdicion(
            descripcion: '${alcance['titulo'] ?? ''}',
            inicio: _inicio,
            minutos: 120,
          ),
        );
      } else {
        var cursor = _inicio;
        for (final i in items) {
          _actividades.add(
            _ActividadEdicion(
              descripcion: '${i['descripcion']}',
              inicio: cursor,
              minutos: 120,
            ),
          );
          cursor = cursor.add(const Duration(minutes: 120));
        }
      }
    }
    _cargar();
  }

  @override
  void dispose() {
    for (final c in _c.values) {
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
      final (operarios, supervisores) = await PersonasModulosApi().personas();
      if (mounted) {
        setState(() {
          _operarios = operarios;
          _supervisores = supervisores;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<DateTime?> _elegirFechaHora(DateTime inicial) async {
    final fecha = await showDatePicker(
      context: context,
      initialDate: inicial,
      firstDate: DateTime.now().subtract(const Duration(days: 30)),
      lastDate: DateTime.now().add(const Duration(days: 730)),
    );
    if (fecha == null || !mounted) return null;
    final hora = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(inicial),
    );
    if (hora == null) return null;
    return DateTime(fecha.year, fecha.month, fecha.day, hora.hour, hora.minute);
  }

  String? _texto(String k) =>
      _c[k]!.text.trim().isEmpty ? null : _c[k]!.text.trim();

  Future<void> _guardar() async {
    if (_asignados.isEmpty) {
      AppFeedback.showError(context, message: 'Asigne al menos un trabajador.');
      return;
    }
    if (_actividades.isEmpty ||
        _actividades.any((a) => a.descripcion.trim().length < 3)) {
      AppFeedback.showError(
        context,
        message: 'Cada actividad necesita una descripción.',
      );
      return;
    }
    if (widget.reprogramar && (_texto('motivo')?.length ?? 0) < 5) {
      AppFeedback.showError(
        context,
        message: 'Escriba el motivo de la reprogramación.',
      );
      return;
    }
    setState(() => _guardando = true);
    try {
      final datos = <String, dynamic>{
        'version': widget.orden['version'],
        'fechaInicio': _inicio.toUtc().toIso8601String(),
        'fechaFin': _fin.toUtc().toIso8601String(),
        'operariosIds': _asignados.toList(),
        'responsableOperarioId': _asignados.contains(_responsable)
            ? _responsable
            : null,
        'supervisorId': _supervisor,
        'instruccionesSeguridad': _texto('instruccionesSeguridad'),
        'evidenciasRequeridas': _texto('evidenciasRequeridas'),
        'instruccionesAcceso': _texto('instruccionesAcceso'),
        'observaciones': _texto('observaciones'),
        'actividades': _actividades
            .map(
              (a) => {
                if (a.id != null) 'id': a.id,
                'descripcion': a.descripcion.trim(),
                'fechaInicio': a.inicio.toUtc().toIso8601String(),
                'fechaFin': a.fin.toUtc().toIso8601String(),
                'duracionMinutos': a.minutos,
              },
            )
            .toList(),
      };
      final id = (widget.orden['id'] as num).toInt();
      if (widget.reprogramar) {
        await _api.reprogramar(id, {
          ...datos,
          'motivo': _texto('motivo'),
          'notificadoCliente': _notificadoCliente,
        });
      } else {
        await _api.programar(id, datos);
      }
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) {
        AppFeedback.showError(context, message: AppError.messageOf(e));
      }
    } finally {
      if (mounted) setState(() => _guardando = false);
    }
  }

  Widget _botonFecha(
    String etiqueta,
    DateTime valor,
    ValueChanged<DateTime> onCambio,
  ) => OutlinedButton.icon(
    onPressed: () async {
      final nueva = await _elegirFechaHora(valor);
      if (nueva != null) setState(() => onCambio(nueva));
    },
    icon: const Icon(Icons.schedule),
    label: Text('$etiqueta: ${formatoFecha(valor, conHora: true)}'),
  );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(
          widget.reprogramar
              ? 'Reprogramar ${widget.orden['codigo']}'
              : 'Programar ${widget.orden['codigo']}',
        ),
      ),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (widget.reprogramar) ...[
              TextField(
                controller: _c['motivo'],
                minLines: 2,
                maxLines: 4,
                decoration: const InputDecoration(
                  labelText: 'Motivo de la reprogramación (obligatorio)',
                ),
              ),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                value: _notificadoCliente,
                onChanged: (v) =>
                    setState(() => _notificadoCliente = v ?? false),
                title: const Text('Ya se le avisó al cliente'),
              ),
              const Text(
                'Las actividades ya ejecutadas no se modifican; las pendientes se actualizan en el cronograma.',
                style: TextStyle(fontSize: 12),
              ),
              const SizedBox(height: 12),
            ],
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                _botonFecha('Inicio', _inicio, (v) {
                  _inicio = v;
                  if (!_fin.isAfter(_inicio)) {
                    _fin = _inicio.add(const Duration(hours: 8));
                  }
                }),
                _botonFecha('Fin', _fin, (v) => _fin = v),
              ],
            ),
            const SizedBox(height: 12),
            const Text(
              'Trabajadores',
              style: TextStyle(fontWeight: FontWeight.w800),
            ),
            SearchableSelectField<String>(
              label: 'Agregar trabajador',
              value: null,
              options: _operarios
                  .where((o) => !_asignados.contains(o.id))
                  .map(
                    (o) => SearchableSelectOption(
                      value: o.id,
                      label: o.nombre,
                      subtitle: o.id,
                    ),
                  )
                  .toList(),
              onChanged: (v) {
                if (v != null) setState(() => _asignados.add(v));
              },
            ),
            Wrap(
              spacing: 6,
              children: [
                for (final id in _asignados)
                  InputChip(
                    label: Text(
                      _operarios.where((o) => o.id == id).firstOrNull?.nombre ??
                          id,
                    ),
                    avatar: _responsable == id
                        ? const Icon(Icons.star, size: 16)
                        : null,
                    onPressed: () => setState(() => _responsable = id),
                    onDeleted: () => setState(() {
                      _asignados.remove(id);
                      if (_responsable == id) _responsable = null;
                    }),
                  ),
              ],
            ),
            if (_asignados.isNotEmpty)
              const Text(
                'Toque un trabajador para marcarlo como responsable.',
                style: TextStyle(fontSize: 12),
              ),
            const SizedBox(height: 8),
            SearchableSelectField<String>(
              label: 'Supervisor (opcional)',
              value: _supervisor,
              clearLabel: 'Sin supervisor',
              options: _supervisores
                  .map(
                    (s) => SearchableSelectOption(value: s.id, label: s.nombre),
                  )
                  .toList(),
              onChanged: (v) => setState(() => _supervisor = v),
            ),
            const SizedBox(height: 12),
            const Text(
              'Actividades',
              style: TextStyle(fontWeight: FontWeight.w800),
            ),
            for (final (i, a) in _actividades.indexed)
              Card(
                key: ObjectKey(a),
                child: Padding(
                  padding: const EdgeInsets.all(8),
                  child: Column(
                    children: [
                      TextFormField(
                        initialValue: a.descripcion,
                        decoration: InputDecoration(
                          labelText: 'Actividad ${i + 1}',
                        ),
                        onChanged: (v) => a.descripcion = v,
                      ),
                      Row(
                        children: [
                          Expanded(
                            child: TextButton.icon(
                              onPressed: () async {
                                final nueva = await _elegirFechaHora(a.inicio);
                                if (nueva != null) {
                                  setState(() => a.inicio = nueva);
                                }
                              },
                              icon: const Icon(Icons.schedule, size: 18),
                              label: Text(
                                formatoFecha(a.inicio, conHora: true),
                              ),
                            ),
                          ),
                          SizedBox(
                            width: 110,
                            child: TextFormField(
                              initialValue: '${a.minutos}',
                              keyboardType: TextInputType.number,
                              decoration: const InputDecoration(
                                labelText: 'Minutos',
                              ),
                              onChanged: (v) => setState(
                                () => a.minutos = (int.tryParse(v) ?? a.minutos)
                                    .clamp(5, 24 * 60),
                              ),
                            ),
                          ),
                          IconButton(
                            tooltip: 'Quitar actividad',
                            onPressed: _actividades.length == 1
                                ? null
                                : () =>
                                      setState(() => _actividades.removeAt(i)),
                            icon: const Icon(Icons.delete_outline),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            TextButton.icon(
              onPressed: () => setState(
                () => _actividades.add(
                  _ActividadEdicion(
                    descripcion: '',
                    inicio: _actividades.isEmpty
                        ? _inicio
                        : _actividades.last.fin,
                    minutos: 60,
                  ),
                ),
              ),
              icon: const Icon(Icons.add),
              label: const Text('Agregar actividad'),
            ),
            const SizedBox(height: 8),
            for (final (k, etiqueta) in const [
              ('instruccionesSeguridad', 'Instrucciones de seguridad y EPP'),
              (
                'evidenciasRequeridas',
                'Evidencias que debe dejar el trabajador',
              ),
              ('instruccionesAcceso', 'Instrucciones de acceso al lugar'),
              ('observaciones', 'Observaciones'),
            ])
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: TextField(
                  controller: _c[k],
                  minLines: 1,
                  maxLines: 4,
                  decoration: InputDecoration(labelText: etiqueta),
                ),
              ),
            FilledButton.icon(
              onPressed: _guardando ? null : _guardar,
              icon: const Icon(Icons.save),
              label: Text(
                _guardando
                    ? 'Guardando…'
                    : (widget.reprogramar
                          ? 'Reprogramar'
                          : 'Guardar programación'),
              ),
            ),
            if (!widget.reprogramar)
              const Padding(
                padding: EdgeInsets.only(top: 8),
                child: Text(
                  'Guardar no crea tareas todavía: revise los cruces de horario y luego "Emitir orden".',
                  style: TextStyle(fontSize: 12),
                ),
              ),
            const SizedBox(height: 24),
          ],
        ),
      ),
    );
  }
}
