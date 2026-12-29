import 'package:flutter/material.dart';
import '../../core/id.dart';
import '../../core/calculations.dart';
import '../../core/money.dart';
import '../receipt_art.dart';
import '../../models/split_types.dart';
import '../../state/bill_state.dart';
import '../../theme/app_theme.dart';
import '../dialogs/allocation_dialog.dart';
import 'products/product_adjustments_section.dart';
import 'products/product_desktop_table.dart';
import 'products/product_mobile_card.dart';

export 'products/product_adjustments_section.dart';
export 'products/product_assigned_badge.dart';
export 'products/product_desktop_table.dart';
export 'products/product_mobile_card.dart';

class ProductsTable extends StatelessWidget {
  final BillState state;
  final VoidCallback onOpenVision;

  const ProductsTable({
    super.key,
    required this.state,
    required this.onOpenVision,
  });

  void _openAssignment(BuildContext context, ProductItem item) {
    showDialog(
      context: context,
      builder: (ctx) => AllocationDialog(
        item: item,
        bill: state.bill,
        onSave: (newAlloc) => state.setAllocation(item.id, newAlloc),
      ),
    );
  }

  void _confirmDelete(BuildContext context, ProductItem item) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          'Delete “${item.name.trim().isEmpty ? 'Untitled product' : item.name}”?',
        ),
        content: const Text(
          'This removes the product and its assignment. This cannot be undone.',
          style: TextStyle(fontSize: 13, color: AppColors.textSecondary),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.danger),
            onPressed: () {
              Navigator.of(ctx).pop();
              state.removeItem(item.id);
            },
            child: const Text('Delete product'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bill = state.bill;

    void add() {
      final item = ProductItem(
        id: newId('item'),
        name: '',
        quantity: 1,
        unitPrice: 0,
        allocation: Allocation.equal(const []),
      );
      state.setBill(bill.copyWith(items: [item, ...bill.items]));
    }

    final lookup = {for (final person in bill.people) person.id: person.name};
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: FilledButton.icon(
                onPressed: onOpenVision,
                style: FilledButton.styleFrom(
                  backgroundColor: ink,
                  foregroundColor: paper,
                ),
                icon: const Icon(Icons.document_scanner_outlined, size: 18),
                label: const Text('Scan bill'),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: FilledButton.icon(
                onPressed: add,
                style: FilledButton.styleFrom(
                  backgroundColor: const Color(0xfff7d7c6),
                  foregroundColor: const Color(0xff822f16),
                ),
                icon: const Icon(Icons.add, size: 20),
                label: const Text('Add item'),
              ),
            ),
          ],
        ),
        const SizedBox(height: 18),
        if (bill.items.isEmpty)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 22),
            child: Column(
              children: [
                CustomPaint(
                  size: Size(118, 84),
                  painter: BistroPrint(0, Color(0xff265c4c)),
                ),
                SizedBox(height: 12),
                Text(
                  'What did you share?',
                  style: TextStyle(
                    color: ink,
                    fontSize: 24,
                    fontFamily: 'LedgerItalic',
                  ),
                ),
                SizedBox(height: 4),
                Text(
                  'Scan a receipt or add your first item.',
                  style: TextStyle(color: Color(0xff625f59), fontSize: 13),
                ),
              ],
            ),
          )
        else if (MediaQuery.sizeOf(context).shortestSide >= 740)
          Material(
            color: AppColors.surface,
            child: ProductDesktopTable(
              state: state,
              onOpenAssignment: (item) => _openAssignment(context, item),
              onDelete: (item) => _confirmDelete(context, item),
            ),
          )
        else
          CustomPaint(
            painter: const ReceiptPaper(Color(0xfffffef9)),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
              child: Column(
                children: [
                  Row(
                    children: [
                      Text('ITEMS  /  ${bill.items.length}', style: typewriter),
                      const Spacer(),
                      const Text('AMOUNT', style: typewriter),
                    ],
                  ),
                  const SizedBox(height: 10),
                  for (final item in bill.items) ...[
                    const Divider(color: Color(0xffe1dcd0)),
                    Theme(
                      data: Theme.of(
                        context,
                      ).copyWith(dividerColor: Colors.transparent),
                      child: ExpansionTile(
                        key: ValueKey(item.id),
                        initiallyExpanded: item.name.isEmpty,
                        tilePadding: EdgeInsets.zero,
                        showTrailingIcon: false,
                        title: Row(
                          children: [
                            Container(
                              width: 31,
                              height: 31,
                              alignment: Alignment.center,
                              decoration: BoxDecoration(
                                color: paper,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: FittedBox(
                                child: Text(
                                  '${item.quantity}×',
                                  style: typewriter.copyWith(
                                    letterSpacing: 0,
                                    fontSize: 12,
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Text(
                                item.name.isEmpty ? 'New item' : item.name,
                                style: const TextStyle(
                                  color: ink,
                                  fontSize: 15,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: FittedBox(
                                fit: BoxFit.scaleDown,
                                alignment: Alignment.centerRight,
                                child: Text(
                                  formatMoney(
                                    item.quantity * item.unitPrice,
                                    bill.currency,
                                  ),
                                  style: const TextStyle(
                                    color: ink,
                                    fontWeight: FontWeight.w800,
                                    fontSize: 15,
                                  ),
                                ),
                              ),
                            ),
                            const SizedBox(width: 5),
                            const Icon(
                              Icons.edit_outlined,
                              size: 15,
                              color: Color(0xff8f8980),
                            ),
                          ],
                        ),
                        subtitle: Padding(
                          padding: const EdgeInsets.only(left: 41),
                          child: InkWell(
                            onTap: () => _openAssignment(context, item),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 6),
                              child: Text(
                                assignedIdsOf(item).isEmpty
                                    ? 'Assign people +'
                                    : assignedIdsOf(item)
                                          .map((id) => lookup[id])
                                          .whereType<String>()
                                          .join('  ·  '),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  color: Color(0xffae4224),
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                          ),
                        ),
                        children: [
                          ProductMobileCard(
                            item: item,
                            state: state,
                            onOpenAssignment: () =>
                                _openAssignment(context, item),
                            onDuplicate: () => state.duplicateItem(item.id),
                            onDelete: () => _confirmDelete(context, item),
                          ),
                        ],
                      ),
                    ),
                  ],
                  const SizedBox(height: 10),
                  const CustomPaint(size: Size(91, 14), painter: Barcode()),
                ],
              ),
            ),
          ),
        const SizedBox(height: 22),
        Container(
          decoration: BoxDecoration(
            color: AppColors.surface,
            borderRadius: BorderRadius.circular(22),
          ),
          padding: const EdgeInsets.all(16),
          child: ProductAdjustmentsSection(state: state),
        ),
      ],
    );
  }
}
