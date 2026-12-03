import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import 'package:flutter_application_1/api/expediente_api.dart';
import 'package:flutter_application_1/model/expediente_laboral_model.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/archivo_remoto_service.dart';
import 'package:flutter_application_1/widgets/archivos/visor_archivo.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Abre un documento laboral en el visor de la app (con la sesión; el
/// servidor registra la consulta). Un enlace heredado se abre afuera, después
/// de avisar que no está protegido en el expediente.
Future<void> verDocumentoLaboral(
  BuildContext context,
  DocumentoLaboral documento, {
  String titulo = 'Documento',
}) async {
  if (documento.esEnlaceExterno) {
    await abrirEnlaceHeredado(context, documento);
    return;
  }
  await abrirVisorArchivo(context, [
    ArchivoParaVer(
      urls: [ExpedienteApi.urlArchivo(documento.id)],
      nombre: documento.nombreArchivo,
    ),
  ], titulo: titulo);
}

/// Descarga el archivo (el servidor lo registra como descarga).
Future<void> descargarDocumentoLaboral(
  BuildContext context,
  DocumentoLaboral documento,
) async {
  if (documento.esEnlaceExterno) {
    await abrirEnlaceHeredado(context, documento);
    return;
  }
  try {
    final archivo = await ArchivoRemotoService.instance.obtener(
      ExpedienteApi.urlArchivo(documento.id, descarga: true),
    );
    final guardado = await DependenciasVisor.guardar(
      archivo.bytes,
      nombre: archivo.nombre ?? documento.nombreArchivo,
      mime: archivo.mime,
    );
    if (guardado && context.mounted) {
      AppFeedback.showInfo(
        context,
        title: 'Listo',
        message: 'Documento descargado.',
      );
    }
  } catch (e) {
    if (context.mounted) {
      AppFeedback.showError(context, message: AppError.messageOf(e));
    }
  }
}

/// Enlace que venía de la ficha del operario o de la carga masiva.
Future<void> abrirEnlaceHeredado(
  BuildContext context,
  DocumentoLaboral documento,
) async {
  final url = Uri.tryParse(documento.urlExterna ?? '');
  if (url == null || !(url.scheme == 'https' || url.scheme == 'http')) {
    AppFeedback.showError(context, message: 'El enlace no es válido.');
    return;
  }
  final seguir = await confirmar(
    context,
    titulo: 'Enlace heredado',
    mensaje:
        'Este soporte es un enlace que venía de la ficha del operario: el '
        'archivo no está guardado en el expediente y puede pedir una cuenta '
        'de Google. Lo mejor es descargarlo y subirlo con "Reemplazar".',
    accion: 'Abrir enlace',
  );
  if (!seguir) return;
  final abierto = await launchUrl(url, mode: LaunchMode.externalApplication);
  if (!abierto && context.mounted) {
    AppFeedback.showError(context, message: 'No se pudo abrir el enlace.');
  }
}
