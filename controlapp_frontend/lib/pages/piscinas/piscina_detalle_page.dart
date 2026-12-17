import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/nueva_piscina_page.dart'
    show frecuenciasToma, textoFrecuencia;
import 'package:flutter_application_1/pages/piscinas/piscina_form_page.dart';
import 'package:flutter_application_1/pages/piscinas/piscinas_reportes_page.dart';
import 'package:flutter_application_1/pages/piscinas/registrar_medicion_page.dart';
import 'package:flutter_application_1/pages/piscinas/tomas_pendientes_page.dart';
import 'package:flutter_application_1/pdf/pdf_actions.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';
import 'package:flutter_application_1/widgets/piscinas/selector_lugar_piscina.dart';
import 'package:flutter_application_1/widgets/piscinas/panel_piscina.dart';

/// Detalle de una piscina: ficha, volumen, seguridad, estado operativo,
/// parámetros, mediciones, laboratorio, preventivo e informes.
class PiscinaDetallePage extends StatefulWidget {
  const PiscinaDetallePage({super.key, required this.piscinaId});

  final int piscinaId;

  @override
  State<PiscinaDetallePage> createState() => _PiscinaDetallePageState();
}

class _PiscinaDetallePageState extends State<PiscinaDetallePage> {
  final PiscinasApi _api = PiscinasApi();
  PiscinaFicha? _ficha;
  List<Map<String, dynamic>> _mediciones = const [];
  int _tomasPendientes = 0;
  bool _cargando = true;
  String? _error;

  bool _can(String p) => PermissionService.instance.can(p);
  int get _id => widget.piscinaId;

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
      final ficha = await _api.obtener(_id);
      final mediciones = await _api.mediciones(_id);
      final pendientes = _can('piscinas.medir')
          ? await _api
                .tomasPendientes(piscinaId: _id)
                .catchError((_) => <String, dynamic>{})
          : const <String, dynamic>{};
      if (!mounted) return;
      setState(() {
        _ficha = ficha;
        _mediciones = mediciones;
        _tomasPendientes = (pendientes['total'] as num?)?.toInt() ?? 0;
      });
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _accion(Future<void> Function() accion, String exito) async {
    await ejecutarAccion(context, accion, exito: exito);
    if (mounted) _cargar();
  }

