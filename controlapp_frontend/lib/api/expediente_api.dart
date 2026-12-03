import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/model/expediente_laboral_model.dart';
import 'package:flutter_application_1/service/app_constants.dart';

/// Expediente laboral: rutas `/expedientes` del backend
/// (docs/expediente-laboral.md). Los archivos nunca salen como enlace de
/// Drive: se ven por [urlArchivo] con la sesión, en el visor de la app.
class ExpedienteApi {
  ExpedienteApi({ModulosHttp? http})
    : _http = http ?? ModulosHttp('/expedientes');

  final ModulosHttp _http;

  /// `code` del backend cuando el mismo archivo ya está en otro expediente.
  static const String duplicadoOtraPersona = 'DOCUMENTO_DUPLICADO_OTRA_PERSONA';

  /// URL del archivo de un documento (con la sesión; la abre el visor).
  static String urlArchivo(int documentoId, {bool descarga = false}) =>
      '${AppConstants.baseUrl}/expedientes/documentos/$documentoId/archivo'
      '${descarga ? '?descarga=1' : ''}';

  Future<ListaExpedientes> listar({
    String? q,
    String? filtro,
    String estado = 'activos',
  }) async => ListaExpedientes.fromJson(
    mapa(
      await _http.get(
        '',
        query: {'q': q?.trim(), 'filtro': filtro, 'estado': estado},
        fallback: 'No se pudieron cargar los expedientes.',
      ),
    ),
  );

  Future<ExpedienteLaboral> obtener(String usuarioId) async =>
      ExpedienteLaboral.fromJson(
        mapa(
          await _http.get(
            '/${Uri.encodeComponent(usuarioId)}',
            fallback: 'No se pudo cargar el expediente.',
          ),
        ),
      );

  Future<List<EventoExpediente>> historial(String usuarioId) async =>
      listaMapas(
        await _http.get('/${Uri.encodeComponent(usuarioId)}/historial'),
      ).map(EventoExpediente.fromJson).toList();

  Future<VersionesDocumento> versiones(int documentoId) async =>
      VersionesDocumento.fromJson(
        mapa(await _http.get('/documentos/$documentoId/versiones')),
      );

  /// Tipos activos con `obligatorio` para ese rol y funciones.
  Future<List<TipoDocumentoLaboral>> requisitos({
    required String rol,
    List<String> funciones = const [],
  }) async => listaMapas(
    await _http.get(
      '/requisitos',
      query: {'rol': rol, 'funciones': funciones.join(',')},
    ),
  ).map(TipoDocumentoLaboral.fromJson).toList();

  Future<List<TipoDocumentoLaboral>> tipos() async => listaMapas(
    await _http.get('/config/tipos'),
  ).map(TipoDocumentoLaboral.fromJson).toList();

  Future<TipoDocumentoLaboral> crearTipo(Map<String, dynamic> datos) async =>
      TipoDocumentoLaboral.fromJson(
        mapa(await _http.post('/config/tipos', body: datos)),
      );

  Future<TipoDocumentoLaboral> editarTipo(
    int id,
    Map<String, dynamic> cambios,
  ) async => TipoDocumentoLaboral.fromJson(
    mapa(await _http.patch('/config/tipos/$id', body: cambios)),
  );

  Map<String, Object?> _camposDocumento({
    DateTime? fechaExpedicion,
    DateTime? fechaVencimiento,
    String? observaciones,
    bool confirmarDuplicado = false,
  }) => {
    if (fechaExpedicion != null)
      'fechaExpedicion': fechaParaApi(fechaExpedicion),
    if (fechaVencimiento != null)
      'fechaVencimiento': fechaParaApi(fechaVencimiento),
    if ((observaciones ?? '').trim().isNotEmpty)
      'observaciones': observaciones!.trim(),
    if (confirmarDuplicado) 'confirmarDuplicado': 'true',
  };

  Future<DocumentoLaboral> subir(
    String usuarioId, {
    required int tipoDocumentoId,
    required ArchivoSubida archivo,
    DateTime? fechaExpedicion,
    DateTime? fechaVencimiento,
    String? observaciones,
    bool confirmarDuplicado = false,
    bool desdeCreacionUsuario = false,
  }) async => DocumentoLaboral.fromJson(
    mapa(
      await _http.multipart(
        '/${Uri.encodeComponent(usuarioId)}/documentos',
        campos: {
          'tipoDocumentoId': '$tipoDocumentoId',
          if (desdeCreacionUsuario) 'origen': 'CREACION_USUARIO',
          ..._camposDocumento(
            fechaExpedicion: fechaExpedicion,
            fechaVencimiento: fechaVencimiento,
            observaciones: observaciones,
            confirmarDuplicado: confirmarDuplicado,
          ),
        },
        campoArchivos: 'archivo',
        archivos: [archivo],
        fallback: 'No se pudo subir el documento.',
      ),
    ),
  );

  Future<DocumentoLaboral> reemplazar(
    int documentoId, {
    required ArchivoSubida archivo,
    DateTime? fechaExpedicion,
    DateTime? fechaVencimiento,
    String? observaciones,
    bool confirmarDuplicado = false,
  }) async => DocumentoLaboral.fromJson(
    mapa(
      await _http.multipart(
        '/documentos/$documentoId/reemplazar',
        campos: _camposDocumento(
          fechaExpedicion: fechaExpedicion,
          fechaVencimiento: fechaVencimiento,
          observaciones: observaciones,
          confirmarDuplicado: confirmarDuplicado,
        ),
        campoArchivos: 'archivo',
        archivos: [archivo],
        fallback: 'No se pudo reemplazar el documento.',
      ),
    ),
  );

  /// Cambia fechas u observaciones de la versión vigente (null borra).
  Future<DocumentoLaboral> editar(
    int documentoId, {
    required DateTime? fechaExpedicion,
    required DateTime? fechaVencimiento,
    required String? observaciones,
  }) async => DocumentoLaboral.fromJson(
    mapa(
      await _http.patch(
        '/documentos/$documentoId',
        body: {
          'fechaExpedicion': fechaExpedicion == null
              ? null
              : fechaParaApi(fechaExpedicion),
          'fechaVencimiento': fechaVencimiento == null
              ? null
              : fechaParaApi(fechaVencimiento),
          'observaciones': (observaciones ?? '').trim().isEmpty
              ? null
              : observaciones!.trim(),
        },
      ),
    ),
  );

  /// Devuelve la versión restaurada, si la había.
  Future<int?> anular(int documentoId, String motivo) async {
    final r = mapa(
      await _http.post(
        '/documentos/$documentoId/anular',
        body: {'motivo': motivo},
      ),
    );
    final v = r['versionRestaurada'];
    return v is num ? v.toInt() : null;
  }

  Future<void> purgar(int documentoId, String motivo) async {
    await _http.delete(
      '/documentos/$documentoId',
      body: {'motivo': motivo},
      fallback: 'No se pudo purgar el documento.',
    );
  }
}
