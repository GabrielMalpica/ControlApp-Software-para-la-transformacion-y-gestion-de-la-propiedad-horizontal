import 'package:flutter_test/flutter_test.dart';

import 'package:flutter_application_1/model/inventario_item_model.dart';

void main() {
  test(
    'el inventario muestra lo reservado y lo libre solo si hay reservas',
    () {
      final conReserva = InventarioItemResponse.fromJson({
        'insumoId': 1,
        'nombre': 'Cloro granulado',
        'unidad': 'kg',
        'cantidad': 50,
        'reservado': 15,
      });
      expect(conReserva.reservado, 15);
      expect(conReserva.libre, 35);
      // La copia sin señal conserva la reserva.
      expect(
        InventarioItemResponse.fromJson(conReserva.toJson()).reservado,
        15,
      );

      final sinReserva = InventarioItemResponse.fromJson({
        'insumoId': 2,
        'nombre': 'Escoba',
        'unidad': 'UND',
        'cantidad': 4,
      });
      expect(sinReserva.reservado, isNull);
      expect(sinReserva.libre, isNull);
      expect(sinReserva.toJson().containsKey('reservado'), isFalse);
    },
  );
}
