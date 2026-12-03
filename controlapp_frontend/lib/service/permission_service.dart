import 'package:flutter_application_1/service/session_service.dart';

import '../api/auth_api.dart';

class PermissionService {
  PermissionService._();

  static final PermissionService instance = PermissionService._();
  final SessionService _session = SessionService();
  final AuthApi _authApi = AuthApi();

  static const Map<String, Set<String>> _permissionsThatGrantAccess = {
    'tareas.ver': {
      'tareas.crear',
      'tareas.cerrar',
      'tareas.veredicto',
      'tareas.editar_cierre',
    },
    'cronograma.ver': {
      'cronograma.imprimir',
      'cronograma.publicar',
      'cronograma.eliminar_publicado',
      'cronograma.correctivas_programar',
      'cronograma.excluidas_ver',
    },
    'solicitudes.ver': {'solicitudes.crear', 'solicitudes.gestionar'},
    'inventario.ver': {
      'inventario.gestionar',
      'inventario.crear_insumo_personalizado',
      'inventario.eliminar_insumo_personalizado',
    },
    'maquinaria.ver': {
      'maquinaria.asignar',
      'maquinaria.crear',
      'maquinaria.editar',
      'maquinaria.aprobar',
      'maquinaria.gestionar_estado',
      'maquinaria.prestar',
    },
    'herramientas.ver': {
      'herramientas.gestionar',
      'herramientas.asignar',
      'herramientas.crear',
      'herramientas.editar',
      'herramientas.aprobar',
      'herramientas.gestionar_estado',
      'herramientas.prestar',
    },
    'novedades.ver': {'novedades.reportar', 'novedades.gestionar'},
    'piscinas.ver': {
      'piscinas.gestionar',
      'piscinas.medir',
      'piscinas.configurar',
      'piscinas.aprobar_tratamiento',
      'piscinas.verificar',
      'piscinas.restringir',
      'piscinas.laboratorio',
      'piscinas.informes',
    },
    'cotizaciones.ver': {
      'cotizaciones.crear',
      'cotizaciones.costos_ver',
      'cotizaciones.autorizar',
      'cotizaciones.emitir',
      'cotizaciones.aprobacion_registrar',
      'comercial.configurar',
    },
    'ordenes_servicio.ver': {
      'ordenes_servicio.crear',
      'ordenes_servicio.programar',
      'ordenes_servicio.cancelar',
      'ordenes_servicio.verificar',
      'ordenes_servicio.facturacion',
    },
    'conjuntos.ver': {'conjuntos.gestionar'},
    'mapa_areas.ver': {'mapa_areas.gestionar'},
    'compromisos.ver': {'compromisos.gestionar'},
    'residentes.ver': {
      'residentes.crear',
      'residentes.editar',
      'residentes.eliminar',
      'residentes.cargar_masivo',
    },
    'plan_esperanza.acceso': {'plan_esperanza.configurar'},
    'comercio.pedidos.ver': {'comercio.pedidos.gestionar'},
    'comercio.mora.ver': {'comercio.mora.gestionar'},
    'web.solicitudes.ver': {'web.solicitudes.gestionar'},
    'expedientes.ver': {'expedientes.cargar', 'expedientes.anular'},
    'asistencia.ver': {
      'asistencia.registrar_manual',
      'asistencia.qr.gestionar',
      'asistencia.turnos_extra.gestionar',
      'asistencia.exportar',
    },
  };

  static String normalize(String value) => value.trim().toLowerCase();

  bool can(String permission) {
    final role = normalize(_session.getRolSync() ?? '');
    if (role == 'gerente') return true;

    final wanted = normalize(permission);
    final current = _session.getPermissionsSync().map(normalize).toSet();
    if (current.contains(wanted)) return true;

    final accessGrants = _permissionsThatGrantAccess[wanted] ?? const {};
    return accessGrants.any(current.contains);
  }

  bool canAny(Iterable<String> permissions) {
    for (final permission in permissions) {
      if (can(permission)) return true;
    }
    return false;
  }

  bool hasAnyRole(Iterable<String> roles) {
    final currentRole = normalize(_session.getRolSync() ?? '');
    return roles.map(normalize).contains(currentRole);
  }

  Future<void> refresh() async {
    await _authApi.me();
  }
}
