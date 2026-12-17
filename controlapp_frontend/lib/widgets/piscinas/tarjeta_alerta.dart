import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/formulario_toma_parametros.dart';
import 'package:flutter_application_1/widgets/piscinas/panel_piscina.dart';

/// Estado de una corrección dicho como se entiende: qué falta por hacer.
String textoCorreccion(String estado) => switch (estado) {
  'REVISION_TECNICA' => 'En revisión técnica',
  'PENDIENTE_APROBACION' => 'Por autorizar',
  'AUTORIZADO' => 'Por aplicar',
  'PENDIENTE_VERIFICACION' => 'Por verificar',
  'VERIFICADO_EFECTIVO' => 'Funcionó',
  'NO_EFECTIVO' => 'No funcionó',
  'NO_APLICADO' => 'No se aplicó',
  'CANCELADO' => 'Cancelada',
  _ => etiquetaEstado(estado),
};

Color colorCorreccion(String estado) => switch (estado) {
  'VERIFICADO_EFECTIVO' => AppTheme.green,
  'NO_EFECTIVO' => AppTheme.red,
  'NO_APLICADO' || 'CANCELADO' => AppTheme.textMuted,
  'AUTORIZADO' => AppTheme.primary,
  _ => ambarPiscinas,
};

/// Correcciones que todavía esperan algo de alguien.
const correccionesAbiertas = [
  'PENDIENTE_APROBACION',
  'REVISION_TECNICA',
  'AUTORIZADO',
  'PENDIENTE_VERIFICACION',
];

/// Alerta con su corrección y lo que se puede hacer según el estado.
class TarjetaAlerta extends StatelessWidget {
  const TarjetaAlerta({
    super.key,
    required this.alerta,
    required this.api,
    required this.puede,
    required this.alCambiar,
  });

  final Map<String, dynamic> alerta;
  final PiscinasApi api;
  final bool Function(String permiso) puede;
  final VoidCallback alCambiar;

  @override
  Widget build(BuildContext context) {
    final t = mapa(alerta['tratamiento']);
    final parametro = mapa(alerta['parametro'])['nombre'];
    final nivel = '${alerta['nivel']}';
    final abierta = alerta['cerradaEn'] == null;
    final color = abierta ? colorSemaforo(nivel) : AppTheme.textMuted;
    final escalas = (alerta['escalamientos'] as num?)?.toInt() ?? 0;
    final estado = '${t['estadoVisible'] ?? ''}';
    final id = (alerta['id'] as num).toInt();
    return _Marco(
      color: abierta ? color : null,
      hijos: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            IconoPanel(
              abierta
                  ? Icons.warning_amber_rounded
                  : Icons.check_circle_outline,
              color: color,
              lado: 38,
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    parametro == null
                        ? 'Resultado de laboratorio'
                        : '$parametro fuera de rango',
                    style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 15.5,
                    ),
                  ),
                  Text('${alerta['mensaje']}'),
                  const SizedBox(height: 2),
                  Text(
                    '${alerta['piscina'] ?? ''} · ${alerta['conjunto'] ?? ''}',
                    style: const TextStyle(
                      fontSize: 12.5,
                      color: AppTheme.textMuted,
                    ),
                  ),
                  Text(
                    'Desde ${formatoFecha(alerta['abiertaEn'], conHora: true)}'
                    '${escalas > 0 ? ' · avisada de nuevo ${cuantos(escalas, 'vez', 'veces')}' : ''}'
                    '${abierta ? '' : ' · cerrada ${formatoFecha(alerta['cerradaEn'], conHora: true)}'}',
                    style: const TextStyle(
                      fontSize: 12.5,
                      color: AppTheme.textMuted,
                    ),
                  ),
                  if (!abierta && alerta['motivoCierre'] != null)
                    Text(
                      '${alerta['motivoCierre']}',
                      style: const TextStyle(fontSize: 12.5),
                    ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            PildoraToma(
              texto: abierta
                  ? (nivel == 'ROJO' ? 'Crítico' : 'Atención')
                  : etiquetaEstado('${alerta['estado']}'),
              color: color,
            ),
          ],
        ),
        if (t.isNotEmpty) ...[
          const SizedBox(height: 12),
          DetalleCorreccion(
            tratamiento: t,
            api: api,
            puede: puede,
            alCambiar: alCambiar,
          ),
        ] else if (abierta) ...[
          const SizedBox(height: 10),
          const Text(
            'Sin corrección propuesta todavía.',
            style: TextStyle(color: AppTheme.textMuted),
          ),
        ],
        if (abierta) ...[
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              if ((t.isEmpty ||
                      const [
                        'REVISION_TECNICA',
                        'CANCELADO',
                        'NO_EFECTIVO',
                      ].contains(estado)) &&
                  alerta['tipo'] == 'PARAMETRO' &&
                  (puede('piscinas.aprobar_tratamiento') ||
                      puede('piscinas.configurar')))
                OutlinedButton(
                  onPressed: () => _hacer(
                    context,
                    () => api.recalcularAlerta(id),
                    'Corrección calculada de nuevo.',
                    alCambiar,
                  ),
                  child: const Text('Volver a calcular'),
                ),
              if (puede('piscinas.verificar'))
                TextButton(
                  onPressed: () async {
                    final motivo = await pedirTexto(
                      context,
                      titulo: 'Descartar alerta',
                      etiqueta: 'Motivo',
                      confirmar: 'Descartar',
                    );
                    if (motivo == null || !context.mounted) return;
                    await _hacer(
                      context,
                      () => api.descartarAlerta(id, motivo),
                      'Alerta descartada.',
                      alCambiar,
                    );
                  },
                  child: const Text('Descartar alerta'),
                ),
            ],
          ),
        ],
      ],
    );
  }
}

