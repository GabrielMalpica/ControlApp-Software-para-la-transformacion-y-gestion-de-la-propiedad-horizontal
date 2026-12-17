import 'package:flutter/material.dart';

import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/mediciones_vista.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/modulo_piscinas.dart';
import 'package:flutter_application_1/pages/piscinas/piscina_detalle_page.dart';
import 'package:flutter_application_1/pages/piscinas/registrar_medicion_page.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';
import 'package:flutter_application_1/widgets/piscinas/grafica_tendencia.dart';
import 'package:flutter_application_1/widgets/piscinas/ilustracion_piscina.dart';
import 'package:flutter_application_1/widgets/piscinas/panel_piscina.dart';

/// Panel de control de una piscina: cómo está el agua ahora, cómo viene, qué
/// hay por atender y las últimas mediciones.
class ResumenVista extends StatefulWidget {
  const ResumenVista({super.key, required this.modulo});

  final ModuloPiscinas modulo;

  @override
  State<ResumenVista> createState() => _ResumenVistaState();
}

class _ResumenVistaState extends State<ResumenVista> {
  ModuloPiscinas get _m => widget.modulo;

  ResumenPiscina? _resumen;
  List<SerieParametro> _series = const [];
  DateTime _desde = DateTime.now();
  DateTime _hasta = DateTime.now();
  int _dias = 14;
  int? _parametroId;
  bool _cargando = true;
  bool _cargandoTendencia = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  @override
  void didUpdateWidget(covariant ResumenVista old) {
    super.didUpdateWidget(old);
    if (old.modulo.piscina?.id != _m.piscina?.id) {
      _resumen = null;
      _parametroId = null;
      _cargar();
    }
  }

