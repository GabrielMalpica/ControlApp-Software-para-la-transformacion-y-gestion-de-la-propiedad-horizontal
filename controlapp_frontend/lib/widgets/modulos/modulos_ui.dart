import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/theme.dart';

final NumberFormat _miles = NumberFormat('#,##0', 'es_CO');

/// `$140.858` a partir de un número o un texto decimal del backend.
String formatoPesos(Object? valor) {
  final numero = valor is num ? valor : num.tryParse('${valor ?? ''}');
  if (numero == null) return '—';
  final texto = '\$${_miles.format(numero.abs().round())}';
  return numero < 0 ? '-$texto' : texto;
}

String formatoFecha(Object? valor, {bool conHora = false}) {
  final fecha = valor is DateTime ? valor : DateTime.tryParse('${valor ?? ''}');
  if (fecha == null) return '—';
  return DateFormat(
    conHora ? 'd MMM y, h:mm a' : 'd MMM y',
    'es',
  ).format(fecha.toLocal());
}

/// Texto legible de un estado en mayúsculas con guiones bajos.
String etiquetaEstado(String? estado) {
  final texto = (estado ?? '')
      .replaceAll('_', ' ')
      .toLowerCase()
      .trim()
      // "REDUCTOR_PH" → "Reductor pH": el pH se escribe así.
      .replaceAll(RegExp(r'\bph\b'), 'pH');
  if (texto.isEmpty) return '—';
  if (texto.startsWith('pH')) return texto;
  return texto[0].toUpperCase() + texto.substring(1);
}

Color colorSemaforo(String? semaforo) {
  switch (semaforo) {
    case 'VERDE':
      return const Color(0xFF2E7D32);
    case 'AMARILLO':
      return const Color(0xFFB7791F);
    case 'ROJO':
      return const Color(0xFFC62828);
    default:
      return const Color(0xFF6B7280);
  }
}

class SemaforoChip extends StatelessWidget {
  const SemaforoChip(this.semaforo, {super.key, this.texto});

  final String? semaforo;
  final String? texto;

  @override
  Widget build(BuildContext context) {
    final color = colorSemaforo(semaforo);
    final etiqueta =
        texto ??
        const {
          'VERDE': 'En rango',
          'AMARILLO': 'Atención',
          'ROJO': 'Crítico',
          'GRIS': 'Sin evaluar',
        }[semaforo] ??
        etiquetaEstado(semaforo);
    return Semantics(
      label: 'Estado: $etiqueta',
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(99),
          border: Border.all(color: color.withValues(alpha: 0.5)),
        ),
        child: Text(
          etiqueta,
          style: TextStyle(
            color: color,
            fontWeight: FontWeight.w700,
            fontSize: 12,
          ),
        ),
      ),
    );
  }
}

class EstadoChip extends StatelessWidget {
  const EstadoChip(this.estado, {super.key, this.color});

  final String? estado;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final c = color ?? AppTheme.primary;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: c.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(99),
      ),
      child: Text(
        etiquetaEstado(estado),
        style: TextStyle(color: c, fontWeight: FontWeight.w700, fontSize: 12),
      ),
    );
  }
}

/// Tarjeta de indicador del panel. `onTap` lleva a los registros.
class KpiTarjeta extends StatelessWidget {
  const KpiTarjeta({
    super.key,
    required this.titulo,
    required this.valor,
    this.detalle,
    this.color,
    this.onTap,
  });

  final String titulo;
  final String valor;
  final String? detalle;
  final Color? color;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = color ?? AppTheme.primary;
    return SizedBox(
      width: 170,
      child: Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        child: InkWell(
          borderRadius: BorderRadius.circular(18),
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: c.withValues(alpha: 0.25)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  titulo,
                  style: Theme.of(
                    context,
                  ).textTheme.bodySmall?.copyWith(color: AppTheme.textMuted),
                ),
                const SizedBox(height: 6),
                Text(
                  valor,
                  style: TextStyle(
                    fontSize: 22,
                    fontWeight: FontWeight.w800,
                    color: c,
                  ),
                ),
                if (detalle != null) ...[
                  const SizedBox(height: 2),
                  Text(detalle!, style: Theme.of(context).textTheme.bodySmall),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Entrada de navegación de los paneles de módulo.
class AccesoModulo extends StatelessWidget {
  const AccesoModulo({
    super.key,
    required this.titulo,
    required this.icono,
    required this.onTap,
    this.subtitulo,
  });

  final String titulo;
  final String? subtitulo;
  final IconData icono;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        leading: CircleAvatar(
          backgroundColor: AppTheme.primary.withValues(alpha: 0.1),
          child: Icon(icono, color: AppTheme.primary),
        ),
        title: Text(
          titulo,
          style: const TextStyle(fontWeight: FontWeight.w700),
        ),
        subtitle: subtitulo == null ? null : Text(subtitulo!),
        trailing: const Icon(Icons.chevron_right),
        onTap: onTap,
      ),
    );
  }
}

