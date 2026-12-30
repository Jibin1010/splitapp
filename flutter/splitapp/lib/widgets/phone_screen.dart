import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/cloud.dart';
import 'receipt_art.dart';

class PhoneScreen extends StatefulWidget {
  final bool account;
  final String phone;
  final bool initialWhatsApp;
  const PhoneScreen({
    super.key,
    this.account = false,
    this.phone = '',
    this.initialWhatsApp = true,
  });
  @override
  State<PhoneScreen> createState() => _PhoneScreenState();
}

class _PhoneScreenState extends State<PhoneScreen> {
  final cloud = Cloud.instance;
  late final phone = TextEditingController(
    text: widget.phone.isEmpty ? '+91' : widget.phone,
  );
  final code = TextEditingController();
  bool busy = false;
  late bool whatsapp = widget.initialWhatsApp;
  Json? challenge;
  String? error;
  @override
  void dispose() {
    phone.dispose();
    code.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final number = phone.text.replaceAll(RegExp(r'[\s()-]'), '');
      if (!RegExp(r'^\+[1-9]\d{7,14}$').hasMatch(number)) {
        throw CloudError('Include the country code, e.g. +91.');
      }
      final current = challenge;
      if (current == null) {
        final ccMatch = RegExp(r'^\+(\d{1,3})').firstMatch(number);
        final countryCode = ccMatch?.group(1) ?? '91';
        final isLoginMode = widget.account && !cloud.signedIn;
        final result = await cloud.request(
          whatsapp ? 'wa/otp/start' : 'phone-verification/challenges',
          worker: whatsapp,
          anonymous: !widget.account || isLoginMode,
          body: {
            'phone': number,
            'countryCode': countryCode,
            'channel': whatsapp ? 'whatsapp' : 'telegram',
            if (whatsapp) 'mode': isLoginMode ? 'login' : 'link',
            if (cloud.user?['displayName'] != null)
              'displayName': cloud.user!['displayName'],
          },
        );
        if (!mounted) return;
        challenge = result;
        if (!whatsapp) await openTelegram();
        return;
      }
      final id = current['challengeId'];
      final result = whatsapp
          ? await cloud.request(
              'wa/otp/verify',
              worker: true,
              anonymous: !widget.account,
              body: {
                'challengeId': id,
                'claimToken': current['claimToken'],
                'otp': code.text.trim(),
              },
            )
          : await cloud.request(
              'phone-verification/challenges/$id',
              anonymous: !widget.account,
            );
      if (whatsapp
          ? result['success'] != true
          : result['status'] != 'verified') {
        throw CloudError(
          'Verification status: ${result['status'] ?? 'pending'}. Check your messages and try again.',
        );
      }
      final verified =
          (result['phoneNumber'] ??
                  result['user']?['phone'] ??
                  current['e164'] ??
                  number)
              as String;
      if (widget.account) {
        if (!cloud.signedIn) {
          await cloud.accept(result);
        } else {
          if (!whatsapp) {
            await cloud.request(
              'cloud-auth/link-phone',
              body: {'phone': verified, 'challengeId': id},
            );
          }
          await cloud.refresh();
          if (cloud.user?['phone'] != verified) {
            throw CloudError('The account has not confirmed this phone yet.');
          }
        }
      }
      if (mounted) Navigator.pop(context, verified);
    } catch (problem) {
      if (mounted) setState(() => error = problem.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> openTelegram() async {
    final uri = Uri.parse(challenge?['telegramUrl'] ?? '');
    if (uri.scheme != 'https' ||
        uri.host != 't.me' ||
        !await launchUrl(uri, mode: LaunchMode.externalApplication)) {
      throw CloudError('Unable to open Telegram.');
    }
  }

  Future<void> cancel() async {
    final id = challenge?['challengeId'];
    if (id == null) return;
    try {
      await cloud.request(
        whatsapp ? 'wa/otp/cancel' : 'phone-verification/challenges/$id/cancel',
        worker: whatsapp,
        anonymous: !widget.account,
        body: {'challengeId': id, 'reason': 'user_cancelled'},
      );
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) => PopScope<String>(
    onPopInvokedWithResult: (popped, result) {
      if (popped && result == null) cancel();
    },
    child: Theme(
      data: accountTheme,
      child: Scaffold(
        appBar: AppBar(title: const Text('Verify phone')),
        body: SafeArea(
          child: ListView(
            padding: const EdgeInsets.all(20),
            children: [
              SegmentedButton<bool>(
                segments: const [
                  ButtonSegment(value: true, label: Text('WhatsApp')),
                  ButtonSegment(value: false, label: Text('Telegram')),
                ],
                selected: {whatsapp},
                onSelectionChanged: busy || challenge != null
                    ? null
                    : (choice) => setState(() => whatsapp = choice.first),
              ),
              const SizedBox(height: 22),
              TextField(
                controller: phone,
                enabled: !busy && challenge == null,
                keyboardType: TextInputType.phone,
                decoration: const InputDecoration(
                  labelText: 'Phone with country code',
                ),
              ),
              if (challenge != null && whatsapp) ...[
                const SizedBox(height: 12),
                Text(
                  'Enter the 6-digit code sent to ${challenge?['e164'] ?? phone.text.trim()} on WhatsApp.',
                  style: const TextStyle(
                    color: Color(0xff686560),
                    fontSize: 13,
                  ),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: code,
                  keyboardType: TextInputType.number,
                  maxLength: 6,
                  autofillHints: const [AutofillHints.oneTimeCode],
                  decoration: const InputDecoration(
                    labelText: '6-digit WhatsApp code',
                  ),
                ),
              ],
              if (challenge != null && !whatsapp) ...[
                const Text(
                  'Start the Telegram bot, share your contact, then return here.',
                ),
                TextButton(
                  onPressed: () async {
                    try {
                      await openTelegram();
                    } catch (problem) {
                      if (mounted) setState(() => error = problem.toString());
                    }
                  },
                  child: const Text('Open Telegram'),
                ),
              ],
              if (error != null)
                Text(
                  error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              const SizedBox(height: 20),
              FilledButton(
                onPressed: busy ? null : submit,
                child: Text(
                  busy
                      ? 'Please wait…'
                      : challenge == null
                      ? (whatsapp ? 'Send WhatsApp code' : 'Continue')
                      : whatsapp
                      ? 'Verify code'
                      : 'Check verification',
                ),
              ),
              if (challenge != null)
                TextButton(
                  onPressed: busy
                      ? null
                      : () async {
                          await cancel();
                          if (mounted) {
                            setState(() {
                              challenge = null;
                              error = null;
                              code.clear();
                            });
                          }
                        },
                  child: const Text('Cancel and start over'),
                ),
            ],
          ),
        ),
      ),
    ),
  );
}
