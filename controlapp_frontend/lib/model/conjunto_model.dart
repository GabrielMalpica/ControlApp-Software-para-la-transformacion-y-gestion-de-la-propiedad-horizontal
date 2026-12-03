import 'usuario_model.dart';
import 'necesidad_operario_model.dart';

class HorarioConjunto {
  final String dia;
  final String horaApertura;
  final String horaCierre;
  final String? descansoInicio;
  final String? descansoFin;

  HorarioConjunto({
    required this.dia,
    required this.horaApertura,
    required this.horaCierre,
    this.descansoInicio,
    this.descansoFin,
  });

  factory HorarioConjunto.fromJson(Map<String, dynamic> json) {
    return HorarioConjunto(
      dia: json['dia'] as String,
      horaApertura: json['horaApertura'] as String,
      horaCierre: json['horaCierre'] as String,
      descansoInicio: json['descansoInicio'] as String?,
      descansoFin: json['descansoFin'] as String?,
    );
  }

  /// Mismo shape que espera HorarioDTO en el backend (Conjunto.ts y, por
  /// extensión, ConjuntoNecesidad.ts). Se usa tanto para el horario general
  /// del conjunto como para el horario especial de una necesidad/plaza.
  Map<String, dynamic> toJson() {
    final map = <String, dynamic>{
      'dia': dia,
      'horaApertura': horaApertura,
      'horaCierre': horaCierre,
    };
    if (descansoInicio != null) map['descansoInicio'] = descansoInicio;
    if (descansoFin != null) map['descansoFin'] = descansoFin;
    return map;
  }
}

class Elemento {
  final int id;
  final String nombre;
  final int? padreId;
  final List<Elemento> hijos;

  Elemento({
    required this.id,
    required this.nombre,
    this.padreId,
    this.hijos = const [],
  });

  bool get esHoja => hijos.isEmpty;

  List<Elemento> hojas({List<String> parentPath = const []}) {
    final path = [...parentPath, nombre];
    if (hijos.isEmpty) {
      return [
        Elemento(
          id: id,
          nombre: path.join(' > '),
          padreId: padreId,
          hijos: const [],
        ),
      ];
    }

    return hijos.expand((child) => child.hojas(parentPath: path)).toList();
  }

  factory Elemento.fromJson(Map<String, dynamic> json) {
    final hijosJson = (json['hijos'] as List?) ?? const [];
    return Elemento(
      id: json['id'] as int,
      nombre: json['nombre'] as String,
      padreId: json['padreId'] as int?,
      hijos: hijosJson
          .map((e) => Elemento.fromJson(e as Map<String, dynamic>))
          .toList(),
    );
  }
}

class UbicacionConElementos {
  final int id;
  final String nombre;
  final List<Elemento> elementos;

  UbicacionConElementos({
    required this.id,
    required this.nombre,
    required this.elementos,
  });

  factory UbicacionConElementos.fromJson(Map<String, dynamic> json) {
    final elemsJson = (json['elementos'] as List?) ?? [];
    return UbicacionConElementos(
      id: json['id'] as int,
      nombre: json['nombre'] as String,
      elementos: elemsJson
          .map((e) => Elemento.fromJson(e as Map<String, dynamic>))
          .toList(),
    );
  }

  List<Elemento> get elementosHoja =>
      elementos.expand((elemento) => elemento.hojas()).toList();
}

class Conjunto {
  final String nit;
  final String nombre;
  final String direccion;
  final String correo;
  final bool activo;
  final double? valorMensual;
  final List<String> tipoServicio;
  final DateTime? fechaInicioContrato;
  final DateTime? fechaFinContrato;
  final List<String> consignasEspeciales;
  final List<String> valorAgregado;

  final String? administradorId;
  final String? administradorNombre;

  final List<Usuario> operarios;
  final List<HorarioConjunto> horarios;
  final List<UbicacionConElementos> ubicaciones;
  final List<NecesidadOperario> necesidades;
  // Ubicación para validar el QR de asistencia (enlace de Google Maps).
  final String? ubicacionMapsUrl;
  final double? latitud;
  final double? longitud;
  final int radioAsistenciaMetros;
  final String? mapaConjuntoNombreArchivo;
  final String? mapaConjuntoMimeType;
  final DateTime? mapaConjuntoActualizadoEn;
  // Sede técnica ("Servicios a particulares"): conjunto interno donde se
  // ejecutan órdenes de servicio de clientes sin conjunto. No es un contrato.
  final bool esSedeTecnica;

