import '../models/split_types.dart';
import 'calculations.dart';

/// Normalize and order participants only when the bill or history changes.
class PeopleLookup {
  final _byChar = <int, List<({String key, Person person})>>{};

  PeopleLookup(Iterable<Person> people) {
    final ids = <String>{};
    final entries =
        [
          for (final p in people)
            if (p.id.isNotEmpty && ids.add(p.id))
              (key: normalizeName(p.name), person: p),
        ]..sort((a, b) {
          final order = a.key.compareTo(b.key);
          return order == 0 ? a.person.id.compareTo(b.person.id) : order;
        });
    for (final entry in entries) {
      for (final rune in entry.key.runes.toSet()) {
        if (rune != 32) (_byChar[rune] ??= []).add(entry);
      }
    }
  }

  List<Person> find(String query) {
    final key = normalizeName(query);
    if (key.isEmpty) return [];
    final tokens = key.split(' ');
    List<({String key, Person person})>? candidates;
    for (final rune in key.runes) {
      if (rune == 32) continue;
      final group = _byChar[rune];
      if (group == null) return [];
      if (candidates == null || group.length < candidates.length) {
        candidates = group;
      }
    }
    final exact = <Person>[], prefix = <Person>[], other = <Person>[];
    if (candidates != null) {
      for (final entry in candidates) {
        if (entry.key == key) {
          exact.add(entry.person);
        } else if (entry.key.startsWith(key)) {
          prefix.add(entry.person);
        } else if (tokens.every(entry.key.contains)) {
          other.add(entry.person);
        }
      }
    }
    return [...exact, ...prefix, ...other];
  }
}
