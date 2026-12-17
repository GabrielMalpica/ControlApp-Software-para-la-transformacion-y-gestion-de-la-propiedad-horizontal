// lib/api/tarea_api.dart
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_application_1/api/evidencias_multipart.dart';
import 'package:flutter_application_1/model/evidencia_adjunto_model.dart';
import 'package:flutter_application_1/model/impacto_correctiva_model.dart';
import 'package:flutter_application_1/model/tarea_model.dart';
import 'package:flutter_application_1/utils/pickers/selected_upload_file.dart';
import 'package:http/http.dart' as http;

import '../service/api_client.dart';
import '../service/app_constants.dart';
import '../service/api_exception.dart';
import '../service/app_error.dart';
import '../service/session_service.dart';
import '../service/upload_media_type.dart';

class TareaRequest {
  final String descripcion;
  final DateTime fechaInicio;
  final DateTime fechaFin;

  /// Duración en minutos (SIEMPRE minutos)
  final int duracionMinutos;

  /// 🔹 NUEVO
  final int prioridad;
  final String tipo;

  final int ubicacionId;
  final int elementoId;
  final String conjuntoId;

  final String? supervisorId;
  final List<String> operariosIds;
  final String? observaciones;
  final List<int> maquinariaIds;
  final List<Map<String, dynamic>> herramientas;

  /// Unidades físicas de herramienta (por código) a reservar en la agenda.
  final List<int> herramientaItemIds;

  /// Tarea de piscina: al cerrarla se pide la toma de parámetros. null no lo
  /// manda (al editar queda como está).
  final bool? requiereTomaParametros;

  TareaRequest({
    required this.descripcion,
    required this.fechaInicio,
    required this.fechaFin,
    required this.duracionMinutos,
    this.prioridad = 2,
    this.tipo = "CORRECTIVA", // por defecto en esta pantalla
    required this.ubicacionId,
    required this.elementoId,
    required this.conjuntoId,
    this.supervisorId,
    this.operariosIds = const [],
    this.observaciones,
    this.maquinariaIds = const [],
    this.herramientas = const [],
    this.herramientaItemIds = const [],
    this.requiereTomaParametros,
  });

  TareaRequest copyWith({DateTime? fechaInicio, DateTime? fechaFin}) =>
      TareaRequest(
        descripcion: descripcion,
        fechaInicio: fechaInicio ?? this.fechaInicio,
        fechaFin: fechaFin ?? this.fechaFin,
        duracionMinutos: duracionMinutos,
        prioridad: prioridad,
        tipo: tipo,
        ubicacionId: ubicacionId,
        elementoId: elementoId,
        conjuntoId: conjuntoId,
        supervisorId: supervisorId,
        operariosIds: operariosIds,
        observaciones: observaciones,
        maquinariaIds: maquinariaIds,
        herramientas: herramientas,
        herramientaItemIds: herramientaItemIds,
        requiereTomaParametros: requiereTomaParametros,
      );

  Map<String, dynamic> toJson() => {
    'descripcion': descripcion,
    'fechaInicio': fechaInicio.toUtc().toIso8601String(),
    'fechaFin': fechaFin.toUtc().toIso8601String(),
    'duracionMinutos': duracionMinutos,

    /// 🔹 NUEVO
    'prioridad': prioridad,
    'tipo': tipo,

    'ubicacionId': ubicacionId,
    'elementoId': elementoId,
    'conjuntoId': conjuntoId,
    if (supervisorId != null) 'supervisorId': supervisorId,
    if (operariosIds.isNotEmpty) 'operariosIds': operariosIds,
    if (observaciones != null && observaciones!.trim().isNotEmpty)
      'observaciones': observaciones,
    'maquinariaIds': maquinariaIds,
    'herramientas': herramientas,
    if (herramientaItemIds.isNotEmpty) 'herramientaItemIds': herramientaItemIds,
    if (requiereTomaParametros != null)
      'requiereTomaParametros': requiereTomaParametros,
  };
}

