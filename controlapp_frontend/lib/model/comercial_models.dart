// Modelos del módulo de cotizaciones y órdenes de servicio (docs/comercial.md).
// Los montos llegan como texto decimal y se muestran con formatoPesos.

int _int(dynamic v) => v is int ? v : int.tryParse('$v') ?? 0;
double _dec(dynamic v) => v is num ? v.toDouble() : double.tryParse('$v') ?? 0;

class LineaNegocio {
  LineaNegocio.fromJson(Map<String, dynamic> j)
    : id = _int(j['id']),
      codigo = '${j['codigo'] ?? ''}',
      nombre = '${j['nombre'] ?? ''}',
      vigenciaDias = _int(j['vigenciaDias']),
      requiereAutorizacionInterna = j['requiereAutorizacionInterna'] == true,
      activo = j['activo'] != false;

  final int id;
  final String codigo;
  final String nombre;
  final int vigenciaDias;
  final bool requiereAutorizacionInterna;
  final bool activo;
}

class TratamientoTributario {
  TratamientoTributario.fromJson(Map<String, dynamic> j)
    : id = _int(j['id']),
      codigo = '${j['codigo'] ?? ''}',
      nombre = '${j['nombre'] ?? ''}',
      modoAiu = '${j['modoAiu'] ?? 'NO_APLICA'}',
      administracionPct = _dec(j['administracionPct']),
      imprevistosPct = _dec(j['imprevistosPct']),
      utilidadPct = _dec(j['utilidadPct']),
      baseIva = '${j['baseIva'] ?? 'NINGUNA'}',
      tarifaIvaPct = _dec(j['tarifaIvaPct']),
      validado = j['validado'] == true,
      activo = j['activo'] != false;

  final int id;
  final String codigo;
  final String nombre;
  final String modoAiu;
  final double administracionPct;
  final double imprevistosPct;
  final double utilidadPct;
  final String baseIva;
  final double tarifaIvaPct;
  final bool validado;
  final bool activo;

  String get resumen {
    final aiu = modoAiu == 'NO_APLICA'
        ? 'sin AIU'
        : 'AIU ${modoAiu == 'INCLUIDO' ? 'incluido' : 'sumado'} ${_pct(administracionPct + imprevistosPct + utilidadPct)} %';
    const bases = {
      'AIU': 'el AIU',
      'UTILIDAD': 'la utilidad',
      'SUBTOTAL': 'el subtotal',
      'SUBTOTAL_AIU': 'subtotal + AIU',
    };
    final iva = baseIva == 'NINGUNA'
        ? 'sin IVA'
        : 'IVA ${_pct(tarifaIvaPct)} % sobre ${bases[baseIva] ?? baseIva}';
    return '$aiu · $iva${validado ? '' : ' · SIN VALIDAR'}';
  }

  /// `10` en vez de `10.0` (en la app Android el double se imprime con decimal).
  static String _pct(double valor) => valor == valor.roundToDouble()
      ? valor.toInt().toString()
      : valor.toString();
}

class ClienteVista {
  ClienteVista.fromJson(Map<String, dynamic> j)
    : id = j['id'] == null ? null : _int(j['id']),
      conjuntoId = j['conjuntoId'] as String?,
      tipo = '${j['tipo'] ?? ''}',
      estado = '${j['estado'] ?? ''}',
      nombre = '${j['nombre'] ?? ''}',
      documento = j['documento'] as String?,
      correo = j['correo'] as String?,
      telefono = j['telefono'] as String?,
      direccion = j['direccion'] as String?,
      contactoNombre = j['contactoNombre'] as String?,
      tipoDocumento = j['tipoDocumento'] as String?,
      ciudad = j['ciudad'] as String?,
      contactoCargo = j['contactoCargo'] as String?,
      observaciones = j['observaciones'] as String?,
      sinFicha = j['sinFicha'] == true;

  final int? id;
  final String? conjuntoId;
  final String tipo;
  final String estado;
  final String nombre;
  final String? documento;
  final String? correo;
  final String? telefono;
  final String? direccion;
  final String? contactoNombre;
  final String? tipoDocumento;
  final String? ciudad;
  final String? contactoCargo;
  final String? observaciones;
  final bool sinFicha;

