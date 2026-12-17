import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/pdf/pdf_actions.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Estado de uso de una piscina en palabras del cliente, con su color.
(String, Color) estadoPiscinaCliente(String? estado) => switch (estado) {
  'HABILITADA' => ('Habilitada para uso', Colors.green),
  'EN_MANTENIMIENTO' => ('En mantenimiento', Colors.orange),
  'EN_TRATAMIENTO' => ('En tratamiento', Colors.orange),
  'PENDIENTE_VERIFICACION' => ('En verificación', Colors.orange),
  'RESTRINGIDA' => ('Uso restringido', Colors.red),
  'CERRADA_TEMPORALMENTE' => ('Cerrada temporalmente', Colors.red),
  'INACTIVA' => ('Inactiva', Colors.grey),
  _ => (etiquetaEstado(estado), Colors.grey),
};

/// Pide el mes del informe (los últimos 12). Devuelve (año, mes) o null.
Future<(int, int)?> elegirMesInforme(BuildContext context) {
  final hoy = DateTime.now();
  final meses = [
    for (var i = 0; i < 12; i++) DateTime(hoy.year, hoy.month - i),
  ];
  return showDialog<(int, int)>(
    context: context,
    builder: (ctx) => SimpleDialog(
      title: const Text('Informe de qué mes'),
      children: [
        for (final m in meses)
          SimpleDialogOption(
            onPressed: () => Navigator.pop(ctx, (m.year, m.month)),
            child: Text(
              toBeginningOfSentenceCase(DateFormat('MMMM y', 'es').format(m)),
            ),
          ),
      ],
    ),
  );
}

/// "pH: 7.5", "Cloro libre: 2.1 mg/L" o "Cloro libre: No medido". La unidad
/// no se repite cuando es igual al nombre del parámetro (pH).
String lecturaClienteTexto(Map<String, dynamic> l) {
  final parametro = '${l['parametro'] ?? ''}';
  final unidad = '${l['unidad'] ?? ''}'.trim();
  final valor = l['valor'];
  if (valor == null) {
    return '$parametro: ${etiquetaEstado('${l['estadoDato'] ?? 'NO_MEDIDO'}')}';
  }
  final conUnidad =
      unidad.isEmpty || unidad.toLowerCase() == parametro.toLowerCase()
      ? '$valor'
      : '$valor $unidad';
  return '$parametro: $conUnidad';
}

/// Lecturas como chips de color (verde en rango, amarillo atención, rojo
/// crítico), en el orden de los parámetros.
class LecturasClienteChips extends StatelessWidget {
  const LecturasClienteChips(this.lecturas, {super.key});

  final List<Map<String, dynamic>> lecturas;

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: 6,
      runSpacing: 6,
      children: [
        for (final l in lecturas)
          SemaforoChip('${l['semaforo']}', texto: lecturaClienteTexto(l)),
      ],
    );
  }
}

/// Piscinas de los conjuntos del administrador (cliente): estado de uso,
/// últimas mediciones e informe mensual. Solo lectura y sin datos internos.
class PiscinasClientePage extends StatefulWidget {
  const PiscinasClientePage({super.key});

  @override
  State<PiscinasClientePage> createState() => _PiscinasClientePageState();
}

