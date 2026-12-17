import 'dart:async';

import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/api/personas_modulos_api.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/piscina_detalle_page.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';
import 'package:flutter_application_1/widgets/piscinas/selector_lugar_piscina.dart';

/// Cada cuánto se mide un parámetro: opciones simples que se guardan como
/// `frecuenciaHoras` (no es una regla sanitaria, la elige el gerente).
const frecuenciasToma = <(int, String)>[
  (2, 'Cada 2 horas'),
  (4, 'Cada 4 horas'),
  (12, '2 veces al día'),
  (24, 'Una vez al día'),
  (168, 'Semanal'),
  (720, 'Mensual'),
];

String textoFrecuencia(int horas) {
  for (final (h, t) in frecuenciasToma) {
    if (h == horas) return t;
  }
  if (horas % 24 == 0) return 'Cada ${horas ~/ 24} días';
  return 'Cada $horas horas';
}

const _tipos = <(String, String, IconData)>[
  ('PISCINA', 'Piscina', Icons.pool),
  ('PISCINA_INFANTIL', 'Piscina infantil', Icons.child_care),
  ('JACUZZI', 'Jacuzzi', Icons.hot_tub),
  ('CHAPOTEADERO', 'Chapoteadero', Icons.water),
  ('OTRO', 'Otro', Icons.water_drop_outlined),
];

const _formas = <(String, String)>[
  ('RECTANGULAR', 'Rectangular'),
  ('CIRCULAR', 'Redonda'),
  ('IRREGULAR', 'Irregular (por zonas)'),
];

/// Asistente para crear una piscina en 4 pasos: conjunto, lugar del
/// conjunto, tipo y medidas (con el volumen en vivo) y qué se mide.
class NuevaPiscinaPage extends StatefulWidget {
  const NuevaPiscinaPage({
    super.key,
    this.conjuntoId,
    this.api,
    this.personasApi,
  });

  /// Conjunto ya elegido (desde la tarjeta del conjunto).
  final String? conjuntoId;
  final PiscinasApi? api;
  final PersonasModulosApi? personasApi;

  @override
  State<NuevaPiscinaPage> createState() => _NuevaPiscinaPageState();
}

class _NuevaPiscinaPageState extends State<NuevaPiscinaPage> {
  late final PiscinasApi _api = widget.api ?? PiscinasApi();
  late final PersonasModulosApi _personasApi =
      widget.personasApi ?? PersonasModulosApi();

  int _paso = 0;
  bool _cargando = true;
  String? _error;
  bool _guardando = false;

  // Paso 1
  List<ConjuntoPiscinas> _conjuntos = const [];
  String? _conjuntoId;
  final _buscarConjunto = TextEditingController();

  // Paso 2
  LugaresConjunto? _lugares;
  bool _cargandoLugares = false;
  LugarElegido? _lugar;

  // Paso 3
  final _nombre = TextEditingController();
  String _tipo = 'PISCINA';
  String _forma = 'RECTANGULAR';
  final Map<String, TextEditingController> _medidas = {
    for (final c in [
      'largoM',
      'anchoM',
      'diametroM',
      'profundidadMinM',
      'profundidadMaxM',
    ])
      c: TextEditingController(),
  };
  final List<({TextEditingController area, TextEditingController prof})>
  _zonas = [];
  Map<String, dynamic>? _volumen;
  Timer? _debounce;

  // Paso 4
  List<Map<String, dynamic>> _parametros = const [];
  final Map<int, int> _frecuencias = {};
  List<PersonaBasica> _operarios = const [];
  List<PersonaBasica> _supervisores = const [];
  final Set<String> _operariosIds = {};
  String? _supervisorId;
  bool _crearTarea = false;

