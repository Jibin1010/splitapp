import 'package:flutter/material.dart';
import '../../core/money.dart';
import '../../state/bill_state.dart';
import '../receipt_art.dart';
import 'ai_chat_components.dart';

export 'ai_chat_components.dart';

/// Tubik Style AI Operations Lead Screen & Chat Assistant
/// Derived directly from Screen 3 "AI OPERATIONS LEAD"
class AiOperationsLeadWidget extends StatefulWidget {
  final BillState state;
  final VoidCallback onScanBill;
  final VoidCallback onOpenHeadPayers;
  final VoidCallback onOpenBreakdown;

  const AiOperationsLeadWidget({
    super.key,
    required this.state,
    required this.onScanBill,
    required this.onOpenHeadPayers,
    required this.onOpenBreakdown,
  });

  @override
  State<AiOperationsLeadWidget> createState() => _AiOperationsLeadWidgetState();
}

class _AiOperationsLeadWidgetState extends State<AiOperationsLeadWidget> {
  final TextEditingController _promptController = TextEditingController();
  final List<Map<String, String>> _messages = [];

  final _scroll = ScrollController();

  @override
  void dispose() {
    _promptController.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _sendUserPrompt(String input) {
    final question = input.trim();
    if (question.isEmpty) return;
    final lower = question.toLowerCase();
    final bill = widget.state.bill;
    final preview = widget.state.preview;
    String money(int value) => formatMoney(value, bill.currency);
    String answer;
    if (lower.contains('scan') ||
        lower.contains('receipt') ||
        lower.contains('ocr')) {
      widget.onScanBill();
      return;
    }
    if (lower.contains('summary') || lower.contains('share bill')) {
      widget.onOpenBreakdown();
      return;
    }
    if (lower.contains('pay') ||
        lower.contains('balance') ||
        lower.contains('owe')) {
      widget.onOpenHeadPayers();
      return;
    }
    if (lower.contains('total')) {
      answer =
          'The bill is ${money(preview.billTotal)} for ${bill.items.length} items.';
    } else if (['split', 'share', 'cost'].any(lower.contains)) {
      answer = bill.people.isEmpty
          ? 'Add people in Bill to see their shares.'
          : bill.people
                .map(
                  (person) =>
                      '${person.name}   ${money(preview.people[person.id]?.share ?? 0)}',
                )
                .join('\n');
    } else {
      answer =
          'I can show the total, list shares, open payments or scan a receipt.';
    }
    setState(() {
      _messages.add({'role': 'user', 'text': question});
      _messages.add({'role': 'assistant', 'text': answer});
      _promptController.clear();
    });
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) _scroll.jumpTo(_scroll.position.maxScrollExtent);
    });
  }

  @override
  Widget build(BuildContext context) {
    final total = formatMoney(
      widget.state.preview.billTotal,
      widget.state.bill.currency,
    );
    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 0, 14, 6),
      child: Column(
        children: [
          Expanded(
            child: ListView(
              controller: _scroll,
              keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
              children: [
                Material(
                  color: ink,
                  borderRadius: BorderRadius.circular(24),
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          'RECEIPT   /   SCAN',
                          style: typewriter.copyWith(
                            color: const Color(0xffff9977),
                          ),
                        ),
                        const SizedBox(height: 18),
                        const Center(
                          child: CustomPaint(
                            size: Size(126, 90),
                            painter: BistroPrint(2, Color(0xffff9977)),
                          ),
                        ),
                        const Text(
                          'From photo to split',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            color: paper,
                            fontFamily: 'LedgerItalic',
                            fontSize: 27,
                          ),
                        ),
                        const SizedBox(height: 8),
                        const Text(
                          'Review the items and prices before adding them to your bill.',
                          textAlign: TextAlign.center,
                        ),
                        const SizedBox(height: 18),
                        FilledButton.icon(
                          onPressed: widget.onScanBill,
                          icon: const Icon(Icons.document_scanner_outlined),
                          label: const Text('Scan a receipt'),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 20),
                Text(
                  'Current bill   /   $total',
                  style: typewriter.copyWith(letterSpacing: .3, fontSize: 13),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    for (final label in ['Show shares', 'Payments', 'Summary'])
                      ActionChip(
                        label: Text(label),
                        onPressed: () => _sendUserPrompt(label),
                      ),
                    ActionChip(
                      label: const Text('Auto-balance'),
                      onPressed: widget.state.bill.people.isEmpty
                          ? null
                          : () {
                              widget.state.autoBalanceToFirstPerson();
                              widget.onOpenHeadPayers();
                            },
                    ),
                  ],
                ),
                for (final message in _messages)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: AiMessageItem(message: message),
                  ),
                const SizedBox(height: 14),
              ],
            ),
          ),
          TextField(
            controller: _promptController,
            onSubmitted: _sendUserPrompt,
            textInputAction: TextInputAction.send,
            decoration: InputDecoration(
              hintText: 'Ask about totals or shares',
              suffixIcon: IconButton(
                tooltip: 'Send',
                icon: const Icon(Icons.arrow_upward_rounded),
                onPressed: () => _sendUserPrompt(_promptController.text),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
