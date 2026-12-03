import 'dart:typed_data';

import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/model/comercial_models.dart';

/// Módulo de cotizaciones y órdenes de servicio: rutas `/comercial`.
class ComercialApi {
  final ModulosHttp _http = ModulosHttp('/comercial');

  Future<Map<String, dynamic>> panel({String? lineaCodigo}) async =>
      mapa(await _http.get('/panel', query: {'lineaCodigo': lineaCodigo}));

  // Configuración
  Future<List<LineaNegocio>> lineas() async => listaMapas(
    await _http.get('/lineas'),
  ).map(LineaNegocio.fromJson).toList();
  Future<void> editarLinea(int id, Map<String, dynamic> datos) =>
      _http.patch('/lineas/$id', body: datos);
  Future<void> subirLogoLinea(int id, ArchivoSubida logo) => _http.multipart(
    '/lineas/$id/logo',
    metodo: 'PUT',
    campoArchivos: 'logo',
    archivos: [logo],
  );
  Future<List<TratamientoTributario>> tratamientos() async => listaMapas(
    await _http.get('/tratamientos'),
  ).map(TratamientoTributario.fromJson).toList();
  Future<void> crearTratamiento(Map<String, dynamic> datos) =>
      _http.post('/tratamientos', body: datos);
  Future<void> validarTratamiento(int id, {String? nota}) =>
      _http.post('/tratamientos/$id/validar', body: {'nota': nota});
  Future<List<Map<String, dynamic>>> conceptos() async =>
      listaMapas(await _http.get('/conceptos'));
  Future<void> crearConcepto(Map<String, dynamic> datos) =>
      _http.post('/conceptos', body: datos);

  // Costos de insumos (permiso cotizaciones.costos_ver)
  Future<List<Map<String, dynamic>>> costosInsumos({String? buscar}) async =>
      listaMapas(await _http.get('/costos-insumos', query: {'buscar': buscar}));

  /// [costoUnitario] null quita el costo registrado.
  Future<void> fijarCostoInsumo(
    int insumoId, {
    required num? costoUnitario,
    String? nota,
  }) => _http.put(
    '/costos-insumos/$insumoId',
    body: {'costoUnitario': costoUnitario, 'nota': nota},
  );

  // Clientes
  Future<List<ClienteVista>> clientes({String? buscar}) async => listaMapas(
    await _http.get('/clientes', query: {'buscar': buscar}),
  ).map(ClienteVista.fromJson).toList();
  Future<ClienteVista> crearCliente(Map<String, dynamic> datos) async =>
      ClienteVista.fromJson(mapa(await _http.post('/clientes', body: datos)));
  Future<ClienteVista> editarCliente(
    int id,
    Map<String, dynamic> datos,
  ) async => ClienteVista.fromJson(
    mapa(await _http.patch('/clientes/$id', body: datos)),
  );
  Future<ClienteVista> clienteDesdeConjunto(String nit) async =>
      ClienteVista.fromJson(
        mapa(
          await _http.post(
            '/clientes/desde-conjunto/${Uri.encodeComponent(nit)}',
          ),
        ),
      );

  // Solicitudes
  Future<List<Map<String, dynamic>>> solicitudes({String? estado}) async =>
      listaMapas(await _http.get('/solicitudes', query: {'estado': estado}));
  Future<void> descartarSolicitud(int id, String motivo) =>
      _http.post('/solicitudes/$id/descartar', body: {'motivo': motivo});

  // Cotizaciones
  Future<List<Map<String, dynamic>>> cotizaciones({
    String? estado,
    String? lineaCodigo,
    String? buscar,
  }) async => listaMapas(
    await _http.get(
      '/cotizaciones',
      query: {'estado': estado, 'lineaCodigo': lineaCodigo, 'buscar': buscar},
    ),
  );
  Future<Map<String, dynamic>> cotizacion(int id) async =>
      mapa(await _http.get('/cotizaciones/$id'));
  Future<Map<String, dynamic>> crearCotizacion(
    Map<String, dynamic> datos,
  ) async => mapa(await _http.post('/cotizaciones', body: datos));
  Future<Map<String, dynamic>> editarCotizacion(
    int id,
    Map<String, dynamic> datos,
  ) async => mapa(await _http.put('/cotizaciones/$id', body: datos));
  Future<Map<String, dynamic>> duplicar(int id) async =>
      mapa(await _http.post('/cotizaciones/$id/duplicar'));
  Future<void> enviarARevision(int id) =>
      _http.post('/cotizaciones/$id/revision');
  Future<void> autorizar(int id) => _http.post('/cotizaciones/$id/autorizar');
  Future<void> emitir(int id) => _http.post('/cotizaciones/$id/emitir');
  Future<void> registrarEnvio(
    int id, {
    required String canal,
    required String destinatario,
    bool entregaConfirmada = false,
    String? observaciones,
    List<ArchivoSubida> evidencias = const [],
  }) => _http.multipart(
    '/cotizaciones/$id/envios',
    campos: {
      'canal': canal,
      'destinatario': destinatario,
      'entregaConfirmada': entregaConfirmada ? 'true' : 'false',
      'observaciones': observaciones,
    },
    campoArchivos: 'evidencias',
    archivos: evidencias,
  );
  Future<void> registrarDecision(
    int id,
    Map<String, String?> datos,
    List<ArchivoSubida> evidencias,
  ) => _http.multipart(
    '/cotizaciones/$id/decision',
    campos: datos,
    campoArchivos: 'evidencias',
    archivos: evidencias,
  );
  Future<void> nuevaVersion(int id, String motivo) =>
      _http.post('/cotizaciones/$id/nueva-version', body: {'motivo': motivo});
  Future<void> anular(int id, String motivo) =>
      _http.post('/cotizaciones/$id/anular', body: {'motivo': motivo});
  Future<Map<String, dynamic>> generarEnlace(int id) async =>
      mapa(await _http.post('/cotizaciones/$id/enlace'));
  Future<Uint8List> pdfCotizacion(int id, {int? version}) => _http.pdf(
    '/cotizaciones/$id/pdf${version == null ? '' : '?version=$version'}',
  );
  Future<Uint8List> vistaPrevia(int id) =>
      _http.pdf('/cotizaciones/$id/vista-previa');