/// Corrección (tratamiento) como tarjeta propia, con su piscina y parámetro.
class TarjetaCorreccion extends StatelessWidget {
  const TarjetaCorreccion({
    super.key,
    required this.tratamiento,
    required this.api,
    required this.puede,
    required this.alCambiar,
    this.conjunto,
  });

  final Map<String, dynamic> tratamiento;
  final PiscinasApi api;
  final bool Function(String permiso) puede;
  final VoidCallback alCambiar;
  final String? conjunto;

  @override
  Widget build(BuildContext context) {
    final t = tratamiento;
    final parametro = mapa(t['parametro']);
    final nombre = '${parametro['nombre'] ?? 'Corrección'}';
    final unidad = unidadVisible(nombre, parametro['unidad']);
    final inicial = t['valorInicial'];
    final objetivo = t['objetivo'];
    final estado = '${t['estadoVisible'] ?? ''}';
    final aspecto = aspectoParametro(nombre);
    return _Marco(
      hijos: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            IconoPanel(aspecto.icono, color: aspecto.color, lado: 38),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Corregir $nombre',
                    style: const TextStyle(
                      fontWeight: FontWeight.w800,
                      fontSize: 15.5,
                    ),
                  ),
                  if (inicial != null)
                    Text(
                      '${'Estaba en ${numeroVisible(inicial)} $unidad'.trim()}'
                      '${objetivo == null ? '' : ' · objetivo ${numeroVisible(objetivo)} $unidad'.trimRight()}',
                    ),
                  Text(
                    [
                      '${t['piscina'] ?? ''}',
                      ?conjunto,
                      formatoFecha(t['creadoEn'], conHora: true),
                    ].where((x) => x.isNotEmpty).join(' · '),
                    style: const TextStyle(
                      fontSize: 12.5,
                      color: AppTheme.textMuted,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            PildoraToma(
              texto: textoCorreccion(estado),
              color: colorCorreccion(estado),
            ),
          ],
        ),
        const SizedBox(height: 12),
        DetalleCorreccion(
          tratamiento: t,
          api: api,
          puede: puede,
          alCambiar: alCambiar,
          conEstado: false,
        ),
        // Lo que faltaba (volumen, fórmula u objetivo) ya puede estar puesto.
        if (estado == 'REVISION_TECNICA' &&
            t['alertaId'] != null &&
            (puede('piscinas.aprobar_tratamiento') ||
                puede('piscinas.configurar'))) ...[
          const SizedBox(height: 12),
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton(
              onPressed: () => _hacer(
                context,
                () => api.recalcularAlerta((t['alertaId'] as num).toInt()),
                'Corrección calculada de nuevo.',
                alCambiar,
              ),
              child: const Text('Volver a calcular'),
            ),
          ),
        ],
      ],
    );
  }
}

