// Expediente laboral (docs/expediente-laboral.md): modelos de las respuestas
// de `/expedientes` y textos que comparten las pantallas, la planilla y el
// detalle del usuario. Sin dependencias de widgets: los colores salen de
// `colorSemaforo` con el semáforo que da [semaforoDeRequisito].

String _texto(Object? v) => (v ?? '').toString();
String? _textoONulo(Object? v) {
  final t = (v ?? '').toString().trim();
  return t.isEmpty ? null : t;
}

int _entero(Object? v) =>
    v is num ? v.toInt() : int.tryParse('${v ?? ''}') ?? 0;
int? _enteroONulo(Object? v) =>
    v is num ? v.toInt() : int.tryParse('${v ?? ''}');
bool _bool(Object? v) => v == true || v == 'true';
List<String> _textos(Object? v) =>
    (v as List? ?? const []).map((e) => e.toString()).toList();
Map<String, dynamic> _mapa(Object? v) =>
    v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};
List<Map<String, dynamic>> _mapas(Object? v) => (v as List? ?? const [])
    .whereType<Map>()
    .map(Map<String, dynamic>.from)
    .toList();

/// Fecha `aaaa-mm-dd` del backend (día, sin hora) o null.
DateTime? fechaDia(Object? v) {
  final t = _textoONulo(v);
  if (t == null) return null;
  final m = RegExp(r'^(\d{4})-(\d{2})-(\d{2})').firstMatch(t);
  if (m == null) return null;
  return DateTime(int.parse(m[1]!), int.parse(m[2]!), int.parse(m[3]!));
}

/// `dd/mm/aaaa`.
String fechaCorta(DateTime? fecha) {
  if (fecha == null) return '—';
  String dos(int n) => n.toString().padLeft(2, '0');
  return '${dos(fecha.day)}/${dos(fecha.month)}/${fecha.year}';
}

/// `aaaa-mm-dd` para mandar al backend.
String fechaParaApi(DateTime fecha) {
  String dos(int n) => n.toString().padLeft(2, '0');
  return '${fecha.year}-${dos(fecha.month)}-${dos(fecha.day)}';
}

String _plural(int n, String uno, String varios) => n == 1 ? uno : varios;

/* ===================== Resumen ===================== */

class ResumenExpediente {
  const ResumenExpediente({
    required this.obligatoriosTotal,
    required this.obligatoriosCumplidos,
    required this.pendientes,
    required this.vencidos,
    required this.porVencer,
    required this.porActualizar,
    required this.semaforo,
    required this.completo,
  });

  final int obligatoriosTotal;
  final int obligatoriosCumplidos;
  final int pendientes;
  final int vencidos;
  final int porVencer;
  final int porActualizar;

  /// VERDE, AMARILLO o ROJO.
  final String semaforo;
  final bool completo;

  factory ResumenExpediente.fromJson(Map<String, dynamic> j) =>
      ResumenExpediente(
        obligatoriosTotal: _entero(j['obligatoriosTotal']),
        obligatoriosCumplidos: _entero(j['obligatoriosCumplidos']),
        pendientes: _entero(j['pendientes']),
        vencidos: _entero(j['vencidos']),
        porVencer: _entero(j['porVencer']),
        porActualizar: _entero(j['porActualizar']),
        semaforo: _texto(j['semaforo']).isEmpty
            ? 'GRIS'
            : _texto(j['semaforo']),
        completo: _bool(j['completo']),
      );

  static ResumenExpediente? deJson(Object? v) => v is Map
      ? ResumenExpediente.fromJson(Map<String, dynamic>.from(v))
      : null;

  /// "8 de 11 obligatorios · 1 vencido · 2 por vencer".
  String get texto {
    final partes = <String>[
      obligatoriosTotal == 0
          ? 'Sin documentos obligatorios'
          : '$obligatoriosCumplidos de $obligatoriosTotal obligatorios',
      if (vencidos > 0) '$vencidos ${_plural(vencidos, 'vencido', 'vencidos')}',
      if (porVencer > 0) '$porVencer por vencer',
      if (porActualizar > 0) '$porActualizar por actualizar',
    ];
    return partes.join(' · ');
  }

  /// Etiqueta corta del semáforo.
  String get etiqueta => etiquetaSemaforoExpediente(semaforo);
}

