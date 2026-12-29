import 'dart:math' as math;
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'receipt_art.dart';

/// Stays above the navigator only during a cold launch. A null child means
/// storage and the current account are still being restored.
class FreshPrint extends StatefulWidget {
  const FreshPrint({super.key, required this.child});
  final Widget? child;

  @override
  State<FreshPrint> createState() => _FreshPrintState();
}

class _FreshPrintState extends State<FreshPrint>
    with SingleTickerProviderStateMixin {
  static const _printed = 2060 / 2710;
  late final _time = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 2710),
  );
  bool _skip = false;
  bool _readyToExit = false;
  bool _revealing = false;

  @override
  void initState() {
    super.initState();
    _time.animateTo(_printed).then((_) {
      _readyToExit = true;
      _exitWhenReady();
    });
  }

  void _exitWhenReady() {
    if (widget.child != null && _readyToExit && !_skip) {
      _time.addListener(_startContentMotion);
      _time.forward().then((_) => setState(() {}));
    }
  }

  // Start the Home entrance as the paper clears the upper half of the screen.
  void _startContentMotion() {
    if (_time.value < .91) return;
    _time.removeListener(_startContentMotion);
    setState(() => _revealing = true);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) _finish();
  }

  @override
  void didUpdateWidget(FreshPrint oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.child == null) _exitWhenReady();
  }

  void _finish() {
    _skip = true;
    _time.value = _printed;
  }

  @override
  void dispose() {
    _time.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final showing = widget.child == null || (!_skip && _time.value < 1);
    return Stack(
      alignment: Alignment.center,
      fit: StackFit.expand,
      children: [
        ExcludeSemantics(
          excluding: showing,
          child: TickerMode(
            enabled: !showing || _revealing,
            child: IgnorePointer(ignoring: showing, child: widget.child),
          ),
        ),
        if (showing)
          AnnotatedRegion<SystemUiOverlayStyle>(
            value: SystemUiOverlayStyle.light,
            child: Semantics(
              textDirection: TextDirection.ltr,
              label: 'Opening SplitLedger',
              hint: 'Skip intro',
              button: true,
              child: GestureDetector(
                key: const ValueKey('fresh-print'),
                behavior: HitTestBehavior.opaque,
                onTap: () => setState(_finish),
                child: RepaintBoundary(child: _PrintArt(time: _time)),
              ),
            ),
          ),
      ],
    );
  }
}

// Record the fixed artwork once so text layout and barcode generation
// stay out of the animation loop. Release it as soon as the overlay leaves.
class _PrintArt extends StatefulWidget {
  const _PrintArt({required this.time});
  final Animation<double> time;

  @override
  State<_PrintArt> createState() => _PrintArtState();
}

class _PrintArtState extends State<_PrintArt> {
  late final ui.Picture ticket = _Printer.recordTicket();

  @override
  void dispose() {
    ticket.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      CustomPaint(painter: _Printer(widget.time, ticket));
}

class _Printer extends CustomPainter {
  _Printer(this.time, this.ticket) : super(repaint: time);
  final ui.Picture ticket;
  final Animation<double> time;
  static const orange = Color(0xfff14920);
  static const red = Color(0xffea4724);
  static const cream = Color(0xfffff7e6);
  static const ease = Cubic(.25, .1, .25, 1);

  double phase(int start, int end, [Curve curve = ease]) => curve.transform(
    ((time.value * 2710 - start) / (end - start)).clamp(0.0, 1.0),
  );

