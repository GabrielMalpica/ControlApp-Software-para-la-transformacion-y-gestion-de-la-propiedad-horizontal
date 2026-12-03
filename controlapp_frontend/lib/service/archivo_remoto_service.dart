import 'dart:async';
import 'dart:collection';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'package:flutter_application_1/service/app_constants.dart';
import 'package:flutter_application_1/service/session_service.dart';
import 'package:flutter_application_1/widgets/archivos/tipo_archivo.dart';

/// Un archivo ya descargado (evidencia, comprobante, documento…).
class ArchivoRemoto {
  final String url;
  final Uint8List bytes;
  final String? contentType;

  /// Nombre que mandó el servidor (Content-Disposition), si lo mandó.
  final String? nombre;

  ArchivoRemoto({
    required this.url,
    required this.bytes,
    this.contentType,
    this.nombre,
  });

  late final TipoArchivo tipo = detectarTipoArchivo(
    bytes: bytes,
    contentType: contentType,
    nombre: nombre ?? url,
  );

  late final String mime = mimeDeArchivo(
    bytes: bytes,
    contentType: contentType,
  );
}

/// No se pudo traer el archivo; [mensaje] se puede mostrar tal cual.
class ArchivoNoDisponible implements Exception {
  final String mensaje;
  final int? status;
  const ArchivoNoDisponible(this.mensaje, {this.status});

  @override
  String toString() => mensaje;
}

typedef DescargaHttp =
    Future<http.Response> Function(Uri uri, Map<String, String> headers);

/// Descarga archivos del backend con la sesión (Bearer), los guarda un rato en
/// memoria y junta las peticiones simultáneas a la misma URL: la miniatura y
/// el visor usan una sola descarga.
///
/// Solo memoria (nada en disco) y se vacía al cerrar sesión: son evidencias y
/// documentos privados.
class ArchivoRemotoService {
  ArchivoRemotoService({
    DescargaHttp? descargar,
    Future<String?> Function()? token,
    this.maxBytesCache = 40 * 1024 * 1024,
  }) : _descargar = descargar ?? _descargaPorDefecto,
       _token = token ?? (() => SessionService().getToken());

  /// Instancia de la app. Las pruebas la reemplazan por una con descarga falsa.
  static ArchivoRemotoService instance = ArchivoRemotoService();

  static const Duration tiempoLimite = Duration(seconds: 60);

  final DescargaHttp _descargar;
  final Future<String?> Function() _token;
  final int maxBytesCache;

  final LinkedHashMap<String, ArchivoRemoto> _cache =
      LinkedHashMap<String, ArchivoRemoto>();
  final Map<String, Future<ArchivoRemoto>> _enCurso = {};
  int _bytesEnCache = 0;
  int _generacion = 0;

  static Future<http.Response> _descargaPorDefecto(
    Uri uri,
    Map<String, String> headers,
  ) {
    // http.get usa el cliente global de la app (en Android renueva la sesión
    // ante un 401 y manda la versión de la app).
    return http.get(uri, headers: headers).timeout(tiempoLimite);
  }

  /// ¿La URL es de nuestro backend? Solo a esas se les manda la sesión.
  static bool esUrlPropia(String url) {
    final base = AppConstants.baseUrl;
    return base.isNotEmpty && url.startsWith(base);
  }

  /// El archivo si ya está en memoria (para pintarlo sin esperar).
  ArchivoRemoto? enCache(String url) {
    final hit = _cache.remove(url);
    if (hit == null) return null;
    _cache[url] = hit; // al final: usado hace poco
    return hit;
  }

  Future<ArchivoRemoto> obtener(String url) {
    final hit = enCache(url);
    if (hit != null) return Future.value(hit);
    final curso = _enCurso[url];
    if (curso != null) return curso;

    final generacion = _generacion;
    final futuro = _traer(url).then((archivo) {
      if (generacion == _generacion) _guardar(archivo);
      return archivo;
    });
    _enCurso[url] = futuro;
    futuro
        .catchError((_) => ArchivoRemoto(url: url, bytes: Uint8List(0)))
        .whenComplete(() {
          if (identical(_enCurso[url], futuro)) _enCurso.remove(url);
        });
    return futuro;
  }

