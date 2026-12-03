import 'package:intl/intl.dart';

Map<String, dynamic>? _primerConjunto(Map<String, dynamic> json) {
  final conjuntos = (json['operario']?['conjuntos'] as List?) ?? const [];
  for (final c in conjuntos) {
    if (c is Map && (c['nombre']?.toString().trim().isNotEmpty ?? false)) {
      return c.cast<String, dynamic>();
    }
  }
  return null;
}

class Usuario {
  final String cedula;
  final String nombre;
  final String correo;
  final String rol;
  final BigInt telefono;
  final DateTime fechaNacimiento;
  final String? direccion;
  final String? estadoCivil;
  final int? numeroHijos;
  final bool? padresVivos;
  final String? tipoSangre;
  final String? eps;
  final String? fondoPensiones;
  final String? arl;
  final String? cajaCompensacion;
  final String? tallaCamisa;
  final String? tallaPantalon;
  final String? tallaCalzado;
  final String? tipoContrato;
  final String? contactoEmergenciaNombre;
  final String? contactoEmergenciaParentesco;
  final String? contactoEmergenciaTelefono;
  final String? jornadaLaboral;
  final List<String>? tipoFunciones;
  final bool activo;
  final String? patronJornada;
  final String? conjuntoNombre;
  final String? conjuntoNit;
  final List<DisponibilidadOperarioPeriodo> disponibilidadPeriodos;

  /// Cursos, examen, fechas y observaciones del operario (null si la
  /// respuesta no los trae o no es operario).
  final DatosOperario? datosOperario;

  Usuario({
    required this.cedula,
    required this.nombre,
    required this.correo,
    required this.rol,
    required this.telefono,
    required this.fechaNacimiento,
    this.direccion,
    this.estadoCivil,
    this.numeroHijos,
    this.padresVivos,
    this.tipoSangre,
    this.eps,
    this.fondoPensiones,
    this.arl,
    this.cajaCompensacion,
    this.tallaCamisa,
    this.tallaPantalon,
    this.tallaCalzado,
    this.tipoContrato,
    this.contactoEmergenciaNombre,
    this.contactoEmergenciaParentesco,
    this.contactoEmergenciaTelefono,
    this.jornadaLaboral,
    this.tipoFunciones,
    this.activo = true,
    this.patronJornada,
    this.conjuntoNombre,
    this.conjuntoNit,
    this.disponibilidadPeriodos = const [],
    this.datosOperario,
  });

  factory Usuario.fromJson(Map<String, dynamic> json) {
    return Usuario(
      // el backend devuelve `id`, que es la cédula
      cedula: json['id']?.toString() ?? json['cedula']?.toString() ?? '',
      nombre: json['nombre'],
      correo: json['correo'],
      rol: json['rol'],
      telefono: BigInt.parse(json['telefono'].toString()),
      fechaNacimiento: DateTime.parse(json['fechaNacimiento']),
      direccion: json['direccion'],
      estadoCivil: json['estadoCivil'],
      numeroHijos: json['numeroHijos'],
      padresVivos: json['padresVivos'],
      tipoSangre: json['tipoSangre'],
      eps: json['eps'],
      fondoPensiones: json['fondoPensiones'],
      arl: json['arl'],
      cajaCompensacion: json['cajaCompensacion'],
      tallaCamisa: json['tallaCamisa'],
      tallaPantalon: json['tallaPantalon'],
      tallaCalzado: json['tallaCalzado'],
      tipoContrato: json['tipoContrato'],
      contactoEmergenciaNombre: json['contactoEmergenciaNombre'],
      contactoEmergenciaParentesco: json['contactoEmergenciaParentesco'],
      contactoEmergenciaTelefono: json['contactoEmergenciaTelefono'],
      jornadaLaboral: json['jornadaLaboral'],
      // El backend expone las funciones del operario anidadas bajo
      // `operario.funciones` (usuarioPublicSelect / obtenerConjunto en
      // GerenteServices.ts); se conserva `tipoFunciones` plano como
      // compatibilidad con otras respuestas que ya lo envían así.
      tipoFunciones:
          ((json['operario']?['funciones'] ?? json['tipoFunciones'])
                  as List<dynamic>?)
              ?.map((e) => e.toString())
              .toList(),
      activo: json['activo'] ?? true,
      patronJornada: json['patronJornada'],
      conjuntoNombre: _primerConjunto(json)?['nombre']?.toString(),
      conjuntoNit: _primerConjunto(json)?['nit']?.toString(),
      datosOperario: DatosOperario.deJson(json['operario']),
      disponibilidadPeriodos:
          ((json['operario']?['disponibilidadPeriodos'] as List?) ??
                  (json['disponibilidadPeriodos'] as List?) ??
                  const [])
              .whereType<Map>()
              .map(
                (e) => DisponibilidadOperarioPeriodo.fromJson(
                  e.cast<String, dynamic>(),
                ),
              )
              .toList(),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': cedula, // 👈 así lo espera el DTO (id = cédula)
      'nombre': nombre,
      'correo': correo,
      'rol': rol,
      'telefono': telefono.toString(),
      'fechaNacimiento': DateFormat('yyyy-MM-dd').format(fechaNacimiento),
      'direccion': direccion,
      'estadoCivil': estadoCivil,
      'numeroHijos': numeroHijos,
      'padresVivos': padresVivos,
      'tipoSangre': tipoSangre,
      'eps': eps,
      'fondoPensiones': fondoPensiones,
      'arl': arl,
      'cajaCompensacion': cajaCompensacion,
      'tallaCamisa': tallaCamisa,
      'tallaPantalon': tallaPantalon,
      'tallaCalzado': tallaCalzado,
      'tipoContrato': tipoContrato,
      'contactoEmergenciaNombre': contactoEmergenciaNombre,
      'contactoEmergenciaParentesco': contactoEmergenciaParentesco,
      'contactoEmergenciaTelefono': contactoEmergenciaTelefono,
      'jornadaLaboral': jornadaLaboral,
      'activo': activo,
      'patronJornada': patronJornada,
      'disponibilidadPeriodos': disponibilidadPeriodos
          .map((e) => e.toJson())
          .toList(),
      if (tipoFunciones != null && tipoFunciones!.isNotEmpty)
        'tipoFunciones': tipoFunciones,
    };
  }
}

