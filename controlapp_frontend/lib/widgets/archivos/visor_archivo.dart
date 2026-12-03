import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/archivo_remoto_service.dart';
import 'package:flutter_application_1/utils/descarga_archivo.dart' as descarga;
import 'package:flutter_application_1/utils/evidence_utils.dart';
import 'package:flutter_application_1/widgets/archivos/miniatura_archivo.dart';
import 'package:flutter_application_1/widgets/archivos/paginas_pdf.dart';
import 'package:flutter_application_1/widgets/archivos/renderizador_pdf.dart';
import 'package:flutter_application_1/widgets/archivos/tipo_archivo.dart';

/// Un archivo para el visor: sus URLs candidatas (la primera que funcione) y,
/// si se conoce, el nombre con el que se descarga.
class ArchivoParaVer {
  final List<String> urls;
  final String? nombre;

  const ArchivoParaVer({required this.urls, this.nombre});

  /// Desde una evidencia guardada (enlace de Drive, ruta del proxy, id…).
  factory ArchivoParaVer.evidencia(String raw, {String? nombre}) =>
      ArchivoParaVer(urls: evidenceUrlCandidates(raw), nombre: nombre);
}

/// Lo que el visor usa de la plataforma; las pruebas lo reemplazan.
class DependenciasVisor {
  static RenderizadorPdf Function() renderizadorPdf = crearRenderizadorPdf;

  static Future<bool> Function(
    Uint8List bytes, {
    required String nombre,
    required String mime,
  })
  guardar = descarga.guardarArchivo;

  static bool Function(Uint8List bytes, {required String mime}) abrirEnPestana =
      descarga.abrirEnPestanaNueva;

  static bool puedeAbrirEnPestana = descarga.puedeAbrirEnPestanaNueva;

  /// Vuelve a lo de la plataforma (al terminar una prueba).
  static void restablecer() {
    renderizadorPdf = crearRenderizadorPdf;
    guardar = descarga.guardarArchivo;
    abrirEnPestana = descarga.abrirEnPestanaNueva;
    puedeAbrirEnPestana = descarga.puedeAbrirEnPestanaNueva;
  }
}

/// Abre el visor a pantalla completa: fotos con zoom, PDF con sus páginas y
/// cualquier otro archivo como una tarjeta para descargarlo. Con varios
/// archivos se pasa de uno a otro deslizando o con las flechas.
Future<void> abrirVisorArchivo(
  BuildContext context,
  List<ArchivoParaVer> archivos, {
  int inicial = 0,
  String titulo = 'Archivo',
}) {
  if (archivos.isEmpty) return Future.value();
  return Navigator.of(context).push(
    MaterialPageRoute<void>(
      fullscreenDialog: true,
      builder: (_) => VisorArchivoPage(
        archivos: archivos,
        inicial: inicial.clamp(0, archivos.length - 1),
        titulo: titulo,
      ),
    ),
  );
}

class VisorArchivoPage extends StatefulWidget {
  final List<ArchivoParaVer> archivos;
  final int inicial;
  final String titulo;

  const VisorArchivoPage({
    super.key,
    required this.archivos,
    this.inicial = 0,
    this.titulo = 'Archivo',
  });

  @override
  State<VisorArchivoPage> createState() => _VisorArchivoPageState();
}

class _VisorArchivoPageState extends State<VisorArchivoPage> {
  late final PageController _paginas = PageController(
    initialPage: widget.inicial,
  );
  late int _actual = widget.inicial;
  final Map<int, ArchivoRemoto> _cargados = {};
  bool _ampliado = false;
  bool _guardando = false;

  int get _total => widget.archivos.length;

  @override
  void dispose() {
    _paginas.dispose();
    super.dispose();
  }

  void _irA(int indice) {
    if (indice < 0 || indice >= _total) return;
    _paginas.animateToPage(
      indice,
      duration: const Duration(milliseconds: 250),
      curve: Curves.easeOut,
    );
  }

  String _nombreDescarga(int indice, ArchivoRemoto archivo) {
    return nombreParaDescarga(
      nombre: widget.archivos[indice].nombre ?? archivo.nombre,
      mime: archivo.mime,
      base: _total > 1 ? 'archivo-${indice + 1}' : 'archivo',
    );
  }