String etiquetaSemaforoExpediente(String? semaforo) => switch (semaforo) {
  'VERDE' => 'Completo',
  'AMARILLO' => 'Atención',
  'ROJO' => 'Incompleto',
  _ => 'Sin datos',
};

/* ===================== Estados de un requisito ===================== */

/// CARGADO, POR_VENCER, VENCIDO, ACTUALIZAR, PENDIENTE, PENDIENTE_SOPORTE.
String etiquetaEstadoRequisito(String? estado, {bool obligatorio = true}) =>
    switch (estado) {
      'CARGADO' => 'Al día',
      'POR_VENCER' => 'Por vencer',
      'VENCIDO' => 'Vencido',
      'ACTUALIZAR' => 'Por actualizar',
      'PENDIENTE_SOPORTE' => 'Falta el soporte',
      'PENDIENTE' => obligatorio ? 'Pendiente' : 'Sin cargar',
      _ => '—',
    };

/// Semáforo de un requisito (para `colorSemaforo`).
String semaforoDeRequisito(String? estado, {bool obligatorio = true}) =>
    switch (estado) {
      'CARGADO' => 'VERDE',
      'POR_VENCER' || 'ACTUALIZAR' => 'AMARILLO',
      'VENCIDO' || 'PENDIENTE_SOPORTE' => 'ROJO',
      'PENDIENTE' => obligatorio ? 'ROJO' : 'GRIS',
      _ => 'GRIS',
    };

/// "Vence el 01/06/2027 (en 12 días)", "Venció el …" o null si no vence.
String? textoVencimiento(DateTime? fecha, int? diasParaVencer) {
  if (fecha == null) return null;
  final f = fechaCorta(fecha);
  if (diasParaVencer == null) return 'Vence el $f';
  if (diasParaVencer < 0) return 'Venció el $f';
  final cuando = switch (diasParaVencer) {
    0 => 'hoy',
    1 => 'mañana',
    _ => 'en $diasParaVencer días',
  };
  return 'Vence el $f ($cuando)';
}

String tamanoLegible(int? bytes) {
  if (bytes == null || bytes <= 0) return '';
  if (bytes < 1024) return '$bytes B';
  if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(0)} KB';
  return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
}

const Map<String, String> etiquetasCategoriaDocumento = {
  'CONTRATACION': 'Contratación',
  'SEGURIDAD_SOCIAL': 'Seguridad social',
  'IDENTIFICACION_HOJA_VIDA': 'Identificación y hoja de vida',
  'FORMACION_CERTIFICACIONES': 'Formación y certificaciones',
  'SALUD_OCUPACIONAL': 'Salud ocupacional',
  'RETIRO': 'Retiro',
  'OTROS': 'Otros',
};

/// Roles con expediente (los que puede exigir un tipo de documento).
const Map<String, String> etiquetasRolExpediente = {
  'operario': 'Operario',
  'supervisor': 'Supervisor',
  'jefe_operaciones': 'Jefe de operaciones',
  'gerente': 'Gerente',
};

const Map<String, String> etiquetasFuncionOperario = {
  'TODERO': 'Todero',
  'SALVAVIDAS': 'Salvavidas',
  'ASEO': 'Aseo',
  'PISCINERO': 'Piscinero',
  'JARDINERO': 'Jardinero',
};

/* ===================== Tipos ===================== */

class TipoDocumentoLaboral {
  const TipoDocumentoLaboral({
    required this.id,
    required this.codigo,
    required this.nombre,
    required this.categoria,
    required this.categoriaEtiqueta,
    this.descripcion,
    this.permiteVarios = false,
    this.manejaVencimiento = false,
    this.diasAvisoVencimiento = 30,
    this.requeridoParaRoles = const [],
    this.requeridoParaFunciones = const [],
    this.sistema = false,
    this.activo = true,
    this.orden = 0,
    this.documentosVigentes,
    this.obligatorio,
    this.tieneVigente,
  });

  final int id;
  final String codigo;
  final String nombre;
  final String categoria;
  final String categoriaEtiqueta;
  final String? descripcion;
  final bool permiteVarios;
  final bool manejaVencimiento;
  final int diasAvisoVencimiento;
  final List<String> requeridoParaRoles;
  final List<String> requeridoParaFunciones;
  final bool sistema;
  final bool activo;
  final int orden;

