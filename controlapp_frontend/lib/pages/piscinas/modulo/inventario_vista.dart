import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/inventario_page.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/modulo_piscinas.dart';
import 'package:flutter_application_1/service/app_constants.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';
import 'package:flutter_application_1/widgets/piscinas/ingreso_quimico.dart';
import 'package:flutter_application_1/widgets/piscinas/panel_piscina.dart';

/// Químicos de piscina en el inventario del conjunto: cuánto queda, cuánto
/// está reservado para una corrección y qué falta pedir. Es el mismo
/// inventario del conjunto: lo que entra aquí queda en su kárdex y lo que
/// gasta un cierre se descuenta de aquí.
class InventarioVista extends StatefulWidget {
  const InventarioVista({super.key, required this.modulo});

  final ModuloPiscinas modulo;

  @override
  State<InventarioVista> createState() => _InventarioVistaState();
}

class _InventarioVistaState extends State<InventarioVista> {
  ModuloPiscinas get _m => widget.modulo;

  List<Map<String, dynamic>> _productos = const [];
  List<Map<String, dynamic>> _necesidades = const [];
  Map<int, QuimicoBajo> _bajos = const {};
  bool _cargando = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  @override
  void didUpdateWidget(covariant InventarioVista old) {
    super.didUpdateWidget(old);
    if (old.modulo.piscina?.conjuntoId != _m.piscina?.conjuntoId) _cargar();
  }

