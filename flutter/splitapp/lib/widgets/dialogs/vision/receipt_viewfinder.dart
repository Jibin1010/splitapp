import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'receipt_source_sheet.dart';

class ReceiptViewfinder extends StatefulWidget {
  const ReceiptViewfinder({
    super.key,
    required this.photo,
    required this.onChange,
    required this.onRemove,
    required this.onScan,
    required this.busy,
    required this.seconds,
    required this.failed,
    this.failureMessage,
  });
  final ReceiptImage photo;
  final VoidCallback onChange, onRemove, onScan;
  final bool busy, failed;
  final String? failureMessage;
  final int seconds;
  @override
  State<ReceiptViewfinder> createState() => _ReceiptViewfinderState();
}

class _ReceiptViewfinderState extends State<ReceiptViewfinder> {
  final zoom = TransformationController();
  static const orange = Color(0xfff04b23);
  static const night = Color(0xff151713);
  @override
  void didUpdateWidget(ReceiptViewfinder old) {
    super.didUpdateWidget(old);
    if (old.photo.bytes != widget.photo.bytes) zoom.value = Matrix4.identity();
  }

  @override
  void dispose() {
    zoom.dispose();
    super.dispose();
  }

  Widget preview() => LayoutBuilder(
    builder: (context, box) {
      void toggle() {
        zoom.value = zoom.value.getMaxScaleOnAxis() > 1.01
            ? Matrix4.identity()
            : (Matrix4.diagonal3Values(2, 2, 1)
                ..setTranslationRaw(-box.maxWidth / 2, -box.maxHeight / 2, 0));
      }

      return Stack(
        fit: StackFit.expand,
        children: [
          GestureDetector(
            onDoubleTap: toggle,
            child: InteractiveViewer(
              transformationController: zoom,
              maxScale: 6,
              child: Padding(
                padding: const EdgeInsets.all(10),
                child: Image.memory(
                  widget.photo.bytes,
                  fit: BoxFit.contain,
                  semanticLabel: 'Receipt preview, ${widget.photo.name}',
                ),
              ),
            ),
          ),
          if (widget.busy && !MediaQuery.disableAnimationsOf(context))
            const IgnorePointer(child: RepaintBoundary(child: _ScanMotion()))
          else
            const IgnorePointer(child: CustomPaint(painter: _Corners())),
          Positioned(
            bottom: 8,
            right: 8,
            child: IconButton.filled(
              style: IconButton.styleFrom(
                backgroundColor: Colors.black54,
                foregroundColor: Colors.white,
              ),
              tooltip: 'Toggle zoom',
              onPressed: toggle,
              icon: const Icon(Icons.zoom_in_map_rounded),
            ),
          ),
        ],
      );
    },
  );

