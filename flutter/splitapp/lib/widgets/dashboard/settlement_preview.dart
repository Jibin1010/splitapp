import 'package:flutter/material.dart';
import '../../core/money.dart';
import '../receipt_art.dart';
import '../ledger_sheet.dart';
import '../../state/bill_state.dart';
import 'settlement/settlement_audit_table.dart';
import 'settlement/settlement_graph_view.dart';
import 'settlement/settlement_head_payers_sheet.dart';

export 'settlement/settlement_audit_table.dart';
export 'settlement/settlement_export_helper.dart';
export 'settlement/settlement_graph_view.dart';
export 'settlement/settlement_head_payers_sheet.dart';
export 'settlement/settlement_transfer_card.dart';

/// Settlement Preview Card matching Screenshots 1, 2, and 3
/// Styled in Deep Midnight Dark Tubik Aesthetics
class SettlementPreview extends StatefulWidget {
  final BillState state;

  const SettlementPreview({super.key, required this.state});

  @override
  State<SettlementPreview> createState() => _SettlementPreviewState();
}

class _SettlementPreviewState extends State<SettlementPreview> {
  bool _isGraphView = true;

  void _openHeadPayersSheet(BuildContext context) {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: const Color(0xff20211e),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      builder: (ctx) => HeadPayersSetupSheet(state: widget.state),
    );
  }

  void _showBillDetailsSheet(BuildContext context) {
    final bill = widget.state.bill;
    final result = widget.state.currentResult;
    showDialog(
      context: context,
      builder: (_) => LedgerSheet(
        category: 'BILL  /  DETAILS',
        title: bill.name.isEmpty ? 'Shared bill' : bill.name,
        children: [
          for (final item in bill.items)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(item.name),
              subtitle: Text(
                '${item.quantity} × ${formatMoney(item.unitPrice, bill.currency)}',
              ),
              trailing: Text(
                formatMoney(item.unitPrice * item.quantity, bill.currency),
              ),
            ),
          for (final adjustment in bill.adjustments)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(adjustment.label),
              subtitle: Text(
                formatMoney(
                  result.adjustmentAllocations[adjustment.id]?.values.fold<int>(
                        0,
                        (total, value) => total + value,
                      ) ??
                      0,
                  bill.currency,
                ),
              ),
            ),
          const Divider(height: 24),
          Text(
            'Total   ${formatMoney(result.billTotal, bill.currency)}',
            style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bill = widget.state.bill;
    final result = widget.state.currentResult;
    final paid = bill.people.fold<int>(
      0,
      (total, person) => total + person.paidAmount,
    );
    final difference = result.billTotal - paid;
    final payers = bill.people.where((person) => person.paidAmount > 0).length;
    final status = paid == 0
        ? 'Record who paid'
        : difference == 0
        ? 'Payments balanced'
        : '${formatMoney(difference.abs(), bill.currency)} ${difference > 0 ? 'remaining' : 'overpaid'}';
    return Material(
      color: ink,
      borderRadius: BorderRadius.circular(26),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              'FLOW   /   ${result.settlements.length} TRANSFERS',
              style: typewriter.copyWith(color: const Color(0xffff9977)),
            ),
            const SizedBox(height: 6),
            const Text(
              'Who pays whom',
              style: TextStyle(
                fontFamily: 'LedgerItalic',
                fontSize: 28,
                letterSpacing: -1,
                color: paper,
              ),
            ),
            const SizedBox(height: 16),
            SegmentedButton<bool>(
              showSelectedIcon: false,
              segments: const [
                ButtonSegment(value: true, label: Text('Graph')),
                ButtonSegment(value: false, label: Text('Table')),
              ],
              selected: {_isGraphView},
              onSelectionChanged: (selection) =>
                  setState(() => _isGraphView = selection.first),
            ),
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(
                status,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: paid > 0 && difference == 0
                      ? const Color(0xffc2dfc8)
                      : const Color(0xffff9977),
                ),
              ),
              subtitle: Text('$payers ${payers == 1 ? 'payer' : 'payers'}'),
              trailing: const Icon(Icons.edit_outlined, size: 18),
              onTap: () => _openHeadPayersSheet(context),
            ),
            if (_isGraphView)
              SettlementGraphView(state: widget.state)
            else
              SettlementAuditTable(
                state: widget.state,
                onOpenHeadPayers: () => _openHeadPayersSheet(context),
              ),
            const Divider(height: 28),
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Bill details'),
              subtitle: Text(
                formatMoney(result.billTotal, bill.currency),
                style: const TextStyle(
                  fontSize: 19,
                  fontWeight: FontWeight.w800,
                  color: paper,
                ),
              ),
              trailing: const Icon(Icons.arrow_forward_rounded),
              onTap: () => _showBillDetailsSheet(context),
            ),
          ],
        ),
      ),
    );
  }
}
