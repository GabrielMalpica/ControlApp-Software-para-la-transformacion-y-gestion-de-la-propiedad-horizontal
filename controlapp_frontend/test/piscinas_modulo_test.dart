import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/corregir_medicion_page.dart';
import 'package:flutter_application_1/pages/piscinas/modulo/modulo_piscinas.dart';
import 'package:flutter_application_1/pages/piscinas/piscinas_modulo_page.dart';

/// Hace dos horas: siempre dentro de los 45 días que se pueden corregir.
final _fecha = DateTime.now().toUtc().subtract(const Duration(hours: 2));

Map<String, dynamic> _parametro(
  int id,
  String nombre,
  String unidad,
  num valor, {
  num? minimo,
  num? maximo,
  String? lado,
}) => {
  'parametroId': id,
  'codigo': nombre.toUpperCase(),
  'nombre': nombre,
  'unidad': unidad,
  'rango': {'minimo': minimo, 'maximo': maximo},
  'valor': valor,
  'semaforo': lado == null ? 'VERDE' : 'AMARILLO',
  'lado': lado,
  'fechaHora': _fecha.toIso8601String(),
};

Map<String, dynamic> _medicion(int id, {bool anulada = false}) => {
  'id': id,
  'piscinaId': 4,
  'fechaHora': _fecha.toIso8601String(),
  'medidaPor': 'Ana Pérez',
  'semaforo': 'AMARILLO',
  'anulada': anulada,
  'resultados': [
    {
      'parametroId': 1,
      'parametro': 'pH',
      'unidad': 'pH',
      'estadoDato': 'MEDIDO',
      'valor': '7.4',
      'semaforo': 'VERDE',
      'rango': {'minimo': 7.2, 'maximo': 7.8},
    },
    {
      'parametroId': 2,
      'parametro': 'Cloro libre',
      'unidad': 'mg/L',
      'estadoDato': 'MEDIDO',
      'valor': '0.6',
      'semaforo': 'AMARILLO',
      'rango': {'minimo': 1, 'maximo': 3},
    },
  ],
};

Map<String, dynamic> _hoy(int id, String nombre, {int amarillas = 0}) => {
  'id': id,
  'nombre': nombre,
  'tipo': 'PISCINA',
  'conjuntoId': '900',
  'conjuntoNombre': 'Conjunto Sol',
  'lugar': 'Zonas comunes / $nombre',
  'estadoOperativo': 'HABILITADA',
  'semaforo': amarillas > 0 ? 'AMARILLO' : 'VERDE',
  'alertasRojas': 0,
  'alertasAmarillas': amarillas,
  'medidaHoy': true,
  'tomasHoy': {'previstas': 1, 'hechas': 1, 'pendientes': 0, 'vencidas': 0},
};

class _ApiFalsa extends PiscinasApi {
  _ApiFalsa({this.sinPiscinas = false});

  final bool sinPiscinas;
  final resumenes = <int>[];
  Map<String, dynamic>? correccion;

  @override
  Future<List<PiscinaHoy>> hoy({String? conjuntoId}) async => sinPiscinas
      ? []
      : [
          PiscinaHoy.fromJson(_hoy(3, 'Piscina niños')),
          PiscinaHoy.fromJson(_hoy(4, 'Piscina adultos', amarillas: 1)),
        ];

  @override
  Future<List<ConjuntoPiscinas>> conjuntos() async => [
    ConjuntoPiscinas.fromJson({
      'nit': '900',
      'nombre': 'Conjunto Sol',
      'servicioPiscina': true,
      'piscinas': <Map<String, dynamic>>[],
      'quimicosBajos': [
        if (!sinPiscinas)
          {
            'insumoId': 7,
            'nombre': 'Ácido muriático',
            'unidad': 'L',
            'cantidad': 23.5,
            'minimo': 30,
          },
      ],
    }),
  ];