  @override
  void initState() {
    super.initState();
    _conjuntoId = widget.conjuntoId;
    _cargar();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _buscarConjunto.dispose();
    _nombre.dispose();
    for (final c in _medidas.values) {
      c.dispose();
    }
    for (final z in _zonas) {
      z.area.dispose();
      z.prof.dispose();
    }
    super.dispose();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final r = await Future.wait([
        _api.conjuntos(),
        _api.parametros(incluirInactivos: false),
        _personasApi.personas(),
      ]);
      if (!mounted) return;
      final (ops, sups) = r[2] as (List<PersonaBasica>, List<PersonaBasica>);
      setState(() {
        _conjuntos = r[0] as List<ConjuntoPiscinas>;
        _parametros = (r[1] as List<Map<String, dynamic>>)
            .where((p) => p['activo'] != false)
            .toList();
        _operarios = ops;
        _supervisores = sups;
      });
      if (_conjuntoId != null) {
        _paso = 1;
        await _cargarLugares();
      }
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _cargarLugares() async {
    final nit = _conjuntoId;
    if (nit == null) return;
    setState(() {
      _cargandoLugares = true;
      _lugares = null;
      _lugar = null;
    });
    try {
      final l = await _api.lugares(nit);
      if (!mounted || nit != _conjuntoId) return;
      setState(() => _lugares = l);
    } catch (e) {
      if (mounted) {
        AppFeedback.showError(context, message: AppError.messageOf(e));
      }
    } finally {
      if (mounted) setState(() => _cargandoLugares = false);
    }
  }

  ConjuntoPiscinas? get _conjunto {
    for (final c in _conjuntos) {
      if (c.nit == _conjuntoId) return c;
    }
    return null;
  }

  num? _num(String campo) =>
      num.tryParse(_medidas[campo]!.text.trim().replaceAll(',', '.'));

  num? _numDe(TextEditingController c) =>
      num.tryParse(c.text.trim().replaceAll(',', '.'));

  Map<String, dynamic> get _datosMedidas => {
    'forma': _forma,
    if (_forma == 'RECTANGULAR') ...{
      'largoM': ?_num('largoM'),
      'anchoM': ?_num('anchoM'),
    },
    if (_forma == 'CIRCULAR') 'diametroM': ?_num('diametroM'),
    'profundidadMinM': ?_num('profundidadMinM'),
    'profundidadMaxM': ?_num('profundidadMaxM'),
    if (_forma == 'IRREGULAR')
      'zonas': [
        for (final (i, z) in _zonas.indexed)
          if (_numDe(z.prof) != null)
            {
              'nombre': 'Zona ${i + 1}',
              'areaM2': ?_numDe(z.area),
              'profundidadPromedioM': _numDe(z.prof),
            },
      ],
  };

  void _recalcularVolumen() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 400), () async {
      try {
        final r = await _api.vistaPreviaVolumen(_datosMedidas);
        if (mounted) setState(() => _volumen = r);
      } catch (_) {
        if (mounted) setState(() => _volumen = null);
      }
    });
  }

  String? _errorPaso(int paso) {
    switch (paso) {
      case 0:
        return _conjuntoId == null ? 'Elige el conjunto.' : null;
      case 1:
        return _lugar == null
            ? 'Elige el lugar del conjunto donde está la piscina.'
            : null;
      case 2:
        if (_nombre.text.trim().isEmpty) return 'Escribe el nombre.';
        final pmin = _num('profundidadMinM');
        final pmax = _num('profundidadMaxM');
        if (pmin != null && pmax != null && pmin > pmax) {
          return 'La profundidad mínima no puede ser mayor que la máxima.';
        }
        return null;
      default:
        return null;
    }
  }

  Future<void> _siguiente() async {
    final error = _errorPaso(_paso);
    if (error != null) {
      AppFeedback.showError(context, message: error);
      return;
    }
    if (_paso == 0 && (_lugares == null || _lugares!.nit != _conjuntoId)) {
      unawaited(_cargarLugares());
    }
    if (_paso == 1 && _nombre.text.trim().isEmpty) {
      final sugerido = _lugar?.esNuevo == true
          ? (_lugar!.area ?? _lugar!.zona ?? '')
          : (_lugar?.descripcion.split(' / ').last ?? '');
      _nombre.text = sugerido;
    }
    if (_paso == 2) {
      // Sugerir los trabajadores del conjunto si aún no hay ninguno.
      if (_operariosIds.isEmpty) {
        _operariosIds.addAll(
          _operarios
              .where((o) => o.conjuntos.contains(_conjuntoId))
              .map((o) => o.id),
        );
      }
    }
    if (_paso < 3) {
      setState(() => _paso++);
    } else {
      await _guardar();
    }
  }

  Future<void> _guardar() async {
    setState(() => _guardando = true);
    final pendientes = <String>[];
    int? id;
    try {
      final datos = <String, dynamic>{
        'conjuntoId': _conjuntoId,
        ..._lugar!.toJson(),
        'nombre': _nombre.text.trim(),
        'tipo': _tipo,
        ..._datosMedidas,
        'operariosIds': _operariosIds.toList(),
        'supervisorId': ?_supervisorId,
      };
      if (_forma == 'IRREGULAR' && (datos['zonas'] as List).isEmpty) {
        datos.remove('zonas');
      }
      final r = await _api.crear(datos);
      id = ((mapa(r['piscina'])['id']) as num).toInt();
      final advertencias = (r['advertencias'] as List? ?? const [])
          .map((e) => '$e')
          .toList();
      if (_frecuencias.isNotEmpty) {
        try {
          await _api.configurarParametros(id, [
            for (final e in _frecuencias.entries)
              {
                'parametroId': e.key,
                'frecuenciaHoras': e.value,
                'obligatorio': true,
                'activo': true,
              },
          ]);
        } catch (e) {
          pendientes.add(
            'No se guardaron los parámetros: ${AppError.messageOf(e)}',
          );
        }
      }
      if (_crearTarea) {
        try {
          await _api.crearPreventivas(id, [
            {
              'descripcion': 'Toma de parámetros',
              'frecuencia': 'DIARIA',
              'duracionMinutos': 20,
              'requiereTomaParametros': true,
            },
          ]);
        } catch (e) {
          pendientes.add(
            'No se creó la tarea de toma: ${AppError.messageOf(e)}',
          );
        }
      }
      if (!mounted) return;
      final mensajes = [
        'Piscina creada.',
        if (_crearTarea && pendientes.isEmpty)
          'La tarea "Toma de parámetros" entra al cronograma con el próximo borrador del mes.',
        ...advertencias,
        ...pendientes,
      ];
      AppFeedback.showInfo(
        context,
        title: 'Listo',
        message: mensajes.join('\n'),
      );
      Navigator.of(context).pushReplacement(
        MaterialPageRoute(builder: (_) => PiscinaDetallePage(piscinaId: id!)),
      );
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
    const titulos = [
      '¿En qué conjunto?',
      '¿Dónde está en el conjunto?',
      'Tipo y medidas',
      'Qué se mide y quién',
    ];
    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        foregroundColor: Colors.white,
        title: const Text('Nueva piscina'),
      ),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: Column(
          children: [
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
                children: [
                  Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 760),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _Progreso(paso: _paso, total: 4),
                          const SizedBox(height: 10),
                          Text(
                            titulos[_paso],
                            style: const TextStyle(
                              fontSize: 20,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          const SizedBox(height: 12),
                          switch (_paso) {
                            0 => _pasoConjunto(),
                            1 => _pasoLugar(),
                            2 => _pasoMedidas(),
                            _ => _pasoParametros(),
                          },
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
            SafeArea(
              top: false,
              child: Container(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
                decoration: BoxDecoration(
                  color: Colors.white,
                  border: Border(top: BorderSide(color: Colors.grey.shade300)),
                ),
                child: Row(
                  children: [
                    if (_paso > 0)
                      OutlinedButton(
                        onPressed: _guardando
                            ? null
                            : () => setState(() => _paso--),
                        child: const Text('Atrás'),
                      ),
                    const Spacer(),
                    FilledButton(
                      onPressed: _guardando ? null : _siguiente,
                      child: _guardando
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : Text(_paso == 3 ? 'Crear piscina' : 'Siguiente'),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _pasoConjunto() {
    final q = _buscarConjunto.text.trim().toLowerCase();
    final lista = _conjuntos
        .where((c) => q.isEmpty || c.nombre.toLowerCase().contains(q))
        .toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: _buscarConjunto,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(
            hintText: 'Buscar conjunto',
            prefixIcon: const Icon(Icons.search),
            filled: true,
            fillColor: Colors.white,
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
          ),
        ),
        const SizedBox(height: 10),
        if (lista.isEmpty)
          const Padding(
            padding: EdgeInsets.all(16),
            child: Text(
              'No hay conjuntos con ese nombre.',
              textAlign: TextAlign.center,
            ),
          ),
        for (final c in lista)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: _Opcion(
              seleccionada: c.nit == _conjuntoId,
              icono: Icons.apartment,
              titulo: c.nombre,
              detalle: c.piscinas.isEmpty
                  ? 'Sin piscinas registradas'
                  : '${cuantos(c.piscinas.length, 'piscina', 'piscinas')}: ${c.piscinas.map((p) => p.nombre).join(', ')}',
              pildora: c.servicioPiscina
                  ? null
                  : const PildoraToma(
                      texto: 'Sin servicio de piscina marcado',
                      color: Color(0xFFB7791F),
                    ),
              onTap: () => setState(() => _conjuntoId = c.nit),
            ),
          ),
      ],
    );
  }

  Widget _pasoLugar() {
    final c = _conjunto;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          'Cada piscina o jacuzzi va en su propio lugar del conjunto. Las tareas que se hagan ahí son las de esta piscina.',
          style: const TextStyle(color: AppTheme.textMuted),
        ),
        if (c != null && !c.servicioPiscina) ...[
          const SizedBox(height: 8),
          const PildoraToma(
            texto:
                'Este conjunto no tiene marcado el servicio de piscina; puedes crearla igual.',
            color: Color(0xFFB7791F),
          ),
        ],
        const SizedBox(height: 12),
        if (_cargandoLugares || _lugares == null)
          const Padding(
            padding: EdgeInsets.all(24),
            child: Center(child: CircularProgressIndicator()),
          )
        else
          SelectorLugarPiscina(
            lugares: _lugares!,
            elegido: _lugar,
            onCambio: (l) => setState(() => _lugar = l),
          ),
      ],
    );
  }

  Widget _campoNumero(String clave, String etiqueta) => SizedBox(
    width: 200,
    child: TextField(
      controller: _medidas[clave],
      keyboardType: const TextInputType.numberWithOptions(decimal: true),
      decoration: _decoracion(etiqueta),
      onChanged: (_) => _recalcularVolumen(),
    ),
  );

  Widget _pasoMedidas() {
    final v = _volumen;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: _nombre,
          decoration: _decoracion('Nombre (ej. Piscina adultos)'),
          onChanged: (_) => setState(() {}),
        ),
        const SizedBox(height: 14),
        const _Subtitulo('Tipo'),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final (valor, texto, icono) in _tipos)
              ChoiceChip(
                avatar: Icon(icono, size: 18),
                label: Text(texto),
                selected: _tipo == valor,
                onSelected: (_) => setState(() => _tipo = valor),
              ),
          ],
        ),
        const SizedBox(height: 14),
        const _Subtitulo('Forma'),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final (valor, texto) in _formas)
              ChoiceChip(
                label: Text(texto),
                selected: _forma == valor,
                onSelected: (_) {
                  setState(() {
                    _forma = valor;
                    if (valor == 'IRREGULAR' && _zonas.isEmpty) _agregarZona();
                  });
                  _recalcularVolumen();
                },
              ),
          ],
        ),
        const SizedBox(height: 14),
        const _Subtitulo(
          'Medidas en metros (opcionales, sirven para el volumen)',
        ),
        Wrap(
          spacing: 10,
          runSpacing: 10,
          children: [
            if (_forma == 'RECTANGULAR') ...[
              _campoNumero('largoM', 'Largo'),
              _campoNumero('anchoM', 'Ancho'),
            ],
            if (_forma == 'CIRCULAR') _campoNumero('diametroM', 'Diámetro'),
            if (_forma != 'IRREGULAR') ...[
              _campoNumero('profundidadMinM', 'Profundidad mínima'),
              _campoNumero('profundidadMaxM', 'Profundidad máxima'),
            ],
          ],
        ),
        if (_forma == 'IRREGULAR') ...[
          const Text(
            'Divide la piscina en partes de profundidad parecida.',
            style: TextStyle(color: AppTheme.textMuted),
          ),
          const SizedBox(height: 8),
          for (final (i, z) in _zonas.indexed)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(
                children: [
                  SizedBox(width: 64, child: Text('Zona ${i + 1}')),
                  Expanded(
                    child: TextField(
                      controller: z.area,
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                      decoration: _decoracion('Superficie (m²)'),
                      onChanged: (_) => _recalcularVolumen(),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: TextField(
                      controller: z.prof,
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                      decoration: _decoracion('Profundidad (m)'),
                      onChanged: (_) => _recalcularVolumen(),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Quitar zona',
                    onPressed: () {
                      setState(() {
                        final quitada = _zonas.removeAt(i);
                        quitada.area.dispose();
                        quitada.prof.dispose();
                      });
                      _recalcularVolumen();
                    },
                    icon: const Icon(Icons.close),
                  ),
                ],
              ),
            ),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              onPressed: () => setState(_agregarZona),
              icon: const Icon(Icons.add),
              label: const Text('Agregar zona'),
            ),
          ),
        ],
        const SizedBox(height: 12),
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: Colors.grey.shade300),
          ),
          child: Row(
            children: [
              const Icon(Icons.water, color: Color(0xFF0C4A6E)),
              const SizedBox(width: 10),
              Expanded(
                child: v == null
                    ? const Text(
                        'Escribe las medidas para ver el volumen.',
                        style: TextStyle(color: AppTheme.textMuted),
                      )
                    : v['ok'] == true
                    ? Text(
                        'Volumen ${v['aproximado'] == true ? 'aproximado ' : ''}'
                        '${v['volumenM3']} m³ (${v['litros']} litros). '
                        'Se confirma después en la ficha.',
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      )
                    : Text(
                        '${v['motivo'] ?? 'Faltan medidas para el volumen.'}',
                        style: const TextStyle(color: AppTheme.textMuted),
                      ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  void _agregarZona() {
    _zonas.add((area: TextEditingController(), prof: TextEditingController()));
  }

  Widget _pasoParametros() {
    final del = _operarios
        .where(
          (o) =>
              o.conjuntos.contains(_conjuntoId) || _operariosIds.contains(o.id),
        )
        .toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const _Subtitulo('Parámetros que se miden'),
        if (_parametros.isEmpty)
          const PildoraToma(
            texto:
                'Aún no hay parámetros creados. Puedes crear la piscina y configurarlos después en "Configurar parámetros".',
            color: AppTheme.textMuted,
          )
        else ...[
          const Text(
            'Marca los que se miden en esta piscina y cada cuánto. Los rangos son los de la configuración de la empresa.',
            style: TextStyle(color: AppTheme.textMuted),
          ),
          const SizedBox(height: 8),
          for (final p in _parametros) _filaParametro(p),
        ],
        const SizedBox(height: 18),
        const _Subtitulo('Quién la atiende'),
        DropdownButtonFormField<String?>(
          initialValue: _supervisorId,
          isExpanded: true,
          decoration: _decoracion('Supervisor (opcional)'),
          items: [
            const DropdownMenuItem(value: null, child: Text('Sin supervisor')),
            for (final s in _supervisores)
              DropdownMenuItem(value: s.id, child: Text(s.nombre)),
          ],
          onChanged: (v) => setState(() => _supervisorId = v),
        ),
        const SizedBox(height: 10),
        if (del.isEmpty)
          const Text(
            'El conjunto no tiene trabajadores asignados.',
            style: TextStyle(color: AppTheme.textMuted),
          )
        else
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              for (final o in del)
                FilterChip(
                  label: Text(o.nombre),
                  selected: _operariosIds.contains(o.id),
                  onSelected: (s) => setState(
                    () => s
                        ? _operariosIds.add(o.id)
                        : _operariosIds.remove(o.id),
                  ),
                ),
            ],
          ),
        const SizedBox(height: 18),
        Material(
          color: Colors.white,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: BorderSide(color: Colors.grey.shade300),
          ),
          clipBehavior: Clip.antiAlias,
          child: SwitchListTile(
            value: _crearTarea,
            onChanged: (v) => setState(() => _crearTarea = v),
            title: const Text('Crear también la tarea "Toma de parámetros"'),
            subtitle: const Text(
              'Diaria, en el lugar de la piscina y con el formulario al cerrarla. Entra al cronograma con el próximo borrador del mes.',
            ),
          ),
        ),
      ],
    );
  }

  Widget _filaParametro(Map<String, dynamic> p) {
    final id = (p['id'] as num).toInt();
    final marcado = _frecuencias.containsKey(id);
    final unidad = '${p['unidad'] ?? ''}'.trim();
    final rangos = (p['rangosVigentes'] as List? ?? const []);
    // Material y no Container con color: el CheckboxListTile necesita pintar
    // sobre un Material propio (si no, Flutter avisa que su efecto no se ve).
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: Colors.white,
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: BorderSide(
            color: marcado ? AppTheme.primary : Colors.grey.shade300,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            CheckboxListTile(
              value: marcado,
              onChanged: (v) => setState(() {
                if (v == true) {
                  _frecuencias[id] = 24;
                } else {
                  _frecuencias.remove(id);
                }
              }),
              title: Text(
                '${p['nombre']}${unidad.isEmpty ? '' : ' ($unidad)'}',
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
              subtitle: rangos.isEmpty
                  ? const Text('Sin rango configurado todavía')
                  : null,
            ),
            if (marcado)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                child: Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    for (final (h, t) in frecuenciasToma)
                      ChoiceChip(
                        label: Text(t),
                        selected: _frecuencias[id] == h,
                        onSelected: (_) => setState(() => _frecuencias[id] = h),
                      ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _Progreso extends StatelessWidget {
  const _Progreso({required this.paso, required this.total});

  final int paso;
  final int total;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Paso ${paso + 1} de $total',
      excludeSemantics: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Paso ${paso + 1} de $total',
            style: const TextStyle(color: AppTheme.textMuted),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              for (var i = 0; i < total; i++)
                Expanded(
                  child: Container(
                    height: 6,
                    margin: EdgeInsets.only(right: i == total - 1 ? 0 : 6),
                    decoration: BoxDecoration(
                      color: i <= paso
                          ? AppTheme.primary
                          : Colors.grey.shade300,
                      borderRadius: BorderRadius.circular(99),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _Opcion extends StatelessWidget {
  const _Opcion({
    required this.seleccionada,
    required this.icono,
    required this.titulo,
    required this.detalle,
    required this.onTap,
    this.pildora,
  });

  final bool seleccionada;
  final IconData icono;
  final String titulo;
  final String detalle;
  final VoidCallback onTap;
  final Widget? pildora;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: seleccionada
          ? AppTheme.primary.withValues(alpha: 0.06)
          : Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(
          color: seleccionada ? AppTheme.primary : Colors.grey.shade300,
          width: seleccionada ? 1.5 : 1,
        ),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(
            children: [
              CircleAvatar(
                backgroundColor: AppTheme.primary.withValues(alpha: 0.1),
                child: Icon(icono, color: AppTheme.primary),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      titulo,
                      style: const TextStyle(fontWeight: FontWeight.w800),
                    ),
                    Text(
                      detalle,
                      style: const TextStyle(color: AppTheme.textMuted),
                    ),
                    if (pildora != null) ...[
                      const SizedBox(height: 6),
                      pildora!,
                    ],
                  ],
                ),
              ),
              Icon(
                seleccionada
                    ? Icons.radio_button_checked
                    : Icons.radio_button_off,
                color: seleccionada ? AppTheme.primary : AppTheme.textMuted,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Subtitulo extends StatelessWidget {
  const _Subtitulo(this.texto);

  final String texto;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 8),
    child: Text(texto, style: const TextStyle(fontWeight: FontWeight.w800)),
  );
}

InputDecoration _decoracion(String etiqueta) => InputDecoration(
  labelText: etiqueta,
  filled: true,
  fillColor: Colors.white,
  border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
);