  @override
  Widget build(BuildContext context) {
    final f = _ficha;
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        foregroundColor: Colors.white,
        title: Text(f?.nombre ?? 'Piscina'),
        actions: [
          if (f != null && _can('piscinas.gestionar'))
            IconButton(
              tooltip: 'Editar ficha',
              icon: const Icon(Icons.edit_outlined),
              onPressed: () async {
                final ok = await Navigator.push<bool>(
                  context,
                  MaterialPageRoute(builder: (_) => PiscinaFormPage(ficha: f)),
                );
                if (ok == true) _cargar();
              },
            ),
          if (f != null)
            IconButton(
              tooltip: 'Reportes: tendencia, cumplimiento, libro y cartel',
              icon: const Icon(Icons.insights_outlined),
              onPressed: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => PiscinasReportesPage(
                    conjuntoId: f.conjuntoId,
                    piscinaId: f.id,
                  ),
                ),
              ),
            ),
          if (f != null && _can('piscinas.informes'))
            PopupMenuButton<String>(
              tooltip: 'Informes',
              icon: const Icon(Icons.picture_as_pdf_outlined),
              onSelected: _informe,
              itemBuilder: (_) => const [
                PopupMenuItem(
                  value: 'PISCINA',
                  child: Text('Informe del mes de esta piscina'),
                ),
                PopupMenuItem(
                  value: 'CLIENTE',
                  child: Text('Informe del mes del cliente'),
                ),
              ],
            ),
        ],
      ),
      floatingActionButton: f != null && f.activo && _can('piscinas.medir')
          ? FloatingActionButton.extended(
              onPressed: () async {
                await Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) =>
                        RegistrarMedicionPage(piscinaId: _id, nombre: f.nombre),
                  ),
                );
                _cargar();
              },
              icon: const Icon(Icons.science_outlined),
              label: const Text('Medir'),
            )
          : null,
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: f == null ? const SizedBox.shrink() : _contenido(f),
      ),
    );
  }

  Future<void> _informe(String alcance) async {
    final f = _ficha!;
    final ahora = DateTime.now();
    final bytes = await ejecutarAccion(
      context,
      () => _api.informe(
        alcance: alcance,
        anio: ahora.year,
        mes: ahora.month,
        piscinaId: alcance == 'PISCINA' ? f.id : null,
        conjuntoId: alcance == 'CLIENTE' ? f.conjuntoId : null,
      ),
    );
    if (bytes != null) {
      await openOrDownloadPdf(
        bytes,
        'informe_${alcance.toLowerCase()}_${f.nombre}_${ahora.year}_${ahora.month}.pdf',
      );
    }
  }

  Widget _contenido(PiscinaFicha f) {
    final seguridad = f.seguridad;
    final colorSeguridad = switch (seguridad?.nivel) {
      'SEGURA' => 'VERDE',
      'CON_OBSERVACIONES' => 'AMARILLO',
      'NO_SEGURA' => 'ROJO',
      _ => 'GRIS',
    };
    return RefreshIndicator(
      onRefresh: _cargar,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 90),
        children: [
          _tarjeta(
            Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          '${f.conjuntoNombre} · ${etiquetaEstado(f.tipo)}',
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                      ),
                      EstadoChip(
                        f.estadoOperativo,
                        color:
                            [
                              'RESTRINGIDA',
                              'CERRADA_TEMPORALMENTE',
                            ].contains(f.estadoOperativo)
                            ? Colors.red
                            : null,
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      const Text('Seguridad: '),
                      SemaforoChip(
                        colorSeguridad,
                        texto: etiquetaEstado(seguridad?.nivel),
                      ),
                    ],
                  ),
                  for (final m in seguridad?.motivos ?? const <String>[])
                    Text('• $m', style: const TextStyle(fontSize: 13)),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    children: [
                      if (_can('piscinas.restringir'))
                        OutlinedButton.icon(
                          onPressed: _cambiarEstado,
                          icon: const Icon(Icons.traffic_outlined),
                          label: const Text('Estado operativo'),
                        ),
                      if (_can('piscinas.gestionar'))
                        TextButton(
                          onPressed: () async {
                            final motivo = await pedirTexto(
                              context,
                              titulo: f.activo
                                  ? 'Desactivar piscina'
                                  : 'Reactivar piscina',
                              etiqueta: 'Motivo',
                              ayuda: 'El historial se conserva.',
                            );
                            if (motivo != null) {
                              await _accion(
                                () => _api.cambiarActivo(
                                  _id,
                                  activo: !f.activo,
                                  motivo: motivo,
                                ),
                                'Actualizado.',
                              );
                            }
                          },
                          child: Text(f.activo ? 'Desactivar' : 'Reactivar'),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          _seccionLugar(f),
          _seccionToma(f),
          _seccion('Volumen', [
            DatosLista([
              ('Método', etiquetaEstado(f.campo('metodoVolumen'))),
              (
                'Estimado',
                f.campo('volumenEstimadoM3') == null
                    ? 'No calculado'
                    : '${f.campo('volumenEstimadoM3')} m³${f.datos['volumenEsAproximado'] == true ? ' (aproximado)' : ''}',
              ),
              (
                'Confirmado',
                f.campo('volumenConfirmadoM3') == null
                    ? 'Sin confirmar: no se calculan dosis'
                    : '${f.campo('volumenConfirmadoM3')} m³ (${f.campo('volumenConfirmadoLitros')} L)',
              ),
              ('Nota', f.campo('volumenConfirmadoNota')),
            ]),
            if (_can('piscinas.gestionar'))
              OutlinedButton(
                onPressed: _confirmarVolumen,
                child: const Text('Confirmar volumen real'),
              ),
          ]),
          _seccion('Ficha técnica', [
            DatosLista([
              ('Forma', etiquetaEstado(f.forma)),
              (
                'Largo × ancho',
                f.campo('largoM') == null
                    ? null
                    : '${f.campo('largoM')} × ${f.campo('anchoM')} m',
              ),
              (
                'Diámetro',
                f.campo('diametroM') == null
                    ? null
                    : '${f.campo('diametroM')} m',
              ),
              (
                'Profundidad',
                textoProfundidad(
                  minima: f.campo('profundidadMinM'),
                  maxima: f.campo('profundidadMaxM'),
                  promedio: f.campo('profundidadPromedioM'),
                ),
              ),
              (
                'Zonas',
                f.zonas.isEmpty
                    ? null
                    : f.zonas
                          .map(
                            (z) =>
                                '${z.nombre}: ${z.areaM2 ?? '¿?'} m² × ${z.profundidadPromedioM} m',
                          )
                          .join(' · '),
              ),
              ('Revestimiento', f.campo('revestimiento')),
              ('Filtración', f.campo('sistemaFiltracion')),
              ('Bombas', f.campo('bombas')),
              ('Desinfección', f.campo('sistemaDesinfeccion')),
              ('Horario', f.campo('horarioFuncionamiento')),
              ('Supervisor', f.campo('supervisorNombre')),
              ('Trabajadores', f.operarios.map((o) => o['nombre']).join(', ')),
              ('Observaciones', f.campo('observaciones')),
            ]),
          ]),
          _seccion('Parámetros y frecuencias', [
            if (f.configuracion.isEmpty)
              const Text(
                'Sin parámetros configurados: no se puede evaluar la seguridad.',
              ),
            for (final c in f.configuracion)
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(
                  '${c.nombre}${c.obligatorio ? ' · obligatorio' : ''}${c.activo ? '' : ' (inactivo)'}',
                ),
                subtitle: Text(
                  '${textoFrecuencia(c.frecuenciaHoras)} · última: ${c.ultimaLectura == null ? '—' : '${c.ultimaLectura!['valor']} ${c.unidad} (${formatoFecha(c.ultimaLectura!['fechaHora'], conHora: true)})'}',
                ),
                trailing: c.ultimaLectura == null
                    ? null
                    : SemaforoChip('${c.ultimaLectura!['semaforo']}'),
              ),
            if (_can('piscinas.gestionar'))
              OutlinedButton(
                onPressed: _configurarParametros,
                child: const Text('Configurar parámetros'),
              ),
          ]),
          _seccion('Mediciones recientes', [
            if (_mediciones.isEmpty) const Text('Sin mediciones.'),
            for (final m in _mediciones.take(15))
              ExpansionTile(
                tilePadding: EdgeInsets.zero,
                title: Text(
                  '${formatoFecha(m['fechaHora'], conHora: true)}${m['anulada'] == true ? ' · ANULADA' : ''}',
                ),
                subtitle: Text(_resumenMedicion(m)),
                children: [
                  for (final r in listaMapas(m['resultados']))
                    ListTile(
                      dense: true,
                      title: Text('${r['parametro']}: ${resultadoVisible(r)}'),
                      subtitle: Text('${r['mensaje'] ?? ''}'),
                      trailing: SemaforoChip('${r['semaforo']}'),
                    ),
                  if (m['anulada'] != true && _can('piscinas.gestionar'))
                    TextButton(
                      onPressed: () async {
                        final motivo = await pedirTexto(
                          context,
                          titulo: 'Anular medición',
                          etiqueta: 'Motivo',
                          ayuda: 'No se borra: queda anulada con su motivo.',
                        );
                        if (motivo != null) {
                          await _accion(
                            () => _api.anularMedicion(
                              (m['id'] as num).toInt(),
                              motivo,
                            ),
                            'Medición anulada.',
                          );
                        }
                      },
                      child: const Text('Anular'),
                    ),
                ],
              ),
          ]),
          _seccion('Mantenimiento preventivo', [
            for (final p in f.preventivas.where(
              (p) => p['requiereTomaParametros'] != true,
            ))
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text('${p['descripcion']}'),
                subtitle: Text(etiquetaEstado('${p['frecuencia']}')),
              ),
            if (!f.preventivas.any((p) => p['requiereTomaParametros'] != true))
              const Text('Sin otras actividades preventivas.'),
            if (_can('piscinas.gestionar'))
              OutlinedButton(
                onPressed: _plantillaPreventivas,
                child: const Text('Agregar actividades preventivas'),
              ),
          ]),
          if (_can('piscinas.laboratorio'))
            _seccion('Laboratorio', [
              OutlinedButton.icon(
                onPressed: _registrarLaboratorio,
                icon: const Icon(Icons.biotech_outlined),
                label: const Text('Registrar resultado'),
              ),
            ]),
          _seccion('Historial', [
            OutlinedButton(
              onPressed: _historial,
              child: const Text('Ver cambios de ficha y de estado'),
            ),
          ]),
        ],
      ),
    );
  }

  // Material (no un Container decorado): las ListTile de adentro necesitan
  // pintar su tinta sobre la tarjeta.
  Widget _tarjeta(Widget hijo) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: Material(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: Colors.grey.shade300),
      ),
      clipBehavior: Clip.antiAlias,
      child: hijo,
    ),
  );

  Widget _seccionLugar(PiscinaFicha f) {
    final automatico = f.datos['lugarAutomatico'] == true;
    return _seccion('Lugar en el conjunto', [
      Row(
        children: [
          const Icon(Icons.place_outlined, color: AppTheme.primary),
          const SizedBox(width: 8),
          Expanded(child: Text(f.campo('lugar') ?? 'Sin lugar')),
        ],
      ),
      if (automatico) ...[
        const SizedBox(height: 8),
        const PildoraToma(
          texto:
              'Está en el lugar que se creaba solo. Muévela al área real de la piscina para que sus tareas queden ligadas.',
          color: Color(0xFFB7791F),
        ),
      ],
      const SizedBox(height: 4),
      const Text(
        'Las tareas que se hacen en este lugar (o en su zona) son las de esta piscina.',
        style: TextStyle(fontSize: 12, color: AppTheme.textMuted),
      ),
      if (_can('piscinas.gestionar'))
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: OutlinedButton.icon(
            onPressed: _cambiarLugar,
            icon: const Icon(Icons.edit_location_alt_outlined),
            label: const Text('Cambiar lugar'),
          ),
        ),
    ]);
  }

  Widget _seccionToma(PiscinaFicha f) {
    final tomas = f.preventivas
        .where((p) => p['requiereTomaParametros'] == true)
        .toList();
    return _seccion('Toma de parámetros', [
      if (tomas.isEmpty)
        const Text(
          'Ninguna tarea pide la toma de parámetros todavía. Crea una o marca el check "Requiere toma de parámetros" en una preventiva de este lugar.',
          style: TextStyle(color: AppTheme.textMuted),
        ),
      for (final p in tomas)
        ListTile(
          dense: true,
          contentPadding: EdgeInsets.zero,
          leading: const Icon(
            Icons.fact_check_outlined,
            color: Color(0xFF0C4A6E),
          ),
          title: Text('${p['descripcion']}'),
          subtitle: Text(
            '${etiquetaEstado('${p['frecuencia']}')}${p['elementoId'] != f.datos['elementoId'] ? ' · en la zona (cubre esta piscina)' : ''}',
          ),
        ),
      if (_can('piscinas.medir'))
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Material(
            color: _tomasPendientes > 0
                ? const Color(0xFFB7791F).withValues(alpha: 0.08)
                : AppTheme.background,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
            ),
            clipBehavior: Clip.antiAlias,
            child: ListTile(
              leading: Icon(
                Icons.pending_actions,
                color: _tomasPendientes > 0
                    ? const Color(0xFFB7791F)
                    : AppTheme.textMuted,
              ),
              title: Text(
                _tomasPendientes == 0
                    ? 'Sin tomas pendientes'
                    : cuantos(
                        _tomasPendientes,
                        'toma pendiente',
                        'tomas pendientes',
                      ),
              ),
              subtitle: const Text('Cerradas sin la toma o vencidas'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () async {
                await Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => TomasPendientesPage(
                      piscinaId: _id,
                      titulo: 'Tomas pendientes · ${f.nombre}',
                    ),
                  ),
                );
                _cargar();
              },
            ),
          ),
        ),
      if (_can('piscinas.gestionar') && tomas.isEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: FilledButton.tonalIcon(
            onPressed: _crearTareaToma,
            icon: const Icon(Icons.add_task),
            label: const Text('Crear tarea diaria de toma'),
          ),
        ),
    ]);
  }

  Future<void> _crearTareaToma() async {
    final ok = await confirmar(
      context,
      titulo: 'Crear tarea de toma de parámetros',
      mensaje:
          'Se crea una actividad preventiva diaria "Toma de parámetros" en el lugar de la piscina, con el formulario al cerrarla. Entra al cronograma con el próximo borrador del mes.',
      accion: 'Crear',
    );
    if (!ok) return;
    await _accion(
      () => _api.crearPreventivas(_id, [
        {
          'descripcion': 'Toma de parámetros',
          'frecuencia': 'DIARIA',
          'duracionMinutos': 20,
          'requiereTomaParametros': true,
        },
      ]),
      'Tarea creada.',
    );
  }

  Future<void> _cambiarLugar() async {
    final f = _ficha!;
    final lugares = await ejecutarAccion(
      context,
      () => _api.lugares(f.conjuntoId),
    );
    if (lugares == null || !mounted) return;
    final cambio = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) =>
            _CambiarLugarPage(ficha: f, lugares: lugares, api: _api),
      ),
    );
    if (cambio == true) _cargar();
  }

  /// Una línea por medición: nombre del parámetro con su valor y unidad (no
  /// el código interno) y de dónde vino la toma.
  String _resumenMedicion(Map<String, dynamic> m) {
    final valores = listaMapas(m['resultados'])
        .map(
          (r) =>
              '${r['parametro']}${r['valor'] == null ? ':' : ''} ${resultadoVisible(r)}',
        )
        .join(' · ');
    final origen = [
      if (m['tareaId'] != null) 'Desde una tarea',
      if (m['tardia'] == true) 'Registrada después',
      if (m['sinConexion'] == true) 'Sin señal',
    ];
    return origen.isEmpty ? valores : '$valores\n${origen.join(' · ')}';
  }

  Widget _seccion(String titulo, List<Widget> hijos) => _tarjeta(
    Padding(
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            titulo,
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          ...hijos,
        ],
      ),
    ),
  );

  Future<void> _confirmarVolumen() async {
    final volumen = TextEditingController(
      text:
          _ficha!.campo('volumenConfirmadoM3') ??
          _ficha!.campo('volumenEstimadoM3') ??
          '',
    );
    final nota = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Confirmar volumen real'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: volumen,
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              decoration: const InputDecoration(labelText: 'Volumen (m³)'),
            ),
            TextField(
              controller: nota,
              decoration: const InputDecoration(
                labelText: 'Cómo se confirmó (medición técnica, planos…)',
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Confirmar'),
          ),
        ],
      ),
    );
    final valor = num.tryParse(volumen.text.trim().replaceAll(',', '.'));
    final texto = nota.text.trim();
    volumen.dispose();
    nota.dispose();
    if (ok != true || valor == null) return;
    await _accion(
      () => _api.confirmarVolumen(_id, volumenM3: valor, nota: texto),
      'Volumen confirmado.',
    );
  }

  Future<void> _cambiarEstado() async {
    String estado = _ficha!.estadoOperativo;
    final motivo = TextEditingController();
    final condiciones = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Estado operativo'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: estado,
                  items:
                      const [
                            'HABILITADA',
                            'EN_MANTENIMIENTO',
                            'EN_TRATAMIENTO',
                            'PENDIENTE_VERIFICACION',
                            'RESTRINGIDA',
                            'CERRADA_TEMPORALMENTE',
                            'INACTIVA',
                          ]
                          .map(
                            (e) => DropdownMenuItem(
                              value: e,
                              child: Text(etiquetaEstado(e)),
                            ),
                          )
                          .toList(),
                  onChanged: (v) => set(() => estado = v ?? estado),
                ),
                TextField(
                  controller: motivo,
                  decoration: const InputDecoration(labelText: 'Motivo'),
                ),
                if (estado == 'HABILITADA')
                  TextField(
                    controller: condiciones,
                    decoration: const InputDecoration(
                      labelText:
                          'Condiciones técnicas verificadas para reabrir',
                    ),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Guardar'),
            ),
          ],
        ),
      ),
    );
    final m = motivo.text.trim();
    final c = condiciones.text.trim();
    motivo.dispose();
    condiciones.dispose();
    if (ok != true) return;
    await _accion(
      () => _api.cambiarEstado(
        _id,
        estado: estado,
        motivo: m,
        condiciones: c.isEmpty ? null : c,
      ),
      'Estado actualizado.',
    );
  }

  Future<void> _configurarParametros() async {
    final catalogo = await ejecutarAccion(
      context,
      () => _api.parametros(incluirInactivos: false),
    );
    if (catalogo == null || !mounted) return;
    final actuales = {for (final c in _ficha!.configuracion) c.parametroId: c};
    final seleccion = <int, Map<String, dynamic>>{
      for (final c in _ficha!.configuracion.where((c) => c.activo))
        c.parametroId: {
          'frecuenciaHoras': c.frecuenciaHoras,
          'obligatorio': c.obligatorio,
        },
    };
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Parámetros de esta piscina'),
          content: SizedBox(
            width: 420,
            child: ListView(
              shrinkWrap: true,
              children: [
                if (catalogo.isEmpty)
                  const Text(
                    'No hay parámetros en el catálogo. Créelos en Configuración.',
                  ),
                for (final p in catalogo)
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(ParametroMedicion.fromJson(mapa(p)).titulo),
                        value: seleccion.containsKey((p['id'] as num).toInt()),
                        onChanged: (v) => set(
                          () => v == true
                              ? seleccion[(p['id'] as num).toInt()] = {
                                  'frecuenciaHoras':
                                      actuales[(p['id'] as num).toInt()]
                                          ?.frecuenciaHoras ??
                                      24,
                                  'obligatorio': true,
                                }
                              : seleccion.remove((p['id'] as num).toInt()),
                        ),
                      ),
                      if (seleccion.containsKey((p['id'] as num).toInt()))
                        Row(
                          children: [
                            Expanded(
                              child: DropdownButton<int>(
                                isExpanded: true,
                                value:
                                    seleccion[(p['id'] as num)
                                            .toInt()]!['frecuenciaHoras']
                                        as int,
                                items: [
                                  for (final h in {
                                    ...frecuenciasToma.map((e) => e.$1),
                                    seleccion[(p['id'] as num)
                                            .toInt()]!['frecuenciaHoras']
                                        as int,
                                  })
                                    DropdownMenuItem(
                                      value: h,
                                      child: Text(textoFrecuencia(h)),
                                    ),
                                ],
                                onChanged: (v) => set(
                                  () =>
                                      seleccion[(p['id'] as num)
                                              .toInt()]!['frecuenciaHoras'] =
                                          v ?? 24,
                                ),
                              ),
                            ),
                            const Text('Obligatorio'),
                            Switch(
                              value:
                                  seleccion[(p['id'] as num)
                                      .toInt()]!['obligatorio'] ==
                                  true,
                              onChanged: (v) => set(
                                () =>
                                    seleccion[(p['id'] as num)
                                            .toInt()]!['obligatorio'] =
                                        v,
                              ),
                            ),
                          ],
                        ),
                    ],
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Guardar'),
            ),
          ],
        ),
      ),
    );
    if (ok != true) return;
    await _accion(
      () => _api.configurarParametros(_id, [
        for (final e in seleccion.entries)
          {
            'parametroId': e.key,
            'frecuenciaHoras': e.value['frecuenciaHoras'],
            'obligatorio': e.value['obligatorio'],
            'activo': true,
          },
      ]),
      'Parámetros guardados.',
    );
  }

  Future<void> _plantillaPreventivas() async {
    final sugeridas = await ejecutarAccion(context, _api.actividadesSugeridas);
    if (sugeridas == null || !mounted) return;
    final elegidas = <String, _ProgramaActividad>{};
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Actividades preventivas'),
          content: SizedBox(
            width: 460,
            child: ListView(
              shrinkWrap: true,
              children: [
                const Text(
                  'Elija las actividades y cada cuánto se hacen según el protocolo de CONTROL SAS. Las que van cada dos meses o más se crean en Preventivas del conjunto, que pide sus fechas.',
                  style: TextStyle(fontSize: 12),
                ),
                for (final a in sugeridas) ...[
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(a),
                    value: elegidas.containsKey(a),
                    onChanged: (v) => set(
                      () => v == true
                          ? elegidas[a] = _ProgramaActividad()
                          : elegidas.remove(a),
                    ),
                  ),
                  if (elegidas[a] case final p?)
                    Padding(
                      padding: const EdgeInsets.only(left: 12, bottom: 8),
                      child: Wrap(
                        spacing: 12,
                        runSpacing: 4,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          DropdownButton<String>(
                            value: p.frecuencia,
                            items: [
                              for (final f in _ProgramaActividad.frecuencias)
                                DropdownMenuItem(
                                  value: f,
                                  child: Text(etiquetaEstado(f)),
                                ),
                            ],
                            onChanged: (v) =>
                                set(() => p.frecuencia = v ?? 'SEMANAL'),
                          ),
                          if (p.pideDiaSemana)
                            DropdownButton<String>(
                              value: p.diaSemana,
                              items: [
                                for (final (valor, texto)
                                    in _ProgramaActividad.dias)
                                  DropdownMenuItem(
                                    value: valor,
                                    child: Text(texto),
                                  ),
                              ],
                              onChanged: (v) =>
                                  set(() => p.diaSemana = v ?? 'LUNES'),
                            ),
                          if (p.frecuencia == 'MENSUAL')
                            DropdownButton<int>(
                              value: p.diaMes,
                              items: [
                                for (var d = 1; d <= 28; d++)
                                  DropdownMenuItem(
                                    value: d,
                                    child: Text('Día $d'),
                                  ),
                              ],
                              onChanged: (v) => set(() => p.diaMes = v ?? 1),
                            ),
                        ],
                      ),
                    ),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: elegidas.isEmpty
                  ? null
                  : () => Navigator.pop(ctx, true),
              child: const Text('Crear'),
            ),
          ],
        ),
      ),
    );
    if (ok != true) return;
    await _accion(
      () => _api.crearPreventivas(_id, [
        for (final e in elegidas.entries)
          {'descripcion': e.key, 'duracionMinutos': 30, ...e.value.toJson()},
      ]),
      'Creadas. Entran al cronograma cuando se genere y publique el borrador del mes.',
    );
  }

  Future<void> _registrarLaboratorio() async {
    final laboratorio = TextEditingController();
    final observaciones = TextEditingController();
    String tipo = 'FISICOQUIMICO';
    String concepto = 'PENDIENTE';
    ArchivoSubida? informe;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: const Text('Resultado de laboratorio'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: laboratorio,
                  decoration: const InputDecoration(labelText: 'Laboratorio'),
                ),
                DropdownButtonFormField<String>(
                  initialValue: tipo,
                  decoration: const InputDecoration(labelText: 'Tipo'),
                  items: const [
                    DropdownMenuItem(
                      value: 'FISICOQUIMICO',
                      child: Text('Fisicoquímico'),
                    ),
                    DropdownMenuItem(
                      value: 'MICROBIOLOGICO',
                      child: Text('Microbiológico'),
                    ),
                  ],
                  onChanged: (v) => set(() => tipo = v ?? tipo),
                ),
                DropdownButtonFormField<String>(
                  initialValue: concepto,
                  decoration: const InputDecoration(labelText: 'Concepto'),
                  items: const ['PENDIENTE', 'FAVORABLE', 'DESFAVORABLE']
                      .map(
                        (c) => DropdownMenuItem(
                          value: c,
                          child: Text(etiquetaEstado(c)),
                        ),
                      )
                      .toList(),
                  onChanged: (v) => set(() => concepto = v ?? concepto),
                ),
                TextField(
                  controller: observaciones,
                  decoration: const InputDecoration(labelText: 'Observaciones'),
                ),
                TextButton.icon(
                  onPressed: () async {
                    final archivos = await elegirArchivos(
                      soloImagenes: false,
                      varios: false,
                    );
                    if (archivos.isNotEmpty) {
                      set(() => informe = archivos.first);
                    }
                  },
                  icon: const Icon(Icons.attach_file),
                  label: Text(informe?.nombre ?? 'Adjuntar informe (PDF)'),
                ),
                if (concepto == 'DESFAVORABLE' && tipo == 'MICROBIOLOGICO')
                  const Text(
                    'Se abrirá una alerta crítica con revisión técnica. No se calcula tratamiento químico automático.',
                    style: TextStyle(color: Colors.red, fontSize: 12),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Registrar'),
            ),
          ],
        ),
      ),
    );
    final datos = {
      'laboratorio': laboratorio.text.trim(),
      'tipo': tipo,
      'fechaMuestra': DateTime.now().toIso8601String(),
      'concepto': concepto,
      'observaciones': observaciones.text.trim().isEmpty
          ? null
          : observaciones.text.trim(),
      'resultados': <Map<String, dynamic>>[],
    };
    laboratorio.dispose();
    observaciones.dispose();
    if (ok != true) return;
    await _accion(
      () => _api.registrarLaboratorio(_id, datos, informe),
      'Resultado registrado.',
    );
  }

  Future<void> _historial() async {
    final datos = await ejecutarAccion(context, () => _api.historial(_id));
    if (datos == null || !mounted) return;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (_) => SafeArea(
        child: SizedBox(
          height: MediaQuery.of(context).size.height * 0.7,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              const Text(
                'Estados operativos',
                style: TextStyle(fontWeight: FontWeight.w800),
              ),
              for (final e in listaMapas(datos['estados']))
                ListTile(
                  dense: true,
                  title: Text(
                    '${etiquetaEstado('${e['estadoAnterior']}')} → ${etiquetaEstado('${e['estadoNuevo']}')}',
                  ),
                  subtitle: Text(
                    '${formatoFecha(e['creadoEn'], conHora: true)} · ${e['motivo']}',
                  ),
                ),
              const Divider(),
              const Text(
                'Cambios de la ficha',
                style: TextStyle(fontWeight: FontWeight.w800),
              ),
              for (final c in listaMapas(datos['cambios']))
                ListTile(
                  dense: true,
                  title: Text('${c['descripcion'] ?? c['accion']}'),
                  subtitle: Text(
                    '${formatoFecha(c['creadoEn'], conHora: true)} · ${c['actorNombre'] ?? ''}',
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Mover la piscina a otro lugar del conjunto (p. ej. del lugar que se creaba
/// solo al área real "Piscina").
class _CambiarLugarPage extends StatefulWidget {
  const _CambiarLugarPage({
    required this.ficha,
    required this.lugares,
    required this.api,
  });

  final PiscinaFicha ficha;
  final LugaresConjunto lugares;
  final PiscinasApi api;

  @override
  State<_CambiarLugarPage> createState() => _CambiarLugarPageState();
}

class _CambiarLugarPageState extends State<_CambiarLugarPage> {
  LugarElegido? _lugar;
  late bool _mover = widget.ficha.datos['lugarAutomatico'] == true;
  final _motivo = TextEditingController();
  bool _guardando = false;

  @override
  void dispose() {
    _motivo.dispose();
    super.dispose();
  }

  Future<void> _guardar() async {
    final lugar = _lugar;
    if (lugar == null) {
      AppFeedback.showError(context, message: 'Elige el lugar nuevo.');
      return;
    }
    if (!lugar.esNuevo &&
        lugar.elementoId == widget.ficha.datos['elementoId']) {
      AppFeedback.showError(
        context,
        message: 'La piscina ya está en ese lugar.',
      );
      return;
    }
    setState(() => _guardando = true);
    try {
      await widget.api.cambiarLugar(widget.ficha.id, {
        ...lugar.toJson(),
        'moverActividades': _mover,
        'version': widget.ficha.version,
        if (_motivo.text.trim().isNotEmpty) 'motivo': _motivo.text.trim(),
      });
      if (!mounted) return;
      AppFeedback.showInfo(context, message: 'Lugar actualizado.');
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) {
        AppFeedback.showError(context, message: AppError.messageOf(e));
      }
    } finally {
      if (mounted) setState(() => _guardando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        foregroundColor: Colors.white,
        title: Text('Lugar de ${widget.ficha.nombre}'),
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(
            'Ahora: ${widget.ficha.campo('lugar') ?? '—'}',
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 12),
          SelectorLugarPiscina(
            lugares: widget.lugares,
            elegido: _lugar,
            piscinaActualId: widget.ficha.id,
            onCambio: (l) => setState(() => _lugar = l),
          ),
          const SizedBox(height: 12),
          Material(
            color: Colors.white,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
              side: BorderSide(color: Colors.grey.shade300),
            ),
            clipBehavior: Clip.antiAlias,
            child: SwitchListTile(
              value: _mover,
              onChanged: (v) => setState(() => _mover = v),
              title: const Text('Pasar también sus actividades'),
              subtitle: const Text(
                'Las preventivas activas y las tareas sin cerrar del lugar anterior pasan al nuevo. Lo ya cerrado se queda donde está.',
              ),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _motivo,
            decoration: InputDecoration(
              labelText: 'Motivo (opcional)',
              filled: true,
              fillColor: Colors.white,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
              ),
            ),
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _guardando ? null : _guardar,
            child: Text(_guardando ? 'Guardando…' : 'Guardar lugar'),
          ),
        ],
      ),
    );
  }
}

/// Frecuencia y día de una actividad preventiva de la piscina (las mismas
/// reglas que Preventivas del conjunto).
class _ProgramaActividad {
  static const frecuencias = ['DIARIA', 'SEMANAL', 'QUINCENAL', 'MENSUAL'];
  static const dias = [
    ('LUNES', 'Lunes'),
    ('MARTES', 'Martes'),
    ('MIERCOLES', 'Miércoles'),
    ('JUEVES', 'Jueves'),
    ('VIERNES', 'Viernes'),
    ('SABADO', 'Sábado'),
    ('DOMINGO', 'Domingo'),
  ];

  String frecuencia = 'SEMANAL';
  String diaSemana = 'LUNES';
  int diaMes = 1;

  bool get pideDiaSemana =>
      frecuencia == 'SEMANAL' || frecuencia == 'QUINCENAL';

  Map<String, dynamic> toJson() => {
    'frecuencia': frecuencia,
    if (pideDiaSemana) 'diaSemanaProgramado': diaSemana,
    if (frecuencia == 'MENSUAL') 'diaMesProgramado': diaMes,
  };
}
