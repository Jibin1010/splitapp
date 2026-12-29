import 'package:flutter/material.dart';
import '../../../core/money.dart';
import '../../../state/bill_state.dart';
import '../../receipt_art.dart';
import '../../common/person_avatar.dart';

/// Head Payers Setup Bottom Sheet for Multi-Payer Reconciliation
class HeadPayersSetupSheet extends StatelessWidget {
  final BillState state;
  const HeadPayersSetupSheet({super.key, required this.state});
  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: state,
    builder: (context, child) {
      final bill = state.bill;
      final total = state.preview.billTotal;
      final paid = bill.people.fold<int>(
        0,
        (sum, person) => sum + person.paidAmount,
      );
      String money(int amount) => formatMoney(amount, bill.currency);
      return SafeArea(
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.all(18),
          children: [
            Row(
              children: [
                const Expanded(
                  child: Text(
                    'Who paid?',
                    style: TextStyle(
                      fontFamily: 'LedgerItalic',
                      fontSize: 28,
                      color: paper,
                    ),
                  ),
                ),
                CloseButton(onPressed: () => Navigator.pop(context)),
              ],
            ),
            Text(
              'Bill  ${money(total)}   /   Paid  ${money(paid)}',
              style: typewriter.copyWith(color: paper),
            ),
            const SizedBox(height: 6),
            Text(
              total == paid
                  ? 'Payments balanced'
                  : '${money((total - paid).abs())} ${total > paid ? 'remaining' : 'overpaid'}',
              style: const TextStyle(color: Color(0xffff9977)),
            ),
            const SizedBox(height: 14),
            if (bill.people.isEmpty)
              const Text('Add people to the bill first.')
            else ...[
              Wrap(
                spacing: 8,
                runSpacing: 6,
                children: [
                  FilledButton(
                    onPressed: state.splitEqualPaid,
                    child: const Text('Paid equally'),
                  ),
                  OutlinedButton(
                    onPressed: state.autoBalanceToFirstPerson,
                    child: const Text('Auto-balance'),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              for (final person in bill.people)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: PersonAvatar(
                    name: person.name,
                    photo: person.photo,
                    size: AvatarSize.sm,
                  ),
                  title: Text(person.name),
                  subtitle: Text(money(person.paidAmount)),
                  trailing: TextButton(
                    onPressed: () => state.setSingleHeadPayer(person.id),
                    child: const Text('Paid all'),
                  ),
                ),
            ],
          ],
        ),
      );
    },
  );
}
