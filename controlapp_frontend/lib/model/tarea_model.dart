import 'package:flutter_application_1/model/insumo_usado_model.dart';
import 'package:flutter_application_1/model/preventiva_model.dart';
import 'package:flutter_application_1/utils/evidence_utils.dart';
import 'package:flutter_application_1/model/zona_cronograma_model.dart';

/// Recurso (maquinaria o herramienta) que pide una tarea, con el nombre del
/// tipo y, si la tarea está publicada, cuántas unidades tiene asignadas en la
/// agenda de recursos. Viene en `recursosPlan` del backend.
class RecursoPlanTarea {
  final String clase; // MAQUINARIA | HERRAMIENTA
  final String tipoNombre;
  final int cantidad;
  final bool obligatorio;

  /// null en borradores (todavía no hay necesidad materializada).
  final int? asignadas;
  final List<String> unidades;

  const RecursoPlanTarea({
    required this.clase,
    required this.tipoNombre,
    required this.cantidad,
    required this.obligatorio,
    required this.asignadas,
    required this.unidades,
  });

  bool get esMaquinaria => clase == 'MAQUINARIA';
  bool get cubierta => asignadas != null && asignadas! >= cantidad;

  factory RecursoPlanTarea.fromJson(Map<String, dynamic> json) {
    return RecursoPlanTarea(
      clase: json['clase']?.toString() ?? 'MAQUINARIA',
      tipoNombre: json['tipoNombre']?.toString() ?? 'Recurso',
      cantidad: (json['cantidad'] as num?)?.toInt() ?? 1,
      obligatorio: json['obligatorio'] != false,
      asignadas: (json['asignadas'] as num?)?.toInt(),
      unidades: (json['unidades'] as List? ?? const [])
          .map((e) => e.toString())
          .toList(),
    );
  }

  /// "Guadaña × 2 · 1/2 asignadas (GUA-01)" para el detalle de la tarea.
  String get resumen {
    final base = cantidad > 1 ? '$tipoNombre × $cantidad' : tipoNombre;
    final opcional = obligatorio ? '' : ' (opcional)';
    if (asignadas == null) return '$base$opcional';
    final unidadesTxt = unidades.isEmpty ? '' : ' · ${unidades.join(', ')}';
    return '$base$opcional · $asignadas/$cantidad asignadas$unidadesTxt';
  }
}

class InsumoProgramado {
  final int insumoId;
  final String nombre;
  final String unidad;
  final num cantidad;

  InsumoProgramado({
    required this.insumoId,
    required this.nombre,
    required this.unidad,
    required this.cantidad,
  });

  factory InsumoProgramado.fromJson(Map<String, dynamic> json) {
    return InsumoProgramado(
      insumoId: int.tryParse(json['insumoId']?.toString() ?? '') ?? 0,
      nombre: (json['nombre'] ?? '').toString(),
      unidad: (json['unidad'] ?? '').toString(),
      cantidad: num.tryParse(json['cantidad']?.toString() ?? '') ?? 0,
    );
  }

  Map<String, dynamic> toJson() => {
    'insumoId': insumoId,
    'nombre': nombre,
    'unidad': unidad,
    'cantidad': cantidad,
  };
}

class HerramientaAsignada {
  final int herramientaId;
  final String nombre;
  final num cantidad;
  final String? estado;

  HerramientaAsignada({
    required this.herramientaId,
    required this.nombre,
    required this.cantidad,
    this.estado,
  });

  factory HerramientaAsignada.fromJson(Map<String, dynamic> json) {
    return HerramientaAsignada(
      herramientaId: int.tryParse(json['herramientaId']?.toString() ?? '') ?? 0,
      nombre: (json['nombre'] ?? '').toString(),
      cantidad: num.tryParse(json['cantidad']?.toString() ?? '') ?? 1,
      estado: json['estado']?.toString(),
    );
  }

  Map<String, dynamic> toJson() => {
    'herramientaId': herramientaId,
    'nombre': nombre,
    'cantidad': cantidad,
    if (estado != null) 'estado': estado,
  };
}

class MaquinariaAsignada {
  final int maquinariaId;
  final String nombre;

  MaquinariaAsignada({required this.maquinariaId, required this.nombre});

  factory MaquinariaAsignada.fromJson(Map<String, dynamic> json) {
    return MaquinariaAsignada(
      maquinariaId: int.tryParse(json['maquinariaId']?.toString() ?? '') ?? 0,
      nombre: (json['nombre'] ?? '').toString(),
    );
  }

