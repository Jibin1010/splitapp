import 'package:flutter_test/flutter_test.dart';
import 'package:automate/main.dart';

void main() {
  testWidgets('AutomateWhatsAppApp renders main screen', (WidgetTester tester) async {
    await tester.pumpWidget(const AutomateWhatsAppApp());

    expect(find.text('Automate WhatsApp'), findsOneWidget);
    expect(find.text('Background Mode: OFF'), findsOneWidget);
  });
}
