import 'package:flutter/material.dart';
import '../../core/dummy_people.dart';
import '../../core/money.dart';
import '../../models/split_types.dart';
import '../receipt_art.dart';

class UserSwitcherProfileCard extends StatelessWidget {
  final Person person;
  final int index;
  final bool isSelected;
  final int share;
  final int paid;
  final int net;
  final CurrencyCode currency;
  final VoidCallback onTap;

  const UserSwitcherProfileCard({
    super.key,
    required this.person,
    this.index = 0,
    required this.isSelected,
    required this.share,
    required this.paid,
    required this.net,
    required this.currency,
    required this.onTap,
  });

  static const _stockPhotos = [2, 3, 0, 1, 4];
  static const _colors = [
    (Color(0xffffcfb8), Color(0xff382721)),
    (Color(0xffd8e4ff), Color(0xff243567)),
    (Color(0xffd2e9d5), Color(0xff133c2f)),
  ];

  Widget _avatar() {
    final photo = person.photo?.trim() ?? '';
    final asset = _stockPhotos[index % _stockPhotos.length];
    final fallback = Image.asset(
      'assets/guest_check/$asset.png',
      fit: BoxFit.cover,
    );
    // New guests can have a generated stock photo instead of a personal photo.
    if (photo.isEmpty || dummyPeopleRaw.any((p) => p.photo == photo)) {
      return fallback;
    }
    return Image.network(
      photo,
      fit: BoxFit.cover,
      errorBuilder: (_, _, _) => fallback,
      loadingBuilder: (_, child, progress) =>
          progress == null ? child : fallback,
    );
  }

  @override
  Widget build(BuildContext context) {
    final (fill, text) = _colors[index % _colors.length];
    final balance = net == 0
        ? 'Settled'
        : net < 0
        ? 'Owes'
        : 'Gets back';
    final amount = formatMoney(net.abs(), currency);
    final tone = net < 0
        ? const Color(0xffa82d16)
        : net > 0
        ? const Color(0xff005a3a)
        : text;
    final scale = MediaQuery.textScalerOf(context).scale(16) / 16;
    final duration = MediaQuery.disableAnimationsOf(context)
        ? Duration.zero
        : const Duration(milliseconds: 210);
    return Semantics(
      button: true,
      selected: isSelected,
      excludeSemantics: true,
      onTap: onTap,
      label: [
        person.name,
        'Share ${formatMoney(share, currency)}',
        'Paid ${formatMoney(paid, currency)}',
        net == 0 ? balance : '$balance $amount',
      ].join(', '),
      child: AnimatedPadding(
        duration: duration,
        curve: Curves.easeOutCubic,
        padding: EdgeInsets.only(
          top: isSelected ? 0 : 7,
          bottom: isSelected ? 7 : 0,
        ),
        child: CustomPaint(
          painter: _TicketPainter(fill, text, isSelected),
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              borderRadius: BorderRadius.circular(14),
              onTap: onTap,
              child: Stack(
                fit: StackFit.expand,
                children: [
                  Column(
                    children: [
                      Expanded(
                        flex: 57,
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(6, 7, 6, 4),
                          child: Column(
                            children: [
                              Expanded(
                                flex: 22,
                                child: FittedBox(
                                  fit: BoxFit.scaleDown,
                                  child: Text(
                                    'Nº ${(index + 1).toString().padLeft(2, '0')}',
                                    style: typewriter.copyWith(
                                      color: text,
                                      fontSize: 10,
                                    ),
                                  ),
                                ),
                              ),
                              Expanded(
                                flex: 51,
                                child: Center(
                                  child: SizedBox.square(
                                    dimension: 46,
                                    child: ClipOval(child: _avatar()),
                                  ),
                                ),
                              ),
                              Expanded(
                                flex: 27,
                                child: Center(
                                  child: Text(
                                    person.name,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontFamily: 'LedgerItalic',
                                      fontWeight: FontWeight.w600,
                                      fontSize: 18,
                                      height: 1.12,
                                      color: text,
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                      Expanded(
                        flex: 43,
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(6, 6, 6, 12),
                          child: Column(
                            children: [
                              Expanded(
                                child: Center(
                                  child: FittedBox(
                                    fit: BoxFit.scaleDown,
                                    child: Column(
                                      children: [
                                        if (net != 0)
                                          Text(
                                            balance,
                                            style: TextStyle(
                                              fontSize: 11,
                                              fontWeight: FontWeight.w700,
                                              color: tone,
                                            ),
                                          ),
                                        Text(
                                          net == 0 ? balance : amount,
                                          style: TextStyle(
                                            fontSize: net == 0 ? 14 : 16,
                                            fontWeight: FontWeight.w900,
                                            color: tone,
                                            letterSpacing: -0.4,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                              const SizedBox(height: 7),
                              FractionallySizedBox(
                                widthFactor: 0.7,
                                child: SizedBox(
                                  height: 11 * scale,
                                  child: const CustomPaint(painter: Barcode()),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                  Positioned(
                    top: 7,
                    right: 5,
                    child: AnimatedScale(
                      duration: duration,
                      scale: isSelected ? 1 : 0,
                      child: const CircleAvatar(
                        radius: 10,
                        backgroundColor: ink,
                        child: Icon(
                          Icons.check_rounded,
                          size: 14,
                          color: Colors.white,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _TicketPainter extends CustomPainter {
  const _TicketPainter(this.fill, this.text, this.selected);
  final Color fill, text;
  final bool selected;

  @override
  void paint(Canvas canvas, Size size) {
    final y = size.height * .57;
    final shape = Path.combine(
      PathOperation.difference,
      Path()..addRRect(
        RRect.fromRectAndRadius(
          (Offset.zero & size).deflate(1),
          const Radius.circular(13),
        ),
      ),
      Path()
        ..addOval(Rect.fromCircle(center: Offset(0, y), radius: 6))
        ..addOval(Rect.fromCircle(center: Offset(size.width, y), radius: 6)),
    );
    canvas.drawPath(shape, Paint()..color = fill);
    if (selected) {
      canvas.drawPath(
        shape,
        Paint()
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..color = const Color(0xff113e32),
      );
    }
    final dash = Paint()
      ..color = text.withValues(alpha: .4)
      ..strokeWidth = 1;
    for (double x = 9; x < size.width - 11; x += 6) {
      canvas.drawLine(Offset(x, y), Offset(x + 3, y), dash);
    }
  }

  @override
  bool shouldRepaint(_TicketPainter old) =>
      old.selected != selected || old.fill != fill || old.text != text;
}

class UserSwitcherAddForm extends StatelessWidget {
  final TextEditingController controller;
  final String? errorText;
  final VoidCallback onCancel;
  final VoidCallback onSubmit;
  const UserSwitcherAddForm({
    super.key,
    required this.controller,
    required this.errorText,
    required this.onCancel,
    required this.onSubmit,
  });

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      TextField(
        controller: controller,
        autofocus: true,
        textCapitalization: TextCapitalization.words,
        textInputAction: TextInputAction.done,
        decoration: InputDecoration(
          labelText: 'Name',
          errorText: errorText,
          errorMaxLines: 3,
        ),
        onSubmitted: (_) => onSubmit(),
      ),
      const SizedBox(height: 16),
      FilledButton.icon(
        onPressed: onSubmit,
        icon: const Icon(Icons.check_rounded),
        label: const Text('Add & switch'),
      ),
      TextButton(onPressed: onCancel, child: const Text('Cancel')),
    ],
  );
}
