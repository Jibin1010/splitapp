import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/gestures.dart' show DragStartBehavior;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'receipt_art.dart';

class Ticket {
  final String title, total, label;
  final List<String> lines;
  final int art;
  final ({String label, String amount})? balance;
  const Ticket(
    this.title,
    this.total,
    this.label,
    this.lines,
    this.art, {
    this.balance,
  });

  String get breakdown => [
    ...lines,
    if (balance case final net?) '${net.label} ${net.amount}',
  ].join(', ');
}

const examples = [
  Ticket('Café No. 8', '₹480', 'COFFEE FOR TWO', [
    'Maya   ₹240',
    'Arjun  ₹240',
  ], 0),
  Ticket('Pizza Club', '₹1,260', 'TABLE FOR FOUR', [
    'Maya   ₹315',
    'Arjun  ₹315',
    'Neha   ₹315',
    'Ravi   ₹315',
  ], 1),
  Ticket('Noodle Bar', '₹960', 'DINNER FOR THREE', [
    'Maya   ₹320',
    'Neha   ₹320',
    'Ravi   ₹320',
  ], 2),
];

class ReceiptRail extends StatefulWidget {
  final List<Ticket> receipts;
  final int initial;
  final bool autoplay;
  final bool home;
  final VoidCallback? onEmptyTap;
  final ValueChanged<int>? onChanged;
  const ReceiptRail({
    super.key,
    this.receipts = examples,
    this.initial = 1,
    this.autoplay = false,
    this.home = false,
    this.onEmptyTap,
    this.onChanged,
  });
  @override
  State<ReceiptRail> createState() => _ReceiptRailState();
}

