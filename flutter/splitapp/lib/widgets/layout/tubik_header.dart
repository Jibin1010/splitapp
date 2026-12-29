import 'package:flutter/material.dart';
import '../../state/bill_state.dart';
import '../../services/cloud.dart';
import '../account_screen.dart';
import '../receipt_art.dart';
import '../welcome_screen.dart';

class TubikAppHeader extends StatelessWidget {
  final BillState state;
  final VoidCallback onOpenSettings;
  final VoidCallback onOpenHistory;
  final ValueChanged<bool> onProfileTool;

  const TubikAppHeader({
    super.key,
    required this.state,
    required this.onOpenSettings,
    required this.onOpenHistory,
    required this.onProfileTool,
  });

  @override
  Widget build(BuildContext context) {
    return IconTheme(
      data: const IconThemeData(color: ink, size: 22),
      child: Row(
        children: [
          Expanded(
            child: Align(
              alignment: Alignment.centerLeft,
              child: FittedBox(
                child: InkWell(
                  onTap: () => Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) => Cloud.instance.signedIn
                          ? CloudBills(state: state)
                          : AccountScreen(state: state),
                    ),
                  ),
                  child: const Tooltip(
                    message: 'My bills',
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        LedgerMark(),
                        SizedBox(width: 4),
                        Icon(Icons.keyboard_arrow_down, size: 17, color: ink),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
          IconButton(
            tooltip: 'History',
            icon: const Icon(Icons.history_rounded),
            onPressed: onOpenHistory,
          ),
          IconButton(
            tooltip: 'Settings',
            icon: const Icon(Icons.tune_rounded),
            onPressed: onOpenSettings,
          ),
          IconButton(
            tooltip: 'Account',
            onPressed: () => Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) =>
                    AccountScreen(state: state, onProfileTool: onProfileTool),
              ),
            ),
            icon: const CircleAvatar(
              radius: 17,
              backgroundColor: ink,
              child: Icon(Icons.person_outline_rounded, color: paper, size: 20),
            ),
          ),
        ],
      ),
    );
  }
}
