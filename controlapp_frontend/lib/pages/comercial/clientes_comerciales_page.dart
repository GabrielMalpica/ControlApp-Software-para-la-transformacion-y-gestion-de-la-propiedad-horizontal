import 'package:flutter/material.dart';

import 'package:flutter_application_1/api/comercial_api.dart';
import 'package:flutter_application_1/model/comercial_models.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/service/permission_service.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';

/// Directorio comercial: conjuntos de la empresa (con o sin ficha) y
/// prospectos o clientes particulares. No duplica conjuntos: su nombre, NIT y
/// dirección siguen saliendo del conjunto.
class ClientesComercialesPage extends StatefulWidget {
  const ClientesComercialesPage({super.key});

  @override
  State<ClientesComercialesPage> createState() =>
      _ClientesComercialesPageState();
}

class _ClientesComercialesPageState extends State<ClientesComercialesPage> {
  final ComercialApi _api = ComercialApi();
  final _buscar = TextEditingController();
  List<ClienteVista> _clientes = const [];
  String? _filtroEstado;
  bool _cargando = true;
  String? _error;

  bool get _puedeEditar => PermissionService.instance.can('cotizaciones.crear');

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  @override
  void dispose() {
    _buscar.dispose();
    super.dispose();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final lista = await _api.clientes(buscar: _buscar.text.trim());
      if (mounted) setState(() => _clientes = lista);
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final visibles = _filtroEstado == null
        ? _clientes
        : _clientes.where((c) => c.estado == _filtroEstado).toList();
    return Scaffold(
      appBar: AppBar(title: const Text('Clientes y prospectos')),
      floatingActionButton: _puedeEditar
          ? FloatingActionButton.extended(
              onPressed: () async {
                final nuevo = await mostrarFormularioCliente(context);
                if (nuevo != null) _cargar();
              },
              icon: const Icon(Icons.person_add_alt),
              label: const Text('Nuevo'),
            )
          : null,
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _buscar,
                    decoration: const InputDecoration(
                      prefixIcon: Icon(Icons.search),
                      hintText: 'Nombre, documento, correo o teléfono',
                    ),
                    onSubmitted: (_) => _cargar(),
                  ),
                ),
                const SizedBox(width: 8),
                DropdownButton<String?>(
                  value: _filtroEstado,
                  hint: const Text('Estado'),
                  items: [
                    const DropdownMenuItem<String?>(
                      value: null,
                      child: Text('Todos'),
                    ),
                    for (final e in const ['PROSPECTO', 'CLIENTE', 'INACTIVO'])
                      DropdownMenuItem<String?>(
                        value: e,
                        child: Text(etiquetaEstado(e)),
                      ),
                  ],
                  onChanged: (v) => setState(() => _filtroEstado = v),
                ),
              ],
            ),
          ),
          Expanded(
            child: CargaModulo(
              cargando: _cargando,
              error: _error,
              onReintentar: _cargar,
              child: visibles.isEmpty
                  ? const Center(child: Text('No hay clientes con ese filtro.'))
                  : RefreshIndicator(
                      onRefresh: _cargar,
                      child: ListView.builder(
                        padding: const EdgeInsets.fromLTRB(12, 8, 12, 80),
                        itemCount: visibles.length,
                        itemBuilder: (_, i) => _tarjeta(visibles[i]),
                      ),
                    ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _tarjeta(ClienteVista c) {
    final detalle = [
      etiquetaEstado(c.tipo),
      if (c.documento != null) c.documento!,
      if (c.contactoNombre != null) 'Contacto: ${c.contactoNombre}',
      if (c.telefono != null) c.telefono!,
      if (c.correo != null) c.correo!,
    ].join(' · ');
    return Card(
      child: ListTile(
        leading: Icon(
          c.conjuntoId != null
              ? Icons.apartment
              : (c.tipo == 'EMPRESA' ? Icons.business : Icons.person_outline),
        ),
        title: Text(c.nombre),
        subtitle: Text(
          c.sinFicha
              ? '$detalle\nConjunto sin ficha comercial: se crea al cotizarle.'
              : detalle,
        ),
        isThreeLine: c.sinFicha,
        trailing: EstadoChip(
          c.estado,
          color: c.estado == 'PROSPECTO'
              ? Colors.orange
              : (c.estado == 'INACTIVO' ? Colors.grey : null),
        ),
        onTap: !_puedeEditar || c.id == null
            ? null
            : () async {
                final editado = await mostrarFormularioCliente(
                  context,
                  cliente: c,
                );
                if (editado != null) _cargar();
              },
      ),
    );
  }
}

/// Crea un prospecto/cliente o edita su ficha. Si el servidor avisa de un
/// posible duplicado, muestra las coincidencias y deja crearlo de todas formas
/// (no si es el mismo documento). Devuelve la ficha guardada.
Future<ClienteVista?> mostrarFormularioCliente(
  BuildContext context, {
  ClienteVista? cliente,
}) {
  return showModalBottomSheet<ClienteVista>(
    context: context,
    isScrollControlled: true,
    builder: (_) => Padding(
      padding: EdgeInsets.only(
        bottom: MediaQuery.of(context).viewInsets.bottom,
      ),
      child: _FormularioCliente(cliente: cliente),
    ),
  );
}

class _FormularioCliente extends StatefulWidget {
  const _FormularioCliente({this.cliente});

  final ClienteVista? cliente;

  @override
  State<_FormularioCliente> createState() => _FormularioClienteState();
}

class _FormularioClienteState extends State<_FormularioCliente> {
  final ComercialApi _api = ComercialApi();
  late final Map<String, TextEditingController> _c;
  late String _tipo;
  late String _estado;
  String? _tipoDocumento;
  bool _guardando = false;

  bool get _esConjunto => widget.cliente?.conjuntoId != null;

  @override
  void initState() {
    super.initState();
    final c = widget.cliente;
    _c = {
      'nombre': TextEditingController(text: c?.nombre ?? ''),
      'documento': TextEditingController(text: c?.documento ?? ''),
      'correo': TextEditingController(text: c?.correo ?? ''),
      'telefono': TextEditingController(text: c?.telefono ?? ''),
      'direccion': TextEditingController(text: c?.direccion ?? ''),
      'ciudad': TextEditingController(text: c?.ciudad ?? ''),
      'contactoNombre': TextEditingController(text: c?.contactoNombre ?? ''),
      'contactoCargo': TextEditingController(text: c?.contactoCargo ?? ''),
      'observaciones': TextEditingController(text: c?.observaciones ?? ''),
    };
    _tipo = c?.tipo.isNotEmpty == true ? c!.tipo : 'PERSONA_NATURAL';
    _estado = c?.estado.isNotEmpty == true ? c!.estado : 'PROSPECTO';
    _tipoDocumento = c?.tipoDocumento;
  }

  @override
  void dispose() {
    for (final c in _c.values) {
      c.dispose();
    }
    super.dispose();
  }

  String? _valor(String clave) {
    final v = _c[clave]!.text.trim();
    return v.isEmpty ? null : v;
  }

  Map<String, dynamic> _datos() => {
    'estado': _estado,
    'contactoNombre': _valor('contactoNombre'),
    'contactoCargo': _valor('contactoCargo'),
    'observaciones': _valor('observaciones'),
    'correo': _valor('correo'),
    'telefono': _valor('telefono'),
    'ciudad': _valor('ciudad'),
    if (!_esConjunto) ...{
      'tipo': _tipo,
      'nombre': _valor('nombre'),
      'tipoDocumento': _tipoDocumento,
      'documento': _valor('documento'),
      'direccion': _valor('direccion'),
    },
  };

  Future<void> _guardar({bool ignorarDuplicados = false}) async {
    if (!_esConjunto && (_valor('nombre')?.length ?? 0) < 2) {
      AppFeedback.showError(context, message: 'Escriba el nombre del cliente.');
      return;
    }
    setState(() => _guardando = true);
    try {
      final c = widget.cliente;
      final guardado = c?.id != null
          ? await _api.editarCliente(c!.id!, _datos())
          : await _api.crearCliente({
              ..._datos(),
              if (ignorarDuplicados) 'ignorarDuplicados': true,
            });
      if (mounted) Navigator.pop(context, guardado);
    } catch (e) {
      final mensaje = AppError.messageOf(e);
      if (!mounted) return;
      if (mensaje.startsWith('Posible cliente duplicado') &&
          !ignorarDuplicados) {
        final crear = await confirmar(
          context,
          titulo: 'Posible cliente duplicado',
          mensaje:
              '$mensaje\n\nSi es otra persona o empresa, puede crearlo de todas formas. Anote en observaciones por qué no es el mismo.',
          accion: 'Crear de todas formas',
        );
        if (crear && mounted) {
          setState(() => _guardando = false);
          return _guardar(ignorarDuplicados: true);
        }
      } else {
        AppFeedback.showError(context, message: mensaje);
      }
    } finally {
      if (mounted) setState(() => _guardando = false);
    }
  }

  Widget _campo(
    String clave,
    String etiqueta, {
    TextInputType? teclado,
    int lineas = 1,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 8),
    child: TextField(
      controller: _c[clave],
      keyboardType: teclado,
      minLines: lineas,
      maxLines: lineas,
      decoration: InputDecoration(labelText: etiqueta),
    ),
  );

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              widget.cliente == null
                  ? 'Nuevo prospecto o cliente'
                  : widget.cliente!.nombre,
              style: Theme.of(context).textTheme.titleLarge,
            ),
            if (_esConjunto)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 8),
                child: Text(
                  'Es un conjunto de la empresa: el nombre, el NIT y la dirección se cambian en el conjunto.',
                ),
              ),
            const SizedBox(height: 8),
            if (!_esConjunto) ...[
              DropdownButtonFormField<String>(
                initialValue: _tipo,
                decoration: const InputDecoration(labelText: 'Tipo'),
                items: const [
                  DropdownMenuItem(
                    value: 'PERSONA_NATURAL',
                    child: Text('Persona natural (Control Hogar)'),
                  ),
                  DropdownMenuItem(value: 'EMPRESA', child: Text('Empresa')),
                  DropdownMenuItem(
                    value: 'PROPIEDAD_HORIZONTAL',
                    child: Text('Propiedad horizontal sin contrato'),
                  ),
                ],
                onChanged: (v) => setState(() => _tipo = v ?? _tipo),
              ),
              const SizedBox(height: 8),
              _campo('nombre', 'Nombre o razón social'),
              Row(
                children: [
                  Expanded(
                    child: DropdownButtonFormField<String>(
                      initialValue: _tipoDocumento,
                      decoration: const InputDecoration(labelText: 'Tipo doc.'),
                      items:
                          const ['NIT', 'CC', 'CE', 'PASAPORTE', 'PPT', 'OTRO']
                              .map(
                                (t) =>
                                    DropdownMenuItem(value: t, child: Text(t)),
                              )
                              .toList(),
                      onChanged: (v) => setState(() => _tipoDocumento = v),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    flex: 2,
                    child: _campo('documento', 'Número de documento'),
                  ),
                ],
              ),
              _campo('direccion', 'Dirección'),
            ],
            DropdownButtonFormField<String>(
              initialValue: _estado,
              decoration: const InputDecoration(labelText: 'Estado'),
              items: const ['PROSPECTO', 'CLIENTE', 'INACTIVO']
                  .map(
                    (e) => DropdownMenuItem(
                      value: e,
                      child: Text(etiquetaEstado(e)),
                    ),
                  )
                  .toList(),
              onChanged: (v) => setState(() => _estado = v ?? _estado),
            ),
            const SizedBox(height: 8),
            _campo('ciudad', 'Ciudad'),
            _campo('correo', 'Correo', teclado: TextInputType.emailAddress),
            _campo('telefono', 'Teléfono', teclado: TextInputType.phone),
            _campo('contactoNombre', 'Persona de contacto'),
            _campo('contactoCargo', 'Cargo del contacto'),
            _campo('observaciones', 'Observaciones', lineas: 3),
            const SizedBox(height: 8),
            FilledButton.icon(
              onPressed: _guardando ? null : () => _guardar(),
              icon: const Icon(Icons.save),
              label: Text(_guardando ? 'Guardando…' : 'Guardar'),
            ),
          ],
        ),
      ),
    );
  }
}
