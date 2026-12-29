import 'dart:async';
import '../../../services/cloud.dart';
import '../../../core/people_lookup.dart';
import 'package:flutter/material.dart';
import '../../../core/dummy_people.dart';
import '../../../core/calculations.dart';
import '../../../core/id.dart';
import '../../../models/split_types.dart';
import '../../common/person_avatar.dart';
import 'vision_dialog_models.dart';
import 'guest_search_motion.dart';

class VisionPeopleSection extends StatefulWidget {
  static const paper = Color(0xfffff9ea);
  final List<DialogPerson> people;
  final ValueChanged<List<DialogPerson>> onChangedPeople;
  final List<Person> currentBillPeople;
  final List<Person> previousPeople;
  final Cloud? cloud;

  const VisionPeopleSection({
    super.key,
    required this.people,
    required this.onChangedPeople,
    required this.currentBillPeople,
    this.previousPeople = const [],
    this.cloud,
  });

  @override
  State<VisionPeopleSection> createState() => _VisionPeopleSectionState();
}

class _VisionPeopleSectionState extends State<VisionPeopleSection> {
  final TextEditingController _nameController = TextEditingController();
  final _focus = FocusNode();
  static const ink = Color(0xff22211e);
  static const orange = Color(0xffee461d);
  static const seeds = ['Alok', 'Maya', 'Arjun', 'Priya', 'Neha'];

