import 'dart:async';
import 'dart:js_interop';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:web/web.dart' as web;

import 'renderizador_pdf.dart';

/// Versión de pdf.js alojada en `web/pdfjs/<versión>/` (ver LEEME.md allí).
/// Debe ser 4.2.67 o posterior (CVE-2024-4367).
const versionPdfJs = '4.10.38';

/// Lado máximo del lienzo: más grande gasta memoria sin verse mejor.
const _ladoMaximoPx = 4096;

RenderizadorPdf crearRenderizadorPdf() => _RenderizadorPdfJs();

extension type _PdfJs._(JSObject _) implements JSObject {
  @JS('GlobalWorkerOptions')
  external _OpcionesWorker get opcionesWorker;
  external _TareaCarga getDocument(_ParametrosDocumento parametros);
}

extension type _OpcionesWorker._(JSObject _) implements JSObject {
  external set workerSrc(String valor);
}

extension type _ParametrosDocumento._(JSObject _) implements JSObject {
  external factory _ParametrosDocumento({
    JSUint8Array data,
    bool isEvalSupported,
    bool enableXfa,
    String standardFontDataUrl,
  });
}

extension type _TareaCarga._(JSObject _) implements JSObject {
  external JSPromise<_DocumentoPdfJs> get promise;
  external JSPromise<JSAny?> destroy();
}

extension type _DocumentoPdfJs._(JSObject _) implements JSObject {
  external int get numPages;
  external JSPromise<_PaginaPdfJs> getPage(int numero);
}

extension type _PaginaPdfJs._(JSObject _) implements JSObject {
  external _Vista getViewport(_ParametrosVista parametros);
  external _TareaRender render(_ParametrosRender parametros);
  external bool cleanup();
}

extension type _ParametrosVista._(JSObject _) implements JSObject {
  external factory _ParametrosVista({double scale});
}

extension type _Vista._(JSObject _) implements JSObject {
  external double get width;
  external double get height;
}

extension type _ParametrosRender._(JSObject _) implements JSObject {
  external factory _ParametrosRender({
    web.CanvasRenderingContext2D canvasContext,
    _Vista viewport,
  });
}

extension type _TareaRender._(JSObject _) implements JSObject {
  external JSPromise<JSAny?> get promise;
}

Uri _base() => Uri.parse(web.document.baseURI);

Future<_PdfJs>? _cargando;

/// Carga pdf.js la primera vez que se abre un PDF (no pesa en el arranque).
Future<_PdfJs> _cargarPdfJs() {
  return _cargando ??=
      () async {
        final carpeta = _base().resolve('pdfjs/$versionPdfJs/');
        final modulo = await importModule(
          carpeta.resolve('pdf.min.mjs').toString().toJS,
        ).toDart;
        final pdfjs = modulo as _PdfJs;
        pdfjs.opcionesWorker.workerSrc = carpeta
            .resolve('pdf.worker.min.mjs')
            .toString();
        return pdfjs;
      }().catchError((Object e) {
        // Sin red o sin el archivo: el próximo PDF lo vuelve a intentar.
        _cargando = null;
        throw e;
      });
}

class _RenderizadorPdfJs implements RenderizadorPdf {
  @override
  Stream<PaginaPdf> paginas(
    Uint8List bytes, {
    required int anchoPx,
    int maxPaginas = 60,
  }) async* {
    final pdfjs = await _cargarPdfJs();
    final fuentes = _base().resolve('pdfjs/$versionPdfJs/standard_fonts/');
    // pdf.js entrega los datos al worker y los deja inservibles: se le pasa
    // una copia para no dañar la que guarda la caché de archivos.
    final tarea = pdfjs.getDocument(
      _ParametrosDocumento(
        data: Uint8List.fromList(bytes).toJS,
        // Sin eval/new Function: lo exige la Content-Security-Policy.
        isEvalSupported: false,
        enableXfa: false,
        standardFontDataUrl: fuentes.toString(),
      ),
    );
    try {
      final documento = await tarea.promise.toDart;
      final total = documento.numPages;
      final hasta = math.min(total, maxPaginas);
      for (var numero = 1; numero <= hasta; numero++) {
        final pagina = await documento.getPage(numero).toDart;
        try {
          yield await _renderizar(pagina, numero, total, anchoPx);
        } finally {
          pagina.cleanup();
        }
      }
    } finally {
      unawaited(tarea.destroy().toDart.then((_) {}, onError: (_) {}));
    }
  }

  Future<PaginaPdf> _renderizar(
    _PaginaPdfJs pagina,
    int numero,
    int total,
    int anchoPx,
  ) async {
    final natural = pagina.getViewport(_ParametrosVista(scale: 1));
    final escala = math.min(
      anchoPx / natural.width,
      _ladoMaximoPx / math.max(natural.width, natural.height),
    );
    final vista = pagina.getViewport(_ParametrosVista(scale: escala));
    final canvas = web.HTMLCanvasElement()
      ..width = vista.width.floor()
      ..height = vista.height.floor();
    try {
      final contexto = canvas.getContext('2d') as web.CanvasRenderingContext2D;
      await pagina
          .render(_ParametrosRender(canvasContext: contexto, viewport: vista))
          .promise
          .toDart;
      return PaginaPdf(
        numero: numero,
        total: total,
        imagen: await _codificar(canvas),
        ancho: canvas.width,
        alto: canvas.height,
      );
    } finally {
      // Suelta la memoria del lienzo de una vez.
      canvas
        ..width = 0
        ..height = 0;
    }
  }
}

/// JPEG de buena calidad: mucho más rápido de codificar que PNG en lienzos
/// grandes y el texto se lee igual.
Future<Uint8List> _codificar(web.HTMLCanvasElement canvas) {
  final completer = Completer<Uint8List>();
  canvas.toBlob(
    ((web.Blob? blob) {
      if (blob == null) {
        completer.completeError(StateError('No se pudo dibujar la página.'));
        return;
      }
      blob.arrayBuffer().toDart.then(
        (buffer) => completer.complete(buffer.toDart.asUint8List()),
        onError: completer.completeError,
      );
    }).toJS,
    'image/jpeg',
    0.9.toJS,
  );
  return completer.future;
}
