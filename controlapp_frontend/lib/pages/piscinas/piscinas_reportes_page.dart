import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/modulo_piscinas.dart';
import 'package:flutter_application_1/pdf/pdf_actions.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';
import 'package:flutter_application_1/widgets/piscinas/grafica_tendencia.dart';

const _azul = Color(0xFF0C4A6E);
const _ambar = Color(0xFFB7791F);

/// Color y texto de cada estado del día en el calendario.
({Color color, String texto, bool relleno}) estiloDia(String estado) =>
    switch (estado) {
      'CUMPLIDO' => (color: AppTheme.green, texto: 'Cumplido', relleno: true),
      'TARDIA' => (color: _azul, texto: 'Registrada después', relleno: true),
      'PARCIAL' => (color: _ambar, texto: 'Parcial', relleno: true),
      'FALTO' => (color: AppTheme.red, texto: 'Faltó', relleno: true),
      'EN_CURSO' => (color: _ambar, texto: 'En curso', relleno: false),
      'PENDIENTE' => (
        color: AppTheme.textMuted,
        texto: 'Por hacer',
        relleno: false,
      ),
      'SOLO_MEDICIONES' => (
        color: AppTheme.green,
        texto: 'Medición sin actividad',
        relleno: false,
      ),
      _ => (
        color: Colors.grey.shade400,
        texto: 'Sin toma prevista',
        relleno: false,
      ),
    };

String mesClave(DateTime m) =>
    '${m.year}-${m.month.toString().padLeft(2, '0')}';

/// Reportes de piscinas: cobertura de las tomas previstas (aparte de las
/// desviaciones), calendario por piscina, tendencias con su rango y descargas
/// del libro de registro y el cartel del mes.
class PiscinasReportesPage extends StatefulWidget {
  const PiscinasReportesPage({
    super.key,
    this.api,
    this.puede,
    this.conjuntoId,
    this.piscinaId,
    this.mesInicial,
  });

  final PiscinasApi? api;
  final bool Function(String permiso)? puede;
  final String? conjuntoId;
  final int? piscinaId;
  final DateTime? mesInicial;

  @override
  State<PiscinasReportesPage> createState() => _PiscinasReportesPageState();
}

class _PiscinasReportesPageState extends State<PiscinasReportesPage> {
  late final PiscinasApi _api = widget.api ?? PiscinasApi();
  late DateTime _mes = DateTime(
    (widget.mesInicial ?? DateTime.now()).year,
    (widget.mesInicial ?? DateTime.now()).month,
  );
  late String? _conjuntoId = widget.conjuntoId;
  late int? _piscinaId = widget.piscinaId;

  List<ConjuntoPiscinas> _conjuntos = const [];
  CalendarioPiscinas? _calendario;
  List<SerieParametro> _series = const [];
  bool _cargando = true;
  String? _error;

  bool _can(String p) =>
      (widget.puede ?? PermissionService.instance.can).call(p);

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
      if (_conjuntos.isEmpty) _conjuntos = await _api.conjuntos();
      final mes = mesClave(_mes);
      final cal = await _api.calendario(
        mes: mes,
        conjuntoId: _conjuntoId,
        piscinaId: _piscinaId,
      );
      final series = _piscinaId == null
          ? const <SerieParametro>[]
          : await _api.tendencia(piscinaId: _piscinaId!, mes: mes);
      if (!mounted) return;
      setState(() {
        _calendario = cal;
        _series = series;
      });
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  void _cambiarMes(int delta) {
    setState(() => _mes = DateTime(_mes.year, _mes.month + delta));
    _cargar();
  }