/// Ejecuta una acción con aviso de éxito o error (mensaje legible del backend).
Future<T?> ejecutarAccion<T>(
  BuildContext context,
  Future<T> Function() accion, {
  String? exito,
}) async {
  try {
    final resultado = await accion();
    if (exito != null && context.mounted) {
      AppFeedback.showInfo(context, message: exito, title: 'Listo');
    }
    return resultado;
  } catch (error) {
    if (context.mounted) {
      AppFeedback.showError(context, message: AppError.messageOf(error));
    }
    return null;
  }
}

/// Cantidad con su palabra en singular o plural: "1 toma", "13 tomas".
String cuantos(num n, String uno, String varios) =>
    '$n ${n == 1 ? uno : varios}';

/// Libera los controladores de un diálogo que ya se cerró. `showDialog`
/// devuelve el resultado apenas empieza la animación de salida y el diálogo
/// se sigue dibujando con sus campos unos milisegundos más: liberarlos en ese
/// instante rompe la app ("TextEditingController was used after being
/// disposed"). Se espera bastante más que la animación (150 ms).
void liberarTrasCerrar(Iterable<ChangeNotifier> controladores) {
  final lista = controladores.toList();
  Future<void>.delayed(const Duration(milliseconds: 600), () {
    for (final c in lista) {
      c.dispose();
    }
  });
}

/// Pide un texto obligatorio (motivo, observación...). Null si se cancela.
Future<String?> pedirTexto(
  BuildContext context, {
  required String titulo,
  required String etiqueta,
  String? ayuda,
  int minimo = 5,
  String confirmar = 'Confirmar',
}) {
  final controlador = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (ctx) {
      String? error;
      return StatefulBuilder(
        builder: (ctx, setStateDialog) => AlertDialog(
          title: Text(titulo),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (ayuda != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Text(ayuda),
                ),
              TextField(
                controller: controlador,
                autofocus: true,
                minLines: 2,
                maxLines: 5,
                decoration: InputDecoration(
                  labelText: etiqueta,
                  errorText: error,
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: () {
                final texto = controlador.text.trim();
                if (texto.length < minimo) {
                  setStateDialog(
                    () => error = 'Escriba al menos $minimo caracteres.',
                  );
                  return;
                }
                Navigator.pop(ctx, texto);
              },
              child: Text(confirmar),
            ),
          ],
        ),
      );
    },
  ).whenComplete(() => liberarTrasCerrar([controlador]));
}

Future<bool> confirmar(
  BuildContext context, {
  required String titulo,
  required String mensaje,
  String accion = 'Confirmar',
}) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(titulo),
      content: Text(mensaje),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx, false),
          child: const Text('Cancelar'),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(ctx, true),
          child: Text(accion),
        ),
      ],
    ),
  );
  return ok ?? false;
}

/// Elige archivos (fotos o PDF) con sus bytes; funciona en web y en la app.
Future<List<ArchivoSubida>> elegirArchivos({
  bool soloImagenes = true,
  bool varios = true,
}) async {
  final resultado = await FilePicker.platform.pickFiles(
    type: soloImagenes ? FileType.image : FileType.custom,
    allowedExtensions: soloImagenes
        ? null
        : const ['pdf', 'jpg', 'jpeg', 'png'],
    allowMultiple: varios,
    withData: true,
  );
  if (resultado == null) return const [];
  return resultado.files
      .where((f) => f.bytes != null)
      .map((f) => ArchivoSubida(nombre: f.name, bytes: f.bytes!))
      .toList();
}

/// Lista de pares etiqueta/valor (ignora los vacíos).
class DatosLista extends StatelessWidget {
  const DatosLista(this.pares, {super.key});

  final List<(String, String?)> pares;

  @override
  Widget build(BuildContext context) {
    final visibles = pares
        .where((p) => (p.$2 ?? '').trim().isNotEmpty && p.$2 != '—')
        .toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final (etiqueta, valor) in visibles)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: RichText(
              text: TextSpan(
                style: Theme.of(context).textTheme.bodyMedium,
                children: [
                  TextSpan(
                    text: '$etiqueta: ',
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  TextSpan(text: valor),
                ],
              ),
            ),
          ),
      ],
    );
  }
}

/// Estado de carga / error / vacío común a las listas de los módulos.
class CargaModulo extends StatelessWidget {
  const CargaModulo({
    super.key,
    required this.cargando,
    required this.error,
    required this.onReintentar,
    required this.child,
  });

  final bool cargando;
  final String? error;
  final VoidCallback onReintentar;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (cargando) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(32),
          child: CircularProgressIndicator(),
        ),
      );
    }
    if (error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(error!, textAlign: TextAlign.center),
              const SizedBox(height: 12),
              OutlinedButton.icon(
                onPressed: onReintentar,
                icon: const Icon(Icons.refresh),
                label: const Text('Reintentar'),
              ),
            ],
          ),
        ),
      );
    }
    return child;
  }
}
