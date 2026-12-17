import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';

import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/corregir_medicion_page.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/modulo_piscinas.dart';
import 'package:flutter_application_1/pages/piscinas/registrar_medicion_page.dart';
import 'package:flutter_application_1/pages/piscinas/tomas_pendientes_page.dart';
import 'package:flutter_application_1/pdf/pdf_actions.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/evidencia_gallery.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/panel_piscina.dart';

enum _AccionMedicion { corregir, anular }

/// Detalle de una medición con lo que se puede hacer con ella. Devuelve true
/// si cambió algo (se corrigió o se anuló).
Future<bool> atenderMedicion(
  BuildContext context,
  ModuloPiscinas modulo,
  MedicionVista medicion,
  String piscinaNombre,
) async {
  final accion = await showModalBottomSheet<_AccionMedicion>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (_) => HojaMedicion(
      medicion: medicion,
      puedeCorregir:
          modulo.puedeCorregir && medicion.corregible(DateTime.now()),
      puedeAnular: modulo.puedeCorregir && !medicion.anulada,
    ),
  );
  if (accion == null || !context.mounted) return false;
  if (accion == _AccionMedicion.corregir) {
    return corregirMedicion(context, modulo, medicion, piscinaNombre);
  }
  final motivo = await pedirTexto(
    context,
    titulo: 'Anular medición',
    etiqueta: 'Motivo',
    ayuda: 'No se borra: queda anulada con su motivo y deja de contar.',
    confirmar: 'Anular medición',
  );
  if (motivo == null || !context.mounted) return false;
  final listo = await ejecutarAccion(context, () async {
    await modulo.api.anularMedicion(medicion.id, motivo);
    return true;
  }, exito: 'Medición anulada.');
  return listo == true;
}

Future<bool> corregirMedicion(
  BuildContext context,
  ModuloPiscinas modulo,
  MedicionVista medicion,
  String piscinaNombre,
) async =>
    await modulo.abrir<bool>(
      context,
      CorregirMedicionPage(
        medicion: medicion,
        piscinaNombre: piscinaNombre,
        api: modulo.api,
      ),
    ) ==
    true;

/// Una medición completa: valores con su rango, bitácora, fotos y notas.
class HojaMedicion extends StatelessWidget {
  const HojaMedicion({
    super.key,
    required this.medicion,
    required this.puedeCorregir,
    required this.puedeAnular,
  });

  final MedicionVista medicion;
  final bool puedeCorregir;
  final bool puedeAnular;

