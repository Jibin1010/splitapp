import 'dart:async';
import 'package:flutter/material.dart';
import '../../services/cloud.dart';
import '../../state/bill_state.dart';
import '../../models/split_types.dart';

class DirectoryScreen extends StatefulWidget {
  final BillState state;
  const DirectoryScreen({super.key, required this.state});
  @override
  State<DirectoryScreen> createState() => _DirectoryScreenState();
}

class _DirectoryScreenState extends State<DirectoryScreen> {
  Timer? debounce;
  int generation = 0;
  String? message = 'Search by name or phone';
  List<Person> results = [];
  void search(String input) {
    final current = ++generation;
    debounce?.cancel();
    final term = input.trim();
    setState(() {
      results = [];
      message = term.isEmpty ? 'Search by name or phone' : 'Searching…';
    });
    if (term.isEmpty) return;
    debounce = Timer(const Duration(milliseconds: 280), () async {
      try {
        final data = await Cloud.instance.request(
          'users/search?q=${Uri.encodeQueryComponent(term)}',
        );
        if (!mounted || generation != current) return;
        final matches = (data['results'] as List)
            .map((value) => Person.fromJson(value))
            .where((person) => person.id.isNotEmpty && person.name.isNotEmpty)
            .toList();
        setState(() {
          results = matches;
          message = matches.isEmpty ? 'Nobody found' : null;
        });
      } catch (problem) {
        if (mounted && current == generation) {
          setState(() => message = problem.toString());
        }
      }
    });
  }

  @override
  void dispose() {
    debounce?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Find people')),
    body: SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          TextField(
            autofocus: true,
            onChanged: search,
            decoration: const InputDecoration(
              prefixIcon: Icon(Icons.search),
              labelText: 'Search people',
            ),
          ),
          if (message != null) ListTile(title: Text(message!)),
          for (final person in results)
            Builder(
              builder: (context) {
                final bill = widget.state.bill;
                final added = bill.people.any(
                  (existing) =>
                      existing.id == person.id ||
                      existing.name.trim().toLowerCase() ==
                          person.name.trim().toLowerCase(),
                );
                return ListTile(
                  title: Text(person.name),
                  subtitle: person.phone == null ? null : Text(person.phone!),
                  trailing: Icon(
                    added ? Icons.check : Icons.add_circle_outline,
                  ),
                  onTap: added
                      ? null
                      : () {
                          widget.state.setBill(
                            bill.copyWith(
                              people: [
                                ...bill.people,
                                person.copyWith(paidAmount: 0),
                              ],
                            ),
                          );
                          setState(() {});
                        },
                );
              },
            ),
        ],
      ),
    ),
  );
}
