import 'package:flutter/material.dart';

import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/modulo_piscinas.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/grafica_tendencia.dart';
import 'package:flutter_application_1/widgets/piscinas/panel_piscina.dart';

/// Cómo se ha comportado cada parámetro de la piscina en un período.
class HistorialVista extends StatefulWidget {
  const HistorialVista({super.key, required this.modulo});

  final ModuloPiscinas modulo;

  @override
  State<HistorialVista> createState() => _HistorialVistaState();
}

class _HistorialVistaState extends State<HistorialVista> {
  ModuloPiscinas get _m => widget.modulo;

  List<SerieParametro> _series = const [];
  DateTime _desde = DateTime.now();
  DateTime _hasta = DateTime.now();
  int _dias = 30;
  bool _cargando = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  @override
  void didUpdateWidget(covariant HistorialVista old) {
    super.didUpdateWidget(old);
    if (old.modulo.piscina?.id != _m.piscina?.id) _cargar();
  }

  Future<void> _cargar() async {
    final id = _m.piscina!.id;
    final dias = _dias;
    bool vigente() => mounted && id == _m.piscina?.id && dias == _dias;
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final hasta = DateTime.now();
      final desde = DateTime(hasta.year, hasta.month, hasta.day - (dias - 1));
      final series = await _m.api.tendencia(
        piscinaId: id,
        desde: desde,
        hasta: hasta,
      );
      if (!vigente()) return;
      setState(() {
        _series = series;
        _desde = desde;
        _hasta = hasta;
      });
    } catch (e) {
      if (vigente()) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (vigente()) setState(() => _cargando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final series = _series.where((s) => s.puntos.isNotEmpty).toList();
    return CuerpoSeccion(
      onRefrescar: _cargar,
      hijos: [
        SelectorPiscina(
          modulo: _m,
          acciones: [
            MenuPanel<int>(
              ayuda: 'Período',
              icono: Icons.calendar_today_outlined,
              valor: _dias,
              opciones: periodosPiscinas,
              onCambio: (v) {
                _dias = v;
                _cargar();
              },
            ),
          ],
        ),
        const SizedBox(height: 16),
        if (_cargando || _error != null)
          CargaModulo(
            cargando: _cargando,
            error: _error,
            onReintentar: _cargar,
            child: const SizedBox.shrink(),
          )
        else if (series.isEmpty)
          const TarjetaVacia(
            icono: Icons.show_chart_rounded,
            titulo: 'Sin lecturas en este período',
            texto: 'Prueba con un período más largo.',
          )
        else
          LayoutBuilder(
            builder: (context, c) {
              final dos = c.maxWidth >= 900 && series.length > 1;
              final ancho = dos ? (c.maxWidth - 16) / 2 : c.maxWidth;
              return Wrap(
                spacing: 16,
                runSpacing: 16,
                children: [
                  for (final s in series)
                    SizedBox(
                      width: ancho,
                      child: GraficaTendencia(
                        serie: s,
                        desde: _desde,
                        hasta: _hasta,
                        conDatos: true,
                      ),
                    ),
                ],
              );
            },
          ),
      ],
    );
  }
}
