import '../../api/modulos_http.dart';
import '../../api/piscinas_api.dart';
import '../../model/piscina_models.dart';
import '../session_service.dart';
import 'cierre_tarea_offline_store.dart';

/// Datos leídos del servidor o, si no se pudo, la copia guardada en el
/// teléfono ([copiaDel] dice de cuándo es).
class LecturaPiscinas<T> {
  const LecturaPiscinas(this.datos, {this.copiaDel});

  final T datos;
  final DateTime? copiaDel;
}

/// Copia en el teléfono de "Mis piscinas" y del formulario de medición de
/// cada piscina, para que el operario pueda medir sin señal (la medición se
/// guarda y se envía sola: `TareaSyncEngine`). Se actualiza cada vez que se
/// leen con señal y al abrir la app (`PrecargaSinSenal`).
class PiscinasSinSenal {
  PiscinasSinSenal({
    PiscinasApi? api,
    CierreTareaOfflineStore? store,
    Future<String?> Function()? usuarioActual,
  }) : _api = api ?? PiscinasApi(),
       _store = store ?? CierreTareaOfflineStore.instance,
       _usuarioActual = usuarioActual ?? (() => SessionService().getUserId());

  static final PiscinasSinSenal instance = PiscinasSinSenal();

  final PiscinasApi _api;
  final CierreTareaOfflineStore _store;
  final Future<String?> Function() _usuarioActual;

  /// Piscinas del operario.
  Future<LecturaPiscinas<List<Map<String, dynamic>>>> misPiscinas() async {
    final uid = (await _usuarioActual())?.trim() ?? '';
    final clave = CierreTareaOfflineStore.clavePiscinasOperario(uid);
    try {
      final lista = await _api.listarCrudo();
      if (uid.isNotEmpty) await _guardar(clave, lista);
      return LecturaPiscinas(lista);
    } catch (e) {
      final copia = uid.isEmpty ? null : await _copia(clave);
      if (copia == null) rethrow;
      return LecturaPiscinas(copia.datos, copiaDel: copia.actualizadoEn);
    }
  }

  /// Parámetros (con rango y última lectura) para medir una piscina.
  Future<LecturaPiscinas<Map<String, dynamic>>> formulario(
    int piscinaId,
  ) async {
    final clave = CierreTareaOfflineStore.claveFormularioPiscina(piscinaId);
    try {
      final datos = await _api.formularioMedicionCrudo(piscinaId);
      await _guardar(clave, [datos]);
      return LecturaPiscinas(datos);
    } catch (e) {
      final copia = await _copia(clave);
      if (copia == null || copia.datos.isEmpty) rethrow;
      return LecturaPiscinas(copia.datos.first, copiaDel: copia.actualizadoEn);
    }
  }

  /// Formulario de la toma de parámetros de una tarea: con señal, el del
  /// servidor (y se guarda la copia de cada piscina); sin señal, la copia
  /// guardada de cada piscina de [piscinasIds] (las de la tarea).
  Future<LecturaPiscinas<List<FormularioPiscinaToma>>> formularioToma(
    int tareaId,
    List<int> piscinasIds,
  ) async {
    try {
      final datos = await _api.formularioTomaCrudo(tareaId);
      final piscinas = listaMapas(datos['piscinas']);
      for (final p in piscinas) {
        final id = (mapa(p['piscina'])['id'] as num?)?.toInt();
        if (id != null) {
          await _guardar(CierreTareaOfflineStore.claveFormularioPiscina(id), [
            p,
          ]);
        }
      }
      return LecturaPiscinas(
        piscinas.map(FormularioPiscinaToma.fromJson).toList(),
      );
    } catch (e) {
      if (piscinasIds.isEmpty) rethrow;
      final out = <FormularioPiscinaToma>[];
      DateTime? masVieja;
      for (final id in piscinasIds) {
        final copia = await _copia(
          CierreTareaOfflineStore.claveFormularioPiscina(id),
        );
        if (copia == null || copia.datos.isEmpty) rethrow;
        out.add(FormularioPiscinaToma.fromJson(copia.datos.first));
        if (masVieja == null || copia.actualizadoEn.isBefore(masVieja)) {
          masVieja = copia.actualizadoEn;
        }
      }
      return LecturaPiscinas(out, copiaDel: masVieja);
    }
  }

  /// Deja guardadas la lista y el formulario de cada piscina (con señal).
  Future<void> precargar() async {
    final lista = await misPiscinas();
    if (lista.copiaDel != null) return;
    for (final p in lista.datos) {
      final id = (p['id'] as num?)?.toInt();
      if (id == null || p['activo'] == false) continue;
      try {
        await formulario(id);
      } catch (_) {
        // Mejor esfuerzo: la próxima apertura lo vuelve a intentar.
      }
    }
  }

  Future<void> _guardar(String clave, List<Map<String, dynamic>> datos) async {
    try {
      await _store.cachearLectura(clave, datos);
    } catch (_) {
      // Si la base local no abre, se sigue con lo leído del servidor.
    }
  }

  Future<LecturaCacheada?> _copia(String clave) async {
    try {
      return await _store.obtenerLecturaCacheada(clave);
    } catch (_) {
      return null;
    }
  }

  /// Aviso para mostrar cuando se está viendo la copia guardada.
  static String avisoCopia(DateTime copiaDel) =>
      'Sin señal: se muestran los datos guardados el '
      '${copiaDel.day}/${copiaDel.month} a las '
      '${copiaDel.hour.toString().padLeft(2, '0')}:${copiaDel.minute.toString().padLeft(2, '0')}. '
      'Lo que registre se guarda y se envía solo cuando vuelva la señal.';
}
