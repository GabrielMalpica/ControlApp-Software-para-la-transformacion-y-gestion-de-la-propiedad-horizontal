// lib/model/preventiva_model.dart

import 'catalogo_operativo_model.dart';
import 'maquinaria_model.dart';

double? _toDouble(dynamic v) {
  if (v == null) return null;
  if (v is num) return v.toDouble();
  return double.tryParse(v.toString());
}

int? _toInt(dynamic v) {
  if (v == null) return null;
  if (v is int) return v;
  if (v is num) return v.toInt();
  return int.tryParse(v.toString());
}

/// Convierte horas (double/int/string) a minutos (int)
int? _horasToMin(dynamic v) {
  if (v == null) return null;
  final d = _toDouble(v);
  if (d == null) return null;
  final min = (d * 60).round();
  return min > 0 ? min : null;
}

/* ===================== MODELOS ===================== */

class InsumoPlanItem {
  final int insumoId;
  final double consumoPorUnidad;

  InsumoPlanItem({required this.insumoId, required this.consumoPorUnidad});

  factory InsumoPlanItem.fromJson(Map<String, dynamic> json) {
    return InsumoPlanItem(
      insumoId: _toInt(json['insumoId']) ?? 0,
      consumoPorUnidad: _toDouble(json['consumoPorUnidad']) ?? 0,
    );
  }

  Map<String, dynamic> toJson() => {
    'insumoId': insumoId,
    'consumoPorUnidad': consumoPorUnidad,
  };
}

/// 🔹 Plan de maquinaria asociada a la definición / tarea
class MaquinariaPlanItem {
  /// Tipo del catálogo de maquinaria de la empresa (formato actual).
  final int? tipoCatalogoId;

  /// Tipo legado (enum fijo); planes antiguos.
  final String? tipo;
  final double? cantidad;

  /// Si es false la tarea puede hacerse sin este recurso (no genera alerta alta).
  final bool obligatorio;

  /// Máquina que se venía usando. Solo preselecciona en la agenda de
  /// recursos; no reserva nada.
  final int? maquinariaSugeridaId;

  MaquinariaPlanItem({
    this.tipoCatalogoId,
    this.tipo,
    this.cantidad,
    this.obligatorio = true,
    this.maquinariaSugeridaId,
  });

  factory MaquinariaPlanItem.fromJson(Map<String, dynamic> json) {
    return MaquinariaPlanItem(
      tipoCatalogoId: _toInt(json['tipoCatalogoId']),
      tipo: json['tipo']?.toString(),
      cantidad: _toDouble(json['cantidad']),
      obligatorio: json['obligatorio'] != false,
      maquinariaSugeridaId:
          _toInt(json['maquinariaSugeridaId']) ?? _toInt(json['maquinariaId']),
    );
  }

  Map<String, dynamic> toJson() => {
    if (tipoCatalogoId != null) 'tipoCatalogoId': tipoCatalogoId,
    if (tipo != null) 'tipo': tipo,
    if (cantidad != null) 'cantidad': cantidad,
    'obligatorio': obligatorio,
    if (maquinariaSugeridaId != null)
      'maquinariaSugeridaId': maquinariaSugeridaId,
  };

  /// Tipo tipado, si el backend envió un valor conocido.
  TipoMaquinariaFlutter? get tipoEnum {
    final clave = tipo?.trim().toUpperCase();
    if (clave == null || clave.isEmpty) return null;
    for (final valor in TipoMaquinariaFlutter.values) {
      if (valor.name == clave) return valor;
    }
    return null;
  }
}

/// ✅ Plan de herramientas asociadas a la definición / tarea
class HerramientaPlanItem {
  final int herramientaId;

  /// Unidades físicas (HerramientaItem) requeridas.
  final double cantidad;
  final String estado; // OPERATIVA | DANADA | PERDIDA | BAJA
  final bool obligatorio;

  HerramientaPlanItem({
    required this.herramientaId,
    required this.cantidad,
    required this.estado,
    this.obligatorio = true,
  });

  factory HerramientaPlanItem.fromJson(Map<String, dynamic> json) {
    return HerramientaPlanItem(
      herramientaId: _toInt(json['herramientaId']) ?? 0,
      cantidad: _toDouble(json['cantidad']) ?? 0,
      estado: (json['estado']?.toString().trim().isNotEmpty ?? false)
          ? json['estado'].toString()
          : 'OPERATIVA',
      obligatorio: json['obligatorio'] != false,
    );
  }

  Map<String, dynamic> toJson() => {
    'herramientaId': herramientaId,
    'cantidad': cantidad,
    'estado': estado,
    'obligatorio': obligatorio,
  };
}

class DefinicionPreventiva {
  final int id;
  final String conjuntoId;

