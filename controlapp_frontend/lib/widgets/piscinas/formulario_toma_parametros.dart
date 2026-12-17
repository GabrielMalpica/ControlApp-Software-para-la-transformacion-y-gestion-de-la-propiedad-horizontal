import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Formulario de la toma de parámetros, igual para el cierre de una tarea de
/// piscina (operario, supervisor, jefe o gerente), la medición suelta y la
/// toma registrada después. Una sección por piscina (una tarea en una zona
/// con varias piscinas pide todas); cada parámetro se mide o se marca "No se
/// pudo medir" con su motivo. La bitácora del día (Res. 234 de 2026, art. 16)
/// es opcional.
///
/// No tiene scroll propio: va dentro de la página que lo contiene. Los datos
/// quedan en [capturas]; quien lo usa valida con [erroresToma] y envía
/// `captura.toJson()`.
class FormularioTomaParametros extends StatelessWidget {
  const FormularioTomaParametros({
    super.key,
    required this.capturas,
    this.mostrarErrores = false,
    this.exigirMotivo = true,
    this.conBitacora = true,
    this.deAntes = false,
    this.onCambio,
  });

  final List<CapturaTomaPiscina> capturas;
  final bool mostrarErrores;

  /// Es una toma de una fecha pasada (registrada después o corregida): si ya
  /// hay una más reciente, no abre alertas.
  final bool deAntes;

  /// En la toma de una tarea, lo no medido lleva motivo.
  final bool exigirMotivo;
  final bool conBitacora;
  final VoidCallback? onCambio;

  @override
  Widget build(BuildContext context) {
    if (capturas.isEmpty) {
      return const _Aviso(
        icono: Icons.info_outline,
        texto:
            'No hay piscinas para medir en este lugar. Avísele al gerente: la piscina pudo cambiar de lugar.',
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final c in capturas) ...[
          _SeccionPiscina(
            key: ValueKey('toma-${c.formulario.piscinaId}'),
            captura: c,
            mostrarErrores: mostrarErrores,
            exigirMotivo: exigirMotivo,
            conBitacora: conBitacora,
            varias: capturas.length > 1,
            onCambio: onCambio,
          ),
          const SizedBox(height: 12),
        ],
        AvisoSeCreara(capturas: capturas, deAntes: deAntes),
      ],
    );
  }
}

/// Antes de enviar: qué lecturas están fuera de rango y qué va a abrir el
/// sistema por cada una. La evaluación oficial la hace el servidor.
class AvisoSeCreara extends StatelessWidget {
  const AvisoSeCreara({
    super.key,
    required this.capturas,
    this.deAntes = false,
  });

  final List<CapturaTomaPiscina> capturas;
  final bool deAntes;

  @override
  Widget build(BuildContext context) {
    final fuera = [
      for (final c in capturas)
        for (final l in c.lecturas)
          if (l.dentroDelRango == false) (c.formulario.nombre, l),
    ];
    if (fuera.isEmpty) return const SizedBox.shrink();
    const color = Color(0xFFB7791F);
    return Semantics(
      liveRegion: true,
      child: Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: Color.lerp(Colors.white, color, 0.08),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: color.withValues(alpha: 0.4)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Qué se creará al guardar',
              style: TextStyle(fontWeight: FontWeight.w800),
            ),
            for (final (piscina, l) in fuera)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Icon(
                      Icons.warning_amber_rounded,
                      size: 18,
                      color: color,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Alerta de ${l.parametro.nombre}'
                        '${capturas.length > 1 ? ' en $piscina' : ''}: '
                        '${l.parametro.valorConUnidad(l.numero)} · ${conMinuscula(l.parametro.rangoTexto)}',
                      ),
                    ),
                  ],
                ),
              ),
            const SizedBox(height: 8),
            Text(
              deAntes
                  ? 'Si ya hay una medición más reciente, queda solo en el historial y no abre alertas.'
                  : 'No hay que crearla aparte; si ya hay una abierta, se actualiza. Si el químico tiene fórmula validada, también se propone cuánto aplicar. Después se mide de nuevo para verificar.',
              style: const TextStyle(fontSize: 12.5, color: AppTheme.textMuted),
            ),
          ],
        ),
      ),
    );
  }
}

class _SeccionPiscina extends StatefulWidget {
  const _SeccionPiscina({
    super.key,
    required this.captura,
    required this.mostrarErrores,
    required this.exigirMotivo,
    required this.conBitacora,
    required this.varias,
    this.onCambio,
  });

