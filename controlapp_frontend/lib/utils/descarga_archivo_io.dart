import 'dart:io';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';

/// En el celular no hay "pestaña nueva": el visor solo ofrece guardar.
const bool puedeAbrirEnPestanaNueva = false;

/// Abre el "Guardar como" del sistema. Devuelve false si la persona canceló.
Future<bool> guardarArchivo(
  Uint8List bytes, {
  required String nombre,
  required String mime,
}) async {
  final ruta = await FilePicker.platform.saveFile(
    dialogTitle: 'Guardar archivo',
    fileName: nombre,
    bytes: bytes,
  );
  if (ruta == null) return false;
  // En Android el sistema ya escribió los bytes; en escritorio solo devuelve
  // la ruta elegida.
  if (!Platform.isAndroid && !Platform.isIOS) {
    final archivo = File(ruta);
    if (!await archivo.exists() || await archivo.length() != bytes.length) {
      await archivo.writeAsBytes(bytes, flush: true);
    }
  }
  return true;
}

bool abrirEnPestanaNueva(Uint8List bytes, {required String mime}) => false;
