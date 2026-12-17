import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

const Color ambarPiscinas = Color(0xFFB7791F);

/// "hoy · 7:30 a. m.", "ayer · 4:10 p. m." o "12 dic 2026 · 7:30 a. m.".
String momentoVisible(DateTime fecha, {DateTime? ahora}) {
  final hoy = ahora ?? DateTime.now();
  final dias = DateTime(
    hoy.year,
    hoy.month,
    hoy.day,
  ).difference(DateTime(fecha.year, fecha.month, fecha.day)).inDays;
  final cuando = switch (dias) {
    0 => 'hoy',
    1 => 'ayer',
    _ => DateFormat('d MMM y', 'es').format(fecha),
  };
  return '$cuando · ${DateFormat('h:mm a', 'es').format(fecha)}';
}

/// Ícono y color de un parámetro según su nombre. Solo es apariencia: los
/// parámetros los crea la empresa y uno desconocido lleva la gota.
({IconData icono, Color color}) aspectoParametro(String nombre) {
  final n = nombre.toLowerCase();
  bool es(List<String> claves) => claves.any(n.contains);
  if (es(const ['turbi'])) {
    return (icono: Icons.waves_rounded, color: const Color(0xFFC2641C));
  }
  if (es(const ['temperatura'])) {
    return (icono: Icons.thermostat_rounded, color: const Color(0xFFC0392B));
  }
  if (es(const ['orp', 'redox', 'potencial'])) {
    return (icono: Icons.bolt_rounded, color: ambarPiscinas);
  }
  if (es(const ['transparencia', 'color', 'aspecto', 'visibilidad'])) {
    return (icono: Icons.visibility_outlined, color: const Color(0xFF2563A8));
  }
  if (es(const ['alcalinidad', 'langelier', 'saturación'])) {
    return (icono: Icons.balance_rounded, color: const Color(0xFF4B7A2B));
  }
  if (es(const ['dureza', 'calcio'])) {
    return (icono: Icons.grain_rounded, color: const Color(0xFF6B7280));
  }
  if (es(const ['cianúrico', 'cianurico', 'estabilizador'])) {
    return (icono: Icons.shield_outlined, color: const Color(0xFF0F766E));
  }
  if (es(const ['total', 'combinado', 'cloramina'])) {
    return (icono: Icons.biotech_outlined, color: const Color(0xFF6D4BA3));
  }
  if (es(const ['cloro', 'bromo', 'desinfectante'])) {
    return (icono: Icons.science_outlined, color: const Color(0xFF2563A8));
  }
  return (icono: Icons.water_drop_outlined, color: AppTheme.secondary);
}

/// Cuadrito con el ícono de un parámetro o aviso sobre un tinte suave.
class IconoPanel extends StatelessWidget {
  const IconoPanel(
    this.icono, {
    super.key,
    required this.color,
    this.lado = 34,
  });

  final IconData icono;
  final Color color;
  final double lado;

  @override
  Widget build(BuildContext context) => Container(
    width: lado,
    height: lado,
    decoration: BoxDecoration(
      color: color.withValues(alpha: 0.12),
      borderRadius: BorderRadius.circular(9),
    ),
    child: Icon(icono, size: lado * 0.55, color: color),
  );
}

/// Tarjeta blanca del panel con título y acciones a la derecha. No tiene
/// scroll propio.
class TarjetaPanel extends StatelessWidget {
  const TarjetaPanel({
    super.key,
    required this.titulo,
    this.contador,
    this.acciones = const [],
    required this.child,
    this.relleno = const EdgeInsets.all(16),
    this.pie,
    this.alto,
  });

  final String titulo;

  /// Número en un círculo junto al título (alertas activas).
  final int? contador;
  final List<Widget> acciones;
  final Widget child;

  /// Margen interior del contenido (la tabla va de borde a borde).
  final EdgeInsets relleno;
  final Widget? pie;

  /// Alto fijo para emparejar tarjetas vecinas; el contenido ocupa el resto.
  final double? alto;