/// Qué se propone aplicar, en qué paso va y los botones del paso actual.
class DetalleCorreccion extends StatelessWidget {
  const DetalleCorreccion({
    super.key,
    required this.tratamiento,
    required this.api,
    required this.puede,
    required this.alCambiar,
    this.conEstado = true,
  });

  final Map<String, dynamic> tratamiento;
  final PiscinasApi api;
  final bool Function(String permiso) puede;
  final VoidCallback alCambiar;
  final bool conEstado;

  Future<void> _verificar(BuildContext context, bool efectivo) async {
    final obs = await pedirTexto(
      context,
      titulo: efectivo ? 'La corrección funcionó' : 'La corrección no funcionó',
      etiqueta: 'Por qué lo concluye',
      ayuda: 'Se compara con una medición tomada después de aplicar.',
      minimo: 10,
      confirmar: 'Guardar verificación',
    );
    if (obs == null || !context.mounted) return;
    await _hacer(
      context,
      () => api.verificarTratamiento(
        (tratamiento['id'] as num).toInt(),
        efectivo: efectivo,
        observacion: obs,
      ),
      'Verificación guardada.',
      alCambiar,
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = tratamiento;
    final estado = '${t['estadoVisible'] ?? ''}';
    final calculo = mapa(t['calculo']);
    final unidad = '${t['unidad'] ?? ''}'.trim();
    String cantidad(Object? v) => '${numeroVisible(v)} $unidad'.trim();
    final epp = (t['epp'] as List? ?? const []).join(', ');
    final advertencias = (calculo['advertencias'] as List? ?? const []);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: AppTheme.background,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                t['producto'] == null
                    ? 'Corrección sin producto definido'
                    : 'Aplicar ${t['producto']}',
                style: const TextStyle(fontWeight: FontWeight.w800),
              ),
              if (conEstado)
                Text(
                  textoCorreccion(estado),
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    color: colorCorreccion(estado),
                  ),
                ),
              if (t['cantidadRecomendada'] != null)
                Text(
                  [
                    'Propuesto ${cantidad(t['cantidadRecomendada'])}',
                    if (t['cantidadAutorizada'] != null)
                      'autorizado ${cantidad(t['cantidadAutorizada'])}',
                    if (t['cantidadAplicada'] != null)
                      'aplicado ${cantidad(t['cantidadAplicada'])}',
                    if (t['escalonado'] == true) 'por etapas',
                  ].join(' · '),
                ),
              if (t['motivoRevision'] != null) Text('${t['motivoRevision']}'),
              if (calculo['formulaTexto'] != null)
                Text(
                  'Cálculo: ${_conComa('${calculo['formulaTexto']}')} (fórmula v${t['formulaVersion']}, ${numeroVisible(t['volumenUsadoM3'])} m³)',
                  style: const TextStyle(
                    fontSize: 12,
                    color: AppTheme.textMuted,
                  ),
                ),
              if (epp.isNotEmpty)
                Text(
                  'Protección: $epp',
                  style: const TextStyle(
                    fontSize: 12,
                    color: AppTheme.textMuted,
                  ),
                ),
              for (final a in advertencias)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Icon(
                        Icons.warning_amber_rounded,
                        size: 16,
                        color: AppTheme.red,
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          '$a',
                          style: const TextStyle(
                            fontSize: 12.5,
                            color: AppTheme.red,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              if (t['observacionVerificacion'] != null)
                Text('Verificación: ${t['observacionVerificacion']}'),
            ],
          ),
        ),
        if (PasosCorreccion.aplica(estado)) ...[
          const SizedBox(height: 12),
          PasosCorreccion(estado),
        ],
        if (estado == 'PENDIENTE_APROBACION' &&
            puede('piscinas.aprobar_tratamiento')) ...[
          const SizedBox(height: 12),
          Align(
            alignment: Alignment.centerLeft,
            child: FilledButton(
              onPressed: () async {
                final ok = await confirmar(
                  context,
                  titulo: 'Autorizar corrección',
                  mensaje:
                      'Se autoriza aplicar ${cantidad(t['cantidadRecomendada'])} de ${t['producto']} y queda la tarea para el trabajador.',
                  accion: 'Autorizar',
                );
                if (!ok || !context.mounted) return;
                await _hacer(
                  context,
                  () => api.aprobarTratamiento((t['id'] as num).toInt()),
                  'Corrección autorizada.',
                  alCambiar,
                );
              },
              child: const Text('Autorizar corrección'),
            ),
          ),
        ],
        if (estado == 'PENDIENTE_VERIFICACION' &&
            puede('piscinas.verificar')) ...[
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              FilledButton(
                onPressed: () => _verificar(context, true),
                child: const Text('Funcionó'),
              ),
              OutlinedButton(
                onPressed: () => _verificar(context, false),
                child: const Text('No funcionó'),
              ),
            ],
          ),
        ],
      ],
    );
  }
}

