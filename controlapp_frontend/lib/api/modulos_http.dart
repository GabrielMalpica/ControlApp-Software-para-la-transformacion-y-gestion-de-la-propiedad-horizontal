import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'package:flutter_application_1/service/api_client.dart';
import 'package:flutter_application_1/service/app_constants.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/session_service.dart';
import 'package:flutter_application_1/service/upload_media_type.dart';

/// Archivo elegido en la app para subir (fotos, PDF de laboratorio, soportes).
class ArchivoSubida {
  const ArchivoSubida({required this.nombre, required this.bytes});

  final String nombre;
  final Uint8List bytes;
}

/// Error de una petición de módulo: el mensaje del servidor listo para
/// mostrar (es su `toString`, así `AppError.messageOf` lo deja igual) más el
/// estado HTTP y el `code` del backend para decidir qué hacer.
class ErrorModulo implements Exception {
  const ErrorModulo(this.mensaje, {required this.status, this.codigo});

  final String mensaje;
  final int status;
  final String? codigo;

  static ErrorModulo deRespuesta(http.Response r, String fallback) {
    String? codigo;
    try {
      final cuerpo = jsonDecode(r.body);
      if (cuerpo is Map && cuerpo['code'] != null) {
        codigo = cuerpo['code'].toString();
      }
    } catch (_) {}
    return ErrorModulo(
      AppError.fromResponseBody(r.body, fallback: fallback),
      status: r.statusCode,
      codigo: codigo,
    );
  }

  @override
  String toString() => mensaje;
}

/// Peticiones de los módulos Piscinas, Comercial y Novedades: JSON con el
/// token de la sesión, multipart con archivos y descargas de PDF.
class ModulosHttp {
  ModulosHttp(this.base);

  /// Ruta del módulo, por ejemplo `/piscinas`.
  final String base;
  final ApiClient _client = ApiClient();
  final SessionService _session = SessionService();

  String _url(String ruta) => '${AppConstants.baseUrl}$base$ruta';

  dynamic _decodificar(http.Response r, String fallback) {
    if (r.statusCode < 200 || r.statusCode >= 300) {
      throw ErrorModulo.deRespuesta(r, fallback);
    }
    if (r.body.isEmpty) return null;
    return jsonDecode(r.body);
  }

  Future<dynamic> get(
    String ruta, {
    Map<String, String?>? query,
    String fallback = 'No se pudo consultar.',
  }) async {
    final limpio = <String, String>{
      for (final e in (query ?? const {}).entries)
        if (e.value != null && e.value!.isNotEmpty) e.key: e.value!,
    };
    final qs = limpio.isEmpty ? '' : '?${Uri(queryParameters: limpio).query}';
    return _decodificar(await _client.get(_url('$ruta$qs')), fallback);
  }

  Future<dynamic> post(
    String ruta, {
    Object? body,
    String fallback = 'No se pudo guardar.',
  }) async => _decodificar(
    await _client.post(_url(ruta), body: body ?? const <String, dynamic>{}),
    fallback,
  );

  Future<dynamic> put(
    String ruta, {
    Object? body,
    String fallback = 'No se pudo guardar.',
  }) async => _decodificar(await _client.put(_url(ruta), body: body), fallback);

  Future<dynamic> patch(
    String ruta, {
    Object? body,
    String fallback = 'No se pudo guardar.',
  }) async =>
      _decodificar(await _client.patch(_url(ruta), body: body), fallback);

  Future<dynamic> delete(
    String ruta, {
    Object? body,
    String fallback = 'No se pudo eliminar.',
  }) async =>
      _decodificar(await _client.delete(_url(ruta), body: body), fallback);

  /// Multipart: los campos que no son texto se mandan como JSON.
  Future<dynamic> multipart(
    String ruta, {
    String metodo = 'POST',
    Map<String, Object?> campos = const {},
    String campoArchivos = 'fotos',
    List<ArchivoSubida> archivos = const [],
    String fallback = 'No se pudo guardar.',
  }) async {
    final token = await _session.getToken();
    final req = http.MultipartRequest(metodo, Uri.parse(_url(ruta)));
    req.headers['Accept'] = 'application/json';
    if (token != null && token.isNotEmpty) {
      req.headers['Authorization'] = 'Bearer $token';
    }
    campos.forEach((clave, valor) {
      if (valor == null) return;
      req.fields[clave] = valor is String ? valor : jsonEncode(valor);
    });
    for (final archivo in archivos) {
      req.files.add(
        http.MultipartFile.fromBytes(
          campoArchivos,
          archivo.bytes,
          filename: archivo.nombre,
          contentType: uploadMediaTypeFromName(archivo.nombre),
        ),
      );
    }
    final respuesta = await http.Response.fromStream(
      await req.send().timeout(const Duration(seconds: 120)),
    );
    return _decodificar(respuesta, fallback);
  }

  /// Descarga un PDF (GET, o POST con cuerpo JSON).
  Future<Uint8List> pdf(
    String ruta, {
    Object? body,
    String fallback = 'No se pudo descargar el documento.',
  }) async {
    final r = body == null
        ? await _client.get(_url(ruta))
        : await _client.post(_url(ruta), body: body);
    if (r.statusCode < 200 || r.statusCode >= 300) {
      throw ErrorModulo.deRespuesta(r, fallback);
    }
    return r.bodyBytes;
  }
}

List<Map<String, dynamic>> listaMapas(dynamic valor) =>
    (valor as List? ?? const [])
        .whereType<Map>()
        .map((m) => Map<String, dynamic>.from(m))
        .toList();

Map<String, dynamic> mapa(dynamic valor) =>
    valor is Map ? Map<String, dynamic>.from(valor) : <String, dynamic>{};