  @override
  Widget build(BuildContext context) {
    final cuerpo = Padding(padding: relleno, child: child);
    return Container(
      height: alto,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: Colors.grey.shade300),
      ),
      child: Material(
        type: MaterialType.transparency,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: alto == null ? MainAxisSize.min : MainAxisSize.max,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 14, 12, 0),
              child: Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 12,
                runSpacing: 8,
                children: [
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(
                        child: Semantics(
                          header: true,
                          child: Text(
                            titulo,
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ),
                      ),
                      if ((contador ?? 0) > 0) ...[
                        const SizedBox(width: 8),
                        InsigniaConteo(contador!),
                      ],
                    ],
                  ),
                  if (acciones.isNotEmpty)
                    Wrap(spacing: 8, runSpacing: 8, children: acciones),
                ],
              ),
            ),
            if (alto == null) cuerpo else Expanded(child: cuerpo),
            if (pie != null) ...[
              Divider(height: 1, color: Colors.grey.shade200),
              pie!,
            ],
          ],
        ),
      ),
    );
  }
}

/// Conteo de avisos (alertas) en ámbar.
class InsigniaConteo extends StatelessWidget {
  const InsigniaConteo(this.total, {super.key, this.sobreOscuro = false});

  final int total;
  final bool sobreOscuro;

  @override
  Widget build(BuildContext context) => Container(
    constraints: const BoxConstraints(minWidth: 22),
    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
    decoration: BoxDecoration(
      color: sobreOscuro
          ? Colors.white.withValues(alpha: 0.16)
          : AppTheme.accent.withValues(alpha: 0.28),
      borderRadius: BorderRadius.circular(99),
    ),
    child: Text(
      total > 99 ? '99+' : '$total',
      textAlign: TextAlign.center,
      style: TextStyle(
        fontSize: 12,
        fontWeight: FontWeight.w800,
        color: sobreOscuro ? AppTheme.accent : const Color(0xFF7A4E0B),
      ),
    ),
  );
}

/// Calidad del agua: una tarjeta por parámetro, tantas por fila como quepan.
class RejillaParametros extends StatelessWidget {
  const RejillaParametros({
    super.key,
    required this.parametros,
    this.ultimaMedicion,
    this.seleccionado,
    this.onTap,
  });

  final List<ParametroPanel> parametros;

  /// Para avisar cuándo se midió lo que no se midió en la última toma.
  final DateTime? ultimaMedicion;
  final int? seleccionado;
  final void Function(ParametroPanel)? onTap;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, c) {
        const espacio = 12.0;
        // Con letra grande caben menos por fila.
        final minimo = MediaQuery.textScalerOf(context).scale(158);
        final caben = ((c.maxWidth + espacio) / (minimo + espacio)).floor();
        final columnas = caben.clamp(1, 6);
        // Con pocos parámetros las tarjetas crecen, pero no más de un tercio.
        final porFila = parametros.length < columnas && columnas > 2
            ? parametros.length.clamp(3, columnas)
            : columnas;
        final ancho = (c.maxWidth - (porFila - 1) * espacio) / porFila;
        // Por filas, para que las tarjetas de una misma fila queden parejas.
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (var i = 0; i < parametros.length; i += porFila) ...[
              if (i > 0) const SizedBox(height: espacio),
              IntrinsicHeight(
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (final (j, p)
                        in parametros.skip(i).take(porFila).indexed) ...[
                      if (j > 0) const SizedBox(width: espacio),
                      SizedBox(
                        width: ancho,
                        child: TarjetaParametro(
                          parametro: p,
                          ultimaMedicion: ultimaMedicion,
                          seleccionada: p.parametroId == seleccionado,
                          onTap: onTap == null ? null : () => onTap!(p),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ],
        );
      },
    );
  }
}

class TarjetaParametro extends StatelessWidget {
  const TarjetaParametro({
    super.key,
    required this.parametro,
    this.ultimaMedicion,
    this.seleccionada = false,
    this.onTap,
  });

  final ParametroPanel parametro;
  final DateTime? ultimaMedicion;
  final bool seleccionada;
  final VoidCallback? onTap;

  static String estadoDe(ParametroPanel p) {
    if (p.valor == null) return 'Sin medir';
    if (p.fuera) {
      return switch (p.lado) {
        'ALTO' => 'Por encima del rango',
        'BAJO' => 'Por debajo del rango',
        _ => 'En atención',
      };
    }
    return p.semaforo == 'VERDE' ? 'En rango' : 'Sin evaluar';
  }

