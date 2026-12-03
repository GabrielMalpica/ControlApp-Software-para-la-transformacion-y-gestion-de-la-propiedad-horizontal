import 'dart:typed_data';

import 'package:printing/printing.dart';

import 'renderizador_pdf.dart';

RenderizadorPdf crearRenderizadorPdf() => _RenderizadorPdfNativo();

/// Android (y escritorio): el motor nativo de `printing` (PdfRenderer).
class _RenderizadorPdfNativo implements RenderizadorPdf {
  @override
  Stream<PaginaPdf> paginas(
    Uint8List bytes, {
    required int anchoPx,
    int maxPaginas = 60,
  }) async* {
    // `printing` pide puntos por pulgada; con hoja carta (8,5") el ancho
    // queda cerca de [anchoPx]. Una página más ancha sale más grande.
    final dpi = (anchoPx / 8.5).clamp(72.0, 300.0);
    // Sin lista de páginas: en Android pedir una que no existe es un error.
    var numero = 0;
    await for (final raster in Printing.raster(bytes, dpi: dpi)) {
      numero++;
      if (numero > maxPaginas) break;
      yield PaginaPdf(
        numero: numero,
        imagen: await raster.toPng(),
        ancho: raster.width,
        alto: raster.height,
      );
    }
  }
}
