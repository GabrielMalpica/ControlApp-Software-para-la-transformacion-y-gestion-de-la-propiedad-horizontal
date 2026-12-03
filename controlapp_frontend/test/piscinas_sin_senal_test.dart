import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:sembast/sembast_memory.dart';

import 'package:flutter_application_1/api/piscinas_api.dart';
import 'package:flutter_application_1/model/medicion_pendiente_model.dart';
import 'package:flutter_application_1/model/cierre_tarea_pendiente_model.dart';
import 'package:flutter_application_1/service/offline/cierre_tarea_offline_store.dart';
import 'package:flutter_application_1/service/offline/piscinas_sin_senal.dart';

/// Servidor falso: responde mientras [conSenal] y si no, falla como sin red.
class _ApiFalsa extends PiscinasApi {
  bool conSenal = true;

  @override
  Future<List<Map<String, dynamic>>> listarCrudo() async {
    if (!conSenal) throw TimeoutException('sin red');
    return [
      {'id': 3, 'nombre': 'Piscina adultos', 'activo': true},
    ];
  }

  @override
  Future<Map<String, dynamic>> formularioMedicionCrudo(int id) async {
    if (!conSenal) throw TimeoutException('sin red');
    return {
      'piscina': {'id': id},
      'parametros': [
        {'id': 1, 'codigo': 'PH', 'nombre': 'pH', 'unidad': 'pH'},
      ],
    };
  }
}

void main() {
  late CierreTareaOfflineStore store;
  late _ApiFalsa api;
  late PiscinasSinSenal piscinas;

  setUp(() async {
    final db = await newDatabaseFactoryMemory().openDatabase('piscinas.db');
    store = CierreTareaOfflineStore.conBase(db);
    api = _ApiFalsa();
    piscinas = PiscinasSinSenal(
      api: api,
      store: store,
      usuarioActual: () async => '7',
    );
  });

  test(
    'con señal guarda la copia; sin señal la usa y dice de cuándo es',
    () async {
      await piscinas.precargar();

      api.conSenal = false;
      final lista = await piscinas.misPiscinas();
      expect(lista.copiaDel, isNotNull);
      expect(lista.datos.single['nombre'], 'Piscina adultos');

      final formulario = await piscinas.formulario(3);
      expect(formulario.copiaDel, isNotNull);
      expect((formulario.datos['parametros'] as List).length, 1);
    },
  );

  test('sin señal y sin copia guardada muestra el error', () async {
    api.conSenal = false;
    await expectLater(piscinas.formulario(9), throwsA(isA<TimeoutException>()));
  });

  test('la medición guardada conserva resultados, hora y fotos', () async {
    final m = MedicionPendiente(
      clienteMedicionId: 'med-3-1',
      usuarioId: '7',
      piscinaId: 3,
      piscinaNombre: 'Piscina adultos',
      resultados: const [
        {'parametroId': 1, 'estadoDato': 'MEDIDO', 'valor': 0},
      ],
      fechaHoraLocal: DateTime(2026, 12, 2, 7, 15),
      fechaHoraEstimada: DateTime(2026, 12, 2, 7, 16),
      fotos: const [EvidenciaPendiente(nombre: 'kit.jpg', path: '/x/kit.jpg')],
      creadoEn: DateTime(2026, 12, 2, 7, 15),
    );
    await store.guardarMedicion(m);
    final leida = (await store.listarMediciones(usuarioId: '7')).single;
    expect(leida.resultados.single['valor'], 0);
    expect(leida.fechaHoraLocal, m.fechaHoraLocal);
    expect(leida.fechaHoraEstimada, m.fechaHoraEstimada);
    expect(leida.fotos.single.path, '/x/kit.jpg');
    expect(leida.estadoSync, CierreSyncEstado.pendiente);
    expect(await store.contarSinEnviar(usuarioId: '7'), 1);
  });
}