  Map<String, dynamic> toJson() => {
    'maquinariaId': maquinariaId,
    'nombre': nombre,
  };
}

/// Piscina que cubre una tarea con "Requiere toma de parámetros": la del
/// área de la tarea o cada una de las piscinas de su zona.
class PiscinaDeTarea {
  const PiscinaDeTarea({
    required this.id,
    required this.nombre,
    this.tipo,
    this.elementoId,
  });

  factory PiscinaDeTarea.fromJson(Map<String, dynamic> json) => PiscinaDeTarea(
    id: (json['id'] as num?)?.toInt() ?? int.tryParse('${json['id']}') ?? 0,
    nombre: '${json['nombre'] ?? ''}',
    tipo: json['tipo']?.toString(),
    elementoId: (json['elementoId'] as num?)?.toInt(),
  );

  final int id;
  final String nombre;
  final String? tipo;
  final int? elementoId;

  Map<String, dynamic> toJson() => {
    'id': id,
    'nombre': nombre,
    'tipo': tipo,
    'elementoId': elementoId,
  };
}

class TareaModel {
  final int id;
  final String descripcion;
  final DateTime fechaInicio;
  final DateTime fechaFin;

  final int duracionMinutos;
  final bool borrador;

  final String? estado;
  final List<String>? evidencias;
  final List<InsumoUsadoItem>? insumosUsados;
  final String? observaciones;
  final String? observacionesRechazo;
  final String? tipo;
  final String? frecuencia;

  /// Definicion preventiva que origino la tarea (null en correctivas y manuales).
  final int? definicionId;

  /// Dia de la semana planeado por la definicion. Puede diferir del dia real de
  /// [fechaInicio] si el scheduler tuvo que mover la tarea.
  final String? diaSemanaProgramado;
  final String? conjuntoId;
  final String? conjuntoNombre;

  // ✅ IDs como STRING (cédula)
  final String? supervisorId;
  final List<String> operariosIds;

  final int ubicacionId;
  final int elementoId;
  final int prioridad;
  final ZonaCronogramaModel? zonaCronograma;
  final String? ocurrenciaPlanId;
  final String? grupoPlanId;
  final int? bloqueIndex;
  final int? bloquesTotales;

  final List<String> operariosNombres;
  final List<String> operariosCargos;
  // Necesidades/plazas vinculadas (necesidades operativas del conjunto).
  // No vacío si la tarea viene de una plaza con horario especial: se usa
  // como distintivo visual en el cronograma (puede caer fuera del horario
  // general del conjunto).
  final List<String> necesidadesEtiquetas;
  final bool tieneHorarioEspecial;
  final bool tieneTrabajaFestivos;
  final String? supervisorNombre;
  final String? ubicacionNombre;
  final String? elementoNombre;

  // Planificación de maquinaria (formato crudo del plan).
  final List<MaquinariaPlanItem>? maquinariaPlan;

  /// Maquinaria y herramientas que pide la tarea, con nombre y cobertura.
  final List<RecursoPlanTarea> recursosPlan;

  // 🔹 Nuevos campos para detalle de planificación:
  final num? tiempoEstimadoHoras;
  final String? insumoPrincipalNombre;
  final num? consumoPrincipalPorUnidad;
  final num? consumoTotalEstimado;
  final List<HerramientaAsignada> herramientasAsignadas;
  final List<MaquinariaAsignada> maquinariasAsignadas;

  final List<InsumoProgramado> insumosProgramados;

  final String? insumoPrincipalUnidad;

  /// Prioridad de programación (snapshot de la preventiva al generar):
  /// categoría y orden interno dentro de ella. Null en datos antiguos.
  final int? categoriaId;

  /// Categoría con la que se pinta la tarjeta en el cronograma. El backend la
  /// resuelve (de la tarea o de su preventiva); null si no tiene categoría.
  final String? categoriaNombre;
  final String? categoriaColorHex;

  /// Clave del ícono de la categoría (ver utils/cronograma/categoria_iconos.dart).
  /// Null si la categoría no tiene ícono configurado.
  final String? categoriaIcono;
  final int? ordenEnCategoria;

  /// Tarea de piscina con el check "Requiere toma de parámetros": al
  /// cerrarla (completada) se piden los parámetros de [piscinasToma].
  final bool requiereTomaParametros;
  final List<PiscinaDeTarea> piscinasToma;

  /// Piscinas que ya tienen la toma registrada para esta tarea.
  final List<int> tomasRegistradas;

