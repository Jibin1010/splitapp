import 'dart:math' as math;
import 'package:flutter/material.dart';

/// A single pass per edit. The field and its focus node stay mounted.
class SearchTrail extends StatefulWidget {
  const SearchTrail({super.key, required this.query, required this.child});

  final String query;
  final Widget child;

  @override
  State<SearchTrail> createState() => _SearchTrailState();
}

class _SearchTrailState extends State<SearchTrail>
    with SingleTickerProviderStateMixin {
  late final _pass = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 690),
    value: 1,
  );

  @override
  void didUpdateWidget(SearchTrail oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.query == widget.query) return;
    if (widget.query.isEmpty || MediaQuery.disableAnimationsOf(context)) {
      _pass.value = 1;
    } else {
      _pass.forward(from: 0);
    }
  }

  @override
  void dispose() {
    _pass.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => RepaintBoundary(
    child: CustomPaint(
      foregroundPainter: MediaQuery.disableAnimationsOf(context)
          ? null
          : _TrailPainter(_pass),
      child: widget.child,
    ),
  );
}

class _TrailPainter extends CustomPainter {
  _TrailPainter(this.pass) : super(repaint: pass);
  final Animation<double> pass;

  @override
  void paint(Canvas canvas, Size size) {
    final t = pass.value;
    if (t <= 0 || t >= 1 || size.isEmpty) return;
    final outline = RRect.fromRectAndRadius(
      Offset.zero & size,
      const Radius.circular(40),
    );
    final metric = (Path()..addRRect(outline)).computeMetrics().first;
    final start = metric.length * t, end = start + metric.length * .23;
    final arc = metric.extractPath(start, end);
    if (end > metric.length) {
      arc.addPath(metric.extractPath(0, end - metric.length), Offset.zero);
    }
    final opacity = math.min(1.0, 1.65 * math.sin(math.pi * t));
    final pen = Paint()
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = 5
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 4)
      ..color = const Color(0xffff6927).withValues(alpha: .65 * opacity);
    canvas.drawPath(arc, pen);
    pen
      ..maskFilter = null
      ..strokeWidth = 3
      ..color = const Color(0xffff581a).withValues(alpha: opacity);
    canvas.drawPath(arc, pen);
  }

  @override
  bool shouldRepaint(_TrailPainter oldDelegate) => pass != oldDelegate.pass;
}

/// Keep each row keyed by person, so a surviving match moves from its last
/// position even if another keystroke interrupts the previous transition.
class GuestSearchRow extends StatefulWidget {
  const GuestSearchRow({
    super.key,
    required this.index,
    required this.extent,
    required this.query,
    required this.name,
    required this.subtitle,
    required this.avatar,
    required this.onTap,
  });

  final int index;
  final double extent;
  final String query;
  final String name;
  final String subtitle;
  final Widget avatar;
  final VoidCallback? onTap;

  @override
  State<GuestSearchRow> createState() => _GuestSearchRowState();
}

