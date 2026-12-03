import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/api/novedades_api.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Novedades de campo. El supervisor las clasifica: ordinaria (contrato),
/// adicional (se pide cotización, nunca un cargo automático) o seguridad
/// (protocolo inmediato: una piscina se restringe sin esperar cotización).
class NovedadesPage extends StatefulWidget {
  const NovedadesPage({super.key, this.conjuntoId});

  final String? conjuntoId;

  @override
  State<NovedadesPage> createState() => _NovedadesPageState();
}

class _NovedadesPageState extends State<NovedadesPage> {
  final NovedadesApi _api = NovedadesApi();
  List<Map<String, dynamic>> _novedades = const [];
  bool _soloAbiertas = true;
  bool _cargando = true;
  String? _error;

  bool get _gestiona => PermissionService.instance.can('novedades.gestionar');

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
      final lista = await _api.listar(
        conjuntoId: widget.conjuntoId,
        abiertas: _soloAbiertas,
      );
      if (mounted) setState(() => _novedades = lista);
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _hacer(Future<void> Function() accion, String exito) async {
    await ejecutarAccion(context, accion, exito: exito);
    if (mounted) _cargar();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Novedades'),
        actions: [
          FilterChip(
            label: const Text('Solo abiertas'),
            selected: _soloAbiertas,
            onSelected: (v) {
              setState(() => _soloAbiertas = v);
              _cargar();
            },
          ),
          const SizedBox(width: 8),
        ],
      ),
      floatingActionButton:
          widget.conjuntoId != null &&
              PermissionService.instance.can('novedades.reportar')
          ? FloatingActionButton.extended(
              onPressed: () async {
                await Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) =>
                        ReportarNovedadPage(conjuntoId: widget.conjuntoId!),
                  ),
                );
                _cargar();
              },
              icon: const Icon(Icons.add_alert_outlined),
              label: const Text('Reportar'),
            )
          : null,
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: _novedades.isEmpty
            ? const Center(child: Text('No hay novedades.'))
            : RefreshIndicator(
                onRefresh: _cargar,
                child: ListView.builder(
                  padding: const EdgeInsets.fromLTRB(12, 12, 12, 80),
                  itemCount: _novedades.length,
                  itemBuilder: (_, i) => _tarjeta(_novedades[i]),
                ),
              ),
      ),
    );
  }

  Widget _tarjeta(Map<String, dynamic> n) {
    final id = (n['id'] as num).toInt();
    final abierta = n['estado'] == 'ABIERTA' || n['estado'] == 'EN_GESTION';
    final piscina = mapa(mapa(n['elemento'])['piscina']);
    final solicitudes = listaMapas(n['solicitudesCotizacion']);
    final clasificacion = '${n['clasificacion']}';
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
                    '${n['titulo']}',
                    style: const TextStyle(fontWeight: FontWeight.w800),
                  ),
                ),
                EstadoChip(
                  '${n['estado']}',
                  color: abierta ? Colors.orange : Colors.grey,
                ),
              ],
            ),
            Text(
              '${mapa(n['conjunto'])['nombre'] ?? ''}${piscina.isEmpty ? '' : ' · ${piscina['nombre']}'} · ${formatoFecha(n['creadaEn'], conHora: true)}',
            ),
            const SizedBox(height: 4),
            Text('${n['descripcion']}'),
            const SizedBox(height: 6),
            Wrap(
              spacing: 6,
              children: [
                EstadoChip(
                  clasificacion,
                  color: clasificacion == 'SEGURIDAD'
                      ? Colors.red
                      : (clasificacion == 'ADICIONAL' ? Colors.indigo : null),
                ),
                if ((n['evidencias'] as List? ?? const []).isNotEmpty)
                  Chip(
                    label: Text('${(n['evidencias'] as List).length} foto(s)'),
                  ),
              ],
            ),
            for (final s in solicitudes)
              for (final c in listaMapas(s['cotizaciones']))
                Text(
                  'Cotización ${c['codigo']} (${etiquetaEstado('${c['estado']}')})${c['orden'] == null ? '' : ' · orden ${mapa(c['orden'])['codigo']} (${etiquetaEstado('${mapa(c['orden'])['estado']}')})'}',
                ),
            if (solicitudes.isNotEmpty &&
                listaMapas(solicitudes.first['cotizaciones']).isEmpty)
              const Text('Solicitud de cotización enviada al área comercial.'),
            if (n['resolucion'] != null) Text('Resolución: ${n['resolucion']}'),
            if (abierta && _gestiona)
              Wrap(
                spacing: 8,
                children: [
                  PopupMenuButton<String>(
                    onSelected: (c) => _hacer(
                      () => _api.clasificar(id, c),
                      c == 'SEGURIDAD'
                          ? 'Clasificada. Se activó el protocolo de seguridad.'
                          : 'Clasificada.',
                    ),
                    itemBuilder: (_) => const [
                      PopupMenuItem(
                        value: 'ORDINARIA',
                        child: Text('Ordinaria (contrato)'),
                      ),
                      PopupMenuItem(
                        value: 'ADICIONAL',
                        child: Text('Adicional (cotizar)'),
                      ),
                      PopupMenuItem(
                        value: 'SEGURIDAD',
                        child: Text('Seguridad (protocolo inmediato)'),
                      ),
                    ],
                    child: const Padding(
                      padding: EdgeInsets.all(8),
                      child: Text(
                        'Clasificar ▾',
                        style: TextStyle(fontWeight: FontWeight.w700),
                      ),
                    ),
                  ),
                  if (clasificacion == 'ADICIONAL' && solicitudes.isEmpty)
                    OutlinedButton(
                      onPressed: () => _hacer(
                        () => _api.solicitarCotizacion(id),
                        'Solicitud de cotización creada.',
                      ),
                      child: const Text('Pedir cotización'),
                    ),
                  TextButton(
                    onPressed: () async {
                      final texto = await pedirTexto(
                        context,
                        titulo: 'Resolver novedad',
                        etiqueta: 'Cómo se resolvió',
                      );
                      if (texto != null) {
                        await _hacer(
                          () => _api.resolver(id, texto),
                          'Novedad resuelta.',
                        );
                      }
                    },
                    child: const Text('Resolver'),
                  ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

/// Reporte de una novedad desde el celular, con fotos y, si aplica, la piscina.
class ReportarNovedadPage extends StatefulWidget {
  const ReportarNovedadPage({
    super.key,
    required this.conjuntoId,
    this.tareaId,
  });

  final String conjuntoId;
  final int? tareaId;

  @override
  State<ReportarNovedadPage> createState() => _ReportarNovedadPageState();
}

class _ReportarNovedadPageState extends State<ReportarNovedadPage> {
  final _titulo = TextEditingController();
  final _descripcion = TextEditingController();
  List<ArchivoSubida> _fotos = const [];
  List<Map<String, dynamic>> _piscinas = const [];
  int? _piscinaId;
  bool _enviando = false;

  @override
  void initState() {
    super.initState();
    if (PermissionService.instance.can('piscinas.ver')) {
      PiscinasApi()
          .listar(conjuntoId: widget.conjuntoId)
          .then((lista) {
            if (mounted) {
              setState(
                () => _piscinas = lista
                    .map((p) => {'id': p.id, 'nombre': p.nombre})
                    .toList(),
              );
            }
          })
          .catchError((_) {});
    }
  }

  @override
  void dispose() {
    _titulo.dispose();
    _descripcion.dispose();
    super.dispose();
  }

  Future<void> _enviar() async {
    if (_titulo.text.trim().length < 3 || _descripcion.text.trim().length < 5) {
      AppFeedback.showError(
        context,
        message: 'Escriba un título y una descripción.',
      );
      return;
    }
    setState(() => _enviando = true);
    try {
      await NovedadesApi().reportar(
        conjuntoId: widget.conjuntoId,
        titulo: _titulo.text.trim(),
        descripcion: _descripcion.text.trim(),
        piscinaId: _piscinaId,
        tareaId: widget.tareaId,
        fotos: _fotos,
      );
      if (!mounted) return;
      AppFeedback.showInfo(
        context,
        title: 'Enviada',
        message: 'Novedad reportada. El supervisor la revisará.',
      );
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) {
        AppFeedback.showError(context, message: AppError.messageOf(e));
      }
    } finally {
      if (mounted) setState(() => _enviando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Reportar novedad')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text(
            'Fallas, trabajos adicionales que encontró o condiciones inseguras. No cambie usted el alcance de un trabajo: repórtelo aquí.',
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _titulo,
            decoration: const InputDecoration(
              labelText: 'Qué pasa (ej. bomba con fuga)',
            ),
          ),
          const SizedBox(height: 8),
          TextField(
            controller: _descripcion,
            minLines: 3,
            maxLines: 6,
            decoration: const InputDecoration(labelText: 'Descripción'),
          ),
          if (_piscinas.isNotEmpty) ...[
            const SizedBox(height: 8),
            DropdownButtonFormField<int?>(
              initialValue: _piscinaId,
              decoration: const InputDecoration(
                labelText: 'Piscina (si aplica)',
              ),
              items: [
                const DropdownMenuItem<int?>(
                  value: null,
                  child: Text('Ninguna'),
                ),
                for (final p in _piscinas)
                  DropdownMenuItem<int?>(
                    value: p['id'] as int,
                    child: Text('${p['nombre']}'),
                  ),
              ],
              onChanged: (v) => setState(() => _piscinaId = v),
            ),
          ],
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
              _fotos.isEmpty ? 'Agregar fotos' : '${_fotos.length} foto(s)',
            ),
          ),
          const SizedBox(height: 16),
          FilledButton.icon(
            onPressed: _enviando ? null : _enviar,
            icon: const Icon(Icons.send),
            label: Text(_enviando ? 'Enviando…' : 'Enviar'),
          ),
        ],
      ),
    );
  }
}
