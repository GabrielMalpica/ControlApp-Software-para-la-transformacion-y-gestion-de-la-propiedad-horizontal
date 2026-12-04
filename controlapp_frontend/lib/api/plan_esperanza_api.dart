import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter_application_1/model/plan_esperanza_model.dart';
import 'package:flutter_application_1/service/api_client.dart';
import 'package:flutter_application_1/service/app_constants.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/session_service.dart';
import 'package:flutter_application_1/service/upload_media_type.dart';
import 'package:flutter_application_1/utils/pickers/selected_upload_file.dart';
import 'package:flutter_application_1/widgets/archivos/tipo_archivo.dart';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';

/// Nombre y tipo con que se manda la foto de un diagnóstico. Sin `contentType`
/// el paquete http la manda como `application/octet-stream` (así fallaba en
/// celulares y en la web). Con los bytes a mano (web) manda el contenido; si
/// no, la extensión. El servidor igual revisa el contenido real.
({String nombre, MediaType tipo}) tipoFotoDiagnostico(SelectedUploadFile foto) {
  final nombre = foto.name.trim().isEmpty ? 'foto.jpg' : foto.name.trim();
  final porFirma = foto.hasBytes ? mimePorFirma(foto.bytes!) : null;
  final tipo = porFirma != null
      ? MediaType.parse(porFirma)
      : uploadMediaTypeFromName(nombre, fallbackMimeType: foto.mimeType) ??
            MediaType('image', 'jpeg');
  return (nombre: _nombreConExtension(nombre, tipo), tipo: tipo);
}

/// Mensaje si la foto (ya optimizada) no es JPG, PNG ni PDF y el servidor la
/// rechazaría; null si se puede subir. Solo se puede saber con los bytes
/// (web): en la app la cámara y la galería siempre entregan JPG.
String? fotoNoAdmitida(SelectedUploadFile foto) {
  if (!foto.hasBytes) return null;
  final tipo = mimePorFirma(foto.bytes!);
  if (const {'image/jpeg', 'image/png', 'application/pdf'}.contains(tipo)) {
    return null;
  }
  final nombre = foto.name.toLowerCase();
  if (nombre.endsWith('.heic') || nombre.endsWith('.heif')) {
    return 'Esta foto está en formato HEIC y este navegador no la puede '
        'convertir. Tómala con el botón "Tomar foto" o súbela como JPG o PNG.';
  }
  return 'Esta imagen no se puede guardar. Tómala con el botón "Tomar foto" '
      'o súbela como JPG o PNG.';
}

String _nombreConExtension(String nombre, MediaType tipo) {
  final extension = switch (tipo.mimeType) {
    'image/jpeg' => '.jpg',
    'image/png' => '.png',
    'application/pdf' => '.pdf',
    _ => null,
  };
  if (extension == null) return nombre;
  final lower = nombre.toLowerCase();
  if (lower.endsWith(extension) ||
      (extension == '.jpg' && lower.endsWith('.jpeg'))) {
    return nombre;
  }
  final punto = nombre.lastIndexOf('.');
  final base = punto <= 0 ? nombre : nombre.substring(0, punto);
  return '$base$extension';
}

/// La foto como parte del multipart: por ruta si el archivo existe (app),
/// si no por sus bytes (web, o fotos ya recomprimidas en memoria).
Future<http.MultipartFile> multipartFotoDiagnostico(
  SelectedUploadFile foto,
) async {
  final (:nombre, :tipo) = tipoFotoDiagnostico(foto);
  final path = foto.path?.trim() ?? '';
  if (!kIsWeb && path.isNotEmpty && await File(path).exists()) {
    return http.MultipartFile.fromPath(
      'foto',
      path,
      filename: nombre,
      contentType: tipo,
    );
  }
  if (foto.hasBytes) {
    return http.MultipartFile.fromBytes(
      'foto',
      foto.bytes!,
      filename: nombre,
      contentType: tipo,
    );
  }
  throw Exception('No se pudo leer la foto. Tómala o elígela de nuevo.');
}