  final int ubicacionId;
  final int elementoId;

  final String descripcion;
  final String frecuencia;

  /// Prioridad de SELECCIÓN (1 alta, 2 media, 3 baja): qué entra primero al mes.
  final int prioridad;

  /// Prioridad de PROGRAMACIÓN: categoría (orden del día) y orden interno
  /// dentro de ella (1 = primero). Ambas son opcionales (datos antiguos).
  final int? categoriaId;
  final CategoriaResumen? categoria;
  final int? ordenEnCategoria;

  /// Tarea de piscina: al cerrar sus tareas se pide la toma de parámetros.
  final bool requiereTomaParametros;

  final String? diaSemanaProgramado;
  final List<String> diasSemanaProgramados;
  final int? diaMesProgramado;
  final List<DateTime> fechasProgramadas;

  final String? unidadCalculo;
  final double? areaNumerica;
  final double? rendimientoBase;

  final int? duracionMinutosFija;
  final String? rendimientoTiempoBase;

  /// ✅ NUEVO: cuántos días para completar la preventiva (si es larga)
  /// Ej: 10 horas = 600 min y diasParaCompletar=5 => 120 min/día
  final int? diasParaCompletar;

  // Insumo principal
  final int? insumoPrincipalId;
  final double? consumoPrincipalPorUnidad;

  final List<InsumoPlanItem> insumosPlan;
  final List<MaquinariaPlanItem> maquinariaPlan;

  final List<HerramientaPlanItem> herramientasPlan;

  /// Operarios asignados directamente (fallback si no hay necesidades)
  final List<int> operariosIds;

  /// Necesidad(es)/plaza(s) requerida(s) (ConjuntoNecesidadOperario.id).
  /// Cuando no está vacía, el generador resuelve el operario por la plaza
  /// en vez de por operariosIds.
  final List<int> necesidadesIds;

  // Responsable sugerido (principal)
  final int? responsableSugeridoId;

  // Supervisor responsable
  final int? supervisorId;

  final bool activo;

  DefinicionPreventiva({
    required this.id,
    required this.conjuntoId,
    required this.ubicacionId,
    required this.elementoId,
    required this.descripcion,
    required this.frecuencia,
    required this.prioridad,
    this.categoriaId,
    this.categoria,
    this.ordenEnCategoria,
    this.requiereTomaParametros = false,
    this.diaSemanaProgramado,
    this.diasSemanaProgramados = const [],
    this.diaMesProgramado,
    this.fechasProgramadas = const [],
    this.unidadCalculo,
    this.areaNumerica,
    this.rendimientoBase,
    this.duracionMinutosFija,
    this.rendimientoTiempoBase,

    /// ✅ NUEVO
    this.diasParaCompletar,

    this.insumoPrincipalId,
    this.consumoPrincipalPorUnidad,
    this.insumosPlan = const [],
    this.maquinariaPlan = const [],
    this.herramientasPlan = const [],
    this.operariosIds = const [],
    this.necesidadesIds = const [],
    this.responsableSugeridoId,
    this.supervisorId,
    this.activo = true,
  });

