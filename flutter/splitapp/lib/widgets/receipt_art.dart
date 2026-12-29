import 'dart:math' as math;
import 'package:flutter/material.dart';

const paper = Color(0xfff6f2e9);
const ink = Color(0xff20211e);
const tomato = Color(0xffe64b27);
const typewriter = TextStyle(
  fontFamily: 'DMMono',
  fontFamilyFallback: ['Manrope'],
  fontSize: 11,
  letterSpacing: 1.2,
  color: ink,
);

final accountTheme = ThemeData(
  fontFamily: 'Manrope',
  scaffoldBackgroundColor: paper,
  colorScheme: ColorScheme.fromSeed(
    seedColor: tomato,
    surface: paper,
    primary: ink,
    onPrimary: paper,
    secondaryContainer: const Color(0xfff6d9c7),
  ),
  appBarTheme: const AppBarTheme(
    centerTitle: true,
    backgroundColor: paper,
    titleTextStyle: TextStyle(
      fontFamily: 'Manrope',
      color: ink,
      fontSize: 19,
      fontWeight: FontWeight.w800,
    ),
  ),
  inputDecorationTheme: InputDecorationTheme(
    filled: true,
    fillColor: const Color(0xfffffefb),
    border: OutlineInputBorder(
      borderRadius: BorderRadius.circular(17),
      borderSide: BorderSide.none,
    ),
  ),
  filledButtonTheme: FilledButtonThemeData(
    style: FilledButton.styleFrom(
      minimumSize: const Size(44, 54),
      textStyle: const TextStyle(
        fontFamily: 'Manrope',
        fontSize: 15,
        fontWeight: FontWeight.w800,
      ),
    ),
  ),
  outlinedButtonTheme: OutlinedButtonThemeData(
    style: OutlinedButton.styleFrom(
      minimumSize: const Size(44, 48),
      side: const BorderSide(color: Color(0xffcfc9bd)),
    ),
  ),
  textButtonTheme: TextButtonThemeData(
    style: TextButton.styleFrom(foregroundColor: const Color(0xffaf3519)),
  ),
);

class ReceiptPaper extends CustomPainter {
  final Color tint;
  const ReceiptPaper(this.tint);
  @override
  void paint(Canvas canvas, Size size) {
    final width = size.width;
    final height = size.height;
    final edge = Path()
      ..lineTo(width, 0)
      ..lineTo(width, height);
    for (int tooth = 0; tooth < 28; tooth++) {
      edge.lineTo(width * (1 - (tooth + .5) / 28), height - 3);
      edge.lineTo(width * (1 - (tooth + 1) / 28), height);
    }
    edge.close();
    canvas.drawPath(
      edge.shift(const Offset(4, 10)),
      Paint()
        ..color = const Color(0x420f0a01)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 10),
    );
    canvas.drawPath(
      edge,
      Paint()
        ..shader = LinearGradient(
          colors: [
            Color.lerp(tint, Colors.black, .05)!,
            tint,
            Color.lerp(tint, Colors.white, .25)!,
            tint,
            Color.lerp(tint, Colors.black, .07)!,
          ],
          stops: const [0, .05, .35, .91, 1],
        ).createShader(Offset.zero & size),
    );
    canvas.clipPath(edge);
    final grain = math.Random(41);
    final speck = Paint()..color = const Color(0x160c0701);
    for (int dot = 0; dot < 1700; dot++) {
      canvas.drawCircle(
        Offset(grain.nextDouble() * width, grain.nextDouble() * height),
        grain.nextDouble() * .55,
        speck,
      );
    }
    for (final fraction in [.38, .75]) {
      canvas.drawRect(
        Rect.fromLTWH(0, height * fraction - 6, width, 12),
        Paint()
          ..shader = const LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [
              Colors.transparent,
              Color(0x09000000),
              Color(0x33ffffff),
              Colors.transparent,
            ],
            stops: [0, .48, .51, 1],
          ).createShader(Rect.fromLTWH(0, height * fraction - 6, width, 12)),
      );
    }
  }

  @override
  bool shouldRepaint(ReceiptPaper old) => old.tint != tint;
}

