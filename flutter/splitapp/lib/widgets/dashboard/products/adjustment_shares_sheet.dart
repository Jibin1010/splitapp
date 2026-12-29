import 'package:flutter/material.dart';
import '../../../core/calculations.dart';
import '../../../core/money.dart';
import '../../../models/split_types.dart';
import '../../../state/bill_state.dart';
import '../../common/pastel_percent_stepper.dart';
import '../../common/person_avatar.dart';

/// Modal bottom sheet to allocate adjustment (tax, discount, service charge) shares
/// among participants using the precision PastelPercentStepper.
class AdjustmentSharesSheet extends StatefulWidget {
  final BillState state;
  final Adjustment adjustment;

  const AdjustmentSharesSheet({
    super.key,
    required this.state,
    required this.adjustment,
  });

  @override
  State<AdjustmentSharesSheet> createState() => _AdjustmentSharesSheetState();
}

class _AdjustmentSharesSheetState extends State<AdjustmentSharesSheet> {
  late Map<String, double> _shares;

  @override
  void initState() {
    super.initState();
    final people = widget.state.bill.people;
    if (widget.adjustment.shares != null &&
        widget.adjustment.shares!.isNotEmpty) {
      _shares = Map<String, double>.from(widget.adjustment.shares!);
    } else if (people.isNotEmpty) {
      final equalPct = double.parse((100.0 / people.length).toStringAsFixed(1));
      _shares = {};
      double sum = 0.0;
      for (int i = 0; i < people.length; i++) {
        final p = people[i];
        if (i == people.length - 1) {
          _shares[p.id] = (100.0 - sum).clamp(0.0, 100.0);
        } else {
          _shares[p.id] = equalPct;
          sum += equalPct;
        }
      }
    } else {
      _shares = {};
    }
  }

  void _splitEqual() {
    final people = widget.state.bill.people;
    if (people.isEmpty) return;
    final equalPct = double.parse((100.0 / people.length).toStringAsFixed(1));
    final next = <String, double>{};
    double sum = 0.0;
    for (int i = 0; i < people.length; i++) {
      final p = people[i];
      if (i == people.length - 1) {
        next[p.id] = (100.0 - sum).clamp(0.0, 100.0);
      } else {
        next[p.id] = equalPct;
        sum += equalPct;
      }
    }
    setState(() => _shares = next);
  }

  void _resetProportional() {
    widget.state.updateAdjustment(
      widget.adjustment.id,
      adjustment: widget.adjustment.copyWith(clearShares: true),
    );
    Navigator.of(context).pop();
  }

