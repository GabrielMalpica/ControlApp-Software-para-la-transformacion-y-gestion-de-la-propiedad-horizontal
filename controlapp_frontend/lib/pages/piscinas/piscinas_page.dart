import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/novedades/novedades_page.dart';
import 'package:flutter_application_1/pages/piscinas/piscina_detalle_page.dart';
import 'package:flutter_application_1/pages/piscinas/piscina_form_page.dart';
import 'package:flutter_application_1/pages/piscinas/piscinas_config_page.dart';
import 'package:flutter_application_1/pdf/pdf_actions.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Módulo Piscinas para dirección operativa y supervisión: panel, piscinas,
/// alertas y tratamientos, y laboratorio (docs/piscinas.md).
class PiscinasPage extends StatefulWidget {
  const PiscinasPage({super.key});

  @override
  State<PiscinasPage> createState() => _PiscinasPageState();
}

class _PiscinasPageState extends State<PiscinasPage>
    with SingleTickerProviderStateMixin {
  final PiscinasApi _api = PiscinasApi();
  late final TabController _tabs = TabController(length: 4, vsync: this);
  Map<String, dynamic> _panel = const {};
  List<PiscinaResumen> _piscinas = const [];
  List<Map<String, dynamic>> _alertas = const [];
  List<Map<String, dynamic>> _laboratorios = const [];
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
    super.dispose();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final resultados = await Future.wait([
        _api.panel(),
        _api.listar(incluirInactivas: true),
        _api.alertas(),
        _api.laboratorios(),
      ]);
      if (!mounted) return;
      setState(() {
        _panel = resultados[0] as Map<String, dynamic>;
        _piscinas = resultados[1] as List<PiscinaResumen>;
        _alertas = resultados[2] as List<Map<String, dynamic>>;
        _laboratorios = resultados[3] as List<Map<String, dynamic>>;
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

  Future<void> _informe() async {
    final ahora = DateTime.now();
    final opcion = await showDialog<String>(
      context: context,
      builder: (ctx) => SimpleDialog(
        title: Text('Informe de ${ahora.month}/${ahora.year}'),
        children: [
          SimpleDialogOption(
            onPressed: () => Navigator.pop(ctx, 'INTERNO'),
            child: const Text('Informe interno general'),
          ),
          const Padding(
            padding: EdgeInsets.symmetric(horizontal: 24),
            child: Text(
              'Los informes por cliente y por piscina están en el detalle de cada piscina.',
              style: TextStyle(fontSize: 12),
            ),
          ),
        ],
      ),
    );
    if (opcion == null || !mounted) return;
    final bytes = await ejecutarAccion(
      context,
      () => _api.informe(alcance: opcion, anio: ahora.year, mes: ahora.month),
    );
    if (bytes != null) {
      await openOrDownloadPdf(
        bytes,
        'informe_piscinas_${ahora.year}_${ahora.month}.pdf',
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Piscinas'),
        actions: [
          if (_can('piscinas.informes'))
            IconButton(
              tooltip: 'Informe interno',
              onPressed: _informe,
              icon: const Icon(Icons.picture_as_pdf_outlined),
            ),
          if (_can('piscinas.configurar'))
            IconButton(
              tooltip: 'Parámetros, productos y fórmulas',
              onPressed: () => _abrir(const PiscinasConfigPage()),
              icon: const Icon(Icons.tune),
            ),
          if (_can('novedades.ver'))
            IconButton(
              tooltip: 'Novedades',
              onPressed: () => _abrir(const NovedadesPage()),
              icon: const Icon(Icons.report_problem_outlined),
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
            Tab(text: 'Piscinas (${_piscinas.length})'),
            Tab(text: 'Alertas (${_alertas.length})'),
            const Tab(text: 'Laboratorio'),
          ],
        ),
      ),
      floatingActionButton: _can('piscinas.gestionar')
          ? FloatingActionButton.extended(
              onPressed: () => _abrir(const PiscinaFormPage()),
              icon: const Icon(Icons.add),
              label: const Text('Nueva piscina'),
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
            _vistaPiscinas(),
            _vistaAlertas(),
            _vistaLaboratorio(),
          ],
        ),
      ),
    );
  }

  Widget _vistaPanel() {
    int n(String k) => (_panel[k] as num?)?.toInt() ?? 0;
    final preventivo = mapa(_panel['cumplimientoPreventivoMes']);
    final consumo = listaMapas(_panel['consumoMes']);
    void ir(int tab) => _tabs.animateTo(tab);
    return RefreshIndicator(
      onRefresh: _cargar,
      child: ListView(
        padding: const EdgeInsets.all(12),
        children: [
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              KpiTarjeta(
                titulo: 'Clientes con piscinas',
                valor: '${n('clientesConPiscinas')}',
                onTap: () => ir(1),
              ),
              KpiTarjeta(
                titulo: 'Piscinas activas',
                valor: '${n('piscinasActivas')}',
                detalle: 'de ${n('piscinasRegistradas')} registradas',
                onTap: () => ir(1),
              ),
              KpiTarjeta(
                titulo: 'Habilitadas',
                valor: '${n('piscinasHabilitadas')}',
                onTap: () => ir(1),
              ),
              KpiTarjeta(
                titulo: 'Restringidas',
                valor: '${n('piscinasRestringidas')}',
                color: Colors.red,
                onTap: () => ir(1),
              ),
              KpiTarjeta(
                titulo: 'Mediciones pendientes',
                valor: '${n('medicionesPendientes')}',
                detalle:
                    'en ${n('piscinasConMedicionesPendientes')} piscina(s)',
                color: Colors.orange,
                onTap: () => ir(1),
              ),
              KpiTarjeta(
                titulo: 'Fuera de rango',
                valor: '${n('parametrosFueraDeRango')}',
                color: Colors.orange,
                onTap: () => ir(2),
              ),
              KpiTarjeta(
                titulo: 'Alertas críticas',
                valor: '${n('alertasCriticas')}',
                color: Colors.red,
                onTap: () => ir(2),
              ),
              KpiTarjeta(
                titulo: 'Correctivas pendientes',
                valor: '${n('correctivasPendientes')}',
                detalle: '${n('correctivasVencidas')} vencida(s)',
                onTap: () => ir(2),
              ),
              KpiTarjeta(
                titulo: 'Por aprobar',
                valor: '${n('tratamientosPorAprobar')}',
                onTap: () => ir(2),
              ),
              KpiTarjeta(
                titulo: 'Revisión técnica',
                valor: '${n('tratamientosEnRevisionTecnica')}',
                onTap: () => ir(2),
              ),
              KpiTarjeta(
                titulo: 'Por verificar',
                valor: '${n('tratamientosPendientesVerificacion')}',
                onTap: () => ir(2),
              ),
              KpiTarjeta(
                titulo: 'Laboratorios pendientes',
                valor: '${n('laboratoriosPendientes')}',
                onTap: () => ir(3),
              ),
              KpiTarjeta(
                titulo: 'Cumplimiento preventivo (mes)',
                valor: preventivo['valor'] == null
                    ? 'Sin datos'
                    : '${preventivo['valor']} %',
                detalle:
                    '${preventivo['numerador'] ?? 0} de ${preventivo['denominador'] ?? 0}',
              ),
            ],
          ),
          const SizedBox(height: 16),
          const Text(
            'Consumo de químicos del mes',
            style: TextStyle(fontWeight: FontWeight.w800),
          ),
          if (consumo.isEmpty)
            const Text('Sin consumos registrados en cierres de correcciones.'),
          for (final c in consumo)
            ListTile(
              dense: true,
              title: Text('${c['producto']}'),
              trailing: Text(
                '${c['cantidad']} ${c['unidad']}'
                '${c['costo'] == null ? '' : ' · ${formatoPesos(c['costo'])}'}',
              ),
            ),
          if (_can('piscinas.gestionar')) ...[
            const SizedBox(height: 8),
            OutlinedButton.icon(
              onPressed: _necesidades,
              icon: const Icon(Icons.shopping_cart_checkout),
              label: const Text('Necesidades de químicos'),
            ),
          ],
        ],
      ),
    );
  }

  Future<void> _necesidades() async {
    final filas = await ejecutarAccion(context, _api.necesidadesQuimicos);
    if (filas == null || !mounted) return;
    // Con la lista vacía se muestra qué falta para que empiece a llenarse.
    List<Map<String, dynamic>>? productos;
    List<Map<String, dynamic>>? parametros;
    if (filas.isEmpty) {
      try {
        final r = await Future.wait([_api.productos(), _api.parametros()]);
        productos = r[0];
        parametros = r[1];
      } catch (_) {
        // Sin permiso de leer el catálogo: la guía sale sin conteos.
      }
      if (!mounted) return;
    }
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Necesidades de químicos',
                style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
              ),
              const Text(
                'Aquí aparecen los químicos reservados: los que ya se autorizó aplicar en una piscina y todavía no se '
                'han aplicado, más los que una orden de servicio reservó. Se comparan con lo que hay en el inventario '
                'de cada conjunto. Si falta, "Pedir" crea una solicitud de insumos normal, que se aprueba aparte '
                '(no es una compra).',
              ),
              const SizedBox(height: 8),
              if (filas.isEmpty)
                _GuiaNecesidades(
                  productos: productos,
                  parametros: parametros,
                  piscinas: _piscinas,
                  porAprobar: (_panel['tratamientosPorAprobar'] as num?)
                      ?.toInt(),
                  enRevisionTecnica:
                      (_panel['tratamientosEnRevisionTecnica'] as num?)
                          ?.toInt(),
                  onConfigurar: _can('piscinas.configurar')
                      ? () {
                          Navigator.pop(ctx);
                          _abrir(const PiscinasConfigPage());
                        }
                      : null,
                  onAlertas: () {
                    Navigator.pop(ctx);
                    _tabs.animateTo(2);
                  },
                ),
              for (final f in filas)
                ListTile(
                  title: Text('${f['producto']} · ${f['conjunto']}'),
                  subtitle: Text(
                    'Reservado ${f['cantidadAutorizadaPendiente']} ${f['unidad']}'
                    '${_origenReserva(f)} · existencias ${f['existencias']} · disponible ${f['disponible'] ?? '—'}'
                    '${f['costoFaltante'] == null ? '' : '\nCosto estimado del faltante: ${formatoPesos(f['costoFaltante'])}'}',
                  ),
                  isThreeLine: f['costoFaltante'] != null,
                  trailing:
                      num.tryParse('${f['faltante']}') != null &&
                          num.parse('${f['faltante']}') > 0
                      ? TextButton(
                          onPressed: () async {
                            Navigator.pop(ctx);
                            await ejecutarAccion(
                              context,
                              () => _api.generarSolicitudQuimicos(
                                '${f['conjuntoId']}',
                                [
                                  {
                                    'insumoId': f['insumoId'],
                                    'cantidad': num.parse('${f['faltante']}'),
                                  },
                                ],
                              ),
                              exito:
                                  'Solicitud de insumos creada (pendiente de aprobación).',
                            );
                          },
                          child: Text('Pedir ${f['faltante']}'),
                        )
                      : const Text('Cubierto'),
                ),
            ],
          ),
        ),
      ),
    );
  }

  /// " (tratamientos 15, órdenes 2)" cuando hay reservas de ambos orígenes.
  static String _origenReserva(Map<String, dynamic> f) {
    final t = num.tryParse('${f['reservadoTratamientos'] ?? 0}') ?? 0;
    final o = num.tryParse('${f['reservadoOrdenes'] ?? 0}') ?? 0;
    if (o == 0) return ' en tratamientos';
    if (t == 0) return ' en órdenes de servicio';
    return ' (tratamientos ${f['reservadoTratamientos']}, órdenes ${f['reservadoOrdenes']})';
  }

  Widget _vistaPiscinas() {
    if (_piscinas.isEmpty) {
      return const Center(child: Text('No hay piscinas registradas.'));
    }
    return RefreshIndicator(
      onRefresh: _cargar,
      child: ListView.builder(
        padding: const EdgeInsets.fromLTRB(12, 12, 12, 80),
        itemCount: _piscinas.length,
        itemBuilder: (_, i) {
          final p = _piscinas[i];
          return Card(
            child: ListTile(
              leading: Icon(Icons.pool, color: p.activo ? null : Colors.grey),
              title: Text('${p.nombre}${p.activo ? '' : ' (inactiva)'}'),
              subtitle: Text(
                '${p.conjuntoNombre} · ${etiquetaEstado(p.tipo)} · ${p.volumenM3 == null ? 'sin volumen' : '${p.volumenM3} m³${p.volumenConfirmado ? '' : ' (sin confirmar)'}'}'
                '${p.medicionesPendientes > 0 ? ' · ${p.medicionesPendientes} medición(es) pendiente(s)' : ''}',
              ),
              trailing: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  EstadoChip(
                    p.estadoOperativo,
                    color:
                        [
                          'RESTRINGIDA',
                          'CERRADA_TEMPORALMENTE',
                        ].contains(p.estadoOperativo)
                        ? Colors.red
                        : null,
                  ),
                  if (p.alertasRojas + p.alertasAmarillas > 0)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: SemaforoChip(
                        p.alertasRojas > 0 ? 'ROJO' : 'AMARILLO',
                        texto:
                            '${p.alertasRojas + p.alertasAmarillas} alerta(s)',
                      ),
                    ),
                ],
              ),
              onTap: () => _abrir(PiscinaDetallePage(piscinaId: p.id)),
            ),
          );
        },
      ),
    );
  }

  Widget _vistaAlertas() {
    if (_alertas.isEmpty) {
      return const Center(child: Text('No hay alertas abiertas.'));
    }
    return RefreshIndicator(
      onRefresh: _cargar,
      child: ListView.builder(
        padding: const EdgeInsets.all(12),
        itemCount: _alertas.length,
        itemBuilder: (_, i) =>
            TarjetaAlerta(alerta: _alertas[i], api: _api, alCambiar: _cargar),
      ),
    );
  }

  Widget _vistaLaboratorio() {
    if (_laboratorios.isEmpty) {
      return const Center(child: Text('Sin resultados de laboratorio.'));
    }
    return ListView(
      padding: const EdgeInsets.all(12),
      children: [
        for (final l in _laboratorios)
          Card(
            child: ListTile(
              title: Text(
                '${mapa(l['piscina'])['nombre'] ?? ''} · ${l['laboratorio']}',
              ),
              subtitle: Text(
                '${etiquetaEstado('${l['tipo']}')} · muestra ${formatoFecha(l['fechaMuestra'])}${l['revisadoEn'] == null ? ' · sin revisar' : ''}',
              ),
              trailing: SemaforoChip(
                l['concepto'] == 'FAVORABLE'
                    ? 'VERDE'
                    : (l['concepto'] == 'DESFAVORABLE' ? 'ROJO' : 'GRIS'),
                texto: etiquetaEstado('${l['concepto']}'),
              ),
              onTap: _can('piscinas.laboratorio') && l['revisadoEn'] == null
                  ? () async {
                      final texto = await pedirTexto(
                        context,
                        titulo: 'Revisar resultado',
                        etiqueta: 'Observaciones de la revisión',
                        minimo: 3,
                      );
                      if (texto == null || !mounted) return;
                      await ejecutarAccion(
                        context,
                        () => _api.revisarLaboratorio(
                          (l['id'] as num).toInt(),
                          observaciones: texto,
                        ),
                        exito: 'Revisión registrada.',
                      );
                      _cargar();
                    }
                  : null,
            ),
          ),
      ],
    );
  }
}