  Future<void> _cargar() async {
    final id = _m.piscina!.id;
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final r = await Future.wait([_m.api.resumen(id), _leerTendencia(id)]);
      if (!mounted || id != _m.piscina?.id) return;
      setState(() {
        _resumen = r[0] as ResumenPiscina;
        _series = r[1] as List<SerieParametro>;
      });
    } catch (e) {
      if (mounted && id == _m.piscina?.id) {
        setState(() => _error = AppError.messageOf(e));
      }
    } finally {
      if (mounted && id == _m.piscina?.id) setState(() => _cargando = false);
    }
  }

  Future<List<SerieParametro>> _leerTendencia(int id) {
    final ahora = DateTime.now();
    _hasta = ahora;
    _desde = DateTime(ahora.year, ahora.month, ahora.day - (_dias - 1));
    return _m.api.tendencia(piscinaId: id, desde: _desde, hasta: _hasta);
  }

  Future<void> _cambiarDias(int dias) async {
    final id = _m.piscina!.id;
    setState(() {
      _dias = dias;
      _cargandoTendencia = true;
    });
    final series = await ejecutarAccion(context, () => _leerTendencia(id));
    if (!mounted || id != _m.piscina?.id) return;
    setState(() {
      _cargandoTendencia = false;
      if (series != null) _series = series;
    });
  }

  /// Vuelve a leer esta pantalla y los conteos del menú.
  Future<void> _refrescar() async {
    await Future.wait([_cargar(), _m.recargar()]);
  }

  Future<void> _abrir(Widget pagina) async {
    await _m.abrir<void>(context, pagina);
    if (mounted) await _refrescar();
  }

  Future<void> _corregir(MedicionVista m) async {
    if (await corregirMedicion(context, _m, m, _resumen?.nombre ?? '')) {
      if (mounted) await _refrescar();
    }
  }

  Future<void> _verMedicion(MedicionVista m) async {
    if (await atenderMedicion(context, _m, m, _resumen?.nombre ?? '')) {
      if (mounted) await _refrescar();
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = _resumen;
    return CargaModulo(
      cargando: _cargando && r == null,
      error: r == null ? _error : null,
      onReintentar: _cargar,
      child: r == null
          ? const SizedBox.shrink()
          : CuerpoSeccion(
              onRefrescar: _refrescar,
              hijos: [
                _Encabezado(
                  modulo: _m,
                  resumen: r,
                  onFicha: () =>
                      _abrir(PiscinaDetallePage(piscinaId: r.piscinaId)),
                ),
                if (_error != null) ...[
                  const SizedBox(height: 10),
                  PildoraToma(texto: _error!, color: AppTheme.red),
                ],
                ..._avisos(r),
                const SizedBox(height: 18),
                _calidad(r),
                const SizedBox(height: 16),
                _tendenciaYAlertas(r),
                const SizedBox(height: 16),
                _ultimas(r),
              ],
            ),
    );
  }

  List<Widget> _avisos(ResumenPiscina r) {
    final hoy = _m.piscina!;
    final otras = _m.hoy
        .where((p) => p.id != r.piscinaId && p.conAlerta)
        .length;
    return [
      if (!hoy.medidaHoy && hoy.tomasPendientes > 0) ...[
        const SizedBox(height: 12),
        AvisoPanel(
          icono: Icons.pending_actions,
          texto: hoy.tomasVencidas > 0
              ? 'La toma de hoy ya pasó de hora y no se ha registrado.'
              : 'Hoy falta ${cuantos(hoy.tomasPendientes, 'toma', 'tomas')} de parámetros en esta piscina.',
          accion: 'Ver mediciones',
          onTap: () => _m.ir(SeccionPiscinas.mediciones),
        ),
      ],
      if (otras > 0) ...[
        const SizedBox(height: 12),
        AvisoPanel(
          icono: Icons.notifications_active_outlined,
          texto: otras == 1
              ? 'Otra piscina tiene alertas abiertas.'
              : 'Otras $otras piscinas tienen alertas abiertas.',
          accion: 'Ver todas',
          onTap: () => _m.ir(SeccionPiscinas.alertas),
        ),
      ],
    ];
  }

  // --------------------------------------------------------- calidad del agua

  Widget _calidad(ResumenPiscina r) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 12,
          runSpacing: 10,
          children: [
            Semantics(
              header: true,
              child: const Text(
                'Calidad del agua',
                style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
              ),
            ),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                if (r.parametros.isNotEmpty)
                  BotonPanel(
                    texto: 'Rangos',
                    icono: Icons.tune,
                    onTap: () => _verRangos(r),
                  ),
                if (_m.puede('piscinas.medir'))
                  BotonPanel(
                    texto: 'Nueva medición',
                    icono: Icons.add,
                    principal: true,
                    onTap: () => _abrir(
                      RegistrarMedicionPage(
                        piscinaId: r.piscinaId,
                        nombre: r.nombre,
                      ),
                    ),
                  ),
              ],
            ),
          ],
        ),
        const SizedBox(height: 12),
        if (r.parametros.isEmpty)
          TarjetaVacia(
            icono: Icons.science_outlined,
            titulo: 'Todavía no se sabe qué medir aquí',
            texto:
                'Elige en la ficha de la piscina los parámetros que se miden y cada cuánto.',
            accion: _m.puede('piscinas.gestionar') ? 'Elegir parámetros' : null,
            onAccion: () => _abrir(PiscinaDetallePage(piscinaId: r.piscinaId)),
          )
        else
          RejillaParametros(
            parametros: r.parametros,
            ultimaMedicion: r.ultimaFecha,
            seleccionado: _serie?.parametroId,
            onTap: (p) => setState(() => _parametroId = p.parametroId),
          ),
      ],
    );
  }

  Future<void> _verRangos(ResumenPiscina r) async {
    final configurar = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (ctx) => _HojaRangos(
        resumen: r,
        puedeConfigurar: _m.puede('piscinas.configurar'),
      ),
    );
    if (configurar == true && mounted) _m.ir(SeccionPiscinas.configuracion);
  }

  // ----------------------------------------------------- tendencia y alertas

  /// La serie elegida; de entrada, la de un parámetro fuera de rango.
  SerieParametro? get _serie {
    if (_series.isEmpty) return null;
    SerieParametro? de(int? id) {
      for (final s in _series) {
        if (s.parametroId == id) return s;
      }
      return null;
    }

    if (_parametroId != null) return de(_parametroId);
    for (final p in _resumen?.parametros ?? const <ParametroPanel>[]) {
      if (p.fuera) {
        final s = de(p.parametroId);
        if (s != null) return s;
      }
    }
    return _series.first;
  }

  Widget _tendenciaYAlertas(ResumenPiscina r) {
    final escala = MediaQuery.textScalerOf(context).scale(1);
    return LayoutBuilder(
      builder: (context, c) {
        if (c.maxWidth < 900 || escala > 1.5) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _tarjetaTendencia(r),
              const SizedBox(height: 16),
              _tarjetaAlertas(r),
            ],
          );
        }
        final alto = 356 * escala;
        return Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(flex: 5, child: _tarjetaTendencia(r, alto: alto)),
            const SizedBox(width: 16),
            Expanded(flex: 4, child: _tarjetaAlertas(r, alto: alto)),
          ],
        );
      },
    );
  }

  Widget _tarjetaTendencia(ResumenPiscina r, {double? alto}) {
    final serie = _serie;
    final elegido = _parametroId ?? serie?.parametroId;
    final nombres = <int, String>{
      for (final p in r.parametros) p.parametroId: p.nombre,
      for (final s in _series) s.parametroId: s.parametro,
    };
    Widget grafica() {
      if (_cargandoTendencia) {
        return const Center(child: CircularProgressIndicator());
      }
      if (serie == null || serie.puntos.isEmpty) {
        final nombre = nombres[elegido];
        return VacioPanel(
          icono: Icons.show_chart_rounded,
          texto: nombre == null
              ? 'Sin lecturas en este período.'
              : 'Sin lecturas de $nombre en este período.',
        );
      }
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(
            child: LineaTendencia(serie: serie, desde: _desde, hasta: _hasta),
          ),
          const SizedBox(height: 8),
          LeyendaTendencia(
            parametro: serie.parametro,
            conRango:
                serie.puntos.last.minimo != null ||
                serie.puntos.last.maximo != null,
          ),
        ],
      );
    }

    return TarjetaPanel(
      titulo: 'Tendencia histórica',
      alto: alto,
      acciones: [
        if (nombres.length > 1 && elegido != null)
          MenuPanel<int>(
            ayuda: 'Parámetro',
            valor: elegido,
            opciones: [for (final e in nombres.entries) (e.key, e.value)],
            onCambio: (v) => setState(() => _parametroId = v),
          ),
        MenuPanel<int>(
          ayuda: 'Período',
          icono: Icons.calendar_today_outlined,
          valor: _dias,
          opciones: periodosPiscinas,
          onCambio: _cambiarDias,
        ),
      ],
      relleno: const EdgeInsets.fromLTRB(10, 14, 16, 14),
      child: alto == null ? SizedBox(height: 250, child: grafica()) : grafica(),
    );
  }

  Widget _tarjetaAlertas(ResumenPiscina r, {double? alto}) {
    final filas = <Widget>[
      for (final a in r.alertas)
        FilaAlerta.parametro(
          a,
          onTap: () => _m.ir(SeccionPiscinas.alertas, soloEsta: true),
        ),
      for (final q in r.quimicosBajos)
        FilaAlerta.quimico(q, onTap: () => _m.ir(SeccionPiscinas.inventario)),
    ];
    final visibles = filas.take(alto == null ? 5 : 4).toList();
    final lista = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < visibles.length; i++) ...[
          if (i > 0) Divider(height: 1, color: Colors.grey.shade200),
          visibles[i],
        ],
      ],
    );
    return TarjetaPanel(
      titulo: 'Alertas activas',
      contador: r.totalAlertas,
      alto: alto,
      relleno: const EdgeInsets.only(top: 6),
      pie: InkWell(
        onTap: () => _m.ir(SeccionPiscinas.alertas, soloEsta: true),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 13),
          child: Text(
            filas.length > visibles.length
                ? 'Ver las ${filas.length} alertas'
                : 'Ver todas las alertas',
            textAlign: TextAlign.center,
            style: const TextStyle(
              fontWeight: FontWeight.w700,
              color: AppTheme.primary,
            ),
          ),
        ),
      ),
      child: filas.isEmpty
          ? const VacioPanel(
              icono: Icons.check_circle_outline,
              texto: 'Nada por atender en esta piscina.',
            )
          : alto == null
          ? lista
          // Altura fija: si una fila crece, se recorta en vez de desbordar.
          : SingleChildScrollView(
              physics: const NeverScrollableScrollPhysics(),
              child: lista,
            ),
    );
  }

  // ------------------------------------------------------ últimas mediciones

  Widget _ultimas(ResumenPiscina r) {
    return TarjetaPanel(
      titulo: 'Últimas mediciones',
      acciones: [
        TextButton(
          onPressed: () => _m.ir(SeccionPiscinas.mediciones),
          child: const Text('Ver todas'),
        ),
      ],
      relleno: const EdgeInsets.only(top: 10),
      child: r.mediciones.isEmpty
          ? const VacioPanel(
              icono: Icons.assignment_outlined,
              texto: 'Todavía no hay mediciones de esta piscina.',
            )
          : TablaMediciones(
              mediciones: r.mediciones,
              columnas: columnasDe(r.parametros, r.mediciones),
              onVer: _verMedicion,
              onCorregir: _m.puedeCorregir ? _corregir : null,
            ),
    );
  }
}

