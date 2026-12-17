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
      elementoId = j['elementoId'] == null ? null : _int(j['elementoId']),
      zonaId = j['zonaId'] == null ? null : _int(j['zonaId']),
      lugar = _txt(j['lugar']),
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

  /// Área (o zona) del conjunto donde está la piscina y la zona que la
  /// contiene: una tarea en cualquiera de los dos cubre esta piscina.
  final int? elementoId;
  final int? zonaId;

  /// "Ubicación / zona / área" en el conjunto.
  final String? lugar;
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

/// Profundidad para la ficha: solo lo que se conoce ("1.2 a 1.6 m · promedio
/// 1.4 m"). null si no hay ningún dato, para no mostrar rayas.
String? textoProfundidad({String? minima, String? maxima, String? promedio}) {
  final partes = <String>[
    if (minima != null && maxima != null)
      '$minima a $maxima m'
    else if (minima != null)
      'desde $minima m'
    else if (maxima != null)
      'hasta $maxima m',
    if (promedio != null) 'promedio $promedio m',
  ];
  return partes.isEmpty ? null : partes.join(' · ');
}

/// Unidad que se muestra junto al nombre del parámetro: vacía si repite el
/// nombre (el pH suele configurarse con unidad "pH" y saldría "pH 7.4 pH").
String unidadVisible(Object? nombre, Object? unidad) {
  final u = '${unidad ?? ''}'.trim();
  return u.toLowerCase() == '${nombre ?? ''}'.trim().toLowerCase() ? '' : u;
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

  String get _unidad => unidadVisible(nombre, unidad);

  /// "Cloro libre (mg/L)"; sin repetir la unidad si es el mismo nombre.
  String get titulo => _unidad.isEmpty ? nombre : '$nombre ($_unidad)';

  /// "1,8 mg/L" o "7,4".
  String valorConUnidad(Object? valor) =>
      '${numeroVisible(valor)} $_unidad'.trim();

  String get rangoTexto {
    final min = _num(rango?['minimo']);
    final max = _num(rango?['maximo']);
    final texto = rangoVisible(min, max);
    return min == null && max == null ? texto : '$texto $_unidad'.trim();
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

  /// Por qué no se midió (o por qué fue inválido). En la toma de parámetros
  /// de una tarea es obligatorio.
  String motivo = '';

  /// Error de validación local (null si está bien).
  String? get error => errorCon();

  String? errorCon({bool exigirMotivo = false}) {
    if (estado != EstadoDato.medido) {
      if (exigirMotivo && motivo.trim().length < 3) {
        return 'Escriba por qué no se pudo medir.';
      }
      return null;
    }
    final limpio = valor.trim().replaceAll(',', '.');
    if (limpio.isEmpty) return 'Escriba el valor o marque "No se pudo medir".';
    final n = num.tryParse(limpio);
    if (n == null) return 'Valor no válido.';
    if (n < 0) return 'No puede ser negativo.';
    return null;
  }

  bool get vacia => estado == EstadoDato.medido && valor.trim().isEmpty;

  /// Valor escrito como número (null si no hay o no es válido).
  num? get numero => estado == EstadoDato.medido
      ? num.tryParse(valor.trim().replaceAll(',', '.'))
      : null;

  /// Comparación en vivo contra el rango vigente: true dentro, false fuera,
  /// null si no hay valor o el parámetro no tiene rango. La evaluación
  /// oficial (con la franja de atención) la hace el servidor.
  bool? get dentroDelRango {
    final n = numero;
    final r = parametro.rango;
    if (n == null || r == null) return null;
    final min = num.tryParse('${r['minimo'] ?? ''}');
    final max = num.tryParse('${r['maximo'] ?? ''}');
    if (min == null && max == null) return null;
    if (min != null && n < min) return false;
    if (max != null && n > max) return false;
    return true;
  }

  Map<String, dynamic> toJson() => {
    'parametroId': parametro.id,
    'estadoDato': estado.api,
    if (estado == EstadoDato.medido)
      'valor': num.parse(valor.trim().replaceAll(',', '.')),
    if (estado != EstadoDato.medido && motivo.trim().isNotEmpty)
      'motivo': motivo.trim(),
  };
}

/// Formulario de una piscina para la toma de parámetros de una tarea (lo
/// que devuelve `/piscinas/:id/formulario-medicion` o cada entrada de
/// `/piscinas/tareas/:id/formulario-toma`).
class FormularioPiscinaToma {
  FormularioPiscinaToma({
    required this.piscinaId,
    required this.nombre,
    this.tipo = '',
    this.yaRegistrada = false,
    required this.parametros,
  });

  factory FormularioPiscinaToma.fromJson(Map<String, dynamic> j) {
    final piscina = mapa(j['piscina']);
    return FormularioPiscinaToma(
      piscinaId: _int(piscina['id']),
      nombre: '${piscina['nombre'] ?? ''}',
      tipo: '${piscina['tipo'] ?? ''}',
      yaRegistrada: j['yaRegistrada'] == true,
      parametros: listaMapas(
        j['parametros'],
      ).map(ParametroMedicion.fromJson).toList(),
    );
  }

  final int piscinaId;
  final String nombre;
  final String tipo;
  final bool yaRegistrada;
  final List<ParametroMedicion> parametros;
}

/// Bitácora de operación del día (Res. 234 de 2026, art. 16). Todo es
/// opcional: lo que no aplica se deja vacío. Los químicos usados van como
/// insumos del cierre, no aquí.
class BitacoraOperacion {
  String banistas = '';
  bool? retrolavado;
  String retrolavadoMin = '';
  String horasBomba = '';
  String aguaReposicionM3 = '';
  String presionFiltro = '';
  bool? fondoVisible;
  String averias = '';
  String mantenimientos = '';

  static num? _num(String v) =>
      v.trim().isEmpty ? null : num.tryParse(v.trim().replaceAll(',', '.'));

  bool get vacia =>
      banistas.trim().isEmpty &&
      retrolavado == null &&
      retrolavadoMin.trim().isEmpty &&
      horasBomba.trim().isEmpty &&
      aguaReposicionM3.trim().isEmpty &&
      presionFiltro.trim().isEmpty &&
      fondoVisible == null &&
      averias.trim().isEmpty &&
      mantenimientos.trim().isEmpty;

  /// Primer error de la bitácora (null si está bien).
  String? get error {
    bool malo(String v, {bool entero = false, num? max}) {
      if (v.trim().isEmpty) return false;
      final n = _num(v);
      if (n == null || n < 0) return true;
      if (entero && n != n.roundToDouble()) return true;
      return max != null && n > max;
    }

    if (malo(banistas, entero: true)) {
      return 'Bañistas: escriba un número entero.';
    }
    if (malo(retrolavadoMin, entero: true, max: 600)) {
      return 'Minutos de retrolavado: número entero.';
    }
    if (malo(horasBomba, max: 24)) return 'Horas de bomba: entre 0 y 24.';
    if (malo(aguaReposicionM3)) return 'Agua de reposición: número válido.';
    if (malo(presionFiltro)) return 'Presión del filtro: número válido.';
    return null;
  }

  /// Una línea para la revisión antes de enviar ("22 bañistas · retrolavado
  /// 6 min · bomba 8 h…"); vacía si no se llenó nada.
  String get resumen {
    String limpio(String v) => v.trim().replaceAll(',', '.');
    final partes = <String>[
      if (banistas.trim().isNotEmpty) '${limpio(banistas)} bañistas',
      if (retrolavado == true)
        retrolavadoMin.trim().isEmpty
            ? 'con retrolavado'
            : 'retrolavado ${limpio(retrolavadoMin)} min',
      if (retrolavado == false) 'sin retrolavado',
      if (horasBomba.trim().isNotEmpty) 'bomba ${limpio(horasBomba)} h',
      if (aguaReposicionM3.trim().isNotEmpty)
        '${limpio(aguaReposicionM3)} m³ de agua repuesta',
      if (presionFiltro.trim().isNotEmpty)
        'filtro ${limpio(presionFiltro)} psi',
      if (fondoVisible == true) 'fondo visible',
      if (fondoVisible == false) 'fondo no visible',
      if (averias.trim().isNotEmpty) 'averías: ${averias.trim()}',
      if (mantenimientos.trim().isNotEmpty)
        'mantenimiento: ${mantenimientos.trim()}',
    ];
    return partes.join(' · ');
  }

  Map<String, dynamic> toJson() => {
    if (_num(banistas) != null) 'banistas': _num(banistas)!.toInt(),
    'retrolavado': ?retrolavado,
    if (_num(retrolavadoMin) != null)
      'retrolavadoMin': _num(retrolavadoMin)!.toInt(),
    if (_num(horasBomba) != null) 'horasBomba': _num(horasBomba),
    if (_num(aguaReposicionM3) != null)
      'aguaReposicionM3': _num(aguaReposicionM3),
    if (_num(presionFiltro) != null) 'presionFiltro': _num(presionFiltro),
    'fondoVisible': ?fondoVisible,
    if (averias.trim().isNotEmpty) 'averias': averias.trim(),
    if (mantenimientos.trim().isNotEmpty)
      'mantenimientos': mantenimientos.trim(),
  };
}

/// Lo que se captura de una piscina en la toma de parámetros de una tarea.
class CapturaTomaPiscina {
  CapturaTomaPiscina(this.formulario)
    : lecturas = formulario.parametros.map(LecturaCaptura.new).toList();

  final FormularioPiscinaToma formulario;
  final List<LecturaCaptura> lecturas;
  final BitacoraOperacion bitacora = BitacoraOperacion();
  String observaciones = '';

  /// La piscina aún no tiene parámetros configurados: no bloquea el cierre,
  /// su toma queda pendiente para el gerente.
  bool get sinParametros => lecturas.isEmpty;

  /// Errores de esta piscina (vacío si se puede enviar).
  List<String> get errores {
    final out = <String>[];
    if (sinParametros) return out;
    for (final l in lecturas) {
      final e = l.errorCon(exigirMotivo: true);
      if (e != null) {
        out.add('${formulario.nombre} · ${l.parametro.nombre}: $e');
      }
    }
    final b = bitacora.error;
    if (b != null) out.add('${formulario.nombre} · $b');
    return out;
  }

  Map<String, dynamic> toJson() => {
    'piscinaId': formulario.piscinaId,
    'resultados': lecturas.map((l) => l.toJson()).toList(),
    if (!bitacora.vacia) 'operacion': bitacora.toJson(),
    if (observaciones.trim().isNotEmpty) 'observaciones': observaciones.trim(),
  };
}

/// Errores de todas las piscinas de una toma (vacío si se puede enviar).
List<String> erroresToma(List<CapturaTomaPiscina> capturas) =>
    capturas.expand((c) => c.errores).toList();

/// Campo `tomaParametros` del cierre: las piscinas sin toma registrada y con
/// parámetros configurados. null si no queda ninguna.
List<Map<String, dynamic>>? tomaParaCierre(List<CapturaTomaPiscina> capturas) {
  final lista = capturas
      .where((c) => !c.formulario.yaRegistrada && !c.sinParametros)
      .map((c) => c.toJson())
      .toList();
  return lista.isEmpty ? null : lista;
}

/// Tarea con "Requiere toma de parámetros" que quedó sin su toma: se cerró
/// sin medición o venció sin cerrarse (`GET /piscinas/tomas-pendientes`).
class TomaPendiente {
  TomaPendiente.fromJson(Map<String, dynamic> j)
    : tareaId = _int(j['tareaId']),
      descripcion = '${j['descripcion'] ?? ''}',
      estado = '${j['estado'] ?? ''}',
      motivo = '${j['motivo'] ?? ''}',
      fechaInicio = DateTime.tryParse('${j['fechaInicio'] ?? ''}'),
      fechaFin = DateTime.tryParse('${j['fechaFin'] ?? ''}'),
      fechaCierre = DateTime.tryParse('${j['fechaCierre'] ?? ''}'),
      conjuntoNit = '${mapa(j['conjunto'])['nit'] ?? ''}',
      conjuntoNombre = '${mapa(j['conjunto'])['nombre'] ?? ''}',
      lugar = '${j['lugar'] ?? ''}',
      operarios = [
        for (final o in listaMapas(j['operarios']))
          (id: '${o['id'] ?? ''}', nombre: '${o['nombre'] ?? o['id'] ?? ''}'),
      ],
      piscinasFaltantes = [
        for (final p in listaMapas(j['piscinasFaltantes']))
          (id: _int(p['id']), nombre: '${p['nombre'] ?? ''}'),
      ];

  final int tareaId;
  final String descripcion;
  final String estado;

  /// `CERRADA_SIN_TOMA` o `VENCIDA_SIN_CERRAR`.
  final String motivo;
  final DateTime? fechaInicio;
  final DateTime? fechaFin;
  final DateTime? fechaCierre;
  final String conjuntoNit;
  final String conjuntoNombre;
  final String lugar;
  final List<({String id, String nombre})> operarios;
  final List<({int id, String nombre})> piscinasFaltantes;

  bool get vencidaSinCerrar => motivo == 'VENCIDA_SIN_CERRAR';

  String get motivoTexto =>
      vencidaSinCerrar ? 'Vencida sin cerrar' : 'Cerrada sin la toma';

  /// Hora sugerida para la toma atrasada: la del cierre o el fin previsto.
  DateTime get horaSugerida =>
      (fechaCierre ?? fechaFin ?? fechaInicio ?? DateTime.now()).toLocal();
}

/// Un resultado de la última toma, con el rango con que se evaluó.
class ResultadoHoy {
  ResultadoHoy.fromJson(Map<String, dynamic> j)
    : parametroId = _int(j['parametroId']),
      parametro = '${j['parametro'] ?? ''}',
      estadoDato = '${j['estadoDato'] ?? ''}',
      valor = num.tryParse('${j['valor'] ?? ''}'),
      unidad = '${j['unidad'] ?? ''}',
      semaforo = '${j['semaforo'] ?? 'GRIS'}',
      minimo = num.tryParse('${j['minimo'] ?? ''}'),
      maximo = num.tryParse('${j['maximo'] ?? ''}');

  final int parametroId;
  final String parametro;
  final String estadoDato;
  final num? valor;
  final String unidad;
  final String semaforo;
  final num? minimo;
  final num? maximo;

  bool get medido => estadoDato == 'MEDIDO' && valor != null;
}

/// Tarjeta "Hoy" de una piscina (`GET /piscinas/hoy`).
class PiscinaHoy {
  PiscinaHoy.fromJson(Map<String, dynamic> j)
    : id = _int(j['id']),
      nombre = '${j['nombre'] ?? ''}',
      tipo = '${j['tipo'] ?? ''}',
      conjuntoId = '${j['conjuntoId'] ?? ''}',
      conjuntoNombre = '${j['conjuntoNombre'] ?? ''}',
      lugar = '${j['lugar'] ?? ''}',
      estadoOperativo = '${j['estadoOperativo'] ?? ''}',
      semaforo = '${j['semaforo'] ?? 'SIN_DATOS'}',
      alertasRojas = _int(j['alertasRojas']),
      alertasAmarillas = _int(j['alertasAmarillas']),
      medidaHoy = j['medidaHoy'] == true,
      tomasPrevistas = _int(mapa(j['tomasHoy'])['previstas']),
      tomasHechas = _int(mapa(j['tomasHoy'])['hechas']),
      tomasPendientes = _int(mapa(j['tomasHoy'])['pendientes']),
      tomasVencidas = _int(mapa(j['tomasHoy'])['vencidas']),
      ultimaFecha = DateTime.tryParse(
        '${mapa(j['ultimaToma'])['fechaHora'] ?? ''}',
      ),
      ultimaMedidaPor = _txt(mapa(j['ultimaToma'])['medidaPor']),
      ultimaTardia = mapa(j['ultimaToma'])['tardia'] == true,
      resultados = listaMapas(
        mapa(j['ultimaToma'])['resultados'],
      ).map(ResultadoHoy.fromJson).toList();

  final int id;
  final String nombre;
  final String tipo;
  final String conjuntoId;
  final String conjuntoNombre;
  final String lugar;
  final String estadoOperativo;

  /// ROJO, AMARILLO, VERDE o SIN_DATOS.
  final String semaforo;
  final int alertasRojas;
  final int alertasAmarillas;
  final bool medidaHoy;
  final int tomasPrevistas;
  final int tomasHechas;
  final int tomasPendientes;
  final int tomasVencidas;
  final DateTime? ultimaFecha;
  final String? ultimaMedidaPor;
  final bool ultimaTardia;
  final List<ResultadoHoy> resultados;

  bool get conAlerta => alertasRojas + alertasAmarillas > 0;

  /// Al día: sin alertas rojas y sin tomas de hoy por hacer.
  bool get alDia => alertasRojas == 0 && tomasPendientes == 0;
}

/// Conjunto con sus piscinas y avisos (`GET /piscinas/conjuntos`).
class ConjuntoPiscinas {
  ConjuntoPiscinas.fromJson(Map<String, dynamic> j)
    : nit = '${j['nit'] ?? ''}',
      nombre = '${j['nombre'] ?? ''}',
      servicioPiscina = j['servicioPiscina'] == true,
      aviso = _txt(j['aviso']),
      piscinas = [
        for (final p in listaMapas(j['piscinas']))
          (
            id: _int(p['id']),
            nombre: '${p['nombre'] ?? ''}',
            activo: p['activo'] != false,
          ),
      ],
      quimicosBajos = listaMapas(
        j['quimicosBajos'],
      ).map(QuimicoBajo.fromJson).toList();

  final String nit;
  final String nombre;
  final bool servicioPiscina;
  final String? aviso;
  final List<({int id, String nombre, bool activo})> piscinas;

  /// Químicos de piscina por acabarse en el inventario del conjunto.
  final List<QuimicoBajo> quimicosBajos;

  bool get sinPiscina => !piscinas.any((p) => p.activo);
}

/// Zona o área del conjunto en el árbol de lugares (`/piscinas/conjuntos/:nit/lugares`).
class LugarNodo {
  LugarNodo.fromJson(Map<String, dynamic> j)
    : id = _int(j['id']),
      nombre = '${j['nombre'] ?? ''}',
      piscinaId = j['piscina'] == null ? null : _int(mapa(j['piscina'])['id']),
      piscinaNombre = j['piscina'] == null
          ? null
          : '${mapa(j['piscina'])['nombre'] ?? ''}',
      pareceEstanque = j['pareceEstanque'] == true,
      preventivas = _int(j['preventivas']),
      areas = listaMapas(j['areas']).map(LugarNodo.fromJson).toList();

  final int id;
  final String nombre;

  /// Piscina que ya está en este lugar (cada estanque es un lugar aparte).
  final int? piscinaId;
  final String? piscinaNombre;

  /// El nombre sugiere un estanque (piscina, jacuzzi, chapoteadero…).
  final bool pareceEstanque;
  final int preventivas;

  /// Áreas de la zona (vacío en un área).
  final List<LugarNodo> areas;
}

class LugarUbicacion {
  LugarUbicacion.fromJson(Map<String, dynamic> j)
    : id = _int(j['id']),
      nombre = '${j['nombre'] ?? ''}',
      zonas = listaMapas(j['zonas']).map(LugarNodo.fromJson).toList();

  final int id;
  final String nombre;
  final List<LugarNodo> zonas;
}

/// Lugares de un conjunto para ubicar una piscina.
class LugaresConjunto {
  LugaresConjunto.fromJson(Map<String, dynamic> j)
    : nit = '${mapa(j['conjunto'])['nit'] ?? ''}',
      nombre = '${mapa(j['conjunto'])['nombre'] ?? ''}',
      servicioPiscina = j['servicioPiscina'] == true,
      ubicaciones = listaMapas(
        j['ubicaciones'],
      ).map(LugarUbicacion.fromJson).toList();

  final String nit;
  final String nombre;
  final bool servicioPiscina;
  final List<LugarUbicacion> ubicaciones;

  /// Lugares sin piscina cuyo nombre parece de estanque (sugerencias).
  List<({LugarUbicacion ubicacion, LugarNodo? zona, LugarNodo lugar})>
  get sugerencias => [
    for (final u in ubicaciones)
      for (final z in u.zonas) ...[
        if (z.pareceEstanque && z.piscinaId == null)
          (ubicacion: u, zona: null, lugar: z),
        for (final a in z.areas)
          if (a.pareceEstanque && a.piscinaId == null)
            (ubicacion: u, zona: z, lugar: a),
      ],
  ];

  /// "Ubicación / zona / área" del lugar con ese id.
  String? rutaDe(int elementoId) {
    for (final u in ubicaciones) {
      for (final z in u.zonas) {
        if (z.id == elementoId) return '${u.nombre} / ${z.nombre}';
        for (final a in z.areas) {
          if (a.id == elementoId) {
            return '${u.nombre} / ${z.nombre} / ${a.nombre}';
          }
        }
      }
    }
    return null;
  }
}

/// Dónde queda la piscina: un lugar existente o uno nuevo por nombres.
class LugarElegido {
  const LugarElegido.existente(this.elementoId, this.ruta)
    : ubicacion = null,
      zona = null,
      area = null;
  const LugarElegido.nuevo({
    required String this.ubicacion,
    required String this.zona,
    this.area,
  }) : elementoId = null,
       ruta = null;

  final int? elementoId;
  final String? ruta;
  final String? ubicacion;
  final String? zona;
  final String? area;

  bool get esNuevo => elementoId == null;

  String get descripcion => esNuevo
      ? [ubicacion, zona, area].where((x) => (x ?? '').isNotEmpty).join(' / ')
      : (ruta ?? '');

  /// Campos `elementoId` o `lugar` del backend.
  Map<String, dynamic> toJson() => esNuevo
      ? {
          'lugar': {
            'ubicacion': ubicacion,
            'zona': zona,
            if ((area ?? '').trim().isNotEmpty) 'area': area!.trim(),
          },
        }
      : {'elementoId': elementoId};
}

/// Un día del calendario de cumplimiento de una piscina.
class DiaCobertura {
  DiaCobertura.fromJson(Map<String, dynamic> j)
    : fecha = '${j['fecha'] ?? ''}',
      previstas = _int(j['previstas']),
      hechas = _int(j['hechas']),
      tardias = _int(j['tardias']),
      faltantes = _int(j['faltantes']),
      pendientes = _int(j['pendientes']),
      mediciones = _int(j['mediciones']),
      rojos = _int(j['rojos']),
      amarillos = _int(j['amarillos']),
      estado = '${j['estado'] ?? 'SIN_PREVISTA'}';

  /// "AAAA-MM-DD" (día en Colombia).
  final String fecha;
  final int previstas;
  final int hechas;
  final int tardias;
  final int faltantes;
  final int pendientes;
  final int mediciones;
  final int rojos;
  final int amarillos;

  /// CUMPLIDO, TARDIA, PARCIAL, FALTO, EN_CURSO, PENDIENTE,
  /// SOLO_MEDICIONES o SIN_PREVISTA.
  final String estado;
}

/// Totales de cobertura (tomas previstas contra hechas) y desviaciones.
class TotalesCobertura {
  TotalesCobertura.fromJson(Map<String, dynamic> j)
    : previstas = _int(j['previstas']),
      hechas = _int(j['hechas']),
      tardias = _int(j['tardias']),
      faltantes = _int(j['faltantes']),
      pendientes = _int(j['pendientes']),
      mediciones = _int(j['mediciones']),
      rojos = _int(j['rojos']),
      amarillos = _int(j['amarillos']),
      cobertura = num.tryParse('${j['cobertura'] ?? ''}'),
      aTiempo = num.tryParse('${j['aTiempo'] ?? ''}');

  final int previstas;
  final int hechas;
  final int tardias;
  final int faltantes;
  final int pendientes;
  final int mediciones;
  final int rojos;
  final int amarillos;

  /// % de las tomas que ya debían estar hechas y se hicieron (a tiempo o después).
  final num? cobertura;
  final num? aTiempo;
}

class CoberturaPiscina {
  CoberturaPiscina.fromJson(Map<String, dynamic> j)
    : id = _int(j['id']),
      nombre = '${j['nombre'] ?? ''}',
      tipo = '${j['tipo'] ?? ''}',
      conjuntoId = '${j['conjuntoId'] ?? ''}',
      conjuntoNombre = '${j['conjuntoNombre'] ?? ''}',
      dias = listaMapas(j['dias']).map(DiaCobertura.fromJson).toList(),
      totales = TotalesCobertura.fromJson(mapa(j['totales'])),
      desviaciones = [
        for (final d in listaMapas(j['desviacionesPorParametro']))
          (
            parametro: '${d['parametro'] ?? ''}',
            rojos: _int(d['rojos']),
            amarillos: _int(d['amarillos']),
          ),
      ];

  final int id;
  final String nombre;
  final String tipo;
  final String conjuntoId;
  final String conjuntoNombre;
  final List<DiaCobertura> dias;
  final TotalesCobertura totales;
  final List<({String parametro, int rojos, int amarillos})> desviaciones;
}

/// `GET /piscinas/reportes/calendario`.
class CalendarioPiscinas {
  CalendarioPiscinas.fromJson(Map<String, dynamic> j)
    : dias = (j['dias'] as List? ?? const []).map((e) => '$e').toList(),
      piscinas = listaMapas(
        j['piscinas'],
      ).map(CoberturaPiscina.fromJson).toList(),
      totales = TotalesCobertura.fromJson(mapa(j['totales']));

  final List<String> dias;
  final List<CoberturaPiscina> piscinas;
  final TotalesCobertura totales;
}

/// Un punto de la tendencia con el rango con que se evaluó.
class PuntoTendencia {
  PuntoTendencia.fromJson(Map<String, dynamic> j)
    : fechaHora =
          DateTime.tryParse('${j['fechaHora'] ?? ''}')?.toLocal() ??
          DateTime.fromMillisecondsSinceEpoch(0),
      valor = num.tryParse('${j['valor'] ?? ''}') ?? 0,
      semaforo = '${j['semaforo'] ?? 'GRIS'}',
      minimo = num.tryParse('${j['minimo'] ?? ''}'),
      maximo = num.tryParse('${j['maximo'] ?? ''}'),
      tardia = j['tardia'] == true;

  final DateTime fechaHora;
  final num valor;
  final String semaforo;
  final num? minimo;
  final num? maximo;
  final bool tardia;
}

class SerieParametro {
  SerieParametro.fromJson(Map<String, dynamic> j)
    : parametroId = _int(j['parametroId']),
      parametro = '${j['parametro'] ?? ''}',
      unidad = '${j['unidad'] ?? ''}',
      puntos = listaMapas(j['puntos']).map(PuntoTendencia.fromJson).toList();

  final int parametroId;
  final String parametro;
  final String unidad;
  final List<PuntoTendencia> puntos;
}

/// Número como se lee en Colombia: "7.40" → "7,4", "1200" → "1.200". El valor
/// no se redondea: se muestra lo que se midió, sin ceros sobrantes.
String numeroVisible(Object? valor) {
  final n = valor is num ? valor : num.tryParse('${valor ?? ''}'.trim());
  if (n == null) return '—';
  // Sin la cola binaria de los decimales (0.30000000000000004 → 0,3).
  var texto = n.toStringAsFixed(6);
  texto = texto.replaceFirst(RegExp(r'\.?0+$'), '');
  final negativo = texto.startsWith('-');
  final partes = (negativo ? texto.substring(1) : texto).split('.');
  final miles = partes[0].replaceAllMapped(
    RegExp(r'(\d)(?=(\d{3})+$)'),
    (m) => '${m[1]}.',
  );
  return '${negativo ? '-' : ''}$miles${partes.length > 1 ? ',${partes[1]}' : ''}';
}

/// "Rango 7,2 – 7,8", "Mínimo 1", "Máximo 2" o "Sin rango configurado".
String rangoVisible(num? minimo, num? maximo, {String prefijo = 'Rango '}) {
  if (minimo == null && maximo == null) return 'Sin rango configurado';
  if (minimo == null) return 'Máximo ${numeroVisible(maximo)}';
  if (maximo == null) return 'Mínimo ${numeroVisible(minimo)}';
  return '$prefijo${numeroVisible(minimo)} – ${numeroVisible(maximo)}';
}

/// Para seguir una frase sin tocar las unidades: "Rango 1 – 3 mg/L" →
/// "rango 1 – 3 mg/L".
String conMinuscula(String s) =>
    s.isEmpty ? s : '${s[0].toLowerCase()}${s.substring(1)}';

num? _num(dynamic v) => v == null ? null : num.tryParse('$v');
DateTime? _fecha(dynamic v) => DateTime.tryParse('${v ?? ''}')?.toLocal();

/// Última lectura de un parámetro contra su rango vigente (panel).
class ParametroPanel {
  ParametroPanel.fromJson(Map<String, dynamic> j)
    : parametroId = _int(j['parametroId']),
      codigo = '${j['codigo'] ?? ''}',
      nombre = '${j['nombre'] ?? ''}',
      unidad = unidadVisible(j['nombre'], j['unidad']),
      minimo = _num(mapa(j['rango'])['minimo']),
      maximo = _num(mapa(j['rango'])['maximo']),
      valor = _num(j['valor']),
      semaforo = _txt(j['semaforo']),
      lado = _txt(j['lado']),
      fechaHora = _fecha(j['fechaHora']);

  final int parametroId;
  final String codigo;
  final String nombre;

  /// Vacía si es el mismo nombre (el pH no lleva unidad).
  final String unidad;
  final num? minimo;
  final num? maximo;

  /// null: todavía no se ha medido.
  final num? valor;
  final String? semaforo;

  /// ALTO, BAJO o null (dentro del rango o sin rango).
  final String? lado;
  final DateTime? fechaHora;

  bool get fuera => semaforo == 'ROJO' || semaforo == 'AMARILLO';
  bool get sinRango => minimo == null && maximo == null;
}

/// Alerta abierta con el valor y el límite que la disparó (panel).
class AlertaPanel {
  AlertaPanel.fromJson(Map<String, dynamic> j)
    : id = _int(j['id']),
      tipo = '${j['tipo'] ?? ''}',
      nivel = '${j['nivel'] ?? ''}',
      parametro = _txt(j['parametro']),
      unidad = unidadVisible(j['parametro'], j['unidad']),
      mensaje = '${j['mensaje'] ?? ''}',
      valor = _num(j['valor']),
      minimo = _num(j['minimo']),
      maximo = _num(j['maximo']),
      lado = _txt(j['lado']),
      abiertaEn = _fecha(j['abiertaEn']),
      tratamiento = _txt(j['tratamiento']);

  final int id;
  final String tipo;
  final String nivel;
  final String? parametro;
  final String unidad;
  final String mensaje;
  final num? valor;
  final num? minimo;
  final num? maximo;
  final String? lado;
  final DateTime? abiertaEn;

  /// Estado del último tratamiento (null si no tiene).
  final String? tratamiento;

  /// "Turbidez alta", "pH bajo" o el mensaje si no es de un parámetro.
  String get titulo {
    final p = parametro;
    if (p == null) return mensaje;
    return switch (lado) {
      'ALTO' => '$p por encima del rango',
      'BAJO' => '$p por debajo del rango',
      _ => '$p en atención',
    };
  }

  /// "2,4 UNT · Máx. 2 UNT".
  String get detalle {
    final u = unidad.isEmpty ? '' : ' $unidad';
    final partes = [
      if (valor != null) '${numeroVisible(valor)}$u',
      if (lado == 'ALTO' && maximo != null) 'Máx. ${numeroVisible(maximo)}$u',
      if (lado == 'BAJO' && minimo != null) 'Mín. ${numeroVisible(minimo)}$u',
    ];
    if (partes.isEmpty) return parametro == null ? '' : mensaje;
    return partes.join(' · ');
  }
}

/// Químico de piscina con existencias bajas en el inventario del conjunto.
class QuimicoBajo {
  QuimicoBajo.fromJson(Map<String, dynamic> j)
    : insumoId = _int(j['insumoId']),
      nombre = '${j['nombre'] ?? ''}',
      unidad = '${j['unidad'] ?? ''}',
      cantidad = _num(j['cantidad']) ?? 0,
      minimo = _num(j['minimo']) ?? 0;

  final int insumoId;
  final String nombre;
  final String unidad;
  final num cantidad;
  final num minimo;
}

/// Valor de un parámetro dentro de una medición.
class ValorMedicion {
  ValorMedicion.fromJson(Map<String, dynamic> j)
    : parametroId = _int(j['parametroId']),
      parametro = '${j['parametro'] ?? ''}',
      unidad = unidadVisible(j['parametro'], j['unidad']),
      estadoDato = '${j['estadoDato'] ?? ''}',
      valor = _num(j['valor']),
      semaforo = '${j['semaforo'] ?? 'GRIS'}',
      minimo = _num(mapa(j['rango'])['minimo']),
      maximo = _num(mapa(j['rango'])['maximo']),
      motivo = _txt(j['motivo']);

  final int parametroId;
  final String parametro;
  final String unidad;
  final String estadoDato;
  final num? valor;
  final String semaforo;
  final num? minimo;
  final num? maximo;
  final String? motivo;

  bool get medido => estadoDato == 'MEDIDO' && valor != null;
  bool get fuera => semaforo == 'ROJO' || semaforo == 'AMARILLO';

  String get texto => switch (estadoDato) {
    'MEDIDO' => numeroVisible(valor),
    'INVALIDO' => 'Inválido',
    _ => 'Sin medir',
  };
}

/// Una medición con quién midió y su estado general
/// (`GET /piscinas/:id/mediciones` y `/piscinas/:id/resumen`).
class MedicionVista {
  MedicionVista.fromJson(Map<String, dynamic> j)
    : id = _int(j['id']),
      piscinaId = _int(j['piscinaId']),
      fechaHora =
          _fecha(j['fechaHora']) ?? DateTime.fromMillisecondsSinceEpoch(0),
      medidaPor = _txt(j['medidaPor']),
      semaforo = '${j['semaforo'] ?? 'GRIS'}',
      observaciones = _txt(j['observaciones']),
      anulada = j['anulada'] == true,
      anuladaMotivo = _txt(j['anuladaMotivo']),
      tardia = j['tardia'] == true,
      motivoTardia = _txt(j['motivoTardia']),
      sinConexion = j['sinConexion'] == true,
      tareaId = j['tareaId'] == null ? null : _int(j['tareaId']),
      evidencias = (j['evidencias'] as List? ?? const [])
          .map((e) => '$e')
          .toList(),
      operacion = j['operacion'] == null ? null : mapa(j['operacion']),
      resultados = listaMapas(
        j['resultados'],
      ).map(ValorMedicion.fromJson).toList();

  final int id;
  final int piscinaId;
  final DateTime fechaHora;
  final String? medidaPor;
  final String semaforo;
  final String? observaciones;
  final bool anulada;
  final String? anuladaMotivo;
  final bool tardia;
  final String? motivoTardia;
  final bool sinConexion;
  final int? tareaId;
  final List<String> evidencias;
  final Map<String, dynamic>? operacion;
  final List<ValorMedicion> resultados;

  bool get fuera => semaforo == 'ROJO' || semaforo == 'AMARILLO';

  ValorMedicion? valorDe(int parametroId) {
    for (final r in resultados) {
      if (r.parametroId == parametroId) return r;
    }
    return null;
  }

  /// El servidor solo corrige las de los últimos 45 días.
  bool corregible(DateTime ahora) =>
      !anulada && ahora.difference(fechaHora).inDays < 45;
}

/// Panel de una piscina (`GET /piscinas/:id/resumen`).
class ResumenPiscina {
  ResumenPiscina.fromJson(Map<String, dynamic> j)
    : piscinaId = _int(mapa(j['piscina'])['id']),
      nombre = '${mapa(j['piscina'])['nombre'] ?? ''}',
      tipo = '${mapa(j['piscina'])['tipo'] ?? ''}',
      conjuntoId = '${mapa(j['piscina'])['conjuntoId'] ?? ''}',
      conjuntoNombre = '${mapa(j['piscina'])['conjuntoNombre'] ?? ''}',
      lugar = '${mapa(j['piscina'])['lugar'] ?? ''}',
      estadoOperativo = '${mapa(j['piscina'])['estadoOperativo'] ?? ''}',
      semaforo = '${j['semaforo'] ?? 'SIN_DATOS'}',
      ultimaFecha = _fecha(mapa(j['ultimaMedicion'])['fechaHora']),
      ultimaMedidaPor = _txt(mapa(j['ultimaMedicion'])['medidaPor']),
      parametros = listaMapas(
        j['parametros'],
      ).map(ParametroPanel.fromJson).toList(),
      alertas = listaMapas(j['alertas']).map(AlertaPanel.fromJson).toList(),
      quimicosBajos = listaMapas(
        j['quimicosBajos'],
      ).map(QuimicoBajo.fromJson).toList(),
      mediciones = listaMapas(
        j['mediciones'],
      ).map(MedicionVista.fromJson).toList();

  final int piscinaId;
  final String nombre;
  final String tipo;
  final String conjuntoId;
  final String conjuntoNombre;
  final String lugar;
  final String estadoOperativo;
  final String semaforo;
  final DateTime? ultimaFecha;
  final String? ultimaMedidaPor;
  final List<ParametroPanel> parametros;
  final List<AlertaPanel> alertas;
  final List<QuimicoBajo> quimicosBajos;
  final List<MedicionVista> mediciones;

  int get totalAlertas => alertas.length + quimicosBajos.length;
}