  Future<void> _descargar(
    CoberturaPiscina p,
    String que, {
    String formato = 'pdf',
  }) async {
    final mes = mesClave(_mes);
    final bytes = await ejecutarAccion<Uint8List>(
      context,
      () => que == 'cartel'
          ? _api.cartel(p.id, mes: mes)
          : _api.libro(p.id, mes: mes, formato: formato),
    );
    if (bytes == null || !mounted) return;
    final nombre = '${que}_${p.nombre}_$mes.$formato'.replaceAll(
      RegExp(r'\s+'),
      '_',
    );
    try {
      if (formato == 'pdf') {
        await openOrDownloadPdf(bytes, nombre);
      } else {
        await FilePicker.platform.saveFile(
          dialogTitle: 'Guardar libro de registro',
          fileName: nombre,
          bytes: bytes,
        );
      }
    } catch (e) {
      if (mounted) {
        AppFeedback.showError(context, message: AppError.messageOf(e));
      }
    }
  }

  List<({int id, String nombre, bool activo})> get _piscinasDelFiltro {
    final conjuntos = _conjuntoId == null
        ? _conjuntos
        : _conjuntos.where((c) => c.nit == _conjuntoId);
    return [
      for (final c in conjuntos)
        for (final p in c.piscinas)
          if (p.activo) p,
    ];
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: PiscinasEmbebida.de(context) != null
          ? null
          : AppBar(
              backgroundColor: AppTheme.primary,
              foregroundColor: Colors.white,
              title: const Text('Reportes de piscinas'),
            ),
      body: CargaModulo(
        cargando: _cargando && _calendario == null,
        error: _calendario == null ? _error : null,
        onReintentar: _cargar,
        child: RefreshIndicator(onRefresh: _cargar, child: _contenido()),
      ),
    );
  }

  Widget _contenido() {
    final cal = _calendario;
    final etiquetaMes = toBeginningOfSentenceCase(
      DateFormat.yMMMM('es').format(_mes),
    );
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
      children: [
        Wrap(
          spacing: 10,
          runSpacing: 10,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Container(
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: Colors.grey.shade300),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  IconButton(
                    tooltip: 'Mes anterior',
                    onPressed: () => _cambiarMes(-1),
                    icon: const Icon(Icons.chevron_left),
                  ),
                  Text(
                    etiquetaMes,
                    style: const TextStyle(fontWeight: FontWeight.w800),
                  ),
                  IconButton(
                    tooltip: 'Mes siguiente',
                    onPressed: () => _cambiarMes(1),
                    icon: const Icon(Icons.chevron_right),
                  ),
                ],
              ),
            ),
            SizedBox(
              width: 260,
              child: DropdownButtonFormField<String?>(
                initialValue: _conjuntoId,
                isExpanded: true,
                decoration: _decoracion('Conjunto'),
                items: [
                  const DropdownMenuItem(
                    value: null,
                    child: Text('Todos los conjuntos'),
                  ),
                  for (final c in _conjuntos.where((c) => !c.sinPiscina))
                    DropdownMenuItem(value: c.nit, child: Text(c.nombre)),
                ],
                onChanged: (v) {
                  setState(() {
                    _conjuntoId = v;
                    _piscinaId = null;
                  });
                  _cargar();
                },
              ),
            ),
            SizedBox(
              width: 240,
              child: DropdownButtonFormField<int?>(
                key: ValueKey('piscina-$_conjuntoId-$_piscinaId'),
                initialValue: _piscinaId,
                isExpanded: true,
                decoration: _decoracion('Piscina'),
                items: [
                  const DropdownMenuItem(
                    value: null,
                    child: Text('Todas las piscinas'),
                  ),
                  for (final p in _piscinasDelFiltro)
                    DropdownMenuItem(value: p.id, child: Text(p.nombre)),
                ],
                onChanged: (v) {
                  setState(() => _piscinaId = v);
                  _cargar();
                },
              ),
            ),
            if (_cargando)
              const SizedBox(
                width: 20,
                height: 20,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
          ],
        ),
        if (_error != null && cal != null) ...[
          const SizedBox(height: 10),
          PildoraToma(texto: _error!, color: AppTheme.red),
        ],
        const SizedBox(height: 14),
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: _azul.withValues(alpha: 0.06),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: _azul.withValues(alpha: 0.2)),
          ),
          child: const Text(
            'Registrar no es lo mismo que cumplir. El cumplimiento cuenta las tomas previstas en las actividades con "toma de parámetros" (una por actividad y piscina; repetir una medición no suma). Las desviaciones son los resultados fuera de rango, y se ven aparte.',
          ),
        ),
        const SizedBox(height: 14),
        if (cal != null) ...[
          _Resumen(totales: cal.totales),
          const SizedBox(height: 16),
          if (cal.piscinas.isEmpty)
            const _Vacio('No hay piscinas con este filtro.')
          else
            for (final p in cal.piscinas)
              Padding(
                padding: const EdgeInsets.only(bottom: 14),
                child: _TarjetaPiscina(
                  piscina: p,
                  mostrarConjunto: _conjuntoId == null,
                  puedeDescargar: _can('piscinas.informes'),
                  onTendencia: _piscinaId == p.id
                      ? null
                      : () {
                          setState(() {
                            _conjuntoId = p.conjuntoId;
                            _piscinaId = p.id;
                          });
                          _cargar();
                        },
                  onDescargar: (que, formato) =>
                      _descargar(p, que, formato: formato),
                ),
              ),
          if (_piscinaId != null) ...[
            const Text(
              'Tendencia del mes',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 4),
            const Text(
              'La banda verde es el rango con que se evaluó la última lectura.',
              style: TextStyle(color: AppTheme.textMuted),
            ),
            const SizedBox(height: 10),
            if (_series.isEmpty)
              const _Vacio('No hay valores medidos en el mes.')
            else
              LayoutBuilder(
                builder: (context, c) {
                  final columnas = c.maxWidth >= 900 ? 2 : 1;
                  final ancho = (c.maxWidth - (columnas - 1) * 12) / columnas;
                  return Wrap(
                    spacing: 12,
                    runSpacing: 12,
                    children: [
                      for (final s in _series)
                        SizedBox(
                          width: ancho,
                          child: GraficaTendencia(serie: s),
                        ),
                    ],
                  );
                },
              ),
          ],
        ],
      ],
    );
  }
}

