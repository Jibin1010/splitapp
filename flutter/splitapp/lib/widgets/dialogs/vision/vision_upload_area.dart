import 'dart:typed_data';
import 'package:flutter/material.dart';
import '../../receipt_art.dart';
import '../../../theme/app_theme.dart';

class VisionUploadArea extends StatelessWidget {
  final Uint8List? imageRawBytes;
  final String imageName;
  final VoidCallback? onPickImage;
  final VoidCallback? onClearImage;

  const VisionUploadArea({
    super.key,
    required this.imageRawBytes,
    required this.imageName,
    required this.onPickImage,
    required this.onClearImage,
  });

  @override
  Widget build(BuildContext context) {
    if (imageRawBytes == null) {
      return InkWell(
        onTap: onPickImage,
        borderRadius: BorderRadius.circular(10),
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.all(32),
          decoration: BoxDecoration(
            color: AppColors.surfaceElevated.withValues(alpha: 0.3),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(
              color: AppColors.border,
              style: BorderStyle.solid,
            ),
          ),
          child: const Column(
            children: [
              CustomPaint(
                size: Size(104, 76),
                painter: BistroPrint(2, Color(0xffff9977)),
              ),
              SizedBox(height: 8),
              Text(
                'Choose a receipt photo',
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: AppColors.textPrimary,
                ),
              ),
              SizedBox(height: 4),
              Text(
                'PNG, JPEG or WebP',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 11, color: AppColors.textMuted),
              ),
            ],
          ),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: AppColors.surfaceElevated,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: AppColors.border),
      ),
      child: Column(
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(10),
            child: SizedBox(
              height: 190,
              width: double.infinity,
              child: InteractiveViewer(
                key: ObjectKey(imageRawBytes),
                maxScale: 5,
                child: Image.memory(
                  imageRawBytes!,
                  fit: BoxFit.contain,
                  semanticLabel: 'Receipt preview',
                ),
              ),
            ),
          ),
          const SizedBox(height: 8),
          Text(
            imageName.isEmpty ? 'Receipt preview' : imageName,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(color: AppColors.textPrimary),
          ),
          Wrap(
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              OutlinedButton.icon(
                onPressed: onPickImage,
                icon: const Icon(Icons.swap_horiz_rounded),
                label: const Text('Change'),
              ),
              IconButton(
                tooltip: 'Remove receipt',
                onPressed: onClearImage,
                icon: const Icon(Icons.close_rounded),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
