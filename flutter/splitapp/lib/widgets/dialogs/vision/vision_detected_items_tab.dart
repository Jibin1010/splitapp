import 'package:flutter/material.dart';
import 'dart:math' as math;
import '../../../core/calculations.dart';
import '../../../core/money.dart';
import '../../receipt_art.dart';
import '../../ledger_sheet.dart';
import 'assignment_grid.dart';
import 'vision_text_tabs.dart';
import '../../../core/id.dart';
import '../../../models/split_types.dart';
import '../../../models/vision_types.dart';
import '../../../state/bill_state.dart';
import 'vision_dialog_models.dart';
import 'vision_gst_section.dart';
import 'vision_heads_tails.dart';

import 'vision_people_section.dart';

class VisionDetectedItemsTab extends StatefulWidget {
  final BillState state;
  final VisionApiResponse result;
  final List<DetectedBillItem> initialDetectedItems;
  final VoidCallback onImportDone;
  final VoidCallback? onRescan;

  const VisionDetectedItemsTab({
    super.key,
    required this.state,
    required this.result,
    required this.initialDetectedItems,
    required this.onImportDone,
    this.onRescan,
  });

  @override
  State<VisionDetectedItemsTab> createState() => _VisionDetectedItemsTabState();
}

class _VisionDetectedItemsTabState extends State<VisionDetectedItemsTab> {
  late List<DialogPerson> _people;
  late List<EditableDetectedItem> _items;
  late bool _applyTax;
  late double _gstRupees;
  Map<String, double> _personGstShares = {};
  List<String> _headPersonIds = [];
  Map<String, double> _headPaidAmounts = {};
  Map<String, String> _tailHeadPreferences = {};
  bool _replaceItems = false;
  @override
  void initState() {
    super.initState();
    _initData();
  }

  void _initData() {
    // 1. People
    final billPeople = widget.state.bill.people;

    _people = billPeople
        .map((p) => DialogPerson(id: p.id, name: p.name, photo: p.photo))
        .toList();

    final allPersonIds = _people.map((p) => p.id).toList();

    // 2. Items
    _items = widget.initialDetectedItems.map((item) {
      return EditableDetectedItem(
        id: newId('item'),
        name: item.name,
        quantity: item.quantity,
        unitPricePaise: item.unitPricePaise,
        totalPaise: item.unitPricePaise * item.quantity,
        assignedParticipantIds: List.from(allPersonIds),
      );
    }).toList();

    // 3. Tax / GST
    final taxPaise =
        widget.result.taxPaise ??
        ((widget.result.cgstPaise ?? 0) + (widget.result.sgstPaise ?? 0));
    _applyTax = taxPaise > 0;
    _gstRupees = taxPaise > 0 ? (taxPaise / 100.0) : 0.0;

    _recalcGstShares();

    // 4. Heads & Tails
    if (_people.isNotEmpty) {
      final firstId = _people.first.id;
      _headPersonIds = [firstId];
      final totalBill = _calcTotalBillRupees();
      _headPaidAmounts = {firstId: totalBill};
    }
  }

  double _calcTotalBillRupees() {
    final subtotal = _items.fold<int>(0, (s, i) => s + i.totalPaise) / 100.0;
    return subtotal + (_applyTax ? _gstRupees : 0.0);
  }

  void _recalcGstShares() {
    if (_people.isEmpty) return;
    if (mode == 'custom') {
      _personGstShares = {for (final id in ids) id: _personGstShares[id] ?? 0};
      return;
    }
    final weights = {for (final id in ids) id: 0};
    for (final item in _items) {
      final parts = distributeEvenly(
        item.totalPaise,
        item.assignedParticipantIds.length,
      );
      for (final (i, id) in item.assignedParticipantIds.indexed) {
        weights[id] = (weights[id] ?? 0) + parts[i];
      }
    }
    final bp = mode == 'proportional' && weights.values.any((v) => v > 0)
        ? allocateProportionally(10000, weights.values.toList())
        : distributeEvenly(10000, _people.length);
    _personGstShares = {for (final (i, id) in ids.indexed) id: bp[i] / 100};
  }

