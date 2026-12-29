import 'package:flutter/material.dart';
import '../receipt_art.dart';

class TubikBottomNav extends StatelessWidget {
  final int currentIndex;
  final ValueChanged<int> onTabSelected;
  final VoidCallback onAddAction;

  const TubikBottomNav({
    super.key,
    required this.currentIndex,
    required this.onTabSelected,
    required this.onAddAction,
  });

  @override
  Widget build(BuildContext context) {
    final landscape =
        MediaQuery.sizeOf(context).height < 480 &&
        MediaQuery.sizeOf(context).width > 480;
    if (landscape) {
      return Container(
        width: 56,
        margin: const EdgeInsets.symmetric(horizontal: 6, vertical: 5),
        decoration: BoxDecoration(
          color: ink,
          borderRadius: BorderRadius.circular(30),
        ),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.spaceEvenly,
          children: [
            for (final (index, title, icon) in [
              (0, 'Home', Icons.space_dashboard_outlined),
              (2, 'Bill', Icons.receipt_long_outlined),
              (-1, 'Quick actions', Icons.add_circle),
              (1, 'Flow', Icons.alt_route_rounded),
              (3, 'AI Lead', Icons.document_scanner_outlined),
            ])
              Flexible(
                child: IconButton(
                  tooltip: title,
                  onPressed: index == -1
                      ? onAddAction
                      : () => onTabSelected(index),
                  icon: Icon(
                    icon,
                    color: index == currentIndex || index == -1
                        ? const Color(0xffff9977)
                        : paper,
                  ),
                ),
              ),
          ],
        ),
      );
    }
    Widget destination(int index, String title, IconData icon) {
      final active = currentIndex == index;
      return Expanded(
        child: Semantics(
          selected: active,
          button: true,
          child: Tooltip(
            message: title,
            child: InkWell(
              borderRadius: BorderRadius.circular(26),
              onTap: () => onTabSelected(index),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 240),
                curve: Curves.easeOutCubic,
                padding: const EdgeInsets.symmetric(vertical: 8),
                decoration: BoxDecoration(
                  color: active ? const Color(0xff363733) : Colors.transparent,
                  borderRadius: BorderRadius.circular(26),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      icon,
                      size: 21,
                      color: active ? const Color(0xffff9876) : paper,
                    ),
                    const SizedBox(height: 3),
                    Text(
                      index == 3 ? 'Scan' : title,
                      style: TextStyle(
                        color: active ? Colors.white : const Color(0xffd8d5cc),
                        fontSize: 10,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 6, 14, 10),
      child: Material(
        color: ink,
        borderRadius: BorderRadius.circular(40),
        child: Padding(
          padding: const EdgeInsets.all(7),
          child: Row(
            children: [
              destination(0, 'Home', Icons.space_dashboard_outlined),
              destination(2, 'Bill', Icons.receipt_long_outlined),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 5),
                child: IconButton.filled(
                  tooltip: 'Quick actions',
                  onPressed: onAddAction,
                  style: IconButton.styleFrom(
                    backgroundColor: tomato,
                    foregroundColor: Colors.white,
                    minimumSize: const Size.square(50),
                  ),
                  icon: const Icon(Icons.add_rounded, size: 28),
                ),
              ),
              destination(1, 'Flow', Icons.alt_route_rounded),
              destination(3, 'AI Lead', Icons.document_scanner_outlined),
            ],
          ),
        ),
      ),
    );
  }
}
