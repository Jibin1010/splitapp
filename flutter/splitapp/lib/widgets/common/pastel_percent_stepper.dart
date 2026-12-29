import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

enum StepperVariant { darkEmerald, pastelViolet }

/// Precision Percentage Stepper optimized for smartphone touch targets.
/// Matches the reference UI from Edit.png and Pastel GST Percentage Split UI.
class PastelPercentStepper extends StatefulWidget {
  final double value;
  final ValueChanged<double> onChanged;
  final double min;
  final double max;
  final double step;
  final StepperVariant variant;
  final bool enabled;

  const PastelPercentStepper({
    super.key,
    required this.value,
    required this.onChanged,
    this.min = 0.0,
    this.max = 100.0,
    this.step = 1.0,
    this.variant = StepperVariant.pastelViolet,
    this.enabled = true,
  });

  @override
  State<PastelPercentStepper> createState() => _PastelPercentStepperState();
}

class _PastelPercentStepperState extends State<PastelPercentStepper> {
  late TextEditingController _controller;
  final FocusNode _focusNode = FocusNode();
  bool _isEditing = false;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: widget.value.toStringAsFixed(1));
    _focusNode.addListener(_onFocusChange);
  }

  @override
  void didUpdateWidget(covariant PastelPercentStepper oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_isEditing && oldWidget.value != widget.value) {
      _controller.text = widget.value.toStringAsFixed(1);
    }
  }

  @override
  void dispose() {
    _focusNode.removeListener(_onFocusChange);
    _focusNode.dispose();
    _controller.dispose();
    super.dispose();
  }

  void _onFocusChange() {
    if (!_focusNode.hasFocus) {
      _commitText();
      setState(() => _isEditing = false);
    } else {
      setState(() => _isEditing = true);
      _controller.selection = TextSelection(
        baseOffset: 0,
        extentOffset: _controller.text.length,
      );
    }
  }

  void _commitText() {
    final parsed = double.tryParse(_controller.text);
    if (parsed != null) {
      final clamped = parsed.clamp(widget.min, widget.max);
      final rounded = double.parse(clamped.toStringAsFixed(1));
      widget.onChanged(rounded);
      _controller.text = rounded.toStringAsFixed(1);
    } else {
      _controller.text = widget.value.toStringAsFixed(1);
    }
  }

  void _increment([double? customStep]) {
    if (!widget.enabled) return;
    HapticFeedback.selectionClick();
    final stepSize = customStep ?? widget.step;
    final nextVal = (widget.value + stepSize).clamp(widget.min, widget.max);
    final rounded = double.parse(nextVal.toStringAsFixed(1));
    widget.onChanged(rounded);
    _controller.text = rounded.toStringAsFixed(1);
  }

  void _decrement([double? customStep]) {
    if (!widget.enabled) return;
    HapticFeedback.selectionClick();
    final stepSize = customStep ?? widget.step;
    final nextVal = (widget.value - stepSize).clamp(widget.min, widget.max);
    final rounded = double.parse(nextVal.toStringAsFixed(1));
    widget.onChanged(rounded);
    _controller.text = rounded.toStringAsFixed(1);
  }

  @override
  Widget build(BuildContext context) {
    final isDark = widget.variant == StepperVariant.darkEmerald;

    // Outer capsule styling
    final capsuleBg = isDark ? const Color(0xFF0C1515) : Colors.white;
    final capsuleBorder = isDark ? const Color(0xFF00E599) : const Color(0xFFC7D2FE);
    final glowColor = isDark
        ? const Color(0xFF00E599).withValues(alpha: 0.35)
        : const Color(0xFF8B5CF6).withValues(alpha: 0.18);

    // Left squircle badge styling
    final badgeBg = isDark ? const Color(0xFF07211A) : const Color(0xFFF0EDFD);
    final badgeBorder = isDark ? const Color(0xFF00E599).withValues(alpha: 0.4) : const Color(0xFFDDD6FE);
    final badgeText = isDark ? const Color(0xFF00E599) : const Color(0xFF5C3DF5);

    // Number display styling
    final numberColor = isDark ? Colors.white : const Color(0xFF0F172A);
    final percentSuffixColor = isDark ? const Color(0xFF6EE7B7) : const Color(0xFF8E9AA8);

    // Stepper buttons styling
    final btnBg = isDark ? const Color(0xFF0D2820) : const Color(0xFFF0EDFD);
    final btnIcon = isDark ? const Color(0xFF00E599) : const Color(0xFF3E279A);

    return Opacity(
      opacity: widget.enabled ? 1.0 : 0.5,
      child: Container(
        height: 44,
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 3),
        decoration: BoxDecoration(
          color: capsuleBg,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: capsuleBorder, width: 1.5),
          boxShadow: [
            BoxShadow(
              color: glowColor,
              blurRadius: isDark ? 10 : 8,
              offset: isDark ? Offset.zero : const Offset(0, 2),
            ),
          ],
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            // 1. Left Squircle Badge with % Glyph
            Container(
              width: 32,
              height: 34,
              decoration: BoxDecoration(
                color: badgeBg,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: badgeBorder, width: 1),
              ),
              alignment: Alignment.center,
              child: Text(
                '%',
                style: TextStyle(
                  color: badgeText,
                  fontSize: 15,
                  fontWeight: FontWeight.w900,
                  height: 1,
                ),
              ),
            ),
            const SizedBox(width: 4),

            // 2. Center Editable Numeric Input
            Container(
              constraints: const BoxConstraints(minWidth: 46, maxWidth: 58),
              alignment: Alignment.center,
              child: Row(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Flexible(
                    child: TextField(
                      controller: _controller,
                      focusNode: _focusNode,
                      enabled: widget.enabled,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: numberColor,
                        fontSize: 14.5,
                        fontWeight: FontWeight.w900,
                        fontFamily: 'monospace',
                      ),
                      decoration: const InputDecoration(
                        isDense: true,
                        contentPadding: EdgeInsets.zero,
                        border: InputBorder.none,
                      ),
                      onSubmitted: (_) => _commitText(),
                    ),
                  ),
                  Text(
                    '%',
                    style: TextStyle(
                      color: percentSuffixColor,
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 2),

            // 3. Right Stacked Stepper Buttons
            Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                // Increment Button (Up)
                GestureDetector(
                  onTap: () => _increment(1.0),
                  onLongPress: () => _increment(0.1),
                  child: Container(
                    width: 24,
                    height: 16,
                    decoration: BoxDecoration(
                      color: btnBg,
                      borderRadius: BorderRadius.circular(4),
                    ),
                    alignment: Alignment.center,
                    child: Icon(
                      Icons.keyboard_arrow_up_rounded,
                      size: 16,
                      color: btnIcon,
                    ),
                  ),
                ),
                const SizedBox(height: 2),
                // Decrement Button (Down)
                GestureDetector(
                  onTap: () => _decrement(1.0),
                  onLongPress: () => _decrement(0.1),
                  child: Container(
                    width: 24,
                    height: 16,
                    decoration: BoxDecoration(
                      color: btnBg,
                      borderRadius: BorderRadius.circular(4),
                    ),
                    alignment: Alignment.center,
                    child: Icon(
                      Icons.keyboard_arrow_down_rounded,
                      size: 16,
                      color: btnIcon,
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