  /// Clave estable para listas: id de la ficha o nit del conjunto sin ficha.
  String get clave => id != null ? 'c$id' : 'n$conjuntoId';
}

/// Concepto en edición en el formulario de cotización.
class ItemEdicion {
  ItemEdicion({
    this.conceptoId,
    this.descripcion = '',
    this.unidad = 'UND',
    this.cantidad = '1',
    this.precioUnitario = '0',
    this.descuento = '0',
    this.tratamientoId,
  });

  int? conceptoId;
  String descripcion;
  String unidad;
  String cantidad;
  String precioUnitario;
  String descuento;
  int? tratamientoId;

  double get cantidadNum => double.tryParse(cantidad.replaceAll(',', '.')) ?? 0;
  double get precioNum =>
      double.tryParse(precioUnitario.replaceAll(',', '.')) ?? 0;
  double get descuentoNum =>
      double.tryParse(descuento.replaceAll(',', '.')) ?? 0;

  Map<String, dynamic> toJson() => {
    if (conceptoId != null) 'conceptoId': conceptoId,
    'descripcion': descripcion.trim(),
    'unidad': unidad.trim(),
    'cantidad': cantidadNum,
    'precioUnitario': precioNum,
    'descuento': descuentoNum,
    'tratamientoId': tratamientoId,
  };
}

/// Totales estimados en pesos (enteros), con las mismas reglas del backend
/// (src/utils/comercial/calculo.ts): líneas al peso, agrupación por
/// tratamiento, cada componente al peso antes de usarse como base. Es solo una
/// vista previa: el servidor recalcula y manda.
class TotalesEstimados {
  const TotalesEstimados({
    required this.subtotal,
    required this.descuentos,
    required this.aiu,
    required this.iva,
    required this.total,
  });

  final int subtotal;
  final int descuentos;
  final int aiu;
  final int iva;
  final int total;
}

int _alPeso(double valor) =>
    (valor >= 0 ? valor + 0.5 : valor - 0.5).truncate();

TotalesEstimados calcularTotalesEstimados(
  List<ItemEdicion> items,
  Map<int, TratamientoTributario> tratamientos,
) {
  var subtotal = 0;
  var descuentos = 0;
  final netoPorTratamiento = <int, int>{};
  for (final item in items) {
    final t = item.tratamientoId;
    if (t == null || !tratamientos.containsKey(t)) continue;
    final bruto = _alPeso(item.cantidadNum * item.precioNum);
    final descuento = _alPeso(item.descuentoNum).clamp(0, bruto);
    subtotal += bruto;
    descuentos += descuento;
    netoPorTratamiento[t] = (netoPorTratamiento[t] ?? 0) + bruto - descuento;
  }
  var aiuTotal = 0;
  var ivaTotal = 0;
  var total = 0;
  netoPorTratamiento.forEach((id, neto) {
    final t = tratamientos[id]!;
    var costo = neto;
    var a = 0, i = 0, u = 0;
    var sumado = false;
    if (t.modoAiu == 'ADICIONADO') {
      a = _alPeso(neto * t.administracionPct / 100);
      i = _alPeso(neto * t.imprevistosPct / 100);
      u = _alPeso(neto * t.utilidadPct / 100);
      sumado = true;
    } else if (t.modoAiu == 'INCLUIDO') {
      costo = _alPeso(
        neto /
            ((100 + t.administracionPct + t.imprevistosPct + t.utilidadPct) /
                100),
      );
      a = _alPeso(costo * t.administracionPct / 100);
      i = _alPeso(costo * t.imprevistosPct / 100);
      u = neto - costo - a - i;
    }
    final aiu = a + i + u;
    final antes = sumado ? neto + aiu : neto;
    final base = switch (t.baseIva) {
      'AIU' => aiu,
      'UTILIDAD' => u,
      'SUBTOTAL' => costo,
      'SUBTOTAL_AIU' => costo + aiu,
      _ => 0,
    };
    final iva = _alPeso(base * t.tarifaIvaPct / 100);
    aiuTotal += aiu;
    ivaTotal += iva;
    total += antes + iva;
  });
  return TotalesEstimados(
    subtotal: subtotal,
    descuentos: descuentos,
    aiu: aiuTotal,
    iva: ivaTotal,
    total: total,
  );
}