/// Conjunto, piscina, cuándo se midió y la ilustración.
class _Encabezado extends StatelessWidget {
  const _Encabezado({
    required this.modulo,
    required this.resumen,
    required this.onFicha,
  });

  final ModuloPiscinas modulo;
  final ResumenPiscina resumen;
  final VoidCallback onFicha;

  @override
  Widget build(BuildContext context) {
    final r = resumen;
    final hoy = modulo.piscina!;
    final variosConjuntos = modulo.conjuntosConPiscina.length > 1;
    final variasPiscinas = modulo.piscinasDe(hoy.conjuntoId).length > 1;
    final semaforo = r.semaforo == 'SIN_DATOS'
        ? AppTheme.textMuted
        : colorSemaforo(r.semaforo);

    Widget selector(String texto, TextStyle estilo, VoidCallback? onTap) =>
        Semantics(
          button: onTap != null,
          child: Material(
            type: MaterialType.transparency,
            child: InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: onTap,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Flexible(child: Text(texto, style: estilo)),
                    if (onTap != null) ...[
                      const SizedBox(width: 4),
                      Icon(Icons.expand_more, size: estilo.fontSize! * 1.05),
                    ],
                  ],
                ),
              ),
            ),
          ),
        );

    final datos = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        selector(
          r.conjuntoNombre,
          const TextStyle(
            fontSize: 14.5,
            fontWeight: FontWeight.w600,
            color: AppTheme.textMuted,
          ),
          variosConjuntos ? () => modulo.elegirConjunto(context) : null,
        ),
        selector(
          r.nombre,
          const TextStyle(
            fontSize: 27,
            height: 1.15,
            letterSpacing: -0.6,
            fontWeight: FontWeight.w800,
            color: AppTheme.text,
          ),
          variasPiscinas ? () => modulo.elegirPiscina(context) : null,
        ),
        const SizedBox(height: 4),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              const Padding(
                padding: EdgeInsets.only(top: 1),
                child: Icon(
                  Icons.schedule,
                  size: 16,
                  color: AppTheme.textMuted,
                ),
              ),
              const SizedBox(width: 6),
              Flexible(
                child: Text(
                  r.ultimaFecha == null
                      ? 'Aún no tiene mediciones'
                      : 'Última medición ${momentoVisible(r.ultimaFecha!)}'
                            '${r.ultimaMedidaPor == null ? '' : ' · ${r.ultimaMedidaPor}'}',
                  style: const TextStyle(
                    fontSize: 13.5,
                    color: AppTheme.textMuted,
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: Wrap(
            spacing: 8,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              _pildora(switch (r.semaforo) {
                'ROJO' => 'Estado crítico',
                'AMARILLO' => 'Requiere atención',
                'VERDE' => 'Agua en rango',
                'GRIS' => 'Sin evaluar',
                _ => 'Sin mediciones',
              }, semaforo),
              if (r.estadoOperativo != 'HABILITADA')
                _pildora(etiquetaEstado(r.estadoOperativo), AppTheme.red),
              if (hoy.tomasPrevistas > 0)
                _pildora(
                  'Tomas de hoy: ${hoy.tomasHechas} de ${hoy.tomasPrevistas}',
                  hoy.tomasPendientes == 0 ? AppTheme.green : ambarPiscinas,
                ),
              TextButton.icon(
                onPressed: onFicha,
                style: TextButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                ),
                icon: const Icon(Icons.description_outlined, size: 17),
                label: const Text('Ficha de la piscina'),
              ),
            ],
          ),
        ),
      ],
    );

    return Container(
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: const Color(0xFFD5E6DA)),
        gradient: const LinearGradient(
          colors: [Color(0xFFEAF4EC), Color(0xFFE0F0E6)],
        ),
      ),
      child: LayoutBuilder(
        builder: (context, c) {
          if (c.maxWidth < 720) {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const SizedBox(height: 88, child: IlustracionPiscina()),
                Padding(
                  padding: const EdgeInsets.fromLTRB(8, 10, 8, 12),
                  child: datos,
                ),
              ],
            );
          }
          final ancho = c.maxWidth * 0.46;
          return Stack(
            children: [
              Positioned(
                right: 0,
                top: 0,
                bottom: 0,
                width: ancho,
                // Se funde con la tarjeta hacia la izquierda.
                child: ShaderMask(
                  blendMode: BlendMode.dstIn,
                  shaderCallback: (r) => const LinearGradient(
                    stops: [0, 0.32],
                    colors: [Color(0x00000000), Color(0xFF000000)],
                  ).createShader(r),
                  child: const IlustracionPiscina(),
                ),
              ),
              Padding(
                padding: EdgeInsets.fromLTRB(14, 16, ancho * 0.86, 16),
                child: datos,
              ),
            ],
          );
        },
      ),
    );
  }

  static Widget _pildora(String texto, Color color) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
    decoration: BoxDecoration(
      color: Colors.white.withValues(alpha: 0.85),
      borderRadius: BorderRadius.circular(99),
      border: Border.all(color: color.withValues(alpha: 0.45)),
    ),
    child: Text(
      texto,
      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: color),
    ),
  );
}