  void _save() {
    widget.state.updateAdjustment(
      widget.adjustment.id,
      adjustment: widget.adjustment.copyWith(shares: _shares),
    );
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final bill = widget.state.bill;
    final amount = adjustmentForBill(bill, widget.adjustment);
    final people = bill.people;
    final isDark = Theme.of(context).brightness == Brightness.dark;

    final totalPercent = _shares.values.fold<double>(
      0.0,
      (acc, val) => acc + val,
    );
    final isBalanced = (totalPercent - 100.0).abs() < 0.2;

    return Container(
      padding: EdgeInsets.only(
        top: 20,
        left: 20,
        right: 20,
        bottom: MediaQuery.of(context).padding.bottom + 20,
      ),
      decoration: BoxDecoration(
        color: isDark ? const Color(0xFF131924) : Colors.white,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
        border: Border.all(
          color: isDark ? const Color(0xFF263245) : const Color(0xFFE2E8F0),
        ),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Drag handle
          Center(
            child: Container(
              width: 36,
              height: 4,
              decoration: BoxDecoration(
                color: isDark
                    ? const Color(0xFF334155)
                    : const Color(0xFFCBD5E1),
                borderRadius: BorderRadius.circular(2),
              ),
            ),
          ),
          const SizedBox(height: 18),

          // Header
          Row(
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: const Color(0xFF6355F6).withValues(alpha: 0.15),
                  borderRadius: BorderRadius.circular(12),
                ),
                alignment: Alignment.center,
                child: const Icon(
                  Icons.pie_chart_rounded,
                  color: Color(0xFF818CF8),
                  size: 20,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '${widget.adjustment.label} Shares',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                        color: isDark ? Colors.white : const Color(0xFF0F172A),
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      'Total: ${formatMoney(amount, bill.currency)} · Custom participant percentage allocation',
                      style: TextStyle(
                        fontSize: 11.5,
                        color: isDark
                            ? const Color(0xFF94A3B8)
                            : const Color(0xFF64748B),
                      ),
                    ),
                  ],
                ),
              ),
              IconButton(
                onPressed: () => Navigator.of(context).pop(),
                icon: const Icon(Icons.close_rounded, size: 20),
                color: const Color(0xFF94A3B8),
              ),
            ],
          ),
          const SizedBox(height: 16),

          // Quick Action Buttons (Equal % & Reset Proportional)
          Row(
            children: [
              OutlinedButton.icon(
                onPressed: _splitEqual,
                icon: const Icon(Icons.balance_rounded, size: 14),
                label: const Text(
                  'Split Equal %',
                  style: TextStyle(fontSize: 11.5),
                ),
                style: OutlinedButton.styleFrom(
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(10),
                  ),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 8,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              OutlinedButton(
                onPressed: _resetProportional,
                style: OutlinedButton.styleFrom(
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(10),
                  ),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 8,
                  ),
                ),
                child: const Text(
                  'Reset Proportional',
                  style: TextStyle(fontSize: 11.5),
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),

          // Participant List with Steppers
          ConstrainedBox(
            constraints: const BoxConstraints(maxHeight: 280),
            child: ListView.separated(
              shrinkWrap: true,
              itemCount: people.length,
              separatorBuilder: (_, _) => const SizedBox(height: 8),
              itemBuilder: (ctx, idx) {
                final p = people[idx];
                final pct = _shares[p.id] ?? 0.0;
                final personRupees = (amount * pct) / 100.0;

                return Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 8,
                  ),
                  decoration: BoxDecoration(
                    color: isDark
                        ? const Color(0xFF0D1420)
                        : const Color(0xFFF8FAFC),
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(
                      color: isDark
                          ? const Color(0xFF222C3D)
                          : const Color(0xFFE2E8F0),
                    ),
                  ),
                  child: Row(
                    children: [
                      PersonAvatar(
                        name: p.name,
                        photo: p.photo,
                        size: AvatarSize.sm,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          p.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w700,
                            color: isDark
                                ? Colors.white
                                : const Color(0xFF0F172A),
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      PastelPercentStepper(
                        value: pct,
                        variant: isDark
                            ? StepperVariant.darkEmerald
                            : StepperVariant.pastelViolet,
                        onChanged: (newPct) {
                          setState(() {
                            _shares[p.id] = newPct;
                          });
                        },
                      ),
                      const SizedBox(width: 10),
                      SizedBox(
                        width: 65,
                        child: Text(
                          formatMoney(personRupees.round(), bill.currency),
                          textAlign: TextAlign.right,
                          style: const TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w900,
                            color: Color(0xFF34D399),
                            fontFamily: 'monospace',
                          ),
                        ),
                      ),
                    ],
                  ),
                );
              },
            ),
          ),
          const SizedBox(height: 16),

          // Balance Indicator & Save CTA
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Row(
                children: [
                  Icon(
                    isBalanced
                        ? Icons.check_circle_rounded
                        : Icons.info_outline_rounded,
                    size: 15,
                    color: isBalanced
                        ? const Color(0xFF10B981)
                        : const Color(0xFFEF4444),
                  ),
                  const SizedBox(width: 6),
                  Text(
                    '${totalPercent.toStringAsFixed(1)}% · ${isBalanced ? 'Balanced' : 'Unbalanced'}',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w800,
                      color: isBalanced
                          ? const Color(0xFF059669)
                          : const Color(0xFFDC2626),
                    ),
                  ),
                ],
              ),
              ElevatedButton(
                onPressed: _save,
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF6355F6),
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 20,
                    vertical: 10,
                  ),
                ),
                child: const Text(
                  'Save Shares',
                  style: TextStyle(fontWeight: FontWeight.w800),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