  @override
  Future<List<Map<String, dynamic>>> productos() async => [
    {
      'id': 1,
      'insumoId': 7,
      'nombre': 'Ácido muriático',
      'unidadInventario': 'L',
      'activo': true,
      'existencias': [
        {
          'conjuntoId': '900',
          'cantidad': 23.5,
          'reservado': 0.1785,
          'disponible': 23.3215,
        },
      ],
    },
    {
      'id': 2,
      'insumoId': 8,
      'nombre': 'Producto retirado',
      'unidadInventario': 'kg',
      'activo': false,
    },
  ];

  @override
  Future<List<Map<String, dynamic>>> necesidadesQuimicos() async => [];

  @override
  Future<ResumenPiscina> resumen(int piscinaId) async {
    resumenes.add(piscinaId);
    return ResumenPiscina.fromJson({
      'piscina': {
        'id': piscinaId,
        'nombre': piscinaId == 4 ? 'Piscina adultos' : 'Piscina niños',
        'tipo': 'PISCINA',
        'conjuntoId': '900',
        'conjuntoNombre': 'Conjunto Sol',
        'lugar': 'Zonas comunes',
        'estadoOperativo': 'HABILITADA',
      },
      'semaforo': 'AMARILLO',
      'ultimaMedicion': {
        'fechaHora': _fecha.toIso8601String(),
        'medidaPor': 'Ana Pérez',
      },
      'parametros': [
        _parametro(1, 'pH', 'pH', 7.4, minimo: 7.2, maximo: 7.8),
        _parametro(
          2,
          'Cloro libre',
          'mg/L',
          0.6,
          minimo: 1,
          maximo: 3,
          lado: 'BAJO',
        ),
      ],
      'alertas': [
        {
          'id': 9,
          'tipo': 'PARAMETRO',
          'nivel': 'AMARILLO',
          'parametro': 'Cloro libre',
          'unidad': 'mg/L',
          'mensaje': 'Cloro libre: Por debajo del mínimo (1).',
          'valor': 0.6,
          'minimo': 1,
          'maximo': 3,
          'lado': 'BAJO',
          'abiertaEn': _fecha.toIso8601String(),
          'tratamiento': 'PENDIENTE_APROBACION',
        },
      ],
      'quimicosBajos': [
        {
          'insumoId': 7,
          'nombre': 'Ácido muriático',
          'unidad': 'L',
          'cantidad': 23.5,
          'minimo': 30,
        },
      ],
      'mediciones': [_medicion(50)],
    });
  }

  @override
  Future<List<SerieParametro>> tendencia({
    required int piscinaId,
    String? mes,
    DateTime? desde,
    DateTime? hasta,
    int? parametroId,
  }) async => [];

  @override
  Future<List<Map<String, dynamic>>> alertas({
    int? piscinaId,
    bool soloAbiertas = true,
  }) async => [];

  @override
  Future<List<Map<String, dynamic>>> tratamientos({
    int? piscinaId,
    String? estado,
  }) async => [];

  @override
  Future<Map<String, dynamic>> formularioMedicionCrudo(int id) async => {
    'piscina': {'id': id, 'tipo': 'PISCINA'},
    'parametros': [
      {
        'id': 1,
        'nombre': 'pH',
        'unidad': 'pH',
        'rango': {'minimo': 7.2, 'maximo': 7.8},
      },
      {
        'id': 2,
        'nombre': 'Cloro libre',
        'unidad': 'mg/L',
        'rango': {'minimo': 1, 'maximo': 3},
      },
      {'id': 3, 'nombre': 'Temperatura', 'unidad': '°C'},
    ],
  };

  @override
  Future<Map<String, dynamic>> corregirMedicion(
    int medicionId, {
    required String motivo,
    required List<LecturaCaptura> lecturas,
    Map<String, dynamic>? operacion,
    String? observaciones,
  }) async {
    correccion = {
      'id': medicionId,
      'motivo': motivo,
      'valores': [for (final l in lecturas) l.numero],
    };
    return {};
  }
}

