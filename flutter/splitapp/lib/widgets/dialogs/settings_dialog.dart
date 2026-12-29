import 'package:flutter/material.dart';
import '../../models/split_types.dart';
import '../../state/bill_state.dart';
import '../../theme/app_theme.dart';
import '../ledger_sheet.dart';
import '../receipt_art.dart';
import '../dashboard/integrations_card.dart';

class SettingsDialog extends StatelessWidget {
  final BillState state;

  const SettingsDialog({super.key, required this.state});

  void _confirmClearAll(BuildContext context) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Clear all local data?'),
        content: const Text(
          'The current draft, all saved history and preferences will be deleted from this device, and the workspace resets to the example bill.',
          style: TextStyle(fontSize: 13, color: AppColors.textSecondary),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.danger),
            onPressed: () async {
              Navigator.of(ctx).pop(); // pop confirm
              Navigator.of(context).pop(); // pop settings
              await state.resetAllData();
            },
            child: const Text('Clear everything'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: state,
      builder: (context, child) => LedgerSheet(
        title: 'Settings',
        category: 'SPLITLEDGER  /  PREFERENCES',
        children: [
          const ExpansionTile(
            title: Text('Integrations'),
            subtitle: Text('Restaurant demo'),
            tilePadding: EdgeInsets.zero,
            children: [IntegrationsCard()],
          ),
          const SizedBox(height: 12),
          const Text(
            'Bill currency',
            style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
          ),
          const SizedBox(height: 5),
          const Text(
            'Changes the currency for this bill and future splits. Amounts are not converted.',
          ),
          const SizedBox(height: 12),
          for (final code in CurrencyCode.values)
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: CircleAvatar(
                backgroundColor: state.bill.currency == code
                    ? paper
                    : AppColors.surfaceElevated,
                child: Text(
                  currencyMetaMap[code]!.symbol,
                  style: TextStyle(
                    color: state.bill.currency == code ? ink : paper,
                  ),
                ),
              ),
              title: Text(currencyMetaMap[code]!.label),
              trailing: state.bill.currency == code
                  ? const Icon(Icons.check_circle, color: AppColors.mintSage)
                  : null,
              onTap: () => state.setCurrency(code),
            ),
          const Divider(height: 30),
          const Text(
            'On this device',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 6),
          const Text(
            'Clearing local data removes this profile’s drafts, history and settings. Cloud bills stay in your account.',
          ),
          const SizedBox(height: 14),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(
              foregroundColor: AppColors.primaryLight,
            ),
            onPressed: () => _confirmClearAll(context),
            icon: const Icon(Icons.delete_outline),
            label: const Text('Clear local data'),
          ),
        ],
      ),
    );
  }
}