  /// Solo en la configuración de tipos.
  final int? documentosVigentes;

  /// Solo en `/expedientes/requisitos`.
  final bool? obligatorio;

  /// Solo en `tiposDisponibles` del expediente.
  final bool? tieneVigente;

  factory TipoDocumentoLaboral.fromJson(Map<String, dynamic> j) {
    final categoria = _texto(j['categoria']);
    return TipoDocumentoLaboral(
      id: _entero(j['id']),
      codigo: _texto(j['codigo']),
      nombre: _texto(j['nombre']),
      categoria: categoria,
      categoriaEtiqueta:
          _textoONulo(j['categoriaEtiqueta']) ??
          etiquetasCategoriaDocumento[categoria] ??
          categoria,
      descripcion: _textoONulo(j['descripcion']),
      permiteVarios: _bool(j['permiteVarios']),
      manejaVencimiento: _bool(j['manejaVencimiento']),
      diasAvisoVencimiento: _enteroONulo(j['diasAvisoVencimiento']) ?? 30,
      requeridoParaRoles: _textos(j['requeridoParaRoles']),
      requeridoParaFunciones: _textos(j['requeridoParaFunciones']),
      sistema: _bool(j['sistema']),
      activo: j['activo'] == null ? true : _bool(j['activo']),
      orden: _entero(j['orden']),
      documentosVigentes: _enteroONulo(j['documentosVigentes']),
      obligatorio: j['obligatorio'] == null ? null : _bool(j['obligatorio']),
      tieneVigente: j['tieneVigente'] == null ? null : _bool(j['tieneVigente']),
    );
  }

  /// "Obligatorio para operario, supervisor · función salvavidas".
  String get textoObligatorio {
    final roles = requeridoParaRoles
        .map((r) => etiquetasRolExpediente[r]?.toLowerCase() ?? r)
        .toList();
    final funciones = requeridoParaFunciones
        .map((f) => etiquetasFuncionOperario[f]?.toLowerCase() ?? f)
        .toList();
    if (roles.isEmpty && funciones.isEmpty) return 'Opcional';
    final partes = <String>[
      if (roles.isNotEmpty) roles.join(', '),
      if (funciones.isNotEmpty)
        '${_plural(funciones.length, 'función', 'funciones')} ${funciones.join(', ')}',
    ];
    return 'Obligatorio para ${partes.join(' · ')}';
  }
}

/* ===================== Documentos ===================== */

class DocumentoLaboral {
  const DocumentoLaboral({
    required this.id,
    required this.tipoDocumentoId,
    required this.version,
    required this.estado,
    required this.origen,
    required this.nombreArchivo,
    required this.esEnlaceExterno,
    this.cadenaId = '',
    this.reemplazaAId,
    this.estadoDocumento,
    this.diasParaVencer,
    this.mimeType,
    this.tamanoBytes,
    this.urlExterna,
    this.fechaExpedicion,
    this.fechaVencimiento,
    this.observaciones,
    this.requiereActualizacion = false,
    this.motivoActualizacion,
    this.subidoPorNombre,
    this.creadoEn,
    this.anuladoPorNombre,
    this.anuladoEn,
    this.motivoAnulacion,
    this.tipoNombre,
  });

  final int id;
  final int tipoDocumentoId;
  final String cadenaId;
  final int version;
  final int? reemplazaAId;

  /// VIGENTE, REEMPLAZADO o ANULADO.
  final String estado;

  /// EXPEDIENTE, CREACION_USUARIO, CARGA_MASIVA o MIGRACION.
  final String origen;

  /// Estado del vigente (CARGADO, POR_VENCER, VENCIDO, ACTUALIZAR) o null.
  final String? estadoDocumento;
  final int? diasParaVencer;
  final String nombreArchivo;
  final String? mimeType;
  final int? tamanoBytes;

  /// Enlace heredado: no hay archivo guardado en el expediente.
  final bool esEnlaceExterno;
  final String? urlExterna;
  final DateTime? fechaExpedicion;
  final DateTime? fechaVencimiento;
  final String? observaciones;
  final bool requiereActualizacion;
  final String? motivoActualizacion;
  final String? subidoPorNombre;
  final DateTime? creadoEn;
  final String? anuladoPorNombre;
  final DateTime? anuladoEn;
  final String? motivoAnulacion;

