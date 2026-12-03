import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/expediente_api.dart';
import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/model/expediente_laboral_model.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/expediente/formulario_documento_sheet.dart';
import 'package:flutter_application_1/widgets/expediente/resumen_expediente_card.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Códigos de los soportes que van junto a los interruptores del operario.
const Map<String, String> codigosSoporteOperario = {
  'cursoSalvamentoAcuatico': 'CURSO_SALVAMENTO_ACUATICO',
  'cursoAlturas': 'CURSO_ALTURAS',
  'examenIngreso': 'EXAMEN_INGRESO',
};

/// Documentos elegidos en "Crear usuario". Se suben DESPUÉS de crear el
/// usuario y su rol: si alguno falla, el usuario no se deshace (queda
/// pendiente en su expediente).
class DocumentosContratacionController extends ChangeNotifier {
  DocumentosContratacionController({ExpedienteApi? api})
    : _api = api ?? ExpedienteApi();

  final ExpedienteApi _api;

  List<TipoDocumentoLaboral> _tipos = const [];
  bool _cargando = false;
  String? _error;
  String? _claveCargada;

  /// Elegidos, por id de tipo (los de "varios" pueden tener más de uno).
  final Map<int, List<DatosDocumento>> _elegidos = {};

  static bool get disponible =>
      PermissionService.instance.can('expedientes.cargar');

  List<TipoDocumentoLaboral> get tipos => _tipos;
  bool get cargando => _cargando;
  String? get error => _error;

  TipoDocumentoLaboral? tipoPorCodigo(String codigo) {
    for (final t in _tipos) {
      if (t.codigo == codigo) return t;
    }
    return null;
  }

  /// Obligatorios del rol (sin los soportes que van junto a los interruptores).
  List<TipoDocumentoLaboral> get obligatorios => _tipos
      .where(
        (t) =>
            t.obligatorio == true &&
            !codigosSoporteOperario.containsValue(t.codigo),
      )
      .toList();

  List<DatosDocumento> elegidosDe(int tipoId) =>
      List.unmodifiable(_elegidos[tipoId] ?? const []);

  /// Los elegidos que no son obligatorios ni soportes (agregados aparte).
  List<DatosDocumento> get adicionales {
    final fijos = {
      ...obligatorios.map((t) => t.id),
      for (final c in codigosSoporteOperario.values)
        if (tipoPorCodigo(c) != null) tipoPorCodigo(c)!.id,
    };
    return [
      for (final e in _elegidos.entries)
        if (!fijos.contains(e.key)) ...e.value,
    ];
  }

  List<DatosDocumento> get todos => [for (final l in _elegidos.values) ...l];
  int get cantidad => todos.length;

  /// Tipos que se pueden agregar con "Agregar otro documento".
  List<TipoDocumentoLaboral> get tiposParaAgregar => _tipos
      .where(
        (t) =>
            !codigosSoporteOperario.containsValue(t.codigo) &&
            (t.permiteVarios || (_elegidos[t.id]?.isEmpty ?? true)),
      )
      .toList();

  /// Trae los tipos del rol y funciones elegidos (sin repetir la consulta).
  Future<void> cargar({
    required String? rol,
    List<String> funciones = const [],
  }) async {
    if (!disponible || rol == null || !rolesConExpediente.contains(rol)) {
      _tipos = const [];
      _claveCargada = null;
      notifyListeners();
      return;
    }
    final clave = '$rol|${(funciones.toList()..sort()).join(',')}';
    if (clave == _claveCargada) return;
    _claveCargada = clave;
    _cargando = true;
    _error = null;
    notifyListeners();
    try {
      final tipos = await _api.requisitos(rol: rol, funciones: funciones);
      if (clave != _claveCargada) return;
      _tipos = tipos;
      // Lo elegido de tipos que ya no aplican se conserva solo si el tipo
      // sigue existiendo (p. ej. cambió el rol de operario a supervisor).
      final ids = tipos.map((t) => t.id).toSet();
      _elegidos.removeWhere((id, _) => !ids.contains(id));
    } catch (e) {
      _error = AppError.messageOf(
        e,
        fallback: 'No se pudieron cargar los documentos del rol.',
      );
    } finally {
      if (clave == _claveCargada) {
        _cargando = false;
        notifyListeners();
      }
    }
  }

  void agregar(DatosDocumento datos) {
    final lista = _elegidos.putIfAbsent(datos.tipo.id, () => []);
    if (!datos.tipo.permiteVarios) lista.clear();
    lista.add(datos);
    notifyListeners();
  }

  void quitar(DatosDocumento datos) {
    _elegidos[datos.tipo.id]?.remove(datos);
    if (_elegidos[datos.tipo.id]?.isEmpty ?? false) {
      _elegidos.remove(datos.tipo.id);
    }
    notifyListeners();
  }

  void quitarTipo(String codigo) {
    final tipo = tipoPorCodigo(codigo);
    if (tipo == null || _elegidos.remove(tipo.id) == null) return;
    notifyListeners();
  }

