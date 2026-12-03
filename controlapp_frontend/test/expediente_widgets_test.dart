import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:flutter_application_1/api/expediente_api.dart';
import 'package:flutter_application_1/model/expediente_laboral_model.dart';
import 'package:flutter_application_1/pages/expedientes/expediente_laboral_page.dart';
import 'package:flutter_application_1/pages/expedientes/expedientes_page.dart';

/// Servidor falso: devuelve el expediente con las [acciones] dadas.
class _ApiFalsa extends ExpedienteApi {
  _ApiFalsa({
    this.puedeCargar = false,
    this.puedeAnular = false,
    this.puedePurgar = false,
    this.conAnulados = false,
  });

  final bool puedeCargar;
  final bool puedeAnular;
  final bool puedePurgar;
  final bool conAnulados;
  final List<Map<String, String?>> consultas = [];

  @override
  Future<ExpedienteLaboral> obtener(String usuarioId) async =>
      ExpedienteLaboral.fromJson({
        'persona': {
          'id': usuarioId,
          'nombre': 'Pedro Pérez',
          'rol': 'operario',
          'funciones': ['SALVAVIDAS'],
          'activo': true,
        },
        'resumen': {
          'obligatoriosTotal': 2,
          'obligatoriosCumplidos': 1,
          'pendientes': 1,
          'semaforo': 'ROJO',
        },
        'categorias': [
          {
            'categoria': 'CONTRATACION',
            'items': [
              {
                'tipo': {
                  'id': 1,
                  'codigo': 'CONTRATO_LABORAL',
                  'nombre': 'Contrato laboral firmado',
                  'categoria': 'CONTRATACION',
                },
                'obligatorio': true,
                'estado': 'CARGADO',
                'documentos': [
                  {
                    'id': 10,
                    'tipoDocumentoId': 1,
                    'version': 1,
                    'estado': 'VIGENTE',
                    'origen': 'EXPEDIENTE',
                    'estadoDocumento': 'CARGADO',
                    'nombreArchivo': 'contrato.pdf',
                    'mimeType': 'application/pdf',
                    'esEnlaceExterno': false,
                    'subidoPor': {'id': '1', 'nombre': 'Ana Gerente'},
                    'creadoEn': '2026-12-02T15:00:00.000Z',
                  },
                ],
              },
            ],
          },
          {
            'categoria': 'IDENTIFICACION_HOJA_VIDA',
            'items': [
              {
                'tipo': {
                  'id': 2,
                  'codigo': 'DOCUMENTO_IDENTIDAD',
                  'nombre': 'Documento de identidad',
                  'categoria': 'IDENTIFICACION_HOJA_VIDA',
                },
                'obligatorio': true,
                'estado': 'PENDIENTE',
                'documentos': <Object>[],
              },
            ],
          },
        ],
        'anulados': [
          if (conAnulados)
            {
              'id': 9,
              'tipoDocumentoId': 1,
              'version': 1,
              'estado': 'ANULADO',
              'origen': 'EXPEDIENTE',
              'nombreArchivo': 'viejo.pdf',
              'esEnlaceExterno': false,
              'tipoNombre': 'Contrato laboral firmado',
              'anulacion': {'motivo': 'Era de otra persona'},
            },
        ],
        'tiposDisponibles': <Object>[],
        'acciones': {
          'cargar': puedeCargar,
          'anular': puedeAnular,
          'purgar': puedePurgar,
        },
      });

  @override
  Future<ListaExpedientes> listar({
    String? q,
    String? filtro,
    String estado = 'activos',
  }) async {
    consultas.add({'q': q, 'filtro': filtro, 'estado': estado});
    return ListaExpedientes.fromJson({
      'contadores': {'total': 2, 'incompletos': 1, 'alDia': 1},
      'personas': [
        {
          'id': '1001',
          'nombre': 'Pedro Pérez',
          'rol': 'operario',
          'conjuntos': ['Bosque'],
          'resumen': {
            'obligatoriosTotal': 11,
            'obligatoriosCumplidos': 8,
            'semaforo': 'ROJO',
          },
        },
        if (filtro != 'incompletos')
          {
            'id': '1002',
            'nombre': 'Laura Gómez',
            'rol': 'supervisor',
            'activo': false,
            'resumen': {
              'obligatoriosTotal': 5,
              'obligatoriosCumplidos': 5,
              'semaforo': 'VERDE',
            },
          },
      ],
    });
  }
}

Future<void> _abrir(WidgetTester tester, Widget pagina) async {
  await tester.pumpWidget(MaterialApp(home: pagina));
  await tester.pumpAndSettle();
}

Future<List<String>> _opcionesDelMenu(WidgetTester tester) async {
  await tester.tap(find.byTooltip('Acciones de Contrato laboral firmado'));
  await tester.pumpAndSettle();
  final opciones = tester
      .widgetList<PopupMenuItem<String>>(find.byType(PopupMenuItem<String>))
      .map((o) => o.value!)
      .toList();
  await tester.tapAt(const Offset(5, 5));
  await tester.pumpAndSettle();
  return opciones;
}