class _HojaRangos extends StatelessWidget {
  const _HojaRangos({required this.resumen, required this.puedeConfigurar});

  final ResumenPiscina resumen;
  final bool puedeConfigurar;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 20, 20, 24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Rangos de ${resumen.nombre}',
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
          ),
          const Text(
            'Con estos rangos se evalúa cada medición. Los define la empresa.',
            style: TextStyle(color: AppTheme.textMuted),
          ),
          const SizedBox(height: 12),
          for (final p in resumen.parametros)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 7),
              child: Row(
                children: [
                  IconoPanel(
                    aspectoParametro(p.nombre).icono,
                    color: aspectoParametro(p.nombre).color,
                    lado: 32,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      p.nombre,
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      '${rangoVisible(p.minimo, p.maximo, prefijo: '')}${p.unidad.isEmpty || p.sinRango ? '' : ' ${p.unidad}'}',
                      textAlign: TextAlign.end,
                      style: TextStyle(
                        color: p.sinRango ? ambarPiscinas : null,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          const SizedBox(height: 12),
          if (puedeConfigurar)
            FilledButton.icon(
              onPressed: () => Navigator.pop(context, true),
              icon: const Icon(Icons.tune),
              label: const Text('Cambiar rangos'),
            )
          else
            const Text(
              'Para cambiarlos, pídeselo a quien configura el módulo.',
              style: TextStyle(color: AppTheme.textMuted),
            ),
        ],
      ),
    );
  }
}