class _PiscinasClientePageState extends State<PiscinasClientePage> {
  final PiscinasApi _api = PiscinasApi();
  List<Map<String, dynamic>> _piscinas = const [];
  bool _cargando = true;
  String? _error;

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
      final lista = await _api.clientePiscinas();
      if (mounted) setState(() => _piscinas = lista);
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  /// Informe consolidado de un conjunto (si tiene varios, se elige).
  Future<void> _informeConjunto() async {
    final conjuntos = <String, String>{
      for (final p in _piscinas) '${p['conjuntoId']}': '${p['conjuntoNombre']}',
    };
    if (conjuntos.isEmpty) return;
    var conjuntoId = conjuntos.keys.first;
    if (conjuntos.length > 1) {
      final elegido = await showDialog<String>(
        context: context,
        builder: (ctx) => SimpleDialog(
          title: const Text('Informe de qué conjunto'),
          children: [
            for (final e in conjuntos.entries)
              SimpleDialogOption(
                onPressed: () => Navigator.pop(ctx, e.key),
                child: Text(e.value),
              ),
          ],
        ),
      );
      if (elegido == null) return;
      conjuntoId = elegido;
    }
    if (!mounted) return;
    final mes = await elegirMesInforme(context);
    if (mes == null || !mounted) return;
    final bytes = await ejecutarAccion(
      context,
      () => _api.clienteInforme(
        anio: mes.$1,
        mes: mes.$2,
        conjuntoId: conjuntoId,
      ),
    );
    if (bytes != null) {
      await openOrDownloadPdf(
        bytes,
        'informe_piscinas_${mes.$1}_${mes.$2.toString().padLeft(2, '0')}.pdf',
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final variosConjuntos =
        _piscinas.map((p) => p['conjuntoId']).toSet().length > 1;
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        foregroundColor: Colors.white,
        title: const Text('Piscinas'),
        actions: [
          if (_piscinas.isNotEmpty)
            IconButton(
              tooltip: 'Informe mensual del conjunto',
              onPressed: _informeConjunto,
              icon: const Icon(Icons.picture_as_pdf_outlined),
            ),
        ],
      ),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: RefreshIndicator(
          onRefresh: _cargar,
          child: ListView(
            padding: const EdgeInsets.all(12),
            children: [
              if (_piscinas.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(24),
                  child: Text(
                    'Sus conjuntos aún no tienen piscinas registradas en ControlApp.',
                    textAlign: TextAlign.center,
                  ),
                )
              else
                const Padding(
                  padding: EdgeInsets.only(bottom: 8),
                  child: Text(
                    'Colores de cada medición: verde, en rango; amarillo, requiere atención; rojo, fuera de rango.',
                    style: TextStyle(fontSize: 12),
                  ),
                ),
              for (final p in _piscinas) _tarjeta(p, variosConjuntos),
            ],
          ),
        ),
      ),
    );
  }

  Widget _tarjeta(Map<String, dynamic> p, bool variosConjuntos) {
    final (estado, color) = estadoPiscinaCliente('${p['estadoOperativo']}');
    final alertas = mapa(p['alertasAbiertas']);
    final enAtencion =
        ((alertas['rojas'] as num?) ?? 0) +
        ((alertas['amarillas'] as num?) ?? 0);
    final lecturas = listaMapas(p['lecturas']);
    return Card(
      elevation: 0,
      color: Colors.white,
      shape: _formaTarjeta,
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => Navigator.push(
          context,
          MaterialPageRoute(
            builder: (_) => PiscinaClienteDetallePage(
              piscinaId: (p['id'] as num).toInt(),
              nombre: '${p['nombre']}',
            ),
          ),
        ),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${p['nombre']}',
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        if (variosConjuntos) Text('${p['conjuntoNombre']}'),
                      ],
                    ),
                  ),
                  EstadoChip(estado, color: color),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                p['ultimaMedicion'] == null
                    ? 'Aún sin mediciones.'
                    : 'Última medición: ${formatoFecha(p['ultimaMedicion'], conHora: true)}',
                style: const TextStyle(fontSize: 13),
              ),
              if (lecturas.isNotEmpty) ...[
                const SizedBox(height: 8),
                LecturasClienteChips(lecturas),
              ],
              if (enAtencion > 0) ...[
                const SizedBox(height: 6),
                Text(
                  '${cuantos(enAtencion, 'parámetro', 'parámetros')} en atención: el equipo de CONTROL SAS ya está corrigiéndolos.',
                  style: const TextStyle(fontSize: 13),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Detalle de una piscina para el cliente: estado, mediciones del último mes
/// y cambios de estado, más su informe mensual.
class PiscinaClienteDetallePage extends StatefulWidget {
  const PiscinaClienteDetallePage({
    super.key,
    required this.piscinaId,
    required this.nombre,
  });

  final int piscinaId;
  final String nombre;

  @override
  State<PiscinaClienteDetallePage> createState() =>
      _PiscinaClienteDetallePageState();
}

class _PiscinaClienteDetallePageState extends State<PiscinaClienteDetallePage> {
  final PiscinasApi _api = PiscinasApi();
  Map<String, dynamic> _p = const {};
  bool _cargando = true;
  String? _error;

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
      final p = await _api.clientePiscina(widget.piscinaId);
      if (mounted) setState(() => _p = p);
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _informe() async {
    final mes = await elegirMesInforme(context);
    if (mes == null || !mounted) return;
    final bytes = await ejecutarAccion(
      context,
      () => _api.clienteInforme(
        anio: mes.$1,
        mes: mes.$2,
        piscinaId: widget.piscinaId,
      ),
    );
    if (bytes != null) {
      await openOrDownloadPdf(
        bytes,
        'informe_${widget.nombre}_${mes.$1}_${mes.$2.toString().padLeft(2, '0')}.pdf',
      );
    }
  }

  /// Libro de registro (PDF o Excel) o cartel del mes, sin datos internos.
  Future<void> _documentoMes(String que, {String formato = 'pdf'}) async {
    final elegido = await elegirMesInforme(context);
    if (elegido == null || !mounted) return;
    final mes = '${elegido.$1}-${elegido.$2.toString().padLeft(2, '0')}';
    final bytes = await ejecutarAccion(
      context,
      () => que == 'cartel'
          ? _api.cartel(widget.piscinaId, mes: mes, cliente: true)
          : _api.libro(
              widget.piscinaId,
              mes: mes,
              formato: formato,
              cliente: true,
            ),
    );
    if (bytes == null || !mounted) return;
    final nombre = '${que}_${widget.nombre}_$mes.$formato'.replaceAll(
      RegExp(r'\s+'),
      '_',
    );
    if (formato == 'pdf') {
      await openOrDownloadPdf(bytes, nombre);
    } else {
      await FilePicker.platform.saveFile(
        dialogTitle: 'Guardar libro de registro',
        fileName: nombre,
        bytes: bytes,
      );
    }
  }

  String _rango(Map<String, dynamic> r) {
    final rango = mapa(r['rango']);
    // Sin rango vigente en la hora de la medición (sin evaluar): no se muestra.
    if (rango['minimo'] == null && rango['maximo'] == null) return '';
    return ' · rango ${rango['minimo'] ?? '—'} a ${rango['maximo'] ?? '—'}';
  }

  @override
  Widget build(BuildContext context) {
    final (estado, color) = estadoPiscinaCliente('${_p['estadoOperativo']}');
    final mediciones = listaMapas(_p['mediciones']);
    final cambios = listaMapas(_p['cambiosDeEstado']);
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        foregroundColor: Colors.white,
        title: Text(widget.nombre),
      ),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: RefreshIndicator(
          onRefresh: _cargar,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '${_p['conjuntoNombre'] ?? ''}',
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  ),
                  EstadoChip(estado, color: color),
                ],
              ),
              DatosLista([
                ('Tipo', etiquetaEstado('${_p['tipo']}')),
                (
                  'Volumen',
                  _p['volumenM3'] == null ? null : '${_p['volumenM3']} m³',
                ),
              ]),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  FilledButton.icon(
                    onPressed: _informe,
                    icon: const Icon(Icons.picture_as_pdf_outlined),
                    label: const Text('Informe mensual'),
                  ),
                  OutlinedButton.icon(
                    onPressed: () => _documentoMes('libro'),
                    icon: const Icon(Icons.menu_book_outlined),
                    label: const Text('Libro de registro'),
                  ),
                  OutlinedButton.icon(
                    onPressed: () => _documentoMes('libro', formato: 'xlsx'),
                    icon: const Icon(Icons.table_chart_outlined),
                    label: const Text('Libro en Excel'),
                  ),
                  OutlinedButton.icon(
                    onPressed: () => _documentoMes('cartel'),
                    icon: const Icon(Icons.campaign_outlined),
                    label: const Text('Cartel del mes'),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              const Text(
                'Mediciones del último mes',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
              ),
              if (mediciones.isEmpty)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 8),
                  child: Text('No hay mediciones en el último mes.'),
                ),
              for (final m in mediciones)
                Card(
                  elevation: 0,
                  color: Colors.white,
                  shape: _formaTarjeta,
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          formatoFecha(m['fechaHora'], conHora: true),
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 6),
                        for (final r in listaMapas(m['resultados']))
                          Padding(
                            padding: const EdgeInsets.only(bottom: 4),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    '${lecturaClienteTexto(r)}${_rango(r)}',
                                  ),
                                ),
                                SemaforoChip('${r['semaforo']}'),
                              ],
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              if (cambios.isNotEmpty) ...[
                const SizedBox(height: 16),
                const Text(
                  'Cambios de estado',
                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                ),
                for (final c in cambios)
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    leading: Icon(
                      Icons.circle,
                      size: 12,
                      color: estadoPiscinaCliente('${c['estado']}').$2,
                    ),
                    title: Text(estadoPiscinaCliente('${c['estado']}').$1),
                    trailing: Text(formatoFecha(c['fecha'], conHora: true)),
                  ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// Tarjeta blanca con borde suave (línea visual de Inventario).
final _formaTarjeta = RoundedRectangleBorder(
  borderRadius: BorderRadius.circular(16),
  side: BorderSide(color: Colors.grey.shade300),
);
