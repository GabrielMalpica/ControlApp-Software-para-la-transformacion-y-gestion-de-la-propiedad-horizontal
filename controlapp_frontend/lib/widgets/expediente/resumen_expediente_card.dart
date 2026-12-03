import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/expediente_api.dart';
import 'package:flutter_application_1/api/modulos_http.dart';
import 'package:flutter_application_1/model/expediente_laboral_model.dart';
import 'package:flutter_application_1/pages/expedientes/expediente_laboral_page.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Roles con expediente laboral (el administrador y el residente no tienen).
const Set<String> rolesConExpediente = {
  'operario',
  'supervisor',
  'jefe_operaciones',
  'gerente',
};

/// Tarjeta "Expediente laboral" del detalle de un usuario: semáforo, resumen
/// y botón para abrirlo. No se muestra a quien no tiene `expedientes.ver`, a
/// roles sin expediente ni cuando el servidor dice que no se puede ver
/// (otra empresa o un rol superior).
class ResumenExpedienteCard extends StatefulWidget {
  const ResumenExpedienteCard({
    super.key,
    required this.usuarioId,
    required this.rol,
    this.api,
  });

  final String usuarioId;
  final String rol;
  final ExpedienteApi? api;

  static bool aplica(String rol) =>
      rolesConExpediente.contains(rol) &&
      PermissionService.instance.can('expedientes.ver');

  @override
  State<ResumenExpedienteCard> createState() => _ResumenExpedienteCardState();
}

class _ResumenExpedienteCardState extends State<ResumenExpedienteCard> {
  late final ExpedienteApi _api = widget.api ?? ExpedienteApi();
  ResumenExpediente? _resumen;
  bool _cargando = true;
  bool _oculto = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (ResumenExpedienteCard.aplica(widget.rol)) {
      _cargar();
    } else {
      _oculto = true;
    }
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final exp = await _api.obtener(widget.usuarioId);
      if (mounted) setState(() => _resumen = exp.resumen);
    } on ErrorModulo catch (e) {
      if (!mounted) return;
      setState(() {
        if (e.status == 404 || e.status == 403) {
          _oculto = true;
        } else {
          _error = e.mensaje;
        }
      });
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _abrir() async {
    final cambio = await Navigator.push<bool>(
      context,
      MaterialPageRoute(
        builder: (_) =>
            ExpedienteLaboralPage(usuarioId: widget.usuarioId, api: _api),
      ),
    );
    if (cambio == true && mounted) _cargar();
  }

  @override
  Widget build(BuildContext context) {
    if (_oculto) return const SizedBox.shrink();
    final r = _resumen;
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.folder_shared_outlined, color: AppTheme.primary),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Expediente laboral',
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                if (r != null) SemaforoChip(r.semaforo, texto: r.etiqueta),
              ],
            ),
            const SizedBox(height: 8),
            if (_cargando && r == null)
              const LinearProgressIndicator()
            else if (_error != null)
              Row(
                children: [
                  Expanded(child: Text(_error!)),
                  TextButton(
                    onPressed: _cargar,
                    child: const Text('Reintentar'),
                  ),
                ],
              )
            else if (r != null)
              Text(r.texto),
            const SizedBox(height: 8),
            Align(
              alignment: Alignment.centerRight,
              child: FilledButton.tonalIcon(
                onPressed: _abrir,
                icon: const Icon(Icons.folder_open_outlined),
                label: const Text('Ver expediente'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