  final CapturaTomaPiscina captura;
  final bool mostrarErrores;
  final bool exigirMotivo;
  final bool conBitacora;
  final bool varias;
  final VoidCallback? onCambio;

  @override
  State<_SeccionPiscina> createState() => _SeccionPiscinaState();
}

class _SeccionPiscinaState extends State<_SeccionPiscina> {
  late final TextEditingController _observaciones = TextEditingController(
    text: widget.captura.observaciones,
  );

  @override
  void dispose() {
    _observaciones.dispose();
    super.dispose();
  }

  void _cambio() {
    setState(() {});
    widget.onCambio?.call();
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.captura;
    final f = c.formulario;
    final medidos = c.lecturas
        .where((l) => l.estado != EstadoDato.medido || l.numero != null)
        .length;
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.grey.shade300),
      ),
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              CircleAvatar(
                backgroundColor: Colors.blue.withValues(alpha: 0.12),
                child: Icon(
                  f.tipo == 'JACUZZI' ? Icons.hot_tub : Icons.pool,
                  color: Colors.blue.shade700,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      f.nombre,
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 17,
                      ),
                    ),
                    Text(
                      c.lecturas.isEmpty
                          ? 'Sin parámetros configurados'
                          : '$medidos de ${c.lecturas.length} parámetros listos',
                      style: const TextStyle(
                        fontSize: 12,
                        color: AppTheme.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
              if (f.yaRegistrada)
                const PildoraToma(
                  texto: 'Ya registrada',
                  color: AppTheme.green,
                ),
            ],
          ),
          if (widget.varias)
            const Padding(
              padding: EdgeInsets.only(top: 6),
              child: Text(
                'Esta actividad cubre varias piscinas: llene cada una.',
                style: TextStyle(fontSize: 12, color: AppTheme.textMuted),
              ),
            ),
          const SizedBox(height: 12),
          if (c.lecturas.isEmpty)
            const _Aviso(
              icono: Icons.warning_amber_rounded,
              texto:
                  'Esta piscina no tiene parámetros configurados: puede cerrar la actividad y la toma quedará pendiente hasta que el gerente indique qué se mide.',
            ),
          for (final l in c.lecturas) ...[
            _TarjetaParametro(
              key: ValueKey('param-${f.piscinaId}-${l.parametro.id}'),
              lectura: l,
              mostrarErrores: widget.mostrarErrores,
              exigirMotivo: widget.exigirMotivo,
              onCambio: _cambio,
            ),
            const SizedBox(height: 8),
          ],
          if (widget.conBitacora) ...[
            const SizedBox(height: 4),
            _BitacoraDelDia(
              bitacora: c.bitacora,
              mostrarErrores: widget.mostrarErrores,
              onCambio: _cambio,
            ),
          ],
          const SizedBox(height: 8),
          TextField(
            controller: _observaciones,
            minLines: 1,
            maxLines: 3,
            decoration: _decoracion('Observaciones de esta piscina (opcional)'),
            onChanged: (v) {
              c.observaciones = v;
              widget.onCambio?.call();
            },
          ),
        ],
      ),
    );
  }
}

class _TarjetaParametro extends StatefulWidget {
  const _TarjetaParametro({
    super.key,
    required this.lectura,
    required this.mostrarErrores,
    required this.exigirMotivo,
    required this.onCambio,
  });

  final LecturaCaptura lectura;
  final bool mostrarErrores;
  final bool exigirMotivo;
  final VoidCallback onCambio;

  @override
  State<_TarjetaParametro> createState() => _TarjetaParametroState();
}

class _TarjetaParametroState extends State<_TarjetaParametro> {
  late final TextEditingController _valor = TextEditingController(
    text: widget.lectura.valor,
  );
  late final TextEditingController _motivo = TextEditingController(
    text: widget.lectura.motivo,
  );

  @override
  void dispose() {
    _valor.dispose();
    _motivo.dispose();
    super.dispose();
  }

  void _estado(EstadoDato e) {
    widget.lectura.estado = e;
    widget.onCambio();
  }