  /// Prueba las URLs en orden y devuelve el primer archivo que se pudo bajar.
  Future<ArchivoRemoto> obtenerPrimero(List<String> urls) async {
    final limpias = urls.map((u) => u.trim()).where((u) => u.isNotEmpty);
    ArchivoNoDisponible? ultimo;
    for (final url in limpias) {
      try {
        return await obtener(url);
      } on ArchivoNoDisponible catch (e) {
        ultimo = e;
      }
    }
    throw ultimo ?? const ArchivoNoDisponible('No hay archivo para mostrar.');
  }

  /// Olvida todo lo guardado (al cerrar sesión).
  void limpiar() {
    _generacion++;
    _cache.clear();
    _enCurso.clear();
    _bytesEnCache = 0;
  }

  @visibleForTesting
  int get bytesEnCache => _bytesEnCache;

  Future<ArchivoRemoto> _traer(String url) async {
    final uri = Uri.tryParse(url);
    if (uri == null || !uri.hasScheme) {
      throw const ArchivoNoDisponible('El enlace del archivo no es válido.');
    }
    final headers = <String, String>{};
    if (esUrlPropia(url)) {
      final token = await _token();
      if (token != null && token.isNotEmpty) {
        headers['Authorization'] = 'Bearer $token';
      }
    }

    final http.Response resp;
    try {
      resp = await _descargar(uri, headers);
    } on TimeoutException {
      throw const ArchivoNoDisponible(
        'El archivo tardó demasiado en llegar. Revisa la conexión e '
        'inténtalo de nuevo.',
      );
    } catch (_) {
      throw const ArchivoNoDisponible(
        'No se pudo descargar el archivo. Revisa la conexión e inténtalo de '
        'nuevo.',
      );
    }

    final status = resp.statusCode;
    if (status == 401 || status == 403) {
      throw ArchivoNoDisponible(
        'No tienes permiso para ver este archivo.',
        status: status,
      );
    }
    if (status == 404 || status == 410) {
      throw ArchivoNoDisponible(
        'El archivo no está disponible.',
        status: status,
      );
    }
    if (status < 200 || status >= 300) {
      throw ArchivoNoDisponible(
        'No se pudo descargar el archivo (error $status).',
        status: status,
      );
    }

    return ArchivoRemoto(
      url: url,
      bytes: resp.bodyBytes,
      contentType: resp.headers['content-type'],
      nombre: nombreDeContentDisposition(resp.headers['content-disposition']),
    );
  }

  void _guardar(ArchivoRemoto archivo) {
    final tamano = archivo.bytes.length;
    // Uno muy grande no se guarda: sacaría de memoria todo lo demás.
    if (tamano == 0 || tamano > maxBytesCache ~/ 2) return;
    final previo = _cache.remove(archivo.url);
    if (previo != null) _bytesEnCache -= previo.bytes.length;
    _cache[archivo.url] = archivo;
    _bytesEnCache += tamano;
    while (_bytesEnCache > maxBytesCache && _cache.isNotEmpty) {
      final viejo = _cache.keys.first;
      _bytesEnCache -= _cache.remove(viejo)!.bytes.length;
    }
  }
}

/// Nombre del archivo en una cabecera Content-Disposition
/// (`filename*=UTF-8''…` o `filename="…"`), o null.
String? nombreDeContentDisposition(String? valor) {
  if (valor == null || valor.isEmpty) return null;
  final extendido = RegExp(
    r"filename\*\s*=\s*([^']*)'[^']*'([^;]+)",
    caseSensitive: false,
  ).firstMatch(valor);
  if (extendido != null) {
    try {
      final nombre = Uri.decodeComponent(extendido.group(2)!.trim());
      if (nombre.isNotEmpty) return nombre;
    } catch (_) {
      // sigue con filename=
    }
  }
  final simple = RegExp(
    r'filename\s*=\s*(?:"([^"]*)"|([^;]+))',
    caseSensitive: false,
  ).firstMatch(valor);
  final nombre = (simple?.group(1) ?? simple?.group(2))?.trim();
  return (nombre == null || nombre.isEmpty) ? null : nombre;
}
