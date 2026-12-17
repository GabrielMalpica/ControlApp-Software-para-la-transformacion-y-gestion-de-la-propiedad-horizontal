import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/parametro_editor_page.dart';
import 'package:flutter_application_1/pages/piscinas/piscinas_inicio_page.dart';

Map<String, dynamic> _hoy(
  int id,
  String nombre, {
  String conjunto = '900',
  int rojas = 0,
  int previstas = 0,
  int hechas = 0,
}) => {
  'id': id,
  'nombre': nombre,
  'tipo': 'PISCINA',
  'conjuntoId': conjunto,
  'conjuntoNombre': 'Conjunto Sol',
  'lugar': 'Zonas comunes / Zona húmeda / $nombre',
  'estadoOperativo': 'HABILITADA',
  'semaforo': rojas > 0 ? 'ROJO' : 'VERDE',
  'alertasRojas': rojas,
  'alertasAmarillas': 0,
  'medidaHoy': hechas > 0,
  'tomasHoy': {
    'previstas': previstas,
    'hechas': hechas,
    'pendientes': previstas - hechas,
    'vencidas': 0,
  },
  'ultimaToma': {
    'id': id * 10,
    'fechaHora': '2026-12-14T13:00:00Z',
    'tardia': false,
    'medidaPor': 'Ana Pérez',
    'resultados': [
      {
        'parametroId': 1,
        'parametro': 'Cloro libre',
        'estadoDato': 'MEDIDO',
        'valor': rojas > 0 ? '0.2' : '1.5',
        'unidad': 'mg/L',
        'semaforo': rojas > 0 ? 'ROJO' : 'VERDE',
        'minimo': 1,
        'maximo': 3,
      },
    ],
  },
};

class _ApiFalsa extends PiscinasApi {
  @override
  Future<List<PiscinaHoy>> hoy({String? conjuntoId}) async => [
    PiscinaHoy.fromJson(_hoy(3, 'Piscina adultos', previstas: 1, hechas: 1)),
    PiscinaHoy.fromJson(_hoy(4, 'Jacuzzi', rojas: 1, previstas: 1)),
  ];

  @override
  Future<List<ConjuntoPiscinas>> conjuntos() async => [
    ConjuntoPiscinas.fromJson({
      'nit': '900',
      'nombre': 'Conjunto Sol',
      'servicioPiscina': true,
      'piscinas': [
        {'id': 3, 'nombre': 'Piscina adultos', 'activo': true},
        {'id': 4, 'nombre': 'Jacuzzi', 'activo': true},
      ],
    }),
    ConjuntoPiscinas.fromJson({
      'nit': '901',
      'nombre': 'Conjunto Luna',
      'servicioPiscina': true,
      'aviso':
          'Tiene el servicio de piscina, pero no hay piscinas registradas.',
      'piscinas': <Map<String, dynamic>>[],
    }),
    ConjuntoPiscinas.fromJson({
      'nit': '902',
      'nombre': 'Conjunto Estrella',
      'servicioPiscina': false,
      'piscinas': <Map<String, dynamic>>[],
    }),
  ];

  @override
  Future<Map<String, dynamic>> tomasPendientes({
    String? conjuntoId,
    int? piscinaId,
    DateTime? desde,
    DateTime? hasta,
  }) async => {'total': 2, 'pendientes': <Map<String, dynamic>>[]};
}

