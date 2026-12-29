import 'package:flutter/material.dart';
import '../../common/pastel_percent_stepper.dart';
import '../../receipt_art.dart';
import 'vision_dialog_models.dart';
import 'vision_person_gst_row.dart';

export 'vision_person_gst_row.dart';

/// Full Step 3 GST Percentage Split section card matching the reference UI
/// (Pastel GST Percentage Split UI.png).
class VisionGstSection extends StatefulWidget {
  final String symbol;
  final List<EditableDetectedItem> items;
  final List<DialogPerson> people;
  final bool applyTax;
  final ValueChanged<bool> onToggleTax;
  final double gstRupees;
  final ValueChanged<double> onChangedGstRupees;
  final Map<String, double> personGstShares;
  final ValueChanged<Map<String, double>> onChangedPersonGstShares;
  final StepperVariant variant;
  final String initialMode;
  final ValueChanged<String>? onMode;

  const VisionGstSection({
    super.key,
    this.symbol = '₹',
    required this.items,
    required this.people,
    required this.applyTax,
    required this.onToggleTax,
    required this.gstRupees,
    required this.onChangedGstRupees,
    required this.personGstShares,
    required this.onChangedPersonGstShares,
    this.initialMode = 'proportional',
    this.onMode,
    this.variant = StepperVariant.pastelViolet,
  });

  @override
  State<VisionGstSection> createState() => _VisionGstSectionState();
}

class _VisionGstSectionState extends State<VisionGstSection> {
  late String _selection = widget.initialMode;
  String get _mode => _selection;
  set _mode(String value) {
    _selection = value;
    widget.onMode?.call(value);
  } // 'proportional', 'equal', 'custom'

  void _splitProportional() {
    setState(() => _mode = 'proportional');
    final people = widget.people;
    if (people.isEmpty) return;

    final personTotals = <String, double>{};
    for (final p in people) {
      personTotals[p.id] = 0.0;
    }

    double totalSpend = 0.0;
    for (final item in widget.items) {
      final assigned = item.assignedParticipantIds;
      if (assigned.isNotEmpty) {
        final share = item.totalPaise / assigned.length;
        for (final pid in assigned) {
          if (personTotals.containsKey(pid)) {
            personTotals[pid] = personTotals[pid]! + share;
            totalSpend += share;
          }
        }
      }
    }

    final newShares = <String, double>{};
    double sum = 0.0;
    for (int i = 0; i < people.length; i++) {
      final pid = people[i].id;
      if (i == people.length - 1) {
        newShares[pid] = (100.0 - sum).clamp(0.0, 100.0);
      } else {
        final pct = totalSpend > 0
            ? ((personTotals[pid]! / totalSpend) * 100.0)
            : (100.0 / people.length);
        final rounded = double.parse(pct.toStringAsFixed(1));
        newShares[pid] = rounded;
        sum += rounded;
      }
    }
    widget.onChangedPersonGstShares(newShares);
  }

  void _splitEqual() {
    setState(() => _mode = 'equal');
    final count = widget.people.length;
    if (count == 0) return;
    final equalShare = double.parse((100.0 / count).toStringAsFixed(1));
    final newShares = <String, double>{};
    double sum = 0.0;
    for (int i = 0; i < count; i++) {
      final pid = widget.people[i].id;
      if (i == count - 1) {
        newShares[pid] = (100.0 - sum).clamp(0.0, 100.0);
      } else {
        newShares[pid] = equalShare;
        sum += equalShare;
      }
    }
    widget.onChangedPersonGstShares(newShares);
  }

  @override
  Widget build(BuildContext context) {
    final percent = widget.personGstShares.values.fold<double>(
      0,
      (sum, value) => sum + value,
    );
    final balanced = (percent - 100).abs() < .2;
    return Material(
      color: ink,
      borderRadius: BorderRadius.circular(18),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text(
                'GST & tax',
                style: TextStyle(fontWeight: FontWeight.w800),
              ),
              value: widget.applyTax,
              onChanged: widget.onToggleTax,
            ),
            if (widget.applyTax) ...[
              TextFormField(
                initialValue: widget.gstRupees.toStringAsFixed(2),
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: InputDecoration(
                  prefixText: '$widget.symbol ',
                  labelText: 'Tax amount',
                ),
                onChanged: (value) {
                  final amount = double.tryParse(value);
                  if (amount != null && amount.isFinite && amount >= 0) {
                    widget.onChangedGstRupees(amount);
                  }
                },
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  ChoiceChip(
                    label: const Text('By spend'),
                    selected: _mode == 'proportional',
                    onSelected: (_) => _splitProportional(),
                  ),
                  ChoiceChip(
                    label: const Text('Equal'),
                    selected: _mode == 'equal',
                    onSelected: (_) => _splitEqual(),
                  ),
                  ChoiceChip(
                    label: const Text('Custom %'),
                    selected: _mode == 'custom',
                    onSelected: (_) => setState(() => _mode = 'custom'),
                  ),
                ],
              ),
              if (widget.people.isEmpty)
                const Text('Add people to divide tax.'),
              for (final person in widget.people)
                Padding(
                  padding: const EdgeInsets.only(top: 10),
                  child: VisionPersonGstRow(
                    person: person,
                    percent: widget.personGstShares[person.id] ?? 0,
                    totalGstRupees: widget.gstRupees,
                    symbol: widget.symbol,
                    variant: widget.variant,
                    onChangedPercent: (value) {
                      setState(() => _mode = 'custom');
                      widget.onChangedPersonGstShares({
                        ...widget.personGstShares,
                        person.id: value,
                      });
                    },
                  ),
                ),
              const SizedBox(height: 10),
              Text(
                '${percent.toStringAsFixed(2)}% allocated',
                style: TextStyle(
                  color: balanced
                      ? const Color(0xffc2dfc8)
                      : const Color(0xffff9977),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
