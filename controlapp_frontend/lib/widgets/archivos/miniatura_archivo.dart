import 'package:flutter/material.dart';

import 'package:flutter_application_1/service/archivo_remoto_service.dart';
import 'package:flutter_application_1/widgets/archivos/tipo_archivo.dart';

Widget _cargando() => const Center(
  child: SizedBox(
    width: 20,
    height: 20,
    child: CircularProgressIndicator(strokeWidth: 2),
  ),
);

/// Vista previa de un archivo: la foto si es imagen; un ícono "PDF" o
/// "Archivo" si no lo es (nunca intenta pintar un PDF como foto).
///
/// [urls] son candidatas del mismo archivo, en orden. Las de nuestro backend
/// se bajan con la sesión por [ArchivoRemotoService] (el tipo sale de los
/// bytes); un enlace externo se intenta como imagen, como antes.
class MiniaturaArchivo extends StatefulWidget {
  final List<String> urls;
  final BoxFit fit;
  final Widget fallback;

  const MiniaturaArchivo({
    super.key,
    required this.urls,
    required this.fit,
    required this.fallback,
  });

  @override
  State<MiniaturaArchivo> createState() => _MiniaturaArchivoState();
}

class _MiniaturaArchivoState extends State<MiniaturaArchivo> {
  List<String> _propias = const [];
  List<String> _externas = const [];
  Future<ArchivoRemoto>? _futuro;

  @override
  void initState() {
    super.initState();
    _preparar();
  }

  @override
  void didUpdateWidget(covariant MiniaturaArchivo oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.urls.join('|') != widget.urls.join('|')) _preparar();
  }

  void _preparar() {
    final limpias = widget.urls
        .map((u) => u.trim())
        .where((u) => u.isNotEmpty)
        .toList();
    _propias = limpias.where(ArchivoRemotoService.esUrlPropia).toList();
    _externas = limpias
        .where((u) => !ArchivoRemotoService.esUrlPropia(u))
        .toList();
    final futuro = _propias.isEmpty
        ? null
        : ArchivoRemotoService.instance.obtenerPrimero(_propias);
    // Si se pinta desde la caché nadie escucha este futuro: que un error no
    // quede como "no atendido".
    futuro?.ignore();
    _futuro = futuro;
  }

  ArchivoRemoto? _yaDescargado() {
    for (final url in _propias) {
      final hit = ArchivoRemotoService.instance.enCache(url);
      if (hit != null) return hit;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final futuro = _futuro;
    if (futuro == null) {
      return _externas.isEmpty
          ? widget.fallback
          : ImagenDeRed(
              urls: _externas,
              fit: widget.fit,
              fallback: widget.fallback,
            );
    }
    final hit = _yaDescargado();
    if (hit != null) return _contenido(hit);
    return FutureBuilder<ArchivoRemoto>(
      future: futuro,
      builder: (context, snap) {
        if (snap.hasData) return _contenido(snap.data!);
        if (snap.hasError) {
          return _externas.isEmpty
              ? widget.fallback
              : ImagenDeRed(
                  urls: _externas,
                  fit: widget.fit,
                  fallback: widget.fallback,
                );
        }
        return _cargando();
      },
    );
  }

  Widget _contenido(ArchivoRemoto archivo) {
    switch (archivo.tipo) {
      case TipoArchivo.imagen:
        return Image.memory(
          archivo.bytes,
          fit: widget.fit,
          gaplessPlayback: true,
          errorBuilder: (_, _, _) =>
              IconoTipoArchivo(tipo: TipoArchivo.otro, mime: archivo.mime),
        );
      case TipoArchivo.pdf:
      case TipoArchivo.otro:
        return IconoTipoArchivo(tipo: archivo.tipo, mime: archivo.mime);
    }
  }
}

/// Ícono grande con el tipo ("PDF", "Archivo") para lo que no es foto.
class IconoTipoArchivo extends StatelessWidget {
  final TipoArchivo tipo;
  final String mime;

  const IconoTipoArchivo({super.key, required this.tipo, this.mime = ''});

  @override
  Widget build(BuildContext context) {
    final esPdf = tipo == TipoArchivo.pdf;
    final color = esPdf ? Colors.red.shade700 : Colors.blueGrey.shade700;
    final texto = esPdf ? 'PDF' : 'Archivo';
    return Semantics(
      label: esPdf ? 'Documento PDF' : etiquetaTipoArchivo(tipo, mime),
      image: true,
      excludeSemantics: true,
      child: ColoredBox(
        color: esPdf ? Colors.red.shade50 : Colors.blueGrey.shade50,
        child: LayoutBuilder(
          builder: (context, c) {
            final lado = c.biggest.shortestSide.isFinite
                ? c.biggest.shortestSide
                : 96.0;
            final icono = (lado * 0.38).clamp(18.0, 72.0);
            return Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    esPdf
                        ? Icons.picture_as_pdf_outlined
                        : Icons.insert_drive_file_outlined,
                    size: icono,
                    color: color,
                  ),
                  if (lado >= 56)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Text(
                        texto,
                        style: TextStyle(
                          color: color,
                          fontWeight: FontWeight.w700,
                          fontSize: (lado * 0.13).clamp(11.0, 16.0),
                        ),
                      ),
                    ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}

/// Imagen de un enlace externo (no de nuestro backend): prueba cada URL en
/// orden y, si ninguna carga, muestra [fallback]. No lleva la sesión.
class ImagenDeRed extends StatefulWidget {
  final List<String> urls;
  final BoxFit fit;
  final Widget fallback;

  const ImagenDeRed({
    super.key,
    required this.urls,
    required this.fit,
    required this.fallback,
  });

  @override
  State<ImagenDeRed> createState() => _ImagenDeRedState();
}

class _ImagenDeRedState extends State<ImagenDeRed> {
  int _indice = 0;
  bool _avanceProgramado = false;

  @override
  void didUpdateWidget(covariant ImagenDeRed oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.urls.join('|') != widget.urls.join('|')) _indice = 0;
  }

  void _siguiente() {
    if (_avanceProgramado) return;
    _avanceProgramado = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      setState(() {
        _indice++;
        _avanceProgramado = false;
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    if (_indice >= widget.urls.length) return widget.fallback;
    return Image.network(
      widget.urls[_indice],
      fit: widget.fit,
      loadingBuilder: (context, child, progress) =>
          progress == null ? child : _cargando(),
      errorBuilder: (_, _, _) {
        _siguiente();
        return _cargando();
      },
    );
  }
}
