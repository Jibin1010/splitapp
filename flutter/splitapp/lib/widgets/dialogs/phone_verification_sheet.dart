import 'package:flutter/material.dart';
import '../../models/split_types.dart';
import '../../state/bill_state.dart';
import '../phone_screen.dart';

class PhoneVerificationSheet extends StatelessWidget {
  final BillState state;
  final Person person;
  const PhoneVerificationSheet({
    super.key,
    required this.state,
    required this.person,
  });
  @override
  Widget build(BuildContext context) => SafeArea(
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        ListTile(
          title: Text(person.name),
          subtitle: Text(person.phone ?? 'No verified number'),
        ),
        ListTile(
          leading: const Icon(Icons.phone),
          title: const Text('Verify phone'),
          onTap: () async {
            final phone = await Navigator.push<String>(
              context,
              MaterialPageRoute(
                builder: (_) => PhoneScreen(phone: person.phone ?? ''),
              ),
            );
            if (phone != null && context.mounted) {
              state.updatePerson(
                person.id,
                person.copyWith(phone: phone, isPhoneVerified: true),
              );
              Navigator.pop(context);
            }
          },
        ),
        if (person.phone != null)
          ListTile(
            leading: const Icon(Icons.link_off),
            title: const Text('Remove phone from bill'),
            onTap: () {
              state.updatePerson(
                person.id,
                Person(
                  id: person.id,
                  name: person.name,
                  paidAmount: person.paidAmount,
                  photo: person.photo,
                ),
              );
              Navigator.pop(context);
            },
          ),
      ],
    ),
  );
}
