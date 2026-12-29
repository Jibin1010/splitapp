import 'package:flutter/material.dart';
import 'receipt_art.dart';

class LedgerSheet extends StatelessWidget {
  final String title;
  final String category;
  final List<Widget> children;
  const LedgerSheet({
    super.key,
    required this.title,
    required this.category,
    required this.children,
  });
  @override
  Widget build(BuildContext context) {
    final compact =
        MediaQuery.sizeOf(context).width < 370 ||
        MediaQuery.viewInsetsOf(context).bottom > 0;
    return Dialog(
      insetPadding: EdgeInsets.symmetric(
        horizontal: compact ? 8 : 16,
        vertical: compact ? 8 : 22,
      ),
      backgroundColor: ink,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(26)),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 580),
        child: SingleChildScrollView(
          key: PageStorageKey(category),
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          padding: EdgeInsets.all(compact ? 14 : 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      category,
                      style: typewriter.copyWith(
                        color: const Color(0xffff9977),
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Close',
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close_rounded, color: paper),
                  ),
                ],
              ),
              Text(
                title,
                style: const TextStyle(
                  color: paper,
                  fontFamily: 'LedgerItalic',
                  fontSize: 30,
                  height: 1.14,
                  letterSpacing: -1,
                ),
              ),
              const SizedBox(height: 18),
              ...children,
            ],
          ),
        ),
      ),
    );
  }
}
