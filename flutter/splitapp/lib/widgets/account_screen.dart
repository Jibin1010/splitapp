import 'package:flutter/material.dart';
import '../core/money.dart';
import '../models/split_types.dart';
import '../services/cloud.dart';
import '../state/bill_state.dart';
import '../theme/app_theme.dart';
import 'phone_screen.dart';
import 'house_special_account.dart';
import 'receipt_art.dart';

Future<bool> confirm(
  BuildContext context,
  String title,
  String detail,
  String action,
) async =>
    await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: Text(title),
        content: Text(detail),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialog, true),
            child: Text(action),
          ),
        ],
      ),
    ) ??
    false;

class AccountScreen extends StatefulWidget {
  final BillState state;
  final ValueChanged<bool>? onProfileTool;
  const AccountScreen({super.key, required this.state, this.onProfileTool});
  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> {
  final cloud = Cloud.instance;
  final email = TextEditingController();
  final password = TextEditingController();
  final name = TextEditingController();
  bool register = false, busy = false, hidden = true;
  String? error;
  @override
  void initState() {
    super.initState();
    name.text = cloud.user?['displayName'] ?? '';
  }

  @override
  void dispose() {
    email.dispose();
    password.dispose();
    name.dispose();
    super.dispose();
  }

  Future<void> run(Future<void> Function() task) async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await task();
    } catch (problem) {
      if (mounted) error = problem.toString();
    } finally {
      await widget.state.switchAccount(cloud.user?['id']);
      if (mounted) {
        if (cloud.signedIn) {
          password.clear();
          name.text = cloud.user?['displayName'] ?? '';
        }
        setState(() => busy = false);
      }
    }
  }

  Future<void> login() async {
    if (email.text.trim().isEmpty || password.text.isEmpty) {
      throw CloudError('Enter your email and password.');
    }
    final data = await cloud.request(
      register ? 'cloud-auth/register' : 'cloud-auth/login',
      anonymous: true,
      body: {
        if (register) 'displayName': name.text.trim(),
        (register ? 'email' : 'identifier'): email.text.trim(),
        'password': password.text,
      },
    );
    await cloud.accept(data);
  }

  Future<void> google() => cloud.googleLogin(
    () async =>
        mounted &&
        await confirm(
          context,
          'Merge accounts?',
          'This Google account is already registered. Combine it with the current account?',
          'Merge',
        ),
  );
  Future<void> phone() async {
    if (cloud.user?['hasGoogle'] != true) {
      throw CloudError(
        'Connect with Google first before using WhatsApp sign-in.',
      );
    }
    await Navigator.push<String>(
      context,
      MaterialPageRoute(
        builder: (_) => const PhoneScreen(account: true, initialWhatsApp: true),
      ),
    );
  }

  Future<void> _unlinkPhone() async {
    if (await confirm(
          context,
          'Unlink phone?',
          'This removes the phone from your account.',
          'Unlink',
        ) &&
        mounted) {
      await run(() async {
        await cloud.request('cloud-auth/link-phone', method: 'DELETE');
        await cloud.refresh();
      });
    }
  }

  Widget action(IconData icon, String title, Future<void> Function() task) =>
      OutlinedButton.icon(
        onPressed: busy ? null : () => run(task),
        icon: Icon(icon),
        label: Text(title),
      );
  @override
  Widget build(BuildContext context) {
    final profile = cloud.user;
    if (profile != null) {
      final displayName = profile['displayName']?.toString().trim() ?? '';
      final emailAddress = profile['email']?.toString().trim() ?? '';
      final phoneNumber = profile['phone']?.toString().trim() ?? '';
      final linked = profile['hasPhone'] == true || phoneNumber.isNotEmpty;
      final tool = widget.onProfileTool;
      return PopScope(
        canPop: !busy,
        child: Theme(
          data: accountTheme,
          child: HouseSpecialAccount(
            name: displayName.isEmpty ? 'My profile' : displayName,
            email: emailAddress,
            phone: phoneNumber,
            googleLinked: profile['hasGoogle'] == true,
            phoneLinked: linked,
            busy: busy,
            error: error,
            onEdit: () => showModalBottomSheet<void>(
              context: context,
              isScrollControlled: true,
              useSafeArea: true,
              backgroundColor: const Color(0xfffcf3dd),
              builder: (_) => Theme(
                data: accountTheme,
                child: EditAccountSheet(
                  name: displayName,
                  email: emailAddress,
                  phone: phoneNumber,
                  save: (next) async {
                    await cloud.request(
                      'cloud-auth/me',
                      method: 'PATCH',
                      body: {'displayName': next},
                    );
                    await cloud.refresh();
                    if (mounted) {
                      setState(() {
                        name.text = cloud.user?['displayName'] ?? next;
                        error = null;
                      });
                    }
                  },
                ),
              ),
            ),
            onCloudBills: () => Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => CloudBills(state: widget.state),
              ),
            ),
            onTool: tool == null
                ? null
                : (vault) {
                    Navigator.pop(context);
                    tool(vault);
                  },
            onGoogle: () => run(google),
            onPhone: linked ? _unlinkPhone : () => run(phone),
            onSignOut: () => run(cloud.logout),
          ),
        ),
      );
    }
    return PopScope(
      canPop: !busy,
      child: Theme(
        data: accountTheme,
        child: Scaffold(
          appBar: AppBar(title: const Text('SplitLedger')),
          body: SafeArea(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 36),
              children: [
                if (widget.onProfileTool != null && !register)
                  Wrap(
                    spacing: 8,
                    children: [
                      for (final vault in [true, false])
                        OutlinedButton.icon(
                          onPressed: busy
                              ? null
                              : () {
                                  Navigator.pop(context);
                                  widget.onProfileTool!(vault);
                                },
                          icon: Icon(
                            vault
                                ? Icons.lock_outline
                                : Icons.restaurant_outlined,
                            size: 17,
                          ),
                          label: Text(
                            vault ? 'Receipt vault' : 'Restaurant mode',
                          ),
                        ),
                    ],
                  ),
                if (busy) const LinearProgressIndicator(),
                if (error != null)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Text(
                      error!,
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  ),
                if (!register)
                  const Center(
                    child: CustomPaint(
                      size: Size(112, 80),
                      painter: BistroPrint(0, tomato),
                    ),
                  ),
                const SizedBox(height: 12),
                Text(
                  register ? 'Create your account' : 'Welcome back',
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    fontFamily: 'LedgerItalic',
                    fontSize: 33,
                    color: ink,
                    letterSpacing: -1.5,
                  ),
                ),
                const SizedBox(height: 6),
                if (!register)
                  const Text(
                    'Keep your shared bills in sync across devices.',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: Color(0xff686560), fontSize: 13),
                  ),
                const SizedBox(height: 26),
                if (register) ...[
                  TextField(
                    controller: name,
                    autofillHints: const [AutofillHints.name],
                    decoration: const InputDecoration(
                      labelText: 'Display name',
                    ),
                  ),
                  const SizedBox(height: 12),
                ],
                TextField(
                  controller: email,
                  autofillHints: const [AutofillHints.email],
                  keyboardType: TextInputType.emailAddress,
                  decoration: const InputDecoration(labelText: 'Email'),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: password,
                  obscureText: hidden,
                  autofillHints: [
                    register
                        ? AutofillHints.newPassword
                        : AutofillHints.password,
                  ],
                  decoration: InputDecoration(
                    labelText: 'Password',
                    suffixIcon: IconButton(
                      onPressed: () => setState(() => hidden = !hidden),
                      icon: Icon(
                        hidden ? Icons.visibility : Icons.visibility_off,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: busy ? null : () => run(login),
                  child: Text(register ? 'Create account' : 'Sign in'),
                ),
                TextButton(
                  onPressed: busy
                      ? null
                      : () => setState(() {
                          register = !register;
                          error = null;
                        }),
                  child: Text(
                    register
                        ? 'Already registered? Sign in'
                        : 'Create an account',
                  ),
                ),
                const Divider(height: 26),
                action(
                  Icons.account_circle_outlined,
                  'Continue with Google',
                  google,
                ),
                const SizedBox(height: 10),
                action(
                  Icons.chat_bubble_outline,
                  'Continue with WhatsApp',
                  phone,
                ),
                TextButton(
                  onPressed: busy ? null : () => Navigator.pop(context),
                  child: const Text('Continue as guest'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class CloudBills extends StatefulWidget {
  final BillState state;
  const CloudBills({super.key, required this.state});
  @override
  State<CloudBills> createState() => _CloudBillsState();
}

class _CloudBillsState extends State<CloudBills> {
  final cloud = Cloud.instance;
  List<Json> bills = [];
  String query = '';
  String? error;
  bool busy = false;
  BillState get state => widget.state;
  @override
  void initState() {
    super.initState();
    run(refresh);
  }

  Future<void> run(Future<void> Function() task) async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await task();
    } catch (problem) {
      error = problem.toString();
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> refresh() async {
    bills = ((await cloud.request('cloud-bill?action=list'))['bills'] as List)
        .cast<Json>();
  }

  Future<void> save() async {
    final bill = state.bill;
    if (bills.any((row) => row['id'] == bill.id) &&
        !await confirm(
          context,
          'Update shared bill?',
          'This replaces the cloud copy with your current changes.',
          'Update',
        )) {
      return;
    }
    final result = await cloud.request(
      'cloud-bill',
      body: {'bill': bill.toJson()},
    );
    if (result['bill'] is Json && identical(bill, state.bill)) {
      state.loadBill(Bill.fromJson(result['bill']));
    }
    if (mounted) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Bill saved to cloud')));
    }
    await refresh();
  }

  Future<void> open(String id) async {
    final result = await cloud.request(
      'cloud-bill?billId=${Uri.encodeQueryComponent(id)}',
    );
    final bill = Bill.fromJson(result['bill']);
    if (!mounted) return;
    if (state.bill.id == id &&
        !await confirm(
          context,
          'Reload cloud copy?',
          'Unsaved changes to this bill will be replaced.',
          'Reload',
        )) {
      return;
    }
    await state.saveNamedDraft();
    state.loadBill(bill);
    if (mounted) Navigator.popUntil(context, (route) => route.isFirst);
  }

  Future<void> remove(String id) async {
    if (!await confirm(
      context,
      'Delete shared bill?',
      'The cloud bill and its vault files may be removed for everyone.',
      'Delete',
    )) {
      return;
    }
    await cloud.request('cloud-bill', method: 'DELETE', body: {'billId': id});
    if (state.bill.id == id) state.newBill();
    await refresh();
  }

  @override
  Widget build(BuildContext context) {
    final matches = bills.where(
      (row) => [
        row['name'],
        for (final person in row['participants'] ?? []) person['name'],
      ].join(' ').toLowerCase().contains(query),
    );
    return Scaffold(
      appBar: AppBar(
        title: const Text('My bills'),
        actions: [
          IconButton(
            onPressed: busy ? null : () => run(refresh),
            tooltip: 'Refresh',
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            FilledButton.icon(
              onPressed: busy || error != null ? null : () => run(save),
              icon: const Icon(Icons.cloud_upload_outlined),
              label: const Text('Save current bill to cloud'),
            ),
            OutlinedButton.icon(
              onPressed: busy
                  ? null
                  : () => run(() async {
                      await state.saveNamedDraft();
                      state.newBill();
                      if (context.mounted) {
                        Navigator.popUntil(context, (route) => route.isFirst);
                      }
                    }),
              icon: const Icon(Icons.add),
              label: const Text('New split'),
            ),
            TextField(
              onChanged: (value) =>
                  setState(() => query = value.trim().toLowerCase()),
              decoration: const InputDecoration(
                prefixIcon: Icon(Icons.search),
                hintText: 'Search bills or people',
              ),
            ),
            if (busy) const LinearProgressIndicator(),
            for (final currency
                in matches.map((row) => row['currency']).toSet())
              balanceCard(
                matches.where((row) => row['currency'] == currency).toList(),
              ),
            if (error != null)
              Text(error!)
            else if (!busy && matches.isEmpty)
              const ListTile(title: Text('No matching bills')),
            for (final row in matches)
              Card(
                child: ExpansionTile(
                  title: Text(
                    row['name'] == ''
                        ? 'Shared bill'
                        : row['name'] ?? 'Shared bill',
                  ),
                  subtitle: Text(
                    '${row['itemCount']} items · ${row['peopleCount']} people\n${summary(row)}',
                  ),
                  children: [
                    for (final person in row['participants'] ?? [])
                      ListTile(
                        title: Text(person['name'] ?? ''),
                        subtitle: Text(
                          'Paid ${money(row, person['paidAmount'])}',
                        ),
                      ),
                    OverflowBar(
                      children: [
                        TextButton(
                          onPressed: busy
                              ? null
                              : () => run(() => remove(row['id'])),
                          child: const Text('Delete'),
                        ),
                        FilledButton(
                          onPressed: busy
                              ? null
                              : () => run(() => open(row['id'])),
                          child: const Text('Open bill'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget balanceCard(List<Json> rows) {
    String total(String field, {int sign = 0}) {
      final values = rows.map((row) => (row[field] as num?) ?? 0);
      final sum = values
          .where((value) => sign == 0 || value.sign == sign)
          .fold<num>(0, (sum, value) => sum + value);
      return money(rows.first, sum.abs());
    }

    return Card(
      color: AppColors.surfaceElevated,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              '${rows.length} bills · ${rows.first['currency']}',
              style: const TextStyle(color: AppColors.mintSage),
            ),
            Text(
              total('billTotal'),
              style: Theme.of(context).textTheme.headlineMedium,
            ),
            Wrap(
              spacing: 18,
              runSpacing: 8,
              children: [
                Text('Your share  ${total('userShare')}'),
                Text('Paid  ${total('userPaid')}'),
                Text(
                  'Collect  ${total('userNet', sign: 1)}',
                  style: const TextStyle(color: AppColors.mintSage),
                ),
                Text(
                  'Owe  ${total('userNet', sign: -1)}',
                  style: const TextStyle(color: AppColors.honeyYellow),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  String money(Json row, num? amount) => formatMoney(
    amount?.toInt() ?? 0,
    CurrencyCodeExtension.fromString(row['currency'] ?? 'INR'),
  );
  String summary(Json row) {
    final net = (row['userNet'] as num?) ?? 0;
    return '${money(row, row['billTotal'])} · ${net == 0
        ? 'Settled'
        : net < 0
        ? 'You owe ${money(row, -net)}'
        : 'You collect ${money(row, net)}'}';
  }
}
