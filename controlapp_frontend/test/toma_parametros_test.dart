import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:sembast/sembast_memory.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/inventario_item_model.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/model/tarea_model.dart';
import 'package:flutter_application_1/pages/cronograma/cerrar_actividad_page.dart';
import 'package:flutter_application_1/pages/piscinas/tomas_pendientes_page.dart';
import 'package:flutter_application_1/service/offline/cierre_tarea_offline_store.dart';
import 'package:flutter_application_1/service/offline/piscinas_sin_senal.dart';
import 'package:flutter_application_1/widgets/cerrar_tarea_sheet.dart';
import 'package:flutter_application_1/widgets/cronograma/actividad_card.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/piscinas/switch_toma_parametros.dart';

Map<String, dynamic> _formularioPiscina(
  int id,
  String nombre, {
  bool yaRegistrada = false,
  bool conParametros = true,
}) => {
  'piscina': {'id': id, 'nombre': nombre, 'tipo': 'PISCINA'},
  'yaRegistrada': yaRegistrada,
  'parametros': conParametros
      ? [
          {
            'id': 1,
            'codigo': 'PH',
            'nombre': 'pH',
            'unidad': '',
            'rango': {'minimo': 7.2, 'maximo': 7.8},
          },
          {
            'id': 2,
            'codigo': 'CLORO_LIBRE',
            'nombre': 'Cloro libre',
            'unidad': 'mg/L',
          },
        ]
      : [],
};

/// Servidor falso del formulario de la toma.
class _ApiFalsa extends PiscinasApi {
  bool conSenal = true;
  final List<Map<String, dynamic>> tardias = [];
  List<Map<String, dynamic>> pendientes = [
    {
      'tareaId': 40,
      'descripcion': 'Toma de parámetros piscina',
      'estado': 'ASIGNADA',
      'motivo': 'VENCIDA_SIN_CERRAR',
      'fechaInicio': DateTime.now()
          .subtract(const Duration(days: 1))
          .toUtc()
          .toIso8601String(),
      'fechaFin': DateTime.now()
          .subtract(const Duration(hours: 23))
          .toUtc()
          .toIso8601String(),
      'conjunto': {'nit': '900', 'nombre': 'Conjunto Las Palmas'},
      'lugar': 'Zona húmeda › Piscina adultos',
      'operarios': [
        {'id': '10', 'nombre': 'María Gómez'},
      ],
      'piscinasFaltantes': [
        {'id': 3, 'nombre': 'Piscina adultos'},
      ],
    },
  ];

  @override
  Future<Map<String, dynamic>> tomasPendientes({
    String? conjuntoId,
    int? piscinaId,
    DateTime? desde,
    DateTime? hasta,
  }) async => {'total': pendientes.length, 'pendientes': pendientes};

  @override
  Future<Map<String, dynamic>> registrarTomaTardia(
    Map<String, dynamic> datos,
  ) async {
    tardias.add(datos);
    pendientes = [];
    return {'ok': true};
  }

  List<Map<String, dynamic>> piscinas = [
    _formularioPiscina(3, 'Piscina adultos'),
  ];

  @override
  Future<Map<String, dynamic>> formularioTomaCrudo(int tareaId) async {
    if (!conSenal) throw TimeoutException('sin red');
    return {
      'tarea': {'id': tareaId},
      'piscinas': piscinas,
    };
  }
}

TareaModel _tarea({bool conToma = true}) => TareaModel(
  id: 40,
  descripcion: 'Toma de parámetros piscina',
  fechaInicio: DateTime(2026, 12, 14, 8),
  fechaFin: DateTime(2026, 12, 14, 9),
  duracionMinutos: 60,
  borrador: false,
  estado: 'ASIGNADA',
  tipo: 'PREVENTIVA',
  ubicacionId: 1,
  elementoId: 5,
  ubicacionNombre: 'Zona húmeda',
  elementoNombre: 'Piscina adultos',
  operariosIds: const ['10'],
  operariosNombres: const ['María Gómez'],
  requiereTomaParametros: conToma,
  piscinasToma: conToma
      ? [PiscinaDeTarea(id: 3, nombre: 'Piscina adultos', tipo: 'PISCINA')]
      : const [],
);