  void limpiar() {
    _elegidos.clear();
    notifyListeners();
  }

  /// Sube lo elegido al expediente del usuario recién creado. Devuelve los
  /// que fallaron con su mensaje (los que subieron salen de la lista).
  Future<List<(DatosDocumento, String)>> subir(
    String usuarioId, {
    required Future<bool> Function(DatosDocumento datos, String mensaje)
    confirmarDuplicado,
    void Function(int hechos, int total)? progreso,
  }) async {
    final pendientes = todos;
    final fallas = <(DatosDocumento, String)>[];
    var hechos = 0;
    for (final datos in pendientes) {
      progreso?.call(hechos, pendientes.length);
      Future<void> enviar({bool confirmado = false}) => _api.subir(
        usuarioId,
        tipoDocumentoId: datos.tipo.id,
        archivo: datos.archivo,
        fechaExpedicion: datos.fechaExpedicion,
        fechaVencimiento: datos.fechaVencimiento,
        observaciones: datos.observaciones,
        confirmarDuplicado: confirmado,
        desdeCreacionUsuario: true,
      );
      try {
        try {
          await enviar();
        } on ErrorModulo catch (e) {
          if (e.codigo != ExpedienteApi.duplicadoOtraPersona ||
              !await confirmarDuplicado(datos, e.mensaje)) {
            rethrow;
          }
          await enviar(confirmado: true);
        }
        _elegidos[datos.tipo.id]?.remove(datos);
        if (_elegidos[datos.tipo.id]?.isEmpty ?? false) {
          _elegidos.remove(datos.tipo.id);
        }
      } catch (e) {
        fallas.add((datos, AppError.messageOf(e)));
      }
      hechos++;
    }
    progreso?.call(hechos, pendientes.length);
    notifyListeners();
    return fallas;
  }
}

/// Elegir un documento sin subirlo todavía.
Future<void> elegirDocumentoContratacion(
  BuildContext context,
  DocumentosContratacionController controller, {
  required List<TipoDocumentoLaboral> tipos,
  TipoDocumentoLaboral? tipo,
}) async {
  if (tipos.isEmpty) return;
  final datos = await mostrarFormularioDocumento(
    context,
    tipos: tipos,
    tipoInicial: tipo,
    titulo: tipo == null ? 'Agregar documento' : 'Adjuntar ${tipo.nombre}',
    accion: 'Adjuntar',
  );
  if (datos != null) controller.agregar(datos);
}

/// Fila "Adjuntar soporte (opcional)" debajo del interruptor de un curso o
/// del examen de ingreso.
class SoporteInterruptor extends StatelessWidget {
  const SoporteInterruptor({
    super.key,
    required this.controller,
    required this.codigo,
  });

  final DocumentosContratacionController controller;
  final String codigo;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) {
        final tipo = controller.tipoPorCodigo(codigo);
        if (tipo == null) return const SizedBox.shrink();
        final elegidos = controller.elegidosDe(tipo.id);
        return Padding(
          padding: const EdgeInsets.only(left: 16, right: 8, bottom: 8),
          child: elegidos.isEmpty
              ? Align(
                  alignment: Alignment.centerLeft,
                  child: TextButton.icon(
                    onPressed: () => elegirDocumentoContratacion(
                      context,
                      controller,
                      tipos: [tipo],
                      tipo: tipo,
                    ),
                    icon: const Icon(Icons.attach_file),
                    label: const Text('Adjuntar soporte (opcional)'),
                  ),
                )
              : _ElegidoTile(
                  datos: elegidos.first,
                  onQuitar: () => controller.quitar(elegidos.first),
                ),
        );
      },
    );
  }
}

/// Tarjeta "Documentos de contratación (opcional)": los obligatorios del rol
/// y funciones elegidos, cada uno con Adjuntar, y "Agregar otro documento".
class DocumentosContratacionCard extends StatelessWidget {
  const DocumentosContratacionCard({super.key, required this.controller});

