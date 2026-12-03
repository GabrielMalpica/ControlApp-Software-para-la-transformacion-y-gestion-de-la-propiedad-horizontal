import 'package:flutter/material.dart';
import '../../api/gerente_api.dart';
import 'package:flutter_application_1/api/conjunto_api.dart';
import 'package:flutter_application_1/model/conjunto_model.dart';
import 'package:flutter_application_1/model/necesidad_operario_model.dart';

import '../../service/theme.dart';
import '../../service/app_error.dart';
import '../../service/api_exception.dart';
import '../../model/usuario_model.dart';
import '../../repositories/usuario_repository.dart';
import '../../utils/enums/usuario_enums.dart';
import '../../utils/enums/usuario_enums_service.dart';

import 'package:flutter_application_1/service/app_feedback.dart';
import 'package:flutter_application_1/widgets/skeleton.dart';
import 'package:flutter_application_1/widgets/expediente/documentos_contratacion.dart';
import 'package:flutter_application_1/widgets/searchable_select_field.dart';
import 'package:flutter_application_1/widgets/usuario/hoja_vida_campos.dart';

class CrearUsuarioPage extends StatefulWidget {
  final String nit;

  const CrearUsuarioPage({super.key, required this.nit});

  @override
  State<CrearUsuarioPage> createState() => _CrearUsuarioPageState();
}

class _CrearUsuarioPageState extends State<CrearUsuarioPage> {
  final _formKey = GlobalKey<FormState>();

  final UsuarioRepository _usuarioRepository = UsuarioRepository();
  final GerenteApi _gerenteApi = GerenteApi();
  final ConjuntoApi _conjuntoApi = ConjuntoApi();
  final UsuarioEnumsService _enumsService = UsuarioEnumsService();

  // 🔹 Enums cargados desde el backend
  UsuarioEnums? _enums;
  bool _cargandoEnums = true;
  String? _errorEnums;

  // 🔹 Controladores
  final _nombreCtrl = TextEditingController();
  final _correoCtrl = TextEditingController();
  final _telefonoCtrl = TextEditingController();
  final _cedulaCtrl = TextEditingController();
  final _direccionCtrl = TextEditingController();
  final _observacionesOperarioCtrl = TextEditingController();
  final _contactoNombreCtrl = TextEditingController();
  final _contactoParentescoCtrl = TextEditingController();
  final _contactoTelefonoCtrl = TextEditingController();

  // 🔹 Variables generales usuario
  String? rolSeleccionado; // Rol (enum backend)
  String? estadoCivilSeleccionado;
  DateTime? fechaNacimiento;
  bool padresVivos = true;
  int numeroHijos = 0;

  String? tipoSangre, eps, fondo, arl, cajaCompensacion, tipoContrato, jornada;
  String? tallaCamisa, tallaPantalon, tallaCalzado;

  // ✅ NUEVO
  bool activo = true;
  String? patronJornada; // enum backend

  // 🔹 Para operario
  final Set<String> funcionesSeleccionadas = {}; // TipoFuncion[]
  bool cursoSalvamentoAcuatico = false;
  bool cursoAlturas = false;
  bool examenIngreso = false;
  DateTime? fechaIngresoOperario;

  bool _isSaving = false;

  // Documentos de contratación elegidos (se suben después de crear el
  // usuario; si fallan, el usuario no se deshace).
  final DocumentosContratacionController _documentos =
      DocumentosContratacionController();

  List<Conjunto> _conjuntos = [];
  bool _cargandoConjuntos = true;
  String? _errorConjuntos;
  String? _conjuntoSeleccionadoNit;

  // Vacantes (necesidades operativas) del conjunto seleccionado, para poder
  // elegir de una vez en qué plaza entra el operario nuevo.
  List<NecesidadOperario> _necesidadesConjunto = [];
  bool _cargandoNecesidades = false;
  int? _vacanteSeleccionadaId;

  @override
  void initState() {
    super.initState();
    _cargarEnums();
    _cargarConjuntos();
  }

  @override
  void dispose() {
    _nombreCtrl.dispose();
    _correoCtrl.dispose();
    _telefonoCtrl.dispose();
    _cedulaCtrl.dispose();
    _direccionCtrl.dispose();
    _observacionesOperarioCtrl.dispose();
    _contactoNombreCtrl.dispose();
    _contactoParentescoCtrl.dispose();
    _contactoTelefonoCtrl.dispose();
    _documentos.dispose();
    super.dispose();
  }

  void _cargarRequisitos() {
    _documentos.cargar(
      rol: rolSeleccionado,
      funciones: rolSeleccionado == 'operario'
          ? funcionesSeleccionadas.toList()
          : const [],
    );
  }

