import 'dart:async';
import 'dart:js_interop';
import 'dart:typed_data';

import 'package:web/web.dart' as web;

const bool puedeAbrirEnPestanaNueva = true;

String _urlTemporal(Uint8List bytes, String mime) {
  final blob = web.Blob(
    <JSAny>[bytes.toJS].toJS,
    web.BlobPropertyBag(type: mime),
  );
  return web.URL.createObjectURL(blob);
}

/// Descarga el archivo con su nombre (enlace con `download`).
Future<bool> guardarArchivo(
  Uint8List bytes, {
  required String nombre,
  required String mime,
}) async {
  final url = _urlTemporal(bytes, mime);
  final enlace = web.HTMLAnchorElement()
    ..href = url
    ..download = nombre
    ..style.display = 'none';
  web.document.body?.append(enlace);
  enlace.click();
  enlace.remove();
  // Se suelta después: algunos navegadores leen el blob un poco más tarde.
  Timer(const Duration(seconds: 30), () => web.URL.revokeObjectURL(url));
  return true;
}

/// Abre el archivo en una pestaña nueva (el visor de PDF del navegador).
bool abrirEnPestanaNueva(Uint8List bytes, {required String mime}) {
  final url = _urlTemporal(bytes, mime);
  final ventana = web.window.open(url, '_blank');
  Timer(const Duration(minutes: 2), () => web.URL.revokeObjectURL(url));
  return ventana != null;
}