  /// Solo en la lista de anulados.
  final String? tipoNombre;

  bool get vigente => estado == 'VIGENTE';
  bool get anulado => estado == 'ANULADO';
  bool get esPdf =>
      (mimeType ?? '').contains('pdf') ||
      nombreArchivo.toLowerCase().endsWith('.pdf');

  factory DocumentoLaboral.fromJson(Map<String, dynamic> j) {
    final subido = _mapa(j['subidoPor']);
    final anulacion = _mapa(j['anulacion']);
    final anuladoPor = _mapa(anulacion['por']);
    return DocumentoLaboral(
      id: _entero(j['id']),
      tipoDocumentoId: _entero(j['tipoDocumentoId']),
      cadenaId: _texto(j['cadenaId']),
      version: _enteroONulo(j['version']) ?? 1,
      reemplazaAId: _enteroONulo(j['reemplazaAId']),
      estado: _texto(j['estado']),
      origen: _texto(j['origen']),
      estadoDocumento: _textoONulo(j['estadoDocumento']),
      diasParaVencer: _enteroONulo(j['diasParaVencer']),
      nombreArchivo: _texto(j['nombreArchivo']),
      mimeType: _textoONulo(j['mimeType']),
      tamanoBytes: _enteroONulo(j['tamanoBytes']),
      esEnlaceExterno: _bool(j['esEnlaceExterno']),
      urlExterna: _textoONulo(j['urlExterna']),
      fechaExpedicion: fechaDia(j['fechaExpedicion']),
      fechaVencimiento: fechaDia(j['fechaVencimiento']),
      observaciones: _textoONulo(j['observaciones']),
      requiereActualizacion: _bool(j['requiereActualizacion']),
      motivoActualizacion: _textoONulo(j['motivoActualizacion']),
      subidoPorNombre: _textoONulo(subido['nombre']),
      creadoEn: DateTime.tryParse(_texto(j['creadoEn']))?.toLocal(),
      anuladoPorNombre: _textoONulo(anuladoPor['nombre']),
      anuladoEn: DateTime.tryParse(_texto(anulacion['en']))?.toLocal(),
      motivoAnulacion: _textoONulo(anulacion['motivo']),
      tipoNombre: _textoONulo(j['tipoNombre']),
    );
  }

  String? get textoVence => textoVencimiento(fechaVencimiento, diasParaVencer);

  /// "Origen" legible (solo si no es la carga normal desde el expediente).
  String? get etiquetaOrigen => switch (origen) {
    'CREACION_USUARIO' => 'Al crear el usuario',
    'CARGA_MASIVA' => 'Carga masiva',
    'MIGRACION' => 'Migrado de la ficha del operario',
    _ => null,
  };
}

/* ===================== Expediente ===================== */

class RequisitoExpediente {
  const RequisitoExpediente({
    required this.tipo,
    required this.obligatorio,
    required this.estado,
    required this.documentos,
    this.diasParaVencer,
    this.entidadActual,
  });

  final TipoDocumentoLaboral tipo;
  final bool obligatorio;
  final String estado;
  final int? diasParaVencer;

  /// En seguridad social: la entidad actual de la hoja de vida ("SURA").
  final String? entidadActual;
  final List<DocumentoLaboral> documentos;

  factory RequisitoExpediente.fromJson(Map<String, dynamic> j) =>
      RequisitoExpediente(
        tipo: TipoDocumentoLaboral.fromJson(_mapa(j['tipo'])),
        obligatorio: _bool(j['obligatorio']),
        estado: _texto(j['estado']),
        diasParaVencer: _enteroONulo(j['diasParaVencer']),
        entidadActual: _textoONulo(j['entidadActual']),
        documentos: _mapas(
          j['documentos'],
        ).map(DocumentoLaboral.fromJson).toList(),
      );

  bool get pendiente => estado == 'PENDIENTE' || estado == 'PENDIENTE_SOPORTE';

  /// Para los filtros de la página.
  bool cumpleFiltro(String filtro) => switch (filtro) {
    'pendientes' => obligatorio && pendiente,
    'vencimientos' => estado == 'VENCIDO' || estado == 'POR_VENCER',
    'actualizar' => estado == 'ACTUALIZAR',
    _ => true,
  };
}

