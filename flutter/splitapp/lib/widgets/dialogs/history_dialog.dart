import 'package:flutter/material.dart';
import '../../core/calculations.dart';
import '../../core/money.dart';
import '../../models/split_types.dart';
import '../../services/storage_service.dart';
import '../../state/bill_state.dart';
import '../ledger_sheet.dart';
import '../receipt_art.dart';
import '../account_screen.dart';

class HistoryDialog extends StatefulWidget {
  final StorageService storage;
  final BillState state;

  const HistoryDialog({super.key, required this.storage, required this.state});

  @override
  State<HistoryDialog> createState() => _HistoryDialogState();
}

class _HistoryDialogState extends State<HistoryDialog> {
  late List<HistoryEntry> _entries;

  @override
  void initState() {
    super.initState();
    _entries = widget.storage.loadHistory();
  }

  void _handleOpen(HistoryEntry entry) {
    widget.state.loadBill(entry.bill);
    Navigator.of(context).pop();
  }

  void _handleDelete(String id) async {
    final updated = await widget.storage.removeFromHistory(id);
    if (!mounted) return;
    setState(() {
      _entries = updated;
    });
  }

  String _formatDate(String iso) {
    try {
      final dt = DateTime.parse(iso).toLocal();
      return '${dt.day}/${dt.month}/${dt.year} ${dt.hour.toString().padLeft(2, '0')}:${dt.minute.toString().padLeft(2, '0')}';
    } catch (_) {
      return iso;
    }
  }

  @override
  Widget build(BuildContext context) {
    return LedgerSheet(
      title: 'Saved drafts',
      category: 'SPLITLEDGER  /  HISTORY',
      children: [
        if (_entries.isEmpty) ...[
          const Center(
            child: CustomPaint(
              size: Size(122, 90),
              painter: BistroPrint(0, paper),
            ),
          ),
          const SizedBox(height: 14),
          const Text(
            'Choose Save draft from the bill menu to keep a copy here.',
            textAlign: TextAlign.center,
          ),
        ],
        for (final entry in _entries)
          Padding(
            padding: const EdgeInsets.only(bottom: 14),
            child: Material(
              color: paper,
              borderRadius: BorderRadius.circular(18),
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                onTap: () => _handleOpen(entry),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 10, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              _formatDate(entry.savedAt),
                              style: typewriter,
                            ),
                          ),
                          IconButton(
                            tooltip: 'Delete draft',
                            color: ink,
                            icon: const Icon(Icons.delete_outline),
                            onPressed: () async {
                              if (await confirm(
                                    context,
                                    'Delete draft?',
                                    'This removes the saved copy from this device.',
                                    'Delete',
                                  ) &&
                                  mounted) {
                                _handleDelete(entry.id);
                              }
                            },
                          ),
                        ],
                      ),
                      Text(
                        entry.bill.name.trim().isEmpty
                            ? 'Shared bill'
                            : entry.bill.name,
                        style: const TextStyle(
                          color: ink,
                          fontFamily: 'LedgerItalic',
                          fontSize: 23,
                        ),
                      ),
                      Text(
                        '${entry.bill.items.length} items  /  ${entry.bill.people.length} people',
                        style: const TextStyle(color: ink),
                      ),
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              formatMoney(
                                billTotalsOf(entry.bill).billTotal,
                                entry.bill.currency,
                              ),
                              style: const TextStyle(
                                color: ink,
                                fontSize: 20,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ),
                          const Icon(Icons.arrow_forward_rounded, color: ink),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}
