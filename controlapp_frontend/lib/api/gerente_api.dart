import 'dart:convert';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:http/http.dart' as http;

import 'evidencias_multipart.dart';
import '../model/evidencia_adjunto_model.dart';
import '../model/conjunto_excel_model.dart';
import '../model/conjunto_model.dart';
import '../model/planilla_usuario_model.dart';
import '../model/usuario_model.dart';
import '../service/api_client.dart';
import '../service/api_exception.dart';
import '../service/app_constants.dart';
import '../service/app_error.dart';
import '../service/session_service.dart';

/// Se lanza cuando un traslado de operario es rechazado porque aún tiene
/// tareas abiertas (no cerradas) en su conjunto actual.
class TareasAbiertasException implements Exception {
  final int cantidad;
  const TareasAbiertasException(this.cantidad);

  @override
  String toString() =>
      'El operario tiene $cantidad tarea(s) abierta(s) que deben cerrarse antes del traslado.';
}

class GerenteApi {
  final ApiClient _apiClient = ApiClient();
  final SessionService _session = SessionService();

  Future<Map<String, String>> _authHeaders() async {
    final token = await _session.getToken();
    if (token == null || token.isEmpty) {
      throw Exception('Token requerido');
    }
    return {'Authorization': 'Bearer $token', 'Accept': 'application/json'};
  }

  Future<CargaConjuntoResult> cargarConjuntoMasivo({
    required PlatformFile file,
  }) async {
    final request = http.MultipartRequest(
      'POST',
      Uri.parse('${AppConstants.gerenteBase}/conjuntos/carga-masiva'),
    );
    request.headers.addAll(await _authHeaders());
    final filename = file.name.trim().isEmpty
        ? 'plantilla_conjunto.xlsx'
        : file.name.trim();

    if (kIsWeb) {
      final bytes = file.bytes;
      if (bytes == null || bytes.isEmpty) {
        throw Exception('No se pudo leer el archivo seleccionado.');
      }
      request.files.add(
        http.MultipartFile.fromBytes('file', bytes, filename: filename),
      );
    } else {
      final path = file.path;
      if (path == null || path.trim().isEmpty) {
        throw Exception('No se pudo leer la ruta del archivo seleccionado.');
      }
      request.files.add(
        await http.MultipartFile.fromPath('file', path, filename: filename),
      );
    }

    final response = await request.send();
    final body = await response.stream.bytesToString();
    if (response.statusCode == 200 ||
        response.statusCode == 201 ||
        response.statusCode == 422) {
      return CargaConjuntoResult.fromJson(
        jsonDecode(body) as Map<String, dynamic>,
      );
    }

    throw Exception(
      AppError.fromResponseBody(
        body,
        fallback: 'No se pudo procesar la plantilla del conjunto.',
      ),
    );
  }