class CategoriaExpediente {
  const CategoriaExpediente({
    required this.categoria,
    required this.etiqueta,
    required this.items,
  });

  final String categoria;
  final String etiqueta;
  final List<RequisitoExpediente> items;

  factory CategoriaExpediente.fromJson(Map<String, dynamic> j) {
    final categoria = _texto(j['categoria']);
    return CategoriaExpediente(
      categoria: categoria,
      etiqueta:
          _textoONulo(j['etiqueta']) ??
          etiquetasCategoriaDocumento[categoria] ??
          categoria,
      items: _mapas(j['items']).map(RequisitoExpediente.fromJson).toList(),
    );
  }
}

class PersonaExpediente {
  const PersonaExpediente({
    required this.id,
    required this.nombre,
    required this.rol,
    required this.rolEtiqueta,
    required this.activo,
    this.funciones = const [],
    this.conjuntos = const [],
    this.fechaIngreso,
    this.fechaSalida,
    this.afiliaciones = const {},
  });

  final String id;
  final String nombre;
  final String rol;
  final String rolEtiqueta;
  final bool activo;
  final List<String> funciones;
  final List<String> conjuntos;
  final DateTime? fechaIngreso;
  final DateTime? fechaSalida;
  final Map<String, String?> afiliaciones;

  factory PersonaExpediente.fromJson(Map<String, dynamic> j) =>
      PersonaExpediente(
        id: _texto(j['id']),
        nombre: _texto(j['nombre']),
        rol: _texto(j['rol']),
        rolEtiqueta:
            _textoONulo(j['rolEtiqueta']) ??
            etiquetasRolExpediente[_texto(j['rol'])] ??
            _texto(j['rol']),
        activo: j['activo'] == null ? true : _bool(j['activo']),
        funciones: _textos(j['funciones']),
        conjuntos: (j['conjuntos'] as List? ?? const [])
            .map((c) => c is Map ? _texto(c['nombre']) : c.toString())
            .where((c) => c.isNotEmpty)
            .toList(),
        fechaIngreso: fechaDia(j['fechaIngreso']),
        fechaSalida: fechaDia(j['fechaSalida']),
        afiliaciones: {
          for (final e in _mapa(j['afiliaciones']).entries)
            e.key: _textoONulo(e.value),
        },
      );
}

class AccionesExpediente {
  const AccionesExpediente({
    this.cargar = false,
    this.anular = false,
    this.purgar = false,
    this.configurar = false,
  });

  final bool cargar;
  final bool anular;
  final bool purgar;
  final bool configurar;

  factory AccionesExpediente.fromJson(Map<String, dynamic> j) =>
      AccionesExpediente(
        cargar: _bool(j['cargar']),
        anular: _bool(j['anular']),
        purgar: _bool(j['purgar']),
        configurar: _bool(j['configurar']),
      );
}

class ExpedienteLaboral {
  const ExpedienteLaboral({
    required this.persona,
    required this.resumen,
    required this.categorias,
    required this.anulados,
    required this.tiposDisponibles,
    required this.acciones,
  });

  final PersonaExpediente persona;
  final ResumenExpediente resumen;
  final List<CategoriaExpediente> categorias;
  final List<DocumentoLaboral> anulados;
  final List<TipoDocumentoLaboral> tiposDisponibles;
  final AccionesExpediente acciones;

  factory ExpedienteLaboral.fromJson(Map<String, dynamic> j) =>
      ExpedienteLaboral(
        persona: PersonaExpediente.fromJson(_mapa(j['persona'])),
        resumen: ResumenExpediente.fromJson(_mapa(j['resumen'])),
        categorias: _mapas(
          j['categorias'],
        ).map(CategoriaExpediente.fromJson).toList(),
        anulados: _mapas(j['anulados']).map(DocumentoLaboral.fromJson).toList(),
        tiposDisponibles: _mapas(
          j['tiposDisponibles'],
        ).map(TipoDocumentoLaboral.fromJson).toList(),
        acciones: AccionesExpediente.fromJson(_mapa(j['acciones'])),
      );