  factory DefinicionPreventiva.fromJson(Map<String, dynamic> json) {
    final insumosJson = (json['insumosPlanJson'] as List?) ?? [];
    final maquinariaJson = (json['maquinariaPlanJson'] as List?) ?? [];
    final herramientasJson = (json['herramientasPlanJson'] as List?) ?? [];

    List<int> opIds = [];
    if (json['operariosIds'] != null) {
      opIds = (json['operariosIds'] as List)
          .map((e) => _toInt(e))
          .whereType<int>()
          .toList();
    } else if (json['operarios'] != null) {
      opIds = (json['operarios'] as List)
          .map((e) => _toInt((e as Map)['id']))
          .whereType<int>()
          .toList();
    }

    final necesidadesIds = ((json['necesidades'] as List?) ?? const [])
        .map((e) => _toInt((e as Map)['id']))
        .whereType<int>()
        .toList();

    final durMin =
        _toInt(json['duracionMinutosFija']) ??
        _horasToMin(json['duracionHorasFija']);

    return DefinicionPreventiva(
      id: _toInt(json['id']) ?? 0,
      conjuntoId: json['conjuntoId']?.toString() ?? '',
      ubicacionId: _toInt(json['ubicacionId']) ?? 0,
      elementoId: _toInt(json['elementoId']) ?? 0,
      descripcion: json['descripcion']?.toString() ?? '',
      frecuencia: json['frecuencia']?.toString() ?? '',
      prioridad: _toInt(json['prioridad']) ?? 2,
      categoriaId: _toInt(json['categoriaId']),
      categoria: CategoriaResumen.tryFromJson(json['categoria']),
      ordenEnCategoria: _toInt(json['ordenEnCategoria']),
      requiereTomaParametros: json['requiereTomaParametros'] == true,

      // programación
      diaSemanaProgramado: json['diaSemanaProgramado']?.toString(),
      diasSemanaProgramados:
          ((json['diasSemanaProgramados'] as List?) ?? const [])
              .map((e) => e.toString())
              .toList(),
      diaMesProgramado: _toInt(json['diaMesProgramado']),
      fechasProgramadas: ((json['fechasProgramadasJson'] as List?) ?? const [])
          .map((e) => DateTime.tryParse(e.toString()))
          .whereType<DateTime>()
          .toList(),

      unidadCalculo: json['unidadCalculo']?.toString(),
      areaNumerica: _toDouble(json['areaNumerica']),
      rendimientoBase: _toDouble(json['rendimientoBase']),
      duracionMinutosFija: durMin,
      rendimientoTiempoBase: json['rendimientoTiempoBase']?.toString(),

      /// ✅ NUEVO
      diasParaCompletar: _toInt(json['diasParaCompletar']),

      insumoPrincipalId: _toInt(json['insumoPrincipalId']),
      consumoPrincipalPorUnidad: _toDouble(json['consumoPrincipalPorUnidad']),

      insumosPlan: insumosJson
          .map((e) => InsumoPlanItem.fromJson(e as Map<String, dynamic>))
          .toList(),

      maquinariaPlan: maquinariaJson
          .map((e) => MaquinariaPlanItem.fromJson(e as Map<String, dynamic>))
          .toList(),

      herramientasPlan: herramientasJson
          .map((e) => HerramientaPlanItem.fromJson(e as Map<String, dynamic>))
          .toList(),

      operariosIds: opIds,
      necesidadesIds: necesidadesIds,
      responsableSugeridoId: _toInt(json['responsableSugeridoId']),
      supervisorId: _toInt(json['supervisorId']),
      activo: json['activo'] as bool? ?? true,
    );
  }
}

/* ===================== REQUESTS (para enviar al backend) ===================== */

class InsumoPlanItemRequest {
  final int insumoId;
  final double consumoPorUnidad;

  InsumoPlanItemRequest({
    required this.insumoId,
    required this.consumoPorUnidad,
  });

  Map<String, dynamic> toJson() => {
    'insumoId': insumoId,
    'consumoPorUnidad': consumoPorUnidad,
  };
}

/// La definición preventiva declara la NECESIDAD de maquinaria (qué tipo del
/// catálogo de la empresa y cuántas). La máquina concreta se asigna después
/// desde la agenda de recursos; aquí solo puede viajar como sugerencia.
class MaquinariaPlanItemRequest {
  /// Tipo del catálogo de la empresa. Si falta, se envía el tipo legado.
  final int? tipoCatalogoId;
  final TipoMaquinariaFlutter? tipo;
  final int cantidad;
  final bool obligatorio;
  final int? maquinariaSugeridaId;

  MaquinariaPlanItemRequest({
    this.tipoCatalogoId,
    this.tipo,
    this.cantidad = 1,
    this.obligatorio = true,
    this.maquinariaSugeridaId,
  }) : assert(tipoCatalogoId != null || tipo != null);

  Map<String, dynamic> toJson() => {
    if (tipoCatalogoId != null) 'tipoCatalogoId': tipoCatalogoId,
    if (tipoCatalogoId == null && tipo != null) 'tipo': tipo!.backendValue,
    'cantidad': cantidad,
    'obligatorio': obligatorio,
    if (maquinariaSugeridaId != null)
      'maquinariaSugeridaId': maquinariaSugeridaId,
  };
}

class HerramientaPlanItemRequest {
  final int herramientaId;

  /// Unidades físicas requeridas (se reservan por código).
  final int cantidad;
  final bool obligatorio;

  HerramientaPlanItemRequest({
    required this.herramientaId,
    required this.cantidad,
    this.obligatorio = true,
  });

  Map<String, dynamic> toJson() => {
    'herramientaId': herramientaId,
    'cantidad': cantidad,
    'obligatorio': obligatorio,
  };
}

class DefinicionPreventivaRequest {
  final int ubicacionId;
  final int elementoId;
  final String descripcion;

  final String frecuencia;
  final int prioridad;

  /// Categoría de tarea y orden interno. Solo viajan si [incluirCategoria]:
  /// así `null` significa "quitar la categoría" y omitirlos "no tocarla".
  final bool incluirCategoria;
  final int? categoriaId;
  final int? ordenEnCategoria;

  final String? diaSemanaProgramado;
  final List<String>? diasSemanaProgramados;
  final int? diaMesProgramado;
  final List<String>? fechasProgramadasJson;

  final String? unidadCalculo;
  final double? areaNumerica;
  final double? rendimientoBase;

