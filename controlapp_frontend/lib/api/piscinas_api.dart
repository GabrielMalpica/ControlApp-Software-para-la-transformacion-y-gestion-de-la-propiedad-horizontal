import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:http/http.dart' as http;

import 'package:flutter_application_1/api/api_error.dart';
import 'package:flutter_application_1/api/evidencias_multipart.dart';
import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/model/evidencia_adjunto_model.dart';
import 'package:flutter_application_1/model/medicion_pendiente_model.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/service/app_constants.dart';
import 'package:flutter_application_1/service/session_service.dart';

/// Módulo Piscinas: rutas `/piscinas` del backend (docs/piscinas.md).
class PiscinasApi {
  final ModulosHttp _http = ModulosHttp('/piscinas');

  Future<Map<String, dynamic>> panel({String? conjuntoId}) async =>
      mapa(await _http.get('/panel', query: {'conjuntoId': conjuntoId}));

  Future<Map<String, dynamic>> indicadores({
    String? conjuntoId,
    DateTime? desde,
    DateTime? hasta,
  }) async => mapa(
    await _http.get(
      '/indicadores',
      query: {
        'conjuntoId': conjuntoId,
        'desde': desde?.toIso8601String(),
        'hasta': hasta?.toIso8601String(),
      },
    ),
  );

  Future<List<PiscinaResumen>> listar({
    String? conjuntoId,
    bool incluirInactivas = false,
  }) async => listaMapas(
    await _http.get(
      '',
      query: {
        'conjuntoId': conjuntoId,
        'incluirInactivas': incluirInactivas ? 'true' : null,
      },
    ),
  ).map(PiscinaResumen.fromJson).toList();

  Future<PiscinaFicha> obtener(int id) async =>
      PiscinaFicha.fromJson(mapa(await _http.get('/$id')));

  Future<Map<String, dynamic>> crear(Map<String, dynamic> datos) async =>
      mapa(await _http.post('', body: datos));

  Future<Map<String, dynamic>> actualizar(
    int id,
    Map<String, dynamic> datos,
  ) async => mapa(await _http.patch('/$id', body: datos));

  Future<void> confirmarVolumen(
    int id, {
    required num volumenM3,
    required String nota,
  }) =>
      _http.post('/$id/volumen', body: {'volumenM3': volumenM3, 'nota': nota});

  Future<void> cambiarActivo(
    int id, {
    required bool activo,
    required String motivo,
  }) => _http.post('/$id/activo', body: {'activo': activo, 'motivo': motivo});

  Future<void> configurarParametros(int id, List<Map<String, dynamic>> items) =>
      _http.put('/$id/parametros', body: {'items': items});

  Future<Map<String, dynamic>> cambiarEstado(
    int id, {
    required String estado,
    required String motivo,
    String? condiciones,
  }) async => mapa(
    await _http.post(
      '/$id/estado',
      body: {
        'estado': estado,
        'motivo': motivo,
        'condicionesReapertura': condiciones,
      },
    ),
  );

  Future<Map<String, dynamic>> historial(int id) async =>
      mapa(await _http.get('/$id/historial'));

  Future<List<String>> actividadesSugeridas() async =>
      ((mapa(await _http.get('/actividades-sugeridas'))['actividades']
                  as List?) ??
              const [])
          .map((e) => '$e')
          .toList();

  Future<Map<String, dynamic>> crearPreventivas(
    int id,
    List<Map<String, dynamic>> actividades,
  ) async => mapa(
    await _http.post('/$id/preventivas', body: {'actividades': actividades}),
  );

  /// Respuestas sin convertir, para guardarlas en el teléfono (sin señal).
  Future<List<Map<String, dynamic>>> listarCrudo() async =>
      listaMapas(await _http.get(''));

  Future<Map<String, dynamic>> formularioMedicionCrudo(int id) async =>
      mapa(await _http.get('/$id/formulario-medicion'));

  Future<(Map<String, dynamic>, List<ParametroMedicion>)> formularioMedicion(
    int id,
  ) async {
    final datos = mapa(await _http.get('/$id/formulario-medicion'));
    return (
      mapa(datos['piscina']),
      listaMapas(datos['parametros']).map(ParametroMedicion.fromJson).toList(),
    );
  }

  Future<Map<String, dynamic>> registrarMedicion({
    required int piscinaId,
    required String clienteMedicionId,
    required List<LecturaCaptura> lecturas,
    String? observaciones,
    String? metodo,
    String? equipo,
    List<ArchivoSubida> fotos = const [],
  }) async => mapa(
    await _http.multipart(
      '/mediciones',
      campos: {
        'piscinaId': '$piscinaId',
        'clienteMedicionId': clienteMedicionId,
        'resultados': lecturas.map((l) => l.toJson()).toList(),
        'observaciones': observaciones,
        'metodo': metodo,
        'equipo': equipo,
      },
      archivos: fotos,
      fallback: 'No se pudo registrar la medición.',
    ),
  );

