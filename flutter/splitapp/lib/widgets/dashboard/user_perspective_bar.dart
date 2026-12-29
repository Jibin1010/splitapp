import 'package:flutter/material.dart';
import '../../state/bill_state.dart';
import '../receipt_art.dart';
import '../common/person_avatar.dart';
import '../dialogs/user_switcher_sheet.dart';
export 'perspective/personal_spotlight_card.dart';
export 'perspective/perspective_card_footer.dart';
export 'perspective/perspective_card_header.dart';
export 'perspective/perspective_custom_painters.dart';
export 'perspective/perspective_metric_cards.dart';
export 'perspective/perspective_settlement_strip.dart';

/// Quick 1-tap horizontal chip carousel allowing users to switch who they are viewing as ("Multi-Login")
class UserPerspectiveBar extends StatelessWidget {
  final BillState state;

  const UserPerspectiveBar({super.key, required this.state});

  @override
  Widget build(BuildContext context) {
    final bill = state.bill;
    final people = bill.people;
    final active = state.activePerson;

    if (people.isEmpty) return const SizedBox.shrink();

    return SizedBox(
      height: 45,
      child: Row(
        children: [
          TextButton(
            onPressed: () => UserSwitcherSheet.show(context, state),
            style: TextButton.styleFrom(foregroundColor: ink),
            child: const Text(
              'View as:',
              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
            ),
          ),
          Expanded(
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(vertical: 5, horizontal: 3),
              itemCount: people.length,
              separatorBuilder: (_, index) => const SizedBox(width: 6),
              itemBuilder: (context, index) {
                final person = people[index];
                final selected = active?.id == person.id;
                return Semantics(
                  selected: selected,
                  button: true,
                  child: InkWell(
                    onTap: () => state.setActivePerson(person.id),
                    borderRadius: BorderRadius.circular(22),
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 220),
                      padding: const EdgeInsets.fromLTRB(6, 0, 11, 0),
                      decoration: BoxDecoration(
                        color: selected ? ink : const Color(0xffeae6dd),
                        borderRadius: BorderRadius.circular(22),
                      ),
                      child: Row(
                        children: [
                          PersonAvatar(
                            name: person.name,
                            photo: person.photo,
                            size: AvatarSize.xs,
                            ring: false,
                          ),
                          const SizedBox(width: 6),
                          Text(
                            person.name,
                            style: TextStyle(
                              color: selected ? paper : ink,
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}
