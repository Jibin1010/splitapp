import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../core/calculations.dart';
import '../../core/money.dart';
import '../../models/split_types.dart';
import '../../state/bill_state.dart';
import '../receipt_art.dart';
import 'user_switcher_components.dart';

export 'user_switcher_components.dart';

const _cream = Color(0xfffffaf0);

class UserSwitcherSheet extends StatefulWidget {
  final BillState state;

  const UserSwitcherSheet({super.key, required this.state});

  static Future<void> show(BuildContext context, BillState state) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: _cream,
      clipBehavior: Clip.antiAlias,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      builder: (_) => UserSwitcherSheet(state: state),
    );
  }

  @override
  State<UserSwitcherSheet> createState() => _UserSwitcherSheetState();
}

class _UserSwitcherSheetState extends State<UserSwitcherSheet> {
  final _name = TextEditingController();
  bool _adding = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  void _toggleForm() {
    setState(() {
      _adding = !_adding;
      _name.clear();
      _error = null;
    });
  }

  void _add() {
    final name = _name.text.trim();
    if (name.isEmpty) {
      setState(() => _error = 'Enter a name.');
      return;
    }
    if (widget.state.bill.people.any(
      (p) => normalizeName(p.name) == normalizeName(name),
    )) {
      setState(() => _error = 'This person is already on the bill.');
      return;
    }
    widget.state.addPerson(name, switchTo: true);
    _toggleForm();
  }

  @override
  Widget build(BuildContext context) => Theme(
    data: accountTheme,
    child: Material(
      color: _cream,
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
          padding: EdgeInsets.fromLTRB(
            18,
            10,
            18,
            MediaQuery.viewInsetsOf(context).bottom + 16,
          ),
          child: ListenableBuilder(
            listenable: widget.state,
            builder: (_, _) => _body(),
          ),
        ),
      ),
    ),
  );

  Widget _body() {
    final state = widget.state;
    final count = state.bill.people.length;
    final active = state.activePerson;
    final currency = state.bill.currency;
    final preview = state.preview;
    const summary = TextStyle(
      fontSize: 12,
      fontWeight: FontWeight.w600,
      color: Color(0xff544f44),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Center(
          child: Container(
            width: 36,
            height: 4,
            decoration: BoxDecoration(
              color: const Color(0xffd3ccbf),
              borderRadius: BorderRadius.circular(6),
            ),
          ),
        ),
        const SizedBox(height: 18),
        Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'VIEW AS  /  $count ${count == 1 ? 'PERSON' : 'PEOPLE'}',
                    style: typewriter.copyWith(
                      color: const Color(0xff973a20),
                      fontSize: 10,
                      letterSpacing: 1.6,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    _adding ? 'Add a person' : 'Pick your ticket',
                    style: const TextStyle(
                      fontFamily: 'LedgerItalic',
                      fontSize: 31,
                      fontWeight: FontWeight.w600,
                      height: 1.12,
                      letterSpacing: -1,
                      color: ink,
                    ),
                  ),
                ],
              ),
            ),
            IconButton(
              tooltip: 'Close',
              onPressed: () => Navigator.pop(context),
              icon: const CircleAvatar(
                radius: 17,
                backgroundColor: Color(0xffeee9df),
                child: Icon(Icons.close_rounded, color: ink, size: 18),
              ),
            ),
          ],
        ),
        const SizedBox(height: 22),
        if (_adding)
          UserSwitcherAddForm(
            controller: _name,
            errorText: _error,
            onCancel: _toggleForm,
            onSubmit: _add,
          )
        else ...[
          if (active == null)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 20),
              child: Text(
                'Add the first person to this bill.',
                textAlign: TextAlign.center,
              ),
            )
          else ...[
            _TicketRail(state: state, preview: preview),
            const SizedBox(height: 18),
            Semantics(
              liveRegion: true,
              child: Wrap(
                alignment: WrapAlignment.center,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 6,
                runSpacing: 5,
                children: [
                  Text(
                    active.name,
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w900,
                      color: ink,
                    ),
                  ),
                  if (active.paidAmount > 0)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 7,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: const Color(0xffffdc85),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: const Text(
                        'Payer',
                        style: TextStyle(
                          color: Color(0xff543304),
                          fontSize: 11,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                  Text(
                    'Share ${formatMoney(preview.people[active.id]?.share ?? 0, currency)}',
                    style: summary,
                  ),
                  if (active.paidAmount > 0)
                    Text(
                      '· Paid ${formatMoney(active.paidAmount, currency)}',
                      style: summary,
                    ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 18),
          FilledButton.icon(
            style: FilledButton.styleFrom(
              backgroundColor: ink,
              foregroundColor: Colors.white,
              minimumSize: const Size(44, 50),
            ),
            onPressed: _toggleForm,
            icon: const Icon(Icons.person_add_alt_1_outlined, size: 20),
            label: const Text('Add a person'),
          ),
        ],
      ],
    );
  }
}