/// Alerta con su tratamiento y las acciones que permite el estado.
class TarjetaAlerta extends StatelessWidget {
  const TarjetaAlerta({
    super.key,
    required this.alerta,
    required this.api,
    required this.alCambiar,
  });

  final Map<String, dynamic> alerta;
  final PiscinasApi api;
  final VoidCallback alCambiar;

  @override
  Widget build(BuildContext context) {
    final t = mapa(alerta['tratamiento']);
    final estado = '${t['estadoVisible'] ?? ''}';
    final can = PermissionService.instance.can;
    Future<void> hacer(Future<void> Function() accion, String exito) async {
      await ejecutarAccion(context, accion, exito: exito);
      alCambiar();
    }

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                SemaforoChip('${alerta['nivel']}'),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    '${alerta['piscina'] ?? ''} · ${alerta['conjunto'] ?? ''}',
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Text('${alerta['mensaje']}'),
            Text(
              'Abierta ${formatoFecha(alerta['abiertaEn'], conHora: true)}${(alerta['escalamientos'] ?? 0) > 0 ? ' · escalada ${alerta['escalamientos']} vez/veces' : ''}',
              style: const TextStyle(fontSize: 12),
            ),
            if (t.isNotEmpty) ...[
              const Divider(),
              Text(
                'Tratamiento: ${etiquetaEstado(estado)}',
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
              if (t['producto'] != null)
                Text(
                  '${t['producto']}: recomendado ${t['cantidadRecomendada'] ?? '—'} · autorizado ${t['cantidadAutorizada'] ?? '—'} ${t['unidad'] ?? ''}${t['escalonado'] == true ? ' (escalonado)' : ''}',
                ),
              if (t['motivoRevision'] != null) Text('${t['motivoRevision']}'),
              if (mapa(t['calculo'])['formulaTexto'] != null)
                Text(
                  'Cálculo: ${mapa(t['calculo'])['formulaTexto']} (fórmula v${t['formulaVersion']}, volumen ${t['volumenUsadoM3']} m³)',
                  style: const TextStyle(fontSize: 12),
                ),
              for (final a
                  in (mapa(t['calculo'])['advertencias'] as List? ?? const []))
                Text(
                  '⚠ $a',
                  style: const TextStyle(color: Colors.red, fontSize: 12),
                ),
            ],
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                if (estado == 'PENDIENTE_APROBACION' &&
                    can('piscinas.aprobar_tratamiento'))
                  FilledButton(
                    onPressed: () async {
                      final ok = await confirmar(
                        context,
                        titulo: 'Autorizar tratamiento',
                        mensaje:
                            'Se autoriza ${t['cantidadRecomendada']} ${t['unidad'] ?? ''} de ${t['producto']} y se crea la corrección para el trabajador.',
                        accion: 'Autorizar',
                      );
                      if (ok) {
                        await hacer(
                          () =>
                              api.aprobarTratamiento((t['id'] as num).toInt()),
                          'Tratamiento autorizado.',
                        );
                      }
                    },
                    child: const Text('Autorizar'),
                  ),
                if (estado == 'PENDIENTE_VERIFICACION' &&
                    can('piscinas.verificar')) ...[
                  OutlinedButton(
                    onPressed: () async {
                      final obs = await pedirTexto(
                        context,
                        titulo: 'Verificar como efectivo',
                        etiqueta: 'Criterio técnico',
                        minimo: 10,
                      );
                      if (obs != null) {
                        await hacer(
                          () => api.verificarTratamiento(
                            (t['id'] as num).toInt(),
                            efectivo: true,
                            observacion: obs,
                          ),
                          'Verificado.',
                        );
                      }
                    },
                    child: const Text('Efectivo'),
                  ),
                  OutlinedButton(
                    onPressed: () async {
                      final obs = await pedirTexto(
                        context,
                        titulo: 'Marcar no efectivo',
                        etiqueta: 'Criterio técnico',
                        minimo: 10,
                      );
                      if (obs != null) {
                        await hacer(
                          () => api.verificarTratamiento(
                            (t['id'] as num).toInt(),
                            efectivo: false,
                            observacion: obs,
                          ),
                          'Registrado.',
                        );
                      }
                    },
                    child: const Text('No efectivo'),
                  ),
                ],
                if ((estado == 'REVISION_TECNICA' ||
                        t.isEmpty ||
                        estado == 'CANCELADO' ||
                        estado == 'NO_EFECTIVO') &&
                    alerta['tipo'] == 'PARAMETRO' &&
                    (can('piscinas.aprobar_tratamiento') ||
                        can('piscinas.configurar')))
                  OutlinedButton(
                    onPressed: () => hacer(
                      () => api.recalcularAlerta((alerta['id'] as num).toInt()),
                      'Tratamiento recalculado.',
                    ),
                    child: const Text('Recalcular'),
                  ),
                if (can('piscinas.verificar'))
                  TextButton(
                    onPressed: () async {
                      final motivo = await pedirTexto(
                        context,
                        titulo: 'Descartar alerta',
                        etiqueta: 'Motivo',
                      );
                      if (motivo != null) {
                        await hacer(
                          () => api.descartarAlerta(
                            (alerta['id'] as num).toInt(),
                            motivo,
                          ),
                          'Alerta descartada.',
                        );
                      }
                    },
                    child: const Text('Descartar'),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

/// Qué hace falta para que "Necesidades de químicos" muestre algo, con el
/// estado real de cada paso. La lista solo se llena con tratamientos
/// autorizados que aún no se aplican.
class _GuiaNecesidades extends StatelessWidget {
  const _GuiaNecesidades({
    required this.productos,
    required this.parametros,
    required this.piscinas,
    required this.porAprobar,
    required this.enRevisionTecnica,
    required this.onConfigurar,
    required this.onAlertas,
  });

  final List<Map<String, dynamic>>? productos;
  final List<Map<String, dynamic>>? parametros;
  final List<PiscinaResumen> piscinas;
  final int? porAprobar;
  final int? enRevisionTecnica;
  final VoidCallback? onConfigurar;
  final VoidCallback onAlertas;

  @override
  Widget build(BuildContext context) {
    final fichasListas = productos
        ?.where(
          (p) =>
              p['validadoEn'] != null &&
              listaMapas(p['formulas']).any((f) => f['estado'] == 'VALIDADA'),
        )
        .length;
    final conRango = parametros
        ?.where((p) => listaMapas(p['rangosVigentes']).isNotEmpty)
        .length;
    final activas = piscinas.where((p) => p.activo).toList();
    final conVolumen = activas.where((p) => p.volumenConfirmado).length;

    Widget paso(
      int numero,
      String titulo,
      String detalle, {
      bool? listo,
      String? accion,
      VoidCallback? onAccion,
    }) {
      final color = listo == null
          ? Colors.grey
          : listo
          ? Colors.green
          : Colors.orange;
      return Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            CircleAvatar(
              radius: 13,
              backgroundColor: color.withValues(alpha: 0.15),
              child: listo == true
                  ? Icon(Icons.check, size: 16, color: color)
                  : Text(
                      '$numero',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w800,
                        color: color,
                      ),
                    ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    titulo,
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  Text(detalle),
                  if (accion != null && onAccion != null)
                    TextButton(
                      style: TextButton.styleFrom(
                        padding: EdgeInsets.zero,
                        visualDensity: VisualDensity.compact,
                      ),
                      onPressed: onAccion,
                      child: Text(accion),
                    ),
                ],
              ),
            ),
          ],
        ),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'Por ahora no hay químicos autorizados pendientes de aplicar. Esta lista se llena sola cuando se cumplen estos pasos:',
          style: TextStyle(fontWeight: FontWeight.w600),
        ),
        const SizedBox(height: 10),
        paso(
          1,
          'Productos químicos con ficha y fórmula validadas',
          fichasListas == null
              ? 'En Configuración → Productos y fórmulas: la ficha del producto (de la ficha técnica real) y su fórmula de dosis, ambas validadas.'
              : '$fichasListas producto(s) listos. Se hacen en Configuración → Productos y fórmulas, con los datos de la ficha técnica real.',
          listo: fichasListas == null ? null : fichasListas > 0,
          accion: 'Ir a productos y fórmulas',
          onAccion: onConfigurar,
        ),
        paso(
          2,
          'Rangos de los parámetros',
          conRango == null
              ? 'En Configuración → Parámetros y rangos, con la normativa vigente.'
              : '$conRango parámetro(s) con rango vigente. Sin rango, una medición no se puede evaluar.',
          listo: conRango == null ? null : conRango > 0,
          accion: 'Ir a parámetros y rangos',
          onAccion: onConfigurar,
        ),
        paso(
          3,
          'Piscinas con volumen confirmado',
          '$conVolumen de ${activas.length} piscina(s) activas. Sin volumen confirmado no se calcula dosis: se confirma en la ficha de cada piscina.',
          listo: activas.isEmpty ? false : conVolumen > 0,
        ),
        paso(
          4,
          'Una medición fuera de rango',
          'Cuando el operario registra una medición fuera de rango, el sistema propone la dosis con lo anterior y crea la tarea correctiva.',
        ),
        paso(
          5,
          'Tratamiento autorizado',
          'Si la dosis requiere aprobación, se autoriza en Alertas${porAprobar == null ? '' : ' ($porAprobar por aprobar)'}. '
              'Desde ahí aparece en esta lista hasta que el operario la aplica.'
              '${(enRevisionTecnica ?? 0) > 0 ? ' Hay $enRevisionTecnica en revisión técnica: les falta volumen, fórmula o una condición.' : ''}',
          accion: 'Ver alertas',
          onAccion: onAlertas,
        ),
      ],
    );
  }
}
