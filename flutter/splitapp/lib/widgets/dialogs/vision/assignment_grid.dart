import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../receipt_art.dart';
import 'vision_dialog_models.dart';

const gridPaper = Color(0xffeff3fc),
    navy = Color(0xff142b55),
    cobalt = Color(0xff214fc3);
const palette = [
  (Color(0xffdce7ff), Color(0xff194f96)),
  (Color(0xffd9ead7), Color(0xff185646)),
  (Color(0xffffe6a2), Color(0xff835408)),
  (Color(0xffefdcfa), Color(0xff714482)),
  (Color(0xffffdfcc), Color(0xffa23417)),
];

class AssignmentGrid extends StatefulWidget {
  final List<DialogPerson> people;
  final List<EditableDetectedItem> items;
  final void Function(int, String) toggle;
  final ValueChanged<int> edit;
  final VoidCallback manage;
  final String Function(int) money;
  const AssignmentGrid({
    super.key,
    required this.people,
    required this.items,
    required this.toggle,
    required this.edit,
    required this.manage,
    required this.money,
  });
  @override
  State<AssignmentGrid> createState() => _AssignmentGridState();
}

class _AssignmentGridState extends State<AssignmentGrid> {
  int page = 0;
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, bounds) {
      final people = widget.people;
      final count = math.max(1, ((bounds.maxWidth - 100) / 48).floor());
      final pages = (people.length / count).ceil();
      final current = math.min(page, math.max(0, pages - 1));
      final start = current * count;
      final visible = people.skip(start).take(count).toList();
      final width = math
          .min(76.0, (bounds.maxWidth - 96) / math.max(1, visible.length))
          .clamp(44.0, 76.0);
      Widget line(int index) {
        final item = index < 0 ? null : widget.items[index];
        return Row(
          children: [
            Expanded(
              child: item == null
                  ? Padding(
                      padding: const EdgeInsets.only(left: 12),
                      child: Text(
                        'ITEM',
                        style: typewriter.copyWith(color: navy),
                      ),
                    )
                  : InkWell(
                      onTap: () => widget.edit(index),
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(12, 13, 4, 13),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              item.name.isEmpty ? 'Edit item' : item.name,
                              maxLines: 3,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                color: navy,
                                fontWeight: FontWeight.w800,
                                fontSize: 13,
                              ),
                            ),
                            const SizedBox(height: 3),
                            Text(
                              '${item.quantity} × ${widget.money(item.unitPricePaise)}',
                              style: const TextStyle(
                                fontSize: 12,
                                color: Color(0xff495f81),
                              ),
                            ),
                            if (item.assignedParticipantIds.isEmpty)
                              const Text(
                                'Unassigned',
                                style: TextStyle(
                                  color: Color(0xffae321c),
                                  fontSize: 11,
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
            ),
            for (final (i, p) in visible.indexed)
              Builder(
                builder: (_) {
                  final (bg, fg) = palette[(start + i) % palette.length];
                  if (item == null) {
                    return SizedBox(
                      width: width,
                      child: Tooltip(
                        message: p.name,
                        child: InkWell(
                          onTap: widget.manage,
                          child: Column(
                            children: [
                              CircleAvatar(
                                radius: 15,
                                backgroundColor: bg,
                                child: Text(
                                  p.name.characters.firstOrNull
                                          ?.toUpperCase() ??
                                      '?',
                                  style: TextStyle(
                                    color: fg,
                                    fontWeight: FontWeight.w800,
                                    fontSize: 13,
                                  ),
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                p.name,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  color: navy,
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    );
                  }
                  final checked = item.assignedParticipantIds.contains(p.id);
                  return Semantics(
                    label: '${item.name} for ${p.name}',
                    checked: checked,
                    child: InkWell(
                      key: ValueKey('${item.id}/${p.id}'),
                      onTap: () => widget.toggle(index, p.id),
                      child: SizedBox(
                        width: width,
                        height: 54,
                        child: Center(
                          child: AnimatedContainer(
                            duration: MediaQuery.disableAnimationsOf(context)
                                ? Duration.zero
                                : const Duration(milliseconds: 165),
                            width: 34,
                            height: 34,
                            decoration: BoxDecoration(
                              color: checked ? bg : Colors.white,
                              borderRadius: BorderRadius.circular(11),
                              border: Border.all(
                                color: checked ? bg : const Color(0xffd3dae6),
                                width: 1.5,
                              ),
                            ),
                            child: checked
                                ? Icon(Icons.check_rounded, color: fg, size: 21)
                                : null,
                          ),
                        ),
                      ),
                    ),
                  );
                },
              ),
            const SizedBox(width: 4),
          ],
        );
      }

      return Material(
        color: Colors.white,
        borderRadius: BorderRadius.circular(20),
        clipBehavior: Clip.antiAlias,
        child: Column(
          children: [
            if (pages > 1)
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  IconButton(
                    tooltip: 'Previous people',
                    onPressed: current == 0
                        ? null
                        : () => setState(() => page = current - 1),
                    icon: const Icon(Icons.chevron_left, color: navy),
                  ),
                  Flexible(
                    child: Text(
                      '${start + 1}–${start + visible.length} of ${people.length}',
                      style: const TextStyle(color: navy),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Next people',
                    onPressed: current + 1 >= pages
                        ? null
                        : () => setState(() => page = current + 1),
                    icon: const Icon(Icons.chevron_right, color: navy),
                  ),
                ],
              ),
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: line(-1),
            ),
            const Divider(height: 1, color: Color(0xffe3e8f2)),
            Expanded(
              child: ListView.separated(
                padding: EdgeInsets.zero,
                itemCount: widget.items.length,
                itemBuilder: (_, i) => line(i),
                separatorBuilder: (_, i) =>
                    const Divider(height: 1, color: Color(0xffe3e8f2)),
              ),
            ),
          ],
        ),
      );
    },
  );
}
