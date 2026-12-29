import 'package:flutter/material.dart';
import '../state/bill_state.dart';
import 'receipt_art.dart';
import 'receipt_rail.dart';
import 'package:flutter/services.dart';
import 'account_screen.dart';

class WelcomeScreen extends StatelessWidget {
  final BillState state;
  final Widget dashboard;
  const WelcomeScreen({
    super.key,
    required this.state,
    required this.dashboard,
  });
  @override
  Widget build(BuildContext context) {
    void enter() => Navigator.pushReplacement(
      context,
      MaterialPageRoute(builder: (_) => dashboard),
    );
    Future<void> signIn() async {
      await Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => AccountScreen(state: state)),
      );
      if (context.mounted) enter();
    }

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.dark,
      child: Scaffold(
        backgroundColor: paper,
        body: SafeArea(
          child: LayoutBuilder(
            builder: (context, bounds) {
              final short = bounds.maxHeight < 730;
              return SingleChildScrollView(
                child: ConstrainedBox(
                  constraints: BoxConstraints(minHeight: bounds.maxHeight),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                    children: [
                      Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 24,
                          vertical: 8,
                        ),
                        child: Row(
                          children: [
                            const Expanded(
                              child: Align(
                                alignment: Alignment.centerLeft,
                                child: FittedBox(child: LedgerMark()),
                              ),
                            ),
                            TextButton(
                              onPressed: signIn,
                              style: TextButton.styleFrom(foregroundColor: ink),
                              child: const Text(
                                'Sign in',
                                style: TextStyle(fontWeight: FontWeight.w800),
                              ),
                            ),
                          ],
                        ),
                      ),
                      SizedBox(height: short ? 8 : 22),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 20),
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Column(
                            children: [
                              Text(
                                'Split the bill.',
                                style: TextStyle(
                                  color: ink,
                                  fontSize: short ? 49 : 57,
                                  fontWeight: FontWeight.w800,
                                  letterSpacing: -3.3,
                                  height: 1.1,
                                ),
                              ),
                              Text(
                                'Keep the joy.',
                                style: TextStyle(
                                  fontFamily: 'LedgerItalic',
                                  fontSize: short ? 52 : 61,
                                  color: tomato,
                                  height: 1.04,
                                  letterSpacing: -3,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                      SizedBox(height: short ? 22 : 36),
                      SizedBox(
                        height: (bounds.maxHeight * .39).clamp(220.0, 370.0),
                        child: const ReceiptRail(autoplay: true),
                      ),
                      Text(
                        'SWIPE TO BROWSE   /   TAP TO FLIP',
                        style: typewriter.copyWith(
                          fontSize: 10,
                          color: const Color(0xff64635b),
                        ),
                      ),
                      SizedBox(height: short ? 18 : 32),
                      Container(
                        constraints: const BoxConstraints(maxWidth: 460),
                        padding: const EdgeInsets.symmetric(horizontal: 24),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            FilledButton(
                              onPressed: () {
                                state.newBill();
                                enter();
                              },
                              style: FilledButton.styleFrom(
                                backgroundColor: ink,
                                foregroundColor: paper,
                                minimumSize: const Size(0, 60),
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 22,
                                ),
                              ),
                              child: const Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      'Start a new split',
                                      style: TextStyle(
                                        fontWeight: FontWeight.w700,
                                        fontSize: 16,
                                      ),
                                    ),
                                  ),
                                  Icon(Icons.arrow_forward_rounded),
                                ],
                              ),
                            ),
                            TextButton(
                              onPressed: enter,
                              style: TextButton.styleFrom(foregroundColor: ink),
                              child: const Text(
                                'Explore a sample bill',
                                style: TextStyle(fontWeight: FontWeight.w700),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 8),
                    ],
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}

class LedgerMark extends StatelessWidget {
  final Color color;
  const LedgerMark({super.key, this.color = ink});
  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      Transform.rotate(
        angle: -.14,
        child: Container(
          width: 29,
          height: 32,
          decoration: BoxDecoration(
            color: tomato,
            borderRadius: BorderRadius.circular(8),
          ),
          child: const Icon(
            Icons.receipt_long_rounded,
            color: Colors.white,
            size: 21,
          ),
        ),
      ),
      const SizedBox(width: 9),
      Text(
        'SplitLedger',
        style: TextStyle(
          color: color,
          fontSize: 22,
          fontWeight: FontWeight.w800,
          letterSpacing: -1.2,
        ),
      ),
    ],
  );
}