  /// Apaga un curso o el examen: el soporte elegido ya no aplica.
  void _cambiarInterruptor(String campo, bool valor) {
    setState(() {
      switch (campo) {
        case 'cursoSalvamentoAcuatico':
          cursoSalvamentoAcuatico = valor;
        case 'cursoAlturas':
          cursoAlturas = valor;
        case 'examenIngreso':
          examenIngreso = valor;
      }
    });
    if (!valor) _documentos.quitarTipo(codigosSoporteOperario[campo]!);
  }

  Future<void> _cargarConjuntos() async {
    try {
      final lista = await _gerenteApi.listarConjuntos();
      setState(() {
        _conjuntos = lista;
        final fromDashboardNit = widget.nit;
        final existe = lista.any((c) => c.nit == fromDashboardNit);
        _conjuntoSeleccionadoNit = existe
            ? fromDashboardNit
            : (lista.isNotEmpty ? lista.first.nit : null);
        _cargandoConjuntos = false;
        _errorConjuntos = null;
      });
      _cargarNecesidades(_conjuntoSeleccionadoNit);
    } catch (e) {
      setState(() {
        _cargandoConjuntos = false;
        _errorConjuntos = AppError.messageOf(e);
      });
    }
  }

  /// Vacantes del conjunto elegido, para poder asignar al operario nuevo de
  /// una vez en vez de tener que volver a entrar al conjunto después. No
  /// bloquea la creación si falla: es un paso opcional.
  Future<void> _cargarNecesidades(String? nit) async {
    setState(() {
      _necesidadesConjunto = [];
      _vacanteSeleccionadaId = null;
    });
    if (nit == null || nit.trim().isEmpty) return;
    setState(() => _cargandoNecesidades = true);
    try {
      final lista = await _conjuntoApi.listarNecesidades(nit);
      if (!mounted) return;
      setState(() {
        _necesidadesConjunto = lista;
        _cargandoNecesidades = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _cargandoNecesidades = false);
    }
  }

  /// Vacantes sin ocupar cuyos roles requeridos están todos dentro de los
  /// que se seleccionaron para el operario (igual que valida el backend).
  List<NecesidadOperario> get _vacantesCompatibles {
    if (funcionesSeleccionadas.isEmpty) return const [];
    return _necesidadesConjunto
        .where(
          (n) => !n.ocupada && n.roles.every(funcionesSeleccionadas.contains),
        )
        .toList();
  }

  Future<void> _cargarEnums() async {
    try {
      final enums = await _enumsService.cargarEnumsUsuario();
      setState(() {
        _enums = enums;
        _cargandoEnums = false;
        _errorEnums = null;
      });
    } catch (e) {
      setState(() {
        _cargandoEnums = false;
        _errorEnums = AppError.messageOf(e);
      });
    }
  }

  // 🔹 Selector genérico de fecha
  Future<void> _seleccionarFecha({
    required ValueChanged<DateTime> onSelected,
    DateTime? initial,
    String? helpText,
  }) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: initial ?? DateTime.now(),
      firstDate: DateTime(1950),
      lastDate: DateTime.now().add(const Duration(days: 365)),
      helpText: helpText,
    );
    if (picked != null) onSelected(picked);
  }

  // 🔹 Helper para mostrar enums bonitos
  String prettyEnum(String raw) {
    if (raw.isEmpty) return raw;
    final withSpaces = raw.toLowerCase().replaceAll('_', ' ');
    return withSpaces[0].toUpperCase() + withSpaces.substring(1);
  }

  // 🔹 Construir el objeto Usuario que el backend espera
  Usuario _buildUsuarioFromForm() {
    return Usuario(
      cedula: _cedulaCtrl.text,
      nombre: _nombreCtrl.text,
      correo: _correoCtrl.text,
      rol: rolSeleccionado!, // enum Rol
      telefono: BigInt.parse(_telefonoCtrl.text),
      fechaNacimiento: fechaNacimiento ?? DateTime.now(),
      direccion: _direccionCtrl.text.isEmpty ? null : _direccionCtrl.text,
      estadoCivil: estadoCivilSeleccionado,
      numeroHijos: numeroHijos,
      padresVivos: padresVivos,
      tipoSangre: tipoSangre,
      eps: eps,
      fondoPensiones: fondo,
      arl: arl,
      cajaCompensacion: cajaCompensacion,
      tallaCamisa: tallaCamisa,
      tallaPantalon: tallaPantalon,
      tallaCalzado: tallaCalzado,
      tipoContrato: tipoContrato,
      contactoEmergenciaNombre: textoOpcional(_contactoNombreCtrl),
      contactoEmergenciaParentesco: textoOpcional(_contactoParentescoCtrl),
      contactoEmergenciaTelefono: textoOpcional(_contactoTelefonoCtrl),
      jornadaLaboral: jornada,

      // ✅ NUEVO
      activo: activo,
      patronJornada:
          (rolSeleccionado == 'operario' && jornada == 'MEDIO_TIEMPO')
          ? patronJornada
          : null,
    );
  }

  // 🔹 Guardar usuario (crear usuario + asignar rol)
  Future<void> _guardarUsuario() async {
    if (!_formKey.currentState!.validate()) return;

    if (rolSeleccionado == null) {
      AppFeedback.showFromSnackBar(
        context,
        const SnackBar(
          content: Text("Seleccione un rol para el usuario"),
          backgroundColor: Colors.orange,
        ),
      );
      return;
    }

    // ✅ Validación patrón de medio tiempo
    if (rolSeleccionado == 'operario' && jornada == 'MEDIO_TIEMPO') {
      if (patronJornada == null || patronJornada!.isEmpty) {
        AppFeedback.showFromSnackBar(
          context,
          const SnackBar(
            content: Text("Seleccione el patrón de medio tiempo"),
            backgroundColor: Colors.orange,
          ),
        );
        return;
      }
    }

    // Validaciones extra para operario
    if (rolSeleccionado == 'operario') {
      if (funcionesSeleccionadas.isEmpty) {
        AppFeedback.showFromSnackBar(
          context,
          const SnackBar(
            content: Text("Seleccione al menos una función para el operario"),
            backgroundColor: Colors.orange,
          ),
        );
        return;
      }
      if (fechaIngresoOperario == null) {
        AppFeedback.showFromSnackBar(
          context,
          const SnackBar(
            content: Text("Seleccione la fecha de ingreso del operario"),
            backgroundColor: Colors.orange,
          ),
        );
        return;
      }
    }

    final usuario = _buildUsuarioFromForm();

    setState(() => _isSaving = true);

    Usuario? usuarioCreado;
    var administradorRecuperado = false;

    try {
      // 1️⃣ Crear el usuario base
      try {
        usuarioCreado = await _usuarioRepository.crearUsuario(usuario);
      } on ApiException catch (error) {
        if (error.reason != 'USER_ALREADY_EXISTS' ||
            rolSeleccionado != 'administrador') {
          rethrow;
        }
        if (_conjuntoSeleccionadoNit == null ||
            _conjuntoSeleccionadoNit!.trim().isEmpty) {
          rethrow;
        }
        // Reutilizamos la cuenta existente y delegamos la asignación al flujo
        // transaccional, que también reemplaza al administrador anterior.
        administradorRecuperado = true;
        usuarioCreado = usuario;
      }

      // 2️⃣ Asignar el rol correspondiente usando endpoints del gerente
      switch (rolSeleccionado) {
        case 'operario':
          await _gerenteApi.asignarOperario(
            usuarioId: usuarioCreado.cedula,
            funciones: funcionesSeleccionadas.toList(),
            cursoSalvamentoAcuatico: cursoSalvamentoAcuatico,
            cursoAlturas: cursoAlturas,
            examenIngreso: examenIngreso,
            fechaIngreso: fechaIngresoOperario!,
            observaciones: _observacionesOperarioCtrl.text,
          );

          if (_conjuntoSeleccionadoNit != null &&
              _conjuntoSeleccionadoNit!.trim().isNotEmpty) {
            await _gerenteApi.asignarOperarioAConjunto(
              conjuntoNit: _conjuntoSeleccionadoNit!,
              operarioCedula: usuarioCreado.cedula,
            );

            if (_vacanteSeleccionadaId != null) {
              await _conjuntoApi.asignarOperarioNecesidad(
                conjuntoNit: _conjuntoSeleccionadoNit!,
                necesidadId: _vacanteSeleccionadaId!,
                operarioId: usuarioCreado.cedula,
              );
            }
          }
          break;

        case 'supervisor':
          await _gerenteApi.asignarSupervisor(usuarioId: usuarioCreado.cedula);
          break;

        case 'administrador':
          final conjuntoNit = _conjuntoSeleccionadoNit;
          if (conjuntoNit == null || conjuntoNit.trim().isEmpty) {
            throw Exception('Seleccione un conjunto para el administrador.');
          }
          await _gerenteApi.reemplazarAdministradorEnConjunto(
            usuarioId: usuarioCreado.cedula,
            conjuntoId: conjuntoNit,
          );
          break;

        case 'jefe_operaciones':
          await _gerenteApi.asignarJefeOperaciones(
            usuarioId: usuarioCreado.cedula,
          );
          break;
      }

      if (!mounted) return;
      // 3️⃣ Documentos de contratación: el usuario ya existe y NO se deshace
      // si alguno falla (quedan pendientes en su expediente).
      var documentosPendientes = 0;
      if (_documentos.cantidad > 0 &&
          rolSeleccionado != 'administrador' &&
          !administradorRecuperado) {
        try {
          documentosPendientes = await subirDocumentosDeContratacion(
            context,
            usuarioId: usuarioCreado.cedula,
            controller: _documentos,
          );
        } catch (_) {
          documentosPendientes = _documentos.cantidad;
        }
      }
      if (!mounted) return;
      await _mostrarGuardadoYVolverMenu(
        administradorRecuperado: administradorRecuperado,
        documentosPendientes: documentosPendientes,
      );
    } catch (e) {
      if (usuarioCreado != null && !administradorRecuperado) {
        try {
          await _usuarioRepository.eliminarUsuario(usuarioCreado.cedula);
        } catch (_) {
          // Si falla la compensación, conservamos el error original
        }
      }

      if (!mounted) return;
      AppFeedback.showFromSnackBar(
        context,
        SnackBar(
          content: Text('Error al crear usuario: ${AppError.messageOf(e)}'),
          backgroundColor: Colors.red,
        ),
      );
    } finally {
      if (mounted) setState(() => _isSaving = false);
    }
  }

  Future<void> _mostrarGuardadoYVolverMenu({
    bool administradorRecuperado = false,
    int documentosPendientes = 0,
  }) async {
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('Éxito'),
        content: Text(
          administradorRecuperado
              ? 'La cuenta existente quedó asignada al conjunto y reemplazó al administrador anterior. Se conservaron sus datos y contraseña.'
              : documentosPendientes > 0
              ? 'Usuario creado. $documentosPendientes documento(s) no se subieron: '
                    'súbelos desde su expediente laboral.'
              : 'Guardado correctamente.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(),
            child: const Text('Aceptar'),
          ),
        ],
      ),
    );

    if (!mounted) return;
    if (Navigator.of(context).canPop()) {
      Navigator.of(context).pop(true);
      return;
    }

    Navigator.pushNamedAndRemoveUntil(
      context,
      '/home-gerente',
      (route) => false,
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_cargandoEnums) {
      return const Scaffold(body: SkeletonList());
    }

    if (_errorEnums != null || _enums == null) {
      return Scaffold(
        appBar: AppBar(
          backgroundColor: AppTheme.primary,
          title: const Text(
            "Crear Usuario",
            style: TextStyle(color: Colors.white),
          ),
        ),
        body: Center(child: Text("Error cargando catálogos: $_errorEnums")),
      );
    }

    final enums = _enums!;

    return Scaffold(
      backgroundColor: AppTheme.background,
      appBar: AppBar(
        backgroundColor: AppTheme.primary,
        title: Text(
          "Crear Usuario - Proyecto ${widget.nit}",
          style: const TextStyle(color: Colors.white),
        ),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Form(
          key: _formKey,
          child: Column(
            children: [
              Align(
                alignment: Alignment.centerLeft,
                child: Text(
                  "🧑‍💼 Registro de Nuevo Usuario",
                  style: TextStyle(
                    fontWeight: FontWeight.bold,
                    fontSize: 20,
                    color: AppTheme.primary,
                  ),
                ),
              ),
              const SizedBox(height: 16),

              // ───────── CARD DATOS BÁSICOS ─────────
              Card(
                elevation: 2,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    children: [
                      Row(
                        children: [
                          Icon(Icons.person_outline, color: AppTheme.primary),
                          const SizedBox(width: 8),
                          const Text(
                            "Datos personales",
                            style: TextStyle(
                              fontWeight: FontWeight.bold,
                              fontSize: 16,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),

                      LayoutBuilder(
                        builder: (context, constraints) {
                          final isWide = constraints.maxWidth > 600;
                          return Column(
                            children: [
                              Flex(
                                direction: isWide
                                    ? Axis.horizontal
                                    : Axis.vertical,
                                mainAxisAlignment:
                                    MainAxisAlignment.spaceBetween,
                                children: [
                                  Expanded(
                                    child: Padding(
                                      padding: const EdgeInsets.all(4),
                                      child: TextFormField(
                                        controller: _nombreCtrl,
                                        decoration: const InputDecoration(
                                          labelText: "Nombre completo",
                                          border: OutlineInputBorder(),
                                        ),
                                        validator: (v) => v == null || v.isEmpty
                                            ? 'Ingrese el nombre completo'
                                            : null,
                                      ),
                                    ),
                                  ),
                                  Expanded(
                                    child: Padding(
                                      padding: const EdgeInsets.all(4),
                                      child: TextFormField(
                                        controller: _cedulaCtrl,
                                        keyboardType: TextInputType.number,
                                        decoration: const InputDecoration(
                                          labelText: "Cédula",
                                          border: OutlineInputBorder(),
                                        ),
                                        validator: (v) => v == null || v.isEmpty
                                            ? 'Ingrese la cédula'
                                            : null,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              Flex(
                                direction: isWide
                                    ? Axis.horizontal
                                    : Axis.vertical,
                                mainAxisAlignment:
                                    MainAxisAlignment.spaceBetween,
                                children: [
                                  Expanded(
                                    child: Padding(
                                      padding: const EdgeInsets.all(4),
                                      child: TextFormField(
                                        controller: _correoCtrl,
                                        decoration: const InputDecoration(
                                          labelText: "Correo electrónico",
                                          border: OutlineInputBorder(),
                                        ),
                                        validator: (v) =>
                                            v == null || !v.contains('@')
                                            ? 'Correo inválido'
                                            : null,
                                      ),
                                    ),
                                  ),
                                  Expanded(
                                    child: Padding(
                                      padding: const EdgeInsets.all(4),
                                      child: TextFormField(
                                        controller: _telefonoCtrl,
                                        keyboardType: TextInputType.number,
                                        decoration: const InputDecoration(
                                          labelText: "Teléfono",
                                          border: OutlineInputBorder(),
                                        ),
                                        validator: (v) => v == null || v.isEmpty
                                            ? 'Ingrese un teléfono'
                                            : null,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              Flex(
                                direction: isWide
                                    ? Axis.horizontal
                                    : Axis.vertical,
                                children: [
                                  Expanded(
                                    child: Padding(
                                      padding: const EdgeInsets.all(4),
                                      child: InkWell(
                                        onTap: () => _seleccionarFecha(
                                          onSelected: (d) => setState(
                                            () => fechaNacimiento = d,
                                          ),
                                          initial: fechaNacimiento,
                                          helpText: "Fecha de nacimiento",
                                        ),
                                        child: InputDecorator(
                                          decoration: const InputDecoration(
                                            labelText: "Fecha de nacimiento",
                                            border: OutlineInputBorder(),
                                          ),
                                          child: Text(
                                            fechaNacimiento == null
                                                ? "Seleccionar fecha"
                                                : "${fechaNacimiento!.day}/${fechaNacimiento!.month}/${fechaNacimiento!.year}",
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                  Expanded(
                                    child: Padding(
                                      padding: const EdgeInsets.all(4),
                                      child: TextFormField(
                                        controller: _direccionCtrl,
                                        decoration: const InputDecoration(
                                          labelText: "Dirección (opcional)",
                                          border: OutlineInputBorder(),
                                        ),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          );
                        },
                      ),
                    ],
                  ),
                ),
              ),

              const SizedBox(height: 12),

              // ───────── CARD INFO FAMILIAR Y SALUD ─────────
              Card(
                elevation: 2,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    children: [
                      Row(
                        children: [
                          Icon(Icons.family_restroom, color: AppTheme.primary),
                          const SizedBox(width: 8),
                          const Text(
                            "Información familiar y salud",
                            style: TextStyle(
                              fontWeight: FontWeight.bold,
                              fontSize: 16,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      Row(
                        children: [
                          const Text("Número de hijos: "),
                          const SizedBox(width: 8),
                          IconButton(
                            onPressed: () => setState(() {
                              if (numeroHijos > 0) numeroHijos--;
                            }),
                            icon: const Icon(Icons.remove_circle_outline),
                          ),
                          Text("$numeroHijos"),
                          IconButton(
                            onPressed: () => setState(() => numeroHijos++),
                            icon: const Icon(Icons.add_circle_outline),
                          ),
                        ],
                      ),
                      SwitchListTile(
                        title: const Text("¿Padres vivos? (opcional)"),
                        value: padresVivos,
                        onChanged: (v) => setState(() => padresVivos = v),
                      ),
                      const SizedBox(height: 8),
                      DropdownButtonFormField<String>(
                        initialValue: estadoCivilSeleccionado,
                        items: enums.estadosCiviles
                            .map(
                              (e) => DropdownMenuItem(
                                value: e,
                                child: Text(prettyEnum(e)),
                              ),
                            )
                            .toList(),
                        onChanged: (v) =>
                            setState(() => estadoCivilSeleccionado = v),
                        decoration: const InputDecoration(
                          labelText: "Estado civil (opcional)",
                          border: OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 8),
                      DropdownButtonFormField<String>(
                        initialValue: tipoSangre,
                        items: enums.tiposSangre
                            .map(
                              (t) => DropdownMenuItem(
                                value: t,
                                child: Text(prettyEnum(t)),
                              ),
                            )
                            .toList(),
                        onChanged: (v) => setState(() => tipoSangre = v),
                        decoration: const InputDecoration(
                          labelText: "Tipo de sangre (opcional)",
                          border: OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 8),
                      DropdownButtonFormField<String>(
                        initialValue: eps,
                        items: enums.eps
                            .map(
                              (e) => DropdownMenuItem(
                                value: e,
                                child: Text(prettyEnum(e)),
                              ),
                            )
                            .toList(),
                        onChanged: (v) => setState(() => eps = v),
                        decoration: const InputDecoration(
                          labelText: "EPS (opcional)",
                          border: OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 8),
                      DropdownButtonFormField<String>(
                        initialValue: fondo,
                        items: enums.fondosPensiones
                            .map(
                              (f) => DropdownMenuItem(
                                value: f,
                                child: Text(prettyEnum(f)),
                              ),
                            )
                            .toList(),
                        onChanged: (v) => setState(() => fondo = v),
                        decoration: const InputDecoration(
                          labelText: "Fondo de pensiones (opcional)",
                          border: OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 8),
                      ArlCajaCampos(
                        opcionesArl: enums.arl,
                        opcionesCaja: enums.cajasCompensacion,
                        arl: arl,
                        cajaCompensacion: cajaCompensacion,
                        onArl: (v) => setState(() => arl = v),
                        onCajaCompensacion: (v) =>
                            setState(() => cajaCompensacion = v),
                      ),
                    ],
                  ),
                ),
              ),

              const SizedBox(height: 12),

              ContactoEmergenciaCard(
                nombreCtrl: _contactoNombreCtrl,
                parentescoCtrl: _contactoParentescoCtrl,
                telefonoCtrl: _contactoTelefonoCtrl,
              ),

              const SizedBox(height: 12),

              // ───────── CARD INFO LABORAL GENERAL ─────────
              Card(
                elevation: 2,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    children: [
                      Row(
                        children: [
                          Icon(Icons.badge_outlined, color: AppTheme.primary),
                          const SizedBox(width: 8),
                          const Text(
                            "Información laboral general",
                            style: TextStyle(
                              fontWeight: FontWeight.bold,
                              fontSize: 16,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),

                      // ✅ Switch Activo
                      SwitchListTile(
                        title: const Text("Usuario activo"),
                        value: activo,
                        onChanged: (v) => setState(() => activo = v),
                      ),
                      const SizedBox(height: 8),

                      DropdownButtonFormField<String>(
                        initialValue: rolSeleccionado,
                        items: enums.roles
                            .map(
                              (r) => DropdownMenuItem(
                                value: r,
                                child: Text(prettyEnum(r)),
                              ),
                            )
                            .toList(),
                        onChanged: (v) {
                          setState(() {
                            rolSeleccionado = v;

                            // si deja de ser operario, no aplica patrón
                            if (rolSeleccionado != 'operario') {
                              patronJornada = null;
                            }
                          });
                          _cargarRequisitos();
                        },
                        decoration: const InputDecoration(
                          labelText: "Rol",
                          border: OutlineInputBorder(),
                        ),
                        validator: (v) =>
                            v == null ? 'Seleccione un rol' : null,
                      ),
                      const SizedBox(height: 12),

                      DropdownButtonFormField<String>(
                        initialValue: tipoContrato,
                        items: enums.tiposContrato
                            .map(
                              (t) => DropdownMenuItem(
                                value: t,
                                child: Text(prettyEnum(t)),
                              ),
                            )
                            .toList(),
                        onChanged: (v) => setState(() => tipoContrato = v),
                        decoration: const InputDecoration(
                          labelText: "Tipo de contrato (opcional)",
                          border: OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 8),

                      DropdownButtonFormField<String>(
                        initialValue: jornada,
                        items: enums.jornadasLaborales
                            .map(
                              (j) => DropdownMenuItem(
                                value: j,
                                child: Text(prettyEnum(j)),
                              ),
                            )
                            .toList(),
                        onChanged: (v) {
                          setState(() {
                            jornada = v;

                            // ✅ patrón solo aplica a operario en medio tiempo
                            if (rolSeleccionado != 'operario' ||
                                jornada != 'MEDIO_TIEMPO') {
                              patronJornada = null;
                            }
                          });
                        },
                        decoration: const InputDecoration(
                          labelText: "Jornada laboral (opcional)",
                          border: OutlineInputBorder(),
                        ),
                      ),

                      // ✅ Dropdown patrón (solo operario + medio tiempo)
                      if (rolSeleccionado == 'operario' &&
                          jornada == 'MEDIO_TIEMPO') ...[
                        const SizedBox(height: 8),
                        DropdownButtonFormField<String>(
                          initialValue: patronJornada,
                          items: enums.patronesJornada
                              .where((p) => p.startsWith('MEDIO_'))
                              .map(
                                (p) => DropdownMenuItem(
                                  value: p,
                                  child: Text(prettyEnum(p)),
                                ),
                              )
                              .toList(),
                          onChanged: (v) => setState(() => patronJornada = v),
                          decoration: const InputDecoration(
                            labelText: "Patrón de medio tiempo (obligatorio)",
                            border: OutlineInputBorder(),
                          ),
                          validator: (v) {
                            if (rolSeleccionado == 'operario' &&
                                jornada == 'MEDIO_TIEMPO') {
                              if (v == null || v.isEmpty) {
                                return "Seleccione el patrón de medio tiempo";
                              }
                            }
                            return null;
                          },
                        ),
                        const SizedBox(height: 8),
                        const _PatronJornadaHelpCard(),
                      ],
                    ],
                  ),
                ),
              ),

              const SizedBox(height: 12),

              // ───────── CARD INFO OPERARIO (CONDICIONAL) ─────────
              if (rolSeleccionado == 'operario') ...[
                Card(
                  elevation: 2,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      children: [
                        Row(
                          children: [
                            Icon(
                              Icons.construction_outlined,
                              color: AppTheme.primary,
                            ),
                            const SizedBox(width: 8),
                            const Text(
                              "Configuración de Operario",
                              style: TextStyle(
                                fontWeight: FontWeight.bold,
                                fontSize: 16,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        const Align(
                          alignment: Alignment.centerLeft,
                          child: Text(
                            "Funciones (obligatorio, puede seleccionar varias)",
                            style: TextStyle(fontWeight: FontWeight.w600),
                          ),
                        ),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          children: enums.tiposFuncion.map((tipo) {
                            final selected = funcionesSeleccionadas.contains(
                              tipo,
                            );
                            return FilterChip(
                              label: Text(prettyEnum(tipo)),
                              selected: selected,
                              onSelected: (value) {
                                setState(() {
                                  if (value) {
                                    funcionesSeleccionadas.add(tipo);
                                  } else {
                                    funcionesSeleccionadas.remove(tipo);
                                  }
                                  // Las funciones cambiaron: la vacante
                                  // elegida antes puede ya no ser compatible.
                                  _vacanteSeleccionadaId = null;
                                });
                                _cargarRequisitos();
                              },
                            );
                          }).toList(),
                        ),
                        const SizedBox(height: 16),
                        const Align(
                          alignment: Alignment.centerLeft,
                          child: Text(
                            "Formación y estado laboral",
                            style: TextStyle(fontWeight: FontWeight.w600),
                          ),
                        ),
                        SwitchListTile(
                          title: const Text(
                            "Curso de salvamento acuático (opcional)",
                          ),
                          value: cursoSalvamentoAcuatico,
                          onChanged: (v) =>
                              _cambiarInterruptor('cursoSalvamentoAcuatico', v),
                        ),
                        if (cursoSalvamentoAcuatico)
                          SoporteInterruptor(
                            controller: _documentos,
                            codigo: 'CURSO_SALVAMENTO_ACUATICO',
                          ),
                        SwitchListTile(
                          title: const Text(
                            "Curso de trabajo en alturas (opcional)",
                          ),
                          value: cursoAlturas,
                          onChanged: (v) =>
                              _cambiarInterruptor('cursoAlturas', v),
                        ),
                        if (cursoAlturas)
                          SoporteInterruptor(
                            controller: _documentos,
                            codigo: 'CURSO_ALTURAS',
                          ),
                        SwitchListTile(
                          title: const Text("Examen de ingreso (opcional)"),
                          value: examenIngreso,
                          onChanged: (v) =>
                              _cambiarInterruptor('examenIngreso', v),
                        ),
                        if (examenIngreso)
                          SoporteInterruptor(
                            controller: _documentos,
                            codigo: 'EXAMEN_INGRESO',
                          ),
                        const SizedBox(height: 8),
                        InkWell(
                          onTap: () => _seleccionarFecha(
                            onSelected: (d) =>
                                setState(() => fechaIngresoOperario = d),
                            initial: fechaIngresoOperario,
                            helpText: "Fecha de ingreso",
                          ),
                          child: InputDecorator(
                            decoration: const InputDecoration(
                              labelText: "Fecha de ingreso (obligatoria)",
                              border: OutlineInputBorder(),
                            ),
                            child: Text(
                              fechaIngresoOperario == null
                                  ? "Seleccionar fecha"
                                  : "${fechaIngresoOperario!.day}/${fechaIngresoOperario!.month}/${fechaIngresoOperario!.year}",
                            ),
                          ),
                        ),
                        const SizedBox(height: 8),
                        TextFormField(
                          controller: _observacionesOperarioCtrl,
                          maxLines: 3,
                          decoration: const InputDecoration(
                            labelText: "Observaciones (opcional)",
                            border: OutlineInputBorder(),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 20),
                if (_cargandoConjuntos)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 8),
                    child: LinearProgressIndicator(),
                  )
                else if (_errorConjuntos != null)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Text(
                      'Error cargando conjuntos: $_errorConjuntos',
                      style: const TextStyle(color: Colors.red),
                    ),
                  )
                else if (_conjuntos.isNotEmpty) ...[
                  SearchableSelectField<String>(
                    label: "Asignar al conjunto",
                    prefixIcon: const Icon(Icons.apartment_outlined),
                    searchHint: "Buscar conjunto por nombre",
                    value: _conjuntoSeleccionadoNit,
                    clearLabel: "Sin conjunto asignado",
                    options: _conjuntos
                        .map(
                          (c) => SearchableSelectOption<String>(
                            value: c.nit,
                            label: c.nombre,
                            subtitle: c.nit,
                          ),
                        )
                        .toList(),
                    onChanged: (v) {
                      setState(() => _conjuntoSeleccionadoNit = v);
                      _cargarNecesidades(v);
                    },
                  ),
                  if (rolSeleccionado == 'operario' &&
                      _conjuntoSeleccionadoNit != null) ...[
                    const SizedBox(height: 12),
                    if (_cargandoNecesidades)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 8),
                        child: LinearProgressIndicator(),
                      )
                    else if (funcionesSeleccionadas.isEmpty)
                      const Text(
                        "Seleccione primero las funciones del operario para "
                        "ver las vacantes disponibles en el conjunto.",
                        style: TextStyle(color: Colors.grey, fontSize: 12),
                      )
                    else if (_vacantesCompatibles.isEmpty)
                      const Text(
                        "Este conjunto no tiene vacantes libres compatibles "
                        "con esas funciones. Puede asignar una plaza más "
                        "tarde desde el detalle del conjunto.",
                        style: TextStyle(color: Colors.grey, fontSize: 12),
                      )
                    else
                      DropdownButtonFormField<int>(
                        initialValue: _vacanteSeleccionadaId,
                        decoration: const InputDecoration(
                          labelText: "Vacante en la que va a entrar (opcional)",
                          border: OutlineInputBorder(),
                        ),
                        items: _vacantesCompatibles
                            .map(
                              (n) => DropdownMenuItem<int>(
                                value: n.id,
                                child: Text(
                                  n.horarioEspecial
                                      ? '${n.etiqueta} (horario especial)'
                                      : n.etiqueta,
                                ),
                              ),
                            )
                            .toList(),
                        onChanged: (v) =>
                            setState(() => _vacanteSeleccionadaId = v),
                      ),
                  ],
                ] else
                  const Text(
                    "No hay conjuntos creados para asignar.",
                    style: TextStyle(color: Colors.grey),
                  ),
                const SizedBox(height: 16),
              ],

              const SizedBox(height: 20),

              // ───────── DOCUMENTOS DE CONTRATACIÓN ─────────
              // Solo con `expedientes.cargar` y para roles con expediente.
              DocumentosContratacionCard(controller: _documentos),

              // ───────── BOTÓN GUARDAR ─────────
              Align(
                alignment: Alignment.centerLeft,
                child: ElevatedButton.icon(
                  onPressed: _isSaving ? null : _guardarUsuario,
                  icon: _isSaving
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: Colors.white,
                          ),
                        )
                      : const Icon(Icons.save),
                  label: Text(_isSaving ? "Guardando..." : "Guardar"),
                  style: AppTheme.saveButtonStyle,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _PatronJornadaHelpCard extends StatelessWidget {
  const _PatronJornadaHelpCard();

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFF5F8F6),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFFDCE7E0)),
      ),
      child: const Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Referencia de patrones',
            style: TextStyle(fontWeight: FontWeight.w700),
          ),
          SizedBox(height: 6),
          Text(
            'MEDIO_SEMANA_SABADO: lunes a viernes antes del almuerzo y sabado completo.',
          ),
          SizedBox(height: 4),
          Text(
            'MEDIO_SEMANA_SABADO_TARDE: lunes a viernes despues del almuerzo y sabado completo.',
          ),
          SizedBox(height: 4),
          Text(
            'MEDIO_DIAS_INTERCALADOS: lunes, miercoles, viernes y sabado completos.',
          ),
        ],
      ),
    );
  }
}
