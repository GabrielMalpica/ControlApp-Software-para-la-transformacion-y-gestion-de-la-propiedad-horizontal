import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_application_1/service/app_constants.dart';
import 'package:flutter_application_1/service/archivo_remoto_service.dart';
import 'package:flutter_application_1/widgets/archivos/renderizador_pdf.dart';
import 'package:flutter_application_1/widgets/archivos/visor_archivo.dart';
import 'package:flutter_application_1/widgets/evidencia_gallery.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

final pngValido = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
);
final pdfBytes = Uint8List.fromList('%PDF-1.4\n'.codeUnits);

const idFoto = '1Foto_de_cierre_conjunto_xxxxxx';
const idPdf = '1Pqrs_soporte_en_pdf_yyyyyyyyyy';
String drive(String id) => 'https://drive.google.com/file/d/$id/view';

class _MotorUnaPagina implements RenderizadorPdf {
  @override
  Stream<PaginaPdf> paginas(
    Uint8List bytes, {
    required int anchoPx,
    int maxPaginas = 60,
  }) async* {
    yield PaginaPdf(
      numero: 1,
      total: 1,
      imagen: pngValido,
      ancho: 10,
      alto: 14,
    );
  }
}

void main() {
  late int descargas;

  setUp(() {
    descargas = 0;
    final base = '${AppConstants.baseUrl}/evidencias';
    ArchivoRemotoService.instance = ArchivoRemotoService(
      token: () async => 'tok',
      descargar: (uri, headers) async {
        descargas++;
        expect(headers['Authorization'], 'Bearer tok');
        if (uri.toString() == '$base/$idFoto') {
          return http.Response.bytes(pngValido, 200);
        }
        if (uri.toString() == '$base/$idPdf') {
          // Drive lo sirve con el tipo genérico: igual se reconoce.
          return http.Response.bytes(
            pdfBytes,
            200,
            headers: {'content-type': 'application/octet-stream'},
          );
        }
        return http.Response('', 404);
      },
    );
    DependenciasVisor.renderizadorPdf = _MotorUnaPagina.new;
  });

  tearDown(() {
    DependenciasVisor.restablecer();
    ArchivoRemotoService.instance = ArchivoRemotoService();
  });

  Future<void> pintar(WidgetTester tester, List<String> evidencias) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: EvidenciaGallery(evidencias: evidencias)),
      ),
    );
    await tester.pumpAndSettle();
  }

  testWidgets('un PDF no se pinta como foto: muestra el ícono PDF', (
    tester,
  ) async {
    await pintar(tester, [drive(idFoto), drive(idPdf)]);

    // Solo la foto crea una imagen; el PDF es un ícono con "PDF".
    expect(find.byType(Image), findsOneWidget);
    expect(find.text('PDF'), findsOneWidget);
    // El lector de pantalla dice qué es: "Abrir evidencia 2 de 2 … PDF".
    expect(
      find.bySemanticsLabel(
        RegExp(r'Abrir evidencia 2 de 2.*Documento PDF', dotAll: true),
      ),
      findsOneWidget,
    );
    expect(descargas, 2);
  });

  testWidgets('tocar el PDF lo abre en el visor con sus páginas', (
    tester,
  ) async {
    await pintar(tester, [drive(idFoto), drive(idPdf)]);

    await tester.tap(find.text('PDF'));
    await tester.pumpAndSettle();

    expect(find.text('Evidencia (2 de 2)'), findsOneWidget);
    expect(find.bySemanticsLabel('Página 1 de 1'), findsOneWidget);
    // La miniatura ya lo había bajado: el visor no lo pide otra vez.
    expect(descargas, 2);
  });

  testWidgets('mostrarEvidenciaPreview conserva su firma y abre el visor', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () => mostrarEvidenciaPreview(context, [
              '${AppConstants.baseUrl}/evidencias/$idFoto',
            ]),
            child: const Text('ver'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('ver'));
    await tester.pumpAndSettle();

    expect(find.text('Evidencia'), findsOneWidget);
    expect(find.byType(InteractiveViewer), findsOneWidget);
  });

  testWidgets('sin evidencias lo dice', (tester) async {
    await pintar(tester, const ['  ']);
    expect(find.text('Sin evidencias'), findsOneWidget);
  });
}