  @override
  Widget build(BuildContext context) {
    final p = parametro;
    final aspecto = aspectoParametro(p.nombre);
    final fuera = p.fuera;
    final bien = p.semaforo == 'VERDE' && p.valor != null;
    final color = fuera ? colorSemaforo(p.semaforo) : AppTheme.text;
    final estado = estadoDe(p);
    // Solo se dice la fecha si no es de la última medición.
    final anterior =
        p.fechaHora != null &&
        ultimaMedicion != null &&
        ultimaMedicion!.difference(p.fechaHora!).inMinutes.abs() > 1;
    final rango = rangoVisible(p.minimo, p.maximo);
    final nota = [
      if (!bien) estado,
      if (anterior) momentoVisible(p.fechaHora!),
    ].join(' · ');
    return Semantics(
      button: onTap != null,
      label:
          '${p.nombre}: ${p.valor == null ? 'sin medir' : '${numeroVisible(p.valor)} ${p.unidad}'.trim()}. $estado. $rango.'
          '${anterior ? ' Medido ${momentoVisible(p.fechaHora!)}.' : ''}',
      excludeSemantics: true,
      child: Material(
        color: fuera ? Color.lerp(Colors.white, color, 0.045) : Colors.white,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(
            color: fuera
                ? color.withValues(alpha: 0.55)
                : seleccionada
                ? AppTheme.primary.withValues(alpha: 0.55)
                : Colors.grey.shade300,
            width: seleccionada ? 1.6 : 1,
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(14, 12, 12, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    IconoPanel(
                      aspecto.icono,
                      color: fuera ? color : aspecto.color,
                      lado: 30,
                    ),
                    const SizedBox(width: 9),
                    Expanded(
                      child: Text(
                        p.nombre,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 13.5,
                          height: 1.2,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: FittedBox(
                        alignment: Alignment.centerLeft,
                        fit: BoxFit.scaleDown,
                        child: Text.rich(
                          TextSpan(
                            children: [
                              TextSpan(
                                text: numeroVisible(p.valor),
                                style: TextStyle(
                                  fontSize: 25,
                                  height: 1.15,
                                  letterSpacing: -0.6,
                                  fontWeight: FontWeight.w800,
                                  color: p.valor == null
                                      ? AppTheme.textMuted
                                      : color,
                                ),
                              ),
                              if (p.unidad.isNotEmpty && p.valor != null)
                                TextSpan(
                                  text: ' ${p.unidad}',
                                  style: TextStyle(
                                    fontSize: 13,
                                    color: fuera ? color : AppTheme.textMuted,
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Icon(
                      p.valor == null
                          ? Icons.remove_circle_outline
                          : fuera
                          ? Icons.warning_amber_rounded
                          : bien
                          ? Icons.check_circle_outline
                          : Icons.help_outline,
                      size: 19,
                      color: fuera
                          ? color
                          : bien
                          ? AppTheme.green
                          : AppTheme.textMuted,
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  rango,
                  style: const TextStyle(
                    fontSize: 12,
                    color: AppTheme.textMuted,
                  ),
                ),
                if (nota.isNotEmpty)
                  Text(
                    nota,
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: fuera ? FontWeight.w700 : FontWeight.w400,
                      color: fuera ? color : AppTheme.textMuted,
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Fila de un aviso (parámetro fuera de rango o químico por acabarse).
class FilaAlerta extends StatelessWidget {
  const FilaAlerta({
    super.key,
    required this.icono,
    required this.color,
    required this.titulo,
    required this.detalle,
    this.nota,
    this.onTap,
  });

  factory FilaAlerta.parametro(AlertaPanel a, {VoidCallback? onTap}) =>
      FilaAlerta(
        icono: Icons.warning_amber_rounded,
        color: colorSemaforo(a.nivel),
        titulo: a.titulo,
        detalle: a.detalle,
        nota: switch (a.tratamiento) {
          'PENDIENTE_APROBACION' => 'Corrección por autorizar',
          'REVISION_TECNICA' => 'En revisión técnica',
          'AUTORIZADO' => 'Corrección en curso',
          _ => null,
        },
        onTap: onTap,
      );

  factory FilaAlerta.quimico(
    QuimicoBajo q, {
    String? conjunto,
    VoidCallback? onTap,
  }) => FilaAlerta(
    icono: Icons.inventory_2_outlined,
    color: ambarPiscinas,
    titulo: 'Quedan pocas existencias',
    detalle: [
      ?conjunto,
      q.nombre,
      '${numeroVisible(q.cantidad)} ${q.unidad}'.trim(),
      'mínimo ${numeroVisible(q.minimo)}',
    ].join(' · '),
    onTap: onTap,
  );

  final IconData icono;
  final Color color;
  final String titulo;
  final String detalle;
  final String? nota;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Material(
    type: MaterialType.transparency,
    child: InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 11),
        child: Row(
          children: [
            IconoPanel(icono, color: color),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    titulo,
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  if (detalle.isNotEmpty)
                    Text(
                      detalle,
                      style: const TextStyle(
                        fontSize: 12.5,
                        color: AppTheme.textMuted,
                      ),
                    ),
                  if (nota != null)
                    Text(
                      nota!,
                      style: const TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w700,
                        color: AppTheme.primary,
                      ),
                    ),
                ],
              ),
            ),
            if (onTap != null)
              const Icon(Icons.chevron_right, color: AppTheme.textMuted),
          ],
        ),
      ),
    ),
  );
}

/// Resultado de una medición tal como lo manda el servidor: "1,8 mg/L",
/// "7,4" o por qué no hay valor ("No medido").
String resultadoVisible(Map<String, dynamic> r) => r['valor'] == null
    ? etiquetaEstado('${r['estadoDato']}')
    : '${numeroVisible(r['valor'])} ${unidadVisible(r['parametro'], r['unidad'])}'
          .trim();

/// "En rango", "Fuera de rango", "Crítico" o "Sin evaluar" de una medición.
class EstadoMedicion extends StatelessWidget {
  const EstadoMedicion(this.medicion, {super.key});

  final MedicionVista medicion;

  static String texto(MedicionVista m) => m.anulada
      ? 'Anulada'
      : switch (m.semaforo) {
          'VERDE' => 'En rango',
          'AMARILLO' => 'Fuera de rango',
          'ROJO' => 'Crítico',
          _ => 'Sin evaluar',
        };

  @override
  Widget build(BuildContext context) {
    final m = medicion;
    final (IconData icono, Color color) = m.anulada
        ? (Icons.block, AppTheme.textMuted)
        : switch (m.semaforo) {
            'VERDE' => (Icons.check_circle_outline, AppTheme.green),
            'AMARILLO' ||
            'ROJO' => (Icons.warning_amber_rounded, colorSemaforo(m.semaforo)),
            _ => (Icons.help_outline, AppTheme.textMuted),
          };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(99),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icono, size: 15, color: color),
          const SizedBox(width: 5),
          Flexible(
            child: Text(
              texto(m),
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color: color,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Columna de la tabla de mediciones.
typedef ColumnaParametro = ({int id, String nombre, String unidad});

/// Columnas para mostrar esas mediciones: los parámetros de la piscina y los
/// que se midieron antes y ya no están configurados.
List<ColumnaParametro> columnasDe(
  List<ParametroPanel> parametros,
  List<MedicionVista> mediciones,
) {
  final out = <ColumnaParametro>[
    for (final p in parametros)
      (id: p.parametroId, nombre: p.nombre, unidad: p.unidad),
  ];
  final vistos = {for (final c in out) c.id};
  for (final m in mediciones) {
    for (final r in m.resultados) {
      if (vistos.add(r.parametroId)) {
        out.add((id: r.parametroId, nombre: r.parametro, unidad: r.unidad));
      }
    }
  }
  return out;
}

/// Mediciones con una columna por parámetro. Si las columnas no caben (celular
/// o muchos parámetros) pasa a filas apiladas: nunca se desplaza de lado.
class TablaMediciones extends StatelessWidget {
  const TablaMediciones({
    super.key,
    required this.mediciones,
    required this.columnas,
    required this.onVer,
    this.onCorregir,
    this.ahora,
  });

  final List<MedicionVista> mediciones;
  final List<ColumnaParametro> columnas;
  final void Function(MedicionVista) onVer;

  /// null si no puede corregir.
  final void Function(MedicionVista)? onCorregir;
  final DateTime? ahora;

  static const _anchoFecha = 158.0;
  static const _anchoEstado = 148.0;
  static const _anchoAccion = 52.0;
  static const _anchoParametro = 82.0;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, c) {
        final letra = MediaQuery.textScalerOf(context).scale(1);
        final necesario =
            (_anchoFecha + _anchoEstado + columnas.length * _anchoParametro) *
                letra +
            (onCorregir == null ? 0 : _anchoAccion);
        return necesario <= c.maxWidth ? _tabla(letra) : _apilada();
      },
    );
  }

  Widget _valor(ValorMedicion? v) {
    if (v == null) {
      return const Text('—', style: TextStyle(color: AppTheme.textMuted));
    }
    return Text(
      v.texto,
      overflow: TextOverflow.ellipsis,
      style: TextStyle(
        fontSize: v.medido ? 14 : 12,
        fontWeight: v.fuera ? FontWeight.w800 : FontWeight.w500,
        color: v.fuera
            ? colorSemaforo(v.semaforo)
            : v.medido
            ? AppTheme.text
            : AppTheme.textMuted,
      ),
    );
  }

  Widget _fecha(MedicionVista m) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    mainAxisSize: MainAxisSize.min,
    children: [
      Text.rich(
        TextSpan(
          children: [
            TextSpan(
              text: DateFormat('d MMM y', 'es').format(m.fechaHora),
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            TextSpan(
              text: ' · ${DateFormat('HH:mm').format(m.fechaHora)}',
              style: const TextStyle(color: AppTheme.textMuted),
            ),
          ],
        ),
      ),
      if (m.medidaPor != null || m.tardia)
        Text(
          [
            if (m.medidaPor != null) m.medidaPor!,
            if (m.tardia) 'registrada después',
          ].join(' · '),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 12, color: AppTheme.textMuted),
        ),
    ],
  );

  Widget _lapiz(MedicionVista m) =>
      onCorregir != null && m.corregible(ahora ?? DateTime.now())
      ? IconButton(
          tooltip: 'Corregir esta medición',
          visualDensity: VisualDensity.compact,
          onPressed: () => onCorregir!(m),
          icon: const Icon(Icons.edit_outlined, size: 18),
          color: AppTheme.textMuted,
        )
      : const SizedBox(width: 40, height: 40);

  Widget _tabla(double letra) {
    const titulo = TextStyle(
      fontSize: 12.5,
      fontWeight: FontWeight.w700,
      color: AppTheme.text,
    );
    Widget celda(Widget w, {double izq = 0}) =>
        Padding(padding: EdgeInsets.fromLTRB(izq, 10, 8, 10), child: w);
    return Table(
      defaultVerticalAlignment: TableCellVerticalAlignment.middle,
      columnWidths: {
        0: const FlexColumnWidth(1.9),
        for (var i = 0; i < columnas.length; i++)
          i + 1: const FlexColumnWidth(1),
        columnas.length + 1: FixedColumnWidth(_anchoEstado * letra),
        if (onCorregir != null)
          columnas.length + 2: const FixedColumnWidth(_anchoAccion),
      },
      children: [
        TableRow(
          decoration: BoxDecoration(
            color: AppTheme.background,
            border: Border.symmetric(
              horizontal: BorderSide(color: Colors.grey.shade200),
            ),
          ),
          children: [
            celda(const Text('Fecha y hora', style: titulo), izq: 16),
            for (final c in columnas)
              celda(
                // La unidad baja entera: "(mg/L)" no se parte en la barra.
                Wrap(
                  spacing: 4,
                  children: [
                    Text(c.nombre, style: titulo),
                    if (c.unidad.isNotEmpty)
                      Text(
                        '(${c.unidad})',
                        softWrap: false,
                        style: titulo.copyWith(
                          fontWeight: FontWeight.w400,
                          color: AppTheme.textMuted,
                        ),
                      ),
                  ],
                ),
              ),
            celda(const Text('Estado', style: titulo)),
            if (onCorregir != null) const SizedBox.shrink(),
          ],
        ),
        for (final m in mediciones)
          TableRow(
            decoration: BoxDecoration(
              border: Border(bottom: BorderSide(color: Colors.grey.shade200)),
            ),
            children: [
              TableRowInkWell(
                onTap: () => onVer(m),
                child: celda(_fecha(m), izq: 16),
              ),
              for (final c in columnas)
                TableRowInkWell(
                  onTap: () => onVer(m),
                  child: celda(_valor(m.valorDe(c.id))),
                ),
              TableRowInkWell(
                onTap: () => onVer(m),
                child: celda(
                  Align(
                    alignment: Alignment.centerLeft,
                    child: EstadoMedicion(m),
                  ),
                ),
              ),
              if (onCorregir != null) _lapiz(m),
            ],
          ),
      ],
    );
  }

  Widget _apilada() => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      for (final m in mediciones)
        InkWell(
          onTap: () => onVer(m),
          child: Container(
            padding: const EdgeInsets.fromLTRB(16, 10, 6, 10),
            decoration: BoxDecoration(
              border: Border(top: BorderSide(color: Colors.grey.shade200)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(child: _fecha(m)),
                    const SizedBox(width: 8),
                    EstadoMedicion(m),
                    _lapiz(m),
                  ],
                ),
                const SizedBox(height: 4),
                Wrap(
                  spacing: 14,
                  runSpacing: 4,
                  children: [
                    for (final r in m.resultados)
                      Text.rich(
                        TextSpan(
                          style: const TextStyle(fontSize: 13),
                          children: [
                            TextSpan(
                              text: '${r.parametro} ',
                              style: const TextStyle(color: AppTheme.textMuted),
                            ),
                            TextSpan(
                              text: r.medido && r.unidad.isNotEmpty
                                  ? '${r.texto} ${r.unidad}'
                                  : r.texto,
                              style: TextStyle(
                                fontWeight: FontWeight.w800,
                                color: r.fuera
                                    ? colorSemaforo(r.semaforo)
                                    : null,
                              ),
                            ),
                          ],
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
    ],
  );
}

/// Aviso centrado de una tarjeta o sección sin datos.
class VacioPanel extends StatelessWidget {
  const VacioPanel({
    super.key,
    required this.icono,
    required this.texto,
    this.titulo,
    this.accion,
    this.onAccion,
  });

  final IconData icono;
  final String? titulo;
  final String texto;
  final String? accion;
  final VoidCallback? onAccion;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          IconoPanel(icono, color: AppTheme.primary, lado: 42),
          const SizedBox(height: 10),
          if (titulo != null)
            Text(
              titulo!,
              textAlign: TextAlign.center,
              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
            ),
          Text(
            texto,
            textAlign: TextAlign.center,
            style: const TextStyle(color: AppTheme.textMuted),
          ),
          if (accion != null && onAccion != null) ...[
            const SizedBox(height: 12),
            FilledButton(onPressed: onAccion, child: Text(accion!)),
          ],
        ],
      ),
    ),
  );
}

/// [VacioPanel] dentro de una tarjeta blanca, para una sección sin datos.
class TarjetaVacia extends StatelessWidget {
  const TarjetaVacia({
    super.key,
    required this.icono,
    required this.titulo,
    required this.texto,
    this.accion,
    this.onAccion,
  });

  final IconData icono;
  final String titulo;
  final String texto;
  final String? accion;
  final VoidCallback? onAccion;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(vertical: 12),
    decoration: BoxDecoration(
      color: Colors.white,
      borderRadius: BorderRadius.circular(16),
      border: Border.all(color: Colors.grey.shade300),
    ),
    child: VacioPanel(
      icono: icono,
      titulo: titulo,
      texto: texto,
      accion: accion,
      onAccion: onAccion,
    ),
  );
}

/// Franja con un aviso y, si hace falta, el botón que lo resuelve.
class AvisoPanel extends StatelessWidget {
  const AvisoPanel({
    super.key,
    required this.icono,
    required this.texto,
    this.accion,
    this.onTap,
    this.color,
  });

  final IconData icono;
  final String texto;
  final String? accion;
  final VoidCallback? onTap;

  /// Ámbar por defecto.
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final c = color ?? ambarPiscinas;
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 6, 6, 6),
      constraints: const BoxConstraints(minHeight: 48),
      decoration: BoxDecoration(
        color: Color.lerp(Colors.white, c, 0.07),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: c.withValues(alpha: 0.3)),
      ),
      child: Row(
        children: [
          Icon(icono, size: 20, color: c),
          const SizedBox(width: 10),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Text(texto),
            ),
          ),
          if (accion != null && onTap != null)
            TextButton(onPressed: onTap, child: Text(accion!)),
        ],
      ),
    );
  }
}