  @override
  Widget build(BuildContext context) {
    final m = medicion;
    final o = m.operacion ?? const <String, dynamic>{};
    String? con(String clave, String unidad) =>
        o[clave] == null ? null : '${numeroVisible(o[clave])} $unidad'.trim();
    String? siNo(String clave) =>
        o[clave] == null ? null : (o[clave] == true ? 'Sí' : 'No');
    final retrolavado = siNo('retrolavado');
    final bitacora = <(String, String?)>[
      ('Bañistas', con('banistas', '')),
      (
        'Retrolavado',
        o['retrolavadoMin'] == null
            ? retrolavado
            : '${retrolavado ?? 'Sí'}, ${con('retrolavadoMin', 'min')}',
      ),
      ('Horas de bomba', con('horasBomba', 'h')),
      ('Agua de reposición', con('aguaReposicionM3', 'm³')),
      ('Presión del filtro', con('presionFiltro', 'psi')),
      ('Fondo visible', siNo('fondoVisible')),
      ('Averías', o['averias'] as String?),
      ('Mantenimientos', o['mantenimientos'] as String?),
    ];
    final hayBitacora = bitacora.any((b) => (b.$2 ?? '').isNotEmpty);
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(20, 20, 20, 24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Medición del ${formatoFecha(m.fechaHora, conHora: true)}',
                      style: const TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    Text(
                      [
                        if (m.medidaPor != null) 'Midió ${m.medidaPor}',
                        if (m.tareaId != null) 'actividad #${m.tareaId}',
                        if (m.sinConexion) 'enviada sin señal',
                      ].join(' · '),
                      style: const TextStyle(color: AppTheme.textMuted),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              EstadoMedicion(m),
            ],
          ),
          if (m.anulada) ...[
            const SizedBox(height: 10),
            AvisoPanel(
              icono: Icons.block,
              texto:
                  'Anulada${m.anuladaMotivo == null ? '.' : ': ${m.anuladaMotivo}'}',
            ),
          ],
          if (m.tardia) ...[
            const SizedBox(height: 10),
            AvisoPanel(
              icono: Icons.history,
              texto:
                  'Registrada después${m.motivoTardia == null ? '.' : ': ${m.motivoTardia}'}',
            ),
          ],
          const SizedBox(height: 12),
          for (final r in m.resultados)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Row(
                children: [
                  IconoPanel(
                    aspectoParametro(r.parametro).icono,
                    color: r.fuera
                        ? colorSemaforo(r.semaforo)
                        : aspectoParametro(r.parametro).color,
                    lado: 32,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          r.parametro,
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                        Text(
                          r.motivo ?? rangoVisible(r.minimo, r.maximo),
                          style: const TextStyle(
                            fontSize: 12.5,
                            color: AppTheme.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 10),
                  Text(
                    r.medido ? '${r.texto} ${r.unidad}'.trim() : r.texto,
                    style: TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: r.medido ? 16 : 13,
                      color: r.fuera ? colorSemaforo(r.semaforo) : null,
                    ),
                  ),
                ],
              ),
            ),
          if (hayBitacora) ...[
            const Divider(height: 26),
            const Text(
              'Bitácora del día',
              style: TextStyle(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 6),
            DatosLista(bitacora),
          ],
          if ((m.observaciones ?? '').isNotEmpty) ...[
            const Divider(height: 26),
            const Text(
              'Observaciones',
              style: TextStyle(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 4),
            Text(m.observaciones!),
          ],
          if (m.evidencias.isNotEmpty) ...[
            const Divider(height: 26),
            const Text('Fotos', style: TextStyle(fontWeight: FontWeight.w800)),
            const SizedBox(height: 8),
            EvidenciaGallery(evidencias: m.evidencias),
          ],
          if (puedeCorregir || puedeAnular) ...[
            const SizedBox(height: 18),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                if (puedeCorregir)
                  FilledButton.icon(
                    onPressed: () =>
                        Navigator.pop(context, _AccionMedicion.corregir),
                    icon: const Icon(Icons.edit_outlined),
                    label: const Text('Corregir medición'),
                  ),
                if (puedeAnular)
                  OutlinedButton(
                    onPressed: () =>
                        Navigator.pop(context, _AccionMedicion.anular),
                    child: const Text('Anular'),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

enum _Filtro { todas, fuera, anuladas }

/// Todas las mediciones de la piscina en un período, para revisarlas,
/// corregirlas, registrar las que faltan y bajar el libro.
class MedicionesVista extends StatefulWidget {
  const MedicionesVista({super.key, required this.modulo});

  final ModuloPiscinas modulo;

  @override
  State<MedicionesVista> createState() => _MedicionesVistaState();
}

class _MedicionesVistaState extends State<MedicionesVista> {
  static const _porPagina = 30;

  ModuloPiscinas get _m => widget.modulo;

  List<MedicionVista> _lista = const [];
  List<ParametroPanel> _parametros = const [];
  int _pendientes = 0;
  int _dias = 30;
  int _visibles = _porPagina;
  _Filtro _filtro = _Filtro.todas;
  bool _cargando = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  @override
  void didUpdateWidget(covariant MedicionesVista old) {
    super.didUpdateWidget(old);
    if (old.modulo.piscina?.id != _m.piscina?.id) {
      _lista = const [];
      _cargar();
    }
  }

  Future<void> _cargar() async {
    final id = _m.piscina!.id;
    setState(() {
      _cargando = true;
      _error = null;
      _visibles = _porPagina;
    });
    try {
      final ahora = DateTime.now();
      final r = await Future.wait([
        _m.api.mediciones(
          id,
          desde: DateTime(ahora.year, ahora.month, ahora.day - (_dias - 1)),
        ),
        _m.api.resumen(id),
        _m.api
            .tomasPendientes(piscinaId: id)
            .catchError((_) => <String, dynamic>{}),
      ]);
      if (!mounted || id != _m.piscina?.id) return;
      setState(() {
        _lista = (r[0] as List<Map<String, dynamic>>)
            .map(MedicionVista.fromJson)
            .toList();
        _parametros = (r[1] as ResumenPiscina).parametros;
        _pendientes =
            ((r[2] as Map<String, dynamic>)['total'] as num?)?.toInt() ?? 0;
      });
    } catch (e) {
      if (mounted && id == _m.piscina?.id) {
        setState(() => _error = AppError.messageOf(e));
      }
    } finally {
      if (mounted && id == _m.piscina?.id) setState(() => _cargando = false);
    }
  }

  Future<void> _refrescar() async {
    await Future.wait([_cargar(), _m.recargar()]);
  }

  Future<void> _abrir(Widget pagina) async {
    await _m.abrir<void>(context, pagina);
    if (mounted) await _refrescar();
  }

  Future<void> _libro(String formato) async {
    final p = _m.piscina!;
    final ahora = DateTime.now();
    final mes = '${ahora.year}-${ahora.month.toString().padLeft(2, '0')}';
    final bytes = await ejecutarAccion<Uint8List>(
      context,
      () => _m.api.libro(p.id, mes: mes, formato: formato),
    );
    if (bytes == null) return;
    final nombre = 'libro_${p.nombre}_$mes.$formato'.replaceAll(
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

  @override
  Widget build(BuildContext context) {
    final p = _m.piscina!;
    final vigentes = _lista.where((m) => !m.anulada).toList();
    final fuera = vigentes.where((m) => m.fuera).toList();
    final anuladas = _lista.where((m) => m.anulada).toList();
    final filtradas = switch (_filtro) {
      _Filtro.todas => vigentes,
      _Filtro.fuera => fuera,
      _Filtro.anuladas => anuladas,
    };
    final visibles = filtradas.take(_visibles).toList();
    return CuerpoSeccion(
      onRefrescar: _refrescar,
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
            if (_m.puede('piscinas.informes'))
              PopupMenuButton<String>(
                tooltip: 'Descargar el libro del mes',
                onSelected: _libro,
                position: PopupMenuPosition.under,
                itemBuilder: (_) => const [
                  PopupMenuItem(
                    value: 'xlsx',
                    child: Text('Libro del mes en Excel'),
                  ),
                  PopupMenuItem(
                    value: 'pdf',
                    child: Text('Libro del mes en PDF'),
                  ),
                ],
                child: Container(
                  constraints: const BoxConstraints(minHeight: 40),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 8,
                  ),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: Colors.grey.shade300),
                  ),
                  child: const Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.download_outlined, size: 18),
                      SizedBox(width: 6),
                      Text(
                        'Descargar',
                        style: TextStyle(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            if (_m.puede('piscinas.medir'))
              BotonPanel(
                texto: 'Nueva medición',
                icono: Icons.add,
                principal: true,
                onTap: () => _abrir(
                  RegistrarMedicionPage(piscinaId: p.id, nombre: p.nombre),
                ),
              ),
          ],
        ),
        if (p.tomasPrevistas > 0) ...[
          const SizedBox(height: 14),
          AvisoPanel(
            icono: p.tomasPendientes == 0
                ? Icons.check_circle_outline
                : Icons.pending_actions,
            color: p.tomasPendientes == 0 ? AppTheme.green : null,
            texto:
                'Control de hoy: ${p.tomasHechas} de ${cuantos(p.tomasPrevistas, 'toma prevista', 'tomas previstas')}.',
          ),
        ],
        if (_pendientes > 0) ...[
          const SizedBox(height: 10),
          AvisoPanel(
            icono: Icons.history_toggle_off,
            texto: _pendientes == 1
                ? 'Hay 1 toma sin registrar en los últimos 45 días.'
                : 'Hay $_pendientes tomas sin registrar en los últimos 45 días.',
            accion: 'Completar',
            onTap: () =>
                _abrir(TomasPendientesPage(piscinaId: p.id, titulo: p.nombre)),
          ),
        ],
        const SizedBox(height: 16),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final (f, texto) in [
              (_Filtro.todas, 'Todas (${vigentes.length})'),
              (_Filtro.fuera, 'Fuera de rango (${fuera.length})'),
              (_Filtro.anuladas, 'Anuladas (${anuladas.length})'),
            ])
              ChoiceChip(
                label: Text(texto),
                selected: _filtro == f,
                onSelected: (_) => setState(() {
                  _filtro = f;
                  _visibles = _porPagina;
                }),
              ),
          ],
        ),
        const SizedBox(height: 12),
        if (_cargando && _lista.isEmpty)
          const Padding(
            padding: EdgeInsets.all(40),
            child: Center(child: CircularProgressIndicator()),
          )
        else if (_error != null)
          CargaModulo(
            cargando: false,
            error: _error,
            onReintentar: _cargar,
            child: const SizedBox.shrink(),
          )
        else if (filtradas.isEmpty)
          TarjetaVacia(
            icono: Icons.assignment_outlined,
            titulo: switch (_filtro) {
              _Filtro.todas => 'Sin mediciones en este período',
              _Filtro.fuera => 'Nada fuera de rango en este período',
              _Filtro.anuladas => 'Sin mediciones anuladas en este período',
            },
            texto: 'Prueba con un período más largo.',
          )
        else
          TarjetaPanel(
            titulo: cuantos(filtradas.length, 'medición', 'mediciones'),
            relleno: const EdgeInsets.only(top: 10),
            pie: visibles.length < filtradas.length
                ? TextButton(
                    onPressed: () => setState(() => _visibles += _porPagina),
                    child: Text(
                      'Mostrar más (faltan ${filtradas.length - visibles.length})',
                    ),
                  )
                : null,
            child: TablaMediciones(
              mediciones: visibles,
              columnas: columnasDe(_parametros, visibles),
              onVer: (m) async {
                if (await atenderMedicion(context, _m, m, p.nombre)) {
                  await _refrescar();
                }
              },
              onCorregir: _m.puedeCorregir && _filtro != _Filtro.anuladas
                  ? (m) async {
                      if (await corregirMedicion(context, _m, m, p.nombre)) {
                        await _refrescar();
                      }
                    }
                  : null,
            ),
          ),
      ],
    );
  }
}