class TareaApi {
  final ApiClient _client = ApiClient();
  final SessionService _session = SessionService();

  Future<Map<String, String>> _authHeaders() async {
    final token = await _session.getToken();
    if (token == null || token.isEmpty) {
      throw Exception('Token requerido (no hay sesión guardada)');
    }
    return {'Authorization': 'Bearer $token', 'Accept': 'application/json'};
  }

  Future<Map<String, dynamic>> crearTarea(TareaRequest req) async {
    final resp = await _client.post(
      '${AppConstants.gerenteBase}/tareas',
      body: req.toJson(),
    );

    Map<String, dynamic> data = {};
    if (resp.body.isNotEmpty) {
      final decoded = jsonDecode(resp.body);
      if (decoded is Map<String, dynamic>) data = decoded;
    }

    // ✅ Si el backend manda needsReplacement, lo devolvemos tal cual
    if (data['needsReplacement'] == true) return data;

    // ✅ Si el backend manda ok:true/false, lo devolvemos tal cual (sin lanzar exception)
    if (data.containsKey('ok')) return data;

    // ✅ Si el backend devuelve la tarea creada directa (sin ok), también sirve
    if (resp.statusCode == 201) return data;

    // ❌ Solo aquí es error “duro” (500, no JSON, etc.)
    throw Exception('Error HTTP ${resp.statusCode}: ${resp.body}');
  }

  /// [liberarRecursosOcupados]: si al mover la tarea algún recurso reservado
  /// (maquinaria/herramienta) no está libre, el backend responde 409
  /// RECURSO_OCUPADO. Con true, el usuario decidió liberar esas reservas.
  Future<void> editarTarea(
    int id,
    TareaRequest req, {
    bool liberarRecursosOcupados = false,
  }) async {
    final resp = await _client.patch(
      '${AppConstants.gerenteBase}/tareas/$id',
      body: {
        ...req.toJson(),
        if (liberarRecursosOcupados) 'liberarRecursosOcupados': true,
      },
    );

    if (resp.statusCode != 200) {
      throw ApiException.fromResponse(
        statusCode: resp.statusCode,
        body: resp.body,
        fallback: 'No se pudo actualizar la tarea.',
      );
    }
  }

  /// [reemplazarIds]: preventivas que la correctiva reemplaza al editarse
  /// (quedan NO_COMPLETADA en la misma operación).
  Future<Map<String, dynamic>> editarTareaConRespuesta(
    int id,
    TareaRequest req, {
    bool liberarRecursosOcupados = false,
    List<int> reemplazarIds = const [],
    String? motivoReemplazo,
  }) async {
    final resp = await _client.patch(
      '${AppConstants.gerenteBase}/tareas/$id',
      body: {
        ...req.toJson(),
        if (liberarRecursosOcupados) 'liberarRecursosOcupados': true,
        if (reemplazarIds.isNotEmpty) 'reemplazarIds': reemplazarIds,
        if (motivoReemplazo != null && motivoReemplazo.trim().isNotEmpty)
          'motivoReemplazo': motivoReemplazo.trim(),
      },
    );

    Map<String, dynamic> data = {};
    if (resp.body.isNotEmpty) {
      final decoded = jsonDecode(resp.body);
      if (decoded is Map<String, dynamic>) data = decoded;
    }

    if (data.containsKey('ok')) return data;
    if (resp.statusCode == 200) return data;

    throw ApiException.fromResponse(
      statusCode: resp.statusCode,
      body: resp.body,
      fallback: 'No se pudo actualizar la tarea.',
    );
  }

  Future<void> eliminarTarea(int id) async {
    final resp = await _client.delete('${AppConstants.gerenteBase}/tareas/$id');

    if (resp.statusCode != 204 && resp.statusCode != 200) {
      throw Exception('Error al eliminar tarea: ${resp.body}');
    }
  }