  @override
  Widget build(BuildContext context) {
    final l = widget.lectura;
    final p = l.parametro;
    final error = widget.mostrarErrores
        ? l.errorCon(exigirMotivo: widget.exigirMotivo)
        : null;
    final dentro = l.dentroDelRango;
    final ultima = p.ultimaLectura;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppTheme.background,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: error != null ? AppTheme.red : Colors.grey.shade300,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  p.titulo,
                  style: const TextStyle(
                    fontWeight: FontWeight.w800,
                    fontSize: 15,
                  ),
                ),
              ),
              if (dentro != null)
                PildoraToma(
                  texto: dentro ? 'Dentro del rango' : 'Fuera del rango',
                  color: dentro ? AppTheme.green : AppTheme.red,
                ),
            ],
          ),
          const SizedBox(height: 2),
          Text(
            p.rangoTexto,
            style: const TextStyle(fontSize: 12, color: AppTheme.textMuted),
          ),
          if (ultima != null && ultima['valor'] != null)
            Text(
              'Última: ${p.valorConUnidad(ultima['valor'])} · ${formatoFecha(ultima['fechaHora'], conHora: true)}',
              style: const TextStyle(fontSize: 12, color: AppTheme.textMuted),
            ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: [
              ChoiceChip(
                label: const Text('Lo medí'),
                selected: l.estado == EstadoDato.medido,
                onSelected: (_) => _estado(EstadoDato.medido),
              ),
              ChoiceChip(
                label: const Text('No se pudo medir'),
                selected: l.estado == EstadoDato.noMedido,
                onSelected: (_) => _estado(EstadoDato.noMedido),
              ),
              ChoiceChip(
                label: const Text('Dio inválido'),
                selected: l.estado == EstadoDato.invalido,
                onSelected: (_) => _estado(EstadoDato.invalido),
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (l.estado == EstadoDato.medido)
            TextField(
              controller: _valor,
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp(r'[0-9.,]')),
              ],
              decoration: _decoracion(
                'Resultado',
                sufijo: unidadVisible(p.nombre, p.unidad),
                error: error,
              ),
              onChanged: (v) {
                l.valor = v;
                widget.onCambio();
              },
            )
          else
            TextField(
              controller: _motivo,
              decoration: _decoracion(
                l.estado == EstadoDato.invalido
                    ? '¿Qué pasó con el resultado?'
                    : '¿Por qué no se pudo medir?',
                error: error,
              ),
              onChanged: (v) {
                l.motivo = v;
                widget.onCambio();
              },
            ),
        ],
      ),
    );
  }
}

class _BitacoraDelDia extends StatefulWidget {
  const _BitacoraDelDia({
    required this.bitacora,
    required this.mostrarErrores,
    required this.onCambio,
  });

  final BitacoraOperacion bitacora;
  final bool mostrarErrores;
  final VoidCallback onCambio;

  @override
  State<_BitacoraDelDia> createState() => _BitacoraDelDiaState();
}

class _BitacoraDelDiaState extends State<_BitacoraDelDia> {
  late final BitacoraOperacion b = widget.bitacora;
  late final _banistas = TextEditingController(text: b.banistas);
  late final _retroMin = TextEditingController(text: b.retrolavadoMin);
  late final _horasBomba = TextEditingController(text: b.horasBomba);
  late final _agua = TextEditingController(text: b.aguaReposicionM3);
  late final _presion = TextEditingController(text: b.presionFiltro);
  late final _averias = TextEditingController(text: b.averias);
  late final _mantenimientos = TextEditingController(text: b.mantenimientos);

