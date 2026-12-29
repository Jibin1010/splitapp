import 'package:flutter/material.dart';
import '../../../core/money.dart';
import '../../receipt_art.dart';
import '../../../theme/app_theme.dart';
import '../../../state/bill_state.dart';
import '../../common/person_avatar.dart';

/// Settlement Table View
/// Pixel-perfect matching of Screenshot 2 (Single Head Payer) & Screenshot 3 (Multi Head Payers)
class SettlementAuditTable extends StatefulWidget {
  final BillState state;
  final VoidCallback? onOpenHeadPayers;

  const SettlementAuditTable({
    super.key,
    required this.state,
    this.onOpenHeadPayers,
  });

  @override
  State<SettlementAuditTable> createState() => _SettlementAuditTableState();
}

class _SettlementAuditTableState extends State<SettlementAuditTable> {
  final _marked = <(String, String, String, int)>{};
  @override
  Widget build(BuildContext context) {
    final bill = widget.state.bill;
    final result = widget.state.currentResult;
    final people = {for (final person in bill.people) person.id: person};
    final payers = bill.people.where((person) => person.paidAmount > 0);
    String money(int amount) => formatMoney(amount, bill.currency);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          'PAID UP FRONT',
          style: typewriter.copyWith(color: AppColors.textSecondary),
        ),
        const SizedBox(height: 10),
        if (payers.isEmpty) const Text('No payments recorded.'),
        for (final person in payers)
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: PersonAvatar(
              name: person.name,
              photo: person.photo,
              size: AvatarSize.sm,
            ),
            title: Text(person.name),
            subtitle: Text(
              'Share  ${money(result.people[person.id]?.share ?? 0)}',
            ),
            trailing: Text(
              money(person.paidAmount),
              style: const TextStyle(fontWeight: FontWeight.w800),
            ),
          ),
        OutlinedButton.icon(
          onPressed: widget.onOpenHeadPayers,
          icon: const Icon(Icons.edit_outlined, size: 16),
          label: const Text('Edit payers'),
        ),
        const Divider(height: 26),
        Text(
          'TRANSFERS  /  ${result.settlements.length}',
          style: typewriter.copyWith(color: AppColors.textSecondary),
        ),
        if (result.settlements.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 12),
            child: Text(
              result.valid
                  ? 'All settled.'
                  : 'Finish the bill to calculate transfers.',
            ),
          ),
        for (final transfer in result.settlements)
          Builder(
            builder: (context) {
              final id = (
                bill.id,
                transfer.fromPersonId,
                transfer.toPersonId,
                transfer.amount,
              );
              final done = _marked.contains(id);
              return CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                activeColor: AppColors.mintSage,
                checkColor: ink,
                value: done,
                title: Text(
                  '${people[transfer.fromPersonId]?.name} pays ${people[transfer.toPersonId]?.name}',
                  style: TextStyle(
                    decoration: done ? TextDecoration.lineThrough : null,
                  ),
                ),
                subtitle: Text(
                  money(transfer.amount),
                  style: const TextStyle(
                    color: AppColors.mintSage,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                onChanged: (checked) => setState(() {
                  if (checked == true) {
                    _marked.add(id);
                  } else {
                    _marked.remove(id);
                  }
                }),
              );
            },
          ),
        if (result.settlements.isNotEmpty)
          const Text(
            'Checkmarks are reminders for this view only.',
            style: TextStyle(fontSize: 12, color: AppColors.textSecondary),
          ),
      ],
    );
  }
}