  ({List<ProductItem> items, List<Person> people, List<Adjustment> adjustments})
  draft() {
    final productItems = _items.map((item) {
      final assigned = item.assignedParticipantIds.isEmpty
          ? _people.map((p) => p.id).toList()
          : item.assignedParticipantIds;

      return ProductItem(
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.unitPricePaise,
        allocation: Allocation.equal(assigned),
      );
    }).toList();

    final people = _people.map((p) {
      final paidPaise = paid(p.id);
      final existing = widget.state.bill.people
          .where((old) => old.id == p.id)
          .firstOrNull;
      return Person(
        id: p.id,
        name: p.name,
        photo: p.photo,
        phone: existing?.phone,
        isPhoneVerified: existing?.isPhoneVerified ?? false,
        paidAmount: paidPaise,
      );
    }).toList();

    final adjustments = <Adjustment>[];
    if (_applyTax && _gstRupees > 0) {
      adjustments.add(
        Adjustment(
          id: newId('adj'),
          label: 'GST / Tax',
          kind: AdjustmentKind.tax,
          method: AdjustmentMethod.fixed,
          value: (_gstRupees * 100).round().toDouble(),
          shares: mode == 'proportional' ? null : _personGstShares,
        ),
      );
    }

    return (items: productItems, people: people, adjustments: adjustments);
  }

  void _onImport() {
    final d = draft();
    final payments = {
      for (final p in widget.state.bill.people)
        p.id: _replaceItems ? 0 : p.paidAmount,
    };
    for (final person in d.people) {
      payments[person.id] = (payments[person.id] ?? 0) + person.paidAmount;
    }
    widget.state.importAnalysisResult(
      items: d.items,
      people: d.people,
      adjustments: d.adjustments,
      headPayers: payments,
      headTailPreferences: {
        if (!_replaceItems) ...?widget.state.bill.headTailPreferences,
        ..._tailHeadPreferences,
      },
      billName: widget.result.vendor,
      date: widget.result.date,
      invoiceNumber: widget.result.invoiceNumber,
      replaceExistingItems: _replaceItems,
      replaceExistingPeople: _replaceItems,
    );
    widget.onImportDone();
  }

  final List<List<EditableDetectedItem>> history = [];
  bool reviewing = false;
  String mode = 'proportional';
  String money(int n) => formatMoney(
    n,
    widget.state.bill.currency,
  ).replaceFirst(RegExp(r'\.00$'), '');
  List<String> get ids => _people.map((p) => p.id).toList();
  int get total => (_calcTotalBillRupees() * 100).round();
  int get tax => _applyTax ? (_gstRupees * 100).round() : 0;
  int paid(String id) => _headPersonIds.contains(id)
      ? ((_headPaidAmounts[id] ?? 0) * 100).round()
      : 0;
  void balance() {
    if (_headPersonIds.length == 1) {
      _headPaidAmounts = {_headPersonIds.first: total / 100};
    }
  }

  void change(List<EditableDetectedItem> next) {
    setState(() {
      if (history.length >= 30) history.removeAt(0);
      history.add(_items);
      _items = next;
      _recalcGstShares();
      balance();
    });
  }

  void toggle(int index, String id) {
    final t = _items[index];
    final group = t.assignedParticipantIds.toSet();
    if (!group.remove(id)) group.add(id);
    change(
      [..._items]
        ..[index] = t.copyWith(
          assignedParticipantIds: ids.where(group.contains).toList(),
        ),
    );
  }

  void updateGroup(List<DialogPerson> people) {
    final prev = ids;
    _people = people;
    final next = ids;
    history.clear();
    _items = [
      for (final t in _items)
        t.copyWith(
          assignedParticipantIds:
              prev.isEmpty || prev.every(t.assignedParticipantIds.contains)
              ? next
              : t.assignedParticipantIds.where(next.contains).toList(),
        ),
    ];
    _headPersonIds = _headPersonIds.where(next.contains).toList();
    if (_headPersonIds.isEmpty && next.isNotEmpty) {
      _headPersonIds = [next.first];
    }
    _headPaidAmounts.removeWhere((k, v) => !_headPersonIds.contains(k));
    _tailHeadPreferences.clear();
    balance();
    _recalcGstShares();
  }

