import 'dart:math';

import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

const double _msDia = 86400000;

/// Escala vertical con divisiones "redondas" (1, 2 o 5 por potencia de diez)
/// que cubre los valores y el rango: 7,0 · 7,2 · 7,4…
({double minimo, double maximo, double paso}) escalaVertical(
  Iterable<double> valores,
) {
  if (valores.isEmpty) return (minimo: 0, maximo: 1, paso: 0.2);
  var lo = valores.reduce(min);
  var hi = valores.reduce(max);
  final sinNegativos = lo >= 0;
  if (hi - lo < 1e-9) {
    final margen = hi.abs() < 1e-9 ? 1.0 : hi.abs() * 0.1;
    lo -= margen;
    hi += margen;
  }
  final crudo = (hi - lo) * 1.2 / 5;
  final base = pow(10, (log(crudo) / ln10).floor()).toDouble();
  final paso = [
    1,
    2,
    5,
    10,
  ].map((m) => m * base).firstWhere((p) => p >= crudo - 1e-12);
  var desde = ((lo - (hi - lo) * 0.08) / paso).floorToDouble() * paso;
  final hasta = ((hi + (hi - lo) * 0.08) / paso).ceilToDouble() * paso;
  if (sinNegativos && desde < 0) desde = 0;
  return (minimo: desde, maximo: hasta, paso: paso);
}

/// Línea de un parámetro sobre la banda de su rango, con los límites
/// punteados y las lecturas fuera de rango marcadas en su color. Sin marco ni
/// título: lo pone quien la usa. Necesita una altura definida.
class LineaTendencia extends StatelessWidget {
  const LineaTendencia({
    super.key,
    required this.serie,
    this.desde,
    this.hasta,
  });

  final SerieParametro serie;

  /// Período que abarca el eje; por defecto, de la primera a la última lectura.
  final DateTime? desde;
  final DateTime? hasta;

