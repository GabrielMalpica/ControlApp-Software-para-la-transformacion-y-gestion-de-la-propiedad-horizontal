import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';

import 'package:flutter_application_1/api/plan_esperanza_api.dart';
import 'package:flutter_application_1/utils/pickers/selected_upload_file.dart';

final _jpeg = Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
final _png = Uint8List.fromList([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, //
]);
final _heic = Uint8List.fromList([
  0, 0, 0, 0x18, ...'ftypheic'.codeUnits, 0, 0, 0, 0, //
]);

void main() {
  group('tipoFotoDiagnostico', () {
    test(
      'foto de la cámara web: el tipo sale de los bytes, nunca octet-stream',
      () {
        final r = tipoFotoDiagnostico(
          SelectedUploadFile(name: 'image', bytes: _jpeg),
        );
        expect(r.tipo.mimeType, 'image/jpeg');
        expect(r.nombre, 'image.jpg');
      },
    );

    test('el nombre sigue al contenido aunque diga otra cosa', () {
      final r = tipoFotoDiagnostico(
        SelectedUploadFile(name: 'captura.png', bytes: _jpeg),
      );
      expect(r.tipo.mimeType, 'image/jpeg');
      expect(r.nombre, 'captura.jpg');
    });

    test('PNG con bytes queda como PNG', () {
      final r = tipoFotoDiagnostico(
        SelectedUploadFile(name: 'pantallazo.png', bytes: _png),
      );
      expect(r.tipo.mimeType, 'image/png');
      expect(r.nombre, 'pantallazo.png');
    });

    test('foto de la app (solo ruta): el tipo sale de la extensión', () {
      final r = tipoFotoDiagnostico(
        const SelectedUploadFile(
          name: 'scaled_1000.jpg',
          path: '/data/cache/scaled_1000.jpg',
        ),
      );
      expect(r.tipo.mimeType, 'image/jpeg');
      expect(r.nombre, 'scaled_1000.jpg');
    });

    test('sin nombre ni tipo conocido se manda como JPG', () {
      final r = tipoFotoDiagnostico(
        const SelectedUploadFile(name: '', path: '/tmp/x'),
      );
      expect(r.tipo.mimeType, 'image/jpeg');
      expect(r.nombre, 'foto.jpg');
    });
  });

  group('fotoNoAdmitida', () {
    test('JPG y PNG se pueden subir', () {
      expect(
        fotoNoAdmitida(SelectedUploadFile(name: 'a.jpg', bytes: _jpeg)),
        isNull,
      );
      expect(
        fotoNoAdmitida(SelectedUploadFile(name: 'a.png', bytes: _png)),
        isNull,
      );
    });

    test('HEIC que el navegador no convirtió se avisa al elegirla', () {
      final mensaje = fotoNoAdmitida(
        SelectedUploadFile(name: 'IMG_0001.HEIC', bytes: _heic),
      );
      expect(mensaje, contains('HEIC'));
    });

    test('en la app (sin bytes) no se bloquea: la cámara entrega JPG', () {
      expect(
        fotoNoAdmitida(
          const SelectedUploadFile(name: 'foto.jpg', path: '/x/foto.jpg'),
        ),
        isNull,
      );
    });
  });
}