  /// Pide la toma y le falta al menos una piscina.
  bool get tomaPendiente =>
      requiereTomaParametros &&
      piscinasToma.any((p) => !tomasRegistradas.contains(p.id));

  /// Quién cerró la actividad y cuándo (null mientras esté abierta).
  final String? finalizadaPorId;
  final String? finalizadaPorNombre;
  final DateTime? fechaIniciarTarea;
  final DateTime? fechaFinalizarTarea;

  /// La tarea la ejecuta otra plaza porque la prevista no tenía espacio
  /// (reasignación automática por capacidades); [necesidadPrevistaId] es la
  /// plaza prevista originalmente.
  final bool reasignadaAutomaticamente;
  final int? necesidadPrevistaId;

  final bool reprogramada;
  final DateTime? reprogramadaEn;
  final String? reprogramadaMotivo;
  final int? reprogramadaPorTareaId;

  TareaModel({
    required this.id,
    required this.descripcion,
    required this.fechaInicio,
    required this.fechaFin,
    required this.duracionMinutos,
    required this.borrador,
    this.estado,
    this.evidencias,
    this.insumosUsados,
    this.observaciones,
    this.observacionesRechazo,
    this.tipo,
    this.prioridad = 2,
    this.zonaCronograma,
    this.ocurrenciaPlanId,
    this.grupoPlanId,
    this.bloqueIndex,
    this.bloquesTotales,
    this.frecuencia,
    this.definicionId,
    this.diaSemanaProgramado,
    this.conjuntoId,
    this.conjuntoNombre,
    this.supervisorId,
    required this.ubicacionId,
    required this.elementoId,
    this.operariosIds = const [],
    this.operariosNombres = const [],
    this.operariosCargos = const [],
    this.necesidadesEtiquetas = const [],
    this.tieneHorarioEspecial = false,
    this.tieneTrabajaFestivos = false,
    this.supervisorNombre,
    this.ubicacionNombre,
    this.elementoNombre,
    this.maquinariaPlan,
    this.recursosPlan = const [],
    this.tiempoEstimadoHoras,
    this.insumoPrincipalNombre,
    this.consumoPrincipalPorUnidad,
    this.consumoTotalEstimado,
    this.herramientasAsignadas = const [],
    this.maquinariasAsignadas = const [],
    this.insumosProgramados = const [],
    this.insumoPrincipalUnidad,
    this.categoriaId,
    this.categoriaNombre,
    this.categoriaColorHex,
    this.categoriaIcono,
    this.ordenEnCategoria,
    this.requiereTomaParametros = false,
    this.piscinasToma = const [],
    this.tomasRegistradas = const [],
    this.finalizadaPorId,
    this.finalizadaPorNombre,
    this.fechaIniciarTarea,
    this.fechaFinalizarTarea,
    this.reasignadaAutomaticamente = false,
    this.necesidadPrevistaId,
    this.reprogramada = false,
    this.reprogramadaEn,
    this.reprogramadaMotivo,
    this.reprogramadaPorTareaId,
  });

  /// ✅ Helpers para UI (si quieres mostrar horas)
  double get duracionHorasDecimal => duracionMinutos / 60.0;
  int get duracionHorasEnteras => (duracionMinutos / 60).floor();
  int get duracionMinRestantes => duracionMinutos % 60;

  String get duracionBonita {
    final h = duracionHorasEnteras;
    final m = duracionMinRestantes;
    if (h <= 0) return '$m min';
    if (m == 0) return '$h h';
    return '$h h $m min';
  }

