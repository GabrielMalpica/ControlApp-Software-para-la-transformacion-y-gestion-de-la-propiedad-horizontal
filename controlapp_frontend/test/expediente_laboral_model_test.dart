import 'package:flutter_test/flutter_test.dart';

import 'package:flutter_application_1/model/expediente_laboral_model.dart';
import 'package:flutter_application_1/model/necesidad_operario_model.dart';
import 'package:flutter_application_1/model/planilla_usuario_model.dart';
import 'package:flutter_application_1/model/usuario_model.dart';
import 'package:flutter_application_1/utils/planilla/planilla_tabla.dart';

Map<String, dynamic> _tipo({
  int id = 1,
  String codigo = 'CONTRATO_LABORAL',
  String nombre = 'Contrato laboral firmado',
  String categoria = 'CONTRATACION',
  bool permiteVarios = false,
  bool? tieneVigente,
}) => {
  'id': id,
  'codigo': codigo,
  'nombre': nombre,
  'categoria': categoria,
  'permiteVarios': permiteVarios,
  'requeridoParaRoles': ['operario'],
  'requeridoParaFunciones': <String>[],
  'tieneVigente': ?tieneVigente,
};

Map<String, dynamic> _documento({
  int id = 10,
  String estado = 'VIGENTE',
  String? estadoDocumento = 'CARGADO',
}) => {
  'id': id,
  'tipoDocumentoId': 1,
  'cadenaId': 'c-1',
  'version': 2,
  'reemplazaAId': 9,
  'estado': estado,
  'origen': 'MIGRACION',
  'estadoDocumento': estadoDocumento,
  'diasParaVencer': 12,
  'nombreArchivo': 'contrato.PDF',
  'mimeType': 'application/pdf',
  'tamanoBytes': 2 * 1024 * 1024,
  'esEnlaceExterno': false,
  'urlExterna': null,
  'fechaExpedicion': '2026-01-15',
  'fechaVencimiento': '2027-06-01T00:00:00.000Z',
  'observaciones': '  ',
  'requiereActualizacion': true,
  'motivoActualizacion': 'Cambió la EPS de Sanitas a Sura el 02/12',
  'subidoPor': {'id': '1', 'nombre': 'Ana Gerente'},
  'creadoEn': '2026-12-02T15:00:00.000Z',
  'anulacion': null,
};

Map<String, dynamic> _expediente() => {
  'persona': {
    'id': '1001',
    'nombre': 'Pedro Pérez',
    'rol': 'operario',
    'activo': false,
    'funciones': ['SALVAVIDAS'],
    'conjuntos': [
      {'nit': '9', 'nombre': 'Bosque'},
      'Lagos',
    ],
    'fechaIngreso': '2025-03-01',
    'afiliaciones': {'eps': 'SURA', 'arl': ''},
  },
  'resumen': {
    'obligatoriosTotal': 3,
    'obligatoriosCumplidos': 1,
    'pendientes': 1,
    'vencidos': 1,
    'porVencer': 0,
    'porActualizar': 0,
    'semaforo': 'ROJO',
    'completo': false,
  },
  'categorias': [
    {
      'categoria': 'CONTRATACION',
      'items': [
        {
          'tipo': _tipo(),
          'obligatorio': true,
          'estado': 'PENDIENTE',
          'documentos': <Object>[],
        },
        {
          'tipo': _tipo(id: 2, codigo: 'OTROSI', nombre: 'Otrosí'),
          'obligatorio': false,
          'estado': 'PENDIENTE',
          'documentos': <Object>[],
        },
      ],
    },
    {
      'categoria': 'FORMACION_CERTIFICACIONES',
      'etiqueta': 'Formación',
      'items': [
        {
          'tipo': _tipo(
            id: 3,
            codigo: 'CURSO_SALVAMENTO_ACUATICO',
            nombre: 'Curso de salvamento acuático',
            categoria: 'FORMACION_CERTIFICACIONES',
          ),
          'obligatorio': true,
          'estado': 'VENCIDO',
          'documentos': [_documento(estadoDocumento: 'VENCIDO')],
        },
      ],
    },
  ],
  'anulados': [
    {
      ..._documento(id: 11, estado: 'ANULADO', estadoDocumento: null),
      'tipoNombre': 'Contrato laboral firmado',
      'anulacion': {
        'por': {'id': '1', 'nombre': 'Ana Gerente'},
        'en': '2026-12-01T10:00:00.000Z',
        'motivo': 'Era de otra persona',
      },
    },
  ],
  'tiposDisponibles': [
    _tipo(tieneVigente: false),
    _tipo(id: 2, codigo: 'OTROSI', permiteVarios: true, tieneVigente: true),
    _tipo(id: 3, codigo: 'CURSO_SALVAMENTO_ACUATICO', tieneVigente: true),
  ],
  'acciones': {
    'cargar': true,
    'anular': false,
    'purgar': false,
    'configurar': false,
  },
};

