import 'package:flutter/material.dart';
import 'services/storage_service.dart';
import 'services/cloud.dart';
import 'services/vision_api_service.dart';
import 'state/bill_state.dart';
import 'theme/app_theme.dart';
import 'widgets/dashboard/dashboard_screen.dart';
import 'widgets/fresh_print.dart';
import 'widgets/welcome_screen.dart';

export 'widgets/dashboard/dashboard_screen.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const _Startup());
}

Future<SplitLedgerApp> _restoreApp() async {
  final storage = await StorageService.init();
  final billState = BillState(storage);
  try {
    await Cloud.instance.restore().timeout(const Duration(seconds: 4));
    await billState.switchAccount(Cloud.instance.user?['id']);
  } catch (_) {
    debugPrint('Cloud unavailable. Local bills remain available.');
  }
  final visionService = VisionApiService();

  return SplitLedgerApp(
    welcome: !Cloud.instance.signedIn && storage.loadDraft() == null,
    storage: storage,
    billState: billState,
    visionService: visionService,
  );
}

class _Startup extends StatefulWidget {
  const _Startup();

  @override
  State<_Startup> createState() => _StartupState();
}

class _StartupState extends State<_Startup> {
  late Future<SplitLedgerApp> app = _restoreApp();

  @override
  Widget build(BuildContext context) => FutureBuilder<SplitLedgerApp>(
    future: app,
    builder: (context, snapshot) {
      if (snapshot.connectionState == ConnectionState.done &&
          snapshot.hasError) {
        return MaterialApp(
          debugShowCheckedModeBanner: false,
          home: Scaffold(
            body: Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Text('Couldn’t open your local bills.'),
                  FilledButton(
                    onPressed: () => setState(() => app = _restoreApp()),
                    child: const Text('Try again'),
                  ),
                ],
              ),
            ),
          ),
        );
      }
      return FreshPrint(child: snapshot.data);
    },
  );
}

class SplitLedgerApp extends StatelessWidget {
  final bool welcome;
  final StorageService storage;
  final BillState billState;
  final VisionApiService visionService;

  const SplitLedgerApp({
    super.key,
    this.welcome = false,
    required this.storage,
    required this.billState,
    required this.visionService,
  });

  @override
  Widget build(BuildContext context) {
    final dashboard = DashboardScreen(
      fromWelcome: welcome,
      storage: storage,
      state: billState,
      visionService: visionService,
    );
    return MaterialApp(
      title: 'SplitLedger',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.darkTheme,
      home: welcome
          ? WelcomeScreen(state: billState, dashboard: dashboard)
          : dashboard,
    );
  }
}