  @override
  Widget build(BuildContext context) {
    final puntos = serie.puntos;
    if (puntos.isEmpty) return const SizedBox.shrink();
    final ultimo = puntos.last;
    final inicio = (desde ?? puntos.first.fechaHora).millisecondsSinceEpoch;
    final fin = (hasta ?? ultimo.fechaHora).millisecondsSinceEpoch;
    double x(DateTime f) => (f.millisecondsSinceEpoch - inicio) / _msDia;
    final maxX = max((fin - inicio) / _msDia, 1.0);
    final eje = escalaVertical([
      for (final p in puntos) p.valor.toDouble(),
      if (ultimo.minimo != null) ultimo.minimo!.toDouble(),
      if (ultimo.maximo != null) ultimo.maximo!.toDouble(),
    ]);
    final fuera = puntos.where((p) => _fuera(p.semaforo)).length;
    final unidad = unidadVisible(serie.parametro, serie.unidad);
    final conUnidad = unidad.isEmpty ? '' : ' $unidad';
    // Con muchas lecturas los puntos tapan la línea: quedan los que importan.
    final soloFuera = puntos.length > 45;
    final borde = BorderSide(color: Colors.grey.shade300);
    final limite = AppTheme.green.withValues(alpha: 0.55);
    return Semantics(
      label:
          'Gráfica de ${serie.parametro}: ${cuantos(puntos.length, 'lectura', 'lecturas')}, '
          '$fuera fuera de rango. Última: ${numeroVisible(ultimo.valor)}$conUnidad.',
      excludeSemantics: true,
      child: LineChart(
        LineChartData(
          minX: 0,
          maxX: maxX,
          minY: eje.minimo,
          maxY: eje.maximo,
          clipData: const FlClipData.none(),
          gridData: FlGridData(
            drawVerticalLine: false,
            horizontalInterval: eje.paso,
            getDrawingHorizontalLine: (_) => FlLine(
              color: Colors.grey.shade300,
              strokeWidth: 1,
              dashArray: const [3, 4],
            ),
          ),
          borderData: FlBorderData(show: true, border: Border(bottom: borde)),
          rangeAnnotations: RangeAnnotations(
            horizontalRangeAnnotations: [
              if (ultimo.minimo != null || ultimo.maximo != null)
                HorizontalRangeAnnotation(
                  y1: (ultimo.minimo ?? eje.minimo).toDouble(),
                  y2: (ultimo.maximo ?? eje.maximo).toDouble(),
                  color: AppTheme.green.withValues(alpha: 0.10),
                ),
            ],
          ),
          extraLinesData: ExtraLinesData(
            horizontalLines: [
              for (final v in [ultimo.minimo, ultimo.maximo])
                if (v != null)
                  HorizontalLine(
                    y: v.toDouble(),
                    color: limite,
                    strokeWidth: 1.2,
                    dashArray: const [5, 4],
                  ),
            ],
          ),
          titlesData: FlTitlesData(
            topTitles: const AxisTitles(),
            rightTitles: const AxisTitles(),
            leftTitles: AxisTitles(
              sideTitles: SideTitles(
                showTitles: true,
                reservedSize: 44,
                interval: eje.paso,
                getTitlesWidget: (v, meta) => SideTitleWidget(
                  axisSide: meta.axisSide,
                  child: Text(
                    numeroVisible(v),
                    style: const TextStyle(
                      fontSize: 11,
                      color: AppTheme.textMuted,
                    ),
                  ),
                ),
              ),
            ),
            bottomTitles: AxisTitles(
              sideTitles: SideTitles(
                showTitles: true,
                reservedSize: 26,
                interval: max(1, (maxX / 6).ceilToDouble()),
                getTitlesWidget: (v, meta) {
                  // El extremo se encimaría con la última división.
                  final paso = max(1, (maxX / 6).ceilToDouble());
                  final resto = v % paso;
                  if (v == meta.max && resto != 0 && resto < paso * 0.6) {
                    return const SizedBox.shrink();
                  }
                  final f = DateTime.fromMillisecondsSinceEpoch(
                    inicio + (v * _msDia).round(),
                  );
                  return SideTitleWidget(
                    axisSide: meta.axisSide,
                    fitInside: SideTitleFitInsideData.fromTitleMeta(meta),
                    child: Text(
                      DateFormat('d MMM', 'es').format(f),
                      style: const TextStyle(
                        fontSize: 11,
                        color: AppTheme.textMuted,
                      ),
                    ),
                  );
                },
              ),
            ),
          ),
          lineTouchData: LineTouchData(
            touchTooltipData: LineTouchTooltipData(
              fitInsideHorizontally: true,
              fitInsideVertically: true,
              getTooltipColor: (_) => AppTheme.text,
              getTooltipItems: (tocados) => [
                for (final s in tocados)
                  LineTooltipItem(
                    '${numeroVisible(puntos[s.spotIndex].valor)}$conUnidad\n',
                    const TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.w800,
                      fontSize: 13,
                    ),
                    children: [
                      TextSpan(
                        text:
                            '${formatoFecha(puntos[s.spotIndex].fechaHora, conHora: true)}'
                            '${_fuera(puntos[s.spotIndex].semaforo) ? '\nFuera de rango' : ''}'
                            '${puntos[s.spotIndex].tardia ? '\nRegistrada después' : ''}',
                        style: const TextStyle(
                          fontWeight: FontWeight.w400,
                          fontSize: 11,
                        ),
                      ),
                    ],
                  ),
              ],
            ),
          ),
          lineBarsData: [
            LineChartBarData(
              spots: [
                for (final p in puntos)
                  FlSpot(x(p.fechaHora), p.valor.toDouble()),
              ],
              isCurved: true,
              curveSmoothness: 0.28,
              preventCurveOverShooting: true,
              color: AppTheme.primary,
              barWidth: 2.2,
              belowBarData: BarAreaData(
                show: true,
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [
                    AppTheme.primary.withValues(alpha: 0.14),
                    AppTheme.primary.withValues(alpha: 0.0),
                  ],
                ),
              ),
              dotData: FlDotData(
                checkToShowDot: (spot, barra) =>
                    !soloFuera ||
                    _fuera(puntos[barra.spots.indexOf(spot)].semaforo),
                getDotPainter: (spot, _, _, i) {
                  final mal = _fuera(puntos[i].semaforo);
                  return FlDotCirclePainter(
                    radius: mal ? 4.5 : 3.2,
                    color: mal
                        ? colorSemaforo(puntos[i].semaforo)
                        : AppTheme.primary,
                    strokeWidth: 1.5,
                    strokeColor: Colors.white,
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }

  static bool _fuera(String s) => s == 'ROJO' || s == 'AMARILLO';
}

/// Leyenda de [LineaTendencia]: la línea y la banda del rango.
class LeyendaTendencia extends StatelessWidget {
  const LeyendaTendencia({super.key, required this.parametro, this.conRango});

  final String parametro;
  final bool? conRango;

  @override
  Widget build(BuildContext context) {
    Widget item(Widget marca, String texto) => Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        marca,
        const SizedBox(width: 6),
        Text(
          texto,
          style: const TextStyle(fontSize: 12, color: AppTheme.textMuted),
        ),
      ],
    );
    return Wrap(
      spacing: 18,
      runSpacing: 4,
      alignment: WrapAlignment.center,
      children: [
        item(
          Container(width: 18, height: 2.5, color: AppTheme.primary),
          parametro,
        ),
        if (conRango ?? true)
          item(
            Container(
              width: 16,
              height: 10,
              decoration: BoxDecoration(
                color: AppTheme.green.withValues(alpha: 0.12),
                border: Border.all(
                  color: AppTheme.green.withValues(alpha: 0.55),
                ),
                borderRadius: BorderRadius.circular(2),
              ),
            ),
            'Rango configurado',
          ),
      ],
    );
  }
}

/// Tarjeta con la tendencia de un parámetro: cuántas lecturas, promedio,
/// extremos y qué tanto estuvo dentro del rango.
class GraficaTendencia extends StatelessWidget {
  const GraficaTendencia({
    super.key,
    required this.serie,
    this.desde,
    this.hasta,
    this.conDatos = false,
  });

  final SerieParametro serie;
  final DateTime? desde;
  final DateTime? hasta;

  /// Muestra promedio, mínimo, máximo y % en rango del período.
  final bool conDatos;

  @override
  Widget build(BuildContext context) {
    final puntos = serie.puntos;
    final ultimo = puntos.isEmpty ? null : puntos.last;
    final fuera = puntos
        .where((p) => p.semaforo == 'ROJO' || p.semaforo == 'AMARILLO')
        .length;
    final unidad = unidadVisible(serie.parametro, serie.unidad);
    final conRango = ultimo?.minimo != null || ultimo?.maximo != null;
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 14, 16, 12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.grey.shade300),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            '${serie.parametro}${unidad.isEmpty ? '' : ' ($unidad)'}',
            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
          ),
          Text(
            '${cuantos(puntos.length, 'lectura', 'lecturas')}'
            '${fuera > 0 ? ' · $fuera fuera de rango' : ''}'
            '${conRango ? ' · ${conMinuscula(rangoVisible(ultimo?.minimo, ultimo?.maximo))}${unidad.isEmpty ? '' : ' $unidad'}' : ' · sin rango configurado'}',
            style: const TextStyle(fontSize: 12, color: AppTheme.textMuted),
          ),
          if (conDatos && puntos.isNotEmpty) ...[
            const SizedBox(height: 10),
            _DatosSerie(serie: serie),
          ],
          const SizedBox(height: 12),
          SizedBox(
            height: 190,
            child: LineaTendencia(serie: serie, desde: desde, hasta: hasta),
          ),
        ],
      ),
    );
  }
}

