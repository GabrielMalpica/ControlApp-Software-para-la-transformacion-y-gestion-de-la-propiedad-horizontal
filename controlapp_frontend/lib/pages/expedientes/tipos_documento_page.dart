import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/expediente_api.dart';
import 'package:flutter_application_1/model/expediente_laboral_model.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Tipos de documento laboral de la empresa (`expedientes.configurar`):
/// nombre, categoría, si admite varios, si vence y cuándo avisar, y para qué
/// roles y funciones es obligatorio. Los del sistema no cambian de categoría
/// y ninguno se borra: se desactiva.
class TiposDocumentoPage extends StatefulWidget {
  const TiposDocumentoPage({super.key, this.api});

  final ExpedienteApi? api;

  @override
  State<TiposDocumentoPage> createState() => _TiposDocumentoPageState();
}

class _TiposDocumentoPageState extends State<TiposDocumentoPage> {
  late final ExpedienteApi _api = widget.api ?? ExpedienteApi();
  List<TipoDocumentoLaboral> _tipos = const [];
  bool _cargando = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = _tipos.isEmpty;
      _error = null;
    });
    try {
      final tipos = await _api.tipos();
      if (mounted) setState(() => _tipos = tipos);
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _formulario([TipoDocumentoLaboral? tipo]) async {
    final guardado = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => _FormularioTipo(api: _api, tipo: tipo),
    );
    if (guardado == true && mounted) {
      AppFeedback.showInfo(
        context,
        title: 'Listo',
        message: tipo == null ? 'Tipo creado.' : 'Tipo actualizado.',
      );
      _cargar();
    }
  }

  @override
  Widget build(BuildContext context) {
    final porCategoria = <String, List<TipoDocumentoLaboral>>{};
    for (final t in _tipos) {
      porCategoria.putIfAbsent(t.categoriaEtiqueta, () => []).add(t);
    }
    return Scaffold(
      appBar: AppBar(title: const Text('Tipos de documento laboral')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _formulario(),
        icon: const Icon(Icons.add),
        label: const Text('Nuevo tipo'),
      ),
      body: CargaModulo(
        cargando: _cargando,
        error: _error,
        onReintentar: _cargar,
        child: RefreshIndicator(
          onRefresh: _cargar,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(12, 12, 12, 96),
            children: [
              for (final entrada in porCategoria.entries) ...[
                Padding(
                  padding: const EdgeInsets.fromLTRB(4, 12, 4, 6),
                  child: Semantics(
                    header: true,
                    child: Text(
                      entrada.key,
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                ),
                for (final t in entrada.value)
                  Card(
                    margin: const EdgeInsets.only(bottom: 8),
                    child: ListTile(
                      title: Text(
                        t.nombre,
                        style: TextStyle(
                          fontWeight: FontWeight.w700,
                          color: t.activo ? null : AppTheme.textMuted,
                        ),
                      ),
                      subtitle: Text(
                        [
                          t.textoObligatorio,
                          if (t.manejaVencimiento)
                            'vence (aviso ${t.diasAvisoVencimiento} días antes)',
                          if (t.permiteVarios) 'admite varios',
                          if (!t.activo) 'inactivo',
                          if ((t.documentosVigentes ?? 0) > 0)
                            '${t.documentosVigentes} vigentes',
                        ].join(' · '),
                      ),
                      trailing: const Icon(Icons.edit_outlined),
                      onTap: () => _formulario(t),
                    ),
                  ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _FormularioTipo extends StatefulWidget {
  const _FormularioTipo({required this.api, this.tipo});

  final ExpedienteApi api;
  final TipoDocumentoLaboral? tipo;

  @override
  State<_FormularioTipo> createState() => _FormularioTipoState();
}

class _FormularioTipoState extends State<_FormularioTipo> {
  late final TextEditingController _nombre = TextEditingController(
    text: widget.tipo?.nombre,
  );
  late final TextEditingController _descripcion = TextEditingController(
    text: widget.tipo?.descripcion,
  );
  late final TextEditingController _dias = TextEditingController(
    text: '${widget.tipo?.diasAvisoVencimiento ?? 30}',
  );
  late String _categoria = widget.tipo?.categoria ?? 'OTROS';
  late bool _varios = widget.tipo?.permiteVarios ?? false;
  late bool _vence = widget.tipo?.manejaVencimiento ?? false;
  late bool _activo = widget.tipo?.activo ?? true;
  late final Set<String> _roles = {...?widget.tipo?.requeridoParaRoles};
  late final Set<String> _funciones = {...?widget.tipo?.requeridoParaFunciones};
  bool _guardando = false;
  String? _error;

  @override
  void dispose() {
    _nombre.dispose();
    _descripcion.dispose();
    _dias.dispose();
    super.dispose();
  }

  Future<void> _guardar() async {
    final nombre = _nombre.text.trim();
    final dias = int.tryParse(_dias.text.trim());
    if (nombre.length < 3) {
      setState(() => _error = 'Escribe el nombre del tipo.');
      return;
    }
    if (_vence && (dias == null || dias < 0 || dias > 365)) {
      setState(() => _error = 'Los días de aviso van de 0 a 365.');
      return;
    }
    final datos = <String, dynamic>{
      'nombre': nombre,
      if (!(widget.tipo?.sistema ?? false)) 'categoria': _categoria,
      'descripcion': _descripcion.text.trim().isEmpty
          ? null
          : _descripcion.text.trim(),
      'permiteVarios': _varios,
      'manejaVencimiento': _vence,
      'diasAvisoVencimiento': _vence
          ? dias
          : (widget.tipo?.diasAvisoVencimiento ?? 30),
      'requeridoParaRoles': _roles.toList(),
      'requeridoParaFunciones': _funciones.toList(),
    };
    setState(() {
      _guardando = true;
      _error = null;
    });
    try {
      final tipo = widget.tipo;
      if (tipo == null) {
        await widget.api.crearTipo(datos);
      } else {
        await widget.api.editarTipo(tipo.id, {...datos, 'activo': _activo});
      }
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _guardando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final sistema = widget.tipo?.sistema ?? false;
    return Padding(
      padding: EdgeInsets.only(
        bottom: MediaQuery.of(context).viewInsets.bottom,
      ),
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              widget.tipo == null ? 'Nuevo tipo de documento' : 'Editar tipo',
              style: Theme.of(
                context,
              ).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800),
            ),
            if (sistema)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  'Tipo del sistema: su categoría no cambia y la app lo usa '
                  'para los cursos, el examen o las afiliaciones.',
                  style: TextStyle(color: AppTheme.textMuted),
                ),
              ),
            const SizedBox(height: 16),
            TextField(
              controller: _nombre,
              enabled: !_guardando,
              decoration: const InputDecoration(
                labelText: 'Nombre',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String>(
              initialValue: _categoria,
              isExpanded: true,
              decoration: const InputDecoration(
                labelText: 'Categoría',
                border: OutlineInputBorder(),
              ),
              items: [
                for (final e in etiquetasCategoriaDocumento.entries)
                  DropdownMenuItem(value: e.key, child: Text(e.value)),
              ],
              onChanged: sistema || _guardando
                  ? null
                  : (v) => setState(() => _categoria = v ?? _categoria),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _descripcion,
              enabled: !_guardando,
              minLines: 1,
              maxLines: 3,
              maxLength: 500,
              decoration: const InputDecoration(
                labelText: 'Descripción (opcional)',
                border: OutlineInputBorder(),
              ),
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Admite varios documentos'),
              subtitle: const Text('Ej.: otrosí, certificaciones laborales.'),
              value: _varios,
              onChanged: _guardando ? null : (v) => setState(() => _varios = v),
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Vence'),
              subtitle: const Text('Pide la fecha de vencimiento y avisa.'),
              value: _vence,
              onChanged: _guardando ? null : (v) => setState(() => _vence = v),
            ),
            if (_vence)
              TextField(
                controller: _dias,
                enabled: !_guardando,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(
                  labelText: 'Avisar con cuántos días de anticipación',
                  border: OutlineInputBorder(),
                ),
              ),
            const SizedBox(height: 16),
            Text(
              'Obligatorio para estos roles',
              style: Theme.of(context).textTheme.titleSmall,
            ),
            Wrap(
              spacing: 8,
              children: [
                for (final e in etiquetasRolExpediente.entries)
                  FilterChip(
                    label: Text(e.value),
                    selected: _roles.contains(e.key),
                    onSelected: _guardando
                        ? null
                        : (v) => setState(
                            () => v ? _roles.add(e.key) : _roles.remove(e.key),
                          ),
                  ),
              ],
            ),
            const SizedBox(height: 12),
            Text(
              '…o para operarios con estas funciones',
              style: Theme.of(context).textTheme.titleSmall,
            ),
            Wrap(
              spacing: 8,
              children: [
                for (final e in etiquetasFuncionOperario.entries)
                  FilterChip(
                    label: Text(e.value),
                    selected: _funciones.contains(e.key),
                    onSelected: _guardando
                        ? null
                        : (v) => setState(
                            () => v
                                ? _funciones.add(e.key)
                                : _funciones.remove(e.key),
                          ),
                  ),
              ],
            ),
            if (widget.tipo != null)
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Activo'),
                subtitle: const Text(
                  'Uno inactivo no se pide ni se ofrece; sus documentos se '
                  'conservan.',
                ),
                value: _activo,
                onChanged: _guardando
                    ? null
                    : (v) => setState(() => _activo = v),
              ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(
                  _error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ),
            const SizedBox(height: 12),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(
                  onPressed: _guardando ? null : () => Navigator.pop(context),
                  child: const Text('Cancelar'),
                ),
                const SizedBox(width: 8),
                FilledButton(
                  onPressed: _guardando ? null : _guardar,
                  child: Text(_guardando ? 'Guardando…' : 'Guardar'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