  final DocumentosContratacionController controller;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) {
        if (!DocumentosContratacionController.disponible) {
          return const SizedBox.shrink();
        }
        if (controller.tipos.isEmpty &&
            !controller.cargando &&
            controller.error == null) {
          return const SizedBox.shrink();
        }
        return Card(
          elevation: 2,
          margin: const EdgeInsets.only(bottom: 16),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(Icons.folder_shared_outlined, color: AppTheme.primary),
                    const SizedBox(width: 8),
                    const Expanded(
                      child: Text(
                        'Documentos de contratación (opcional)',
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 16,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  'Se guardan en su expediente laboral después de crear el '
                  'usuario. Lo que no adjuntes ahora queda pendiente.',
                  style: TextStyle(color: AppTheme.textMuted),
                ),
                const SizedBox(height: 8),
                if (controller.cargando) const LinearProgressIndicator(),
                if (controller.error != null)
                  Text(
                    controller.error!,
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.error,
                    ),
                  ),
                for (final tipo in controller.obligatorios)
                  _FilaObligatorio(controller: controller, tipo: tipo),
                for (final datos in controller.adicionales)
                  _ElegidoTile(
                    datos: datos,
                    titulo: datos.tipo.nombre,
                    onQuitar: () => controller.quitar(datos),
                  ),
                if (controller.tiposParaAgregar.isNotEmpty)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton.icon(
                      onPressed: () => elegirDocumentoContratacion(
                        context,
                        controller,
                        tipos: controller.tiposParaAgregar,
                      ),
                      icon: const Icon(Icons.note_add_outlined),
                      label: const Text('Agregar otro documento'),
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}

class _FilaObligatorio extends StatelessWidget {
  const _FilaObligatorio({required this.controller, required this.tipo});

  final DocumentosContratacionController controller;
  final TipoDocumentoLaboral tipo;

  @override
  Widget build(BuildContext context) {
    final elegidos = controller.elegidosDe(tipo.id);
    if (elegidos.isNotEmpty) {
      return Column(
        children: [
          for (final d in elegidos)
            _ElegidoTile(
              datos: d,
              titulo: tipo.nombre,
              onQuitar: () => controller.quitar(d),
            ),
        ],
      );
    }
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: const Icon(Icons.radio_button_unchecked),
      title: Text(tipo.nombre),
      subtitle: const Text('Obligatorio · sin adjuntar'),
      trailing: TextButton(
        onPressed: () => elegirDocumentoContratacion(
          context,
          controller,
          tipos: [tipo],
          tipo: tipo,
        ),
        child: const Text('Adjuntar'),
      ),
    );
  }
}

class _ElegidoTile extends StatelessWidget {
  const _ElegidoTile({
    required this.datos,
    required this.onQuitar,
    this.titulo,
  });

  final DatosDocumento datos;
  final VoidCallback onQuitar;
  final String? titulo;

  @override
  Widget build(BuildContext context) {
    final detalle = [
      if (titulo != null) datos.archivo.nombre,
      tamanoLegible(datos.archivo.bytes.length),
      if (datos.fechaVencimiento != null)
        'vence ${fechaCorta(datos.fechaVencimiento)}',
    ].join(' · ');
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: Icon(Icons.check_circle, color: colorSemaforo('VERDE')),
      title: Text(titulo ?? datos.archivo.nombre),
      subtitle: Text(detalle),
      trailing: IconButton(
        tooltip: 'Quitar ${titulo ?? datos.archivo.nombre}',
        icon: const Icon(Icons.close),
        onPressed: onQuitar,
      ),
    );
  }
}

/// Sube los documentos elegidos con progreso. Si alguno falla, ofrece
/// Reintentar o Terminar después (quedan pendientes en el expediente; el
/// usuario ya creado no se toca). Devuelve cuántos quedaron sin subir.
Future<int> subirDocumentosDeContratacion(
  BuildContext context, {
  required String usuarioId,
  required DocumentosContratacionController controller,
}) async {
  while (controller.cantidad > 0) {
    if (!context.mounted) break;
    final progreso = ValueNotifier<(int, int)>((0, controller.cantidad));
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => PopScope(
        canPop: false,
        child: AlertDialog(
          title: const Text('Subiendo documentos'),
          content: ValueListenableBuilder<(int, int)>(
            valueListenable: progreso,
            builder: (_, valor, _) => Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                LinearProgressIndicator(
                  value: valor.$2 == 0 ? null : valor.$1 / valor.$2,
                ),
                const SizedBox(height: 12),
                Text('${valor.$1} de ${valor.$2}'),
              ],
            ),
          ),
        ),
      ),
    );
    List<(DatosDocumento, String)> fallas;
    try {
      fallas = await controller.subir(
        usuarioId,
        progreso: (hechos, total) => progreso.value = (hechos, total),
        confirmarDuplicado: (datos, mensaje) async {
          if (!context.mounted) return false;
          return confirmar(
            context,
            titulo: '¿Es el documento correcto?',
            mensaje: '${datos.tipo.nombre}: $mensaje',
            accion: 'Subirlo de todas formas',
          );
        },
      );
    } finally {
      if (context.mounted) Navigator.of(context, rootNavigator: true).pop();
      progreso.dispose();
    }
    if (fallas.isEmpty || !context.mounted) return 0;

    final reintentar = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        title: const Text('Usuario creado'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                fallas.length == 1
                    ? '1 documento no se subió:'
                    : '${fallas.length} documentos no se subieron:',
              ),
              const SizedBox(height: 8),
              for (final (datos, mensaje) in fallas)
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Text('• ${datos.tipo.nombre}: $mensaje'),
                ),
              const SizedBox(height: 4),
              const Text(
                'Puedes reintentar ahora o subirlos después desde su '
                'expediente laboral.',
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Terminar después'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Reintentar'),
          ),
        ],
      ),
    );
    if (reintentar != true) return controller.cantidad;
  }
  return controller.cantidad;
}
