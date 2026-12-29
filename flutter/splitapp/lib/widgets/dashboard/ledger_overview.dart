import 'package:flutter/material.dart';
import '../../core/money.dart';
import '../../state/bill_state.dart';
import '../receipt_art.dart';
import '../receipt_rail.dart';
import 'dinner_ticket.dart';

class LedgerOverview extends StatelessWidget {
  final BillState state;
  final VoidCallback details;
  final VoidCallback scan, onPeople;
  const LedgerOverview({
    super.key,
    required this.state,
    required this.details,
    required this.scan,
    required this.onPeople,
  });

  @override
  Widget build(BuildContext context) {
    final bill = state.bill;
    final result = state.currentResult;
    final people = bill.people;
    String money(int amount) => formatMoney(amount, bill.currency);
    final entries = <Ticket>[];
    for (final person in people) {
      final row = result.people[person.id];
      final net = row?.net ?? 0;
      entries.add(
        Ticket(
          person.name,
          money(row?.share ?? 0),
          'BILL SHARE',
          [
            'Paid  ${money(person.paidAmount)}',
            'Share  ${money(row?.share ?? 0)}',
          ],
          entries.length + 1,
          balance: (
            label: net == 0
                ? 'BALANCED'
                : net < 0
                ? 'OWES'
                : 'GETS BACK',
            amount: money(net.abs()),
          ),
        ),
      );
    }
    final selected = people.indexWhere(
      (person) => person.id == state.activePerson?.id,
    );
    return LayoutBuilder(
      builder: (context, box) {
        final empty = entries.isEmpty;
        final railHeight = empty
            ? (box.maxHeight - 274).clamp(146.0, 340.0)
            : (box.maxHeight - 376).clamp(176.0, 296.0);
        TextStyle bold(double size) => TextStyle(
          fontSize: size,
          fontWeight: FontWeight.w800,
          letterSpacing: -.8,
          color: ink,
        );
        Widget summary(String title, String label, bool end) => Expanded(
          child: Column(
            crossAxisAlignment: end
                ? CrossAxisAlignment.end
                : CrossAxisAlignment.start,
            children: [
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  title,
                  style: end
                      ? bold(24)
                      : const TextStyle(
                          fontFamily: 'LedgerItalic',
                          fontSize: 24,
                          color: tomato,
                        ),
                ),
              ),
              const SizedBox(height: 3),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  label,
                  style: typewriter.copyWith(letterSpacing: .6),
                ),
              ),
            ],
          ),
        );
        Widget action(String title, VoidCallback tap, bool primary) => Expanded(
          child: FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: primary ? ink : const Color(0xffe9e3d9),
              foregroundColor: primary ? paper : ink,
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 10),
              minimumSize: const Size(0, 48),
            ),
            onPressed: tap,
            child: Text(
              title,
              textAlign: TextAlign.center,
              style: const TextStyle(fontWeight: FontWeight.w800),
            ),
          ),
        );
        return SingleChildScrollView(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 540),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: 18,
                  vertical: 8,
                ),
                child: Column(
                  children: [
                    Row(
                      children: [
                        summary(
                          bill.name.trim().isEmpty ? 'Shared bill' : bill.name,
                          '${bill.items.length} ${bill.items.length == 1 ? "ITEM" : "ITEMS"} · '
                          '${people.length} ${people.length == 1 ? "PERSON" : "PEOPLE"}',
                          false,
                        ),
                        const SizedBox(width: 10),
                        summary(money(result.billTotal), 'BILL TOTAL', true),
                      ],
                    ),
                    const SizedBox(height: 12),
                    SizedBox(
                      height: railHeight,
                      child: ReceiptRail(
                        onEmptyTap: onPeople,
                        key: ValueKey(bill.id),
                        home: true,
                        receipts: entries,
                        initial: selected < 0 ? 0 : selected,
                        onChanged: empty
                            ? null
                            : (i) => state.setActivePerson(people[i].id),
                      ),
                    ),
                    if (!empty) ...[
                      const SizedBox(height: 6),
                      DinnerTicket(state: state, result: result),
                    ] else ...[
                      FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          bill.items.isEmpty
                              ? 'Good food, fair shares.'
                              : 'Who shared this bill?',
                          style: const TextStyle(
                            fontFamily: 'LedgerItalic',
                            fontSize: 26,
                            letterSpacing: -.75,
                            color: ink,
                          ),
                        ),
                      ),
                      const SizedBox(height: 18),
                      FilledButton.icon(
                        onPressed: onPeople,
                        style: FilledButton.styleFrom(
                          backgroundColor: tomato,
                          foregroundColor: Colors.white,
                          minimumSize: const Size(double.infinity, 54),
                        ),
                        icon: const Icon(Icons.person_add_alt_1_rounded),
                        label: const Text(
                          'Add people',
                          style: TextStyle(
                            fontSize: 17,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                    ],
                    const SizedBox(height: 14),
                    Row(
                      children: [
                        action('Bill details', details, true),
                        const SizedBox(width: 10),
                        action('Scan bill', scan, false),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
