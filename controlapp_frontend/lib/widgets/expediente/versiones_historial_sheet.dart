import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/expediente_api.dart';
import 'package:flutter_application_1/model/expediente_laboral_model.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/expediente/documento_expediente_acciones.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Hoja con todas las versiones de un documento (la vigente primero). Cada
/// versión se puede abrir: la historia nunca se borra.
Future<void> mostrarVersionesDocumento(
  BuildContext context, {
  required int documentoId,
  required ExpedienteApi api,
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (ctx) => DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.6,
      maxChildSize: 0.95,
      builder: (ctx, scroll) => FutureBuilder<VersionesDocumento>(
        future: api.versiones(documentoId),
        builder: (ctx, snap) {
          if (snap.connectionState != ConnectionState.done) {
            return const Center(child: CircularProgressIndicator());
          }
          if (snap.hasError) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(AppError.messageOf(snap.error)),
              ),
            );
          }
          final datos = snap.data!;
          return ListView(
            controller: scroll,
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
            children: [
              Text(
                'Versiones: ${datos.tipo.nombre}',
                style: Theme.of(
                  ctx,
                ).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 12),
              for (final v in datos.versiones)
                Card(
                  child: ListTile(
                    leading: CircleAvatar(
                      backgroundColor: v.vigente
                          ? AppTheme.green.withValues(alpha: 0.15)
                          : Colors.grey.withValues(alpha: 0.15),
                      child: Text('v${v.version}'),
                    ),
                    title: Text(
                      v.nombreArchivo,
                      overflow: TextOverflow.ellipsis,
                    ),
                    subtitle: Text(
                      [
                        switch (v.estado) {
                          'VIGENTE' => 'Vigente',
                          'REEMPLAZADO' => 'Reemplazada',
                          'ANULADO' => 'Anulada',
                          _ => v.estado,
                        },
                        if (v.creadoEn != null)
                          'subida el ${fechaCorta(v.creadoEn)}'
                              '${v.subidoPorNombre == null ? '' : ' por ${v.subidoPorNombre}'}',
                        if (v.fechaVencimiento != null)
                          'vence ${fechaCorta(v.fechaVencimiento)}',
                        if (v.motivoAnulacion != null)
                          'motivo: ${v.motivoAnulacion}',
                      ].join(' · '),
                    ),
                    trailing: const Icon(Icons.visibility_outlined),
                    onTap: () => verDocumentoLaboral(
                      ctx,
                      v,
                      titulo: '${datos.tipo.nombre} (v${v.version})',
                    ),
                  ),
                ),
            ],
          );
        },
      ),
    ),
  );
}

/// Historial de cambios del expediente (quién cargó, reemplazó, editó,
/// anuló o consultó cada documento).
Future<void> mostrarHistorialExpediente(
  BuildContext context, {
  required String usuarioId,
  required String nombre,
  required ExpedienteApi api,
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (ctx) => DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.7,
      maxChildSize: 0.95,
      builder: (ctx, scroll) => FutureBuilder<List<EventoExpediente>>(
        future: api.historial(usuarioId),
        builder: (ctx, snap) {
          if (snap.connectionState != ConnectionState.done) {
            return const Center(child: CircularProgressIndicator());
          }
          if (snap.hasError) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(AppError.messageOf(snap.error)),
              ),
            );
          }
          final eventos = snap.data!;
          return ListView(
            controller: scroll,
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
            children: [
              Text(
                'Historial de cambios',
                style: Theme.of(
                  ctx,
                ).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
              ),
              Text(nombre, style: TextStyle(color: AppTheme.textMuted)),
              const SizedBox(height: 12),
              if (eventos.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(24),
                  child: Text('Todavía no hay cambios en este expediente.'),
                ),
              for (final e in eventos)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: Icon(_iconoAccion(e.accion)),
                  title: Text(e.descripcion),
                  subtitle: Text(
                    [
                      formatoFecha(e.creadoEn, conHora: true),
                      if (e.origen == 'MCP') 'desde un asistente de IA',
                    ].join(' · '),
                  ),
                ),
            ],
          );
        },
      ),
    ),
  );
}

IconData _iconoAccion(String accion) => switch (accion) {
  'CREAR' => Icons.upload_file_outlined,
  'REEMPLAZAR' => Icons.published_with_changes_outlined,
  'EDITAR' => Icons.edit_outlined,
  'ANULAR' => Icons.block_outlined,
  'PURGAR' => Icons.delete_forever_outlined,
  'CONSULTAR_DOCUMENTO' => Icons.visibility_outlined,
  'DESCARGAR_DOCUMENTO' => Icons.download_outlined,
  _ => Icons.history,
};