  Future<void> sheet(
    String title,
    Widget Function(StateSetter update, BuildContext ctx) content, {
    bool guestCheck = false,
  }) async {
    await showModalBottomSheet<void>(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      backgroundColor: guestCheck ? VisionPeopleSection.paper : ink,
      clipBehavior: Clip.antiAlias,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(26)),
      ),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, rebuild) {
          void update(VoidCallback fn) {
            setState(fn);
            rebuild(() {});
          }

          return SafeArea(
            top: false,
            child: Padding(
              padding: EdgeInsets.only(
                bottom: MediaQuery.viewInsetsOf(ctx).bottom,
              ),
              child: SingleChildScrollView(
                padding: guestCheck
                    ? EdgeInsets.zero
                    : const EdgeInsets.all(14),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (!guestCheck)
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              title,
                              style: const TextStyle(
                                fontFamily: 'LedgerItalic',
                                color: paper,
                                fontSize: 23,
                              ),
                            ),
                          ),
                          TextButton(
                            onPressed: () => Navigator.pop(ctx),
                            child: const Text(
                              'Done',
                              style: TextStyle(color: paper),
                            ),
                          ),
                        ],
                      ),
                    content(update, ctx),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }

  void peopleSheet() {
    final previous = widget.state.previousParticipants();
    sheet(
      'Your group',
      (update, ctx) => VisionPeopleSection(
        people: _people,
        currentBillPeople: widget.state.bill.people,
        previousPeople: previous,
        onChangedPeople: (p) => update(() {
          updateGroup(p);
          if (p.isEmpty ||
              _items.any((t) => t.assignedParticipantIds.isEmpty)) {
            reviewing = false;
          }
        }),
      ),
      guestCheck: true,
    );
  }

  String get symbol => currencyMetaMap[widget.state.bill.currency]!.symbol;
  void taxSheet() => sheet(
    'Tax options',
    (update, ctx) => VisionGstSection(
      items: _items,
      people: _people,
      applyTax: _applyTax,
      gstRupees: _gstRupees,
      initialMode: mode,
      symbol: symbol,
      onMode: (v) => mode = v,
      onToggleTax: (v) => update(() {
        _applyTax = v;
        balance();
      }),
      onChangedGstRupees: (v) => update(() {
        _gstRupees = v;
        balance();
      }),
      personGstShares: _personGstShares,
      onChangedPersonGstShares: (v) => update(() => _personGstShares = v),
    ),
  );
  int _payerRevision = 0;
  void payerSheet() => sheet(
    'Payments',
    (update, ctx) => VisionHeadsTails(
      key: ValueKey(_payerRevision),
      symbol: symbol,
      onRebalance: () => update(() => _payerRevision++),
      people: _people,
      headPersonIds: _headPersonIds,
      headPaidAmounts: _headPaidAmounts,
      tailHeadPreferences: _tailHeadPreferences,
      totalBillRupees: total / 100,
      onChangedHeadPersonIds: (v) => update(() {
        _headPersonIds = v;
        _payerRevision++;
        _headPaidAmounts.removeWhere((k, v) => !_headPersonIds.contains(k));
        _tailHeadPreferences.clear();
        balance();
      }),
      onChangedHeadPaidAmounts: (v) => update(() => _headPaidAmounts = v),
      onChangedTailHeadPreferences: (v) =>
          update(() => _tailHeadPreferences = v),
    ),
  );
  void info() {
    final r = widget.result;
    sheet(
      'Receipt details',
      (update, ctx) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            [
              r.vendor,
              r.date,
              r.invoiceNumber,
              r.model,
              if (r.durationMs != null) '${r.durationMs} ms',
              if (r.fallbackUsed) 'Fallback model used',
            ].whereType<String>().join(' · '),
          ),
          const SizedBox(height: 14),
          VisionRawTextTab(rawText: r.rawText),
          const SizedBox(height: 16),
          VisionNotesTab(description: r.description),
          if (widget.onRescan != null)
            OutlinedButton(
              onPressed: () {
                Navigator.pop(ctx);
                widget.onRescan!();
              },
              child: const Text('Discard edits & rescan'),
            ),
        ],
      ),
    );
  }

  Future<void> edit(int index) async {
    final add = index < 0;
    final original = add ? null : _items[index];
    final name = TextEditingController(text: original?.name ?? '');
    final qty = TextEditingController(text: '${original?.quantity ?? 1}');
    final price = TextEditingController(
      text: add ? '' : amountToInputString(original!.unitPricePaise),
    );
    String? error;
    final value = await showDialog<EditableDetectedItem>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, refresh) => LedgerSheet(
          title: add ? 'Add item' : 'Edit item',
          category: 'RECEIPT',
          children: [
            for (final (controller, label, keyboard) in [
              (name, 'Item name', TextInputType.text),
              (qty, 'Quantity', TextInputType.number),
              (
                price,
                'Unit price',
                const TextInputType.numberWithOptions(decimal: true),
              ),
            ])
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 7),
                child: TextField(
                  controller: controller,
                  keyboardType: keyboard,
                  decoration: InputDecoration(labelText: label),
                ),
              ),
            if (error != null)
              Text(error!, style: const TextStyle(color: Colors.orangeAccent)),
            FilledButton(
              onPressed: () {
                final q = int.tryParse(qty.text), p = parseAmount(price.text);
                if (q == null ||
                    q < 1 ||
                    q > 1000000 ||
                    p == null ||
                    p < 0 ||
                    p > 1000000000 ||
                    name.text.trim().isEmpty) {
                  refresh(
                    () => error = 'Enter an item name, quantity and price.',
                  );
                  return;
                }
                Navigator.pop(
                  ctx,
                  EditableDetectedItem(
                    id: original?.id ?? newId('item'),
                    name: name.text.trim(),
                    quantity: q,
                    unitPricePaise: p,
                    totalPaise: p * q,
                    assignedParticipantIds:
                        original?.assignedParticipantIds ?? ids,
                  ),
                );
              },
              child: const Text('Save item'),
            ),
            if (!add)
              TextButton(
                onPressed: () {
                  change([..._items]..removeAt(index));
                  Navigator.pop(ctx);
                },
                child: const Text('Remove item'),
              ),
          ],
        ),
      ),
    );
    if (value != null && mounted) {
      change(add ? [..._items, value] : ([..._items]..[index] = value));
    }
  }

  Widget review() {
    final d = draft();
    final calc = calculateBill(
      widget.state.bill.copyWith(
        items: d.items,
        people: d.people,
        adjustments: d.adjustments,
      ),
    );
    final payerNames = _people
        .where((p) => _headPersonIds.contains(p.id))
        .map((p) => p.name)
        .join(', ');
    Widget option(String title, String value, VoidCallback tap) => ListTile(
      contentPadding: EdgeInsets.zero,
      textColor: navy,
      iconColor: cobalt,
      onTap: tap,
      title: Text(title),
      subtitle: Text(value, style: const TextStyle(color: cobalt)),
      trailing: const Icon(Icons.chevron_right),
    );
    return ListView(
      padding: const EdgeInsets.symmetric(horizontal: 18),
      children: [
        Container(
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(
            color: const Color(0xffff6843),
            borderRadius: BorderRadius.circular(20),
          ),
          child: Column(
            children: [
              const Text('RECEIPT TOTAL', style: typewriter),
              FittedBox(
                child: Text(
                  money(total),
                  style: const TextStyle(
                    fontSize: 36,
                    color: ink,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              Text(
                '${_items.length} items · ${_people.length} people',
                style: const TextStyle(color: ink),
              ),
            ],
          ),
        ),
        for (final p in _people)
          if (!_items.any((i) => i.assignedParticipantIds.contains(p.id)))
            Text(
              '${p.name} has no items. Go back to assign a dish, or leave them as a payer only.',
              style: const TextStyle(color: navy),
            ),
        if (widget.result.grandTotalPaise != null &&
            widget.result.grandTotalPaise != total)
          Text(
            'Scanned total: ${money(widget.result.grandTotalPaise!)}. Check prices and tax.',
            style: const TextStyle(color: Colors.deepOrange),
          ),
        for (final (i, p) in _people.indexed)
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: CircleAvatar(
              backgroundColor: palette[i % 5].$1,
              child: Text(
                p.name.characters.firstOrNull ?? '?',
                style: TextStyle(color: palette[i % 5].$2),
              ),
            ),
            title: Text(p.name, style: const TextStyle(color: navy)),
            subtitle: paid(p.id) > 0
                ? Text(
                    'Paid ${money(paid(p.id))}',
                    style: const TextStyle(color: cobalt),
                  )
                : null,
            trailing: Text(
              money(calc.people[p.id]?.share ?? 0),
              style: const TextStyle(color: navy, fontWeight: FontWeight.w800),
            ),
          ),
        option(
          'Tax & GST',
          '${money(tax)} · ${mode == 'proportional'
              ? 'By spend'
              : mode == 'equal'
              ? 'Equal'
              : 'Custom %'}',
          taxSheet,
        ),
        option('Who paid?', payerNames, payerSheet),
        if (widget.state.bill.items.isNotEmpty)
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            activeThumbColor: cobalt,
            title: const Text(
              'Replace existing items',
              style: TextStyle(color: navy),
            ),
            subtitle: Text(
              _replaceItems
                  ? 'Replaces items, people, tax and payments'
                  : 'Adds this receipt to your current bill',
              style: const TextStyle(color: navy),
            ),
            value: _replaceItems,
            onChanged: (v) => setState(() => _replaceItems = v),
          ),
        if (problem != null)
          Text(problem!, style: const TextStyle(color: Colors.red)),
        const SizedBox(height: 16),
      ],
    );
  }

  String? get problem {
    if (_items.any(
      (i) =>
          i.name.trim().isEmpty ||
          i.quantity < 1 ||
          i.quantity > 1000000 ||
          i.unitPricePaise < 0 ||
          i.unitPricePaise > 1000000000,
    )) {
      return 'Check item names, quantities and prices before importing.';
    }
    if (tax > 0 && total == tax && mode == 'proportional') {
      return 'No spending to divide tax by. Choose Equal or Custom %.';
    }
    if (_people.map((p) => normalizeName(p.name)).toSet().length !=
        _people.length) {
      return 'Duplicate names. Edit your group first.';
    }
    if (_applyTax &&
        mode == 'custom' &&
        (_personGstShares.values.fold<double>(0, (a, b) => a + b) - 100).abs() >
            .01) {
      return 'Tax percentages must total 100%.';
    }
    if (_headPersonIds.fold<int>(0, (n, id) => n + paid(id)) != total ||
        _headPersonIds.any((id) => paid(id) < 0)) {
      return 'Check who paid or use Auto-balance.';
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final left = _items.where((i) => i.assignedParticipantIds.isEmpty).length;
    final ready = _people.isNotEmpty && _items.isNotEmpty && left == 0;
    final compact = MediaQuery.sizeOf(context).height < 600;
    final style = FilledButton.styleFrom(
      backgroundColor: cobalt,
      foregroundColor: Colors.white,
      minimumSize: const Size(0, 46),
      padding: const EdgeInsets.symmetric(horizontal: 15),
    );
    void back() {
      if (reviewing) {
        setState(() => reviewing = false);
      } else {
        Navigator.maybePop(context);
      }
    }

    return PopScope(
      canPop: !reviewing,
      onPopInvokedWithResult: (popped, _) {
        if (!popped && reviewing) setState(() => reviewing = false);
      },
      child: Material(
        color: gridPaper,
        child: SafeArea(
          child: LayoutBuilder(
            builder: (context, bounds) {
              final height = math.max(
                bounds.hasBoundedHeight
                    ? bounds.maxHeight
                    : MediaQuery.sizeOf(context).height * .85,
                (compact ? 510.0 : 600.0) +
                    math.max(
                          0.0,
                          MediaQuery.textScalerOf(context).scale(14) - 14,
                        ) *
                        24,
              );
              return SingleChildScrollView(
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 820),
                    child: SizedBox(
                      height: height,
                      child: Column(
                        children: [
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 8),
                            child: Row(
                              children: [
                                IconButton(
                                  tooltip: reviewing
                                      ? 'Back to items'
                                      : 'Cancel scan',
                                  onPressed: back,
                                  icon: Icon(
                                    reviewing ? Icons.arrow_back : Icons.close,
                                    color: navy,
                                  ),
                                ),
                                Expanded(
                                  child: InkWell(
                                    onTap: info,
                                    child: Text(
                                      widget.result.vendor ?? 'Receipt details',
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        color: navy,
                                        fontSize: 16,
                                        fontWeight: FontWeight.w800,
                                      ),
                                    ),
                                  ),
                                ),
                                PopupMenuButton<String>(
                                  tooltip: 'Bill options',
                                  iconColor: navy,
                                  onSelected: (action) {
                                    switch (action) {
                                      case 'Receipt details':
                                        info();
                                      case 'People':
                                        peopleSheet();
                                      case 'Tax & GST':
                                        taxSheet();
                                      case 'Who paid?':
                                        payerSheet();
                                      case 'Undo last change':
                                        setState(() {
                                          _items = history.removeLast();
                                          _recalcGstShares();
                                          balance();
                                        });
                                    }
                                  },
                                  itemBuilder: (_) => [
                                    for (final title in [
                                      'Receipt details',
                                      'People',
                                      if (_people.isNotEmpty) ...[
                                        'Tax & GST',
                                        'Who paid?',
                                      ],
                                      if (!reviewing && history.isNotEmpty)
                                        'Undo last change',
                                    ])
                                      PopupMenuItem(
                                        value: title,
                                        child: Text(title),
                                      ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                          Padding(
                            padding: const EdgeInsets.fromLTRB(16, 6, 16, 10),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Text(
                                  reviewing
                                      ? 'Review split'
                                      : 'Split the table',
                                  style: const TextStyle(
                                    fontFamily: 'LedgerItalic',
                                    fontSize: 31,
                                    color: navy,
                                  ),
                                ),
                                if (!reviewing) ...[
                                  if (widget.result.model == 'apple-vision')
                                    const Text(
                                      'Read on iPhone. Check items and quantities.',
                                      style: TextStyle(
                                        fontSize: 12,
                                        color: navy,
                                      ),
                                    )
                                  else if (!compact)
                                    Text(
                                      _people.isEmpty
                                          ? 'Add people to start splitting.'
                                          : 'Tap boxes to share. Tap an item to edit.',
                                      style: const TextStyle(
                                        color: navy,
                                        fontSize: 13,
                                      ),
                                    ),
                                  const SizedBox(height: 10),
                                  Wrap(
                                    alignment: WrapAlignment.spaceBetween,
                                    spacing: 5,
                                    children: [
                                      FilledButton.icon(
                                        onPressed: peopleSheet,
                                        style: style.copyWith(
                                          backgroundColor:
                                              const WidgetStatePropertyAll(
                                                Colors.white,
                                              ),
                                          foregroundColor:
                                              const WidgetStatePropertyAll(
                                                navy,
                                              ),
                                        ),
                                        icon: const Icon(Icons.person_add_alt),
                                        label: const Text('People'),
                                      ),
                                      FilledButton(
                                        onPressed: _people.isEmpty
                                            ? null
                                            : () => change([
                                                for (final t in _items)
                                                  t.copyWith(
                                                    assignedParticipantIds: ids,
                                                  ),
                                              ]),
                                        style: style,
                                        child: const Text('Split all equally'),
                                      ),
                                    ],
                                  ),
                                ],
                              ],
                            ),
                          ),
                          if (reviewing)
                            Expanded(child: review())
                          else ...[
                            Expanded(
                              child: Padding(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 14,
                                ),
                                child: AssignmentGrid(
                                  people: _people,
                                  items: _items,
                                  toggle: toggle,
                                  edit: edit,
                                  manage: peopleSheet,
                                  money: money,
                                ),
                              ),
                            ),
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 14,
                              ),
                              child: Row(
                                children: [
                                  TextButton.icon(
                                    onPressed: () => edit(-1),
                                    style: TextButton.styleFrom(
                                      foregroundColor: navy,
                                    ),
                                    icon: const Icon(Icons.add),
                                    label: const Text('Add item'),
                                  ),
                                  Expanded(
                                    child: Text(
                                      left == 0
                                          ? '${_items.length} items'
                                          : '$left unassigned',
                                      textAlign: TextAlign.end,
                                      style: TextStyle(
                                        color: left == 0
                                            ? navy
                                            : Colors.red.shade800,
                                        fontSize: 12,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                          const Divider(height: 1, color: Color(0xffd3dae6)),
                          Padding(
                            padding: const EdgeInsets.all(16),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      FittedBox(
                                        child: Text(
                                          'INCL. ${money(tax)} TAX',
                                          style: typewriter.copyWith(
                                            color: navy,
                                            fontSize: 10,
                                          ),
                                        ),
                                      ),
                                      FittedBox(
                                        child: Text(
                                          money(total),
                                          style: const TextStyle(
                                            color: navy,
                                            fontWeight: FontWeight.w800,
                                            fontSize: 23,
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: FilledButton(
                                    style: style,
                                    onPressed: reviewing
                                        ? (problem == null ? _onImport : null)
                                        : ready
                                        ? () => setState(() => reviewing = true)
                                        : null,
                                    child: FittedBox(
                                      child: Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          Text(
                                            reviewing
                                                ? (_replaceItems
                                                      ? 'Replace items'
                                                      : 'Add to bill')
                                                : 'Review',
                                          ),
                                          const SizedBox(width: 8),
                                          const Icon(
                                            Icons.arrow_forward,
                                            size: 20,
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}