/// El cálculo llega escrito con punto decimal ("178.5 g").
String _conComa(String s) =>
    s.replaceAllMapped(RegExp(r'(\d)\.(\d)'), (m) => '${m[1]},${m[2]}');

/// Los tres pasos de una corrección: autorizar, aplicar y verificar.
class PasosCorreccion extends StatelessWidget {
  const PasosCorreccion(this.estado, {super.key});

  final String estado;

  static bool aplica(String estado) =>
      correccionesAbiertas.contains(estado) ||
      estado == 'VERIFICADO_EFECTIVO' ||
      estado == 'NO_EFECTIVO';

  /// Paso en el que va (0 a 2); 3 si ya terminó.
  static int paso(String estado) => switch (estado) {
    'AUTORIZADO' => 1,
    'PENDIENTE_VERIFICACION' => 2,
    'VERIFICADO_EFECTIVO' || 'NO_EFECTIVO' => 3,
    _ => 0,
  };

  @override
  Widget build(BuildContext context) {
    final actual = paso(estado);
    final textos = [
      estado == 'REVISION_TECNICA' ? 'Revisar y autorizar' : 'Autorizar',
      'Aplicar el producto',
      'Verificar con otra medición',
    ];
    return Wrap(
      spacing: 18,
      runSpacing: 8,
      children: [
        for (var i = 0; i < textos.length; i++)
          Semantics(
            label:
                'Paso ${i + 1}: ${textos[i]}. ${i < actual
                    ? 'Hecho'
                    : i == actual
                    ? 'En este paso'
                    : 'Falta'}',
            excludeSemantics: true,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                CircleAvatar(
                  radius: 11,
                  backgroundColor: i < actual
                      ? AppTheme.primary
                      : i == actual
                      ? AppTheme.accent
                      : Colors.grey.shade300,
                  child: i < actual
                      ? const Icon(Icons.check, size: 14, color: Colors.white)
                      : Text(
                          '${i + 1}',
                          style: const TextStyle(
                            fontSize: 11.5,
                            fontWeight: FontWeight.w800,
                            color: AppTheme.text,
                          ),
                        ),
                ),
                const SizedBox(width: 7),
                Flexible(
                  child: Text(
                    textos[i],
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: i == actual
                          ? FontWeight.w800
                          : FontWeight.w500,
                      color: i == actual ? AppTheme.text : AppTheme.textMuted,
                    ),
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

class _Marco extends StatelessWidget {
  const _Marco({required this.hijos, this.color});

  final List<Widget> hijos;
  final Color? color;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(14),
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(16),
      border: Border.all(
        color: color?.withValues(alpha: 0.45) ?? Colors.grey.shade300,
      ),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: hijos,
    ),
  );
}

Future<void> _hacer(
  BuildContext context,
  Future<void> Function() accion,
  String exito,
  VoidCallback alCambiar,
) async {
  var bien = false;
  await ejecutarAccion(context, () async {
    await accion();
    bien = true;
  }, exito: exito);
  if (bien) alCambiar();
}
