import 'package:flutter/material.dart';

import 'package:flutter_application_1/pages/piscinas/modulo/modulo_piscinas.dart';
import 'package:flutter_application_1/pages/piscinas/piscinas_page.dart';
import 'package:flutter_application_1/service/theme.dart';
import 'package:flutter_application_1/widgets/piscinas/panel_piscina.dart';

/// Cómo se usa el módulo, en el orden en que se hace.
class AyudaVista extends StatelessWidget {
  const AyudaVista({super.key, required this.modulo});

  final ModuloPiscinas modulo;

  @override
  Widget build(BuildContext context) {
    final pasos = <(IconData, String, String, String, SeccionPiscinas?)>[
      (
        Icons.tune,
        'Di qué se mide y cuál es el rango',
        'Crea cada parámetro con su rango y la norma o protocolo de donde sale. Nada viene puesto de fábrica.',
        'Ir a Configuración',
        modulo.puede('piscinas.configurar')
            ? SeccionPiscinas.configuracion
            : null,
      ),
      (
        Icons.pool_outlined,
        'Registra cada piscina en su lugar',
        'Una por una, también los jacuzzis. Un conjunto puede tener varias o ninguna.',
        'Ver todas las piscinas',
        SeccionPiscinas.todas,
      ),
      (
        Icons.assignment_turned_in_outlined,
        'Marca qué tareas toman parámetros',
        'Al crear la tarea en la piscina, activa "Requiere toma de parámetros". Al cerrarla, la app le pide las medidas al trabajador.',
        '',
        null,
      ),
      (
        Icons.assignment_outlined,
        'Revisa las mediciones',
        'Si alguna quedó mal anotada, corrígela con el lápiz: la original queda anulada con el motivo, no se borra.',
        'Ver mediciones',
        SeccionPiscinas.mediciones,
      ),
      (
        Icons.notifications_none_rounded,
        'Atiende lo que salga fuera de rango',
        'Cada medida fuera de rango abre una alerta. Si el producto tiene fórmula validada, también propone cuánto aplicar.',
        'Ver alertas',
        SeccionPiscinas.alertas,
      ),
      (
        Icons.build_outlined,
        'Verifica que la corrección funcionó',
        'Se autoriza, se aplica y se mide de nuevo. Solo entonces se cierra.',
        'Ver acciones correctivas',
        SeccionPiscinas.acciones,
      ),
      (
        Icons.insert_chart_outlined,
        'Baja los informes del mes',
        'El libro de registro y el cartel para publicar en la piscina salen de las mediciones.',
        'Ver informes',
        SeccionPiscinas.informes,
      ),
    ];
    return CuerpoSeccion(
      hijos: [
        const Text(
          'Cómo se lleva el control de una piscina',
          style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
        ),
        const SizedBox(height: 4),
        const Text(
          'Registrar no es lo mismo que cumplir: medir a tiempo y tener el agua en rango se cuentan aparte.',
          style: TextStyle(color: AppTheme.textMuted),
        ),
        const SizedBox(height: 16),
        Container(
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: Colors.grey.shade300),
          ),
          child: Column(
            children: [
              for (final (i, paso) in pasos.indexed)
                Container(
                  padding: const EdgeInsets.all(16),
                  decoration: i == 0
                      ? null
                      : BoxDecoration(
                          border: Border(
                            top: BorderSide(color: Colors.grey.shade200),
                          ),
                        ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      IconoPanel(paso.$1, color: AppTheme.primary, lado: 38),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '${i + 1}. ${paso.$2}',
                              style: const TextStyle(
                                fontWeight: FontWeight.w800,
                                fontSize: 15,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(paso.$3),
                            if (paso.$5 != null)
                              TextButton(
                                style: TextButton.styleFrom(
                                  padding: EdgeInsets.zero,
                                ),
                                onPressed: () => modulo.ir(paso.$5!),
                                child: Text(paso.$4),
                              ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        AvisoPanel(
          icono: Icons.dashboard_outlined,
          color: AppTheme.primary,
          texto:
              'La vista técnica trae los indicadores del mes, el consumo de químicos y el informe interno.',
          accion: 'Abrir',
          onTap: () async {
            await modulo.abrir<void>(context, const PiscinasPage());
            await modulo.recargar();
          },
        ),
      ],
    );
  }
}