  @override
  void paint(Canvas canvas, Size size) {
    final exit = phase(2060, 2710, const Cubic(.76, .02, .21, 1));
    final scale = math.min(size.width / 390, size.height / 844);
    canvas.save();
    canvas.translate(size.width / 2, size.height * (1 - 1.07 * exit));
    canvas.rotate(-.068 * exit);
    // Cover the top corners throughout the angled slide.
    canvas.drawRect(
      Rect.fromLTWH(
        -size.width,
        -size.height * 1.5,
        size.width * 2,
        size.height * 1.5,
      ),
      Paint()..color = orange,
    );
    canvas.translate(0, -size.height / 2);
    canvas.scale(scale);
    canvas.save();
    canvas.translate(0, -230);
    canvas.rotate(-math.pi / 36);
    final slot = RRect.fromRectAndRadius(
      const Rect.fromLTWH(-155, -9, 310, 20),
      const Radius.circular(10),
    );
    canvas.drawRRect(
      slot,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [
            Color(0xffa3240f),
            Color(0xff581b0b),
            Color(0xff360f02),
            Color(0xff982509),
            Color(0xffff8050),
          ],
        ).createShader(slot.outerRect),
    );
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        const Rect.fromLTWH(-148, -4, 296, 10),
        const Radius.circular(5),
      ),
      Paint()..color = const Color(0xff1c0a03),
    );
    canvas.clipRect(const Rect.fromLTWH(-195, 0, 390, 540));
    // The short pause between feeds mimics the printer rollers.
    final y =
        -445 +
        263 * phase(90, 480) +
        185 * phase(550, 890) -
        3 * phase(890, 1090);
    canvas.save();
    canvas.translate(0, y);
    canvas.drawPicture(ticket);
    if (time.value * 2710 > 1000) _seal(canvas);
    canvas.restore();
    const lip = Rect.fromLTWH(-133, 0, 266, 31);
    canvas.drawRect(
      lip,
      Paint()
        ..shader = const LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [Color(0x88000000), Color(0x24261408), Colors.transparent],
        ).createShader(lip),
    );
    canvas.restore();

    final reveal = phase(330, 1060, const Cubic(.16, .8, .17, 1));
    canvas.translate(0, 332 + 19 * (1 - reveal));
    canvas.rotate(-.14);
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        const Rect.fromLTWH(-16.5, -18, 33, 36),
        const Radius.circular(8),
      ),
      Paint()..color = cream.withValues(alpha: reveal),
    );
    const icon = Icons.receipt_long_rounded;
    _label(
      canvas,
      String.fromCharCode(icon.codePoint),
      0,
      8,
      TextStyle(
        fontFamily: icon.fontFamily,
        fontSize: 24,
        color: red.withValues(alpha: reveal),
      ),
    );
    canvas.restore();
  }

  static ui.Picture recordTicket() {
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    final paper = Path()
      ..moveTo(-133, 0)
      ..lineTo(133, 0)
      ..lineTo(133, 425);
    for (int i = 0; i < 39; i++) {
      paper
        ..relativeLineTo(-133 / 39, -3.8)
        ..relativeLineTo(-133 / 39, 3.8);
    }
    paper.close();
    canvas.drawPath(
      paper.shift(const Offset(10, 25)),
      Paint()
        ..color = const Color(0x96731702)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 15),
    );
    canvas.drawPath(
      paper,
      Paint()
        ..shader = const LinearGradient(
          colors: [
            Color(0xffede5dc),
            Color(0xfffffaf1),
            Color(0xfffffaf1),
            Color(0xffeee9e1),
          ],
        ).createShader(paper.getBounds()),
    );
    for (final top in [157.0, 317.0]) {
      final fold = Rect.fromLTWH(-133, top, 266, 20);
      canvas.drawRect(
        fold,
        Paint()
          ..shader = const LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [
              Colors.transparent,
              Color(0x0d522710),
              Color(0xddffffff),
              Colors.transparent,
            ],
          ).createShader(fold),
      );
    }
    for (final y in [68.0, 249.0]) {
      final pen = Paint()
        ..color = ink
        ..strokeWidth = 1.2
        ..strokeCap = StrokeCap.round;
      for (double x = -111; x < 111; x += 8) {
        canvas.drawLine(Offset(x, y), Offset(x + 3, y), pen);
      }
    }
    _label(
      canvas,
      'TABLE    /    01',
      0,
      50,
      typewriter.copyWith(letterSpacing: 3),
    );
    _label(
      canvas,
      'Split',
      -5,
      146,
      const TextStyle(
        fontFamily: 'Manrope',
        fontSize: 79,
        fontWeight: FontWeight.w800,
        letterSpacing: -6,
        color: ink,
      ),
    );
    _label(
      canvas,
      'Ledger',
      -4,
      216,
      const TextStyle(
        fontFamily: 'LedgerItalic',
        fontSize: 71,
        fontWeight: FontWeight.w600,
        letterSpacing: -3,
        color: red,
      ),
    );
    final mono = typewriter.copyWith(fontSize: 13, letterSpacing: 1.45);
    _label(canvas, 'ONE BILL', -36, 282, mono);
    _label(canvas, 'MANY SHARES', -36, 306, mono);
    canvas.save();
    canvas.translate(-88, 350);
    const Barcode().paint(canvas, const Size(176, 35));
    canvas.restore();
    return recorder.endRecording();
  }

  void _seal(Canvas canvas) {
    final impact = phase(1000, 1192);
    final scale = 2.2 - 1.27 * impact + .07 * phase(1192, 1400);
    canvas.save();
    canvas.translate(75, 291);
    canvas.rotate(.42 - .33 * impact + .085 * phase(1192, 1400));
    canvas.scale(scale);
    final points = List.generate(56, (i) {
      final a = math.pi * i / 28, r = i.isEven ? 47.0 : 41.0;
      return Offset(math.sin(a) * r, math.cos(a) * r);
    });
    canvas.drawPath(
      Path()..addPolygon(points, true),
      Paint()..color = red.withValues(alpha: impact),
    );
    final pen = Paint()
      ..color = cream.withValues(alpha: impact)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.2
      ..strokeJoin = StrokeJoin.round
      ..strokeCap = StrokeCap.round;
    canvas.drawCircle(Offset.zero, 35, pen);
    canvas.drawPath(
      Path()
        ..moveTo(-16, 2)
        ..lineTo(-5, 13)
        ..lineTo(17, -12),
      pen..strokeWidth = 6,
    );
    canvas.restore();
  }

  static void _label(
    Canvas canvas,
    String text,
    double x,
    double baseline,
    TextStyle style,
  ) {
    final painter = TextPainter(
      text: TextSpan(text: text, style: style),
      textDirection: TextDirection.ltr,
    )..layout();
    painter.paint(
      canvas,
      Offset(
        x - painter.width / 2,
        baseline -
            painter.computeDistanceToActualBaseline(TextBaseline.alphabetic),
      ),
    );
    painter.dispose();
  }

  @override
  bool shouldRepaint(_Printer oldDelegate) => oldDelegate.time != time;
}