  Future<Uint8List> descargarPlantillaConjunto() async {
    final response = await _apiClient.get(
      '${AppConstants.gerenteBase}/conjuntos/plantilla',
    );
    if (response.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          response.body,
          fallback: 'No se pudo descargar la plantilla.',
        ),
      );
    }
    return response.bodyBytes;
  }

  Future<void> asignarOperario({
    required String usuarioId,
    required List<String> funciones,
    required bool cursoSalvamentoAcuatico,
    required bool cursoAlturas,
    required bool examenIngreso,
    required DateTime fechaIngreso,
    DateTime? fechaSalida,
    DateTime? fechaUltimasVacaciones,
    String? observaciones,
    List<DisponibilidadOperarioPeriodo> disponibilidadPeriodos = const [],
  }) async {
    final url = '${AppConstants.baseUrl}/gerente/operarios';

    final body = <String, dynamic>{
      'Id': usuarioId,
      'funciones': funciones,
      'cursoSalvamentoAcuatico': cursoSalvamentoAcuatico,
      'cursoAlturas': cursoAlturas,
      'examenIngreso': examenIngreso,
      'fechaIngreso': fechaIngreso.toIso8601String(),
      if (fechaSalida != null) 'fechaSalida': fechaSalida.toIso8601String(),
      if (fechaUltimasVacaciones != null)
        'fechaUltimasVacaciones': fechaUltimasVacaciones.toIso8601String(),
      if (observaciones != null && observaciones.trim().isNotEmpty)
        'observaciones': observaciones.trim(),
      'disponibilidadPeriodos': disponibilidadPeriodos
          .map((e) => e.toJson())
          .toList(),
    };

    final resp = await _apiClient.post(url, body: body);

    if (resp.statusCode != 201 &&
        resp.statusCode != 200 &&
        resp.statusCode != 204) {
      throw Exception(
        'Error asignando operario: ${resp.statusCode} ${resp.body}',
      );
    }
  }

  /// PATCH /gerente/operarios/:operarioId
  /// Edita campos propios del operario (hoy solo se usa para `funciones`).
  /// El backend rechaza quitar un rol que una plaza ocupada todavía exige
  /// (hay que liberarla o reasignarle otros roles primero).
  /// Funciones y, si se mandan, cursos, examen, fechas y observaciones del
  /// operario. `fechaSalida`/`observaciones` en null se borran solo si
  /// `borrarFechaSalida`/`borrarObservaciones` (para no pisar sin querer).
  Future<void> editarOperario({
    required String operarioCedula,
    required List<String> funciones,
    bool? cursoSalvamentoAcuatico,
    bool? cursoAlturas,
    bool? examenIngreso,
    DateTime? fechaIngreso,
    DateTime? fechaSalida,
    bool borrarFechaSalida = false,
    String? observaciones,
    bool borrarObservaciones = false,
  }) async {
    String dia(DateTime f) =>
        '${f.year}-${f.month.toString().padLeft(2, '0')}-${f.day.toString().padLeft(2, '0')}';
    final resp = await _apiClient.patch(
      '${AppConstants.gerenteBase}/operarios/$operarioCedula',
      body: {
        'funciones': funciones,
        'cursoSalvamentoAcuatico': ?cursoSalvamentoAcuatico,
        'cursoAlturas': ?cursoAlturas,
        'examenIngreso': ?examenIngreso,
        if (fechaIngreso != null) 'fechaIngreso': dia(fechaIngreso),
        if (fechaSalida != null)
          'fechaSalida': dia(fechaSalida)
        else if (borrarFechaSalida)
          'fechaSalida': null,
        if (observaciones != null && observaciones.trim().isNotEmpty)
          'observaciones': observaciones.trim()
        else if (borrarObservaciones)
          'observaciones': null,
      },
    );
    if (resp.statusCode != 200 && resp.statusCode != 204) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudieron actualizar las funciones del operario.',
        ),
      );
    }
  }

  Future<void> asignarOperarioAConjunto({
    required String conjuntoNit,
    required String operarioCedula,
  }) async {
    final dynamic operarioIdPayload =
        int.tryParse(operarioCedula) ?? operarioCedula;

    final resp = await _apiClient.post(
      '${AppConstants.gerenteBase}/conjuntos/$conjuntoNit/operarios',
      body: {'operarioId': operarioIdPayload},
    );

    if (resp.statusCode >= 400) {
      throw Exception(
        'Error asignando operario a conjunto: ${resp.statusCode} ${resp.body}',
      );
    }
  }

  /// Traslada un operario a otro conjunto, reemplazando su asignación
  /// actual. Lanza [TareasAbiertasException] si el operario aún tiene
  /// tareas abiertas que deben cerrarse primero.
  Future<void> trasladarOperario({
    required String operarioCedula,
    required String conjuntoDestinoNit,
  }) async {
    final resp = await _apiClient.post(
      '${AppConstants.gerenteBase}/operarios/$operarioCedula/trasladar',
      body: {'conjuntoId': conjuntoDestinoNit},
    );

    if (resp.statusCode >= 400) {
      final decoded = _tryDecodeMap(resp.body);
      if (decoded?['code'] == 'TAREAS_ABIERTAS') {
        final cantidad = decoded?['details']?['tareasAbiertas'];
        throw TareasAbiertasException(
          cantidad is num ? cantidad.toInt() : int.tryParse('$cantidad') ?? 0,
        );
      }
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudo trasladar al operario de conjunto.',
        ),
      );
    }
  }

  /// Cierra en bloque las tareas abiertas de un operario (todas como
  /// completadas o todas como no completadas). Devuelve cuántas se cerraron.
  Future<int> cerrarTareasAbiertasOperario({
    required String operarioCedula,
    required String resultado, // 'COMPLETADA' | 'NO_COMPLETADA'
    String? observaciones,
  }) async {
    final resp = await _apiClient.post(
      '${AppConstants.gerenteBase}/operarios/$operarioCedula/tareas-abiertas/cerrar',
      body: {
        'resultado': resultado,
        if (observaciones != null && observaciones.trim().isNotEmpty)
          'observaciones': observaciones.trim(),
      },
    );

    if (resp.statusCode >= 400) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudieron cerrar las tareas del operario.',
        ),
      );
    }

    final decoded = _tryDecodeMap(resp.body);
    final cerradas = decoded?['cerradas'];
    return cerradas is num ? cerradas.toInt() : int.tryParse('$cerradas') ?? 0;
  }

  Map<String, dynamic>? _tryDecodeMap(String body) {
    if (body.trim().isEmpty) return null;
    try {
      final decoded = jsonDecode(body);
      return decoded is Map<String, dynamic> ? decoded : null;
    } catch (_) {
      return null;
    }
  }

  Future<void> asignarSupervisor({required String usuarioId}) async {
    final res = await _apiClient.post(
      AppConstants.supervisores,
      body: {'Id': usuarioId},
    );
    if (res.statusCode != 201 && res.statusCode != 200) {
      throw Exception('Error al asignar supervisor: ${res.body}');
    }
  }

  Future<void> asignarAdministrador({
    required String usuarioId,
    required String conjuntoId,
  }) async {
    final resp = await _apiClient.post(
      '${AppConstants.baseUrl}/gerente/administradores',
      body: {'Id': usuarioId, 'conjuntoId': conjuntoId},
    );

    if (resp.statusCode != 201 &&
        resp.statusCode != 200 &&
        resp.statusCode != 204) {
      throw Exception('Error al asignar administrador: ${resp.body}');
    }
  }

  /// Asigna el administrador al conjunto, reemplazando al titular anterior si
  /// lo hay. También crea el perfil de administrador si el usuario aún no lo
  /// tenía.
  Future<void> reemplazarAdministradorEnConjunto({
    required String usuarioId,
    required String conjuntoId,
  }) async {
    final id = usuarioId.trim();
    if (id.isEmpty) {
      throw const FormatException('La cédula del administrador no es válida.');
    }
    final resp = await _apiClient.post(
      '${AppConstants.administradores}/reemplazos',
      body: {
        'reemplazos': [
          {'conjuntoId': conjuntoId, 'nuevoAdminId': id},
        ],
      },
    );
    if (resp.statusCode != 204 && resp.statusCode != 200) {
      throw ApiException.fromResponse(
        statusCode: resp.statusCode,
        body: resp.body,
        fallback: 'No se pudo asignar el administrador al conjunto.',
      );
    }
  }

  Future<void> asignarJefeOperaciones({required String usuarioId}) async {
    final res = await _apiClient.post(
      AppConstants.jefesOperaciones,
      body: {'Id': usuarioId},
    );
    if (res.statusCode != 201 && res.statusCode != 200) {
      throw Exception('Error al asignar jefe de operaciones: ${res.body}');
    }
  }

  Future<List<Usuario>> listarUsuarios({String? rol}) async {
    String url = '${AppConstants.baseUrl}/gerente/usuarios';
    if (rol != null) {
      url += '?rol=$rol';
    }

    final resp = await _apiClient.get(url);

    if (resp.statusCode != 200) {
      throw Exception(
        'Error obteniendo usuarios: ${resp.statusCode} ${resp.body}',
      );
    }

    final List<dynamic> jsonList = jsonDecode(resp.body);
    return jsonList.map((e) => Usuario.fromJson(e)).toList();
  }

  /// Planilla de personal (vista de tabla): todos los datos de cada usuario
  /// y sus vacaciones. Con [conjuntoId], solo los de ese conjunto.
  Future<List<PlanillaUsuario>> planillaUsuarios({String? conjuntoId}) async {
    final query = conjuntoId == null
        ? ''
        : '?conjuntoId=${Uri.encodeQueryComponent(conjuntoId)}';
    final resp = await _apiClient.get(
      '${AppConstants.usuarios}/planilla$query',
    );
    if (resp.statusCode != 200) {
      throw ApiException.fromResponse(
        statusCode: resp.statusCode,
        body: resp.body,
        fallback: 'No se pudieron cargar los datos del personal.',
      );
    }
    final data = jsonDecode(resp.body);
    return (data is List ? data : const [])
        .whereType<Map>()
        .map((e) => PlanillaUsuario.fromJson(e.cast<String, dynamic>()))
        .toList();
  }

  Future<List<Usuario>> listarSupervisores() async {
    final resp = await _apiClient.get(
      '${AppConstants.baseUrl}/gerente/supervisores',
    );

    if (resp.statusCode != 200) {
      throw Exception('Error al listar supervisores: ${resp.body}');
    }

    final List<dynamic> data = jsonDecode(resp.body);
    return data
        .map((e) => Usuario.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  Future<Map<String, int>> reemplazarSupervisorYEliminar({
    required String supervisorOrigenId,
    required String supervisorDestinoId,
  }) async {
    final response = await _apiClient.post(
      '${AppConstants.gerenteBase}/supervisores/$supervisorOrigenId/reemplazar',
      body: {'supervisorDestinoId': supervisorDestinoId},
    );
    if (response.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          response.body,
          fallback: 'No se pudo cambiar el supervisor de las tareas.',
        ),
      );
    }
    final data = jsonDecode(response.body) as Map<String, dynamic>;
    return {
      'tareas': (data['tareas'] as num?)?.toInt() ?? 0,
      'preventivas': (data['preventivas'] as num?)?.toInt() ?? 0,
      'visitas': (data['visitas'] as num?)?.toInt() ?? 0,
      'borradores': (data['borradores'] as num?)?.toInt() ?? 0,
    };
  }

  Future<void> crearConjunto({
    required String nitConjunto,
    required String nombre,
    required String direccion,
    required String correo,
    required String empresaId,
    String? administradorId,
    double? valorMensual,
    required List<String> tiposServicio,
    required List<String> consignasEspeciales,
    required List<String> valorAgregado,
    DateTime? fechaInicioContrato,
    List<Map<String, String>> horarios = const [],
    List<Map<String, dynamic>> ubicaciones = const [],
    String? ubicacionMapsUrl,
  }) async {
    final body = <String, dynamic>{
      if (ubicacionMapsUrl != null && ubicacionMapsUrl.isNotEmpty)
        'ubicacionMapsUrl': ubicacionMapsUrl,
      'nit': nitConjunto,
      'nombre': nombre,
      'direccion': direccion,
      'correo': correo,
      'empresaId': empresaId,
      if (administradorId != null && administradorId.isNotEmpty)
        'administradorId': administradorId,
      if (fechaInicioContrato != null)
        'fechaInicioContrato': fechaInicioContrato.toIso8601String(),
      'tipoServicio': tiposServicio,
      if (valorMensual != null) 'valorMensual': valorMensual,
      'consignasEspeciales': consignasEspeciales,
      'valorAgregado': valorAgregado,
      if (horarios.isNotEmpty) 'horarios': horarios,
      if (ubicaciones.isNotEmpty) 'ubicaciones': ubicaciones,
    };

    final resp = await _apiClient.post(
      '${AppConstants.baseUrl}/gerente/conjuntos',
      body: body,
    );

    if (resp.statusCode >= 400) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'Error creando conjunto: ${resp.statusCode}',
        ),
      );
    }
  }

  Future<List<Conjunto>> listarConjuntos() async {
    final resp = await _apiClient.get(
      '${AppConstants.baseUrl}/gerente/conjuntos',
    );

    if (resp.statusCode != 200) {
      throw Exception('Error al listar conjuntos: ${resp.body}');
    }

    final List<dynamic> data = jsonDecode(resp.body);
    return data
        .map((e) => Conjunto.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  Future<List<Conjunto>> listarConjuntosSelector() async {
    final resp = await _apiClient.get(
      '${AppConstants.baseUrl}/gerente/conjuntos-selector',
    );

    if (resp.statusCode != 200) {
      throw Exception('Error al listar conjuntos disponibles: ${resp.body}');
    }

    final List<dynamic> data = jsonDecode(resp.body);
    return data
        .map((e) => Conjunto.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  Future<List<Map<String, dynamic>>> listarCompromisosConjunto(
    String conjuntoId,
  ) async {
    final resp = await _apiClient.get(
      '${AppConstants.gerenteBase}/conjuntos/$conjuntoId/compromisos',
    );

    if (resp.statusCode != 200) {
      throw Exception('Error listando compromisos: ${resp.body}');
    }

    final data = jsonDecode(resp.body) as List<dynamic>;
    return data.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<List<Map<String, dynamic>>> listarCompromisosGlobales() async {
    final resp = await _apiClient.get(
      '${AppConstants.gerenteBase}/compromisos',
    );

    if (resp.statusCode != 200) {
      throw Exception('Error listando compromisos globales: ${resp.body}');
    }

    final data = jsonDecode(resp.body) as List<dynamic>;
    return data.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<Map<String, dynamic>> crearCompromisoConjunto({
    required String conjuntoId,
    required String titulo,
  }) async {
    final resp = await _apiClient.post(
      '${AppConstants.gerenteBase}/conjuntos/$conjuntoId/compromisos',
      body: {'titulo': titulo},
    );

    if (resp.statusCode != 201 && resp.statusCode != 200) {
      throw Exception('Error creando compromiso: ${resp.body}');
    }

    return Map<String, dynamic>.from(jsonDecode(resp.body) as Map);
  }

  Future<Map<String, dynamic>> actualizarCompromiso({
    required int id,
    String? titulo,
  }) async {
    final body = <String, dynamic>{if (titulo != null) 'titulo': titulo};
    final resp = await _apiClient.patch(
      '${AppConstants.gerenteBase}/compromisos/$id',
      body: body,
    );

    if (resp.statusCode != 200) {
      throw Exception('Error actualizando compromiso: ${resp.body}');
    }

    return Map<String, dynamic>.from(jsonDecode(resp.body) as Map);
  }

  Future<Map<String, dynamic>> agregarSeguimientoCompromiso({
    required int id,
    required String estado,
    String? observacion,
    List<EvidenciaAdjunto> evidencias = const [],
  }) async {
    final request = http.MultipartRequest(
      'POST',
      Uri.parse('${AppConstants.gerenteBase}/compromisos/$id/actualizaciones'),
    );
    request.headers.addAll(await _authHeaders());
    request.fields['estado'] = estado;
    if (observacion != null && observacion.trim().isNotEmpty) {
      request.fields['observacion'] = observacion.trim();
    }
    await adjuntarEvidencias(request, evidencias);
    final response = await http.Response.fromStream(await request.send());
    if (response.statusCode != 200) {
      throw AppError.fromResponseBody(
        response.body,
        fallback: 'No se pudo guardar el avance de la PQRS.',
      );
    }
    return Map<String, dynamic>.from(jsonDecode(response.body) as Map);
  }

  Future<void> eliminarCompromiso(int id) async {
    final resp = await _apiClient.delete(
      '${AppConstants.gerenteBase}/compromisos/$id',
    );
    if (resp.statusCode != 200 && resp.statusCode != 204) {
      throw Exception('Error eliminando compromiso: ${resp.body}');
    }
  }

  Future<Conjunto> obtenerConjunto(String nit) async {
    final resp = await _apiClient.get('${AppConstants.conjuntosGerente}/$nit');

    if (resp.statusCode != 200) {
      throw Exception(
        'Error obteniendo conjunto: ${resp.statusCode} ${resp.body}',
      );
    }

    final Map<String, dynamic> data = jsonDecode(resp.body);
    return Conjunto.fromJson(data);
  }

  Future<void> eliminarConjunto(String nit) async {
    return eliminarConjuntoConConfirmacion(nit);
  }

  Future<void> eliminarConjuntoConConfirmacion(
    String nit, {
    bool confirmar = false,
  }) async {
    final resp = await _apiClient.delete(
      '${AppConstants.conjuntosGerente}/$nit${confirmar ? '?confirmar=true' : ''}',
    );

    if (resp.statusCode == 409) {
      dynamic data;
      try {
        data = jsonDecode(resp.body);
      } catch (_) {
        data = null;
      }

      if (data is Map<String, dynamic> &&
          data['requiresConfirmation'] == true) {
        throw DeleteConjuntoConfirmationRequired.fromJson(data);
      }
    }

    if (resp.statusCode >= 400) {
      throw Exception(
        'Error eliminando conjunto: ${resp.statusCode} ${resp.body}',
      );
    }
  }

  Future<Conjunto> actualizarConjunto(
    String conjuntoNit, {
    String? nombre,
    String? direccion,
    String? correo,
    bool? activo,
    double? valorMensual,
    DateTime? fechaInicioContrato,
    DateTime? fechaFinContrato,
    List<String>? consignasEspeciales,
    List<String>? valorAgregado,
    String? administradorId,
    List<String>? operariosIds,
    List<Map<String, dynamic>>? ubicaciones,
    List<Map<String, String>>? horarios,
    // Enlace de Google Maps del conjunto; "" borra la ubicación.
    String? ubicacionMapsUrl,
    int? radioAsistenciaMetros,
  }) async {
    final Map<String, dynamic> body = {};
    if (ubicacionMapsUrl != null) body['ubicacionMapsUrl'] = ubicacionMapsUrl;
    if (radioAsistenciaMetros != null) {
      body['radioAsistenciaMetros'] = radioAsistenciaMetros;
    }
    if (nombre != null) body['nombre'] = nombre;
    if (direccion != null) body['direccion'] = direccion;
    if (correo != null) body['correo'] = correo;
    if (activo != null) body['activo'] = activo;
    if (valorMensual != null) body['valorMensual'] = valorMensual;
    if (fechaInicioContrato != null) {
      body['fechaInicioContrato'] = fechaInicioContrato.toIso8601String();
    }
    if (fechaFinContrato != null) {
      body['fechaFinContrato'] = fechaFinContrato.toIso8601String();
    }
    if (consignasEspeciales != null) {
      body['consignasEspeciales'] = consignasEspeciales;
    }
    if (valorAgregado != null) body['valorAgregado'] = valorAgregado;
    if (administradorId != null) body['administradorId'] = administradorId;
    if (operariosIds != null) body['operariosIds'] = operariosIds;
    if (ubicaciones != null) body['ubicaciones'] = ubicaciones;
    if (horarios != null) body['horarios'] = horarios;

    final resp = await _apiClient.patch(
      '${AppConstants.conjuntosGerente}/$conjuntoNit',
      body: body,
    );

    if (resp.statusCode >= 400) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'Error actualizando conjunto: ${resp.statusCode}',
        ),
      );
    }

    final Map<String, dynamic> data = jsonDecode(resp.body);
    return Conjunto.fromJson(data);
  }
}

class DeleteConjuntoConfirmationRequired implements Exception {
  final String message;
  final String? conjuntoId;
  final int? inventarioId;
  final List<DeleteConjuntoDependency> dependencias;

  DeleteConjuntoConfirmationRequired({
    required this.message,
    required this.dependencias,
    this.conjuntoId,
    this.inventarioId,
  });

  factory DeleteConjuntoConfirmationRequired.fromJson(
    Map<String, dynamic> json,
  ) {
    final details = json['details'];
    final detailMap = details is Map<String, dynamic>
        ? details
        : <String, dynamic>{};
    final rawDependencias = detailMap['dependencias'];

    return DeleteConjuntoConfirmationRequired(
      message:
          json['message']?.toString() ??
          'El conjunto tiene informacion relacionada y requiere confirmacion.',
      conjuntoId: detailMap['conjuntoId']?.toString(),
      inventarioId: detailMap['inventarioId'] is num
          ? (detailMap['inventarioId'] as num).toInt()
          : int.tryParse('${detailMap['inventarioId'] ?? ''}'),
      dependencias: rawDependencias is List
          ? rawDependencias
                .whereType<Map>()
                .map(
                  (item) => DeleteConjuntoDependency.fromJson(
                    Map<String, dynamic>.from(item),
                  ),
                )
                .toList()
          : const <DeleteConjuntoDependency>[],
    );
  }

  @override
  String toString() => message;
}

class DeleteConjuntoDependency {
  final String tipo;
  final int cantidad;
  final String mensaje;

  const DeleteConjuntoDependency({
    required this.tipo,
    required this.cantidad,
    required this.mensaje,
  });

  factory DeleteConjuntoDependency.fromJson(Map<String, dynamic> json) {
    return DeleteConjuntoDependency(
      tipo: json['tipo']?.toString() ?? '',
      cantidad: json['cantidad'] is num
          ? (json['cantidad'] as num).toInt()
          : int.tryParse('${json['cantidad'] ?? 0}') ?? 0,
      mensaje: json['mensaje']?.toString() ?? '',
    );
  }
}