  Widget controls() {
    Widget tool(String label, IconData icon, VoidCallback run) => Expanded(
      child: TextButton.icon(
        style: TextButton.styleFrom(
          foregroundColor: Colors.white,
          disabledForegroundColor: Colors.white38,
          padding: const EdgeInsets.symmetric(horizontal: 4),
        ),
        onPressed: widget.busy ? null : run,
        icon: Icon(icon, size: 19),
        label: Text(label),
      ),
    );
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          widget.failed
              ? widget.failureMessage ??
                    'Couldn’t read this receipt. Retry or change the photo.'
              : 'Check that all four corners are visible.',
          textAlign: TextAlign.center,
          style: TextStyle(
            fontSize: 15,
            color: widget.failed ? const Color(0xffffad91) : Colors.white70,
          ),
        ),
        const SizedBox(height: 6),
        Row(
          children: [
            tool('Change', Icons.swap_horiz_rounded, widget.onChange),
            tool('Remove', Icons.delete_outline_rounded, widget.onRemove),
          ],
        ),
        const SizedBox(height: 8),
        FilledButton.icon(
          style: FilledButton.styleFrom(
            backgroundColor: orange,
            foregroundColor: Colors.white,
            disabledBackgroundColor: const Color(0xff973820),
            disabledForegroundColor: Colors.white,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 14),
            minimumSize: const Size(double.infinity, 60),
          ),
          onPressed: widget.busy ? null : widget.onScan,
          icon: widget.busy
              ? const SizedBox.square(
                  dimension: 20,
                  child: CircularProgressIndicator(
                    color: Colors.white,
                    strokeWidth: 2,
                  ),
                )
              : const Icon(Icons.document_scanner_outlined, size: 24),
          label: Text(
            widget.busy
                ? 'Reading… ${widget.seconds}s'
                : widget.failed
                ? 'Retry scan'
                : 'Scan receipt',
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
          ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) => Dialog.fullscreen(
    backgroundColor: night,
    child: AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Stack(
        fit: StackFit.expand,
        children: [
          ExcludeSemantics(
            child: ImageFiltered(
              imageFilter: ui.ImageFilter.blur(sigmaX: 26, sigmaY: 26),
              child: Image.memory(
                widget.photo.bytes,
                cacheWidth: 240,
                fit: BoxFit.cover,
              ),
            ),
          ),
          const DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [
                  Color(0xe0151713),
                  Color(0x800f110e),
                  Color(0xb5111310),
                  night,
                ],
                stops: [0, .3, .58, .82],
              ),
            ),
          ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 12),
              child: Column(
                children: [
                  Row(
                    children: [
                      IconButton.filled(
                        tooltip: 'Back',
                        style: IconButton.styleFrom(
                          backgroundColor: Colors.white12,
                          foregroundColor: Colors.white,
                        ),
                        onPressed: () => Navigator.of(context).pop(),
                        icon: const Icon(Icons.arrow_back_rounded),
                      ),
                      const Expanded(
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(
                            'Receipt preview',
                            style: TextStyle(
                              fontSize: 20,
                              fontWeight: FontWeight.w800,
                              color: Colors.white,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 48),
                    ],
                  ),
                  Expanded(
                    child: LayoutBuilder(
                      builder: (context, box) {
                        final photo = Padding(
                          padding: const EdgeInsets.symmetric(
                            vertical: 14,
                            horizontal: 6,
                          ),
                          child: preview(),
                        );
                        if (box.maxHeight < 350 && box.maxWidth > 400) {
                          return Row(
                            children: [
                              Expanded(child: photo),
                              const SizedBox(width: 12),
                              Expanded(
                                child: SingleChildScrollView(child: controls()),
                              ),
                            ],
                          );
                        }
                        return Column(
                          children: [
                            Expanded(child: photo),
                            ConstrainedBox(
                              constraints: BoxConstraints(
                                maxHeight: box.maxHeight * .54,
                              ),
                              child: SingleChildScrollView(child: controls()),
                            ),
                          ],
                        );
                      },
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

class _Corners extends CustomPainter {
  const _Corners();
  @override
  void paint(Canvas canvas, Size size) {
    final pen = Paint()
      ..color = Colors.white
      ..strokeWidth = 3.5
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round;
    for (final dx in [1.0, -1.0]) {
      for (final dy in [1.0, -1.0]) {
        canvas.save();
        canvas.translate(
          dx > 0 ? 2 : size.width - 2,
          dy > 0 ? 2 : size.height - 2,
        );
        canvas.scale(dx, dy);
        canvas.drawPath(
          Path()
            ..moveTo(0, 24)
            ..lineTo(0, 0)
            ..lineTo(24, 0),
          pen,
        );
        canvas.restore();
      }
    }
  }

  @override
  bool shouldRepaint(_Corners old) => false;
}

class _ScanMotion extends StatefulWidget {
  const _ScanMotion();
  @override
  State<_ScanMotion> createState() => _ScanMotionState();
}

class _ScanMotionState extends State<_ScanMotion>
    with SingleTickerProviderStateMixin {
  late final controller = AnimationController(
    vsync: this,
    duration: const Duration(seconds: 4),
  )..repeat();

  @override
  Widget build(BuildContext context) => CustomPaint(
    key: const ValueKey('receipt-scan-motion'),
    painter: _ScanPainter(controller),
  );

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }
}

class _ScanPainter extends CustomPainter {
  _ScanPainter(this.phase) : super(repaint: phase);
  final Animation<double> phase;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.shortestSide < 24) return;
    final frame = RRect.fromRectAndRadius(
      (Offset.zero & size).deflate(5),
      const Radius.circular(24),
    );
    final pen = Paint()
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = 1.5
      ..color = Colors.white38;
    canvas.drawRRect(frame, pen);
    final edge = (Path()..addRRect(frame)).computeMetrics().first;
    final arcs = Path();
    for (final offset in [0.0, .5]) {
      final start = (phase.value + offset) % 1 * edge.length;
      final end = start + edge.length * .15;
      arcs.addPath(edge.extractPath(start, end), Offset.zero);
      if (end > edge.length) {
        arcs.addPath(edge.extractPath(0, end - edge.length), Offset.zero);
      }
    }
    canvas.drawPath(
      arcs,
      pen
        ..strokeWidth = 7
        ..color = const Color(0xaaff531d)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 5),
    );
    canvas.drawPath(
      arcs,
      pen
        ..maskFilter = null
        ..strokeWidth = 3
        ..color = const Color(0xffff8349),
    );

    // Illustrative rows only. The API returns the entire receipt at once.
    final rows = (size.height * .54 / 26).round().clamp(5, 10);
    final step = size.height * .54 / rows;
    final position = phase.value * rows;
    for (var i = 0; i < rows; i++) {
      final distance = (position - i - .5).abs();
      if (distance >= .82) continue;
      final strength = Curves.easeInOut.transform(1 - distance / .82);
      final row = RRect.fromRectAndRadius(
        Rect.fromCenter(
          center: Offset(size.width / 2, size.height * .23 + (i + .5) * step),
          width: size.width * .69,
          height: step * .92,
        ),
        const Radius.circular(5),
      );
      canvas.drawRRect(
        row,
        Paint()
          ..color = const Color(0xffff8b28).withValues(alpha: .32 * strength),
      );
      canvas.drawRRect(
        row,
        pen
          ..strokeWidth = 1.5
          ..color = const Color(0xffff651d).withValues(alpha: .95 * strength),
      );
    }
  }

  @override
  bool shouldRepaint(_ScanPainter old) => old.phase != phase;
}
