import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

const _green = Color(0xff153b30);
const _red = Color(0xffb73317);
const _cream = Color(0xfffcf3dd);
const _ivory = Color(0xfffff9eb);
const _display = TextStyle(fontFamily: 'LedgerItalic', color: _green);
const _bold = TextStyle(color: _green, fontWeight: FontWeight.w800);

class HouseSpecialAccount extends StatelessWidget {
  const HouseSpecialAccount({
    super.key,
    required this.name,
    required this.email,
    required this.phone,
    required this.googleLinked,
    required this.phoneLinked,
    required this.onEdit,
    required this.onCloudBills,
    required this.onTool,
    required this.onGoogle,
    required this.onPhone,
    required this.onSignOut,
    required this.busy,
    this.error,
  });

  final String name, email, phone;
  final bool googleLinked, phoneLinked, busy;
  final VoidCallback onEdit, onCloudBills, onGoogle, onPhone, onSignOut;
  final ValueChanged<bool>? onTool;
  final String? error;

  String get _maskedEmail {
    final at = email.lastIndexOf('@');
    if (at < 1) return '••••';
    final local = email.substring(0, at).characters;
    final visible = local.take(local.length > 2 ? 2 : 1);
    return '$visible••••${email.substring(at)}';
  }

  String get _maskedPhone {
    final digits = phone.replaceAll(RegExp(r'\D'), '');
    if (digits.length < 5) return '••••';
    final prefix = phone.startsWith('+') && digits.length > 10
        ? '+${digits.substring(0, digits.length - 10)} '
        : '';
    return '$prefix••••• ••${digits.substring(digits.length - 3)}';
  }