  @override
  void dispose() {
    for (final c in [
      _banistas,
      _retroMin,
      _horasBomba,
      _agua,
      _presion,
      _averias,
      _mantenimientos,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  Widget _numero(
    String etiqueta,
    TextEditingController c,
    void Function(String) asignar, {
    String? sufijo,
    bool entero = false,
  }) {
    return TextField(
      controller: c,
      keyboardType: TextInputType.numberWithOptions(decimal: !entero),
      inputFormatters: [
        FilteringTextInputFormatter.allow(
          RegExp(entero ? r'[0-9]' : r'[0-9.,]'),
        ),
      ],
      decoration: _decoracion(etiqueta, sufijo: sufijo),
      onChanged: (v) {
        asignar(v);
        widget.onCambio();
      },
    );
  }

  Widget _siNo(String etiqueta, bool? valor, void Function(bool?) asignar) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(etiqueta, style: const TextStyle(fontWeight: FontWeight.w600)),
        const SizedBox(height: 4),
        Wrap(
          spacing: 8,
          children: [
            ChoiceChip(
              label: const Text('Sí'),
              selected: valor == true,
              onSelected: (s) {
                asignar(s ? true : null);
                widget.onCambio();
              },
            ),
            ChoiceChip(
              label: const Text('No'),
              selected: valor == false,
              onSelected: (s) {
                asignar(s ? false : null);
                widget.onCambio();
              },
            ),
          ],
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final error = widget.mostrarErrores ? b.error : null;
    // El fondo va en el Material (no en una caja) para que el ExpansionTile
    // pinte su efecto al tocarlo.
    return Material(
      color: AppTheme.background,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(
          color: error != null ? AppTheme.red : Colors.grey.shade300,
        ),
      ),
      child: Theme(
        data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
        child: ExpansionTile(
          initiallyExpanded: !b.vacia,
          leading: const Icon(Icons.menu_book_outlined),
          title: const Text(
            'Bitácora del día',
            style: TextStyle(fontWeight: FontWeight.w700),
          ),
          subtitle: Text(
            error ??
                'Bañistas, retrolavado, bomba, agua repuesta y averías (opcional)',
            style: TextStyle(
              fontSize: 12,
              color: error != null ? AppTheme.red : AppTheme.textMuted,
            ),
          ),
          // Arriba deja sitio a la etiqueta flotante de la primera fila de
          // campos: sin él queda cortada contra el título de la sección.
          childrenPadding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
          children: [
            LayoutBuilder(
              builder: (context, constraints) {
                final columnas = constraints.maxWidth >= 560 ? 2 : 1;
                final ancho =
                    (constraints.maxWidth - (columnas - 1) * 12) / columnas;
                final campos = <Widget>[
                  _numero(
                    'Bañistas del día',
                    _banistas,
                    (v) => b.banistas = v,
                    entero: true,
                  ),
                  _numero(
                    'Horas de bomba encendida',
                    _horasBomba,
                    (v) => b.horasBomba = v,
                    sufijo: 'h',
                  ),
                  _numero(
                    'Agua de reposición',
                    _agua,
                    (v) => b.aguaReposicionM3 = v,
                    sufijo: 'm³',
                  ),
                  _numero(
                    'Presión del filtro',
                    _presion,
                    (v) => b.presionFiltro = v,
                    sufijo: 'psi',
                  ),
                  _siNo(
                    '¿Se hizo retrolavado?',
                    b.retrolavado,
                    (v) => setState(() => b.retrolavado = v),
                  ),
                  if (b.retrolavado == true)
                    _numero(
                      'Minutos de retrolavado',
                      _retroMin,
                      (v) => b.retrolavadoMin = v,
                      entero: true,
                      sufijo: 'min',
                    ),
                  _siNo(
                    '¿Se ve el fondo?',
                    b.fondoVisible,
                    (v) => setState(() => b.fondoVisible = v),
                  ),
                ];
                return Wrap(
                  spacing: 12,
                  runSpacing: 12,
                  children: [
                    for (final c in campos) SizedBox(width: ancho, child: c),
                  ],
                );
              },
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _averias,
              minLines: 1,
              maxLines: 3,
              decoration: _decoracion('Averías encontradas'),
              onChanged: (v) {
                b.averias = v;
                widget.onCambio();
              },
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _mantenimientos,
              minLines: 1,
              maxLines: 3,
              decoration: _decoracion('Mantenimientos hechos'),
              onChanged: (v) {
                b.mantenimientos = v;
                widget.onCambio();
              },
            ),
          ],
        ),
      ),
    );
  }
}

/// Píldora de estado con la misma forma que los conteos de Inventario.
class PildoraToma extends StatelessWidget {
  const PildoraToma({super.key, required this.texto, required this.color});

  final String texto;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: color.withValues(alpha: 0.25)),
      ),
      child: Text(
        texto,
        style: TextStyle(
          color: color,
          fontWeight: FontWeight.w800,
          fontSize: 12,
        ),
      ),
    );
  }
}

class _Aviso extends StatelessWidget {
  const _Aviso({required this.icono, required this.texto});

  final IconData icono;
  final String texto;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFFFF8DB),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFFF2D27A)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icono, color: const Color(0xFF8A6100)),
          const SizedBox(width: 10),
          Expanded(child: Text(texto)),
        ],
      ),
    );
  }
}

InputDecoration _decoracion(String etiqueta, {String? sufijo, String? error}) {
  return InputDecoration(
    labelText: etiqueta,
    suffixText: sufijo,
    errorText: error,
    filled: true,
    fillColor: Colors.white,
    isDense: true,
    border: OutlineInputBorder(
      borderRadius: BorderRadius.circular(12),
      borderSide: BorderSide(color: Colors.grey.shade300),
    ),
    enabledBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(12),
      borderSide: BorderSide(color: Colors.grey.shade300),
    ),
  );
}
