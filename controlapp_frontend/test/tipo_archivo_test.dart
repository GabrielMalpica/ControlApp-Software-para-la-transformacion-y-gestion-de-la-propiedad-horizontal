import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_application_1/service/app_constants.dart';
import 'package:flutter_application_1/service/archivo_remoto_service.dart';
import 'package:flutter_application_1/utils/evidence_utils.dart';
import 'package:flutter_application_1/widgets/archivos/tipo_archivo.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

final pdf = Uint8List.fromList('%PDF-1.7\n%âãÏÓ\n'.codeUnits);
final jpg = Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
final png = Uint8List.fromList([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, //
]);
final webp = Uint8List.fromList('RIFF\x00\x00\x00\x00WEBPVP8 '.codeUnits);
final gif = Uint8List.fromList('GIF89a\x01\x00'.codeUnits);
final zip = Uint8List.fromList([0x50, 0x4b, 0x03, 0x04, 0, 0]);

void main() {
  group('detectarTipoArchivo', () {
    test('reconoce por los primeros bytes', () {
      expect(mimePorFirma(pdf), 'application/pdf');
      expect(mimePorFirma(jpg), 'image/jpeg');
      expect(mimePorFirma(png), 'image/png');
      expect(mimePorFirma(webp), 'image/webp');
      expect(mimePorFirma(gif), 'image/gif');
      expect(mimePorFirma(zip), isNull);
      expect(mimePorFirma(Uint8List(0)), isNull);
    });

    test('los bytes mandan sobre el Content-Type y el nombre', () {
      expect(
        detectarTipoArchivo(
          bytes: pdf,
          contentType: 'image/jpeg',
          nombre: 'foto.jpg',
        ),
        TipoArchivo.pdf,
      );
      expect(
        detectarTipoArchivo(bytes: jpg, contentType: 'application/pdf'),
        TipoArchivo.imagen,
      );
      // Bytes desconocidos: no se intenta pintarlos aunque digan "imagen".
      expect(
        detectarTipoArchivo(bytes: zip, contentType: 'image/png'),
        TipoArchivo.otro,
      );
    });

    test('sin bytes usa el Content-Type y después la extensión', () {
      expect(
        detectarTipoArchivo(contentType: 'application/pdf; charset=binary'),
        TipoArchivo.pdf,
      );
      expect(detectarTipoArchivo(contentType: 'IMAGE/PNG'), TipoArchivo.imagen);
      expect(detectarTipoArchivo(nombre: 'Contrato.PDF'), TipoArchivo.pdf);
      expect(
        detectarTipoArchivo(nombre: 'https://x.co/a/foto.JPEG?v=2'),
        TipoArchivo.imagen,
      );
    });

    test('un enlace de Drive sin extensión no se da por imagen', () {
      const drive =
          'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view';
      expect(detectarTipoArchivo(nombre: drive), TipoArchivo.otro);
      expect(isLikelyImageEvidence(drive), isFalse);
      expect(isLikelyImageEvidence('https://x.co/evidencia.png'), isTrue);
    });
  });

  group('nombres de descarga', () {
    test('agrega la extensión que corresponde al contenido', () {
      expect(
        nombreParaDescarga(nombre: 'Comprobante de pago', mime: 'image/png'),
        'Comprobante de pago.png',
      );
      expect(
        nombreParaDescarga(nombre: 'contrato.pdf', mime: 'application/pdf'),
        'contrato.pdf',
      );
      expect(
        nombreParaDescarga(mime: 'application/pdf', base: 'archivo-2'),
        'archivo-2.pdf',
      );
      expect(
        nombreParaDescarga(nombre: 'a/b:c', mime: 'application/octet-stream'),
        'a-b-c',
      );
    });

    test('lee el nombre de Content-Disposition', () {
      expect(
        nombreDeContentDisposition(
          "attachment; filename=\"x.pdf\"; filename*=UTF-8''Contrato%20laboral.pdf",
        ),
        'Contrato laboral.pdf',
      );
      expect(
        nombreDeContentDisposition('inline; filename="cedula.pdf"'),
        'cedula.pdf',
      );
      expect(nombreDeContentDisposition(null), isNull);
      expect(nombreDeContentDisposition('inline'), isNull);
    });

    test('tamaño legible', () {
      expect(tamanoLegible(512), '512 B');
      expect(tamanoLegible(850 * 1024), '850 KB');
      expect(tamanoLegible((2.4 * 1024 * 1024).round()), '2,4 MB');
    });
  });

  group('ArchivoRemotoService', () {
    final propia = '${AppConstants.baseUrl}/evidencias/1AbCdEfGhIjKlMnOpQrStUv';

    test(
      'junta descargas simultáneas y manda la sesión solo al backend',
      () async {
        final pedidas = <Uri, Map<String, String>>{};
        final completer = Completer<http.Response>();
        var llamadas = 0;
        final servicio = ArchivoRemotoService(
          token: () async => 'tok',
          descargar: (uri, headers) {
            llamadas++;
            pedidas[uri] = headers;
            if (uri.toString() == propia) return completer.future;
            return Future.value(http.Response.bytes(jpg, 200));
          },
        );

        final a = servicio.obtener(propia);
        final b = servicio.obtener(propia);
        completer.complete(
          http.Response.bytes(
            pdf,
            200,
            headers: {'content-type': 'application/octet-stream'},
          ),
        );
        final ra = await a;
        final rb = await b;

        expect(llamadas, 1);
        expect(identical(ra, rb), isTrue);
        expect(ra.tipo, TipoArchivo.pdf);
        expect(ra.mime, 'application/pdf');
        expect(pedidas[Uri.parse(propia)]!['Authorization'], 'Bearer tok');

        await servicio.obtener('https://otro.sitio/foto.jpg');
        expect(
          pedidas[Uri.parse('https://otro.sitio/foto.jpg')]!.containsKey(
            'Authorization',
          ),
          isFalse,
        );

        // Ya en memoria: no se vuelve a bajar.
        await servicio.obtener(propia);
        expect(llamadas, 2);
      },
    );

    test(
      'un 404 da un mensaje claro y obtenerPrimero prueba la siguiente',
      () async {
        final servicio = ArchivoRemotoService(
          token: () async => null,
          descargar: (uri, _) async => uri.path.endsWith('/mala')
              ? http.Response('', 404)
              : http.Response.bytes(png, 200),
        );

        await expectLater(
          servicio.obtener('$propia/mala'),
          throwsA(
            isA<ArchivoNoDisponible>()
                .having((e) => e.status, 'status', 404)
                .having((e) => e.mensaje, 'mensaje', contains('no está')),
          ),
        );
        final archivo = await servicio.obtenerPrimero([
          '$propia/mala',
          '$propia/buena',
        ]);
        expect(archivo.tipo, TipoArchivo.imagen);
        expect(archivo.url, '$propia/buena');
      },
    );

    test('limpiar() olvida todo y la caché respeta su tope', () async {
      final grande = Uint8List(400)..setAll(0, png);
      var llamadas = 0;
      final servicio = ArchivoRemotoService(
        token: () async => null,
        maxBytesCache: 1000,
        descargar: (uri, _) async {
          llamadas++;
          return http.Response.bytes(grande, 200);
        },
      );
      await servicio.obtener('$propia/1');
      await servicio.obtener('$propia/2');
      await servicio.obtener('$propia/3'); // saca al /1 (el más viejo)
      expect(servicio.bytesEnCache, lessThanOrEqualTo(1000));
      expect(servicio.enCache('$propia/1'), isNull);
      expect(servicio.enCache('$propia/3'), isNotNull);

      servicio.limpiar();
      expect(servicio.bytesEnCache, 0);
      await servicio.obtener('$propia/3');
      expect(llamadas, 4);
    });
  });
}