  factory TareaModel.fromJson(Map<String, dynamic> json) {
    // --- Fechas en local para evitar desajustes visuales ---
    final fechaInicioRaw = DateTime.parse(json['fechaInicio']);
    final fechaFinRaw = DateTime.parse(json['fechaFin']);
    final fechaInicio = fechaInicioRaw.toLocal();
    final fechaFin = fechaFinRaw.toLocal();

    // --- Operarios: soportar formato plano y anidado ---
    List<String> opIds = [];
    List<String> opNombres = [];
    List<String> opCargos = [];

    if (json['operariosIds'] != null) {
      opIds = (json['operariosIds'] as List? ?? [])
          .map((e) => e.toString())
          .toList();

      opNombres = (json['operariosNombres'] as List? ?? [])
          .map((e) => e.toString())
          .toList();
      opCargos = (json['operariosCargos'] as List? ?? [])
          .map((e) => e.toString())
          .toList();
    } else if (json['operarios'] != null) {
      final ops = (json['operarios'] as List? ?? []);
      opIds = ops.map((e) => e['id'].toString()).toList();
      opNombres = ops
          .map((e) => (e['usuario']?['nombre'] ?? '').toString())
          .toList();
      opCargos = ops
          .map(
            (e) => _formatOperarioFunciones(
              (e['funciones'] as List? ?? const [])
                  .map((item) => item.toString())
                  .toList(),
            ),
          )
          .toList();
    }

    // --- Necesidades/plazas vinculadas (distintivo de horario especial) ---
    final necesidadesJson = (json['necesidades'] as List?) ?? const [];
    final necesidadesEtiquetas = necesidadesJson
        .whereType<Map>()
        .map((n) => (n['etiqueta'] ?? '').toString())
        .where((e) => e.isNotEmpty)
        .toList();
    final tieneHorarioEspecial = necesidadesJson.whereType<Map>().any(
      (n) => n['horarioEspecial'] == true,
    );
    // Distintivo visual: la tarea viene de una plaza que trabaja festivos
    // (puede caer en un día festivo con su propio horario).
    final tieneTrabajaFestivos = necesidadesJson.whereType<Map>().any(
      (n) => n['trabajaFestivos'] == true,
    );

    // --- Supervisor nombre: plano o anidado ---
    String? supervisorNombre;
    if (json['supervisorNombre'] != null) {
      supervisorNombre = json['supervisorNombre'] as String?;
    } else if (json['supervisor'] != null) {
      final sup = json['supervisor'];
      supervisorNombre = sup['usuario']?['nombre']?.toString();
    }

    // --- Ubicación / elemento: nombre plano o anidado ---
    final ubicacionId =
        int.tryParse(json['ubicacionId']?.toString() ?? '') ?? 0;
    String? ubicacionNombre;
    if (json['ubicacionNombre'] != null) {
      ubicacionNombre = json['ubicacionNombre'] as String?;
    } else if (json['ubicacion'] != null) {
      ubicacionNombre = json['ubicacion']?['nombre']?.toString();
    }

    final elementoId = int.tryParse(json['elementoId']?.toString() ?? '') ?? 0;
    String? elementoNombre;
    if (json['elementoNombre'] != null) {
      elementoNombre = json['elementoNombre'] as String?;
    } else if (json['elemento'] != null) {
      elementoNombre = _elementoRutaDesdeJson(json['elemento']);
    }

    final prioridad = int.tryParse(json['prioridad']?.toString() ?? '') ?? 2;

    // --- Nuevos campos de planificación / insumo principal ---
    String? insumoPrincipalNombre;
    if (json['insumoPrincipalNombre'] != null) {
      insumoPrincipalNombre = json['insumoPrincipalNombre'] as String?;
    } else if (json['insumoPrincipal'] != null) {
      insumoPrincipalNombre = json['insumoPrincipal']?['nombre']?.toString();
    }

    final tiempoEstimadoHoras = json['tiempoEstimadoHoras'] != null
        ? num.tryParse(json['tiempoEstimadoHoras'].toString())
        : null;

    final consumoPrincipalPorUnidad = json['consumoPrincipalPorUnidad'] != null
        ? num.tryParse(json['consumoPrincipalPorUnidad'].toString())
        : null;

    final consumoTotalEstimado = json['consumoTotalEstimado'] != null
        ? num.tryParse(json['consumoTotalEstimado'].toString())
        : null;

    int durMin = 0;
    if (json['duracionMinutos'] != null) {
      durMin = int.tryParse(json['duracionMinutos'].toString()) ?? 0;
    } else if (json['duracionHoras'] != null) {
      final h = int.tryParse(json['duracionHoras'].toString()) ?? 0;
      durMin = h * 60;
    }

    // ✅ supervisorId como STRING (cédula)
    final supervisorId = json['supervisorId']?.toString();

    final herramientasAsignadas = (json['herramientasAsignadas'] as List? ?? [])
        .map((e) => HerramientaAsignada.fromJson(e as Map<String, dynamic>))
        .toList();

    final maquinariasAsignadas = (json['maquinariasAsignadas'] as List? ?? [])
        .map((e) => MaquinariaAsignada.fromJson(e as Map<String, dynamic>))
        .toList();

    final insumosProg = (json['insumosProgramados'] as List? ?? const [])
        .map(
          (e) => InsumoProgramado.fromJson((e as Map).cast<String, dynamic>()),
        )
        .toList();

    final insumoPrincipalUnidad = json['insumoPrincipalUnidad']?.toString();
    final categoriaId = int.tryParse('${json['categoriaId'] ?? ''}');
    final categoriaNombre = json['categoriaNombre']?.toString();
    final categoriaColorHex = json['categoriaColorHex']?.toString();
    final categoriaIcono = json['categoriaIcono']?.toString();
    DateTime? fechaLocal(dynamic v) =>
        v == null ? null : DateTime.tryParse(v.toString())?.toLocal();
    final ordenEnCategoria = int.tryParse('${json['ordenEnCategoria'] ?? ''}');
    final reasignadaAutomaticamente = json['reasignadaAutomaticamente'] == true;
    final necesidadPrevistaId = int.tryParse(
      '${json['necesidadPrevistaId'] ?? ''}',
    );
    final reprogramada = json['reprogramada'] == true;
    final reprogramadaEn = json['reprogramadaEn'] != null
        ? DateTime.tryParse(json['reprogramadaEn'].toString())?.toLocal()
        : null;
    final reprogramadaMotivo = json['reprogramadaMotivo']?.toString();
    final reprogramadaPorTareaId = json['reprogramadaPorTareaId'] != null
        ? int.tryParse(json['reprogramadaPorTareaId'].toString())
        : null;

    return TareaModel(
      id: int.tryParse(json['id']?.toString() ?? '') ?? 0,
      descripcion: (json['descripcion'] ?? '').toString(),
      fechaInicio: fechaInicio,
      fechaFin: fechaFin,
      duracionMinutos: durMin,
      estado: json['estado']?.toString(),
      evidencias: extractEvidenceUrls(json['evidencias']),
      insumosUsados: json['insumosUsados'] != null
          ? (json['insumosUsados'] as List)
                .map((i) => InsumoUsadoItem.fromJson(i))
                .toList()
          : const [],
      observaciones: json['observaciones']?.toString(),
      observacionesRechazo: json['observacionesRechazo']?.toString(),
      tipo: json['tipo']?.toString(),
      frecuencia: json['frecuencia']?.toString(),
      definicionId: json['definicionId'] is int
          ? json['definicionId'] as int
          : int.tryParse(json['definicionId']?.toString() ?? ''),
      diaSemanaProgramado: json['diaSemanaProgramado']?.toString(),
      conjuntoId: json['conjuntoId']?.toString(),
      conjuntoNombre: json['conjuntoNombre']?.toString(),
      supervisorId: supervisorId,
      ubicacionId: ubicacionId,
      elementoId: elementoId,
      operariosIds: opIds,
      operariosNombres: opNombres,
      operariosCargos: opCargos,
      necesidadesEtiquetas: necesidadesEtiquetas,
      tieneHorarioEspecial: tieneHorarioEspecial,
      tieneTrabajaFestivos: tieneTrabajaFestivos,
      prioridad: prioridad,
      zonaCronograma: json['zonaCronograma'] is Map
          ? ZonaCronogramaModel.fromJson(
              Map<String, dynamic>.from(json['zonaCronograma'] as Map),
            )
          : null,
      ocurrenciaPlanId: json['ocurrenciaPlanId']?.toString(),
      grupoPlanId: json['grupoPlanId']?.toString(),
      bloqueIndex: int.tryParse(json['bloqueIndex']?.toString() ?? ''),
      bloquesTotales: int.tryParse(json['bloquesTotales']?.toString() ?? ''),
      supervisorNombre: supervisorNombre,
      ubicacionNombre: ubicacionNombre,
      elementoNombre: elementoNombre,
      maquinariaPlan: (json['maquinariaPlanJson'] as List?)
          ?.whereType<Map>()
          .map((e) => MaquinariaPlanItem.fromJson(Map<String, dynamic>.from(e)))
          .toList(),
      recursosPlan: (json['recursosPlan'] as List? ?? const [])
          .whereType<Map>()
          .map((e) => RecursoPlanTarea.fromJson(Map<String, dynamic>.from(e)))
          .toList(),
      tiempoEstimadoHoras: tiempoEstimadoHoras,
      insumoPrincipalNombre: insumoPrincipalNombre,
      consumoPrincipalPorUnidad: consumoPrincipalPorUnidad,
      consumoTotalEstimado: consumoTotalEstimado,
      borrador:
          (json['borrador'] as bool?) ?? (json['esBorrador'] as bool?) ?? false,
      herramientasAsignadas: herramientasAsignadas,
      maquinariasAsignadas: maquinariasAsignadas,
      insumosProgramados: insumosProg,
      insumoPrincipalUnidad: insumoPrincipalUnidad,
      categoriaId: categoriaId,
      categoriaNombre: categoriaNombre,
      categoriaColorHex: categoriaColorHex,
      categoriaIcono: categoriaIcono,
      ordenEnCategoria: ordenEnCategoria,
      requiereTomaParametros: json['requiereTomaParametros'] == true,
      piscinasToma: (json['piscinasToma'] as List? ?? const [])
          .whereType<Map>()
          .map((e) => PiscinaDeTarea.fromJson(e.cast<String, dynamic>()))
          .toList(),
      tomasRegistradas: (json['tomasRegistradas'] as List? ?? const [])
          .map((e) => e is num ? e.toInt() : int.tryParse('$e'))
          .whereType<int>()
          .toList(),
      finalizadaPorId: json['finalizadaPorId']?.toString(),
      finalizadaPorNombre: json['finalizadaPorNombre']?.toString(),
      fechaIniciarTarea: fechaLocal(json['fechaIniciarTarea']),
      fechaFinalizarTarea: fechaLocal(json['fechaFinalizarTarea']),
      reasignadaAutomaticamente: reasignadaAutomaticamente,
      necesidadPrevistaId: necesidadPrevistaId,
      reprogramada: reprogramada,
      reprogramadaEn: reprogramadaEn,
      reprogramadaMotivo: reprogramadaMotivo,
      reprogramadaPorTareaId: reprogramadaPorTareaId,
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'descripcion': descripcion,
    'fechaInicio': fechaInicio.toIso8601String(),
    'fechaFin': fechaFin.toIso8601String(),
    'duracionMinutos': duracionMinutos,
    'estado': estado,
    'evidencias': evidencias,
    'insumosUsados': (insumosUsados ?? []).map((e) => e.toJson()).toList(),
    'observaciones': observaciones,
    'observacionesRechazo': observacionesRechazo,
    'tipo': tipo,
    'frecuencia': frecuencia,
    'definicionId': definicionId,
    'diaSemanaProgramado': diaSemanaProgramado,
    'conjuntoId': conjuntoId,
    'conjuntoNombre': conjuntoNombre,
    'supervisorId': supervisorId, // ✅ string
    'ubicacionId': ubicacionId,
    'elementoId': elementoId,
    'operariosIds': operariosIds, // ✅ List<String>
    'prioridad': prioridad,
    'zonaCronograma': zonaCronograma?.toJson(),
    'ocurrenciaPlanId': ocurrenciaPlanId,
    'grupoPlanId': grupoPlanId,
    'bloqueIndex': bloqueIndex,
    'bloquesTotales': bloquesTotales,
    'operariosNombres': operariosNombres,
    'operariosCargos': operariosCargos,
    'necesidadesEtiquetas': necesidadesEtiquetas,
    'tieneHorarioEspecial': tieneHorarioEspecial,
    'tieneTrabajaFestivos': tieneTrabajaFestivos,
    'supervisorNombre': supervisorNombre,
    'ubicacionNombre': ubicacionNombre,
    'elementoNombre': elementoNombre,
    'tiempoEstimadoHoras': tiempoEstimadoHoras,
    'insumoPrincipalNombre': insumoPrincipalNombre,
    'consumoPrincipalPorUnidad': consumoPrincipalPorUnidad,
    'consumoTotalEstimado': consumoTotalEstimado,
    'herramientasAsignadas': herramientasAsignadas
        .map((e) => e.toJson())
        .toList(),
    'maquinariasAsignadas': maquinariasAsignadas
        .map((e) => e.toJson())
        .toList(),
    'insumosProgramados': insumosProgramados.map((e) => e.toJson()).toList(),
    'insumoPrincipalUnidad': insumoPrincipalUnidad,
    'categoriaId': categoriaId,
    'categoriaNombre': categoriaNombre,
    'categoriaColorHex': categoriaColorHex,
    'categoriaIcono': categoriaIcono,
    'ordenEnCategoria': ordenEnCategoria,
    'requiereTomaParametros': requiereTomaParametros,
    'piscinasToma': piscinasToma.map((p) => p.toJson()).toList(),
    'tomasRegistradas': tomasRegistradas,
    'finalizadaPorId': finalizadaPorId,
    'finalizadaPorNombre': finalizadaPorNombre,
    'fechaIniciarTarea': fechaIniciarTarea?.toIso8601String(),
    'fechaFinalizarTarea': fechaFinalizarTarea?.toIso8601String(),
    'reasignadaAutomaticamente': reasignadaAutomaticamente,
    'necesidadPrevistaId': necesidadPrevistaId,
    'reprogramada': reprogramada,
    'reprogramadaEn': reprogramadaEn?.toIso8601String(),
    'reprogramadaMotivo': reprogramadaMotivo,
    'reprogramadaPorTareaId': reprogramadaPorTareaId,
  };

  TareaModel copyWith({
    int? id,
    String? descripcion,
    DateTime? fechaInicio,
    DateTime? fechaFin,
    int? duracionMinutos,
    String? estado,
    bool? borrador,
    int? prioridad,
    ZonaCronogramaModel? zonaCronograma,
    String? ocurrenciaPlanId,
    String? grupoPlanId,
    int? bloqueIndex,
    int? bloquesTotales,
    String? tipo,
    String? frecuencia,
    int? definicionId,
    String? diaSemanaProgramado,
    String? conjuntoId,
    String? conjuntoNombre,

    // ✅ supervisorId string
    String? supervisorId,

    int? ubicacionId,
    int? elementoId,

    // ✅ operariosIds strings
    List<String>? operariosIds,

    List<String>? operariosNombres,
    List<String>? operariosCargos,
    List<String>? necesidadesEtiquetas,
    bool? tieneHorarioEspecial,
    bool? tieneTrabajaFestivos,
    String? supervisorNombre,
    String? ubicacionNombre,
    String? elementoNombre,
    List<MaquinariaPlanItem>? maquinariaPlan,
    List<RecursoPlanTarea>? recursosPlan,
    num? tiempoEstimadoHoras,
    String? insumoPrincipalNombre,
    num? consumoPrincipalPorUnidad,
    num? consumoTotalEstimado,
    List<String>? evidencias,
    List<InsumoUsadoItem>? insumosUsados,
    String? observaciones,
    String? observacionesRechazo,
    List<HerramientaAsignada>? herramientasAsignadas,
    List<MaquinariaAsignada>? maquinariasAsignadas,
    List<InsumoProgramado>? insumosProgramados,
    String? insumoPrincipalUnidad,
    int? categoriaId,
    String? categoriaNombre,
    String? categoriaColorHex,
    String? categoriaIcono,
    int? ordenEnCategoria,
    bool? requiereTomaParametros,
    List<PiscinaDeTarea>? piscinasToma,
    List<int>? tomasRegistradas,
    String? finalizadaPorId,
    String? finalizadaPorNombre,
    DateTime? fechaIniciarTarea,
    DateTime? fechaFinalizarTarea,
    bool? reasignadaAutomaticamente,
    int? necesidadPrevistaId,
    bool? reprogramada,
    DateTime? reprogramadaEn,
    String? reprogramadaMotivo,
    int? reprogramadaPorTareaId,
  }) {
    return TareaModel(
      id: id ?? this.id,
      descripcion: descripcion ?? this.descripcion,
      fechaInicio: fechaInicio ?? this.fechaInicio,
      fechaFin: fechaFin ?? this.fechaFin,
      duracionMinutos: duracionMinutos ?? this.duracionMinutos,
      estado: estado ?? this.estado,
      borrador: borrador ?? this.borrador,
      prioridad: prioridad ?? this.prioridad,
      zonaCronograma: zonaCronograma ?? this.zonaCronograma,
      ocurrenciaPlanId: ocurrenciaPlanId ?? this.ocurrenciaPlanId,
      grupoPlanId: grupoPlanId ?? this.grupoPlanId,
      bloqueIndex: bloqueIndex ?? this.bloqueIndex,
      bloquesTotales: bloquesTotales ?? this.bloquesTotales,
      tipo: tipo ?? this.tipo,
      frecuencia: frecuencia ?? this.frecuencia,
      definicionId: definicionId ?? this.definicionId,
      diaSemanaProgramado: diaSemanaProgramado ?? this.diaSemanaProgramado,
      conjuntoId: conjuntoId ?? this.conjuntoId,
      conjuntoNombre: conjuntoNombre ?? this.conjuntoNombre,
      supervisorId: supervisorId ?? this.supervisorId,
      ubicacionId: ubicacionId ?? this.ubicacionId,
      elementoId: elementoId ?? this.elementoId,
      operariosIds: operariosIds ?? this.operariosIds,
      operariosNombres: operariosNombres ?? this.operariosNombres,
      operariosCargos: operariosCargos ?? this.operariosCargos,
      necesidadesEtiquetas: necesidadesEtiquetas ?? this.necesidadesEtiquetas,
      tieneHorarioEspecial: tieneHorarioEspecial ?? this.tieneHorarioEspecial,
      tieneTrabajaFestivos: tieneTrabajaFestivos ?? this.tieneTrabajaFestivos,
      supervisorNombre: supervisorNombre ?? this.supervisorNombre,
      ubicacionNombre: ubicacionNombre ?? this.ubicacionNombre,
      elementoNombre: elementoNombre ?? this.elementoNombre,
      maquinariaPlan: maquinariaPlan ?? this.maquinariaPlan,
      recursosPlan: recursosPlan ?? this.recursosPlan,
      tiempoEstimadoHoras: tiempoEstimadoHoras ?? this.tiempoEstimadoHoras,
      insumoPrincipalNombre:
          insumoPrincipalNombre ?? this.insumoPrincipalNombre,
      consumoPrincipalPorUnidad:
          consumoPrincipalPorUnidad ?? this.consumoPrincipalPorUnidad,
      consumoTotalEstimado: consumoTotalEstimado ?? this.consumoTotalEstimado,
      evidencias: evidencias ?? this.evidencias,
      insumosUsados: insumosUsados ?? this.insumosUsados,
      observaciones: observaciones ?? this.observaciones,
      observacionesRechazo: observacionesRechazo ?? this.observacionesRechazo,
      herramientasAsignadas:
          herramientasAsignadas ?? this.herramientasAsignadas,
      maquinariasAsignadas: maquinariasAsignadas ?? this.maquinariasAsignadas,
      insumosProgramados: insumosProgramados ?? this.insumosProgramados,
      insumoPrincipalUnidad:
          insumoPrincipalUnidad ?? this.insumoPrincipalUnidad,
      categoriaId: categoriaId ?? this.categoriaId,
      categoriaNombre: categoriaNombre ?? this.categoriaNombre,
      categoriaColorHex: categoriaColorHex ?? this.categoriaColorHex,
      categoriaIcono: categoriaIcono ?? this.categoriaIcono,
      ordenEnCategoria: ordenEnCategoria ?? this.ordenEnCategoria,
      requiereTomaParametros:
          requiereTomaParametros ?? this.requiereTomaParametros,
      piscinasToma: piscinasToma ?? this.piscinasToma,
      tomasRegistradas: tomasRegistradas ?? this.tomasRegistradas,
      finalizadaPorId: finalizadaPorId ?? this.finalizadaPorId,
      finalizadaPorNombre: finalizadaPorNombre ?? this.finalizadaPorNombre,
      fechaIniciarTarea: fechaIniciarTarea ?? this.fechaIniciarTarea,
      fechaFinalizarTarea: fechaFinalizarTarea ?? this.fechaFinalizarTarea,
      reasignadaAutomaticamente:
          reasignadaAutomaticamente ?? this.reasignadaAutomaticamente,
      necesidadPrevistaId: necesidadPrevistaId ?? this.necesidadPrevistaId,
      reprogramada: reprogramada ?? this.reprogramada,
      reprogramadaEn: reprogramadaEn ?? this.reprogramadaEn,
      reprogramadaMotivo: reprogramadaMotivo ?? this.reprogramadaMotivo,
      reprogramadaPorTareaId:
          reprogramadaPorTareaId ?? this.reprogramadaPorTareaId,
    );
  }
}

String _formatOperarioFunciones(List<String> funciones) {
  final labels = funciones
      .map((item) => item.trim().toUpperCase())
      .where((item) => item.isNotEmpty)
      .map((item) {
        switch (item) {
          case 'TODERO':
            return 'Todero';
          case 'ASEO':
            return 'Servicios generales';
          case 'SALVAVIDAS':
            return 'Salvavidas';
          default:
            final lower = item.toLowerCase();
            return lower.isEmpty
                ? ''
                : '${lower[0].toUpperCase()}${lower.substring(1)}';
        }
      })
      .where((item) => item.isNotEmpty)
      .toSet()
      .toList();
  return labels.join(' / ');
}

String? _elementoRutaDesdeJson(dynamic raw) {
  if (raw is! Map) return null;
  final names = <String>[];
  Map? current = raw;
  while (current != null) {
    final nombre = current['nombre']?.toString();
    if (nombre != null && nombre.trim().isNotEmpty) {
      names.insert(0, nombre.trim());
    }
    final padre = current['padre'];
    current = padre is Map ? padre : null;
  }
  if (names.isEmpty) return null;
  return names.join(' > ');
}
