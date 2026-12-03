import 'package:flutter_test/flutter_test.dart';

import 'package:flutter_application_1/model/comercial_models.dart';
import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

TratamientoTributario _t(Map<String, dynamic> datos) =>
    TratamientoTributario.fromJson({
      'id': 1,
      'codigo': 'X',
      'nombre': 'X',
      ...datos,
    });

void main() {
  group('vista previa de totales (mismas reglas del backend)', () {
    test('caso de control del prototipo: 125.878 → 140.858', () {
      final t = _t({
        'modoAiu': 'ADICIONADO',
        'administracionPct': '10',
        'baseIva': 'AIU',
        'tarifaIvaPct': '19',
      });
      final r = calcularTotalesEstimados(
        [
          ItemEdicion(
            cantidad: '1',
            precioUnitario: '125878',
            tratamientoId: 1,
          ),
        ],
        {1: t},
      );
      expect(r.aiu, 12588);
      expect(r.iva, 2392);
      expect(r.total, 140858);
    });

    test('AIU incluido en el precio no se suma otra vez', () {
      final t = _t({
        'modoAiu': 'INCLUIDO',
        'administracionPct': '5',
        'imprevistosPct': '2',
        'utilidadPct': '3',
        'baseIva': 'UTILIDAD',
        'tarifaIvaPct': '19',
      });
      final r = calcularTotalesEstimados(
        [
          ItemEdicion(
            cantidad: '1',
            precioUnitario: '110000',
            tratamientoId: 1,
          ),
        ],
        {1: t},
      );
      expect(r.aiu, 10000);
      expect(r.iva, 570);
      expect(r.total, 110570);
    });

    test('conceptos sin tratamiento no se suman (el servidor los rechaza)', () {
      final r = calcularTotalesEstimados([
        ItemEdicion(cantidad: '2', precioUnitario: '1000'),
      ], const {});
      expect(r.total, 0);
    });
  });

  test('formato de pesos: símbolo adelante y punto de miles', () {
    expect(formatoPesos(140858), r'$140.858');
    expect(formatoPesos('125878.00'), r'$125.878');
    expect(formatoPesos(-1200), r'-$1.200');
    expect(formatoPesos(null), '—');
  });

  group('captura de mediciones', () {
    final parametro = ParametroMedicion.fromJson({
      'id': 1,
      'codigo': 'PH',
      'nombre': 'pH',
      'unidad': 'pH',
    });

    test('cero es un valor medido válido; vacío pide valor o "No medido"', () {
      final l = LecturaCaptura(parametro)..valor = '0';
      expect(l.error, isNull);
      expect(l.toJson(), {
        'parametroId': 1,
        'estadoDato': 'MEDIDO',
        'valor': 0,
      });
      l.valor = '';
      expect(l.error, isNotNull);
      l.estado = EstadoDato.noMedido;
      expect(l.error, isNull);
      expect(l.toJson(), {'parametroId': 1, 'estadoDato': 'NO_MEDIDO'});
    });

    test('acepta coma decimal y rechaza negativos', () {
      final l = LecturaCaptura(parametro)..valor = '7,4';
      expect(l.toJson()['valor'], 7.4);
      l.valor = '-1';
      expect(l.error, isNotNull);
    });
  });
}