  Future<void> _descargar(int indice) async {
    final archivo = _cargados[indice];
    if (archivo == null || _guardando) return;
    setState(() => _guardando = true);
    try {
      final guardado = await DependenciasVisor.guardar(
        archivo.bytes,
        nombre: _nombreDescarga(indice, archivo),
        mime: archivo.mime,
      );
      if (!mounted) return;
      if (guardado && !DependenciasVisor.puedeAbrirEnPestana) {
        AppFeedback.showInfo(
          context,
          title: 'Archivo guardado',
          message: 'El archivo quedó guardado en el teléfono.',
        );
      }
    } catch (_) {
      if (!mounted) return;
      AppFeedback.showError(
        context,
        message: 'No se pudo guardar el archivo. Inténtalo de nuevo.',
      );
    } finally {
      if (mounted) setState(() => _guardando = false);
    }
  }

  void _abrirEnPestana(int indice) {
    final archivo = _cargados[indice];
    if (archivo == null) return;
    final abierto = DependenciasVisor.abrirEnPestana(
      archivo.bytes,
      mime: archivo.mime,
    );
    if (!abierto) {
      AppFeedback.showError(
        context,
        message:
            'El navegador no dejó abrir una pestaña nueva. Usa "Descargar".',
      );
    }
  }

  Widget _accionesDeArchivo(int indice, {bool oscuro = false}) {
    final archivo = _cargados[indice];
    if (archivo == null) return const SizedBox.shrink();
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      alignment: WrapAlignment.center,
      children: [
        FilledButton.icon(
          onPressed: _guardando ? null : () => _descargar(indice),
          icon: const Icon(Icons.download),
          label: const Text('Descargar'),
        ),
        if (archivo.tipo == TipoArchivo.pdf &&
            DependenciasVisor.puedeAbrirEnPestana)
          OutlinedButton.icon(
            style: oscuro
                ? OutlinedButton.styleFrom(foregroundColor: Colors.white)
                : null,
            onPressed: () => _abrirEnPestana(indice),
            icon: const Icon(Icons.open_in_new),
            label: const Text('Abrir en pestaña nueva'),
          ),
      ],
    );
  }

  String get _tituloActual {
    final nombre = widget.archivos[_actual].nombre?.trim();
    final base = (nombre != null && nombre.isNotEmpty) ? nombre : widget.titulo;
    return _total > 1 ? '$base (${_actual + 1} de $_total)' : base;
  }

  @override
  Widget build(BuildContext context) {
    final archivo = _cargados[_actual];
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.arrowLeft): () =>
            _irA(_actual - 1),
        const SingleActivator(LogicalKeyboardKey.arrowRight): () =>
            _irA(_actual + 1),
        const SingleActivator(LogicalKeyboardKey.escape): () =>
            Navigator.of(context).maybePop(),
      },
      child: Focus(
        autofocus: true,
        child: Scaffold(
          backgroundColor: Colors.black,
          appBar: AppBar(
            backgroundColor: Colors.black,
            foregroundColor: Colors.white,
            title: Text(
              _tituloActual,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            actions: [
              if (archivo != null &&
                  archivo.tipo == TipoArchivo.pdf &&
                  DependenciasVisor.puedeAbrirEnPestana)
                IconButton(
                  tooltip: 'Abrir en pestaña nueva',
                  onPressed: () => _abrirEnPestana(_actual),
                  icon: const Icon(Icons.open_in_new),
                ),
              if (archivo != null)
                IconButton(
                  tooltip: 'Descargar',
                  onPressed: _guardando ? null : () => _descargar(_actual),
                  icon: const Icon(Icons.download),
                ),
            ],
          ),
          body: Stack(
            children: [
              PageView.builder(
                controller: _paginas,
                physics: _ampliado
                    ? const NeverScrollableScrollPhysics()
                    : const PageScrollPhysics(),
                itemCount: _total,
                onPageChanged: (i) => setState(() {
                  _actual = i;
                  _ampliado = false;
                }),
                itemBuilder: (context, i) => _PaginaVisor(
                  key: ValueKey('visor-$i'),
                  archivo: widget.archivos[i],
                  onCargado: (a) {
                    if (!mounted || _cargados[i] == a) return;
                    setState(() => _cargados[i] = a);
                  },
                  onAmpliadoCambiado: (ampliado) {
                    if (i == _actual && mounted) {
                      setState(() => _ampliado = ampliado);
                    }
                  },
                  acciones: () => _accionesDeArchivo(i, oscuro: true),
                ),
              ),
              if (_total > 1 && _actual > 0)
                Align(
                  alignment: Alignment.centerLeft,
                  child: _BotonFlecha(
                    icono: Icons.chevron_left,
                    tooltip: 'Archivo anterior',
                    onPressed: () => _irA(_actual - 1),
                  ),
                ),
              if (_total > 1 && _actual < _total - 1)
                Align(
                  alignment: Alignment.centerRight,
                  child: _BotonFlecha(
                    icono: Icons.chevron_right,
                    tooltip: 'Archivo siguiente',
                    onPressed: () => _irA(_actual + 1),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _BotonFlecha extends StatelessWidget {
  final IconData icono;
  final String tooltip;
  final VoidCallback onPressed;

  const _BotonFlecha({
    required this.icono,
    required this.tooltip,
    required this.onPressed,
  });

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 4),
      child: IconButton.filled(
        style: IconButton.styleFrom(
          backgroundColor: Colors.black54,
          foregroundColor: Colors.white,
        ),
        tooltip: tooltip,
        onPressed: onPressed,
        icon: Icon(icono, size: 32),
      ),
    );
  }
}

/// Un archivo dentro del visor: lo baja, decide qué es y lo muestra.
class _PaginaVisor extends StatefulWidget {
  final ArchivoParaVer archivo;
  final ValueChanged<ArchivoRemoto> onCargado;
  final ValueChanged<bool> onAmpliadoCambiado;
  final Widget Function() acciones;

  const _PaginaVisor({
    super.key,
    required this.archivo,
    required this.onCargado,
    required this.onAmpliadoCambiado,
    required this.acciones,
  });

  @override
  State<_PaginaVisor> createState() => _PaginaVisorState();
}

class _PaginaVisorState extends State<_PaginaVisor> {
  late Future<ArchivoRemoto> _futuro;
  List<String> _externas = const [];

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  void _cargar() {
    final urls = widget.archivo.urls
        .map((u) => u.trim())
        .where((u) => u.isNotEmpty)
        .toList();
    _externas = urls
        .where((u) => !ArchivoRemotoService.esUrlPropia(u))
        .toList();
    _futuro = ArchivoRemotoService.instance.obtenerPrimero(urls);
    _futuro.then((archivo) {
      if (mounted) widget.onCargado(archivo);
    }, onError: (_) {});
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<ArchivoRemoto>(
      future: _futuro,
      builder: (context, snap) {
        if (snap.hasData) return _contenido(snap.data!);
        if (snap.hasError) {
          // Un enlace externo que el navegador no deja leer (CORS) se
          // intenta mostrar como imagen, como hacía la app antes.
          if (_externas.isNotEmpty) {
            return _ImagenAmpliable(
              onAmpliadoCambiado: widget.onAmpliadoCambiado,
              child: ImagenDeRed(
                urls: _externas,
                fit: BoxFit.contain,
                fallback: _error(snap.error),
              ),
            );
          }
          return _error(snap.error);
        }
        return const Center(
          child: CircularProgressIndicator(color: Colors.white),
        );
      },
    );
  }

  Widget _error(Object? error) {
    final mensaje = error is ArchivoNoDisponible
        ? error.mensaje
        : 'No se pudo abrir el archivo.';
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(
              Icons.broken_image_outlined,
              color: Colors.white70,
              size: 56,
            ),
            const SizedBox(height: 12),
            Text(
              mensaje,
              textAlign: TextAlign.center,
              style: const TextStyle(color: Colors.white, fontSize: 16),
            ),
            const SizedBox(height: 16),
            OutlinedButton.icon(
              style: OutlinedButton.styleFrom(foregroundColor: Colors.white),
              onPressed: () => setState(_cargar),
              icon: const Icon(Icons.refresh),
              label: const Text('Reintentar'),
            ),
          ],
        ),
      ),
    );
  }

  Widget _contenido(ArchivoRemoto archivo) {
    switch (archivo.tipo) {
      case TipoArchivo.imagen:
        return _ImagenAmpliable(
          onAmpliadoCambiado: widget.onAmpliadoCambiado,
          child: Image.memory(
            archivo.bytes,
            fit: BoxFit.contain,
            gaplessPlayback: true,
            errorBuilder: (_, _, _) => _TarjetaArchivo(
              archivo: archivo,
              nombre: widget.archivo.nombre,
              acciones: widget.acciones(),
            ),
          ),
        );
      case TipoArchivo.pdf:
        return PaginasPdf(
          bytes: archivo.bytes,
          renderizador: DependenciasVisor.renderizadorPdf(),
          onAmpliadoCambiado: widget.onAmpliadoCambiado,
          accionesSiFalla: widget.acciones(),
        );
      case TipoArchivo.otro:
        return _TarjetaArchivo(
          archivo: archivo,
          nombre: widget.archivo.nombre,
          acciones: widget.acciones(),
        );
    }
  }
}

