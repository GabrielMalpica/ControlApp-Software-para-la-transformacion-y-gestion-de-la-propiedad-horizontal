import 'package:flutter/material.dart';

import 'archivos/miniatura_archivo.dart';
import 'archivos/visor_archivo.dart';

/// Vista previa de una evidencia probando, en orden, cada URL candidata en
/// [urls]. Si es foto la muestra; si es un PDF u otro archivo muestra su
/// ícono (el tipo se decide por el contenido, no por el enlace).
class EvidenceImage extends StatelessWidget {
  final List<String> urls;
  final BoxFit fit;
  final Widget fallback;

  const EvidenceImage({
    super.key,
    required this.urls,
    required this.fit,
    required this.fallback,
  });

  @override
  Widget build(BuildContext context) {
    return MiniaturaArchivo(urls: urls, fit: fit, fallback: fallback);
  }
}

/// Abre una evidencia (sus URLs candidatas) en el visor a pantalla completa:
/// foto con zoom, PDF con sus páginas u otro archivo para descargar.
void mostrarEvidenciaPreview(BuildContext context, List<String> urls) {
  abrirVisorArchivo(context, [ArchivoParaVer(urls: urls)], titulo: 'Evidencia');
}

/// Muestra las evidencias de una tarea como miniaturas; al tocarlas abre el
/// visor, donde se puede pasar de una a otra. Los PDF se ven como un ícono
/// "PDF" y se abren con sus páginas.
class EvidenciaGallery extends StatelessWidget {
  final List<String> evidencias;

  const EvidenciaGallery({super.key, required this.evidencias});

  @override
  Widget build(BuildContext context) {
    final items = evidencias
        .map((e) => e.trim())
        .where((e) => e.isNotEmpty)
        .toList();

    if (items.isEmpty) {
      return const Text('Sin evidencias', style: TextStyle(fontSize: 13));
    }

    final archivos = items.map(ArchivoParaVer.evidencia).toList();

    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        for (var i = 0; i < items.length; i++)
          Semantics(
            button: true,
            label: 'Abrir evidencia ${i + 1} de ${items.length}',
            child: Container(
              width: 100,
              height: 100,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: Colors.grey.shade300),
                color: Colors.grey.shade50,
              ),
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                onTap: archivos[i].urls.isEmpty
                    ? null
                    : () => abrirVisorArchivo(
                        context,
                        archivos,
                        inicial: i,
                        titulo: 'Evidencia',
                      ),
                child: EvidenceImage(
                  urls: archivos[i].urls,
                  fit: BoxFit.cover,
                  fallback: Center(
                    child: Icon(
                      Icons.image_not_supported,
                      color: Colors.grey.shade600,
                    ),
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}
