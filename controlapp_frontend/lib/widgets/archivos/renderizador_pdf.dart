import 'dart:typed_data';

import 'renderizador_pdf_io.dart'
    if (dart.library.js_interop) 'renderizador_pdf_web.dart'
    as plataforma;

/// Una página de un PDF ya convertida en imagen.
class PaginaPdf {
  /// Número de página (desde 1).
  final int numero;

  /// Total de páginas del documento, si el motor lo sabe de antemano.
  final int? total;

  /// Imagen codificada (PNG en Android, JPEG en la web).
  final Uint8List imagen;
  final int ancho;
  final int alto;

  const PaginaPdf({
    required this.numero,
    required this.imagen,
    required this.ancho,
    required this.alto,
    this.total,
  });
}

/// Convierte las páginas de un PDF en imágenes, una tras otra.
abstract class RenderizadorPdf {
  /// Emite las páginas en orden, como mucho [maxPaginas]. Cancelar la
  /// suscripción detiene el trabajo pendiente.
  Stream<PaginaPdf> paginas(
    Uint8List bytes, {
    required int anchoPx,
    int maxPaginas = 60,
  });
}

/// Android: motor nativo de `printing`. Web: pdf.js propio de
/// `web/pdfjs/` (nunca el de `printing`, que usa eval y un pdf.js viejo).
RenderizadorPdf crearRenderizadorPdf() => plataforma.crearRenderizadorPdf();