void main() {
  setUpAll(() => initializeDateFormatting('es'));

  group('ayudas puras', () {
    test(
      'el código del parámetro sale del nombre, sin tildes ni repetidos',
      () {
        expect(codigoDesdeNombre('Cloro libre', {}), 'CLORO_LIBRE');
        expect(codigoDesdeNombre('pH', {}), 'PH');
        expect(codigoDesdeNombre('Ácido cianúrico', {}), 'ACIDO_CIANURICO');
        expect(
          codigoDesdeNombre('Cloro libre', {'CLORO_LIBRE'}),
          'CLORO_LIBRE_2',
        );
        expect(codigoDesdeNombre('3 cloro', {}), 'P_3_CLORO');
        expect(
          RegExp(
            r'^[A-Z][A-Z0-9_]{1,40}$',
          ).hasMatch(codigoDesdeNombre('Temperatura del agua (°C)', {})),
          isTrue,
        );
      },
    );

    test('la barra del rango pinta crítico, fuera y bien en orden', () {
      final f = BarraRangoConfig.franjas(
        minimo: 1,
        maximo: 3,
        criticoMinimo: 0.5,
        criticoMaximo: 5,
      );
      expect(f.map((e) => e.$3), [
        'ROJO',
        'AMARILLO',
        'VERDE',
        'AMARILLO',
        'ROJO',
      ]);
      expect(f.first.$1, 0);
      expect(f.last.$2, 1);
      // Solo un máximo: verde desde el inicio.
      expect(BarraRangoConfig.franjas(maximo: 3).map((e) => e.$3), [
        'VERDE',
        'AMARILLO',
      ]);
      expect(BarraRangoConfig.franjas(), isEmpty);
    });

    test('la marca del valor queda dentro o fuera de la franja del rango', () {
      final dentro = BarraRango.escala(2, 1, 3)!;
      expect(dentro.marca, greaterThan(dentro.ini));
      expect(dentro.marca, lessThan(dentro.fin));
      final bajo = BarraRango.escala(0.2, 1, 3)!;
      expect(bajo.marca, lessThan(bajo.ini));
      expect(BarraRango.escala(2, null, null), isNull);
    });
  });

  testWidgets('inicio: piscinas de hoy, conjunto sin piscina y filtros', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1200, 2600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(
      MaterialApp(
        home: PiscinasInicioPage(api: _ApiFalsa(), puede: (_) => true),
      ),
    );
    await tester.pumpAndSettle();

    // Resumen.
    // Al día: 1 de 2 piscinas; tomas de hoy: 1 de 2 hechas.
    expect(find.text('1 de 2'), findsNWidgets(2));
    expect(find.text('Tomas atrasadas'), findsOneWidget);
    expect(find.textContaining('1 conjunto tiene el servicio'), findsOneWidget);

    // Tarjetas "Hoy".
    expect(find.text('Piscina adultos'), findsWidgets);
    expect(find.text('Toma de hoy hecha'), findsOneWidget);
    expect(find.text('Pendiente hoy'), findsOneWidget);
    expect(find.text('Fuera de rango'), findsOneWidget);
    expect(find.textContaining('Ana Pérez'), findsWidgets);

    // Conjunto con servicio y sin piscina sí sale; el que no tiene servicio no.
    expect(find.text('Conjunto Luna'), findsOneWidget);
    expect(
      find.text('Este conjunto no tiene piscinas registradas.'),
      findsOneWidget,
    );
    expect(find.text('Conjunto Estrella'), findsNothing);

    await tester.tap(find.text('Con alerta (1)'));
    await tester.pumpAndSettle();
    expect(find.text('Jacuzzi'), findsOneWidget);
    expect(find.text('Toma de hoy hecha'), findsNothing);
    expect(find.text('Conjunto Luna'), findsNothing);

    await tester.tap(find.text('Sin piscina (2)'));
    await tester.pumpAndSettle();
    expect(find.text('Conjunto Luna'), findsOneWidget);
    expect(find.text('Conjunto Estrella'), findsOneWidget);
    expect(find.text('Jacuzzi'), findsNothing);

    // La búsqueda filtra por conjunto.
    await tester.tap(find.text('Todas (2)'));
    await tester.enterText(find.byType(TextField), 'luna');
    await tester.pumpAndSettle();
    expect(find.text('Conjunto Sol'), findsNothing);
    expect(find.text('Conjunto Luna'), findsOneWidget);
  });
}
