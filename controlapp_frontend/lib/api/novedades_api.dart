import 'package:flutter_application_1/api/modulos_http.dart';

/// Novedades operativas compartidas por Piscinas y Comercial (`/novedades`).
class NovedadesApi {
  final ModulosHttp _http = ModulosHttp('/novedades');

  Future<List<Map<String, dynamic>>> listar({
    String? conjuntoId,
    bool abiertas = false,
  }) async => listaMapas(
    await _http.get(
      '',
      query: {'conjuntoId': conjuntoId, 'abiertas': abiertas ? 'true' : null},
    ),
  );

  Future<void> reportar({
    required String conjuntoId,
    required String titulo,
    required String descripcion,
    int? piscinaId,
    int? tareaId,
    List<ArchivoSubida> fotos = const [],
  }) => _http.multipart(
    '',
    campos: {
      'conjuntoId': conjuntoId,
      'titulo': titulo,
      'descripcion': descripcion,
      if (piscinaId != null) 'piscinaId': '$piscinaId',
      if (tareaId != null) 'tareaId': '$tareaId',
    },
    archivos: fotos,
    fallback: 'No se pudo reportar la novedad.',
  );

  Future<void> clasificar(
    int id,
    String clasificacion, {
    String? observacion,
  }) => _http.post(
    '/$id/clasificar',
    body: {
      'clasificacion': clasificacion,
      if (observacion != null) 'observacion': observacion,
    },
  );

  Future<Map<String, dynamic>> solicitarCotizacion(
    int id, {
    String? lineaCodigo,
  }) async => mapa(
    await _http.post(
      '/$id/solicitar-cotizacion',
      body: {if (lineaCodigo != null) 'lineaCodigo': lineaCodigo},
    ),
  );

  Future<void> resolver(int id, String resolucion, {bool descartar = false}) =>
      _http.post(
        '/$id/resolver',
        body: {'resolucion': resolucion, 'descartar': descartar},
      );
}