void main() {
  group('ExpedienteLaboralPage', () {
    testWidgets('solo ver: sin agregar, adjuntar, reemplazar ni anular', (
      tester,
    ) async {
      await _abrir(
        tester,
        ExpedienteLaboralPage(usuarioId: '1001', api: _ApiFalsa()),
      );

      expect(find.text('Pedro Pérez'), findsOneWidget);
      expect(find.text('C.C. 1001 · Operario (Salvavidas)'), findsOneWidget);
      expect(find.text('1 de 2 obligatorios'), findsOneWidget);
      expect(find.text('Contratación'), findsOneWidget);
      expect(find.text('Al día'), findsOneWidget);
      expect(find.text('Pendiente'), findsOneWidget);
      expect(find.text('Agregar documento'), findsNothing);
      expect(find.text('Adjuntar'), findsNothing);
      expect(find.textContaining('Anulados'), findsNothing);

      expect(await _opcionesDelMenu(tester), ['ver', 'descargar', 'versiones']);
    });

    testWidgets('con cargar y anular aparecen sus acciones', (tester) async {
      await _abrir(
        tester,
        ExpedienteLaboralPage(
          usuarioId: '1001',
          api: _ApiFalsa(
            puedeCargar: true,
            puedeAnular: true,
            conAnulados: true,
          ),
        ),
      );

      expect(find.text('Agregar documento'), findsOneWidget);
      expect(find.text('Adjuntar'), findsOneWidget);
      expect(await _opcionesDelMenu(tester), [
        'ver',
        'descargar',
        'reemplazar',
        'editar',
        'versiones',
        'anular',
      ]);

      await tester.scrollUntilVisible(find.text('Anulados (1)'), 200);
      await tester.tap(find.text('Anulados (1)'));
      await tester.pumpAndSettle();
      expect(
        find.textContaining('motivo: Era de otra persona'),
        findsOneWidget,
      );
      expect(find.byTooltip('Purgar'), findsNothing);
    });

    testWidgets('purgar solo con su permiso', (tester) async {
      await _abrir(
        tester,
        ExpedienteLaboralPage(
          usuarioId: '1001',
          api: _ApiFalsa(
            puedeAnular: true,
            puedePurgar: true,
            conAnulados: true,
          ),
        ),
      );
      await tester.scrollUntilVisible(find.text('Anulados (1)'), 200);
      await tester.tap(find.text('Anulados (1)'));
      await tester.pumpAndSettle();
      expect(find.byTooltip('Purgar'), findsOneWidget);
    });

    testWidgets('el filtro Pendientes deja solo lo que falta', (tester) async {
      await _abrir(
        tester,
        ExpedienteLaboralPage(usuarioId: '1001', api: _ApiFalsa()),
      );
      await tester.tap(find.text('Pendientes (1)'));
      await tester.pumpAndSettle();
      expect(find.text('Documento de identidad'), findsOneWidget);
      expect(find.text('Contrato laboral firmado'), findsNothing);

      await tester.tap(find.text('Por actualizar (0)'));
      await tester.pumpAndSettle();
      expect(find.text('Nada en este filtro.'), findsOneWidget);
    });

    testWidgets('se lee con letra al 200 % y cumple las guías', (tester) async {
      final semantica = tester.ensureSemantics();
      await tester.pumpWidget(
        MaterialApp(
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: const TextScaler.linear(2)),
            child: child!,
          ),
          home: ExpedienteLaboralPage(
            usuarioId: '1001',
            api: _ApiFalsa(puedeCargar: true),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(find.text('Pedro Pérez'), findsOneWidget);
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
      semantica.dispose();
    });
  });

  group('ExpedientesPage', () {
    testWidgets('lista con semáforo, contadores y filtros', (tester) async {
      final api = _ApiFalsa();
      await _abrir(tester, ExpedientesPage(api: api));

      expect(find.text('Pedro Pérez'), findsOneWidget);
      expect(find.text('Operario · Bosque'), findsOneWidget);
      expect(find.text('8 de 11 obligatorios'), findsOneWidget);
      expect(find.text('Supervisor · Retirado'), findsOneWidget);
      expect(find.text('Incompletos (1)'), findsOneWidget);
      expect(api.consultas.last, {
        'q': '',
        'filtro': null,
        'estado': 'activos',
      });

      await tester.tap(find.text('Incompletos (1)'));
      await tester.pumpAndSettle();
      expect(api.consultas.last['filtro'], 'incompletos');
      expect(find.text('Laura Gómez'), findsNothing);

      await tester.tap(find.text('Retirados'));
      await tester.pumpAndSettle();
      expect(api.consultas.last['estado'], 'retirados');
    });
  });
}
