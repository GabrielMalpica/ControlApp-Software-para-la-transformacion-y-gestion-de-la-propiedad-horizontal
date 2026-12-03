import 'cierre_tarea_pendiente_model.dart';

/// Una medición de piscina hecha sin señal (o que no se pudo enviar) que
/// espera en el teléfono. Usa la misma cola que los cierres de tarea
/// (`TareaSyncEngine`) y viaja con su hora original: `fechaHoraLocal` (reloj
/// del celular) y `fechaHoraEstimada` (reloj monotónico, `RelojConfiable`).
/// El backend no la duplica (`clienteMedicionId`).
class MedicionPendiente {
  final String clienteMedicionId;
  final String usuarioId;
  final int piscinaId;
  final String piscinaNombre;

  /// Resultados tal como los manda el formulario (`LecturaCaptura.toJson`).
  final List<Map<String, dynamic>> resultados;
  final String? observaciones;
  final String? equipo;
  final DateTime fechaHoraLocal;
  final DateTime? fechaHoraEstimada;
  final List<EvidenciaPendiente> fotos;

  final CierreSyncEstado estadoSync;
  final int intentos;
  final String? ultimoError;
  final String? codigoError;
  final DateTime? nextAttemptAt;
  final DateTime creadoEn;
  final DateTime? sincronizadoEn;

  /// Recomendaciones que devolvió el servidor al registrarla (p. ej. que
  /// llegó después de una medición más reciente).
  final List<String> recomendaciones;

  const MedicionPendiente({
    required this.clienteMedicionId,
    required this.usuarioId,
    required this.piscinaId,
    required this.piscinaNombre,
    required this.resultados,
    required this.fechaHoraLocal,
    required this.creadoEn,
    this.observaciones,
    this.equipo,
    this.fechaHoraEstimada,
    this.fotos = const [],
    this.estadoSync = CierreSyncEstado.pendiente,
    this.intentos = 0,
    this.ultimoError,
    this.codigoError,
    this.nextAttemptAt,
    this.sincronizadoEn,
    this.recomendaciones = const [],
  });

  MedicionPendiente copyWith({
    CierreSyncEstado? estadoSync,
    int? intentos,
    String? ultimoError,
    String? codigoError,
    DateTime? nextAttemptAt,
    DateTime? sincronizadoEn,
    List<String>? recomendaciones,
    bool limpiarError = false,
  }) {
    return MedicionPendiente(
      clienteMedicionId: clienteMedicionId,
      usuarioId: usuarioId,
      piscinaId: piscinaId,
      piscinaNombre: piscinaNombre,
      resultados: resultados,
      observaciones: observaciones,
      equipo: equipo,
      fechaHoraLocal: fechaHoraLocal,
      fechaHoraEstimada: fechaHoraEstimada,
      fotos: fotos,
      creadoEn: creadoEn,
      estadoSync: estadoSync ?? this.estadoSync,
      intentos: intentos ?? this.intentos,
      ultimoError: limpiarError ? null : (ultimoError ?? this.ultimoError),
      codigoError: limpiarError ? null : (codigoError ?? this.codigoError),
      // El siguiente intento siempre se fija de nuevo (o se borra).
      nextAttemptAt: nextAttemptAt,
      sincronizadoEn: sincronizadoEn ?? this.sincronizadoEn,
      recomendaciones: recomendaciones ?? this.recomendaciones,
    );
  }

  Map<String, dynamic> toJson() => {
    'clienteMedicionId': clienteMedicionId,
    'usuarioId': usuarioId,
    'piscinaId': piscinaId,
    'piscinaNombre': piscinaNombre,
    'resultados': resultados,
    'observaciones': observaciones,
    'equipo': equipo,
    'fechaHoraLocal': fechaHoraLocal.toIso8601String(),
    'fechaHoraEstimada': fechaHoraEstimada?.toIso8601String(),
    'fotos': fotos.map((f) => f.toJson()).toList(),
    'estadoSync': estadoSync.name,
    'intentos': intentos,
    'ultimoError': ultimoError,
    'codigoError': codigoError,
    'nextAttemptAt': nextAttemptAt?.toIso8601String(),
    'creadoEn': creadoEn.toIso8601String(),
    'sincronizadoEn': sincronizadoEn?.toIso8601String(),
    'recomendaciones': recomendaciones,
  };

  factory MedicionPendiente.fromJson(Map<String, dynamic> json) {
    DateTime? fecha(Object? v) =>
        v == null ? null : DateTime.tryParse(v.toString());
    return MedicionPendiente(
      clienteMedicionId: '${json['clienteMedicionId']}',
      usuarioId: '${json['usuarioId']}',
      piscinaId: (json['piscinaId'] as num).toInt(),
      piscinaNombre: '${json['piscinaNombre'] ?? ''}',
      resultados: ((json['resultados'] as List?) ?? const [])
          .whereType<Map>()
          .map((m) => Map<String, dynamic>.from(m))
          .toList(),
      observaciones: json['observaciones'] as String?,
      equipo: json['equipo'] as String?,
      fechaHoraLocal: fecha(json['fechaHoraLocal']) ?? DateTime.now(),
      fechaHoraEstimada: fecha(json['fechaHoraEstimada']),
      fotos: ((json['fotos'] as List?) ?? const [])
          .whereType<Map>()
          .map((m) => EvidenciaPendiente.fromJson(Map<String, dynamic>.from(m)))
          .toList(),
      estadoSync: cierreSyncEstadoFromName(json['estadoSync'] as String?),
      intentos: (json['intentos'] as num?)?.toInt() ?? 0,
      ultimoError: json['ultimoError'] as String?,
      codigoError: json['codigoError'] as String?,
      nextAttemptAt: fecha(json['nextAttemptAt']),
      creadoEn: fecha(json['creadoEn']) ?? DateTime.now(),
      sincronizadoEn: fecha(json['sincronizadoEn']),
      recomendaciones: ((json['recomendaciones'] as List?) ?? const [])
          .map((e) => '$e')
          .toList(),
    );
  }
}
