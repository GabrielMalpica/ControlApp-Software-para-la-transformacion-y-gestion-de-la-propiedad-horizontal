import 'dart:math';

import 'package:flutter/material.dart';

/// Ilustración del encabezado del panel de Piscinas: la piscina de un
/// conjunto con edificios, palmeras, sombrilla y escalera. Dibujada en código
/// (sin imágenes) para que no pese ni se pixele. Es decorativa.
class IlustracionPiscina extends StatelessWidget {
  const IlustracionPiscina({super.key});

  @override
  Widget build(BuildContext context) => const ExcludeSemantics(
    child: RepaintBoundary(
      child: CustomPaint(painter: _PintorPiscina(), size: Size.infinite),
    ),
  );
}

class _PintorPiscina extends CustomPainter {
  const _PintorPiscina();

  // Lienzo de diseño; se escala hasta cubrir el espacio, pegado a la derecha.
  static const _ancho = 440.0;
  static const _alto = 130.0;

  Paint _p(int color) => Paint()..color = Color(color);

  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.clipRect(Offset.zero & size);
    final escala = max(size.width / _ancho, size.height / _alto);
    canvas.translate(
      size.width - _ancho * escala,
      (size.height - _alto * escala) * 0.7,
    );
    canvas.scale(escala);
    _cielo(canvas);
    _edificio(canvas, 92, 30, 34, 42);
    _edificio(canvas, 132, 20, 30, 52);
    _edificio(canvas, 214, 26, 38, 46);
    _edificio(canvas, 258, 14, 30, 58);
    _edificio(canvas, 318, 30, 34, 42);
    _follaje(canvas);
    _palmera(canvas, const Offset(178, 72), 44, 0.8);
    _palmera(canvas, const Offset(302, 72), 40, 0.75);
    _agua(canvas);
    _sombrilla(canvas, const Offset(246, 70));
    _silla(canvas, 200, 66);
    _silla(canvas, 268, 66);
    _orilla(canvas);
    _escalera(canvas);
    _palmera(canvas, const Offset(388, 92), 80, 1.5);
    _palmera(canvas, const Offset(430, 100), 70, 1.35);
    _hojas(canvas);
    canvas.restore();
  }

  void _cielo(Canvas c) {
    c.drawRect(
      const Rect.fromLTWH(-600, -80, 1100, 160),
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Color(0xFFBFE6EA), Color(0xFFEAF6EC)],
        ).createShader(const Rect.fromLTWH(0, -10, 440, 85)),
    );
    c.drawCircle(const Offset(246, 26), 17, _p(0x55FFD75E));
    c.drawCircle(const Offset(246, 26), 12, _p(0xFFFFCE45));
    void nube(double x, double y, double e) {
      final b = _p(0xD9FFFFFF);
      c.drawOval(Rect.fromLTWH(x, y, 34 * e, 8 * e), b);
      c.drawOval(Rect.fromLTWH(x + 7 * e, y - 5 * e, 17 * e, 11 * e), b);
    }

    nube(60, 18, 1);
    nube(186, 14, 0.8);
    nube(336, 16, 1.05);
  }

  void _edificio(Canvas c, double x, double y, double w, double h) {
    c.drawRect(Rect.fromLTWH(x, y, w, h), _p(0xFFF3F6F1));
    c.drawRect(Rect.fromLTWH(x + w * 0.72, y, w * 0.28, h), _p(0xFFDDE7DF));
    c.drawRect(Rect.fromLTWH(x - 1, y - 2, w + 2, 3), _p(0xFFC9D8CD));
    final ventana = _p(0xFF9CC3C6);
    for (var fy = y + 6; fy < y + h - 6; fy += 8) {
      for (var fx = x + 4; fx < x + w - 4; fx += 7) {
        c.drawRect(Rect.fromLTWH(fx, fy, 3.6, 4.4), ventana);
      }
    }
  }

  void _follaje(Canvas c) {
    final claro = _p(0xFF8DBB74);
    final oscuro = _p(0xFF5F9A57);
    for (var i = -8; i < 26; i++) {
      final x = i * 18.0;
      c.drawCircle(Offset(x, 69), 10.0 + (i % 3) * 2, claro);
      c.drawCircle(Offset(x + 9, 73), 9.0 + (i % 2) * 2, oscuro);
    }
    c.drawRect(const Rect.fromLTWH(-600, 72, 1100, 8), _p(0xFFE9DFC4));
  }

  void _agua(Canvas c) {
    c.drawRect(
      const Rect.fromLTWH(-600, 79, 1100, 70),
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Color(0xFF6FD3D8), Color(0xFF2AA9BE)],
        ).createShader(const Rect.fromLTWH(0, 79, 440, 55)),
    );
    c.drawRect(const Rect.fromLTWH(-600, 78, 1100, 2.4), _p(0xFFF7F2E3));
    final onda = Paint()
      ..color = const Color(0x8CFFFFFF)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.3
      ..strokeCap = StrokeCap.round;
    final azar = Random(7);
    for (var i = 0; i < 34; i++) {
      final y = 86 + azar.nextDouble() * 40;
      final x = -60 + azar.nextDouble() * 430;
      final w = 12 + azar.nextDouble() * 20;
      c.drawPath(
        Path()
          ..moveTo(x, y)
          ..quadraticBezierTo(x + w * 0.25, y - 2.2, x + w * 0.5, y)
          ..quadraticBezierTo(x + w * 0.75, y + 2.2, x + w, y),
        onda,
      );
    }
  }

  void _palmera(Canvas c, Offset base, double alto, double e) {
    final copa = base.translate(alto * 0.08, -alto);
    c.drawPath(
      Path()
        ..moveTo(base.dx - 2.2 * e, base.dy)
        ..quadraticBezierTo(
          base.dx + alto * 0.10,
          base.dy - alto * 0.5,
          copa.dx - 1.2 * e,
          copa.dy,
        )
        ..lineTo(copa.dx + 1.2 * e, copa.dy)
        ..quadraticBezierTo(
          base.dx + alto * 0.16,
          base.dy - alto * 0.5,
          base.dx + 2.6 * e,
          base.dy,
        )
        ..close(),
      _p(0xFF9A7B4F),
    );
    // Hojas que salen de la copa, suben un poco y caen en la punta.
    const hojas = [
      (dx: -1.0, sube: 0.10, cae: 0.55),
      (dx: -0.86, sube: 0.42, cae: 0.12),
      (dx: -0.52, sube: 0.62, cae: -0.28),
      (dx: 0.02, sube: 0.60, cae: -0.55),
      (dx: 0.54, sube: 0.62, cae: -0.26),
      (dx: 0.90, sube: 0.40, cae: 0.14),
      (dx: 1.0, sube: 0.08, cae: 0.58),
      (dx: 0.48, sube: -0.02, cae: 0.72),
      (dx: -0.46, sube: -0.02, cae: 0.70),
    ];
    final largo = 21 * e;
    for (var i = 0; i < hojas.length; i++) {
      final h = hojas[i];
      final punta = copa.translate(h.dx * largo, h.cae * largo);
      final arriba = copa.translate(h.dx * largo * 0.5, -h.sube * largo);
      final abajo = arriba.translate(0, 5.2 * e);
      c.drawPath(
        Path()
          ..moveTo(copa.dx, copa.dy - 0.8 * e)
          ..quadraticBezierTo(arriba.dx, arriba.dy, punta.dx, punta.dy)
          ..quadraticBezierTo(abajo.dx, abajo.dy, copa.dx, copa.dy + 1.6 * e)
          ..close(),
        _p(i.isEven ? 0xFF2F7D4A : 0xFF4B9A55),
      );
    }
  }

  void _sombrilla(Canvas c, Offset pie) {
    c.drawRect(
      Rect.fromLTWH(pie.dx - 0.8, pie.dy - 26, 1.6, 32),
      _p(0xFF8A6B43),
    );
    final copa = Path()
      ..moveTo(pie.dx - 22, pie.dy - 20)
      ..quadraticBezierTo(pie.dx, pie.dy - 44, pie.dx + 22, pie.dy - 20)
      ..close();
    c.drawPath(copa, _p(0xFFF4B32E));
    c.save();
    c.clipPath(copa);
    for (final x in [-13.0, 3.0]) {
      c.drawPath(
        Path()
          ..moveTo(pie.dx, pie.dy - 34)
          ..lineTo(pie.dx + x, pie.dy - 18)
          ..lineTo(pie.dx + x + 9, pie.dy - 18)
          ..close(),
        _p(0xFFFFF1CC),
      );
    }
    c.restore();
  }

  void _silla(Canvas c, double x, double y) {
    final blanco = Paint()
      ..color = const Color(0xFFFDFBF4)
      ..strokeWidth = 2.4
      ..strokeCap = StrokeCap.round;
    c.drawLine(Offset(x, y + 5), Offset(x + 17, y + 5), blanco);
    c.drawLine(Offset(x + 17, y + 5), Offset(x + 25, y - 3), blanco);
    final pata = Paint()
      ..color = const Color(0xFFB99B6B)
      ..strokeWidth = 1.2;
    c.drawLine(Offset(x + 3, y + 6), Offset(x + 3, y + 10), pata);
    c.drawLine(Offset(x + 15, y + 6), Offset(x + 15, y + 10), pata);
  }

  void _orilla(Canvas c) {
    c.drawPath(
      Path()
        ..moveTo(326, 160)
        ..lineTo(372, 92)
        ..lineTo(480, 84)
        ..lineTo(480, 160)
        ..close(),
      _p(0xFFF0E6CC),
    );
    c.drawPath(
      Path()
        ..moveTo(326, 160)
        ..lineTo(372, 92)
        ..lineTo(376, 94)
        ..lineTo(334, 160)
        ..close(),
      _p(0xFFD9CBA6),
    );
  }

  void _escalera(Canvas c) {
    for (final dx in [0.0, 17.0]) {
      final tubo = Path()
        ..moveTo(344 + dx, 122)
        ..lineTo(344 + dx, 74)
        ..quadraticBezierTo(344 + dx, 62, 354 + dx, 62)
        ..quadraticBezierTo(364 + dx, 62, 364 + dx, 74)
        ..lineTo(364 + dx, 104);
      c.drawPath(
        tubo,
        Paint()
          ..color = const Color(0xFF7F97A0)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 3.6,
      );
      c.drawPath(
        tubo,
        Paint()
          ..color = const Color(0xFFDCE7EA)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.5,
      );
    }
    final peldano = Paint()
      ..color = const Color(0xFFC3D3D8)
      ..strokeWidth = 2.6;
    for (final y in [98.0, 108.0, 118.0]) {
      c.drawLine(Offset(344, y), Offset(361, y), peldano);
    }
  }

  void _hojas(Canvas c) {
    void hoja(double ang, double largo, int color) {
      c.save();
      c.translate(442, 138);
      c.rotate(ang);
      c.drawPath(
        Path()
          ..moveTo(0, 0)
          ..quadraticBezierTo(largo * 0.45, -largo * 0.22, largo, 0)
          ..quadraticBezierTo(largo * 0.45, largo * 0.22, 0, 0)
          ..close(),
        _p(color),
      );
      c.restore();
    }

    hoja(-2.75, 46, 0xFF1F6B43);
    hoja(-2.3, 50, 0xFF2F8A50);
    hoja(-1.9, 46, 0xFF1F6B43);
    hoja(-1.55, 40, 0xFF49A05A);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