  Widget _memberCard(BuildContext context) {
    final small = MediaQuery.sizeOf(context).width < 360;
    final largeText = MediaQuery.textScalerOf(context).scale(16) > 21;
    final picture = largeText
        ? 74.0
        : small
        ? 100.0
        : 134.0;
    final contacts = [
      if (email.isNotEmpty) _maskedEmail,
      if (phone.isNotEmpty) _maskedPhone,
    ];
    return DecoratedBox(
      decoration: BoxDecoration(
        color: _ivory,
        border: Border.all(color: _green, width: 1.6),
        borderRadius: BorderRadius.circular(28),
      ),
      child: Padding(
        padding: const EdgeInsets.all(5),
        child: Container(
          constraints: const BoxConstraints(minHeight: 138),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(23),
            border: Border.all(color: _green),
          ),
          clipBehavior: Clip.antiAlias,
          child: Stack(
            alignment: Alignment.bottomRight,
            children: [
              Positioned(
                right: 0,
                bottom: -2,
                child: Image.asset(
                  'assets/house_special/cloche.png',
                  width: picture,
                  height: picture * 5 / 6,
                  excludeFromSemantics: true,
                ),
              ),
              Padding(
                padding: EdgeInsets.fromLTRB(15, 16, picture - 2, 17),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Row(
                      children: [
                        Icon(Icons.auto_awesome, color: _red, size: 12),
                        SizedBox(width: 7),
                        Flexible(
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text(
                              'SPLITLEDGER',
                              style: TextStyle(
                                fontFamily: 'DMMono',
                                letterSpacing: 1.1,
                                color: _red,
                                fontSize: 11,
                              ),
                            ),
                          ),
                        ),
                        SizedBox(width: 7),
                        Icon(Icons.auto_awesome, color: _red, size: 12),
                      ],
                    ),
                    const SizedBox(height: 10),
                    Text(
                      name,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: _display.copyWith(
                        fontSize: small ? 27 : 31,
                        height: 1.15,
                        letterSpacing: -1,
                      ),
                    ),
                    const SizedBox(height: 6),
                    for (final text in contacts)
                      Text(
                        text,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: _bold.copyWith(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w700,
                          height: 1.55,
                          color: const Color(0xff426057),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _tool(bool vault) {
    const radius = BorderRadius.all(Radius.circular(19));
    return DecoratedBox(
      decoration: const BoxDecoration(
        borderRadius: radius,
        boxShadow: [BoxShadow(color: _green, offset: Offset(0, 3))],
      ),
      child: Material(
        color: vault ? const Color(0xffffc85e) : const Color(0xffffc0a6),
        shape: const RoundedRectangleBorder(
          side: BorderSide(color: _green, width: 1.5),
          borderRadius: radius,
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => onTool!(vault),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Icon(
                      vault
                          ? Icons.lock_outline_rounded
                          : Icons.restaurant_rounded,
                      color: _green,
                      size: 24,
                    ),
                    const Icon(
                      Icons.north_east_rounded,
                      color: _green,
                      size: 18,
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Text(
                  vault ? 'Receipt vault' : 'Restaurant mode',
                  style: _bold.copyWith(fontSize: 14, letterSpacing: -.3),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _connection(bool google) {
    final linked = google ? googleLinked : phoneLinked;
    final action = google
        ? (linked ? 'Connected' : 'Connect')
        : (linked ? 'Unlink' : 'Verify');
    final enabled = !google || !linked;
    return InkWell(
      onTap: enabled ? (google ? onGoogle : onPhone) : null,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        child: Row(
          children: [
            Container(
              width: 34,
              height: 34,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: google ? Colors.white : const Color(0xffdcf5e5),
                borderRadius: BorderRadius.circular(11),
              ),
              child: Image.asset(
                'assets/house_special/${google ? "google" : "whatsapp"}.png',
                width: 21,
                height: 21,
                excludeFromSemantics: true,
              ),
            ),
            const SizedBox(width: 11),
            Expanded(
              child: Wrap(
                alignment: WrapAlignment.spaceBetween,
                spacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    google ? 'Google' : 'WhatsApp',
                    style: _bold.copyWith(fontSize: 15),
                  ),
                  Text(
                    action,
                    style: _bold.copyWith(
                      color: enabled ? _red : _green,
                      fontSize: 12,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 6),
            Icon(
              enabled
                  ? Icons.chevron_right_rounded
                  : Icons.check_circle_outline_rounded,
              size: 19,
              color: const Color(0xff4e6e61),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.paddingOf(context).bottom;
    final narrow = MediaQuery.sizeOf(context).width < 360;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.dark,
      child: Scaffold(
        backgroundColor: _cream,
        body: Column(
          children: [
            Expanded(
              child: SafeArea(
                bottom: false,
                child: Stack(
                  children: [
                    AbsorbPointer(
                      absorbing: busy,
                      child: ListView(
                        padding: EdgeInsets.zero,
                        children: [
                          const CustomPaint(
                            painter: _Awning(),
                            size: Size(double.infinity, 40),
                          ),
                          Center(
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(maxWidth: 510),
                              child: Padding(
                                padding: EdgeInsets.symmetric(
                                  horizontal: narrow ? 14 : 20,
                                ),
                                child: Column(
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                    const SizedBox(height: 4),
                                    Row(
                                      children: [
                                        IconButton(
                                          tooltip: 'Back',
                                          onPressed: () =>
                                              Navigator.maybePop(context),
                                          icon: const Icon(
                                            Icons.chevron_left_rounded,
                                            color: _green,
                                          ),
                                        ),
                                        Expanded(
                                          child: Semantics(
                                            header: true,
                                            child: Text(
                                              'My account',
                                              textAlign: TextAlign.center,
                                              style: _display.copyWith(
                                                fontSize: 25,
                                                letterSpacing: -.7,
                                              ),
                                            ),
                                          ),
                                        ),
                                        IconButton(
                                          tooltip: 'Edit profile',
                                          onPressed: onEdit,
                                          icon: const Icon(
                                            Icons.edit_outlined,
                                            color: _red,
                                            size: 21,
                                          ),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 10),
                                    _memberCard(context),
                                    if (error != null)
                                      Padding(
                                        padding: const EdgeInsets.only(top: 12),
                                        child: Semantics(
                                          liveRegion: true,
                                          child: Text(
                                            error!,
                                            style: const TextStyle(color: _red),
                                          ),
                                        ),
                                      ),
                                    const SizedBox(height: 18),
                                    FilledButton(
                                      onPressed: onCloudBills,
                                      style: FilledButton.styleFrom(
                                        backgroundColor: const Color(
                                          0xff154536,
                                        ),
                                        foregroundColor: _ivory,
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 19,
                                          vertical: 12,
                                        ),
                                      ),
                                      child: const Row(
                                        children: [
                                          Icon(Icons.cloud_outlined, size: 21),
                                          SizedBox(width: 10),
                                          Expanded(
                                            child: Text(
                                              'My cloud bills',
                                              style: TextStyle(
                                                fontSize: 16,
                                                fontWeight: FontWeight.w800,
                                              ),
                                            ),
                                          ),
                                          Icon(
                                            Icons.arrow_forward_rounded,
                                            size: 19,
                                          ),
                                        ],
                                      ),
                                    ),
                                    if (onTool != null) ...[
                                      const SizedBox(height: 13),
                                      IntrinsicHeight(
                                        child: Row(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.stretch,
                                          children: [
                                            Expanded(child: _tool(true)),
                                            const SizedBox(width: 11),
                                            Expanded(child: _tool(false)),
                                          ],
                                        ),
                                      ),
                                    ],
                                    const SizedBox(height: 21),
                                    Row(
                                      children: [
                                        const Expanded(
                                          child: Divider(
                                            color: Color(0xffbbaf8f),
                                          ),
                                        ),
                                        Flexible(
                                          flex: 3,
                                          child: Padding(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 12,
                                            ),
                                            child: Text(
                                              'Account access',
                                              style: _display.copyWith(
                                                fontSize: 20,
                                              ),
                                              textAlign: TextAlign.center,
                                            ),
                                          ),
                                        ),
                                        const Expanded(
                                          child: Divider(
                                            color: Color(0xffbbaf8f),
                                          ),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 10),
                                    Material(
                                      color: _ivory,
                                      clipBehavior: Clip.antiAlias,
                                      shape: RoundedRectangleBorder(
                                        borderRadius: BorderRadius.circular(20),
                                        side: const BorderSide(
                                          color: Color(0xffc9c0a2),
                                        ),
                                      ),
                                      child: Column(
                                        children: [
                                          _connection(true),
                                          const Divider(
                                            height: 1,
                                            indent: 58,
                                            endIndent: 14,
                                            color: Color(0xffe4ddc9),
                                          ),
                                          _connection(false),
                                        ],
                                      ),
                                    ),
                                    const SizedBox(height: 12),
                                    TextButton.icon(
                                      onPressed: onSignOut,
                                      icon: const Icon(
                                        Icons.logout_rounded,
                                        size: 18,
                                      ),
                                      label: const Text(
                                        'Sign out',
                                        style: TextStyle(
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                    ),
                                    const SizedBox(height: 12),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (busy)
                      const LinearProgressIndicator(
                        color: _green,
                        backgroundColor: _cream,
                      ),
                  ],
                ),
              ),
            ),
            SizedBox(
              height: bottom.clamp(22.0, 48.0),
              width: double.infinity,
              child: const CustomPaint(painter: _Gingham()),
            ),
          ],
        ),
      ),
    );
  }
}

class _Awning extends CustomPainter {
  const _Awning();
  @override
  void paint(Canvas canvas, Size size) {
    final count = (size.width / 29).floor() | 1;
    final w = size.width / count;
    final pen = Paint();
    for (int i = 0; i < count; i++) {
      final tile = RRect.fromRectAndCorners(
        Rect.fromLTWH(i * w, 0, w + .2, size.height - 4),
        bottomLeft: Radius.circular(w / 2),
        bottomRight: Radius.circular(w / 2),
      );
      canvas.drawRRect(
        tile.shift(const Offset(0, 4)),
        pen..color = const Color(0xffeddcba),
      );
      canvas.drawRRect(
        tile,
        pen..color = i.isEven ? const Color(0xffe74d2b) : _ivory,
      );
    }
  }

  @override
  bool shouldRepaint(_Awning oldDelegate) => false;
}

class _Gingham extends CustomPainter {
  const _Gingham();
  @override
  void paint(Canvas canvas, Size size) {
    final pen = Paint()..color = const Color(0x1fe64124);
    for (double x = 0; x < size.width; x += 24) {
      canvas.drawRect(Rect.fromLTWH(x, 0, 12, size.height), pen);
    }
    for (double y = 0; y < size.height; y += 24) {
      canvas.drawRect(Rect.fromLTWH(0, y, size.width, 12), pen);
    }
  }

  @override
  bool shouldRepaint(_Gingham oldDelegate) => false;
}

class EditAccountSheet extends StatefulWidget {
  const EditAccountSheet({
    super.key,
    required this.name,
    required this.email,
    required this.phone,
    required this.save,
  });
  final String name, email, phone;
  final Future<void> Function(String) save;
  @override
  State<EditAccountSheet> createState() => _EditAccountSheetState();
}

class _EditAccountSheetState extends State<EditAccountSheet> {
  late final controller = TextEditingController(text: widget.name);
  bool saving = false;
  String? error;

  Future<void> _save() async {
    if (saving) return;
    final value = controller.text.trim();
    if (value.length < 2) {
      setState(() => error = 'Enter at least two characters.');
      return;
    }
    setState(() {
      saving = true;
      error = null;
    });
    try {
      await widget.save(value);
      if (mounted) Navigator.pop(context);
    } catch (problem) {
      if (mounted) {
        setState(() {
          saving = false;
          error = problem.toString();
        });
      }
    }
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !saving,
    child: SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
          22,
          18,
          22,
          MediaQuery.viewInsetsOf(context).bottom + 22,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    'Edit profile',
                    style: _display.copyWith(fontSize: 28),
                  ),
                ),
                IconButton(
                  tooltip: 'Close',
                  onPressed: saving ? null : () => Navigator.pop(context),
                  icon: const Icon(Icons.close_rounded, color: _green),
                ),
              ],
            ),
            for (final s in [widget.email, widget.phone])
              if (s.isNotEmpty)
                Text(
                  s,
                  style: const TextStyle(
                    color: _green,
                    fontWeight: FontWeight.w600,
                  ),
                ),
            const SizedBox(height: 20),
            TextField(
              controller: controller,
              enabled: !saving,
              autofocus: true,
              maxLength: 80,
              textCapitalization: TextCapitalization.words,
              onSubmitted: (_) => _save(),
              decoration: InputDecoration(
                labelText: 'Display name',
                errorText: error,
                errorMaxLines: 4,
              ),
            ),
            const SizedBox(height: 8),
            FilledButton.icon(
              onPressed: saving ? null : _save,
              style: FilledButton.styleFrom(
                backgroundColor: _green,
                foregroundColor: _ivory,
              ),
              icon: saving
                  ? const SizedBox.square(
                      dimension: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.check),
              label: const Text('Save profile'),
            ),
          ],
        ),
      ),
    ),
  );
}