  Future<List<TareaModel>> listarTareasPorConjunto(String conjuntoId) async {
    final resp = await _client.get(
      '${AppConstants.gerenteBase}/conjuntos/$conjuntoId/tareas',
    );

    if (resp.statusCode != 200) {
      throw Exception('Error al listar tareas: ${resp.body}');
    }

    final List<dynamic> data = jsonDecode(resp.body);
    return data
        .map((e) => TareaModel.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  Future<Map<String, dynamic>> crearTareaConReemplazo({
    required TareaRequest tarea,
    required List<int> reemplazarIds,
    String? motivoReemplazo,
    String? accionReemplazadas, // REPROGRAMAR | CANCELAR
    List<Map<String, dynamic>> reprogramaciones = const [],
  }) async {
    final resp = await _client.post(
      '${AppConstants.gerenteBase}/tareas/reemplazo',
      body: {
        'tarea': tarea.toJson(),
        'reemplazarIds': reemplazarIds,
        if (accionReemplazadas != null && accionReemplazadas.trim().isNotEmpty)
          'accionReemplazadas': accionReemplazadas.trim(),
        if (motivoReemplazo != null && motivoReemplazo.trim().isNotEmpty)
          'motivoReemplazo': motivoReemplazo.trim(),
        if (reprogramaciones.isNotEmpty) 'reprogramaciones': reprogramaciones,
      },
    );

    Map<String, dynamic> data = {};
    if (resp.body.isNotEmpty) {
      final decoded = jsonDecode(resp.body);
      if (decoded is Map<String, dynamic>) data = decoded;
    }

    if (data.containsKey('ok')) return data;
    if (resp.statusCode == 200 || resp.statusCode == 201) return data;
    if (resp.statusCode == 400 && data.isNotEmpty) return data;

    throw Exception(
      'Error al crear con reemplazo: ${resp.statusCode} - ${resp.body}',
    );
  }

  /// Qué pasaría al programar la correctiva [tarea] en su horario: tareas a
  /// reemplazar (de todos sus operarios), las que lo impiden, huecos que
  /// quedan, reglas que lo bloquean y un horario libre sugerido. No escribe.
  ///
  /// [tareaId]: al editar una correctiva ya programada (no se cuenta a sí
  /// misma como choque ni en el límite semanal).
  Future<ImpactoCorrectiva> previsualizarImpactoCorrectiva(
    TareaRequest tarea, {
    int? tareaId,
  }) async {
    final resp = await _client.post(
      '${AppConstants.gerenteBase}/tareas/reemplazo/impacto',
      body: {'tarea': tarea.toJson(), 'tareaId': ?tareaId},
    );
    if (resp.statusCode != 200) {
      throw ApiException.fromResponse(
        statusCode: resp.statusCode,
        body: resp.body,
        fallback: 'No se pudo revisar el horario de la actividad.',
      );
    }
    return ImpactoCorrectiva.fromJson(
      Map<String, dynamic>.from(jsonDecode(resp.body) as Map),
    );
  }

  Future<void> cerrarTareaConEvidencias({
    required int tareaId,
    String accion = 'COMPLETADA',
    String? observaciones,
    DateTime? fechaFinalizarTarea,
    List<Map<String, num>> insumosUsados = const [],
    List<EvidenciaAdjunto> evidencias = const [],
    List<Map<String, dynamic>>? tomaParametros,
  }) async {
    final uri = Uri.parse(
      '${AppConstants.supervisorBase}/tareas/$tareaId/cerrar',
    );

    final req = http.MultipartRequest('POST', uri);
    req.headers.addAll(await _authHeaders());
    req.fields['accion'] = accion;

    if (observaciones != null && observaciones.trim().isNotEmpty) {
      req.fields['observaciones'] = observaciones.trim();
    }
    if (fechaFinalizarTarea != null) {
      req.fields['fechaFinalizarTarea'] = fechaFinalizarTarea.toIso8601String();
    }
    if (insumosUsados.isNotEmpty) {
      req.fields['insumosUsados'] = jsonEncode(insumosUsados);
    }
    // Toma de parámetros de las tareas de piscina con el check.
    if (tomaParametros != null && tomaParametros.isNotEmpty) {
      req.fields['tomaParametros'] = jsonEncode(tomaParametros);
    }

    await adjuntarEvidencias(req, evidencias);

    final streamed = await req.send();
    final body = await streamed.stream.bytesToString();

    if (streamed.statusCode != 200) {
      throw Exception('Error cerrando tarea: ${streamed.statusCode} - $body');
    }
  }

  /// Detalle completo de una tarea por id (acceso por permiso, no por rol).
  Future<TareaModel> obtenerTarea(int id) async {
    final resp = await _client.get('${AppConstants.tareaBase}/$id');

    if (resp.statusCode != 200) {
      throw ApiException.fromResponse(
        statusCode: resp.statusCode,
        body: resp.body,
        fallback: 'No se pudo cargar la tarea.',
      );
    }

    final decoded = jsonDecode(resp.body) as Map<String, dynamic>;
    return TareaModel.fromJson(decoded);
  }

  /// Corrige el cierre de una tarea ya cerrada: quita/agrega evidencias y,
  /// opcionalmente, reemplaza los insumos usados (con ajuste real de
  /// inventario en el backend). El estado de la tarea no cambia.
  Future<TareaModel> corregirCierreTarea({
    required int tareaId,
    required String motivo,
    List<String> evidenciasEliminar = const [],
    List<Map<String, num>>? insumosUsados,
    String? observaciones,
    List<SelectedUploadFile> nuevasEvidencias = const [],
  }) async {
    final uri = Uri.parse('${AppConstants.tareaBase}/$tareaId/corregir-cierre');

    final req = http.MultipartRequest('POST', uri);
    req.headers.addAll(await _authHeaders());

    req.fields['motivo'] = motivo.trim();
    if (evidenciasEliminar.isNotEmpty) {
      req.fields['evidenciasEliminar'] = jsonEncode(evidenciasEliminar);
    }
    if (insumosUsados != null) {
      req.fields['insumosUsados'] = jsonEncode(insumosUsados);
    }
    if (observaciones != null && observaciones.trim().isNotEmpty) {
      req.fields['observaciones'] = observaciones.trim();
    }

    final capturas = <CapturaEvidencia?>[];
    for (final f in nuevasEvidencias) {
      if (kIsWeb) {
        if (!f.hasBytes) {
          throw Exception('En Web el archivo "${f.name}" debe traer bytes.');
        }
        req.files.add(
          http.MultipartFile.fromBytes(
            'files',
            f.bytes!,
            filename: f.name,
            contentType: uploadMediaTypeFromName(
              f.name,
              fallbackMimeType: f.mimeType,
            ),
          ),
        );
        capturas.add(f.captura);
        continue;
      }

      if (f.hasPath) {
        req.files.add(
          await http.MultipartFile.fromPath(
            'files',
            f.path!,
            filename: f.name,
            contentType: uploadMediaTypeFromName(
              f.name,
              fallbackMimeType: f.mimeType,
            ),
          ),
        );
        capturas.add(f.captura);
      } else if (f.hasBytes) {
        req.files.add(
          http.MultipartFile.fromBytes(
            'files',
            f.bytes!,
            filename: f.name,
            contentType: uploadMediaTypeFromName(
              f.name,
              fallbackMimeType: f.mimeType,
            ),
          ),
        );
        capturas.add(f.captura);
      }
    }
    agregarCampoCapturas(req, capturas);

    final streamed = await req.send();
    final body = await streamed.stream.bytesToString();

    if (streamed.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          body,
          fallback: 'No se pudo corregir el cierre de la tarea.',
        ),
      );
    }

    return TareaModel.fromJson(jsonDecode(body) as Map<String, dynamic>);
  }
}
