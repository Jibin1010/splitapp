import 'package:flutter/material.dart';
import '../../../theme/app_theme.dart';
import 'vision_dialog_models.dart';

class VisionModelSelector extends StatelessWidget {
  final String selectedModel;
  final ValueChanged<String> onSelectModel;

  const VisionModelSelector({
    super.key,
    required this.selectedModel,
    required this.onSelectModel,
  });

  @override
  Widget build(BuildContext context) {
    return ExpansionTile(
      tilePadding: EdgeInsets.zero,
      title: const Text(
        'Recognition model',
        style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
      ),
      subtitle: Text(
        availableVisionModels
                .where((model) => model.id == selectedModel)
                .firstOrNull
                ?.name ??
            selectedModel,
        style: const TextStyle(color: AppColors.primaryLight, fontSize: 12),
      ),
      children: [
        for (final model in availableVisionModels)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(model.name),
            subtitle: Text(model.badge),
            trailing: Icon(
              selectedModel == model.id
                  ? Icons.check_circle
                  : Icons.circle_outlined,
              color: AppColors.primaryLight,
            ),
            onTap: () => onSelectModel(model.id),
          ),
      ],
    );
  }
}

class VisionPromptSelector extends StatelessWidget {
  final String selectedPromptId;
  final ValueChanged<String> onSelectPromptId;

  const VisionPromptSelector({
    super.key,
    required this.selectedPromptId,
    required this.onSelectPromptId,
  });

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'EXTRACTION MODE',
          style: TextStyle(
            fontSize: 10,
            fontWeight: FontWeight.bold,
            letterSpacing: 0.5,
            color: AppColors.textMuted,
          ),
        ),
        const SizedBox(height: 6),
        Wrap(
          spacing: 8,
          children: presetVisionPrompts.map((p) {
            final isSelected = selectedPromptId == p.id;
            return InkWell(
              onTap: () => onSelectPromptId(p.id),
              borderRadius: BorderRadius.circular(6),
              child: Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 6,
                ),
                decoration: BoxDecoration(
                  color: isSelected
                      ? AppColors.primarySubtle
                      : AppColors.surfaceElevated,
                  borderRadius: BorderRadius.circular(6),
                  border: Border.all(
                    color: isSelected ? AppColors.primary : AppColors.border,
                    width: isSelected ? 1.5 : 1,
                  ),
                ),
                child: Text(
                  p.label,
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: isSelected
                        ? FontWeight.w600
                        : FontWeight.normal,
                    color: isSelected
                        ? AppColors.primaryLight
                        : AppColors.textSecondary,
                  ),
                ),
              ),
            );
          }).toList(),
        ),
      ],
    );
  }
}
