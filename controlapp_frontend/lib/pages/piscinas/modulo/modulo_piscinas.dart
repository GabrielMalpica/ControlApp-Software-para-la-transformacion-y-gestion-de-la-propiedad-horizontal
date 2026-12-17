import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/searchable_select_field.dart';

/// Secciones del módulo Piscinas, en el orden del menú lateral.
enum SeccionPiscinas {
  resumen('Resumen', 'Panel de control', Icons.grid_view_outlined),
  todas('Todas las piscinas', 'Todas las piscinas', Icons.pool_outlined),
  mediciones('Mediciones', 'Mediciones', Icons.assignment_outlined),
  historial('Historial', 'Historial', Icons.show_chart_rounded),
  alertas('Alertas', 'Alertas', Icons.notifications_none_rounded),
  acciones(
    'Acciones correctivas',
    'Acciones correctivas',
    Icons.build_outlined,
  ),
  inventario(
    'Inventario',
    'Inventario de químicos',
    Icons.inventory_2_outlined,
  ),
  informes('Informes', 'Informes', Icons.insert_chart_outlined),
  laboratorio('Laboratorio', 'Laboratorio', Icons.science_outlined),
  configuracion(
    'Configuración',
    'Configuración de piscinas',
    Icons.settings_outlined,
  ),
  ayuda('Ayuda', 'Ayuda', Icons.help_outline_rounded);

  const SeccionPiscinas(this.menu, this.titulo, this.icono);

  final String menu;
  final String titulo;
  final IconData icono;
}

/// Lo que comparten las secciones del módulo: datos cargados, la piscina
/// elegida y cómo moverse. Lo arma `PiscinasModuloPage`.
class ModuloPiscinas {
  const ModuloPiscinas({
    required this.api,
    required this.puede,
    required this.conjuntos,
    required this.hoy,
    required this.piscina,
    required this.elegir,
    required this.ir,
    required this.recargar,
    this.soloEsta = false,
  });

  final PiscinasApi api;
  final bool Function(String permiso) puede;
  final List<ConjuntoPiscinas> conjuntos;

  /// Piscinas activas que ve el usuario, con su estado de hoy.
  final List<PiscinaHoy> hoy;

  /// La piscina elegida (null si no hay ninguna registrada).
  final PiscinaHoy? piscina;
  final void Function(int piscinaId) elegir;

  /// Abre otra sección. Con [soloEsta], Alertas y Acciones empiezan
  /// filtradas por la piscina elegida.
  final void Function(SeccionPiscinas seccion, {bool soloEsta}) ir;

  /// Vuelve a leer los conteos del menú después de un cambio.
  final Future<void> Function() recargar;
  final bool soloEsta;

  /// Lo que espera atención: parámetros fuera de rango y químicos por
  /// acabarse. Es el número del menú y de la campana.
  int get alertasAbiertas =>
      hoy.fold(0, (a, p) => a + p.alertasRojas + p.alertasAmarillas) +
      conjuntos.fold(0, (a, c) => a + c.quimicosBajos.length);

  bool get puedeCorregir =>
      puede('piscinas.gestionar') || puede('piscinas.verificar');

  List<PiscinaHoy> piscinasDe(String conjuntoId) =>
      hoy.where((p) => p.conjuntoId == conjuntoId).toList();

  /// Conjuntos con al menos una piscina activa, por nombre.
  List<({String nit, String nombre, List<PiscinaHoy> piscinas})>
  get conjuntosConPiscina {
    final porNit = <String, List<PiscinaHoy>>{};
    for (final p in hoy) {
      porNit.putIfAbsent(p.conjuntoId, () => []).add(p);
    }
    return [
      for (final e in porNit.entries)
        (nit: e.key, nombre: e.value.first.conjuntoNombre, piscinas: e.value),
    ]..sort((a, b) => a.nombre.toLowerCase().compareTo(b.nombre.toLowerCase()));
  }

  Future<T?> abrir<T>(BuildContext context, Widget pagina) =>
      Navigator.of(context).push<T>(MaterialPageRoute(builder: (_) => pagina));