Future<void> _abrir(
  WidgetTester tester,
  _ApiFalsa api, {
  Size tamano = const Size(1440, 1400),
  Set<String> sinPermiso = const {},
}) async {
  tester.view.physicalSize = tamano;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: PiscinasModuloPage(api: api, puede: (p) => !sinPermiso.contains(p)),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(() => initializeDateFormatting('es'));
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('en pantalla ancha abre el panel de la piscina que está peor', (
    tester,
  ) async {
    final api = _ApiFalsa();
    await _abrir(tester, api);

    expect(find.byType(MenuPiscinas), findsOneWidget);
    expect(find.text('Panel de control'), findsOneWidget);
    // La 4 tiene una alerta; la 3 no.
    expect(api.resumenes, [4]);
    expect(find.text('Piscina adultos'), findsWidgets);

    // Decimales con coma y el lado por el que se salió.
    expect(find.text('Calidad del agua'), findsOneWidget);
    expect(find.text('Por debajo del rango'), findsOneWidget);
    expect(find.text('Cloro libre por debajo del rango'), findsOneWidget);
    expect(find.text('0,6 mg/L · Mín. 1 mg/L'), findsOneWidget);
    expect(find.text('Corrección por autorizar'), findsOneWidget);
    expect(find.text('Quedan pocas existencias'), findsOneWidget);
    expect(find.text('Últimas mediciones'), findsOneWidget);
    // Una alerta de parámetro y un químico: lo mismo en la campana.
    expect(find.byTooltip('2 alertas abiertas'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('en el celular el menú va en un cajón', (tester) async {
    await _abrir(tester, _ApiFalsa(), tamano: const Size(375, 812));
    expect(find.byType(MenuPiscinas), findsNothing);
    expect(tester.takeException(), isNull);

    await tester.tap(find.byTooltip('Menú de piscinas'));
    await tester.pumpAndSettle();
    expect(find.byType(MenuPiscinas), findsOneWidget);

    await tester.tap(find.text('Ayuda'));
    await tester.pumpAndSettle();
    // El cajón se cierra y queda la sección elegida.
    expect(find.byType(MenuPiscinas), findsNothing);
    expect(find.text('Panel de control'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('Alertas muestra también los químicos por acabarse', (
    tester,
  ) async {
    await _abrir(tester, _ApiFalsa());
    await tester.tap(find.byTooltip('2 alertas abiertas'));
    await tester.pumpAndSettle();
    expect(find.text('Químicos por acabarse'), findsOneWidget);
    expect(find.textContaining('mínimo 30'), findsOneWidget);
  });

  testWidgets('Inventario redondea y no muestra productos retirados', (
    tester,
  ) async {
    await _abrir(tester, _ApiFalsa());
    await tester.tap(find.text('Inventario'));
    await tester.pumpAndSettle();
    expect(find.text('Ácido muriático'), findsOneWidget);
    expect(find.textContaining('23,32'), findsOneWidget);
    expect(find.textContaining('23,3215'), findsNothing);
    expect(find.text('Quedan pocas'), findsOneWidget);
    expect(find.text('Producto retirado'), findsNothing);
  });

  testWidgets('sin permiso de configurar no sale Configuración', (
    tester,
  ) async {
    await _abrir(tester, _ApiFalsa(), sinPermiso: {'piscinas.configurar'});
    expect(find.text('Configuración'), findsNothing);
    expect(find.text('Ayuda'), findsOneWidget);
  });

  testWidgets('sin piscinas invita a agregar la primera', (tester) async {
    await _abrir(tester, _ApiFalsa(sinPiscinas: true));
    expect(find.text('Aún no hay piscinas registradas'), findsOneWidget);
    expect(find.text('Agregar piscina'), findsOneWidget);
    expect(find.byTooltip('Sin alertas abiertas'), findsOneWidget);
  });

  test('de entrada: la recordada, la del conjunto o la que está peor', () {
    final hoy = [
      PiscinaHoy.fromJson(_hoy(3, 'Niños')),
      PiscinaHoy.fromJson(_hoy(4, 'Adultos', amarillas: 1)),
      PiscinaHoy.fromJson({..._hoy(5, 'Jacuzzi'), 'conjuntoId': '901'}),
    ];
    expect(ModuloPiscinas.inicial([])?.id, isNull);
    expect(ModuloPiscinas.inicial(hoy)?.id, 4);
    expect(ModuloPiscinas.inicial(hoy, recordada: 3)?.id, 3);
    expect(ModuloPiscinas.inicial(hoy, conjuntoId: '901')?.id, 5);
    // La recordada de otro conjunto no le gana al conjunto pedido.
    expect(ModuloPiscinas.inicial(hoy, recordada: 3, conjuntoId: '901')?.id, 5);
    // Un conjunto sin piscinas no deja el panel vacío.
    expect(ModuloPiscinas.inicial(hoy, conjuntoId: '999')?.id, 4);
  });

  group('corregir una medición', () {
    Future<_ApiFalsa> abrir(WidgetTester tester) async {
      tester.view.physicalSize = const Size(900, 2200);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final api = _ApiFalsa();
      await tester.pumpWidget(
        MaterialApp(
          home: CorregirMedicionPage(
            api: api,
            piscinaNombre: 'Piscina adultos',
            medicion: MedicionVista.fromJson(_medicion(50)),
          ),
        ),
      );
      await tester.pumpAndSettle();
      return api;
    }

    testWidgets('llega llena y pide el motivo', (tester) async {
      final api = await abrir(tester);
      expect(find.text('7,4'), findsOneWidget);
      expect(find.text('0,6'), findsOneWidget);
      // Un parámetro que hoy se mide y esa medición no traía.
      expect(find.text('¿Faltó alguno?'), findsOneWidget);
      expect(find.text('Temperatura'), findsOneWidget);

      await tester.tap(find.text('Guardar corrección'));
      await tester.pump();
      expect(api.correccion, isNull);
      expect(find.text('Escribe por qué se corrige.'), findsWidgets);
      await tester.pumpAndSettle(const Duration(seconds: 5));
    });

    testWidgets('dice qué alerta se crearía y guarda lo corregido', (
      tester,
    ) async {
      final api = await abrir(tester);
      expect(find.text('Qué se creará al guardar'), findsOneWidget);
      expect(
        find.text('Alerta de Cloro libre: 0,6 mg/L · rango 1 – 3 mg/L'),
        findsOneWidget,
      );

      await tester.enterText(
        find.ancestor(of: find.text('0,6'), matching: find.byType(TextField)),
        '1,6',
      );
      await tester.pump();
      expect(find.text('Qué se creará al guardar'), findsNothing);

      await tester.enterText(
        find.byType(TextField).first,
        'Se leyó mal el equipo',
      );
      await tester.tap(find.text('Guardar corrección'));
      await tester.pump();
      expect(api.correccion, {
        'id': 50,
        'motivo': 'Se leyó mal el equipo',
        'valores': [7.4, 1.6],
      });
      await tester.pumpAndSettle(const Duration(seconds: 5));
    });
  });

  test('una medición anulada o vieja no se corrige', () {
    final ahora = DateTime.now();
    expect(MedicionVista.fromJson(_medicion(1)).corregible(ahora), isTrue);
    expect(
      MedicionVista.fromJson(_medicion(1, anulada: true)).corregible(ahora),
      isFalse,
    );
    expect(
      MedicionVista.fromJson(
        _medicion(1),
      ).corregible(ahora.add(const Duration(days: 46))),
      isFalse,
    );
  });

  test('los números se leen como en Colombia', () {
    expect(numeroVisible('7.40'), '7,4');
    expect(numeroVisible(1200), '1.200');
    expect(numeroVisible(0.1 + 0.2), '0,3');
    expect(rangoVisible(null, 0.4), 'Máximo 0,4');
    expect(conMinuscula('Máximo 2 UNT'), 'máximo 2 UNT');
  });
}