InputDecoration _decoracion(String etiqueta) => InputDecoration(
  labelText: etiqueta,
  isDense: true,
  filled: true,
  fillColor: Colors.white,
  border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
);

class _Resumen extends StatelessWidget {
  const _Resumen({required this.totales});

  final TotalesCobertura totales;

  @override
  Widget build(BuildContext context) {
    final t = totales;
    String pct(num? v) => v == null ? '—' : '${v.toStringAsFixed(0)} %';
    final cobertura = t.cobertura;
    final colorCobertura = cobertura == null
        ? AppTheme.textMuted
        : cobertura >= 95
        ? AppTheme.green
        : cobertura >= 80
        ? _ambar
        : AppTheme.red;
    final tarjetas = [
      (
        'Cumplimiento',
        pct(cobertura),
        t.previstas == 0
            ? 'Sin actividades de toma en el mes'
            : '${t.hechas + t.tardias} de ${t.previstas - t.pendientes} tomas debidas',
        colorCobertura,
      ),
      (
        'A tiempo',
        pct(t.aTiempo),
        '${t.hechas} hechas al cerrar la actividad',
        AppTheme.green,
      ),
      (
        'Registradas después',
        '${t.tardias}',
        'Completadas por el gerente o el supervisor',
        _azul,
      ),
      (
        'Faltantes',
        '${t.faltantes}',
        t.pendientes > 0
            ? '${t.pendientes} aún por hacer'
            : 'Tomas que no se hicieron',
        t.faltantes > 0 ? AppTheme.red : AppTheme.textMuted,
      ),
      (
        'Desviaciones',
        '${t.rojos + t.amarillos}',
        '${t.rojos} fuera de rango · ${t.amarillos} en atención',
        t.rojos > 0 ? AppTheme.red : _ambar,
      ),
    ];
    return LayoutBuilder(
      builder: (context, c) {
        final columnas = c.maxWidth >= 1000
            ? 5
            : c.maxWidth >= 560
            ? 3
            : 2;
        final ancho = (c.maxWidth - (columnas - 1) * 10) / columnas;
        return Wrap(
          spacing: 10,
          runSpacing: 10,
          children: [
            for (final (titulo, valor, detalle, color) in tarjetas)
              Container(
                width: ancho,
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: Colors.grey.shade300),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      titulo,
                      style: const TextStyle(
                        color: AppTheme.textMuted,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    Text(
                      valor,
                      style: TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w800,
                        color: color,
                      ),
                    ),
                    Text(
                      detalle,
                      style: const TextStyle(
                        fontSize: 12,
                        color: AppTheme.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
          ],
        );
      },
    );
  }
}

class _TarjetaPiscina extends StatelessWidget {
  const _TarjetaPiscina({
    required this.piscina,
    required this.mostrarConjunto,
    required this.puedeDescargar,
    required this.onTendencia,
    required this.onDescargar,
  });

  final CoberturaPiscina piscina;
  final bool mostrarConjunto;
  final bool puedeDescargar;
  final VoidCallback? onTendencia;
  final void Function(String que, String formato) onDescargar;

  @override
  Widget build(BuildContext context) {
    final p = piscina;
    final t = p.totales;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.grey.shade300),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              CircleAvatar(
                backgroundColor: _azul.withValues(alpha: 0.12),
                child: Icon(
                  p.tipo == 'JACUZZI' ? Icons.hot_tub : Icons.pool,
                  color: _azul,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      p.nombre,
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                      ),
                    ),
                    if (mostrarConjunto)
                      Text(
                        p.conjuntoNombre,
                        style: const TextStyle(color: AppTheme.textMuted),
                      ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              PildoraToma(
                texto: t.previstas == 0
                    ? 'Sin actividades de toma'
                    : 'Cumplimiento ${t.cobertura == null ? '—' : '${t.cobertura!.toStringAsFixed(0)} %'}',
                color: t.cobertura == null
                    ? AppTheme.textMuted
                    : t.cobertura! >= 95
                    ? AppTheme.green
                    : t.cobertura! >= 80
                    ? _ambar
                    : AppTheme.red,
              ),
              if (t.faltantes > 0)
                PildoraToma(
                  texto: cuantos(t.faltantes, 'faltante', 'faltantes'),
                  color: AppTheme.red,
                ),
              if (t.tardias > 0)
                PildoraToma(
                  texto: cuantos(
                    t.tardias,
                    'registrada después',
                    'registradas después',
                  ),
                  color: _azul,
                ),
              PildoraToma(
                texto: cuantos(t.mediciones, 'medición', 'mediciones'),
                color: AppTheme.textMuted,
              ),
              if (t.rojos + t.amarillos > 0)
                PildoraToma(
                  texto: cuantos(
                    t.rojos + t.amarillos,
                    'desviación',
                    'desviaciones',
                  ),
                  color: t.rojos > 0 ? AppTheme.red : _ambar,
                ),
            ],
          ),
          const SizedBox(height: 12),
          CalendarioCobertura(dias: p.dias),
          if (p.desviaciones.isNotEmpty) ...[
            const SizedBox(height: 12),
            const Text(
              'Parámetros que más se salieron del rango',
              style: TextStyle(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 4),
            for (final d in p.desviaciones.take(4))
              Text(
                '${d.parametro}: ${d.rojos} fuera de rango · ${d.amarillos} en atención',
              ),
          ],
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              if (onTendencia != null)
                OutlinedButton.icon(
                  onPressed: onTendencia,
                  icon: const Icon(Icons.show_chart),
                  label: const Text('Ver tendencia'),
                ),
              if (puedeDescargar) ...[
                OutlinedButton.icon(
                  onPressed: () => onDescargar('libro', 'pdf'),
                  icon: const Icon(Icons.menu_book_outlined),
                  label: const Text('Libro (PDF)'),
                ),
                OutlinedButton.icon(
                  onPressed: () => onDescargar('libro', 'xlsx'),
                  icon: const Icon(Icons.table_chart_outlined),
                  label: const Text('Libro (Excel)'),
                ),
                OutlinedButton.icon(
                  onPressed: () => onDescargar('cartel', 'pdf'),
                  icon: const Icon(Icons.campaign_outlined),
                  label: const Text('Cartel del mes'),
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }
}

/// Mes en cuadrícula (lunes a domingo) con el estado de cada día.
class CalendarioCobertura extends StatelessWidget {
  const CalendarioCobertura({super.key, required this.dias});

  final List<DiaCobertura> dias;

  @override
  Widget build(BuildContext context) {
    if (dias.isEmpty) return const SizedBox.shrink();
    final primero = DateTime.parse(dias.first.fecha);
    final huecos = primero.weekday - 1;
    const semana = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
    final usados = {for (final d in dias) d.estado};
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 380),
          child: GridView.count(
            crossAxisCount: 7,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            mainAxisSpacing: 4,
            crossAxisSpacing: 4,
            childAspectRatio: 1.25,
            children: [
              for (final s in semana)
                Center(
                  child: Text(
                    s,
                    style: const TextStyle(
                      fontSize: 11,
                      color: AppTheme.textMuted,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              for (var i = 0; i < huecos; i++) const SizedBox.shrink(),
              for (final d in dias) _CeldaDia(dia: d),
            ],
          ),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 10,
          runSpacing: 4,
          children: [
            for (final e in const [
              'CUMPLIDO',
              'TARDIA',
              'PARCIAL',
              'FALTO',
              'EN_CURSO',
              'PENDIENTE',
              'SOLO_MEDICIONES',
            ])
              if (usados.contains(e)) _Leyenda(estado: e),
          ],
        ),
      ],
    );
  }
}

class _CeldaDia extends StatelessWidget {
  const _CeldaDia({required this.dia});

  final DiaCobertura dia;

  @override
  Widget build(BuildContext context) {
    final e = estiloDia(dia.estado);
    final detalle = dia.previstas == 0
        ? '${e.texto}${dia.mediciones > 0 ? ' · ${cuantos(dia.mediciones, 'medición', 'mediciones')}' : ''}'
        : '${e.texto}: ${dia.hechas + dia.tardias} de ${dia.previstas} tomas'
              '${dia.tardias > 0 ? ' (${dia.tardias} después)' : ''}'
              '${dia.rojos > 0 ? ' · ${dia.rojos} fuera de rango' : ''}';
    return Tooltip(
      message: '${dia.fecha.substring(8)}: $detalle',
      child: Semantics(
        label: 'Día ${int.parse(dia.fecha.substring(8))}: $detalle',
        excludeSemantics: true,
        child: Container(
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: e.relleno
                ? e.color.withValues(alpha: 0.85)
                : e.color.withValues(alpha: 0.06),
            borderRadius: BorderRadius.circular(6),
            border: Border.all(
              color: e.relleno ? e.color : e.color.withValues(alpha: 0.6),
            ),
          ),
          child: Text(
            '${int.parse(dia.fecha.substring(8))}',
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: e.relleno ? Colors.white : AppTheme.textMuted,
            ),
          ),
        ),
      ),
    );
  }
}

class _Leyenda extends StatelessWidget {
  const _Leyenda({required this.estado});

  final String estado;

  @override
  Widget build(BuildContext context) {
    final e = estiloDia(estado);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 12,
          height: 12,
          decoration: BoxDecoration(
            color: e.relleno ? e.color : e.color.withValues(alpha: 0.06),
            borderRadius: BorderRadius.circular(3),
            border: Border.all(color: e.color),
          ),
        ),
        const SizedBox(width: 4),
        Text(e.texto, style: const TextStyle(fontSize: 12)),
      ],
    );
  }
}

class _Vacio extends StatelessWidget {
  const _Vacio(this.texto);

  final String texto;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(20),
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(16),
      border: Border.all(color: Colors.grey.shade300),
    ),
    child: Text(
      texto,
      textAlign: TextAlign.center,
      style: const TextStyle(color: AppTheme.textMuted),
    ),
  );
}