  Future<void> elegirConjunto(BuildContext context) async {
    final lista = conjuntosConPiscina;
    final nit = await showSearchableSelectionSheet<String>(
      context: context,
      title: 'Elegir conjunto',
      searchHint: 'Buscar conjunto',
      selectedValue: piscina?.conjuntoId,
      options: [
        for (final c in lista)
          SearchableSelectOption(
            value: c.nit,
            label: c.nombre,
            subtitle: [
              cuantos(c.piscinas.length, 'piscina', 'piscinas'),
              if (c.piscinas.any((p) => p.conAlerta)) 'con alerta',
            ].join(' · '),
          ),
      ],
    );
    if (nit == null || nit == piscina?.conjuntoId) return;
    elegir(_peor(piscinasDe(nit)).id);
  }

  Future<void> elegirPiscina(BuildContext context) async {
    final actual = piscina;
    if (actual == null) return;
    final id = await showSearchableSelectionSheet<int>(
      context: context,
      title: actual.conjuntoNombre,
      searchHint: 'Buscar piscina',
      selectedValue: actual.id,
      options: [
        for (final p in piscinasDe(actual.conjuntoId))
          SearchableSelectOption(
            value: p.id,
            label: p.nombre,
            subtitle: [
              if (p.lugar.isNotEmpty) p.lugar,
              if (p.conAlerta) 'con alerta',
            ].join(' · '),
          ),
      ],
    );
    if (id != null && id != actual.id) elegir(id);
  }

  static PiscinaHoy _peor(List<PiscinaHoy> lista) =>
      lista.reduce((a, b) => _gravedad(b) > _gravedad(a) ? b : a);

  static int _gravedad(PiscinaHoy p) => p.alertasRojas > 0
      ? 2
      : p.alertasAmarillas > 0
      ? 1
      : 0;

  /// La que se abre de entrada: la recordada, una del conjunto pedido o la
  /// que está peor.
  static PiscinaHoy? inicial(
    List<PiscinaHoy> hoy, {
    int? recordada,
    String? conjuntoId,
  }) {
    if (hoy.isEmpty) return null;
    final delConjunto = conjuntoId == null
        ? const <PiscinaHoy>[]
        : hoy.where((p) => p.conjuntoId == conjuntoId).toList();
    final posibles = delConjunto.isEmpty ? hoy : delConjunto;
    for (final p in posibles) {
      if (p.id == recordada) return p;
    }
    return _peor(posibles);
  }
}

/// Marca que una página del módulo se está mostrando dentro de
/// `PiscinasModuloPage`: no pinta su propia barra. Las que se abren encima
/// con Navigator quedan por fuera y la conservan.
class PiscinasEmbebida extends InheritedWidget {
  const PiscinasEmbebida({
    super.key,
    required super.child,
    required this.abrirPiscina,
    required this.alCambiar,
  });

  /// Qué hacer al tocar una piscina de la lista.
  final void Function(PiscinaHoy) abrirPiscina;

  /// Avisa que algo cambió, para actualizar los conteos del menú.
  final VoidCallback alCambiar;

  static PiscinasEmbebida? de(BuildContext context) =>
      context.getInheritedWidgetOfExactType<PiscinasEmbebida>();

  @override
  bool updateShouldNotify(PiscinasEmbebida oldWidget) => false;
}

/// Selector compacto de conjunto y piscina para las secciones que trabajan
/// sobre una piscina. Con [soloConjunto], solo el conjunto (inventario).
class SelectorPiscina extends StatelessWidget {
  const SelectorPiscina({
    super.key,
    required this.modulo,
    this.soloConjunto = false,
    this.acciones = const [],
  });

  final ModuloPiscinas modulo;
  final bool soloConjunto;
  final List<Widget> acciones;

  @override
  Widget build(BuildContext context) {
    final p = modulo.piscina!;
    final variosConjuntos = modulo.conjuntosConPiscina.length > 1;
    final variasPiscinas = modulo.piscinasDe(p.conjuntoId).length > 1;
    Widget boton(IconData icono, String texto, VoidCallback? onTap) =>
        Semantics(
          button: onTap != null,
          child: Material(
            color: Colors.white,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
              side: BorderSide(color: Colors.grey.shade300),
            ),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: onTap,
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 11,
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(icono, size: 18, color: AppTheme.primary),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Text(
                        texto,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                    ),
                    if (onTap != null) ...[
                      const SizedBox(width: 6),
                      const Icon(Icons.expand_more, size: 18),
                    ],
                  ],
                ),
              ),
            ),
          ),
        );
    return Wrap(
      spacing: 10,
      runSpacing: 10,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        boton(
          Icons.apartment_rounded,
          p.conjuntoNombre,
          variosConjuntos ? () => modulo.elegirConjunto(context) : null,
        ),
        if (!soloConjunto)
          boton(
            p.tipo == 'JACUZZI' ? Icons.hot_tub_outlined : Icons.pool_outlined,
            p.nombre,
            variasPiscinas ? () => modulo.elegirPiscina(context) : null,
          ),
        ...acciones,
      ],
    );
  }
}