  // Órdenes
  Future<List<Map<String, dynamic>>> ordenes({String? estado}) async =>
      listaMapas(await _http.get('/ordenes', query: {'estado': estado}));
  Future<List<Map<String, dynamic>>> aprobadasSinOrden() async =>
      listaMapas(await _http.get('/ordenes/aprobadas-sin-orden'));
  Future<Map<String, dynamic>> crearOrden(
    int cotizacionId, {
    String? direccionServicio,
  }) async => mapa(
    await _http.post(
      '/ordenes',
      body: {
        'cotizacionId': cotizacionId,
        'direccionServicio': direccionServicio,
      },
    ),
  );
  Future<Map<String, dynamic>> orden(int id) async =>
      mapa(await _http.get('/ordenes/$id'));
  Future<Map<String, dynamic>> programar(
    int id,
    Map<String, dynamic> datos,
  ) async => mapa(await _http.put('/ordenes/$id/programacion', body: datos));
  Future<void> emitirOrden(int id, {bool aceptarConflictos = false}) =>
      _http.post(
        '/ordenes/$id/emitir',
        body: {'aceptarConflictos': aceptarConflictos},
      );
  Future<Map<String, dynamic>> reprogramar(
    int id,
    Map<String, dynamic> datos,
  ) async => mapa(await _http.post('/ordenes/$id/reprogramar', body: datos));
  Future<void> suspender(int id, String motivo) =>
      _http.post('/ordenes/$id/suspender', body: {'motivo': motivo});
  Future<void> reanudar(int id, String motivo) =>
      _http.post('/ordenes/$id/reanudar', body: {'motivo': motivo});
  Future<void> cancelarOrden(
    int id, {
    required String motivo,
    bool notificadoCliente = false,
  }) => _http.post(
    '/ordenes/$id/cancelar',
    body: {'motivo': motivo, 'notificadoCliente': notificadoCliente},
  );
  Future<void> agregarRecurso(int id, Map<String, dynamic> datos) =>
      _http.post('/ordenes/$id/recursos', body: datos);
  Future<void> estadoRecurso(
    int id,
    int recursoId,
    String estado, {
    num? costoReal,
  }) => _http.post(
    '/ordenes/$id/recursos/$recursoId/estado',
    body: {'estado': estado, if (costoReal != null) 'costoReal': costoReal},
  );
  Future<void> verificar(
    int id, {
    required bool aprobado,
    required String concepto,
  }) => _http.post(
    '/ordenes/$id/verificar',
    body: {'aprobado': aprobado, 'conceptoSupervision': concepto},
  );
  Future<void> entregar(
    int id, {
    required bool aceptada,
    String? nombreRecibe,
    String? medio,
    String? observaciones,
    List<ArchivoSubida> evidencias = const [],
  }) => _http.multipart(
    '/ordenes/$id/entrega',
    campos: {
      'aceptadaPorCliente': aceptada ? 'true' : 'false',
      'nombreRecibe': nombreRecibe,
      'medioAceptacion': medio,
      'observaciones': observaciones,
    },
    campoArchivos: 'evidencias',
    archivos: evidencias,
  );
  Future<void> cerrar(int id) => _http.post('/ordenes/$id/cerrar');
  Future<void> solicitarFacturacion(int id) =>
      _http.post('/ordenes/$id/facturacion');
  Future<Uint8List> documentoOrden(int id, String tipo) =>
      _http.pdf('/ordenes/$id/documento/$tipo');

  // Facturación
  Future<List<Map<String, dynamic>>> facturacion() async =>
      listaMapas(await _http.get('/facturacion'));
  Future<void> registrarFactura(
    int id, {
    required String numero,
    required String sistema,
    required DateTime fecha,
  }) => _http.post(
    '/facturacion/$id/factura',
    body: {
      'numeroFacturaExterna': numero,
      'sistemaExterno': sistema,
      'fechaFactura': fecha.toIso8601String(),
    },
  );
}
