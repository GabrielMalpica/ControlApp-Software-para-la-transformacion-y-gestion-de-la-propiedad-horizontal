import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_application_1/service/app_constants.dart';
import 'package:flutter_application_1/service/archivo_remoto_service.dart';
import 'package:flutter_application_1/widgets/archivos/paginas_pdf.dart';
import 'package:flutter_application_1/widgets/archivos/renderizador_pdf.dart';
import 'package:flutter_application_1/widgets/archivos/visor_archivo.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

/// PNG de 1x1 válido.
final pngValido = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
);
final pdfBytes = Uint8List.fromList('%PDF-1.4\n1 0 obj\n'.codeUnits);
final zipBytes = Uint8List.fromList([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);

String url(String id) => '${AppConstants.baseUrl}/evidencias/$id';

/// Motor de PDF falso: entrega [paginas] páginas (sin pdf.js ni printing).
class RenderizadorFalso implements RenderizadorPdf {
  RenderizadorFalso(this.paginasTotales);
  final int paginasTotales;
  int aperturas = 0;

  @override
  Stream<PaginaPdf> paginas(
    Uint8List bytes, {
    required int anchoPx,
    int maxPaginas = 60,
  }) async* {
    aperturas++;
    for (var i = 1; i <= paginasTotales && i <= maxPaginas; i++) {
      yield PaginaPdf(
        numero: i,
        total: paginasTotales,
        imagen: pngValido,
        ancho: 612,
        alto: 792,
      );
    }
  }
}

class Guardado {
  final Uint8List bytes;
  final String nombre;
  final String mime;
  Guardado(this.bytes, this.nombre, this.mime);
}

void main() {
  late List<Guardado> guardados;
  late RenderizadorFalso motor;
  late Map<String, http.Response Function()> respuestas;

  setUp(() {
    guardados = [];
    motor = RenderizadorFalso(2);
    respuestas = {
      url('foto'): () => http.Response.bytes(pngValido, 200),
      url('pdf'): () => http.Response.bytes(pdfBytes, 200),
      url('zip'): () => http.Response.bytes(
        zipBytes,
        200,
        headers: {'content-type': 'application/zip'},
      ),
    };
    ArchivoRemotoService.instance = ArchivoRemotoService(
      token: () async => 'tok',
      descargar: (uri, _) async =>
          (respuestas[uri.toString()] ?? () => http.Response('', 404))(),
    );
    DependenciasVisor.renderizadorPdf = () => motor;
    DependenciasVisor.guardar =
        (bytes, {required String nombre, required String mime}) async {
          guardados.add(Guardado(bytes, nombre, mime));
          return true;
        };
    DependenciasVisor.puedeAbrirEnPestana = true;
    DependenciasVisor.abrirEnPestana = (bytes, {required String mime}) => true;
  });

  tearDown(() {
    DependenciasVisor.restablecer();
    ArchivoRemotoService.instance = ArchivoRemotoService();
  });

  Future<void> abrir(
    WidgetTester tester,
    List<ArchivoParaVer> archivos, {
    int inicial = 0,
  }) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: TextButton(
                onPressed: () =>
                    abrirVisorArchivo(context, archivos, inicial: inicial),
                child: const Text('abrir'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('abrir'));
    await tester.pumpAndSettle();
  }

  testWidgets('una foto se ve con zoom y se descarga con su extensión', (
    tester,
  ) async {
    await abrir(tester, [
      ArchivoParaVer(urls: [url('foto')], nombre: 'Evidencia cocina'),
    ]);

    expect(find.byType(InteractiveViewer), findsOneWidget);
    expect(find.byType(Image), findsOneWidget);
    expect(find.byType(PaginasPdf), findsNothing);
    // Una foto no ofrece "pestaña nueva" (solo los PDF).
    expect(find.byTooltip('Abrir en pestaña nueva'), findsNothing);

    await tester.tap(find.byTooltip('Descargar'));
    await tester.pumpAndSettle();
    expect(guardados.single.nombre, 'Evidencia cocina.png');
    expect(guardados.single.mime, 'image/png');
  });

  testWidgets('un PDF guardado como enlace de Drive se ve con sus páginas', (
    tester,
  ) async {
    // El enlace de Drive guardado no dice qué es; pasa por el proxy
    // /evidencias/<id> y el tipo sale de los bytes.
    respuestas[url('pdf_que_parece_foto_123456')] = () =>
        http.Response.bytes(pdfBytes, 200);
    await abrir(tester, [
      ArchivoParaVer.evidencia(
        'https://drive.google.com/file/d/pdf_que_parece_foto_123456/view',
      ),
    ]);

    expect(motor.aperturas, 1);
    expect(find.bySemanticsLabel('Página 1 de 2'), findsOneWidget);
    // Las páginas se arman al bajar (lista perezosa).
    await tester.scrollUntilVisible(
      find.bySemanticsLabel('Página 2 de 2'),
      400,
      scrollable: find.byType(Scrollable).last,
    );
    expect(find.bySemanticsLabel('Página 2 de 2'), findsOneWidget);
    expect(find.byTooltip('Abrir en pestaña nueva'), findsOneWidget);

    await tester.tap(find.byTooltip('Descargar'));
    await tester.pumpAndSettle();
    expect(guardados.single.nombre, 'archivo.pdf');
    expect(guardados.single.mime, 'application/pdf');
  });

  testWidgets('un archivo que no es foto ni PDF se ofrece para descargar', (
    tester,
  ) async {
    await abrir(tester, [
      ArchivoParaVer(urls: [url('zip')], nombre: 'soportes'),
    ]);

    expect(find.textContaining('no se puede ver en la app'), findsOneWidget);
    expect(find.byType(Image), findsNothing);
    await tester.tap(find.widgetWithText(FilledButton, 'Descargar'));
    await tester.pumpAndSettle();
    expect(guardados.single.nombre, 'soportes');
  });

  testWidgets('un archivo sin acceso muestra el motivo y permite reintentar', (
    tester,
  ) async {
    await abrir(tester, [
      ArchivoParaVer(urls: [url('no-existe')]),
    ]);

    expect(find.text('El archivo no está disponible.'), findsOneWidget);
    expect(find.text('Reintentar'), findsOneWidget);
    expect(find.byTooltip('Descargar'), findsNothing);
  });

  testWidgets('con varios archivos se pasa de uno a otro con las flechas', (
    tester,
  ) async {
    await abrir(tester, [
      ArchivoParaVer(urls: [url('foto')]),
      ArchivoParaVer(urls: [url('pdf')]),
    ]);

    expect(find.text('Archivo (1 de 2)'), findsOneWidget);
    expect(find.byTooltip('Archivo anterior'), findsNothing);
    await tester.tap(find.byTooltip('Archivo siguiente'));
    await tester.pumpAndSettle();
    expect(find.text('Archivo (2 de 2)'), findsOneWidget);
    expect(find.bySemanticsLabel('Página 1 de 2'), findsOneWidget);
  });
}