class RailClip extends CustomPainter {
  const RailClip();
  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 50, size.height / 56);
    final wire = Path()
      ..moveTo(16, 38)
      ..lineTo(19, 25)
      ..lineTo(16, 11)
      ..cubicTo(14, -2, 36, -2, 34, 11)
      ..lineTo(31, 25)
      ..lineTo(34, 38);
    for (final thickness in [3.6, 1.4]) {
      canvas.drawPath(
        wire,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = thickness
          ..color = thickness > 2
              ? const Color(0xff55534e)
              : const Color(0xfff8f7f2),
      );
    }
    final body = Path()
      ..moveTo(6, 29)
      ..lineTo(44, 29)
      ..lineTo(47, 51)
      ..lineTo(3, 51)
      ..close();
    canvas.drawShadow(body, Colors.black, 4, false);
    canvas.drawPath(
      body,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [
            Color(0xff080808),
            Color(0xff545552),
            Color(0xff282825),
            Color(0xff151615),
            Color(0xff080808),
          ],
          stops: [0, .14, .2, .9, 1],
        ).createShader(const Rect.fromLTWH(0, 29, 50, 22)),
    );
    for (final start in [2.0, 29.0]) {
      final rim = Rect.fromLTWH(start, 48, 19, 5);
      canvas.drawRRect(
        RRect.fromRectAndRadius(rim, const Radius.circular(2)),
        Paint()
          ..shader = const LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [Colors.black, Color(0xff828280), Colors.black],
          ).createShader(rim),
      );
    }
  }

  @override
  bool shouldRepaint(RailClip old) => false;
}