  /// Tipos que se pueden subir con "Agregar documento": los de varios, y los
  /// de uno solo que aún no tienen vigente (los otros se reemplazan).
  List<TipoDocumentoLaboral> get tiposParaAgregar => tiposDisponibles
      .where((t) => t.permiteVarios || t.tieneVigente != true)
      .toList();

  /// Las categorías con solo los requisitos que pasan el filtro.
  List<CategoriaExpediente> filtradas(String filtro) => [
    for (final c in categorias)
      if (c.items.any((i) => i.cumpleFiltro(filtro)))
        CategoriaExpediente(
          categoria: c.categoria,
          etiqueta: c.etiqueta,
          items: c.items.where((i) => i.cumpleFiltro(filtro)).toList(),
        ),
  ];
}

/* ===================== Lista ===================== */

class FilaExpediente {
  const FilaExpediente({
    required this.id,
    required this.nombre,
    required this.rol,
    required this.rolEtiqueta,
    required this.activo,
    required this.resumen,
    this.funciones = const [],
    this.conjuntos = const [],
  });

  final String id;
  final String nombre;
  final String rol;
  final String rolEtiqueta;
  final bool activo;
  final List<String> funciones;
  final List<String> conjuntos;
  final ResumenExpediente resumen;

  factory FilaExpediente.fromJson(Map<String, dynamic> j) => FilaExpediente(
    id: _texto(j['id']),
    nombre: _texto(j['nombre']),
    rol: _texto(j['rol']),
    rolEtiqueta:
        _textoONulo(j['rolEtiqueta']) ??
        etiquetasRolExpediente[_texto(j['rol'])] ??
        _texto(j['rol']),
    activo: j['activo'] == null ? true : _bool(j['activo']),
    funciones: _textos(j['funciones']),
    conjuntos: _textos(j['conjuntos']),
    resumen: ResumenExpediente.fromJson(_mapa(j['resumen'])),
  );
}

class ListaExpedientes {
  const ListaExpedientes({required this.contadores, required this.personas});

  /// total, incompletos, porVencer, vencidos, porActualizar, alDia.
  final Map<String, int> contadores;
  final List<FilaExpediente> personas;

  factory ListaExpedientes.fromJson(Map<String, dynamic> j) => ListaExpedientes(
    contadores: {
      for (final e in _mapa(j['contadores']).entries) e.key: _entero(e.value),
    },
    personas: _mapas(j['personas']).map(FilaExpediente.fromJson).toList(),
  );
}

/* ===================== Historial y versiones ===================== */

class EventoExpediente {
  const EventoExpediente({
    required this.id,
    required this.accion,
    required this.descripcion,
    this.actorNombre,
    this.actorRol,
    this.origen,
    this.creadoEn,
  });

  final String id;
  final String accion;
  final String descripcion;
  final String? actorNombre;
  final String? actorRol;
  final String? origen;
  final DateTime? creadoEn;

  factory EventoExpediente.fromJson(Map<String, dynamic> j) => EventoExpediente(
    id: _texto(j['id']),
    accion: _texto(j['accion']),
    descripcion: _texto(j['descripcion']),
    actorNombre: _textoONulo(j['actorNombre']),
    actorRol: _textoONulo(j['actorRol']),
    origen: _textoONulo(j['origen']),
    creadoEn: DateTime.tryParse(_texto(j['creadoEn']))?.toLocal(),
  );

  String get etiquetaAccion => switch (accion) {
    'CREAR' => 'Cargó',
    'REEMPLAZAR' => 'Reemplazó',
    'EDITAR' => 'Editó',
    'ANULAR' => 'Anuló',
    'PURGAR' => 'Purgó',
    'CONSULTAR_DOCUMENTO' => 'Consultó',
    'DESCARGAR_DOCUMENTO' => 'Descargó',
    _ => accion,
  };
}

class VersionesDocumento {
  const VersionesDocumento({required this.tipo, required this.versiones});

  final TipoDocumentoLaboral tipo;
  final List<DocumentoLaboral> versiones;

  factory VersionesDocumento.fromJson(Map<String, dynamic> j) =>
      VersionesDocumento(
        tipo: TipoDocumentoLaboral.fromJson(_mapa(j['tipo'])),
        versiones: _mapas(
          j['versiones'],
        ).map(DocumentoLaboral.fromJson).toList(),
      );
}