  Future<void> _cargar() async {
    final p = _m.piscina!;
    bool vigente() => mounted && p.conjuntoId == _m.piscina?.conjuntoId;
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final r = await Future.wait([
        _m.api.productos(),
        _m.api.necesidadesQuimicos(),
        _m.api.resumen(p.id),
      ]);
      if (!vigente()) return;
      setState(() {
        // La lista del catálogo trae también los desactivados.
        _productos = (r[0] as List<Map<String, dynamic>>)
            .where((x) => x['activo'] != false)
            .toList();
        _necesidades = (r[1] as List<Map<String, dynamic>>)
            .where((n) => n['conjuntoId'] == p.conjuntoId)
            .toList();
        _bajos = {
          for (final q in (r[2] as ResumenPiscina).quimicosBajos) q.insumoId: q,
        };
      });
    } catch (e) {
      if (vigente()) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (vigente()) setState(() => _cargando = false);
    }
  }

  /// También los conteos del menú: lo que entra puede quitar una alerta.
  Future<void> _refrescar() async {
    await Future.wait([_cargar(), _m.recargar()]);
  }

  static num _n(Object? v) => v is num ? v : num.tryParse('${v ?? ''}') ?? 0;

  /// Existencias con dos decimales: los gramos de una dosis no hacen falta
  /// para saber cuánto queda. Lo muy pequeño se muestra completo.
  static String _cantidad(Object? v) {
    final n = _n(v);
    return numeroVisible(n.abs() < 0.01 ? n : num.parse(n.toStringAsFixed(2)));
  }

  Map<String, dynamic>? _existencia(Map<String, dynamic> producto) {
    for (final e in listaMapas(producto['existencias'])) {
      if (e['conjuntoId'] == _m.piscina!.conjuntoId) return e;
    }
    return null;
  }

  Future<void> _ingresar(Map<String, dynamic> p) async {
    final listo = await ingresarQuimico(
      context,
      insumoId: (p['insumoId'] as num).toInt(),
      producto: '${p['nombre']}',
      unidad: '${p['unidadInventario'] ?? ''}',
      conjuntos: _m.conjuntos,
      conjuntoId: _m.piscina!.conjuntoId,
    );
    if (listo && mounted) await _refrescar();
  }

  Future<void> _pedir(Map<String, dynamic> n) async {
    final unidad = '${n['unidad'] ?? ''}';
    final ok = await confirmar(
      context,
      titulo: 'Pedir ${n['producto']}',
      mensaje:
          'Se crea una solicitud de ${numeroVisible(n['faltante'])} $unidad para ${n['conjunto']}. Queda pendiente de aprobación: todavía no es una compra.',
      accion: 'Crear solicitud',
    );
    if (!ok || !mounted) return;
    await ejecutarAccion(
      context,
      () => _m.api.generarSolicitudQuimicos('${n['conjuntoId']}', [
        {'insumoId': n['insumoId'], 'cantidad': _n(n['faltante'])},
      ]),
      exito: 'Solicitud creada. Queda pendiente de aprobación.',
    );
  }

  Future<void> _inventarioCompleto() async {
    await _m.abrir<void>(
      context,
      InventarioPage(
        nit: _m.piscina!.conjuntoId,
        empresaId: AppConstants.empresaNit,
        soloInsumos: true,
      ),
    );
    if (mounted) await _refrescar();
  }

  @override
  Widget build(BuildContext context) {
    final faltantes = _necesidades.where((n) => _n(n['faltante']) > 0).toList();
    return CuerpoSeccion(
      onRefrescar: _refrescar,
      hijos: [
        SelectorPiscina(
          modulo: _m,
          soloConjunto: true,
          acciones: [
            if (_m.puede('inventario.ver'))
              BotonPanel(
                texto: 'Inventario completo',
                icono: Icons.inventory_2_outlined,
                onTap: _inventarioCompleto,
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
        else ...[
          if (faltantes.isNotEmpty) ...[
            _tarjetaFaltantes(faltantes),
            const SizedBox(height: 16),
          ],
          if (_productos.isEmpty)
            TarjetaVacia(
              icono: Icons.science_outlined,
              titulo: 'Todavía no hay químicos de piscina',
              texto:
                  'Crea el producto con los datos de su ficha técnica; después podrás ingresarlo al inventario del conjunto.',
              accion: _m.puede('piscinas.configurar') ? 'Crear químico' : null,
              onAccion: () => _m.ir(SeccionPiscinas.configuracion),
            )
          else
            LayoutBuilder(
              builder: (context, c) {
                final columnas = c.maxWidth >= 900
                    ? 3
                    : c.maxWidth >= 560
                    ? 2
                    : 1;
                final ancho = (c.maxWidth - (columnas - 1) * 14) / columnas;
                return Wrap(
                  spacing: 14,
                  runSpacing: 14,
                  children: [
                    for (final p in _productos)
                      SizedBox(width: ancho, child: _tarjetaQuimico(p)),
                  ],
                );
              },
            ),
        ],
      ],
    );
  }

  Widget _tarjetaQuimico(Map<String, dynamic> p) {
    final unidad = '${p['unidadInventario'] ?? ''}'.trim();
    final e = _existencia(p);
    final disponible = _n(e?['disponible']);
    final reservado = _n(e?['reservado']);
    final bajo = _bajos[(p['insumoId'] as num?)?.toInt()];
    final (String texto, Color color) = e == null || disponible <= 0
        ? ('Sin existencias', AppTheme.red)
        : bajo != null
        ? ('Quedan pocas', ambarPiscinas)
        : ('Disponible', AppTheme.green);
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: color == AppTheme.green
              ? Colors.grey.shade300
              : color.withValues(alpha: 0.45),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              IconoPanel(Icons.science_outlined, color: color),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  '${p['nombre']}',
                  style: const TextStyle(
                    fontWeight: FontWeight.w800,
                    fontSize: 15,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Text(
            '${_cantidad(disponible)} $unidad'.trim(),
            style: TextStyle(
              fontSize: 22,
              fontWeight: FontWeight.w800,
              color: color == AppTheme.green ? AppTheme.text : color,
            ),
          ),
          Text(
            [
              if (reservado > 0)
                'libres · ${_cantidad(reservado)} $unidad reservados'
              else
                'en el conjunto',
              if (bajo != null) 'mínimo ${numeroVisible(bajo.minimo)}',
            ].join(' · '),
            style: const TextStyle(fontSize: 12.5, color: AppTheme.textMuted),
          ),
          const SizedBox(height: 10),
          Align(
            alignment: Alignment.centerLeft,
            child: PildoraToma(texto: texto, color: color),
          ),
          if (_m.puede('inventario.gestionar')) ...[
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerLeft,
              child: BotonPanel(
                texto: 'Ingresar',
                icono: Icons.move_to_inbox_outlined,
                onTap: () => _ingresar(p),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _tarjetaFaltantes(List<Map<String, dynamic>> faltantes) {
    return TarjetaPanel(
      titulo: 'Falta para las correcciones autorizadas',
      contador: faltantes.length,
      relleno: const EdgeInsets.fromLTRB(16, 8, 10, 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final n in faltantes)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${n['producto']}',
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                        Text(
                          'Reservado ${_cantidad(n['cantidadAutorizadaPendiente'])} ${n['unidad']} · hay ${_cantidad(n['existencias'])}'
                          '${n['costoFaltante'] == null ? '' : ' · costo estimado ${formatoPesos(n['costoFaltante'])}'}',
                          style: const TextStyle(
                            fontSize: 12.5,
                            color: AppTheme.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  if (_m.puede('piscinas.gestionar'))
                    BotonPanel(
                      texto:
                          'Pedir ${numeroVisible(n['faltante'])} ${n['unidad']}',
                      onTap: () => _pedir(n),
                    )
                  else
                    Text(
                      'Faltan ${numeroVisible(n['faltante'])} ${n['unidad']}',
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
