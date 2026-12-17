import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/piscinas_reportes_page.dart';

Map<String, dynamic> _dia(String fecha, String estado, {int previstas = 1}) => {
  'fecha': fecha,
  'previstas': previstas,
  'hechas': estado == 'CUMPLIDO' ? 1 : 0,
  'tardias': estado == 'TARDIA' ? 1 : 0,
  'faltantes': estado == 'FALTO' ? 1 : 0,
  'pendientes': estado == 'PENDIENTE' ? 1 : 0,
  'mediciones': estado == 'FALTO' ? 0 : 1,
  'rojos': estado == 'CUMPLIDO' ? 1 : 0,
  'amarillos': 0,
  'estado': estado,
};

final _calendario = {
  'dias': ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'],
  'totales': {
    'previstas': 4,
    'hechas': 1,
    'tardias': 1,
    'faltantes': 1,
    'pendientes': 1,
    'mediciones': 3,
    'rojos': 1,
    'amarillos': 0,
    'cobertura': 66.7,
    'aTiempo': 33.3,
  },
  'piscinas': [
    {
      'id': 3,
      'nombre': 'Piscina adultos',
      'tipo': 'PISCINA',
      'conjuntoId': '900',
      'conjuntoNombre': 'Conjunto Sol',
      'dias': [
        _dia('2026-12-01', 'CUMPLIDO'),
        _dia('2026-12-02', 'TARDIA'),
        _dia('2026-12-03', 'FALTO'),
        _dia('2026-12-04', 'PENDIENTE'),
      ],
      'totales': {
        'previstas': 4,
        'hechas': 1,
        'tardias': 1,
        'faltantes': 1,
        'pendientes': 1,
        'mediciones': 3,
        'rojos': 1,
        'amarillos': 0,
        'cobertura': 66.7,
        'aTiempo': 33.3,
      },
      'desviacionesPorParametro': [
        {'parametro': 'Cloro libre', 'rojos': 1, 'amarillos': 0},
      ],
    },
  ],
};

class _ApiFalsa extends PiscinasApi {
  final pedidos = <String>[];

  @override
  Future<List<ConjuntoPiscinas>> conjuntos() async => [
    ConjuntoPiscinas.fromJson({
      'nit': '900',
      'nombre': 'Conjunto Sol',
      'servicioPiscina': true,
      'piscinas': [
        {'id': 3, 'nombre': 'Piscina adultos', 'activo': true},
      ],
    }),
  ];

  @override
  Future<CalendarioPiscinas> calendario({
    required String mes,
    String? conjuntoId,
    int? piscinaId,
  }) async {
    pedidos.add('calendario $mes ${conjuntoId ?? '-'} ${piscinaId ?? '-'}');
    return CalendarioPiscinas.fromJson(_calendario);
  }

  @override
  Future<List<SerieParametro>> tendencia({
    required int piscinaId,
    String? mes,
    DateTime? desde,
    DateTime? hasta,
    int? parametroId,
  }) async {
    pedidos.add('tendencia $piscinaId $mes');
    return [
      SerieParametro.fromJson({
        'parametroId': 1,
        'parametro': 'Cloro libre',
        'unidad': 'mg/L',
        'puntos': [
          {
            'fechaHora': '2026-12-01T13:00:00Z',
            'valor': 0.4,
            'semaforo': 'ROJO',
            'minimo': 1,
            'maximo': 3,
          },
          {
            'fechaHora': '2026-12-02T13:00:00Z',
            'valor': 1.6,
            'semaforo': 'VERDE',
            'minimo': 1,
            'maximo': 3,
            'tardia': true,
          },
        ],
      }),
    ];
  }
}

void main() {
  setUpAll(() => initializeDateFormatting('es'));

  test('los modelos del calendario leen totales, días y desviaciones', () {
    final c = CalendarioPiscinas.fromJson(_calendario);
    expect(c.totales.cobertura, 66.7);
    expect(c.piscinas.single.dias.map((d) => d.estado), [
      'CUMPLIDO',
      'TARDIA',
      'FALTO',
      'PENDIENTE',
    ]);
    expect(c.piscinas.single.desviaciones.single.parametro, 'Cloro libre');
    expect(estiloDia('FALTO').texto, 'Faltó');
    expect(estiloDia('OTRO').texto, 'Sin toma prevista');
    expect(mesClave(DateTime(2026, 3)), '2026-03');
  });

  testWidgets(
    'muestra el cumplimiento aparte de las desviaciones y abre la tendencia',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 2400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final api = _ApiFalsa();
      await tester.pumpWidget(
        MaterialApp(
          home: PiscinasReportesPage(
            api: api,
            puede: (_) => true,
            mesInicial: DateTime(2026, 12),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(api.pedidos, ['calendario 2026-12 - -']);
      expect(find.text('Cumplimiento'), findsOneWidget);
      expect(find.text('67 %'), findsOneWidget);
      expect(find.text('Desviaciones'), findsOneWidget);
      expect(find.text('1 fuera de rango · 0 en atención'), findsOneWidget);
      expect(find.text('Piscina adultos'), findsWidgets);
      expect(find.text('Libro (PDF)'), findsOneWidget);
      expect(find.text('Cartel del mes'), findsOneWidget);
      // Leyenda del calendario solo con los estados que aparecen.
      expect(find.text('Registrada después'), findsWidgets);
      expect(find.text('Medición sin actividad'), findsNothing);

      await tester.tap(find.text('Ver tendencia'));
      await tester.pumpAndSettle();
      expect(api.pedidos.last, 'tendencia 3 2026-12');
      expect(find.text('Tendencia del mes'), findsOneWidget);
      expect(find.text('Cloro libre (mg/L)'), findsOneWidget);
      expect(
        find.textContaining('2 lecturas · 1 fuera de rango'),
        findsOneWidget,
      );

      await tester.tap(find.byTooltip('Mes anterior'));
      await tester.pumpAndSettle();
      expect(api.pedidos.last, 'tendencia 3 2026-11');
    },
  );

  testWidgets('sin permiso de informes no ofrece descargar', (tester) async {
    tester.view.physicalSize = const Size(400, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        home: PiscinasReportesPage(
          api: _ApiFalsa(),
          puede: (_) => false,
          mesInicial: DateTime(2026, 12),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Libro (PDF)'), findsNothing);
    expect(find.text('Ver tendencia'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