class BistroPrint extends CustomPainter {
  final int kind;
  final Color color;
  const BistroPrint(this.kind, this.color);
  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 140, size.height / 100);
    final pen = Paint()
      ..style = PaintingStyle.stroke
      ..color = color
      ..strokeWidth = 2.5
      ..strokeJoin = StrokeJoin.round
      ..strokeCap = StrokeCap.round;
    final solid = Paint()..color = color;
    void line(double left, double top, double right, double bottom) =>
        canvas.drawLine(Offset(left, top), Offset(right, bottom), pen);
    void oval(
      double left,
      double top,
      double width,
      double height, [
      bool fill = false,
    ]) => canvas.drawOval(
      Rect.fromLTWH(left, top, width, height),
      fill ? solid : pen,
    );
    void stroke(Path shape) => canvas.drawPath(shape, pen);
    void sparkle(double horizontal, double vertical, double radius) {
      final star = Path();
      star.moveTo(horizontal, vertical - radius);
      star.quadraticBezierTo(
        horizontal,
        vertical,
        horizontal + radius * .72,
        vertical,
      );
      star.quadraticBezierTo(
        horizontal,
        vertical,
        horizontal,
        vertical + radius,
      );
      star.quadraticBezierTo(
        horizontal,
        vertical,
        horizontal - radius * .72,
        vertical,
      );
      star.quadraticBezierTo(
        horizontal,
        vertical,
        horizontal,
        vertical - radius,
      );
      canvas.drawPath(star, solid);
    }

    if (kind % 3 == 0) {
      oval(15, 66, 110, 27);
      oval(28, 71, 84, 16);
      stroke(
        Path()
          ..moveTo(97, 39)
          ..cubicTo(135, 24, 120, 66, 88, 65),
      );
      stroke(
        Path()
          ..moveTo(97, 46)
          ..cubicTo(120, 33, 114, 58, 93, 58),
      );
      stroke(
        Path()
          ..moveTo(32, 36)
          ..cubicTo(35, 98, 96, 93, 99, 36),
      );
      oval(32, 26, 67, 20);
      oval(39, 33, 53, 10, true);
      for (int mark = 0; mark < 6; mark++) {
        line(38 + mark * 3, 48 + mark * 1.1, 43 + mark * 3, 61 + mark * 2);
      }
      for (final middle in [54.0, 66.0, 78.0]) {
        stroke(
          Path()
            ..moveTo(middle, 22)
            ..cubicTo(middle + 10, 15, middle - 8, 13, middle + 2, 4),
        );
      }
      sparkle(17, 31, 11);
      sparkle(112, 18, 8);
    } else if (kind % 3 == 1) {
      stroke(
        Path()
          ..moveTo(29, 26)
          ..quadraticBezierTo(72, -6, 119, 27)
          ..quadraticBezierTo(127, 35, 116, 40)
          ..lineTo(38, 91)
          ..quadraticBezierTo(32, 94, 32, 85)
          ..lineTo(26, 40)
          ..quadraticBezierTo(17, 34, 29, 26),
      );
      stroke(
        Path()
          ..moveTo(26, 40)
          ..quadraticBezierTo(61, 9, 116, 40),
      );
      stroke(
        Path()
          ..moveTo(33, 42)
          ..quadraticBezierTo(67, 16, 108, 41),
      );
      for (final center in [
        const Offset(48, 47),
        const Offset(78, 43),
        const Offset(49, 69),
      ]) {
        canvas.drawCircle(center, 8, solid);
      }
      stroke(
        Path()
          ..moveTo(65, 74)
          ..lineTo(66, 85)
          ..quadraticBezierTo(70, 95, 73, 83)
          ..lineTo(74, 68)
          ..lineTo(83, 62)
          ..lineTo(84, 70)
          ..quadraticBezierTo(88, 78, 90, 66)
          ..lineTo(90, 57),
      );
      for (final dot in [
        const Offset(39, 28),
        const Offset(60, 18),
        const Offset(91, 21),
        const Offset(106, 29),
        const Offset(61, 58),
        const Offset(65, 38),
        const Offset(93, 48),
        const Offset(38, 60),
      ]) {
        canvas.drawCircle(dot, 1.8, solid);
      }
      sparkle(14, 61, 11);
      sparkle(114, 72, 14);
      sparkle(100, 83, 5);
    } else {
      stroke(
        Path()
          ..moveTo(20, 52)
          ..quadraticBezierTo(68, 65, 120, 52)
          ..quadraticBezierTo(70, 29, 20, 52)
          ..cubicTo(30, 103, 110, 103, 120, 52),
      );
      stroke(
        Path()
          ..moveTo(25, 62)
          ..quadraticBezierTo(70, 73, 115, 62),
      );
      stroke(
        Path()
          ..moveTo(48, 85)
          ..lineTo(49, 92)
          ..quadraticBezierTo(70, 96, 91, 92)
          ..lineTo(92, 85),
      );
      for (int mark = 0; mark < 9; mark++) {
        line(36 + mark * 8.5, 69, 43 + mark * 6.8, 78);
      }
      for (int strand = 0; strand < 5; strand++) {
        final start = 51 + strand * 5.0;
        stroke(
          Path()
            ..moveTo(start, 51)
            ..cubicTo(start + 10, 41, start - 6, 37, start + 3, 24),
        );
      }
      line(45, 25, 117, 4);
      line(48, 28, 124, 16);
      stroke(
        Path()
          ..moveTo(78, 52)
          ..cubicTo(82, 26, 103, 29, 100, 53),
      );
      oval(85, 42, 9, 9, true);
      sparkle(26, 26, 12);
      sparkle(128, 35, 7);
    }
  }

  @override
  bool shouldRepaint(BistroPrint old) => old.kind != kind || old.color != color;
}

class Barcode extends CustomPainter {
  const Barcode();
  @override
  void paint(Canvas canvas, Size size) {
    final random = math.Random(23);
    final paint = Paint()..color = ink;
    for (double start = 0; start < size.width;) {
      final width = 1 + random.nextInt(3).toDouble();
      canvas.drawRect(Rect.fromLTWH(start, 0, width, size.height), paint);
      start += width + 1 + random.nextInt(3);
    }
  }

  @override
  bool shouldRepaint(Barcode old) => false;
}