  Cloud get _cloud => widget.cloud ?? Cloud.instance;
  Timer? _debounce;
  int _generation = 0;
  late PeopleLookup _local;
  final _recent = <String, ({DateTime at, PeoplePage page})>{};
  final _scroll = ScrollController();
  List<Person> _accounts = [];
  List<Person> _rows = [];
  int? _next;
  bool _pending = false;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _reindex();
    _scroll.addListener(_nearEnd);
  }

  @override
  void didUpdateWidget(covariant VisionPeopleSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.currentBillPeople != oldWidget.currentBillPeople ||
        widget.previousPeople != oldWidget.previousPeople ||
        widget.people != oldWidget.people) {
      _reindex();
      _rows = _merge(normalizeName(_nameController.text));
    }
  }

  void _reindex() {
    _local = PeopleLookup([
      ...widget.currentBillPeople,
      ...widget.people.map(
        (p) => Person(id: p.id, name: p.name, photo: p.photo),
      ),
      ...widget.previousPeople,
    ]);
  }

  List<Person> _merge(String key) {
    final byId = {for (final p in _accounts) p.id: p};
    for (final p in _local.find(key)) {
      byId.putIfAbsent(p.id, () => p);
    }
    return byId.values.toList();
  }

  void _search(String value) {
    final term = value.trim();
    final key = normalizeName(term);
    final generation = ++_generation;
    _debounce?.cancel();
    final saved = _recent[key];
    final reuse =
        _cloud.signedIn &&
        saved != null &&
        DateTime.now().difference(saved.at) < const Duration(seconds: 30);
    setState(() {
      // Retain visible hits while the directory catches up with this edit.
      final words = key.split(' ');
      _accounts = reuse
          ? saved.page.people
          : _cloud.signedIn && key.isNotEmpty
          ? _accounts
                .where((p) => words.every(normalizeName(p.name).contains))
                .toList()
          : [];
      _next = reuse ? saved.page.nextOffset : null;
      _failed = false;
      _pending = _cloud.signedIn && key.isNotEmpty && !reuse;
      _rows = _merge(key);
    });
    if (_scroll.hasClients && _scroll.offset != 0) _scroll.jumpTo(0);
    if (!_pending) return;
    // Start the first character immediately. Coalesce rapid follow-up edits.
    if (term.runes.length == 1) {
      unawaited(_load(term, generation, 0));
    } else {
      _debounce = Timer(
        const Duration(milliseconds: 80),
        () => _load(term, generation, 0),
      );
    }
  }

  void _nearEnd() {
    if (_scroll.hasClients && _scroll.position.extentAfter < 180 && !_failed) {
      _more();
    }
  }

  void _more() {
    final offset = _next;
    if (_pending || offset == null) return;
    setState(() {
      _pending = true;
      _failed = false;
    });
    unawaited(_load(_nameController.text.trim(), _generation, offset));
  }

  Future<void> _load(String term, int generation, int offset) async {
    try {
      final page = await _cloud.searchUsers(term, offset: offset);
      if (!mounted || generation != _generation) return;
      final key = normalizeName(term);
      setState(() {
        _accounts = offset == 0 ? page.people : [..._accounts, ...page.people];
        _next = page.nextOffset;
        _pending = false;
        if (offset == 0) {
          _rows = _merge(key);
          _recent.remove(key);
          if (_recent.length >= 24) _recent.remove(_recent.keys.first);
          _recent[key] = (at: DateTime.now(), page: page);
        } else {
          final ids = _rows.map((p) => p.id).toSet();
          _rows = [..._rows, ...page.people.where((p) => ids.add(p.id))];
        }
      });
    } catch (_) {
      if (!mounted || generation != _generation) return;
      setState(() {
        _failed = true;
        _pending = false;
      });
    }
  }

  void _clear() {
    _nameController.clear();
    _search('');
  }

  void _pick(Person person) {
    if (widget.people.any((p) => p.id == person.id)) return;
    // Distinct accounts can share a name. The split calculator requires
    // unique labels, so only disambiguate the label on this bill.
    final used = widget.people.map((p) => normalizeName(p.name)).toSet();
    final base = person.name.trim();
    var name = base;
    for (var i = 2; used.contains(normalizeName(name)); i++) {
      name = '$base ($i)';
    }
    _clear();
    widget.onChangedPeople([
      ...widget.people,
      DialogPerson(id: person.id, name: name, photo: person.photo),
    ]);
  }

  Widget _results(String key, List<Person> rows) {
    final scaler = MediaQuery.textScalerOf(context);
    final extent =
        60.0 +
        (scaler.scale(15) + scaler.scale(12) - 27).clamp(0, double.infinity) *
            1.6;
    // Keep the field anchored above the keyboard while the list narrows.
    final viewHeight =
        MediaQuery.sizeOf(context).height -
        MediaQuery.viewInsetsOf(context).bottom;
    final listHeight = (viewHeight * .42).clamp(106.0, extent * 3);
    final positions = {for (var i = 0; i < rows.length; i++) rows[i].id: i};
    final added = widget.people.map((p) => p.id).toSet();
    final online = _accounts.map((p) => p.id).toSet();
    final current = widget.currentBillPeople.map((p) => p.id).toSet();
    final message = _failed
        ? 'Directory unavailable. Tap to retry.'
        : !_cloud.signedIn
        ? 'Sign in to search the SplitLedger directory.'
        : _pending
        ? 'Looking for people…'
        : rows.isEmpty
        ? 'No matches found'
        : _next != null
        ? 'Show more people'
        : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (rows.isNotEmpty || (_pending && !_failed))
          SizedBox(
            height: listHeight,
            child: ListView.builder(
              findChildIndexCallback: (key) =>
                  key is ValueKey<String> ? positions[key.value] : null,
              itemExtent: extent,
              controller: _scroll,
              primary: false,
              padding: EdgeInsets.zero,
              itemCount: rows.length,
              itemBuilder: (context, index) {
                final p = rows[index];
                final selected = added.contains(p.id);
                final source = selected
                    ? 'In your group'
                    : online.contains(p.id)
                    ? 'SplitLedger'
                    : current.contains(p.id)
                    ? 'This bill'
                    : 'Previous bill';
                final digits = p.phone?.replaceAll(RegExp(r'[^0-9]'), '') ?? '';
                final suffix = digits.length >= 4
                    ? '•••• ${digits.substring(digits.length - 4)}'
                    : '#${p.id.length > 6 ? p.id.substring(p.id.length - 6) : p.id}';
                return GuestSearchRow(
                  key: ValueKey(p.id),
                  index: index,
                  extent: extent,
                  name: p.name,
                  query: key,
                  subtitle: '$source · $suffix',
                  avatar: PersonAvatar(
                    name: p.name,
                    photo: p.photo,
                    size: AvatarSize.md,
                  ),
                  onTap: selected ? null : () => _pick(p),
                );
              },
            ),
          ),
        if (message != null)
          InkWell(
            onTap: _pending
                ? null
                : _next != null
                ? _more
                : _failed
                ? () => _search(_nameController.text)
                : null,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: Text(
                message,
                style: const TextStyle(color: Color(0xff685f53), fontSize: 13),
              ),
            ),
          ),
      ],
    );
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _scroll.dispose();
    _focus.dispose();
    _nameController.dispose();
    super.dispose();
  }

  void _submit(String input) {
    final key = normalizeName(input);
    if (key.isEmpty || widget.people.any((p) => normalizeName(p.name) == key)) {
      return;
    }
    final exact = _rows.where((p) => normalizeName(p.name) == key).toList();
    if (exact.length == 1) {
      _pick(exact.single);
    } else if (exact.isEmpty) {
      _add([input]);
    }
  }

  void _add(Iterable<String> names, {String? photo}) {
    final people = [...widget.people];
    final seen = people.map((p) => normalizeName(p.name)).toSet();
    for (final raw in names) {
      final name = raw.trim();
      final key = normalizeName(name);
      if (key.isEmpty || !seen.add(key)) continue;
      final previous = widget.currentBillPeople
          .where((p) => normalizeName(p.name) == key)
          .firstOrNull;
      people.add(
        DialogPerson(
          id: previous?.id ?? newId('person'),
          name: name,
          photo: previous?.photo ?? photo ?? getRandomAvatarForName(name),
          isNew: previous == null,
        ),
      );
    }
    if (people.length == widget.people.length) return;
    _clear();
    widget.onChangedPeople(people);
  }

  Widget _avatar(String name, String? photo, {bool large = false}) {
    final index = seeds.indexWhere(
      (n) => normalizeName(n) == normalizeName(name),
    );
    if (index < 0 ||
        widget.currentBillPeople.any(
          (p) => normalizeName(p.name) == normalizeName(name),
        )) {
      return PersonAvatar(
        name: name,
        photo: photo,
        size: large ? AvatarSize.lg : AvatarSize.sm,
      );
    }
    return Image.asset(
      'assets/guest_check/$index.png',
      width: large ? 44 : 28,
      height: large ? 44 : 28,
    );
  }

  Widget _chip(String name, VoidCallback tap, {String? photo}) {
    return TextButton(
      onPressed: tap,
      style: TextButton.styleFrom(
        foregroundColor: ink,
        backgroundColor: const Color(0xfff3e9d4),
        minimumSize: const Size(44, 40),
        padding: const EdgeInsets.symmetric(horizontal: 10),
        shape: const StadiumBorder(),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          _avatar(name, photo),
          const SizedBox(width: 6),
          Flexible(
            child: Text(
              name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontWeight: FontWeight.w800),
            ),
          ),
          ...[const SizedBox(width: 4), const Icon(Icons.close, size: 16)],
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final q = _nameController.text.trim();
    final key = normalizeName(q);
    final selected = widget.people.map((p) => normalizeName(p.name)).toSet();
    final rows = _rows;
    final duplicate =
        selected.contains(key) ||
        rows.where((p) => normalizeName(p.name) == key).length > 1;
    final matches = <String, String?>{};
    final available = widget.currentBillPeople.where(
      (p) =>
          !selected.contains(normalizeName(p.name)) && p.name.trim().isNotEmpty,
    );
    if (q.isEmpty) {
      for (final p in available) {
        matches[p.name] = p.photo;
      }
      for (final n in seeds) {
        matches.putIfAbsent(n, () => null);
      }
    }
    final seen = {...selected};
    final options = matches.keys
        .where((n) => seen.add(normalizeName(n)))
        .take(5)
        .toList();
    final narrow = MediaQuery.sizeOf(context).width < 370;
    const side = EdgeInsets.symmetric(horizontal: 18);
    const action = TextStyle(fontSize: 13, fontWeight: FontWeight.w800);
    Widget label(String text) => Padding(
      padding: const EdgeInsets.only(top: 12, bottom: 5),
      child: Text(
        text,
        style: const TextStyle(
          fontFamily: 'DMMono',
          fontSize: 11,
          letterSpacing: 1,
          color: Color(0xff9d361c),
        ),
      ),
    );
    return Material(
      color: VisionPeopleSection.paper,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            margin: const EdgeInsets.only(top: 10, bottom: 6),
            height: 4,
            width: 36,
            decoration: BoxDecoration(
              color: ink.withValues(alpha: .18),
              borderRadius: BorderRadius.circular(4),
            ),
          ),
          Padding(
            padding: side,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Flexible(
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Row(
                          children: [
                            const Text(
                              'Your group',
                              style: TextStyle(
                                fontFamily: 'LedgerItalic',
                                fontSize: 32,
                                color: ink,
                              ),
                            ),
                            if (!narrow) ...[
                              const SizedBox(width: 9),
                              Image.asset(
                                'assets/guest_check/5.png',
                                width: 44,
                                height: 44,
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    FilledButton.icon(
                      onPressed: () => Navigator.pop(context),
                      icon: const Icon(Icons.check, size: 16),
                      label: const Text('Done', style: action),
                      style: FilledButton.styleFrom(
                        backgroundColor: ink,
                        foregroundColor: Colors.white,
                        minimumSize: const Size(76, 36),
                        padding: const EdgeInsets.symmetric(horizontal: 13),
                        shape: const StadiumBorder(),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                SearchTrail(
                  query: q,
                  child: TextField(
                    controller: _nameController,
                    focusNode: _focus,
                    autocorrect: false,
                    onChanged: _search,
                    onSubmitted: _submit,
                    cursorColor: orange,
                    style: const TextStyle(
                      color: ink,
                      fontWeight: FontWeight.w700,
                      fontSize: 16,
                    ),
                    decoration: InputDecoration(
                      filled: true,
                      fillColor: const Color(0xfffffdf7),
                      hintText: 'Search or add a name',
                      hintStyle: TextStyle(
                        color: const Color(0xff696560),
                        fontSize: narrow ? 13 : 15,
                      ),
                      prefixIcon: const Icon(
                        Icons.search,
                        color: ink,
                        size: 22,
                      ),
                      suffixIcon: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (q.isNotEmpty)
                            IconButton(
                              tooltip: 'Clear',
                              onPressed: () {
                                _clear();
                                _focus.requestFocus();
                              },
                              icon: const Icon(
                                Icons.cancel,
                                color: Colors.black45,
                                size: 20,
                              ),
                            ),
                          Padding(
                            padding: const EdgeInsets.only(right: 6),
                            child: IconButton.filled(
                              tooltip: 'Add person',
                              style: IconButton.styleFrom(
                                backgroundColor: orange,
                                foregroundColor: Colors.white,
                                disabledBackgroundColor: Colors.black12,
                                shape: const CircleBorder(),
                              ),
                              onPressed: duplicate
                                  ? null
                                  : () {
                                      if (q.isEmpty) {
                                        _focus.requestFocus();
                                      } else {
                                        _submit(q);
                                      }
                                    },
                              icon: const Icon(Icons.add, size: 26),
                            ),
                          ),
                        ],
                      ),
                      contentPadding: const EdgeInsets.symmetric(vertical: 18),
                      enabledBorder: const OutlineInputBorder(
                        borderRadius: BorderRadius.all(Radius.circular(40)),
                        borderSide: BorderSide(color: ink),
                      ),
                      focusedBorder: const OutlineInputBorder(
                        borderRadius: BorderRadius.all(Radius.circular(40)),
                        borderSide: BorderSide(color: orange, width: 2),
                      ),
                    ),
                  ),
                ),
                if (q.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  _results(key, rows),
                ] else if (widget.people.isEmpty) ...[
                  label('QUICK ADD'),
                  Row(
                    children: [
                      for (final n in options)
                        Expanded(
                          child: InkWell(
                            onTap: () => _add([n], photo: matches[n]),
                            borderRadius: BorderRadius.circular(12),
                            child: Column(
                              children: [
                                _avatar(n, matches[n], large: true),
                                const SizedBox(height: 4),
                                Text(
                                  n,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    color: ink,
                                    fontSize: 12,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                    ],
                  ),
                ],
                if (q.isEmpty && widget.people.isNotEmpty) ...[
                  label('${widget.people.length} ADDED'),
                  Wrap(
                    spacing: 6,
                    children: [
                      for (final p in widget.people)
                        _chip(
                          p.name,
                          () => widget.onChangedPeople(
                            widget.people.where((x) => x.id != p.id).toList(),
                          ),
                          photo: p.photo,
                        ),
                    ],
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 12),
          LayoutBuilder(
            builder: (_, box) => Row(
              children: [
                for (var i = 0; i < box.maxWidth ~/ 10; i++)
                  Expanded(
                    child: Container(
                      height: 1,
                      margin: const EdgeInsets.symmetric(horizontal: 2),
                      color: const Color(0xffc7b99a),
                    ),
                  ),
              ],
            ),
          ),
          Row(
            children: [
              Expanded(
                child: TextButton.icon(
                  onPressed: available.isEmpty
                      ? null
                      : () => _add(available.map((p) => p.name)),
                  style: TextButton.styleFrom(
                    foregroundColor: ink,
                    disabledForegroundColor: Colors.black45,
                  ),
                  icon: const Icon(Icons.receipt_long_outlined, size: 17),
                  label: const Text('From bill', style: action),
                ),
              ),
              Container(width: 1, height: 28, color: const Color(0xffd7cbb5)),
              Expanded(
                child: TextButton.icon(
                  onPressed: () => _add(['Alok', 'Priya', 'Rohan', 'Sneha']),
                  style: TextButton.styleFrom(foregroundColor: ink),
                  icon: const Icon(Icons.auto_awesome_outlined, size: 17),
                  label: const Text('Sample (4)', style: action),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
