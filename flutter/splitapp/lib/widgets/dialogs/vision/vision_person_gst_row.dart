import 'package:flutter/material.dart';
import '../../common/person_avatar.dart';
import '../../common/pastel_percent_stepper.dart';
import 'vision_dialog_models.dart';

/// Participant GST Allocation Card matching the Pastel GST Percentage Split UI specification.
class VisionPersonGstRow extends StatelessWidget {
  final String symbol;
  final DialogPerson person;
  final double percent;
  final double totalGstRupees;
  final ValueChanged<double> onChangedPercent;
  final StepperVariant variant;

  const VisionPersonGstRow({
    super.key,
    this.symbol = '₹',
    required this.person,
    required this.percent,
    required this.totalGstRupees,
    required this.onChangedPercent,
    this.variant = StepperVariant.pastelViolet,
  });

  @override
  Widget build(BuildContext context) {
    final personRupees = (totalGstRupees * percent) / 100.0;
    final isDark = variant == StepperVariant.darkEmerald;

    final cardBg = isDark ? const Color(0xFF141923) : Colors.white;
    final cardBorder = isDark
        ? const Color(0xFF263245)
        : const Color(0xFFDCE4EE);
    final dividerColor = isDark
        ? const Color(0xFF242E40)
        : const Color(0xFFE2E8F0);
    final nameColor = isDark ? Colors.white : const Color(0xFF0F172A);
    final shareColor = isDark
        ? const Color(0xFF34D399)
        : const Color(0xFF0F172A);
    final sublabelColor = isDark
        ? const Color(0xFF94A3B8)
        : const Color(0xFF64748B);

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: cardBg,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: cardBorder, width: 1.2),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: isDark ? 0.25 : 0.04),
            blurRadius: 8,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          // 1. Top Row: Avatar + Participant Name
          Row(
            children: [
              PersonAvatar(
                name: person.name,
                photo: person.photo,
                size: AvatarSize.sm,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  person.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: nameColor,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),

          // 2. Bottom Row: PastelPercentStepper + Divider + Rupee GST Share Readout
          Row(
            children: [
              // Stepper Capsule
              PastelPercentStepper(
                value: percent,
                onChanged: onChangedPercent,
                variant: variant,
              ),
              const SizedBox(width: 10),

              // Vertical subtle divider
              Container(height: 32, width: 1, color: dividerColor),
              const SizedBox(width: 10),

              // GST Share Readout
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      '$symbol${personRupees.toStringAsFixed(2)}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w900,
                        color: shareColor,
                        fontFamily: 'monospace',
                      ),
                    ),
                    const SizedBox(height: 1),
                    Text(
                      'GST Share',
                      style: TextStyle(
                        fontSize: 10.5,
                        fontWeight: FontWeight.w600,
                        color: sublabelColor,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