  /// Envía una medición (al momento o desde la cola sin señal). A diferencia
  /// de [registrarMedicion], falla con [ApiError] (código HTTP y `code`) para
  /// que la cola distinga sin señal de rechazo. Con [sinConexion] el servidor
  /// toma la hora original y la corrige si el reloj del celular estaba mal.
  Future<Map<String, dynamic>> enviarMedicion(
    MedicionPendiente m,
    List<EvidenciaAdjunto> fotos, {
    bool sinConexion = false,
    Duration timeout = const Duration(seconds: 120),
  }) async {
    final session = SessionService();
    final uri = Uri.parse('${AppConstants.baseUrl}/piscinas/mediciones');

    Future<http.StreamedResponse> enviar() async {
      final token = await session.getToken();
      if (token == null || token.isEmpty) {
        throw ApiError(
          401,
          '{"message":"Inicie sesión para enviar lo guardado."}',
        );
      }
      final req = http.MultipartRequest('POST', uri);
      req.headers.addAll({
        'Authorization': 'Bearer $token',
        'Accept': 'application/json',
      });
      req.fields.addAll({
        'piscinaId': '${m.piscinaId}',
        'clienteMedicionId': m.clienteMedicionId,
        'resultados': jsonEncode(m.resultados),
        'fechaHora': m.fechaHoraLocal.toUtc().toIso8601String(),
        if (m.observaciones != null) 'observaciones': m.observaciones!,
        if (m.equipo != null) 'equipo': m.equipo!,
        if (sinConexion) ...{
          'sinConexion': 'true',
          'horaDispositivoEnvio': DateTime.now().toUtc().toIso8601String(),
          if (m.fechaHoraEstimada != null)
            'horaEstimada': m.fechaHoraEstimada!.toUtc().toIso8601String(),
        },
      });
      await adjuntarEvidencias(req, fotos, campo: 'fotos', conCapturas: false);
      return req.send().timeout(timeout);
    }

    var respuesta = await enviar();
    var cuerpo = await respuesta.stream.bytesToString().timeout(timeout);
    // Token vencido: se renueva una vez y se repite.
    if (respuesta.statusCode == 401) {
      final renovada = kIsWeb
          ? await session.renovarSesionWeb()
          : await session.renovarSesionApp() == ResultadoRenovacion.renovada;
      if (renovada) {
        respuesta = await enviar();
        cuerpo = await respuesta.stream.bytesToString().timeout(timeout);
      }
    }
    if (respuesta.statusCode < 200 || respuesta.statusCode >= 300) {
      throw ApiError(respuesta.statusCode, cuerpo);
    }
    return mapa(jsonDecode(cuerpo));
  }

  Future<List<Map<String, dynamic>>> mediciones(int piscinaId) async =>
      listaMapas(await _http.get('/$piscinaId/mediciones'));

  Future<void> anularMedicion(int medicionId, String motivo) =>
      _http.post('/mediciones/$medicionId/anular', body: {'motivo': motivo});

  Future<List<Map<String, dynamic>>> alertas({
    int? piscinaId,
    bool soloAbiertas = true,
  }) async => listaMapas(
    await _http.get(
      '/alertas',
      query: {
        'piscinaId': piscinaId?.toString(),
        'soloAbiertas': soloAbiertas ? 'true' : 'false',
      },
    ),
  );

  Future<void> recalcularAlerta(int id) =>
      _http.post('/alertas/$id/recalcular');

  Future<void> descartarAlerta(int id, String motivo) =>
      _http.post('/alertas/$id/descartar', body: {'motivo': motivo});

  Future<List<Map<String, dynamic>>> tratamientos({
    int? piscinaId,
    String? estado,
  }) async => listaMapas(
    await _http.get(
      '/tratamientos',
      query: {'piscinaId': piscinaId?.toString(), 'estado': estado},
    ),
  );

  Future<void> aprobarTratamiento(
    int id, {
    num? cantidadAutorizada,
    String? observacion,
  }) => _http.post(
    '/tratamientos/$id/aprobar',
    body: {
      if (cantidadAutorizada != null) 'cantidadAutorizada': cantidadAutorizada,
      if (observacion != null) 'observacion': observacion,
    },
  );