class PlanEsperanzaApi {
  final ApiClient _client = ApiClient();
  final SessionService _session = SessionService();

  String get _base => '${AppConstants.baseUrl}/plan-esperanza';

  Future<PlanEsperanzaCronologia> obtenerCronologia(String nit) async {
    final resp = await _client.get('$_base/conjuntos/$nit/cronologia');
    if (resp.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudo cargar la cronología del contrato.',
        ),
      );
    }
    return PlanEsperanzaCronologia.fromJson(
      jsonDecode(resp.body) as Map<String, dynamic>,
    );
  }

  Future<InformeFasesPlanEsperanza> obtenerInformeFases(
    String nit,
    int cicloId, {
    int? desde,
    int? hasta,
  }) async {
    final query = <String, String>{
      if (desde != null) 'desde': '$desde',
      if (hasta != null) 'hasta': '$hasta',
    };
    final uri = Uri.parse(
      '$_base/conjuntos/$nit/ciclos/$cicloId/informe',
    ).replace(queryParameters: query.isEmpty ? null : query);
    final resp = await _client.get(uri.toString());
    if (resp.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudo generar el informe de fases.',
        ),
      );
    }
    return InformeFasesPlanEsperanza.fromJson(
      jsonDecode(resp.body) as Map<String, dynamic>,
    );
  }

  Future<Map<String, String>> _authHeaders({bool json = true}) async {
    final token = await _session.getToken();
    final headers = <String, String>{'Accept': 'application/json'};
    if (json) {
      headers['Content-Type'] = 'application/json';
    }
    if (token != null && token.isNotEmpty) {
      headers['Authorization'] = 'Bearer $token';
    }
    return headers;
  }

  Future<PlanEsperanzaConfig> obtenerConfig(String nit) async {
    final resp = await _client.get('$_base/conjuntos/$nit/config');
    if (resp.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudo cargar la configuración.',
        ),
      );
    }
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    return PlanEsperanzaConfig.fromJson(data);
  }

  Future<PlanEsperanzaConfig> actualizarConfig(
    String nit,
    int intervaloMeses,
  ) async {
    final resp = await _client.put(
      '$_base/conjuntos/$nit/config',
      body: {'intervaloMeses': intervaloMeses},
    );
    if (resp.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudo actualizar la configuración.',
        ),
      );
    }
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    return PlanEsperanzaConfig.fromJson(data);
  }

  Future<PlanEsperanzaActivo> iniciarPlan(
    String nit, {
    bool mantenerEvidencias = false,
    int? planAnteriorId,
  }) async {
    final body = <String, dynamic>{'mantenerEvidencias': mantenerEvidencias};
    if (planAnteriorId != null) {
      body['planAnteriorId'] = planAnteriorId;
    }
    final resp = await _client.post(
      '$_base/conjuntos/$nit/iniciar',
      body: body,
    );
    if (resp.statusCode != 201) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudo iniciar el plan.',
        ),
      );
    }
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    return PlanEsperanzaActivo.fromJson(data);
  }

  Future<PlanEsperanzaActivo?> obtenerPlanActivo(String nit) async {
    final resp = await _client.get('$_base/conjuntos/$nit/plan-activo');
    if (resp.statusCode == 404) return null;
    if (resp.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudo cargar el plan activo.',
        ),
      );
    }
    final decoded = jsonDecode(resp.body);
    if (decoded == null) return null;
    final data = decoded as Map<String, dynamic>;
    if (data.isEmpty || data['id'] == null) return null;
    return PlanEsperanzaActivo.fromJson(data);
  }

  Future<List<PlanResumen>> listarPlanes(String nit) async {
    final resp = await _client.get('$_base/conjuntos/$nit/planes');
    if (resp.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudieron cargar los planes.',
        ),
      );
    }
    final data = jsonDecode(resp.body) as List<dynamic>;
    return data
        .map((p) => PlanResumen.fromJson(p as Map<String, dynamic>))
        .toList();
  }

  Future<DiagnosticoAreaModel> guardarDiagnostico(
    int diagnosticoId, {
    double? valoracion,
    String? observaciones,
    List<ChecklistItem>? checklist,
    SelectedUploadFile? foto,
  }) async {
    if (foto != null) {
      final uri = Uri.parse('$_base/diagnosticos/$diagnosticoId');
      final request = http.MultipartRequest('PUT', uri);
      final headers = await _authHeaders(json: false);
      request.headers.addAll(headers);

      if (valoracion != null) {
        request.fields['valoracion'] = valoracion.toString();
      }
      if (observaciones != null) {
        request.fields['observaciones'] = observaciones;
      }
      if (checklist != null) {
        request.fields['checklist'] = jsonEncode(
          checklist.map((item) => item.toJson()).toList(),
        );
      }

      request.files.add(await multipartFotoDiagnostico(foto));

      final streamed = await request.send();
      final resp = await http.Response.fromStream(streamed);

      if (resp.statusCode != 200) {
        throw Exception(
          AppError.fromResponseBody(
            resp.body,
            fallback: 'No se pudo guardar el diagnostico.',
          ),
        );
      }
      final data = jsonDecode(resp.body) as Map<String, dynamic>;
      return DiagnosticoAreaModel.fromJson(data);
    } else {
      final body = <String, dynamic>{};
      if (valoracion != null) body['valoracion'] = valoracion;
      if (observaciones != null) body['observaciones'] = observaciones;
      if (checklist != null) {
        body['checklist'] = checklist.map((item) => item.toJson()).toList();
      }
      final resp = await _client.put(
        '$_base/diagnosticos/$diagnosticoId',
        body: body,
      );
      if (resp.statusCode != 200) {
        throw Exception(
          AppError.fromResponseBody(
            resp.body,
            fallback: 'No se pudo guardar el diagnostico.',
          ),
        );
      }
      final data = jsonDecode(resp.body) as Map<String, dynamic>;
      return DiagnosticoAreaModel.fromJson(data);
    }
  }

  Future<void> finalizarPlan(int planId) async {
    final resp = await _client.post('$_base/planes/$planId/finalizar');
    if (resp.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudo finalizar el plan.',
        ),
      );
    }
  }

  Future<InformeResponse> obtenerInforme(int planId) async {
    final resp = await _client.get('$_base/planes/$planId/informe');
    if (resp.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudo cargar el informe.',
        ),
      );
    }
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    return InformeResponse.fromJson(data);
  }

  Future<HistoricoResponse> obtenerHistorico(
    String nit, {
    List<int>? planIds,
  }) async {
    final query = planIds != null && planIds.isNotEmpty
        ? '?planIds=${planIds.join(',')}'
        : '';
    final resp = await _client.get('$_base/conjuntos/$nit/historico$query');
    if (resp.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudo cargar el historico.',
        ),
      );
    }
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    return HistoricoResponse.fromJson(data);
  }

  Future<PlanEsperanzaActivo> reiniciarPlan(
    String nit, {
    bool mantenerEvidencias = false,
  }) async {
    final resp = await _client.post(
      '$_base/conjuntos/$nit/reiniciar',
      body: {'mantenerEvidencias': mantenerEvidencias},
    );
    if (resp.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudo reiniciar el plan.',
        ),
      );
    }
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    return PlanEsperanzaActivo.fromJson(data);
  }

  Future<ZonasNuevasCheck> verificarZonasNuevas(String nit) async {
    final resp = await _client.get('$_base/conjuntos/$nit/verificar-zonas');
    if (resp.statusCode != 200) {
      throw Exception(
        AppError.fromResponseBody(
          resp.body,
          fallback: 'No se pudieron verificar las zonas.',
        ),
      );
    }
    final data = jsonDecode(resp.body) as Map<String, dynamic>;
    return ZonasNuevasCheck.fromJson(data);
  }
}
