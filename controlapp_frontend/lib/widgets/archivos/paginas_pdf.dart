import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/material.dart';

import 'package:flutter_application_1/widgets/archivos/renderizador_pdf.dart';

/// Páginas de un PDF una debajo de otra, dibujadas a medida que el motor las
/// entrega (la primera aparece sin esperar a las demás). Zoom con los botones
/// o con doble toque; ampliado se desplaza también a los lados.
class PaginasPdf extends StatefulWidget {
  final Uint8List bytes;

  /// Motor de dibujo; si no se indica, el de la plataforma.
  final RenderizadorPdf? renderizador;

  /// Avisa si el zoom pasó de 100 % (el visor deja de pasar de archivo con
  /// el dedo para que se pueda mover la página).
  final ValueChanged<bool>? onAmpliadoCambiado;

  /// Botones a mostrar si el PDF no se puede dibujar (descargar, abrir…).
  final Widget? accionesSiFalla;

  /// Tope de páginas que se dibujan en la app.
  final int maxPaginas;

  const PaginasPdf({
    super.key,
    required this.bytes,
    this.renderizador,
    this.onAmpliadoCambiado,
    this.accionesSiFalla,
    this.maxPaginas = 60,
  });

  @override
  State<PaginasPdf> createState() => _PaginasPdfState();
}

class _PaginasPdfState extends State<PaginasPdf> {
  static const _zooms = [1.0, 1.5, 2.0, 3.0];