  Future<void> verificarTratamiento(
    int id, {
    required bool efectivo,
    required String observacion,
  }) => _http.post(
    '/tratamientos/$id/verificar',
    body: {'efectivo': efectivo, 'observacion': observacion},
  );

  Future<List<Map<String, dynamic>>> laboratorios({
    int? piscinaId,
    bool pendientes = false,
  }) async => listaMapas(
    await _http.get(
      '/laboratorios',
      query: {
        'piscinaId': piscinaId?.toString(),
        'pendientes': pendientes ? 'true' : null,
      },
    ),
  );

  Future<void> registrarLaboratorio(
    int piscinaId,
    Map<String, dynamic> datos,
    ArchivoSubida? informe,
  ) => _http.multipart(
    '/$piscinaId/laboratorios',
    campos: datos,
    campoArchivos: 'informe',
    archivos: informe == null ? const [] : [informe],
    fallback: 'No se pudo registrar el resultado de laboratorio.',
  );

  Future<void> revisarLaboratorio(
    int id, {
    String? concepto,
    required String observaciones,
  }) => _http.post(
    '/laboratorios/$id/revisar',
    body: {
      if (concepto != null) 'concepto': concepto,
      'observaciones': observaciones,
    },
  );

  Future<List<Map<String, dynamic>>> necesidadesQuimicos() async =>
      listaMapas(await _http.get('/necesidades-quimicos'));

  Future<void> generarSolicitudQuimicos(
    String conjuntoId,
    List<Map<String, dynamic>> items,
  ) => _http.post(
    '/solicitudes-quimicos',
    body: {'conjuntoId': conjuntoId, 'items': items},
  );

  Future<Uint8List> informe({
    required String alcance,
    required int anio,
    required int mes,
    String? conjuntoId,
    int? piscinaId,
  }) => _http.pdf(
    '/informes',
    body: {
      'alcance': alcance,
      'anio': anio,
      'mes': mes,
      if (conjuntoId != null) 'conjuntoId': conjuntoId,
      if (piscinaId != null) 'piscinaId': piscinaId,
    },
  );

  // Vista del administrador (cliente): solo lectura, sin datos internos.
  Future<List<Map<String, dynamic>>> clientePiscinas() async =>
      listaMapas(await _http.get('/cliente/piscinas'));

  Future<Map<String, dynamic>> clientePiscina(int id) async =>
      mapa(await _http.get('/cliente/piscinas/$id'));

  /// De una piscina ([piscinaId]) o consolidado de un conjunto ([conjuntoId]).
  Future<Uint8List> clienteInforme({
    required int anio,
    required int mes,
    int? piscinaId,
    String? conjuntoId,
  }) => _http.pdf(
    '/cliente/informe',
    body: {
      'anio': anio,
      'mes': mes,
      if (piscinaId != null) 'piscinaId': piscinaId,
      if (conjuntoId != null) 'conjuntoId': conjuntoId,
    },
  );

  // Catálogo técnico
  Future<List<Map<String, dynamic>>> parametros({
    bool incluirInactivos = true,
  }) async => listaMapas(
    await _http.get(
      '/catalogo/parametros',
      query: {'incluirInactivas': incluirInactivos ? 'true' : null},
    ),
  );

  Future<void> crearParametro(Map<String, dynamic> datos) =>
      _http.post('/catalogo/parametros', body: datos);

  Future<List<Map<String, dynamic>>> rangos(int parametroId) async =>
      listaMapas(await _http.get('/catalogo/parametros/$parametroId/rangos'));

  Future<void> nuevoRango(int parametroId, Map<String, dynamic> datos) =>
      _http.post('/catalogo/parametros/$parametroId/rangos', body: datos);

  Future<List<Map<String, dynamic>>> productos() async => listaMapas(
    await _http.get('/catalogo/productos', query: {'incluirInactivas': 'true'}),
  );

  /// Con `insumoId` (del catálogo) o `insumoNuevo: {nombre, unidad}`, que el
  /// servidor crea en el catálogo junto con la ficha.
  Future<Map<String, dynamic>> crearProducto(
    Map<String, dynamic> datos,
  ) async => mapa(await _http.post('/catalogo/productos', body: datos));

  Future<void> validarProducto(int id) =>
      _http.post('/catalogo/productos/$id/validar');

  Future<void> crearFormula(int productoId, Map<String, dynamic> datos) =>
      _http.post('/catalogo/productos/$productoId/formulas', body: datos);

  Future<void> validarFormula(int id) =>
      _http.post('/catalogo/formulas/$id/validar');

  Future<void> retirarFormula(int id) =>
      _http.post('/catalogo/formulas/$id/retirar');
}