class _DatosSerie extends StatelessWidget {
  const _DatosSerie({required this.serie});

  final SerieParametro serie;

  @override
  Widget build(BuildContext context) {
    final valores = [for (final p in serie.puntos) p.valor];
    final evaluadas = serie.puntos.where((p) => p.semaforo != 'GRIS').toList();
    final enRango = evaluadas.where((p) => p.semaforo == 'VERDE').length;
    final suma = valores.fold<num>(0, (a, b) => a + b);
    // El promedio lleva un decimal más que las lecturas, no los que salgan.
    final decimales = valores
        .map((v) => '$v'.contains('.') ? '$v'.split('.')[1].length : 0)
        .reduce(max);
    final promedio = num.parse(
      (suma / valores.length).toStringAsFixed(min(decimales + 1, 4)),
    );
    Widget dato(String titulo, String valor, {Color? color}) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          titulo,
          style: const TextStyle(fontSize: 12, color: AppTheme.textMuted),
        ),
        Text(
          valor,
          style: TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w800,
            color: color ?? AppTheme.text,
          ),
        ),
      ],
    );
    return Wrap(
      spacing: 24,
      runSpacing: 8,
      children: [
        dato('Promedio', numeroVisible(promedio)),
        dato('Mínimo', numeroVisible(valores.reduce(min))),
        dato('Máximo', numeroVisible(valores.reduce(max))),
        if (evaluadas.isNotEmpty)
          dato(
            'En rango',
            // 100 % solo si son todas: 199 de 200 no se redondea a 100.
            '${enRango == evaluadas.length ? 100 : min(99, (enRango * 100 / evaluadas.length).round())} %',
            color: enRango == evaluadas.length
                ? AppTheme.green
                : const Color(0xFFB7791F),
          ),
      ],
    );
  }
}
