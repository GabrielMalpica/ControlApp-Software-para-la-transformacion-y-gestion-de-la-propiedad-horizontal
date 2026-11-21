import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_application_1/model/plan_esperanza_model.dart';

void main() {
  group('cronología del Plan Esperanza', () {
    test('lee ciclos, fases y estado de disponibilidad', () {
      final cronologia = PlanEsperanzaCronologia.fromJson({
        'conjuntoId': 'C-1',
        'conjuntoNombre': 'Conjunto Ejemplo',
        'fechaInicioContrato': '2026-09-01T00:00:00.000Z',
        'fechaFinContrato': '2027-08-31T00:00:00.000Z',
        'ciclos': [
          {
            'id': 20,
            'fechaInicio': '2026-09-01T00:00:00.000Z',
            'fechaFin': '2027-08-31T00:00:00.000Z',
            'fases': [
              {
                'id': 21,
                'clave': 'DIAGNOSTICO',
                'fechaInicio': '2026-09-01T00:00:00.000Z',
                'fechaProgramada': '2026-09-01T00:00:00.000Z',
                'mesObjetivo': 1,
                'completado': false,
                'disponible': true,
                'estado': 'EN_PROGRESO',
                'diagnosticos': [],
              },
            ],
          },
        ],
      });

      expect(cronologia.ciclos, hasLength(1));
      expect(cronologia.ciclos.single.fases.single.faseClave, 'DIAGNOSTICO');
      expect(cronologia.ciclos.single.fases.single.mesObjetivo, 1);
      expect(cronologia.ciclos.single.fases.single.disponible, isTrue);
      expect(cronologia.ciclos.single.fases.single.estado, 'EN_PROGRESO');
    });
  });
}
