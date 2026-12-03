// Modelos del módulo Piscinas (docs/piscinas.md). Los valores decimales
// llegan como texto desde el backend y se conservan así (sin redondeos).
import 'package:flutter_application_1/api/modulos_http.dart';

String? _txt(dynamic v) => v == null ? null : '$v';
int _int(dynamic v) => v is int ? v : int.tryParse('$v') ?? 0;

class PiscinaResumen {
  PiscinaResumen.fromJson(Map<String, dynamic> j)
    : id = _int(j['id']),
      nombre = '${j['nombre'] ?? ''}',
      tipo = '${j['tipo'] ?? ''}',
      conjuntoId = '${j['conjuntoId'] ?? ''}',
      conjuntoNombre = '${j['conjuntoNombre'] ?? ''}',
      estadoOperativo = '${j['estadoOperativo'] ?? ''}',
      activo = j['activo'] != false,
      volumenConfirmado = j['volumenConfirmado'] == true,
      volumenM3 = _txt(j['volumenM3']),
      alertasRojas = _int(j['alertasRojas']),
      alertasAmarillas = _int(j['alertasAmarillas']),
      medicionesPendientes = _int(j['medicionesPendientes']);

  final int id;
  final String nombre;
  final String tipo;
  final String conjuntoId;
  final String conjuntoNombre;
  final String estadoOperativo;
  final bool activo;
  final bool volumenConfirmado;
  final String? volumenM3;
  final int alertasRojas;
  final int alertasAmarillas;
  final int medicionesPendientes;
}

class ZonaPiscina {
  ZonaPiscina({
    required this.nombre,
    this.areaM2,
    required this.profundidadPromedioM,
  });

  ZonaPiscina.fromJson(Map<String, dynamic> j)
    : nombre = '${j['nombre'] ?? ''}',
      areaM2 = _txt(j['areaM2']),
      profundidadPromedioM = '${j['profundidadPromedioM'] ?? ''}';

  String nombre;
  String? areaM2;
  String profundidadPromedioM;

  Map<String, dynamic> toJson() => {
    'nombre': nombre,
    if ((areaM2 ?? '').isNotEmpty) 'areaM2': num.tryParse(areaM2!),
    'profundidadPromedioM': num.tryParse(profundidadPromedioM),
  };
}

class ConfigParametro {
  ConfigParametro.fromJson(Map<String, dynamic> j)
    : parametroId = _int(j['parametroId']),
      codigo = '${j['codigo'] ?? ''}',
      nombre = '${j['nombre'] ?? ''}',
      unidad = '${j['unidad'] ?? ''}',
      frecuenciaHoras = _int(j['frecuenciaHoras']),
      obligatorio = j['obligatorio'] == true,
      activo = j['activo'] != false,
      ultimaLectura = j['ultimaLectura'] == null
          ? null
          : mapa(j['ultimaLectura']);

  final int parametroId;
  final String codigo;
  final String nombre;
  final String unidad;
  int frecuenciaHoras;
  bool obligatorio;
  bool activo;
  final Map<String, dynamic>? ultimaLectura;
}

class SeguridadPiscina {
  SeguridadPiscina.fromJson(Map<String, dynamic> j)
    : nivel = '${j['nivel'] ?? 'SIN_INFORMACION'}',
      motivos = (j['motivos'] as List? ?? const []).map((e) => '$e').toList(),
      bloqueos = (j['bloqueos'] as List? ?? const []).map((e) => '$e').toList();

  final String nivel;
  final List<String> motivos;
  final List<String> bloqueos;
}

class PiscinaFicha {
  PiscinaFicha.fromJson(Map<String, dynamic> j)
    : id = _int(j['id']),
      datos = j,
      nombre = '${j['nombre'] ?? ''}',
      conjuntoId = '${j['conjuntoId'] ?? ''}',
      conjuntoNombre = '${j['conjuntoNombre'] ?? ''}',
      tipo = '${j['tipo'] ?? ''}',
      forma = '${j['forma'] ?? ''}',
      estadoOperativo = '${j['estadoOperativo'] ?? ''}',
      activo = j['activo'] != false,
      version = _int(j['version']),
      zonas = listaMapas(j['zonas']).map(ZonaPiscina.fromJson).toList(),
      configuracion = listaMapas(
        j['configuracion'],
      ).map(ConfigParametro.fromJson).toList(),
      seguridad = j['seguridad'] == null
          ? null
          : SeguridadPiscina.fromJson(mapa(j['seguridad'])),
      operarios = listaMapas(j['operarios']),
      preventivas = listaMapas(j['preventivas']);

  final int id;
  final Map<String, dynamic> datos;
  final String nombre;
  final String conjuntoId;
  final String conjuntoNombre;
  final String tipo;
  final String forma;
  final String estadoOperativo;
  final bool activo;
  final int version;
  final List<ZonaPiscina> zonas;
  final List<ConfigParametro> configuracion;
  final SeguridadPiscina? seguridad;
  final List<Map<String, dynamic>> operarios;
  final List<Map<String, dynamic>> preventivas;

  String? campo(String clave) => _txt(datos[clave]);
}

/// Parámetro a medir en el formulario del trabajador.
class ParametroMedicion {
  ParametroMedicion.fromJson(Map<String, dynamic> j)
    : id = _int(j['id']),
      codigo = '${j['codigo'] ?? ''}',
      nombre = '${j['nombre'] ?? ''}',
      unidad = '${j['unidad'] ?? ''}',
      decimales = _int(j['decimales']),
      obligatorio = j['obligatorio'] == true,
      rango = j['rango'] == null ? null : mapa(j['rango']),
      ultimaLectura = j['ultimaLectura'] == null
          ? null
          : mapa(j['ultimaLectura']);

  final int id;
  final String codigo;
  final String nombre;
  final String unidad;
  final int decimales;
  final bool obligatorio;
  final Map<String, dynamic>? rango;
  final Map<String, dynamic>? ultimaLectura;

  String get rangoTexto {
    if (rango == null) return 'Sin rango configurado';
    final min = rango!['minimo'];
    final max = rango!['maximo'];
    return 'Rango ${min ?? '—'} a ${max ?? '—'} $unidad';
  }
}

/// Estado de un dato medido: medido, no medido o inválido (cero es un valor medido).
enum EstadoDato { medido, noMedido, invalido }

extension EstadoDatoApi on EstadoDato {
  String get api => switch (this) {
    EstadoDato.medido => 'MEDIDO',
    EstadoDato.noMedido => 'NO_MEDIDO',
    EstadoDato.invalido => 'INVALIDO',
  };
}

/// Lectura que el trabajador captura antes de enviar.
class LecturaCaptura {
  LecturaCaptura(this.parametro);

  final ParametroMedicion parametro;
  EstadoDato estado = EstadoDato.medido;
  String valor = '';

  /// Error de validación local (null si está bien).
  String? get error {
    if (estado != EstadoDato.medido) return null;
    final limpio = valor.trim().replaceAll(',', '.');
    if (limpio.isEmpty) return 'Escriba el valor o marque "No medido".';
    final n = num.tryParse(limpio);
    if (n == null) return 'Valor no válido.';
    if (n < 0) return 'No puede ser negativo.';
    return null;
  }

  bool get vacia => estado == EstadoDato.medido && valor.trim().isEmpty;

  Map<String, dynamic> toJson() => {
    'parametroId': parametro.id,
    'estadoDato': estado.api,
    if (estado == EstadoDato.medido)
      'valor': num.parse(valor.trim().replaceAll(',', '.')),
  };
}
