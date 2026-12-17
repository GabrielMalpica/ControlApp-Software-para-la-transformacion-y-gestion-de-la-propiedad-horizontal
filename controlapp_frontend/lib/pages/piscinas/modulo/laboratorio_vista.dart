import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/alertas_vista.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/modulo_piscinas.dart';
import 'package:flutter_application_1/pages/piscinas/piscina_detalle_page.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';
import 'package:flutter_application_1/widgets/piscinas/panel_piscina.dart';

/// Resultados de laboratorio de las piscinas y su revisión.
class LaboratorioVista extends StatefulWidget {
  const LaboratorioVista({super.key, required this.modulo});

  final ModuloPiscinas modulo;

  @override
  State<LaboratorioVista> createState() => _LaboratorioVistaState();
}

class _LaboratorioVistaState extends State<LaboratorioVista> {
  ModuloPiscinas get _m => widget.modulo;

  bool _soloEsta = false;
  List<Map<String, dynamic>> _lista = const [];
  bool _cargando = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  Future<void> _cargar() async {
    final soloEsta = _soloEsta;
    bool vigente() => mounted && soloEsta == _soloEsta;
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final lista = await _m.api.laboratorios(
        piscinaId: soloEsta ? _m.piscina?.id : null,
      );
      if (vigente()) setState(() => _lista = lista);
    } catch (e) {
      if (vigente()) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (vigente()) setState(() => _cargando = false);
    }
  }

  Future<void> _revisar(Map<String, dynamic> l) async {
    final texto = await pedirTexto(
      context,
      titulo: 'Revisar resultado',
      etiqueta: 'Observaciones de la revisión',
      minimo: 3,
      confirmar: 'Guardar revisión',
    );
    if (texto == null || !mounted) return;
    await ejecutarAccion(
      context,
      () => _m.api.revisarLaboratorio(
        (l['id'] as num).toInt(),
        observaciones: texto,
      ),
      exito: 'Revisión registrada.',
    );
    if (mounted) await Future.wait([_cargar(), _m.recargar()]);
  }

  Future<void> _ficha() async {
    await _m.abrir<void>(
      context,
      PiscinaDetallePage(piscinaId: _m.piscina!.id),
    );
    if (mounted) await Future.wait([_cargar(), _m.recargar()]);
  }

  @override
  Widget build(BuildContext context) {
    final puede = _m.puede('piscinas.laboratorio');
    return CuerpoSeccion(
      onRefrescar: _cargar,
      hijos: [
        FiltroPiscina(
          modulo: _m,
          soloEsta: _soloEsta,
          onCambio: (v) {
            _soloEsta = v;
            _cargar();
          },
        ),
        if (_m.hoy.length > 1) const SizedBox(height: 14),
        if (puede && _m.piscina != null) ...[
          AvisoPanel(
            icono: Icons.info_outline,
            color: AppTheme.primary,
            texto:
                'Los resultados se registran en la ficha de cada piscina, con el informe del laboratorio.',
            accion: 'Abrir ${_m.piscina!.nombre}',
            onTap: _ficha,
          ),
          const SizedBox(height: 14),
        ],
        if (_cargando || _error != null)
          CargaModulo(
            cargando: _cargando,
            error: _error,
            onReintentar: _cargar,
            child: const SizedBox.shrink(),
          )
        else if (_lista.isEmpty)
          const TarjetaVacia(
            icono: Icons.science_outlined,
            titulo: 'Sin resultados de laboratorio',
            texto: 'Aquí aparecen los análisis enviados a un laboratorio.',
          )
        else
          TarjetaPanel(
            titulo: cuantos(_lista.length, 'resultado', 'resultados'),
            relleno: const EdgeInsets.only(top: 8),
            child: Column(
              children: [for (final l in _lista) _fila(l, puede: puede)],
            ),
          ),
      ],
    );
  }

  Widget _fila(Map<String, dynamic> l, {required bool puede}) {
    final concepto = '${l['concepto']}';
    final color = switch (concepto) {
      'FAVORABLE' => AppTheme.green,
      'DESFAVORABLE' => AppTheme.red,
      _ => AppTheme.textMuted,
    };
    final sinRevisar = l['revisadoEn'] == null;
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 12, 12, 12),
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: Colors.grey.shade200)),
      ),
      child: Row(
        children: [
          IconoPanel(Icons.science_outlined, color: color),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${mapa(l['piscina'])['nombre'] ?? ''} · ${l['laboratorio']}',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                Text(
                  '${etiquetaEstado('${l['tipo']}')} · muestra del ${formatoFecha(l['fechaMuestra'])}',
                  style: const TextStyle(
                    fontSize: 12.5,
                    color: AppTheme.textMuted,
                  ),
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    PildoraToma(texto: etiquetaEstado(concepto), color: color),
                    if (sinRevisar)
                      const PildoraToma(
                        texto: 'Sin revisar',
                        color: ambarPiscinas,
                      ),
                  ],
                ),
              ],
            ),
          ),
          if (puede && sinRevisar) ...[
            const SizedBox(width: 8),
            BotonPanel(texto: 'Revisar', onTap: () => _revisar(l)),
          ],
        ],
      ),
    );
  }
}