class _TicketRail extends StatefulWidget {
  const _TicketRail({required this.state, required this.preview});
  final CalculationResult preview;
  final BillState state;
  @override
  State<_TicketRail> createState() => _TicketRailState();
}

class _TicketRailState extends State<_TicketRail> {
  ScrollController? _scroll;

  @override
  void dispose() {
    _scroll?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.state;
    final people = state.bill.people;
    final active = state.activePersonId;
    final preview = widget.preview;
    final scale = math.max(
      1.0,
      MediaQuery.textScalerOf(context).scale(16) / 16,
    );
    final reduced = MediaQuery.disableAnimationsOf(context);
    return LayoutBuilder(
      builder: (context, box) {
        const gap = 8.0;
        final width = box.maxWidth;
        // Leave a glimpse of the next ticket whenever more guests can be swiped in.
        final minWidth = 88 * scale;
        final slots = math.max(
          1,
          math.min(3, ((width + gap) / (minWidth + gap)).floor()),
        );
        final scrolls = people.length > slots;
        final visible = scrolls ? slots - .32 : people.length.toDouble();
        final stride = math.min(
          (width + gap) / visible,
          math.min(width + gap, 148 * scale),
        );
        final railWidth = math.min(width, stride * people.length - gap);
        double offset(int i) =>
            (stride * (i + .5) - (railWidth + gap) / 2).clamp(
              0.0,
              math.max(0.0, stride * people.length - gap - railWidth),
            );
        final selected = people.indexWhere((p) => p.id == active);
        final controller = _scroll ??= ScrollController(
          initialScrollOffset: offset(selected),
          keepScrollOffset: false,
        );
        return Center(
          child: SizedBox(
            width: railWidth,
            height: 201 + 100 * (scale - 1),
            child: ListView.separated(
              controller: controller,
              scrollDirection: Axis.horizontal,
              itemCount: people.length,
              separatorBuilder: (_, _) => const SizedBox(width: gap),
              itemBuilder: (ctx, index) {
                final person = people[index];
                final res = preview.people[person.id];
                return SizedBox(
                  width: stride - gap,
                  child: UserSwitcherProfileCard(
                    key: ValueKey(person.id),
                    person: person,
                    index: index,
                    isSelected: active == person.id,
                    share: res?.share ?? 0,
                    paid: person.paidAmount,
                    net: res?.net ?? person.paidAmount,
                    currency: state.bill.currency,
                    onTap: () {
                      state.setActivePerson(person.id);
                      if (scrolls) {
                        if (reduced) {
                          controller.jumpTo(offset(index));
                        } else {
                          controller.animateTo(
                            offset(index),
                            duration: const Duration(milliseconds: 250),
                            curve: Curves.easeOutCubic,
                          );
                        }
                      }
                    },
                  ),
                );
              },
            ),
          ),
        );
      },
    );
  }
}
