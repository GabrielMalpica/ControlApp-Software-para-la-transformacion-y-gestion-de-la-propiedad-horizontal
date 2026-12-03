import 'package:flutter/material.dart';

import 'package:flutter_application_1/model/piscina_models.dart';
import 'package:flutter_application_1/pages/piscinas/registrar_medicion_page.dart';
import 'package:flutter_application_1/service/app_error.dart';
import 'package:flutter_application_1/service/offline/piscinas_sin_senal.dart';
import 'package:flutter_application_1/widgets/modulos/modulos_ui.dart';
import 'package:flutter_application_1/widgets/pendientes_envio_banner.dart';

/// Piscinas asignadas al trabajador (o de los conjuntos donde trabaja), con lo
/// que tiene pendiente: mediciones vencidas, alertas y estado operativo. Sin
/// señal muestra la copia guardada en el teléfono y deja medir igual: la
/// medición se guarda y se envía sola.
class MisPiscinasPage extends StatefulWidget {
  const MisPiscinasPage({super.key});

  @override
  State<MisPiscinasPage> createState() => _MisPiscinasPageState();
}

class _MisPiscinasPageState extends State<MisPiscinasPage> {
  List<PiscinaResumen> _piscinas = const [];
  DateTime? _copiaDel;
  bool _cargando = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  Future<void> _cargar() async {
    setState(() {
      _cargando = true;
      _error = null;
    });
    try {
      final lectura = await PiscinasSinSenal.instance.misPiscinas();
      if (!mounted) return;
      setState(() {
        _piscinas = lectura.datos.map(PiscinaResumen.fromJson).toList();
        _copiaDel = lectura.copiaDel;
      });
    } catch (e) {
      if (mounted) setState(() => _error = AppError.messageOf(e));
    } finally {
      if (mounted) setState(() => _cargando = false);
    }
  }

  Future<void> _medir(PiscinaResumen piscina) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => RegistrarMedicionPage(
          piscinaId: piscina.id,
          nombre: piscina.nombre,
        ),
      ),
    );
    if (mounted) _cargar();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Mis piscinas')),
      body: RefreshIndicator(
        onRefresh: _cargar,
        child: CargaModulo(
          cargando: _cargando,
          error: _error,
          onReintentar: _cargar,
          child: ListView(
            padding: const EdgeInsets.all(12),
            children: [
              const PendientesEnvioBanner(padding: EdgeInsets.only(bottom: 12)),
              if (_copiaDel != null)
                Card(
                  color: const Color(0xFFFFF8DB),
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Text(PiscinasSinSenal.avisoCopia(_copiaDel!)),
                  ),
                ),
              if (_piscinas.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(32),
                  child: Text(
                    'No tiene piscinas asignadas.',
                    textAlign: TextAlign.center,
                  ),
                ),
              for (final p in _piscinas) _tarjeta(p),
            ],
          ),
        ),
      ),
    );
  }

  Widget _tarjeta(PiscinaResumen p) {
    final restringida = [
      'RESTRINGIDA',
      'CERRADA_TEMPORALMENTE',
    ].contains(p.estadoOperativo);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Icon(Icons.pool, size: 28),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        p.nombre,
                        style: const TextStyle(
                          fontWeight: FontWeight.w800,
                          fontSize: 17,
                        ),
                      ),
                      Text(p.conjuntoNombre),
                    ],
                  ),
                ),
                EstadoChip(
                  p.estadoOperativo,
                  color: restringida ? Colors.red : null,
                ),
              ],
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                if (p.medicionesPendientes > 0)
                  SemaforoChip(
                    'AMARILLO',
                    texto:
                        '${p.medicionesPendientes} medición(es) pendiente(s)',
                  ),
                if (p.alertasRojas > 0)
                  SemaforoChip(
                    'ROJO',
                    texto: '${p.alertasRojas} alerta(s) crítica(s)',
                  ),
                if (p.alertasAmarillas > 0)
                  SemaforoChip(
                    'AMARILLO',
                    texto: '${p.alertasAmarillas} alerta(s)',
                  ),
                if (p.medicionesPendientes == 0 &&
                    p.alertasRojas == 0 &&
                    p.alertasAmarillas == 0)
                  const SemaforoChip('VERDE', texto: 'Al día'),
              ],
            ),
            if (restringida)
              const Padding(
                padding: EdgeInsets.only(top: 8),
                child: Text(
                  'Uso restringido: siga las instrucciones del supervisor.',
                  style: TextStyle(color: Colors.red),
                ),
              ),
            const SizedBox(height: 10),
            SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                onPressed: () => _medir(p),
                icon: const Icon(Icons.science_outlined),
                label: const Text('Registrar medición'),
              ),
            ),
            const SizedBox(height: 4),
            const Text(
              'Las correcciones con su dosis autorizada aparecen en "Mis actividades".',
              style: TextStyle(fontSize: 12),
            ),
          ],
        ),
      ),
    );
  }
}