/// Foto con zoom (pellizcar o doble toque).
class _ImagenAmpliable extends StatefulWidget {
  final Widget child;
  final ValueChanged<bool> onAmpliadoCambiado;

  const _ImagenAmpliable({
    required this.child,
    required this.onAmpliadoCambiado,
  });

  @override
  State<_ImagenAmpliable> createState() => _ImagenAmpliableState();
}

class _ImagenAmpliableState extends State<_ImagenAmpliable> {
  final TransformationController _transformacion = TransformationController();
  TapDownDetails? _toque;
  bool _ampliado = false;

  @override
  void initState() {
    super.initState();
    _transformacion.addListener(_revisarZoom);
  }

  @override
  void dispose() {
    _transformacion
      ..removeListener(_revisarZoom)
      ..dispose();
    super.dispose();
  }

  void _revisarZoom() {
    final ampliado = _transformacion.value.getMaxScaleOnAxis() > 1.01;
    if (ampliado != _ampliado) {
      _ampliado = ampliado;
      widget.onAmpliadoCambiado(ampliado);
    }
  }

  void _dobleToque() {
    if (_ampliado) {
      _transformacion.value = Matrix4.identity();
      return;
    }
    final punto = _toque?.localPosition ?? Offset.zero;
    const escala = 2.5;
    _transformacion.value = Matrix4.identity()
      ..translateByDouble(
        -punto.dx * (escala - 1),
        -punto.dy * (escala - 1),
        0,
        1,
      )
      ..scaleByDouble(escala, escala, 1, 1);
  }

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onDoubleTapDown: (d) => _toque = d,
      onDoubleTap: _dobleToque,
      child: InteractiveViewer(
        transformationController: _transformacion,
        minScale: 1,
        maxScale: 6,
        child: SizedBox.expand(child: Center(child: widget.child)),
      ),
    );
  }
}

/// Un archivo que la app no sabe mostrar: qué es y cómo descargarlo.
class _TarjetaArchivo extends StatelessWidget {
  final ArchivoRemoto archivo;
  final String? nombre;
  final Widget acciones;

  const _TarjetaArchivo({
    required this.archivo,
    required this.acciones,
    this.nombre,
  });

  @override
  Widget build(BuildContext context) {
    final titulo = (nombre ?? archivo.nombre ?? '').trim();
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Card(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  SizedBox(
                    width: 88,
                    height: 88,
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: IconoTipoArchivo(
                        tipo: archivo.tipo,
                        mime: archivo.mime,
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  if (titulo.isNotEmpty)
                    Text(
                      titulo,
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  const SizedBox(height: 4),
                  Text(
                    '${etiquetaTipoArchivo(archivo.tipo, archivo.mime)} · '
                    '${tamanoLegible(archivo.bytes.length)}',
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    'Este archivo no se puede ver en la app. Descárgalo para '
                    'abrirlo con otra aplicación.',
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 16),
                  acciones,
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