void main() {
  group('fechas', () {
    test('un día del backend no se corre por huso horario', () {
      expect(fechaDia('2027-06-01T00:00:00.000Z'), DateTime(2027, 6, 1));
      expect(fechaDia('2026-01-15'), DateTime(2026, 1, 15));
      expect(fechaDia(''), isNull);
      expect(fechaDia('ayer'), isNull);
      expect(fechaCorta(DateTime(2027, 6, 1)), '01/06/2027');
      expect(fechaCorta(null), '—');
      expect(fechaParaApi(DateTime(2027, 6, 1)), '2027-06-01');
    });

    test('texto de vencimiento', () {
      final f = DateTime(2027, 6, 1);
      expect(textoVencimiento(null, 3), isNull);
      expect(textoVencimiento(f, 12), 'Vence el 01/06/2027 (en 12 días)');
      expect(textoVencimiento(f, 1), 'Vence el 01/06/2027 (mañana)');
      expect(textoVencimiento(f, 0), 'Vence el 01/06/2027 (hoy)');
      expect(textoVencimiento(f, -3), 'Venció el 01/06/2027');
      expect(textoVencimiento(f, null), 'Vence el 01/06/2027');
    });

    test('tamaño legible', () {
      expect(tamanoLegible(null), '');
      expect(tamanoLegible(800), '800 B');
      expect(tamanoLegible(2048), '2 KB');
      expect(tamanoLegible(3 * 1024 * 1024), '3.0 MB');
    });
  });

  group('resumen y estados', () {
    test('texto y etiqueta del resumen', () {
      final r = ResumenExpediente.fromJson({
        'obligatoriosTotal': 11,
        'obligatoriosCumplidos': 8,
        'vencidos': 1,
        'porVencer': 2,
        'porActualizar': 1,
        'semaforo': 'ROJO',
      });
      expect(
        r.texto,
        '8 de 11 obligatorios · 1 vencido · 2 por vencer · 1 por actualizar',
      );
      expect(r.etiqueta, 'Incompleto');

      final vacio = ResumenExpediente.fromJson(const {});
      expect(vacio.texto, 'Sin documentos obligatorios');
      expect(vacio.semaforo, 'GRIS');
      expect(vacio.etiqueta, 'Sin datos');
      expect(ResumenExpediente.deJson(null), isNull);
    });

    test('estado de un requisito según sea obligatorio', () {
      expect(etiquetaEstadoRequisito('PENDIENTE'), 'Pendiente');
      expect(
        etiquetaEstadoRequisito('PENDIENTE', obligatorio: false),
        'Sin cargar',
      );
      expect(etiquetaEstadoRequisito('PENDIENTE_SOPORTE'), 'Falta el soporte');
      expect(semaforoDeRequisito('PENDIENTE'), 'ROJO');
      expect(semaforoDeRequisito('PENDIENTE', obligatorio: false), 'GRIS');
      expect(semaforoDeRequisito('ACTUALIZAR'), 'AMARILLO');
      expect(semaforoDeRequisito('CARGADO'), 'VERDE');
    });

    test('para quién es obligatorio un tipo', () {
      final t = TipoDocumentoLaboral.fromJson({
        ..._tipo(),
        'requeridoParaRoles': ['operario', 'supervisor'],
        'requeridoParaFunciones': ['SALVAVIDAS'],
      });
      expect(
        t.textoObligatorio,
        'Obligatorio para operario, supervisor · función salvavidas',
      );
      expect(t.categoriaEtiqueta, 'Contratación');
      final opcional = TipoDocumentoLaboral.fromJson({
        ..._tipo(),
        'requeridoParaRoles': <String>[],
      });
      expect(opcional.textoObligatorio, 'Opcional');
    });
  });

  group('expediente', () {
    final exp = ExpedienteLaboral.fromJson(_expediente());

    test('persona, documentos y anulados', () {
      expect(exp.persona.nombre, 'Pedro Pérez');
      expect(exp.persona.rolEtiqueta, 'Operario');
      expect(exp.persona.activo, isFalse);
      expect(exp.persona.conjuntos, ['Bosque', 'Lagos']);
      expect(exp.persona.afiliaciones, {'eps': 'SURA', 'arl': null});

      final doc = exp.categorias[1].items.single.documentos.single;
      expect(doc.esPdf, isTrue);
      expect(doc.vigente, isTrue);
      expect(doc.version, 2);
      expect(doc.subidoPorNombre, 'Ana Gerente');
      expect(doc.observaciones, isNull);
      expect(doc.etiquetaOrigen, 'Migrado de la ficha del operario');
      expect(doc.textoVence, 'Vence el 01/06/2027 (en 12 días)');
      expect(doc.requiereActualizacion, isTrue);

      final anulado = exp.anulados.single;
      expect(anulado.anulado, isTrue);
      expect(anulado.anuladoPorNombre, 'Ana Gerente');
      expect(anulado.motivoAnulacion, 'Era de otra persona');
      expect(anulado.tipoNombre, 'Contrato laboral firmado');
      expect(exp.acciones.cargar, isTrue);
      expect(exp.acciones.anular, isFalse);
    });

    test('etiqueta de categoría por defecto o la del servidor', () {
      expect(exp.categorias[0].etiqueta, 'Contratación');
      expect(exp.categorias[1].etiqueta, 'Formación');
    });

    test('"Agregar documento" ofrece los de varios y los que faltan', () {
      expect(exp.tiposParaAgregar.map((t) => t.codigo), [
        'CONTRATO_LABORAL',
        'OTROSI',
      ]);
    });

    test('filtros de la página', () {
      List<String> nombres(String filtro) => [
        for (final c in exp.filtradas(filtro))
          for (final i in c.items) i.tipo.nombre,
      ];
      expect(nombres('pendientes'), ['Contrato laboral firmado']);
      expect(nombres('vencimientos'), ['Curso de salvamento acuático']);
      expect(nombres('actualizar'), isEmpty);
      expect(nombres('todos').length, 3);
    });

    test('lista con contadores y conjuntos como texto', () {
      final lista = ListaExpedientes.fromJson({
        'contadores': {'total': 4, 'incompletos': '2'},
        'personas': [
          {
            'id': '1001',
            'nombre': 'Pedro',
            'rol': 'jefe_operaciones',
            'conjuntos': ['Bosque'],
            'resumen': {'semaforo': 'VERDE', 'obligatoriosTotal': 0},
          },
        ],
      });
      expect(lista.contadores['total'], 4);
      expect(lista.contadores['incompletos'], 2);
      final fila = lista.personas.single;
      expect(fila.rolEtiqueta, 'Jefe de operaciones');
      expect(fila.activo, isTrue);
      expect(fila.conjuntos, ['Bosque']);
      expect(fila.resumen.etiqueta, 'Completo');
    });

    test('historial y versiones', () {
      final evento = EventoExpediente.fromJson({
        'id': 'e1',
        'accion': 'REEMPLAZAR',
        'descripcion': 'Contrato v2',
        'creadoEn': '2026-12-02T15:00:00.000Z',
      });
      expect(evento.etiquetaAccion, 'Reemplazó');
      expect(evento.creadoEn, isNotNull);

      final versiones = VersionesDocumento.fromJson({
        'tipo': _tipo(),
        'versiones': [_documento(id: 9, estado: 'REEMPLAZADO'), _documento()],
      });
      expect(versiones.versiones.map((v) => v.estado), [
        'REEMPLAZADO',
        'VIGENTE',
      ]);
    });
  });

  group('planilla', () {
    PlanillaUsuario fila(Map<String, dynamic> extra) =>
        PlanillaUsuario.fromJson({
          'cedula': '1',
          'nombre': 'Ana',
          'rol': 'operario',
          ...extra,
        });

    test('sin la columna en la respuesta no se muestra', () {
      final sin = fila(const {});
      expect(sin.expedienteVisible, isFalse);
      expect(textoExpedientePlanilla(sin), '');
      expect(hayColumnaExpediente([sin]), isFalse);
    });

    test('con la columna: resumen o "No aplica"', () {
      final con = fila({
        'expediente': {
          'semaforo': 'AMARILLO',
          'obligatoriosTotal': 11,
          'obligatoriosCumplidos': 11,
          'porVencer': 1,
        },
      });
      expect(
        textoExpedientePlanilla(con),
        'Atención · 11 de 11 obligatorios · 1 por vencer',
      );
      final admin = fila({'rol': 'administrador', 'expediente': null});
      expect(admin.expedienteVisible, isTrue);
      expect(textoExpedientePlanilla(admin), 'No aplica');
      final gerente = fila({'rol': 'gerente', 'expediente': null});
      expect(textoExpedientePlanilla(gerente), '—');
      expect(hayColumnaExpediente([fila(const {}), admin]), isTrue);
      expect(
        columnaPlanilla(claveColumnaExpediente)!.valor(con, DateTime(2026)),
        textoExpedientePlanilla(con),
      );
    });

    test('una configuración guardada antes recibe la columna nueva', () {
      final viejo = [
        for (final c in columnasPlanilla)
          if (c.clave != claveColumnaExpediente) c.clave,
      ];
      final orden = normalizarOrden(viejo);
      expect(
        orden.indexOf(claveColumnaExpediente),
        orden.indexOf('examenIngreso') + 1,
      );
      expect(orden.last, 'observaciones');
    });
  });

  group('integraciones', () {
    test('datos del operario para editar cursos, fechas y observaciones', () {
      expect(DatosOperario.deJson(null), isNull);
      expect(DatosOperario.deJson({'funciones': <String>[]}), isNull);
      final d = DatosOperario.deJson({
        'cursoSalvamentoAcuatico': true,
        'cursoAlturas': false,
        'examenIngreso': true,
        'fechaIngreso': '2025-03-01T00:00:00.000Z',
        'fechaSalida': null,
        'observaciones': '  ',
      })!;
      expect(d.cursoSalvamentoAcuatico, isTrue);
      expect(d.cursoAlturas, isFalse);
      expect(d.fechaIngreso, DateTime(2025, 3, 1));
      expect(d.fechaSalida, isNull);
      expect(d.observaciones, isNull);
    });

    test('aviso de plaza de salvavidas al asignar', () {
      final plaza = NecesidadOperario.fromJson({
        'id': 7,
        'conjuntoId': '900',
        'etiqueta': 'Salvavidas 1',
        'roles': ['SALVAVIDAS'],
        'advertencias': [
          'Pedro no tiene un curso de salvamento acuático vigente.',
          ' ',
        ],
      });
      expect(plaza.advertencias, [
        'Pedro no tiene un curso de salvamento acuático vigente.',
      ]);
      final sinAviso = NecesidadOperario.fromJson({
        'id': 8,
        'conjuntoId': '900',
        'etiqueta': 'Aseo 1',
      });
      expect(sinAviso.advertencias, isEmpty);
    });
  });
}
