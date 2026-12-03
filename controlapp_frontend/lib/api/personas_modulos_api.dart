import 'package:flutter_application_1/api/gerente_api.dart';
import 'package:flutter_application_1/api/modulos_http.dart';

class PersonaBasica {
  PersonaBasica.fromJson(Map<String, dynamic> j)
    : id = '${j['id']}',
      nombre = '${j['nombre'] ?? j['id']}',
      conjuntos = (j['conjuntos'] as List? ?? const [])
          .map((e) => '$e')
          .toList();

  final String id;
  final String nombre;
  final List<String> conjuntos;
}

class ConjuntoBasico {
  const ConjuntoBasico(this.nit, this.nombre);

  final String nit;
  final String nombre;
}

/// Operarios, supervisores y conjuntos para los selectores de los módulos
/// Piscinas y Comercial (solo id y nombre).
class PersonasModulosApi {
  final ModulosHttp _http = ModulosHttp('/comercial');

  Future<(List<PersonaBasica>, List<PersonaBasica>)> personas() async {
    final datos = mapa(await _http.get('/personas'));
    return (
      listaMapas(datos['operarios']).map(PersonaBasica.fromJson).toList(),
      listaMapas(datos['supervisores']).map(PersonaBasica.fromJson).toList(),
    );
  }

  /// Conjuntos de la empresa con contrato (sin la sede técnica).
  Future<List<ConjuntoBasico>> conjuntos() async {
    final lista = await GerenteApi().listarConjuntosSelector();
    return lista
        .where((c) => !c.esSedeTecnica)
        .map((c) => ConjuntoBasico(c.nit, c.nombre))
        .toList();
  }
}
