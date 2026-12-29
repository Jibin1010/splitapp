import 'package:flutter/material.dart';
import '../../../core/calculations.dart';
import '../../../core/id.dart';
import '../../../core/money.dart';
import '../../../models/split_types.dart';
import '../../../state/bill_state.dart';
import '../../../theme/app_theme.dart';
import '../../common/smart_inputs.dart';
import 'adjustment_shares_sheet.dart';

class ProductAdjustmentsSection extends StatelessWidget {
  final BillState state;

  const ProductAdjustmentsSection({super.key, required this.state});

  @override
  Widget build(BuildContext context) {
    final bill = state.bill;
    final totals = billTotalsOf(bill);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            const Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Adjustments (optional)',
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: AppColors.textPrimary,
                    ),
                  ),
                  SizedBox(height: 2),
                  Text(
                    'Service charge, tax or discount — applied to the items subtotal and split proportionally.',
                    style: TextStyle(fontSize: 11, color: AppColors.textMuted),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 12),
            OutlinedButton.icon(
              onPressed: () {
                state.addAdjustment(
                  Adjustment(
                    id: newId('adj'),
                    label: 'Service charge',
                    kind: AdjustmentKind.serviceCharge,
                    method: AdjustmentMethod.percent,
                    value: 10,
                  ),
                );
              },
              icon: const Icon(Icons.add, size: 12),
              label: const Text(
                'Add adjustment',
                style: TextStyle(fontSize: 11),
              ),
              style: OutlinedButton.styleFrom(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
              ),
            ),
          ],
        ),
        if (bill.adjustments.isNotEmpty) ...[
          const SizedBox(height: 12),
          ListView.separated(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            itemCount: bill.adjustments.length,
            separatorBuilder: (ctx, i) => const SizedBox(height: 8),
            itemBuilder: (ctx, index) {
              final adj = bill.adjustments[index];
              final amt = adjustmentForBill(bill, adj);
              final isDiscount = amt < 0;

              final labelField = TextFormField(
                key: ValueKey(adj.id),
                initialValue: adj.label,
                style: const TextStyle(
                  fontSize: 12,
                  color: AppColors.textPrimary,
                ),
                decoration: const InputDecoration(
                  isDense: true,
                  contentPadding: EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 6,
                  ),
                ),
                onChanged: (val) => state.updateAdjustment(adj.id, label: val),
              );

              final kindDropdown = Container(
                height: 32,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                decoration: BoxDecoration(
                  color: AppColors.surface,
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(color: AppColors.border),
                ),
                child: DropdownButtonHideUnderline(
                  child: DropdownButton<AdjustmentKind>(
                    value: adj.kind,
                    isDense: true,
                    style: const TextStyle(
                      fontSize: 11,
                      color: AppColors.textPrimary,
                    ),
                    dropdownColor: AppColors.surfaceElevated,
                    items: AdjustmentKind.values.map((k) {
                      return DropdownMenuItem(value: k, child: Text(k.label));
                    }).toList(),
                    onChanged: (k) {
                      if (k != null) {
                        state.updateAdjustment(adj.id, kind: k);
                      }
                    },
                  ),
                ),
              );

              final methodDropdown = Container(
                height: 32,
                padding: const EdgeInsets.symmetric(horizontal: 8),
                decoration: BoxDecoration(
                  color: AppColors.surface,
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(color: AppColors.border),
                ),
                child: DropdownButtonHideUnderline(
                  child: DropdownButton<AdjustmentMethod>(
                    value: adj.method,
                    isDense: true,
                    style: const TextStyle(
                      fontSize: 11,
                      color: AppColors.textPrimary,
                    ),
                    dropdownColor: AppColors.surfaceElevated,
                    items: AdjustmentMethod.values.map((m) {
                      return DropdownMenuItem(value: m, child: Text(m.label));
                    }).toList(),
                    onChanged: (m) {
                      if (m != null) {
                        state.updateAdjustment(
                          adj.id,
                          method: m,
                          value: m == AdjustmentMethod.percent ? 10.0 : 0.0,
                        );
                      }
                    },
                  ),
                ),
              );

              final valueInput = adj.method == AdjustmentMethod.percent
                  ? FloatInputField(
                      width: 70,
                      value: adj.value,
                      min: 0,
                      max: 100,
                      suffix: '%',
                      onCommit: (val) =>
                          state.updateAdjustment(adj.id, value: val),
                    )
                  : MoneyInputField(
                      width: 80,
                      value: adj.value.round(),
                      onCommit: (val) =>
                          state.updateAdjustment(adj.id, value: val.toDouble()),
                    );

              final amountText = Text(
                formatMoney(amt, bill.currency),
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  fontFamily: 'monospace',
                  color: isDiscount ? AppColors.success : AppColors.textPrimary,
                ),
              );

              final sharesButton = IconButton(
                icon: Icon(
                  Icons.pie_chart_outline_rounded,
                  size: 16,
                  color: adj.shares != null && adj.shares!.isNotEmpty
                      ? const Color(0xFF6355F6)
                      : AppColors.textMuted,
                ),
                tooltip: 'Customize Participant Shares',
                onPressed: () {
                  showModalBottomSheet(
                    context: context,
                    isScrollControlled: true,
                    backgroundColor: Colors.transparent,
                    builder: (ctx) =>
                        AdjustmentSharesSheet(state: state, adjustment: adj),
                  );
                },
              );

              final deleteButton = IconButton(
                icon: const Icon(Icons.delete_outline_rounded, size: 16),
                color: AppColors.textMuted,
                hoverColor: AppColors.dangerSubtle,
                onPressed: () => state.removeAdjustment(adj.id),
              );

              return Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 8,
                ),
                decoration: BoxDecoration(
                  color: AppColors.surfaceElevated,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: AppColors.border),
                ),
                child: LayoutBuilder(
                  builder: (context, constraints) {
                    final isNarrow =
                        constraints.maxWidth < 760 ||
                        MediaQuery.textScalerOf(context).scale(12) > 14;

                    if (isNarrow) {
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          labelField,
                          Wrap(
                            alignment: WrapAlignment.end,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [amountText, sharesButton, deleteButton],
                          ),
                          const SizedBox(height: 6),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              kindDropdown,
                              methodDropdown,
                              valueInput,
                            ],
                          ),
                        ],
                      );
                    }

                    return Row(
                      children: [
                        Expanded(flex: 3, child: labelField),
                        const SizedBox(width: 8),
                        kindDropdown,
                        const SizedBox(width: 8),
                        methodDropdown,
                        const SizedBox(width: 8),
                        valueInput,
                        const SizedBox(width: 10),
                        SizedBox(width: 80, child: amountText),
                        sharesButton,
                        deleteButton,
                      ],
                    );
                  },
                ),
              );
            },
          ),
          const SizedBox(height: 8),
          Wrap(
            alignment: WrapAlignment.end,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              const Text(
                'Adjustments total: ',
                style: TextStyle(fontSize: 12, color: AppColors.textMuted),
              ),
              Text(
                formatMoney(totals.adjustmentsTotal, bill.currency),
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  fontFamily: 'monospace',
                  color: totals.adjustmentsTotal < 0
                      ? AppColors.success
                      : AppColors.textPrimary,
                ),
              ),
            ],
          ),
        ],
      ],
    );
  }
}