  final List<PaginaPdf> _paginas = [];
  StreamSubscription<PaginaPdf>? _suscripcion;
  bool _terminado = false;
  Object? _error;
  int _zoom = 0;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_suscripcion == null && !_terminado) _iniciar();
  }

  void _iniciar() {
    final media = MediaQuery.of(context);
    // Resolución pensada para leer con zoom 2x sin pasarse de memoria.
    final anchoPx = (math.min(media.size.width, 1100) * media.devicePixelRatio)
        .clamp(900.0, 2000.0)
        .round();
    final motor = widget.renderizador ?? crearRenderizadorPdf();
    _suscripcion = motor
        .paginas(widget.bytes, anchoPx: anchoPx, maxPaginas: widget.maxPaginas)
        .listen(
          (pagina) {
            if (mounted) setState(() => _paginas.add(pagina));
          },
          onError: (Object e) {
            if (mounted) {
              setState(() {
                _error = e;
                _terminado = true;
              });
            }
          },
          onDone: () {
            if (mounted) setState(() => _terminado = true);
          },
          cancelOnError: true,
        );
  }

  @override
  void dispose() {
    _suscripcion?.cancel();
    super.dispose();
  }

  void _cambiarZoom(int indice) {
    final nuevo = indice.clamp(0, _zooms.length - 1);
    if (nuevo == _zoom) return;
    final ampliadoAntes = _zoom > 0;
    setState(() => _zoom = nuevo);
    if ((nuevo > 0) != ampliadoAntes) {
      widget.onAmpliadoCambiado?.call(nuevo > 0);
    }
  }

  int? get _total => _paginas.isEmpty ? null : _paginas.first.total;

  @override
  Widget build(BuildContext context) {
    // Error, o un "PDF" que el motor abrió sin ninguna página.
    if ((_error != null || _terminado) && _paginas.isEmpty) return _falla();
    if (_paginas.isEmpty) {
      return const Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            CircularProgressIndicator(color: Colors.white),
            SizedBox(height: 12),
            Text('Abriendo PDF…', style: TextStyle(color: Colors.white70)),
          ],
        ),
      );
    }

    return LayoutBuilder(
      builder: (context, c) {
        final factor = _zooms[_zoom];
        final anchoBase = math.min(c.maxWidth - 24, 900.0).clamp(160.0, 900.0);
        final anchoPagina = anchoBase * factor;
        final anchoContenido = math.max(c.maxWidth, anchoPagina + 24);

        final lista = ListView.builder(
          padding: const EdgeInsets.fromLTRB(12, 12, 12, 88),
          itemCount: _paginas.length + 1,
          itemBuilder: (context, i) {
            if (i == _paginas.length) return _pie();
            final p = _paginas[i];
            final total = p.total ?? (_terminado ? _paginas.length : null);
            return Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Center(
                child: Semantics(
                  image: true,
                  label: total == null
                      ? 'Página ${p.numero}'
                      : 'Página ${p.numero} de $total',
                  child: SizedBox(
                    width: anchoPagina,
                    child: AspectRatio(
                      aspectRatio: p.ancho / math.max(1, p.alto),
                      child: DecoratedBox(
                        decoration: const BoxDecoration(
                          color: Colors.white,
                          boxShadow: [
                            BoxShadow(blurRadius: 6, color: Colors.black45),
                          ],
                        ),
                        child: Image.memory(
                          p.imagen,
                          fit: BoxFit.contain,
                          gaplessPlayback: true,
                          filterQuality: FilterQuality.medium,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            );
          },
        );

        return Stack(
          children: [
            GestureDetector(
              onDoubleTap: () => _cambiarZoom(_zoom == 0 ? 2 : 0),
              child: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: SizedBox(
                  width: anchoContenido,
                  height: c.maxHeight,
                  child: lista,
                ),
              ),
            ),
            Positioned(right: 12, bottom: 12, child: _barraZoom(factor)),
          ],
        );
      },
    );
  }

  Widget _barraZoom(double factor) {
    return Material(
      color: Colors.black87,
      borderRadius: BorderRadius.circular(28),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          IconButton(
            tooltip: 'Alejar',
            color: Colors.white,
            onPressed: _zoom == 0 ? null : () => _cambiarZoom(_zoom - 1),
            icon: const Icon(Icons.zoom_out),
          ),
          Text(
            '${(factor * 100).round()} %',
            style: const TextStyle(color: Colors.white),
          ),
          IconButton(
            tooltip: 'Acercar',
            color: Colors.white,
            onPressed: _zoom == _zooms.length - 1
                ? null
                : () => _cambiarZoom(_zoom + 1),
            icon: const Icon(Icons.zoom_in),
          ),
        ],
      ),
    );
  }

  Widget _pie() {
    const estilo = TextStyle(color: Colors.white70);
    if (!_terminado) {
      return const Padding(
        padding: EdgeInsets.all(16),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: Colors.white70,
              ),
            ),
            SizedBox(width: 10),
            Text('Cargando más páginas…', style: estilo),
          ],
        ),
      );
    }
    final total = _total;
    String? aviso;
    if (_error != null) {
      aviso =
          'No se pudieron mostrar las demás páginas. Descarga el PDF para '
          'verlo completo.';
    } else if (total != null && total > _paginas.length) {
      aviso =
          'Se muestran las primeras ${_paginas.length} páginas de $total. '
          'Descarga el PDF para verlo completo.';
    }
    if (aviso == null) return const SizedBox(height: 8);
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Text(aviso, textAlign: TextAlign.center, style: estilo),
    );
  }

  Widget _falla() {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(
              Icons.picture_as_pdf_outlined,
              size: 56,
              color: Colors.white70,
            ),
            const SizedBox(height: 12),
            const Text(
              'No se pudo mostrar este PDF aquí.',
              textAlign: TextAlign.center,
              style: TextStyle(color: Colors.white, fontSize: 16),
            ),
            const SizedBox(height: 4),
            const Text(
              'Puedes descargarlo para abrirlo con otra aplicación.',
              textAlign: TextAlign.center,
              style: TextStyle(color: Colors.white70),
            ),
            if (widget.accionesSiFalla != null) ...[
              const SizedBox(height: 16),
              widget.accionesSiFalla!,
            ],
          ],
        ),
      ),
    );
  }
}