void main() {
  setUpAll(() async {
    await initializeDateFormatting('es');
  });

  group('modelo de la toma', () {
    test('textos para el gerente: plurales, pH y profundidad', () {
      expect(
        cuantos(1, 'toma pendiente', 'tomas pendientes'),
        '1 toma pendiente',
      );
      expect(
        cuantos(13, 'toma pendiente', 'tomas pendientes'),
        '13 tomas pendientes',
      );
      expect(etiquetaEstado('REDUCTOR_PH'), 'Reductor pH');

      expect(unidadVisible('pH', 'pH'), isEmpty);
      expect(unidadVisible('Cloro libre', 'mg/L'), 'mg/L');

      expect(textoProfundidad(), isNull);
      expect(textoProfundidad(promedio: '1.4'), 'promedio 1.4 m');
      expect(
        textoProfundidad(minima: '1.2', maxima: '1.6', promedio: '1.4'),
        '1.2 a 1.6 m · promedio 1.4 m',
      );
    });

    test('la bitácora se resume en una línea para la revisión', () {
      final b = BitacoraOperacion();
      expect(b.resumen, isEmpty);

      b
        ..banistas = '22'
        ..retrolavado = true
        ..retrolavadoMin = '6'
        ..horasBomba = '8'
        ..aguaReposicionM3 = '1,5'
        ..fondoVisible = true
        ..mantenimientos = 'Limpieza de canastillas';
      expect(
        b.resumen,
        '22 bañistas · retrolavado 6 min · bomba 8 h · '
        '1.5 m³ de agua repuesta · fondo visible · '
        'mantenimiento: Limpieza de canastillas',
      );

      final sinRetrolavado = BitacoraOperacion()..retrolavado = false;
      expect(sinRetrolavado.resumen, 'sin retrolavado');
    });

    test('"No se pudo medir" exige motivo; el valor medido no', () {
      final c = CapturaTomaPiscina(
        FormularioPiscinaToma.fromJson(_formularioPiscina(3, 'Adultos')),
      );
      expect(erroresToma([c]), hasLength(2));

      c.lecturas[0].valor = '7,4';
      c.lecturas[1].estado = EstadoDato.noMedido;
      expect(erroresToma([c]).single, contains('Escriba por qué'));

      c.lecturas[1].motivo = 'Se acabó el reactivo';
      expect(erroresToma([c]), isEmpty);
      expect(c.lecturas[0].dentroDelRango, isTrue);

      final json = c.toJson();
      expect(json['piscinaId'], 3);
      expect(json['resultados'], [
        {'parametroId': 1, 'estadoDato': 'MEDIDO', 'valor': 7.4},
        {
          'parametroId': 2,
          'estadoDato': 'NO_MEDIDO',
          'motivo': 'Se acabó el reactivo',
        },
      ]);
      expect(json.containsKey('operacion'), isFalse);
    });

    test('la bitácora valida números y viaja solo si tiene algo', () {
      final c = CapturaTomaPiscina(
        FormularioPiscinaToma.fromJson(_formularioPiscina(3, 'Adultos')),
      );
      c.lecturas[0].valor = '7.5';
      c.lecturas[1].valor = '1.2';
      c.bitacora.banistas = '12.5';
      expect(erroresToma([c]).single, contains('Bañistas'));

      c.bitacora
        ..banistas = '12'
        ..horasBomba = '8'
        ..retrolavado = true
        ..retrolavadoMin = '5'
        ..averias = 'Fuga en la bomba';
      expect(erroresToma([c]), isEmpty);
      expect(c.toJson()['operacion'], {
        'banistas': 12,
        'retrolavado': true,
        'retrolavadoMin': 5,
        'horasBomba': 8,
        'averias': 'Fuga en la bomba',
      });
    });

    test('el cierre no lleva piscinas ya registradas ni sin parámetros', () {
      final lista = [
        CapturaTomaPiscina(
          FormularioPiscinaToma.fromJson(_formularioPiscina(3, 'Adultos')),
        ),
        CapturaTomaPiscina(
          FormularioPiscinaToma.fromJson(
            _formularioPiscina(4, 'Niños', yaRegistrada: true),
          ),
        ),
        CapturaTomaPiscina(
          FormularioPiscinaToma.fromJson(
            _formularioPiscina(5, 'Jacuzzi', conParametros: false),
          ),
        ),
      ];
      lista[0].lecturas[0].valor = '7.4';
      lista[0].lecturas[1].valor = '1.5';
      // La piscina sin parámetros no bloquea el cierre.
      expect(erroresToma([lista[0], lista[2]]), isEmpty);
      final toma = tomaParaCierre(lista)!;
      expect(toma.map((t) => t['piscinaId']), [3]);
      expect(tomaParaCierre([lista[1], lista[2]]), isNull);
    });

    test('el interruptor solo cubre la piscina del área o de su zona', () {
      final piscinas = [
        PiscinaResumen.fromJson({
          'id': 3,
          'nombre': 'Adultos',
          'activo': true,
          'elementoId': 11,
          'zonaId': 10,
        }),
        PiscinaResumen.fromJson({
          'id': 4,
          'nombre': 'Niños',
          'activo': true,
          'elementoId': 12,
          'zonaId': 10,
        }),
      ];
      expect(
        SwitchTomaParametros.piscinasDelLugar(piscinas, 11).map((p) => p.id),
        [3],
      );
      expect(
        SwitchTomaParametros.piscinasDelLugar(piscinas, 10).map((p) => p.id),
        [3, 4],
      );
      expect(SwitchTomaParametros.piscinasDelLugar(piscinas, 99), isEmpty);
    });
  });

  group('cierre guiado con toma', () {
    late _ApiFalsa api;
    late PiscinasSinSenal piscinas;

    setUp(() async {
      SharedPreferences.setMockInitialValues({});
      final db = await newDatabaseFactoryMemory().openDatabase(
        'toma-${DateTime.now().microsecondsSinceEpoch}.db',
      );
      api = _ApiFalsa();
      piscinas = PiscinasSinSenal(
        api: api,
        store: CierreTareaOfflineStore.conBase(db),
        usuarioActual: () async => '10',
      );
    });

    Future<CerrarTareaResult? Function()> abrir(
      WidgetTester tester,
      TareaModel tarea,
    ) async {
      tester.view.physicalSize = const Size(480, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      CerrarTareaResult? resultado;
      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: Center(
                child: ElevatedButton(
                  onPressed: () async {
                    resultado = await Navigator.of(context)
                        .push<CerrarTareaResult>(
                          MaterialPageRoute(
                            builder: (_) => CerrarActividadPage(
                              tarea: tarea,
                              usuarioActualId: '10',
                              piscinas: piscinas,
                            ),
                          ),
                        );
                  },
                  child: const Text('abrir'),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('abrir'));
      await tester.pumpAndSettle();
      return () => resultado;
    }

    testWidgets('pide los parámetros antes de las fotos y los envía', (
      tester,
    ) async {
      final resultado = await abrir(tester, _tarea());

      expect(find.text('Paso 1 de 3'), findsOneWidget);
      await tester.tap(find.text('Sí, la terminé'));
      await tester.pumpAndSettle();

      expect(find.text('Paso 2 de 4'), findsOneWidget);
      expect(find.text('Parámetros de la piscina'), findsOneWidget);
      expect(find.text('Piscina adultos'), findsOneWidget);

      // Vacío no avanza.
      await tester.tap(find.text('Siguiente: fotos'));
      await tester.pumpAndSettle();
      expect(find.text('Parámetros de la piscina'), findsOneWidget);

      await tester.enterText(
        find.widgetWithText(TextField, 'Resultado').first,
        '7.4',
      );
      await tester.pumpAndSettle();
      expect(find.text('Dentro del rango'), findsOneWidget);

      await tester.tap(find.text('No se pudo medir').last);
      await tester.pumpAndSettle();
      await tester.enterText(
        find.widgetWithText(TextField, '¿Por qué no se pudo medir?'),
        'Sin reactivo',
      );
      await tester.pumpAndSettle();

      await tester.tap(find.text('Siguiente: fotos'));
      await tester.pumpAndSettle();
      expect(find.text('Cuéntanos cómo quedó'), findsOneWidget);
      expect(find.text('Paso 3 de 4'), findsOneWidget);

      await tester.tap(find.text('Siguiente: revisar'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Piscina adultos: pH 7,4'), findsOneWidget);

      await tester.tap(find.text('Enviar cierre'));
      await tester.pumpAndSettle();

      final r = resultado();
      expect(r?.accion, 'COMPLETADA');
      expect(r?.tomaParametros, hasLength(1));
      final toma = r!.tomaParametros!.single;
      expect(toma['piscinaId'], 3);
      expect((toma['resultados'] as List).last, {
        'parametroId': 2,
        'estadoDato': 'NO_MEDIDO',
        'motivo': 'Sin reactivo',
      });
    });

    testWidgets('sin el check no hay paso de la piscina', (tester) async {
      final resultado = await abrir(tester, _tarea(conToma: false));
      await tester.tap(find.text('Sí, la terminé'));
      await tester.pumpAndSettle();
      expect(find.text('Paso 2 de 3'), findsOneWidget);
      expect(find.text('Cuéntanos cómo quedó'), findsOneWidget);
      await tester.tap(find.text('Siguiente: revisar'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Enviar cierre'));
      await tester.pumpAndSettle();
      expect(resultado()?.tomaParametros, isNull);
    });

    testWidgets(
      'sin señal ni copia deja seguir sin la toma (queda pendiente)',
      (tester) async {
        api.conSenal = false;
        final resultado = await abrir(tester, _tarea());
        await tester.tap(find.text('Sí, la terminé'));
        await tester.pumpAndSettle();
        expect(
          find.text('No se pudo abrir el formulario de la piscina'),
          findsOneWidget,
        );
        await tester.tap(find.text('Seguir sin la toma'));
        await tester.pumpAndSettle();
        expect(find.text('Cuéntanos cómo quedó'), findsOneWidget);
        await tester.tap(find.text('Siguiente: revisar'));
        await tester.pumpAndSettle();
        expect(
          find.textContaining('Sin toma: queda pendiente'),
          findsOneWidget,
        );
        await tester.tap(find.text('Enviar cierre'));
        await tester.pumpAndSettle();
        expect(resultado()?.accion, 'COMPLETADA');
        expect(resultado()?.tomaParametros, isNull);
      },
    );

    test(
      'sin señal usa la copia guardada del formulario de la tarea',
      () async {
        final conSenal = await piscinas.formularioToma(40, const [3]);
        expect(conSenal.copiaDel, isNull);

        api.conSenal = false;
        final copia = await piscinas.formularioToma(40, const [3]);
        expect(copia.copiaDel, isNotNull);
        expect(copia.datos.single.nombre, 'Piscina adultos');
        expect(copia.datos.single.parametros, hasLength(2));

        // Una piscina de la que nunca se guardó copia: no hay formulario.
        await expectLater(
          piscinas.formularioToma(41, const [3, 9]),
          throwsA(isA<TimeoutException>()),
        );
      },
    );
  });

  testWidgets('la tarjeta dice "Falta la toma" si se cerró sin ella', (
    tester,
  ) async {
    final cerrada = _tarea().copyWith(estado: 'COMPLETADA');
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ActividadCard(
            tarea: cerrada,
            ahora: DateTime(2026, 12, 14, 10),
          ),
        ),
      ),
    );
    expect(find.text('Falta la toma'), findsOneWidget);
  });

  testWidgets('el gerente registra una toma atrasada y cierra la actividad', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(480, 1800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final api = _ApiFalsa();
    await tester.pumpWidget(
      MaterialApp(
        home: TomasPendientesPage(
          api: api,
          cargarInventario: (nit) async => [
            InventarioItemResponse.fromJson({
              'insumoId': 31,
              'nombre': 'Cloro granulado',
              'unidad': 'kg',
              'cantidad': 45,
            }),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Conjunto Las Palmas'), findsOneWidget);
    expect(find.text('Vencida sin cerrar'), findsWidgets);
    expect(find.text('Falta: Piscina adultos'), findsOneWidget);

    await tester.tap(find.text('Registrar toma'));
    await tester.pumpAndSettle();
    expect(find.text('Registrar toma atrasada'), findsOneWidget);

    // Sin motivo no guarda.
    final guardar = find.text('Guardar toma');
    await tester.scrollUntilVisible(
      guardar,
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(guardar);
    await tester.pumpAndSettle();
    expect(api.tardias, isEmpty);
    expect(find.textContaining('Escribe por qué'), findsWidgets);
    // El aviso flotante tapa el botón; se quita para seguir.
    ScaffoldMessenger.of(
      tester.element(find.byType(Scaffold).last),
    ).hideCurrentSnackBar();
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(
      find.text('Se anotó en papel'),
      -300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('Se anotó en papel'));
    await tester.scrollUntilVisible(
      find.widgetWithText(TextField, 'Resultado').at(1),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.enterText(
      find.widgetWithText(TextField, 'Resultado').at(0),
      '7.6',
    );
    await tester.enterText(
      find.widgetWithText(TextField, 'Resultado').at(1),
      '1.1',
    );
    await tester.pumpAndSettle();

    // Los químicos usados ese día salen del inventario del conjunto.
    final agregar = find.text('Agregar químico usado');
    await tester.scrollUntilVisible(
      agregar,
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(agregar);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Químico o insumo'));
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining('Cloro granulado (hay 45').last);
    await tester.pumpAndSettle();
    final cantidad = find.widgetWithText(TextField, 'Cantidad (kg)');
    await tester.enterText(cantidad, '50');
    await tester.pumpAndSettle();
    expect(find.textContaining('No alcanza Cloro granulado'), findsOneWidget);
    await tester.enterText(cantidad, '1,5');
    await tester.pumpAndSettle();
    expect(find.textContaining('No alcanza'), findsNothing);

    await tester.scrollUntilVisible(
      guardar,
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.ensureVisible(guardar);
    await tester.pumpAndSettle();
    await tester.tap(guardar);
    await tester.pumpAndSettle();

    final enviado = api.tardias.single;
    expect(enviado['tareaId'], 40);
    expect(enviado['piscinaId'], 3);
    expect(enviado['motivoTardia'], 'Se anotó en papel');
    expect(enviado['medidaPorId'], '10');
    expect(enviado['cerrarTarea'], isTrue);
    expect(enviado['fechaHora'], isA<String>());
    expect(enviado['insumosUsados'], [
      {'insumoId': 31, 'cantidad': 1.5},
    ]);

    // Vuelve a la lista, que ya no tiene pendientes.
    expect(find.text('Todo al día'), findsOneWidget);
  });
}
