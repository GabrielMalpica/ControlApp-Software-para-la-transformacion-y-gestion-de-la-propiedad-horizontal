import 'dart:typed_data';

/// Cómo se puede mostrar un archivo en la app.
enum TipoArchivo { imagen, pdf, otro }

const _mimesImagen = {'image/jpeg', 'image/png', 'image/webp', 'image/gif'};
const _extensionesImagen = {'.jpg', '.jpeg', '.png', '.webp', '.gif'};

/// Tipo MIME según los primeros bytes del archivo, o null si no se reconoce.
/// Se prefiere a lo que diga el servidor o la extensión: los enlaces de Drive
/// guardados no dicen qué son y un archivo puede venir mal nombrado.
String? mimePorFirma(Uint8List bytes) {
  bool empieza(List<int> firma, [int desde = 0]) {
    if (bytes.length < desde + firma.length) return false;
    for (var i = 0; i < firma.length; i++) {
      if (bytes[desde + i] != firma[i]) return false;
    }
    return true;
  }

  if (empieza(const [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  if (empieza(const [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (empieza(const [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }
  // RIFF....WEBP
  if (empieza(const [0x52, 0x49, 0x46, 0x46]) &&
      empieza(const [0x57, 0x45, 0x42, 0x50], 8)) {
    return 'image/webp';
  }
  if (empieza(const [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  return null;
}

String _mimeLimpio(String? contentType) =>
    (contentType ?? '').split(';').first.trim().toLowerCase();

String _extension(String? nombre) {
  final limpio = (nombre ?? '').split('?').first.split('#').first.trim();
  final punto = limpio.lastIndexOf('.');
  if (punto < 0 || punto < limpio.lastIndexOf('/')) return '';
  return limpio.substring(punto).toLowerCase();
}

/// Decide cómo mostrar un archivo: primero por sus bytes, luego por el
/// `Content-Type` y por último por la extensión del nombre.
TipoArchivo detectarTipoArchivo({
  Uint8List? bytes,
  String? contentType,
  String? nombre,
}) {
  final firma = bytes == null ? null : mimePorFirma(bytes);
  if (firma != null) {
    return firma == 'application/pdf' ? TipoArchivo.pdf : TipoArchivo.imagen;
  }
  // Bytes que no son ni imagen ni PDF conocidos: no se intenta pintarlos.
  if (bytes != null && bytes.isNotEmpty) return TipoArchivo.otro;

  final mime = _mimeLimpio(contentType);
  if (mime == 'application/pdf') return TipoArchivo.pdf;
  if (_mimesImagen.contains(mime)) return TipoArchivo.imagen;

  final ext = _extension(nombre);
  if (ext == '.pdf') return TipoArchivo.pdf;
  if (_extensionesImagen.contains(ext)) return TipoArchivo.imagen;
  return TipoArchivo.otro;
}

/// MIME a usar al descargar o abrir el archivo.
String mimeDeArchivo({Uint8List? bytes, String? contentType}) {
  final firma = bytes == null ? null : mimePorFirma(bytes);
  if (firma != null) return firma;
  final mime = _mimeLimpio(contentType);
  return mime.isEmpty ? 'application/octet-stream' : mime;
}

const _extensionPorMime = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/// Nombre para guardar el archivo: el que trae (si tiene extensión) o uno
/// genérico con la extensión que corresponde a su contenido.
String nombreParaDescarga({
  String? nombre,
  required String mime,
  String base = 'archivo',
}) {
  final limpio = (nombre ?? '')
      .replaceAll(RegExp(r'[\\/:*?"<>|\x00-\x1f]'), '-')
      .trim();
  final ext = _extensionPorMime[mime];
  if (limpio.isNotEmpty) {
    if (_extension(limpio).isNotEmpty || ext == null) return limpio;
    return '$limpio.$ext';
  }
  return ext == null ? base : '$base.$ext';
}

/// Texto corto del tipo para mostrar a la persona ("PDF", "Imagen JPG"…).
String etiquetaTipoArchivo(TipoArchivo tipo, String mime) {
  switch (tipo) {
    case TipoArchivo.pdf:
      return 'Documento PDF';
    case TipoArchivo.imagen:
      final ext = _extensionPorMime[mime];
      return ext == null ? 'Imagen' : 'Imagen ${ext.toUpperCase()}';
    case TipoArchivo.otro:
      return mime == 'application/octet-stream' ? 'Archivo' : 'Archivo ($mime)';
  }
}

/// Tamaño legible: "850 KB", "2,4 MB".
String tamanoLegible(int bytes) {
  if (bytes < 1024) return '$bytes B';
  if (bytes < 1024 * 1024) return '${(bytes / 1024).round()} KB';
  final mb = bytes / (1024 * 1024);
  return '${mb.toStringAsFixed(1).replaceAll('.', ',')} MB';
}