/// Botón compacto del panel (la altura del tema es para formularios).
class BotonPanel extends StatelessWidget {
  const BotonPanel({
    super.key,
    required this.texto,
    required this.onTap,
    this.icono,
    this.principal = false,
  });

  final String texto;
  final IconData? icono;
  final VoidCallback? onTap;
  final bool principal;

  @override
  Widget build(BuildContext context) {
    final estilo = ButtonStyle(
      minimumSize: const WidgetStatePropertyAll(Size(0, 40)),
      padding: const WidgetStatePropertyAll(
        EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      ),
      shape: WidgetStatePropertyAll(
        RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
      ),
      textStyle: const WidgetStatePropertyAll(
        TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700),
      ),
    );
    final hijo = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (icono != null) ...[Icon(icono, size: 18), const SizedBox(width: 6)],
        Flexible(child: Text(texto)),
      ],
    );
    return principal
        ? FilledButton(onPressed: onTap, style: estilo, child: hijo)
        : OutlinedButton(
            onPressed: onTap,
            style: estilo.copyWith(
              backgroundColor: const WidgetStatePropertyAll(Colors.white),
              side: WidgetStatePropertyAll(
                BorderSide(color: Colors.grey.shade300),
              ),
            ),
            child: hijo,
          );
  }
}

/// Menú desplegable pequeño de una tarjeta (parámetro, período).
class MenuPanel<T> extends StatelessWidget {
  const MenuPanel({
    super.key,
    required this.valor,
    required this.opciones,
    required this.onCambio,
    required this.ayuda,
    this.icono,
  });

  final T valor;
  final List<(T, String)> opciones;
  final void Function(T) onCambio;

  /// Qué escoge el menú ("Parámetro", "Período"), para el lector de pantalla.
  final String ayuda;
  final IconData? icono;

  @override
  Widget build(BuildContext context) {
    final actual = opciones.where((o) => o.$1 == valor).toList();
    return PopupMenuButton<T>(
      tooltip: ayuda,
      initialValue: valor,
      onSelected: onCambio,
      position: PopupMenuPosition.under,
      itemBuilder: (_) => [
        for (final (v, texto) in opciones)
          PopupMenuItem<T>(value: v, child: Text(texto)),
      ],
      child: Container(
        constraints: const BoxConstraints(minHeight: 40, maxWidth: 240),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: Colors.grey.shade300),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (icono != null) ...[
              Icon(icono, size: 16, color: AppTheme.textMuted),
              const SizedBox(width: 6),
            ],
            Flexible(
              child: Text(
                actual.isEmpty ? ayuda : actual.first.$2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            const SizedBox(width: 4),
            const Icon(Icons.expand_more, size: 18, color: AppTheme.textMuted),
          ],
        ),
      ),
    );
  }
}

/// Períodos para las tendencias y las listas (el servidor da hasta 93 días).
const periodosPiscinas = [
  (7, 'Últimos 7 días'),
  (14, 'Últimos 14 días'),
  (30, 'Últimos 30 días'),
  (90, 'Últimos 90 días'),
];

/// Contenido de una sección con el ancho máximo de lectura y un solo scroll.
class CuerpoSeccion extends StatelessWidget {
  const CuerpoSeccion({super.key, required this.hijos, this.onRefrescar});

  final List<Widget> hijos;
  final Future<void> Function()? onRefrescar;

  @override
  Widget build(BuildContext context) {
    final lista = LayoutBuilder(
      builder: (context, c) {
        final lado = c.maxWidth >= 700 ? 24.0 : 14.0;
        final extra = c.maxWidth > 1320 ? (c.maxWidth - 1320) / 2 : 0.0;
        return ListView(
          padding: EdgeInsets.fromLTRB(lado + extra, 18, lado + extra, 32),
          children: hijos,
        );
      },
    );
    return onRefrescar == null
        ? lista
        : RefreshIndicator(onRefresh: onRefrescar!, child: lista);
  }
}
