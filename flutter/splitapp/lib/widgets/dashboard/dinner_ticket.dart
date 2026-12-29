import 'package:flutter/material.dart';
import '../../core/money.dart';
import '../../models/split_types.dart';
import '../../state/bill_state.dart';
import '../dialogs/user_switcher_sheet.dart';
import '../ledger_sheet.dart';
import '../receipt_art.dart';

class DinnerTicket extends StatelessWidget {
  final BillState state;
  final CalculationResult result;
  const DinnerTicket({super.key, required this.state, required this.result});

  @override
  Widget build(BuildContext context) {
    final person = state.activePerson!;
    final bill = state.bill;
    final row = result.people[person.id];
    final share = row?.share ?? 0, net = row?.net ?? 0;
    final pct = result.billTotal > 0
        ? (100 * share / result.billTotal).toStringAsFixed(1)
        : '0';
    final items = bill.items
        .where((i) => (result.itemAllocations[i.id]?[person.id] ?? 0) != 0)
        .toList();
    final transfers = result.settlements
        .where((s) => s.fromPersonId == person.id)
        .toList();
    final recipient = transfers.length == 1 && transfers.first.amount == -net
        ? bill.people
              .where((p) => p.id == transfers.first.toPersonId)
              .firstOrNull
              ?.name
        : null;
    final label = !result.valid
        ? 'Estimated balance'
        : net > 0
        ? 'You get back'
        : net == 0
        ? 'Balanced'
        : recipient == null
        ? 'You owe'
        : 'You owe $recipient';
    String money(int n) => formatMoney(n, bill.currency);
    const strong = TextStyle(fontWeight: FontWeight.w800, color: ink);
    final mono = typewriter.copyWith(fontSize: 10, letterSpacing: .65);
    void view() {
      final allocated = items.fold<int>(
        0,
        (sum, i) => sum + result.itemAllocations[i.id]![person.id]!,
      );
      Widget line(String name, int value) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(
          children: [
            Expanded(child: Text(name)),
            const SizedBox(width: 8),
            Flexible(
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(money(value)),
              ),
            ),
          ],
        ),
      );
      showDialog(
        context: context,
        builder: (_) => LedgerSheet(
          title: '${person.name}’s items',
          category: 'YOUR PART',
          children: [
            if (items.isEmpty) const Text('No items assigned yet.'),
            for (final item in items)
              line(
                item.name.isEmpty ? 'Untitled item' : item.name,
                result.itemAllocations[item.id]![person.id]!,
              ),
            if (allocated != share) line('Adjustments', share - allocated),
            const Divider(),
            line('Your share', share),
            line('You paid', person.paidAmount),
            line(label, result.valid ? net.abs() : net),
          ],
        ),
      );
    }

    Widget stat(String name, String value, CrossAxisAlignment align) =>
        Expanded(
          child: Column(
            crossAxisAlignment: align,
            children: [
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(name, style: mono),
              ),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(value, style: strong.copyWith(fontSize: 16)),
              ),
            ],
          ),
        );
    return ClipPath(
      clipper: const _Stub(),
      child: Material(
        color: const Color(0xffff6239),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Column(
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '${person.name}’s part',
                      key: const Key('ticket-owner'),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontFamily: 'LedgerItalic',
                        fontSize: 23,
                        color: ink,
                      ),
                    ),
                  ),
                  TextButton(
                    onPressed: () => UserSwitcherSheet.show(context, state),
                    style: TextButton.styleFrom(
                      foregroundColor: ink,
                      padding: EdgeInsets.zero,
                    ),
                    child: Container(
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(40),
                        border: Border.all(color: const Color(0x5520211e)),
                      ),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 5,
                      ),
                      child: const Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text('Switch', style: strong),
                          SizedBox(width: 4),
                          Icon(Icons.swap_horiz, size: 16),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
              const Divider(height: 1, color: Color(0x6620211e)),
              TweenAnimationBuilder<double>(
                key: ValueKey((bill.id, person.id)),
                duration: MediaQuery.disableAnimationsOf(context)
                    ? Duration.zero
                    : const Duration(milliseconds: 680),
                tween: Tween(begin: 0, end: 1),
                builder: (context, t, child) {
                  final pop = Curves.easeOutBack.transform(
                    ((t - .2) / .65).clamp(0.0, 1.0),
                  );
                  return Column(
                    children: [
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 10),
                        child: Row(
                          children: [
                            Expanded(
                              flex: 6,
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(label.toUpperCase(), style: mono),
                                  FittedBox(
                                    fit: BoxFit.scaleDown,
                                    child: Text(
                                      money(result.valid ? net.abs() : net),
                                      style: strong.copyWith(
                                        fontSize: 37,
                                        height: 1.16,
                                        letterSpacing: -1.7,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 6),
                            Expanded(
                              flex: 4,
                              child: Transform.rotate(
                                angle: -.095,
                                child: Transform.scale(
                                  scale: 1.35 - .35 * pop,
                                  child: Opacity(
                                    opacity: pop.clamp(0.0, 1.0),
                                    child: FittedBox(
                                      fit: BoxFit.scaleDown,
                                      child: Container(
                                        padding: const EdgeInsets.all(2),
                                        decoration: const ShapeDecoration(
                                          shape: StadiumBorder(
                                            side: BorderSide(color: ink),
                                          ),
                                        ),
                                        child: Container(
                                          decoration: const ShapeDecoration(
                                            shape: StadiumBorder(
                                              side: BorderSide(
                                                color: ink,
                                                width: 1.5,
                                              ),
                                            ),
                                          ),
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 9,
                                            vertical: 3,
                                          ),
                                          child: Text(
                                            '$pct% of the bill',
                                            style: mono.copyWith(fontSize: 12),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                      Padding(
                        padding: const EdgeInsets.only(bottom: 9),
                        child: Row(
                          children: [
                            stat(
                              'YOUR SHARE',
                              money(share),
                              CrossAxisAlignment.start,
                            ),
                            stat(
                              'YOU PAID',
                              money(person.paidAmount),
                              CrossAxisAlignment.center,
                            ),
                            stat(
                              'ITEMS',
                              '${items.length} of ${bill.items.length}',
                              CrossAxisAlignment.end,
                            ),
                          ],
                        ),
                      ),
                      LayoutBuilder(
                        builder: (_, bounds) => Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            for (int i = 0; i < bounds.maxWidth ~/ 8; i++)
                              const ColoredBox(
                                color: ink,
                                child: SizedBox(width: 4, height: 1),
                              ),
                          ],
                        ),
                      ),
                      Row(
                        children: [
                          Expanded(
                            child: Align(
                              alignment: Alignment.centerLeft,
                              child: ClipRect(
                                child: Align(
                                  alignment: Alignment.centerLeft,
                                  widthFactor: Curves.easeOut.transform(t),
                                  child: const CustomPaint(
                                    size: Size(90, 23),
                                    painter: Barcode(),
                                  ),
                                ),
                              ),
                            ),
                          ),
                          Expanded(
                            child: TextButton(
                              onPressed: view,
                              style: TextButton.styleFrom(
                                alignment: Alignment.centerRight,
                                padding: EdgeInsets.zero,
                                foregroundColor: ink,
                              ),
                              child: const Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Flexible(
                                    child: Text('View items', style: strong),
                                  ),
                                  SizedBox(width: 5),
                                  Icon(Icons.north_east, size: 16),
                                ],
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  );
                },
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _Stub extends CustomClipper<Path> {
  const _Stub();
  @override
  Path getClip(Size s) {
    final p = Path()
      ..addRRect(
        RRect.fromRectAndRadius(Offset.zero & s, const Radius.circular(20)),
      );
    final cuts = Path();
    for (final x in [0.0, s.width]) {
      cuts.addOval(
        Rect.fromCircle(center: Offset(x, s.height - 48), radius: 10),
      );
    }
    return Path.combine(PathOperation.difference, p, cuts);
  }

  @override
  bool shouldReclip(_Stub old) => false;
}