class _GuestSearchRowState extends State<GuestSearchRow>
    with SingleTickerProviderStateMixin {
  late final _motion = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 560),
    value: 1,
  );
  Offset _from = Offset.zero;
  bool _fresh = true;
  bool _still = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _still = MediaQuery.disableAnimationsOf(context);
    if (_still) {
      _motion.value = 1;
    } else if (_fresh && widget.index < 6) {
      _from = const Offset(18, 17);
      _motion.forward(from: 0);
    }
    _fresh = false;
  }

  double get _delay => math.min(widget.index, 3) * 28.0;
  double _phase(double duration, [double delay = 0]) =>
      ((_motion.value * 560 - delay) / duration).clamp(0.0, 1.0);

  Offset get _position =>
      _from * (1 - Curves.easeOutCubic.transform(_phase(350)));

  @override
  void didUpdateWidget(GuestSearchRow oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_still ||
        (widget.index == oldWidget.index && widget.query == oldWidget.query)) {
      return;
    }
    final delta = (oldWidget.index - widget.index).clamp(-3, 3);
    _from = _position + Offset(0, delta * widget.extent);
    _motion.forward(from: 0);
  }

  @override
  void dispose() {
    _motion.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final selected = widget.onTap == null;
    final style = DefaultTextStyle.of(context).style.merge(
      const TextStyle(
        fontSize: 15,
        fontWeight: FontWeight.w800,
        color: Color(0xff22211e),
      ),
    );
    final tile = Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Material(
        color: selected ? const Color(0xffe4f1dc) : const Color(0xfff6eedb),
        clipBehavior: Clip.antiAlias,
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          onTap: widget.onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10),
            child: Row(
              children: [
                widget.avatar,
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      CustomPaint(
                        painter: _NameMarker(
                          _motion,
                          _delay,
                          widget.name,
                          widget.query,
                          style,
                          Directionality.of(context),
                          MediaQuery.textScalerOf(context),
                        ),
                        child: Text(
                          widget.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: style,
                        ),
                      ),
                      Text(
                        widget.subtitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: Color(0xff685f53),
                          fontSize: 12,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 6),
                Icon(
                  selected ? Icons.check_circle : Icons.add_circle_outline,
                  color: selected
                      ? const Color(0xff25745c)
                      : const Color(0xffee461d),
                ),
              ],
            ),
          ),
        ),
      ),
    );
    if (_still) return tile;
    return AnimatedBuilder(
      animation: _motion,
      child: tile,
      builder: (_, child) {
        final sweep = _phase(470, _delay);
        return Transform.translate(
          offset: _position,
          child: CustomPaint(foregroundPainter: _RowGlint(sweep), child: child),
        );
      },
    );
  }
}

/// Paint behind the original, uninterrupted text so highlighting doesn't
/// change glyph spacing, accessibility labels or ellipsis behavior.
class _NameMarker extends CustomPainter {
  _NameMarker(
    this.motion,
    this.delay,
    this.name,
    this.query,
    this.style,
    this.direction,
    this.scaler,
  ) : super(repaint: motion);
  final Animation<double> motion;
  final double delay;
  final String name, query;
  final TextStyle style;
  final TextDirection direction;
  final TextScaler scaler;
  double? _width;
  final _boxes = <Rect>[];

  void _measure(double width) {
    _width = width;
    _boxes.clear();
    final layout = TextPainter(
      text: TextSpan(text: name, style: style),
      textDirection: direction,
      textScaler: scaler,
      maxLines: 1,
      ellipsis: '…',
    )..layout(maxWidth: width);
    for (final word in query.split(' ').toSet()) {
      if (word.isEmpty) continue;
      final pattern = RegExp(
        RegExp.escape(word),
        caseSensitive: false,
        unicode: true,
      );
      for (final hit in pattern.allMatches(name)) {
        final selection = TextSelection(
          baseOffset: hit.start,
          extentOffset: hit.end,
        );
        for (final box in layout.getBoxesForSelection(selection)) {
          _boxes.add(box.toRect());
        }
      }
    }
    layout.dispose();
  }

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    if (_width != size.width) _measure(size.width);
    final progress = Curves.easeOutCubic.transform(
      ((motion.value * 560 - delay) / 350).clamp(0.0, 1.0),
    );
    final paint = Paint()..color = const Color(0xffffd45d);
    for (final box in _boxes) {
      final rect = Rect.fromLTWH(
        box.left - 1,
        box.top,
        (box.width + 2) * progress,
        box.height,
      );
      canvas.drawRRect(
        RRect.fromRectAndRadius(rect, const Radius.circular(4)),
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(_NameMarker old) =>
      old.query != query ||
      old.name != name ||
      old.style != style ||
      old.direction != direction ||
      old.scaler != scaler ||
      old.motion != motion ||
      old.delay != delay;
}

class _RowGlint extends CustomPainter {
  const _RowGlint(this.t);
  final double t;
  @override
  void paint(Canvas canvas, Size size) {
    if (t <= 0 || t >= 1) return;
    final x = size.width * (t * 1.6 - .3);
    final shader =
        const LinearGradient(
          colors: [Color(0x00ffac36), Color(0x30ffb544), Color(0x00ffac36)],
        ).createShader(
          Rect.fromCenter(
            center: Offset(x, 0),
            width: size.width * .6,
            height: size.height,
          ),
        );
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        (Offset.zero & size).deflate(2),
        const Radius.circular(12),
      ),
      Paint()..shader = shader,
    );
  }

  @override
  bool shouldRepaint(_RowGlint old) => t != old.t;
}