class _ReceiptRailState extends State<ReceiptRail>
    with TickerProviderStateMixin {
  late final motion = AnimationController.unbounded(
    vsync: this,
    value: widget.initial.toDouble(),
  );
  late final flip = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 480),
  );
  late final entrance = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1080),
  );
  Timer? timer;
  bool back = false;
  int? requestedIndex;
  int dragOrigin = 0;
  bool touched = false;
  int get count => widget.receipts.length;
  bool get still => MediaQuery.disableAnimationsOf(context);
  int get current => count == 0 ? 0 : motion.value.round() % count;

  // The middle illustration is Nº 02. Modulo wraps both drag directions
  // without putting placeholder people into the bill.
  int illustration(int position) => (position + 1) % 3 + 1;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // The dashboard can be mounted before Fresh Print has lifted away.
    if (!widget.home || still) {
      entrance.value = 1;
    } else if (TickerMode.valuesOf(context).enabled && entrance.isDismissed) {
      entrance.forward();
    }
    timer?.cancel();
    if (count > 1 &&
        widget.autoplay &&
        !touched &&
        !still &&
        TickerMode.valuesOf(context).enabled) {
      timer = Timer.periodic(const Duration(milliseconds: 4200), (_) {
        if (mounted && ModalRoute.of(context)?.isCurrent == true) {
          move(1);
        }
      });
    }
  }

  @override
  void didUpdateWidget(ReceiptRail old) {
    super.didUpdateWidget(old);
    if (old.receipts.length != count ||
        (old.initial != widget.initial &&
            current != widget.initial &&
            requestedIndex != widget.initial)) {
      requestedIndex = null;
      motion.value = widget.initial.toDouble();
      flip.value = 0;
      back = false;
    }
  }

  void interrupt() {
    if (!entrance.isCompleted) entrance.value = 1;
    timer?.cancel();
    touched = true;
    motion.stop();
  }

  void move(int delta) {
    final target = motion.value.round() + delta;
    if (back) {
      back = false;
      flip.reverse();
    }
    motion.animateTo(
      target.toDouble(),
      duration: still
          ? Duration.zero
          : Duration(milliseconds: count == 0 ? 300 : 540),
      curve: Curves.easeOutCubic,
    );
    if (touched) {
      HapticFeedback.selectionClick();
    }
    if (count == 0) return;
    requestedIndex = target % count;
    if (requestedIndex != widget.initial) {
      widget.onChanged?.call(target % count);
    }
  }

  void turn() {
    interrupt();
    move(0);
    back = true;
    if (still) {
      flip.value = 1;
    } else {
      flip.forward();
    }
  }

  void tapCenter() {
    if (back) {
      interrupt();
      back = false;
      if (still) {
        flip.value = 0;
      } else {
        flip.reverse();
      }
    } else {
      turn();
    }
  }

  @override
  void dispose() {
    timer?.cancel();
    entrance.dispose();
    motion.dispose();
    flip.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, bounds) {
      final home = widget.home;
      final pair = home && count == 2;
      final scale = count == 0
          ? math.min(bounds.maxWidth / 403, bounds.maxHeight / 324)
          : home
          ? math.min(
              bounds.maxWidth / (count < 3 ? 385 : 422),
              (bounds.maxHeight - 20).clamp(1.0, double.infinity) / 309,
            )
          : math.min(bounds.maxWidth / 385, bounds.maxHeight / 320);
      final step = count == 0 || pair
          ? 149 * scale
          : home
          ? (bounds.maxWidth / 2 - 87 * scale).clamp(132 * scale, 187 * scale)
          : math.min(bounds.maxWidth * .41, 166 * scale);
      return AnimatedBuilder(
        animation: Listenable.merge([motion, flip, entrance]),
        builder: (context, child) {
          final reveal = entrance.value;
          final spread = const Interval(
            0,
            .35,
            curve: Curves.easeOutCubic,
          ).transform(reveal);
          final positions =
              ([
                for (
                  int index = motion.value.floor() - 2;
                  index <= motion.value.ceil() + 2;
                  index++
                )
                  if ((index - motion.value).abs() < (home ? 2 : 2.15) &&
                      (!pair ||
                          index == motion.value.round() ||
                          index == motion.value.round() + 1) &&
                      (count != 1 || index == motion.value.round()))
                    index,
              ]..sort(
                (first, second) => (second - motion.value).abs().compareTo(
                  (first - motion.value).abs(),
                ),
              ));
          final angle = Curves.easeInOutCubic.transform(flip.value) * math.pi;
          final rail = ExcludeSemantics(
            child: ClipRect(
              clipBehavior: home ? Clip.hardEdge : Clip.none,
              child: Stack(
                alignment: Alignment.topCenter,
                children: [
                  const SizedBox.expand(),
                  Positioned(
                    top: 10 * scale,
                    left: 0,
                    right: 0,
                    height: 9 * scale,
                    child: Transform.scale(
                      key: const ValueKey('rail-spread'),
                      scaleX: spread,
                      child: DecoratedBox(
                        decoration: const BoxDecoration(
                          gradient: LinearGradient(
                            begin: Alignment.topCenter,
                            end: Alignment.bottomCenter,
                            colors: [
                              Color(0xff59534d),
                              Color(0xfff8f8f5),
                              Color(0xffaaa8a1),
                              Color(0xff585653),
                              Color(0xff363634),
                            ],
                            stops: [0, .21, .41, .88, 1],
                          ),
                          boxShadow: [
                            BoxShadow(
                              offset: Offset(0, 4),
                              blurRadius: 5,
                              color: Color(0x29000000),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                  for (final position in positions)
                    Builder(
                      key: ValueKey(position),
                      builder: (context) {
                        final distance = pair
                            ? (position.isEven ? -.65 : .65)
                            : position - motion.value;
                        final depth = distance.abs().clamp(0.0, 1.0);
                        final focus = pair
                            ? .5 -
                                  .5 *
                                      math.cos(
                                        math.pi * (position - motion.value),
                                      )
                            : depth;
                        final rotation = position == motion.value.round()
                            ? angle
                            : 0.0;

                        final size =
                            scale *
                            (1 -
                                focus *
                                    (count == 0
                                        ? .15
                                        : home
                                        ? .19
                                        : .14) +
                                .055 * math.sin(rotation));
                        final delay = distance == 0
                            ? .06
                            : distance < 0
                            ? .18
                            : .27;
                        final t = Interval(
                          delay,
                          delay + .73,
                        ).transform(reveal);
                        final drop = const Interval(
                          0,
                          .52,
                          curve: Curves.easeOutCubic,
                        ).transform(t);
                        final swing =
                            (distance < 0 ? -1 : 1) *
                            .23 *
                            math.cos(t * math.pi * 2.65) *
                            (1 - t);
                        return Opacity(
                          opacity:
                              drop *
                              (home ? (2 - distance.abs()).clamp(0.0, 1.0) : 1),
                          child: Transform.translate(
                            offset: Offset(
                              distance * step,
                              -8 * math.sin(rotation) -
                                  198 * scale * (1 - drop),
                            ),
                            child: Transform(
                              alignment: Alignment.topCenter,
                              transform: Matrix4.identity()
                                ..setEntry(3, 2, .0011)
                                ..rotateZ(
                                  -distance *
                                          (count == 0
                                              ? .102
                                              : home
                                              ? .063
                                              : .057) +
                                      swing,
                                )
                                ..rotateY(
                                  -distance.clamp(-1.0, 1.0) *
                                          (home ? .32 : .63) +
                                      rotation,
                                ),
                              child: SizedBox(
                                width: 180 * size,
                                height: 294 * size,
                                child: FittedBox(
                                  child: SizedBox(
                                    width: 180,
                                    height: 294,
                                    child: Stack(
                                      alignment: Alignment.topCenter,
                                      children: [
                                        Positioned(
                                          top: 27,
                                          left: 0,
                                          right: 0,
                                          bottom: 0,
                                          child: Transform(
                                            alignment: Alignment.center,
                                            transform: Matrix4.rotationY(
                                              rotation > math.pi / 2
                                                  ? math.pi
                                                  : 0,
                                            ),
                                            child: count == 0
                                                ? _IllustratedReceipt(
                                                    illustration(position),
                                                  )
                                                : TicketFace(
                                                    widget.receipts[position %
                                                        count],
                                                    rotation > math.pi / 2,
                                                    number: home
                                                        ? position % count + 1
                                                        : null,
                                                  ),
                                          ),
                                        ),
                                        const CustomPaint(
                                          size: Size(36, 40),
                                          painter: RailClip(),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                  if (count == 0 && bounds.maxHeight > 290 * scale + 53)
                    Positioned(
                      bottom: 10,
                      child: Transform.scale(
                        scale: const Interval(
                          .63,
                          1,
                          curve: Curves.easeOutBack,
                        ).transform(reveal),
                        child: const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(
                              Icons.auto_awesome_rounded,
                              size: 10,
                              color: tomato,
                            ),
                            SizedBox(width: 5),
                            Icon(
                              Icons.star_rate_rounded,
                              size: 18,
                              color: tomato,
                            ),
                            SizedBox(width: 5),
                            Icon(
                              Icons.auto_awesome_rounded,
                              size: 10,
                              color: tomato,
                            ),
                          ],
                        ),
                      ),
                    ),
                  if (home && count > 0)
                    Positioned(
                      bottom: 3,
                      left: 4,
                      right: 4,
                      child: Opacity(
                        opacity: const Interval(.6, 1).transform(reveal),
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(
                            back
                                ? 'TAP TO SHOW SHARE'
                                : count == 1
                                ? 'TAP FOR BALANCE'
                                : 'SWIPE PEOPLE   /   TAP FOR BALANCE',
                            style: typewriter.copyWith(
                              fontSize: 10,
                              letterSpacing: 1.05,
                            ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          );
          final illustrated = count == 0;
          String? description(int delta) {
            if (!illustrated) return null;
            final number = illustration(motion.value.round() + delta);
            final food = const ['Pizza', 'Noodles', 'Coffee'][number - 1];
            return '$food, $number of 3';
          }

          return Semantics(
            label: illustrated
                ? 'Receipt illustrations'
                : back
                ? widget.receipts[current].breakdown
                : '${widget.receipts[current].title}, ${widget.receipts[current].total}',
            value: description(0),
            increasedValue: description(1),
            decreasedValue: description(-1),
            hint: illustrated
                ? 'Swipe to browse or tap to add people'
                : back
                ? 'Show receipt'
                : 'Show breakdown',
            button: !illustrated || widget.onEmptyTap != null,
            onTap: illustrated ? widget.onEmptyTap : tapCenter,
            onIncrease: count != 1
                ? () {
                    interrupt();
                    move(1);
                  }
                : null,
            onDecrease: count != 1
                ? () {
                    interrupt();
                    move(-1);
                  }
                : null,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              dragStartBehavior: DragStartBehavior.down,
              excludeFromSemantics: true,
              onHorizontalDragStart: count == 1
                  ? null
                  : (_) {
                      interrupt();
                      dragOrigin = motion.value.round();
                      back = false;
                      flip.value = 0;
                    },
              onHorizontalDragUpdate: count == 1
                  ? null
                  : (event) {
                      motion.value -= event.delta.dx / step;
                    },
              onHorizontalDragEnd: count == 1
                  ? null
                  : (event) {
                      final speed = event.primaryVelocity ?? 0;
                      final travel = motion.value - dragOrigin;
                      // Only nudge a short swipe. If the nearest receipt
                      // already changed, snap there without skipping it.
                      if (motion.value.round() != dragOrigin) {
                        move(0);
                      } else if (speed.abs() > 450) {
                        move(-speed.sign.toInt());
                      } else if (illustrated && travel.abs() >= .32) {
                        move(travel.sign.toInt());
                      } else {
                        move(0);
                      }
                    },
              onHorizontalDragCancel: () {
                if (motion.value != motion.value.roundToDouble() &&
                    !motion.isAnimating) {
                  move(0);
                }
              },
              onTapUp: (event) {
                if (illustrated) {
                  widget.onEmptyTap?.call();
                  return;
                }
                final offset = event.localPosition.dx - bounds.maxWidth / 2;
                if (pair && (offset < 0 ? 0 : 1) != current) {
                  interrupt();
                  move(1);
                } else if (!pair && count > 1 && offset.abs() > 91 * scale) {
                  interrupt();
                  move(offset.sign.toInt());
                } else {
                  tapCenter();
                }
              },
              child: rail,
            ),
          );
        },
      );
    },
  );
}

const _paperTints = [Color(0xffd8e9d4), Color(0xffffd8be), Color(0xffd9e6fa)];
const _printInks = [Color(0xff215d4e), Color(0xffb73717), Color(0xff224d90)];

// These are illustrations, never participants or sample amounts.
class _IllustratedReceipt extends StatelessWidget {
  const _IllustratedReceipt(this.number);
  final int number;

  @override
  Widget build(BuildContext context) {
    final accent = _printInks[number % 3];
    final dash = Text(
      '-----------------------',
      style: typewriter.copyWith(color: accent, fontSize: 10),
      maxLines: 1,
    );
    return RepaintBoundary(
      child: CustomPaint(
        painter: ReceiptPaper(_paperTints[number % 3]),
        child: Column(
          children: [
            const SizedBox(height: 29),
            Text(
              'Nº  0$number',
              style: typewriter.copyWith(fontSize: 15, color: accent),
            ),
            const SizedBox(height: 5),
            dash,
            Expanded(
              child: Center(
                child: CustomPaint(
                  size: const Size(138, 99),
                  painter: BistroPrint(number, accent),
                ),
              ),
            ),
            dash,
            const SizedBox(height: 12),
            const CustomPaint(size: Size(112, 21), painter: Barcode()),
            const SizedBox(height: 25),
          ],
        ),
      ),
    );
  }
}

class TicketFace extends StatelessWidget {
  final Ticket ticket;
  final bool reverse;
  final int? number;
  const TicketFace(this.ticket, this.reverse, {super.key, this.number});
  @override
  Widget build(BuildContext context) {
    final balance = reverse ? ticket.balance : null;
    final accent = (number == null
        ? const [Color(0xff195348), Color(0xffcb3920), Color(0xff224d90)]
        : _printInks)[ticket.art % 3];
    final tint = (number == null
        ? const [Color(0xffdce6d2), Color(0xfffffdf6), Color(0xffdce7f6)]
        : _paperTints)[ticket.art % 3];
    Widget line(String text, TextStyle style) => FittedBox(
      fit: BoxFit.scaleDown,
      child: Text(text, maxLines: 1, style: style),
    );
    return RepaintBoundary(
      child: CustomPaint(
        painter: ReceiptPaper(tint),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(15, 21, 15, 13),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              line(
                number == null
                    ? 'SPLITLEDGER  /  0${ticket.art % 3 + 1}'
                    : 'Nº  ${number.toString().padLeft(2, '0')}',
                typewriter.copyWith(
                  fontSize: number == null ? 9 : 12,
                  color: accent,
                ),
              ),
              const SizedBox(height: 4),
              line(
                ticket.title,
                TextStyle(
                  fontFamily: 'LedgerItalic',
                  fontSize: 27,
                  height: 1.16,
                  letterSpacing: -1.2,
                  color: accent,
                ),
              ),
              const SizedBox(height: 4),
              line(
                '------------------------',
                typewriter.copyWith(color: accent),
              ),
              Expanded(
                child: reverse
                    ? Column(
                        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                        children: [
                          for (final detail in ticket.lines)
                            line(
                              detail,
                              typewriter.copyWith(
                                fontSize: 14,
                                color: accent,
                                letterSpacing: 0,
                              ),
                            ),
                        ],
                      )
                    : Center(
                        child: CustomPaint(
                          size: const Size(122, 87),
                          painter: BistroPrint(ticket.art, accent),
                        ),
                      ),
              ),
              line(
                balance?.label ?? ticket.label,
                typewriter.copyWith(
                  fontSize: number == null ? 9 : 12,
                  color: accent,
                ),
              ),
              line(
                balance?.amount ?? ticket.total,
                const TextStyle(
                  color: ink,
                  fontFamily: 'Manrope',
                  fontWeight: FontWeight.w800,
                  fontSize: 27,
                  letterSpacing: -1.1,
                ),
              ),
              const SizedBox(height: 6),
              const Padding(
                padding: EdgeInsets.symmetric(horizontal: 16),
                child: CustomPaint(size: Size(100, 13), painter: Barcode()),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