  Conjunto({
    required this.nit,
    required this.nombre,
    required this.direccion,
    required this.correo,
    required this.activo,
    required this.tipoServicio,
    required this.consignasEspeciales,
    required this.valorAgregado,
    this.valorMensual,
    this.fechaInicioContrato,
    this.fechaFinContrato,
    this.administradorId,
    this.administradorNombre,
    this.operarios = const [],
    this.horarios = const [],
    this.ubicaciones = const [],
    this.necesidades = const [],
    this.ubicacionMapsUrl,
    this.latitud,
    this.longitud,
    this.radioAsistenciaMetros = 150,
    this.mapaConjuntoNombreArchivo,
    this.mapaConjuntoMimeType,
    this.mapaConjuntoActualizadoEn,
    this.esSedeTecnica = false,
  });

  bool get tieneUbicacion => latitud != null && longitud != null;

  bool get tieneMapaConjunto =>
      (mapaConjuntoMimeType?.trim().isNotEmpty ?? false) &&
      (mapaConjuntoNombreArchivo?.trim().isNotEmpty ?? false);

  factory Conjunto.fromJson(Map<String, dynamic> json) {
    // admin viene como { id, usuario: {...} } si hiciste el include en Prisma
    String? adminId;
    String? adminNombre;

    if (json['administrador'] != null) {
      final admin = json['administrador'] as Map<String, dynamic>;
      adminId = admin['id'] as String?;
      final userJson = admin['usuario'] as Map<String, dynamic>?;
      if (userJson != null) {
        adminNombre = userJson['nombre'] as String?;
      }
    }

    final operariosJson = (json['operarios'] as List?) ?? [];
    final horariosJson = (json['horarios'] as List?) ?? [];
    final ubicacionesJson = (json['ubicaciones'] as List?) ?? [];
    final necesidadesJson = (json['necesidades'] as List?) ?? [];

    return Conjunto(
      nit: json['nit'] as String,
      nombre: json['nombre'] as String,
      direccion: json['direccion'] as String,
      correo: json['correo'] as String,
      activo: json['activo'] as bool? ?? true,
      tipoServicio: (json['tipoServicio'] as List? ?? [])
          .map((e) => e.toString())
          .toList(),
      valorMensual: json['valorMensual'] != null
          ? double.tryParse(json['valorMensual'].toString())
          : null,
      fechaInicioContrato: json['fechaInicioContrato'] != null
          ? DateTime.parse(json['fechaInicioContrato'] as String)
          : null,
      fechaFinContrato: json['fechaFinContrato'] != null
          ? DateTime.parse(json['fechaFinContrato'] as String)
          : null,
      consignasEspeciales: (json['consignasEspeciales'] as List? ?? [])
          .map((e) => e.toString())
          .toList(),
      valorAgregado: (json['valorAgregado'] as List? ?? [])
          .map((e) => e.toString())
          .toList(),
      administradorId: adminId,
      administradorNombre: adminNombre,
      operarios: operariosJson
          .map((o) {
            final uJson =
                (o as Map<String, dynamic>)['usuario'] as Map<String, dynamic>?;
            return uJson != null ? Usuario.fromJson(uJson) : null;
          })
          .whereType<Usuario>()
          .toList(),
      horarios: horariosJson
          .map((h) => HorarioConjunto.fromJson(h as Map<String, dynamic>))
          .toList(),
      ubicaciones: ubicacionesJson
          .map((u) => UbicacionConElementos.fromJson(u as Map<String, dynamic>))
          .toList(),
      necesidades: necesidadesJson
          .map((n) => NecesidadOperario.fromJson(n as Map<String, dynamic>))
          .toList(),
      ubicacionMapsUrl: json['ubicacionMapsUrl'] as String?,
      latitud: json['latitud'] != null
          ? double.tryParse(json['latitud'].toString())
          : null,
      longitud: json['longitud'] != null
          ? double.tryParse(json['longitud'].toString())
          : null,
      radioAsistenciaMetros:
          int.tryParse('${json['radioAsistenciaMetros'] ?? ''}') ?? 150,
      mapaConjuntoNombreArchivo: json['mapaConjuntoNombreArchivo'] as String?,
      mapaConjuntoMimeType: json['mapaConjuntoMimeType'] as String?,
      mapaConjuntoActualizadoEn: json['mapaConjuntoActualizadoEn'] != null
          ? DateTime.parse(json['mapaConjuntoActualizadoEn'] as String)
          : null,
      esSedeTecnica: json['esSedeTecnica'] == true,
    );
  }
}
