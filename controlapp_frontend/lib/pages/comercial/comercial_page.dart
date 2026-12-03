import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/comercial_api.dart';
import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/pages/comercial/clientes_comerciales_page.dart';
import 'package:flutter_application_1/pages/comercial/configuracion_comercial_page.dart';
import 'package:flutter_application_1/pages/comercial/costos_insumos_page.dart';
import 'package:flutter_application_1/pages/comercial/cotizacion_detalle_page.dart';
import 'package:flutter_application_1/pages/comercial/cotizacion_form_page.dart';
import 'package:flutter_application_1/pages/comercial/orden_servicio_detalle_page.dart';
import 'package:flutter_application_1/pages/novedades/novedades_page.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Módulo comercial: panel, cotizaciones, órdenes de servicio, solicitudes y
/// facturación (docs/comercial.md).
class ComercialPage extends StatefulWidget {
  const ComercialPage({super.key});

  @override
  State<ComercialPage> createState() => _ComercialPageState();
}

class _ComercialPageState extends State<ComercialPage>
    with SingleTickerProviderStateMixin {
  final ComercialApi _api = ComercialApi();
  late final TabController _tabs = TabController(length: 5, vsync: this);
  Map<String, dynamic> _panel = const {};
  List<Map<String, dynamic>> _cotizaciones = const [];
  List<Map<String, dynamic>> _ordenes = const [];
  List<Map<String, dynamic>> _sinOrden = const [];
  List<Map<String, dynamic>> _solicitudes = const [];
  List<Map<String, dynamic>> _facturacion = const [];
  String? _filtroEstado;
  final _buscar = TextEditingController();
  bool _cargando = true;
  String? _error;

  bool _can(String p) => PermissionService.instance.can(p);

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  @override
  void dispose() {
    _tabs.dispose();
    _buscar.dispose();
    super.dispose();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final verCot = _can('cotizaciones.ver');
      final verOrd = _can('ordenes_servicio.ver');
      final r = await Future.wait<dynamic>([
        _api.panel(),
        verCot
            ? _api.cotizaciones(
                estado: _filtroEstado,
                buscar: _buscar.text.trim(),
              )
            : Future.value(<Map<String, dynamic>>[]),
        verOrd ? _api.ordenes() : Future.value(<Map<String, dynamic>>[]),
        _can('ordenes_servicio.crear')
            ? _api.aprobadasSinOrden()
            : Future.value(<Map<String, dynamic>>[]),
        verCot ? _api.solicitudes() : Future.value(<Map<String, dynamic>>[]),
        _can('ordenes_servicio.facturacion')
            ? _api.facturacion()
            : Future.value(<Map<String, dynamic>>[]),
      ]);
      if (!mounted) return;
      setState(() {
        _panel = r[0] as Map<String, dynamic>;
        _cotizaciones = r[1] as List<Map<String, dynamic>>;
        _ordenes = r[2] as List<Map<String, dynamic>>;
        _sinOrden = r[3] as List<Map<String, dynamic>>;
        _solicitudes = r[4] as List<Map<String, dynamic>>;
        _facturacion = r[5] as List<Map<String, dynamic>>;
      });
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _abrir(Widget pagina) async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => pagina));
    if (mounted) _cargar();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Comercial'),
        actions: [
          if (_can('cotizaciones.ver'))
            IconButton(
              tooltip: 'Clientes y prospectos',
              onPressed: () => _abrir(const ClientesComercialesPage()),
              icon: const Icon(Icons.people_alt_outlined),
            ),
          if (_can('novedades.ver'))
            IconButton(
              tooltip: 'Novedades',
              onPressed: () => _abrir(const NovedadesPage()),
              icon: const Icon(Icons.report_problem_outlined),
            ),
          if (_can('cotizaciones.costos_ver'))
            IconButton(
              tooltip: 'Costos de insumos',
              onPressed: () => _abrir(const CostosInsumosPage()),
              icon: const Icon(Icons.price_change_outlined),
            ),
          if (_can('comercial.configurar'))
            IconButton(
              tooltip: 'Configuración comercial',
              onPressed: () => _abrir(const ConfiguracionComercialPage()),
              icon: const Icon(Icons.settings_outlined),
            ),
        ],
        bottom: TabBar(
          labelColor: Colors.white,
          unselectedLabelColor: Colors.white70,
          indicatorColor: Colors.white,
          controller: _tabs,
          isScrollable: true,
          tabs: [
            const Tab(text: 'Panel'),
            Tab(text: 'Cotizaciones (${_cotizaciones.length})'),
            Tab(text: 'Órdenes (${_ordenes.length})'),
            Tab(
              text:
                  'Solicitudes (${_solicitudes.where((s) => s['estado'] == 'NUEVA' || s['estado'] == 'EN_COTIZACION').length})',
            ),
            const Tab(text: 'Facturación'),
          ],
        ),
      ),
      floatingActionButton: _can('cotizaciones.crear')
          ? FloatingActionButton.extended(
              onPressed: () => _abrir(const CotizacionFormPage()),
              icon: const Icon(Icons.add),
              label: const Text('Nueva cotización'),
            )
          : null,
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: TabBarView(
          controller: _tabs,
          children: [
            _vistaPanel(),
            _vistaCotizaciones(),
            _vistaOrdenes(),
            _vistaSolicitudes(),
            _vistaFacturacion(),
          ],
        ),
      ),
    );
  }

  Widget _vistaPanel() {
    final c = mapa(_panel['cotizaciones']);
    final o = mapa(_panel['ordenes']);
    final tasa = mapa(_panel['tasaConversion']);
    final rent = mapa(_panel['rentabilidad']);
    KpiTarjeta kpi(
      String titulo,
      Map<String, dynamic> a, {
      String? estado,
      Color? color,
    }) => KpiTarjeta(
      titulo: titulo,
      valor: '${a['cantidad'] ?? 0}',
      detalle: formatoPesos(a['valor']),
      color: color,
      onTap: () {
        setState(() => _filtroEstado = estado);
        _cargar();
        _tabs.animateTo(1);
      },
    );
    return RefreshIndicator(
      onRefresh: _cargar,
      child: ListView(
        padding: const EdgeInsets.all(12),
        children: [
          const Text(
            'Cotizaciones',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              kpi('Borradores', mapa(c['borradores']), estado: 'BORRADOR'),
              kpi('Emitidas', mapa(c['emitidas'])),
              kpi(
                'Pendientes de respuesta',
                mapa(c['pendientesRespuesta']),
                estado: 'PENDIENTE_RESPUESTA',
                color: Colors.orange,
              ),
              kpi(
                'Vencidas',
                mapa(c['vencidas']),
                estado: 'VENCIDA',
                color: Colors.red,
              ),
              kpi(
                'Aprobadas',
                mapa(c['aprobadas']),
                estado: 'APROBADA',
                color: Colors.green,
              ),
              kpi('Rechazadas', mapa(c['rechazadas']), estado: 'RECHAZADA'),
              kpi(
                'Anuladas',
                mapa(c['anuladas']),
                estado: 'ANULADA',
                color: Colors.grey,
              ),
              KpiTarjeta(
                titulo: 'Tasa de conversión',
                valor: tasa['valor'] == null
                    ? 'Sin datos'
                    : '${tasa['valor']} %',
                detalle:
                    '${tasa['numerador'] ?? 0} de ${tasa['denominador'] ?? 0} decididas',
              ),
              KpiTarjeta(
                titulo: 'Días promedio hasta aprobación',
                valor: '${_panel['tiempoPromedioAprobacionDias'] ?? '—'}',
              ),
            ],
          ),
          const SizedBox(height: 16),
          const Text(
            'Órdenes de servicio',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 6),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              for (final (t, k) in const [
                ('Por programar', 'pendientesProgramacion'),
                ('Esperan materiales', 'pendientesMateriales'),
                ('Programadas', 'programadas'),
                ('En ejecución', 'enEjecucion'),
                ('Por verificar', 'pendientesVerificacion'),
                ('Cerradas', 'cerradas'),
                ('Por facturar', 'pendientesFacturacion'),
              ])
                KpiTarjeta(
                  titulo: t,
                  valor: '${o[k] ?? 0}',
                  onTap: () =>
                      _tabs.animateTo(k == 'pendientesFacturacion' ? 4 : 2),
                ),
              KpiTarjeta(
                titulo: 'Valor por facturar',
                valor: formatoPesos(o['valorPendienteFacturacion']),
                onTap: () => _tabs.animateTo(4),
              ),
            ],
          ),
          if (rent.isNotEmpty) ...[
            const SizedBox(height: 16),
            const Text(
              'Rentabilidad (interno)',
              style: TextStyle(fontWeight: FontWeight.w800),
            ),
            Wrap(
              spacing: 10,
              runSpacing: 10,
              children: [
                KpiTarjeta(
                  titulo: 'Estimada (aprobadas)',
                  valor: rent['estimadaAprobadas'] == null
                      ? 'Sin costos'
                      : formatoPesos(rent['estimadaAprobadas']),
                  detalle: '${rent['cotizacionesConCostos']} con costos',
                ),
                KpiTarjeta(
                  titulo: 'Real (cerradas)',
                  valor: rent['realOrdenesCerradas'] == null
                      ? 'Sin costos'
                      : formatoPesos(rent['realOrdenesCerradas']),
                  detalle: '${rent['ordenesCerradasConCosto']} con costos',
                ),
              ],
            ),
          ],
          const SizedBox(height: 16),
          const Text(
            'Por línea de negocio',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          for (final l in listaMapas(_panel['porLinea']))
            ListTile(
              dense: true,
              title: Text('${l['clave']}'),
              trailing: Text('${l['cantidad']} · ${formatoPesos(l['valor'])}'),
            ),
        ],
      ),
    );
  }

  Widget _vistaCotizaciones() {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _buscar,
                  decoration: const InputDecoration(
                    prefixIcon: Icon(Icons.search),
                    hintText: 'Código, cliente o servicio',
                  ),
                  onSubmitted: (_) => _cargar(),
                ),
              ),
              const SizedBox(width: 8),
              DropdownButton<String?>(
                value: _filtroEstado,
                hint: const Text('Estado'),
                items: [
                  const DropdownMenuItem<String?>(
                    value: null,
                    child: Text('Todos'),
                  ),
                  for (final e in const [
                    'BORRADOR',
                    'EN_REVISION',
                    'AUTORIZADA',
                    'EMITIDA',
                    'PENDIENTE_RESPUESTA',
                    'VENCIDA',
                    'APROBADA',
                    'RECHAZADA',
                    'REQUIERE_MODIFICACION',
                    'ANULADA',
                  ])
                    DropdownMenuItem<String?>(
                      value: e,
                      child: Text(etiquetaEstado(e)),
                    ),
                ],
                onChanged: (v) {
                  setState(() => _filtroEstado = v);
                  _cargar();
                },
              ),
            ],
          ),
        ),
        Expanded(
          child: _cotizaciones.isEmpty
              ? const Center(child: Text('No hay cotizaciones.'))
              : ListView.builder(
                  padding: const EdgeInsets.fromLTRB(12, 8, 12, 80),
                  itemCount: _cotizaciones.length,
                  itemBuilder: (_, i) {
                    final c = _cotizaciones[i];
                    return Card(
                      child: ListTile(
                        title: Text('${c['codigo']} · ${c['titulo']}'),
                        subtitle: Text(
                          '${c['cliente']} · v${c['version']}${c['fechaVencimiento'] == null ? '' : ' · vence ${formatoFecha(c['fechaVencimiento'])}'}',
                        ),
                        trailing: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Text(
                              formatoPesos(c['total']),
                              style: const TextStyle(
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            EstadoChip(
                              '${c['estadoVisible']}',
                              color: _colorCotizacion('${c['estadoVisible']}'),
                            ),
                          ],
                        ),
                        onTap: () => _abrir(
                          CotizacionDetallePage(
                            cotizacionId: (c['id'] as num).toInt(),
                          ),
                        ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  Widget _vistaOrdenes() {
    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        if (_sinOrden.isNotEmpty) ...[
          const Text(
            'Cotizaciones aprobadas sin orden',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          for (final c in _sinOrden)
            Card(
              child: ListTile(
                title: Text('${c['codigo']} · ${c['titulo']}'),
                subtitle: Text('${c['cliente']} · ${formatoPesos(c['total'])}'),
                trailing: FilledButton(
                  onPressed: () async {
                    final orden = await ejecutarAccion(
                      context,
                      () => _api.crearOrden((c['id'] as num).toInt()),
                    );
                    if (orden != null) {
                      await _abrir(
                        OrdenServicioDetallePage(
                          ordenId: (orden['id'] as num).toInt(),
                        ),
                      );
                    }
                  },
                  child: const Text('Preparar orden'),
                ),
              ),
            ),
          const Divider(height: 24),
        ],
        if (_ordenes.isEmpty) const Text('No hay órdenes de servicio.'),
        for (final o in _ordenes)
          Card(
            child: ListTile(
              title: Text('${o['codigo']} · ${o['titulo']}'),
              subtitle: Text(
                '${o['cliente']} · cotización ${o['cotizacion']}${o['fechaInicio'] == null ? '' : ' · ${formatoFecha(o['fechaInicio'], conHora: true)}'}',
              ),
              trailing: EstadoChip(
                '${o['estado']}',
                color: o['estado'] == 'CANCELADA' ? Colors.grey : null,
              ),
              onTap: () => _abrir(
                OrdenServicioDetallePage(ordenId: (o['id'] as num).toInt()),
              ),
            ),
          ),
      ],
    );
  }

  Widget _vistaSolicitudes() {
    if (_solicitudes.isEmpty) {
      return const Center(child: Text('No hay solicitudes de cotización.'));
    }
    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        for (final s in _solicitudes)
          Card(
            child: ListTile(
              title: Text(
                '${mapa(s['cliente'])['nombre']} · ${etiquetaEstado('${s['origen']}')}',
              ),
              subtitle: Text(
                '${s['descripcion']}\nPrioridad ${s['prioridad']} · ${formatoFecha(s['fecha'])}${s['novedad'] == null ? '' : ' · novedad #${mapa(s['novedad'])['id']}'}',
              ),
              isThreeLine: true,
              trailing: s['estado'] == 'NUEVA' || s['estado'] == 'EN_COTIZACION'
                  ? PopupMenuButton<String>(
                      onSelected: (accion) async {
                        if (accion == 'cotizar') {
                          await _abrir(CotizacionFormPage(solicitud: s));
                        } else {
                          final motivo = await pedirTexto(
                            context,
                            titulo: 'Descartar solicitud',
                            etiqueta: 'Motivo',
                          );
                          if (motivo != null && mounted) {
                            await ejecutarAccion(
                              context,
                              () => _api.descartarSolicitud(
                                (s['id'] as num).toInt(),
                                motivo,
                              ),
                              exito: 'Solicitud descartada.',
                            );
                            _cargar();
                          }
                        }
                      },
                      itemBuilder: (_) => [
                        if (_can('cotizaciones.crear'))
                          const PopupMenuItem(
                            value: 'cotizar',
                            child: Text('Cotizar'),
                          ),
                        if (_can('cotizaciones.crear'))
                          const PopupMenuItem(
                            value: 'descartar',
                            child: Text('Descartar'),
                          ),
                      ],
                    )
                  : EstadoChip('${s['estado']}'),
            ),
          ),
      ],
    );
  }

  Widget _vistaFacturacion() {
    if (!_can('ordenes_servicio.facturacion')) {
      return const Center(child: Text('Sin permiso de facturación.'));
    }
    if (_facturacion.isEmpty) {
      return const Center(child: Text('No hay solicitudes de facturación.'));
    }
    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        const Text(
          'ControlApp no emite facturas electrónicas: registre aquí el número de la factura hecha en el sistema contable.',
          style: TextStyle(fontSize: 12),
        ),
        for (final f in _facturacion)
          Card(
            child: ListTile(
              title: Text(
                '${mapa(f['orden'])['codigo']} · ${mapa(f['orden'])['cliente']}',
              ),
              subtitle: Text(
                'Cotización ${mapa(f['orden'])['cotizacion']} · ${formatoPesos(f['valor'])}${f['numeroFacturaExterna'] == null ? '' : ' · factura ${f['numeroFacturaExterna']} (${f['sistemaExterno']})'}',
              ),
              trailing: f['estado'] == 'FACTURADA'
                  ? const EstadoChip('FACTURADA', color: Colors.green)
                  : TextButton(
                      onPressed: () async {
                        final numero = await pedirTexto(
                          context,
                          titulo: 'Registrar factura',
                          etiqueta: 'Número de factura (World Office u otro)',
                          minimo: 1,
                        );
                        if (numero == null || !mounted) return;
                        await ejecutarAccion(
                          context,
                          () => _api.registrarFactura(
                            (f['id'] as num).toInt(),
                            numero: numero,
                            sistema: 'World Office',
                            fecha: DateTime.now(),
                          ),
                          exito: 'Factura registrada.',
                        );
                        _cargar();
                      },
                      child: const Text('Registrar factura'),
                    ),
            ),
          ),
      ],
    );
  }
}

Color? _colorCotizacion(String estado) => switch (estado) {
  'APROBADA' => Colors.green,
  'VENCIDA' || 'RECHAZADA' => Colors.red,
  'PENDIENTE_RESPUESTA' || 'EMITIDA' => Colors.orange,
  'ANULADA' => Colors.grey,
  _ => null,
};

Color? colorCotizacion(String estado) => _colorCotizacion(estado);
