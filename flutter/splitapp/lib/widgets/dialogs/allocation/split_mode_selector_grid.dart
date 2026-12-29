import 'package:flutter/material.dart';
import '../../../models/split_types.dart';
import '../../../theme/app_theme.dart';

class SplitModeSelectorGrid extends StatelessWidget {
  final SplitMode selectedMode;
  final ValueChanged<SplitMode> onSelectMode;

  const SplitModeSelectorGrid({
    super.key,
    required this.selectedMode,
    required this.onSelectMode,
  });

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, bounds) => Wrap(
        spacing: 8,
        runSpacing: 8,
        children: SplitMode.values.map((mode) {
          final isSelected = selectedMode == mode;
          return InkWell(
            onTap: () => onSelectMode(mode),
            borderRadius: BorderRadius.circular(8),
            child: Container(
              width: (bounds.maxWidth - 8) / 2,
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
              decoration: BoxDecoration(
                color: isSelected
                    ? AppColors.primarySubtle
                    : AppColors.surfaceElevated,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(
                  color: isSelected ? AppColors.primary : AppColors.border,
                  width: 1.5,
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text(
                    mode.label,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: isSelected
                          ? AppColors.primaryLight
                          : AppColors.textPrimary,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    mode.hint,

                    style: const TextStyle(
                      fontSize: 10,
                      color: AppColors.textMuted,
                    ),
                  ),
                ],
              ),
            ),
          );
        }).toList(),
      ),
    );
  }
}