  /// estándar backend: minutos
  final int? duracionMinutosFija;
  final String? rendimientoTiempoBase;

  /// ✅ NUEVO: días para completar
  final int? diasParaCompletar;

  /// compat temporal: horas
  final double? duracionHorasFijaCompat;

  final int? insumoPrincipalId;
  final double? consumoPrincipalPorUnidad;

  final List<InsumoPlanItemRequest>? insumosPlan;
  final List<MaquinariaPlanItemRequest>? maquinariaPlan;
  final List<HerramientaPlanItemRequest>? herramientasPlan;

  final int? responsableSugeridoId;
  final int? supervisorId;

  final List<int>? operariosIds;

  /// Necesidad(es)/plaza(s) requerida(s). Si se envía (incluso vacía []),
  /// reemplaza el vínculo completo en el backend; null lo deja intacto.
  final List<int>? necesidadesIds;

  final bool? activo;

  /// null lo deja como está (al editar).
  final bool? requiereTomaParametros;

  DefinicionPreventivaRequest({
    required this.ubicacionId,
    required this.elementoId,
    required this.descripcion,
    required this.frecuencia,
    required this.prioridad,
    this.incluirCategoria = false,
    this.categoriaId,
    this.ordenEnCategoria,
    this.diaSemanaProgramado,
    this.diasSemanaProgramados,
    this.diaMesProgramado,
    this.fechasProgramadasJson,
    this.unidadCalculo,
    this.areaNumerica,
    this.rendimientoBase,
    this.duracionMinutosFija,
    this.rendimientoTiempoBase,

    /// ✅ NUEVO
    this.diasParaCompletar,

    this.duracionHorasFijaCompat,
    this.insumoPrincipalId,
    this.consumoPrincipalPorUnidad,
    this.insumosPlan,
    this.maquinariaPlan,
    this.herramientasPlan,
    this.responsableSugeridoId,
    this.supervisorId,
    this.operariosIds,
    this.necesidadesIds,
    this.activo,
    this.requiereTomaParametros,
  });

  Map<String, dynamic> toJson() => {
    'ubicacionId': ubicacionId,
    'elementoId': elementoId,
    'descripcion': descripcion,
    'frecuencia': frecuencia,
    'prioridad': prioridad,
    if (incluirCategoria) ...{
      'categoriaId': categoriaId,
      'ordenEnCategoria': categoriaId == null ? null : ordenEnCategoria,
    },

    // programación
    if (diaSemanaProgramado != null) 'diaSemanaProgramado': diaSemanaProgramado,
    if (diasSemanaProgramados != null)
      'diasSemanaProgramados': diasSemanaProgramados,
    if (diaMesProgramado != null) 'diaMesProgramado': diaMesProgramado,
    if (fechasProgramadasJson != null && fechasProgramadasJson!.isNotEmpty)
      'fechasProgramadasJson': fechasProgramadasJson,

    // cálculo por rendimiento
    if (unidadCalculo != null) 'unidadCalculo': unidadCalculo,
    if (areaNumerica != null) 'areaNumerica': areaNumerica,
    if (rendimientoBase != null) 'rendimientoBase': rendimientoBase,

    // estándar: minutos
    if (duracionMinutosFija != null) 'duracionMinutosFija': duracionMinutosFija,
    if (rendimientoTiempoBase != null)
      'rendimientoTiempoBase': rendimientoTiempoBase,

    /// ✅ NUEVO
    if (diasParaCompletar != null) 'diasParaCompletar': diasParaCompletar,

    // compat (solo si toca)
    if (duracionHorasFijaCompat != null)
      'duracionHorasFija': duracionHorasFijaCompat,

    if (insumoPrincipalId != null) 'insumoPrincipalId': insumoPrincipalId,
    if (consumoPrincipalPorUnidad != null)
      'consumoPrincipalPorUnidad': consumoPrincipalPorUnidad,

    if (insumosPlan != null)
      'insumosPlanJson': insumosPlan!.map((e) => e.toJson()).toList(),

    if (maquinariaPlan != null)
      'maquinariaPlanJson': maquinariaPlan!.map((e) => e.toJson()).toList(),

    if (herramientasPlan != null)
      'herramientasPlanJson': herramientasPlan!.map((e) => e.toJson()).toList(),

    if (responsableSugeridoId != null)
      'responsableSugeridoId': responsableSugeridoId,
    if (supervisorId != null) 'supervisorId': supervisorId,
    if (operariosIds != null) 'operariosIds': operariosIds,
    if (necesidadesIds != null) 'necesidadesIds': necesidadesIds,
    if (activo != null) 'activo': activo,
    if (requiereTomaParametros != null)
      'requiereTomaParametros': requiereTomaParametros,
  };
}