/// Lo que el formulario de edición del operario puede cambiar además de las
/// funciones (`PATCH /gerente/operarios/:id`). Los soportes de los cursos
/// viven en el expediente laboral.
class DatosOperario {
  const DatosOperario({
    required this.cursoSalvamentoAcuatico,
    required this.cursoAlturas,
    required this.examenIngreso,
    this.fechaIngreso,
    this.fechaSalida,
    this.observaciones,
  });

  final bool cursoSalvamentoAcuatico;
  final bool cursoAlturas;
  final bool examenIngreso;
  final DateTime? fechaIngreso;
  final DateTime? fechaSalida;
  final String? observaciones;

  /// Solo si la respuesta trae los interruptores (no todas los traen).
  static DatosOperario? deJson(Object? valor) {
    if (valor is! Map || !valor.containsKey('cursoSalvamentoAcuatico')) {
      return null;
    }
    DateTime? fecha(Object? v) {
      final t = v?.toString() ?? '';
      if (t.length < 10) return null;
      return DateTime.tryParse(t.substring(0, 10));
    }

    final obs = valor['observaciones']?.toString().trim();
    return DatosOperario(
      cursoSalvamentoAcuatico: valor['cursoSalvamentoAcuatico'] == true,
      cursoAlturas: valor['cursoAlturas'] == true,
      examenIngreso: valor['examenIngreso'] == true,
      fechaIngreso: fecha(valor['fechaIngreso']),
      fechaSalida: fecha(valor['fechaSalida']),
      observaciones: (obs == null || obs.isEmpty) ? null : obs,
    );
  }
}

class DisponibilidadOperarioPeriodo {
  final int? id;
  final DateTime fechaInicio;
  final DateTime? fechaFin;
  final bool trabajaDomingo;
  final String? diaDescanso;
  final String? observaciones;

  const DisponibilidadOperarioPeriodo({
    this.id,
    required this.fechaInicio,
    this.fechaFin,
    this.trabajaDomingo = false,
    this.diaDescanso,
    this.observaciones,
  });

  factory DisponibilidadOperarioPeriodo.fromJson(Map<String, dynamic> json) {
    return DisponibilidadOperarioPeriodo(
      id: json['id'] is num
          ? (json['id'] as num).toInt()
          : int.tryParse('${json['id']}'),
      fechaInicio: DateTime.parse(json['fechaInicio'].toString()),
      fechaFin: json['fechaFin'] == null
          ? null
          : DateTime.tryParse(json['fechaFin'].toString()),
      trabajaDomingo: json['trabajaDomingo'] == true,
      diaDescanso: json['diaDescanso']?.toString(),
      observaciones: json['observaciones']?.toString(),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      if (id != null) 'id': id,
      'fechaInicio': fechaInicio.toIso8601String(),
      'fechaFin': fechaFin?.toIso8601String(),
      'trabajaDomingo': trabajaDomingo,
      'diaDescanso': diaDescanso,
      'observaciones': observaciones,
    };
  }
}
