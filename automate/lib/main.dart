import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

void main() {
  runApp(const AutomateWhatsAppApp());
}

class AutomateWhatsAppApp extends StatelessWidget {
  const AutomateWhatsAppApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Automate WA',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF075E54)),
        useMaterial3: true,
      ),
      home: const WhatsAppSenderPage(),
    );
  }
}

class WhatsAppSenderPage extends StatefulWidget {
  const WhatsAppSenderPage({super.key});

  @override
  State<WhatsAppSenderPage> createState() => _WhatsAppSenderPageState();
}

class _WhatsAppSenderPageState extends State<WhatsAppSenderPage>
    with WidgetsBindingObserver {
  static const _channel = MethodChannel('com.example.automate/whatsapp');

  final _countryCodeController = TextEditingController(text: '91');
  final _phoneController = TextEditingController(text: '9207293021');
  final _messageController = TextEditingController(
    text: 'Hello! This is an automated test message.',
  );
  final _serverUrlController = TextEditingController();

  bool _accessibilityEnabled = false;
  bool _whatsAppInstalled = false;
  bool _overlayPermission = false;
  bool _batteryOptIgnored = false;
  bool _autoReturn = true;
  bool _isSending = false;
  bool _bgServiceRunning = false;
  String _bgServiceStatus = 'Stopped';
  int _bgJobsProcessed = 0;
  bool _fcmConfigured = false;
  bool _fcmRegistered = false;
  bool _fcmRegistering = false;
  String _lastFcmJob = '';
  final _random = Random();
  String _statusText = 'Ready';
  final List<String> _logs = [];
  Timer? _statusTimer;
  Timer? _bgStatusTimer;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refreshStatus();
    _loadServerUrl();
  }

  @override
  void dispose() {
    _statusTimer?.cancel();
    _bgStatusTimer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    _countryCodeController.dispose();
    _phoneController.dispose();
    _messageController.dispose();
    _serverUrlController.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _refreshStatus();
    }
  }

  void _addLog(String entry) {
    final now = TimeOfDay.now();
    final hh = now.hour.toString().padLeft(2, '0');
    final mm = now.minute.toString().padLeft(2, '0');
    setState(() {
      _logs.insert(0, '[$hh:$mm] $entry');
      if (_logs.length > 30) _logs.removeLast();
    });
  }

  Future<void> _loadServerUrl() async {
    try {
      final url = await _channel.invokeMethod<String>('getServerUrl') ?? '';
      _serverUrlController.text = url.isNotEmpty
          ? url
          : 'https://wa-automate-api.wa-automate-worker.workers.dev';
    } catch (_) {
      _serverUrlController.text =
          'https://wa-automate-api.wa-automate-worker.workers.dev';
    }
  }

  Future<void> _refreshStatus() async {
    try {
      final perms = await _channel.invokeMapMethod<String, dynamic>(
        'getAllPermissionStatus',
      );
      final last = await _channel.invokeMapMethod<String, dynamic>(
        'getLastStatus',
      );
      final bgStatus = await _channel.invokeMapMethod<String, dynamic>(
        'getBackgroundServiceStatus',
      );
      final fcmStatus = await _channel.invokeMapMethod<String, dynamic>(
        'getFcmStatus',
      );

      if (!mounted) return;
      setState(() {
        if (perms != null) {
          _accessibilityEnabled = perms['accessibility'] as bool? ?? false;
          _overlayPermission = perms['overlay'] as bool? ?? false;
          _batteryOptIgnored =
              perms['batteryOptimizationIgnored'] as bool? ?? false;
          _whatsAppInstalled = perms['whatsAppInstalled'] as bool? ?? false;
        }
        if (last != null) {
          final status = last['status'] as String? ?? 'Idle';
          final pending = last['isPending'] as bool? ?? false;
          _statusText = status;
          _isSending = pending;
        }
        if (bgStatus != null) {
          _bgServiceRunning = bgStatus['running'] as bool? ?? false;
          _bgServiceStatus =
              bgStatus['lastPollStatus'] as String? ?? 'Stopped';
          _bgJobsProcessed = bgStatus['jobsProcessed'] as int? ?? 0;
        }
        if (fcmStatus != null) {
          _fcmConfigured = fcmStatus['configured'] as bool? ?? false;
          _fcmRegistered = fcmStatus['registered'] as bool? ?? false;
          _lastFcmJob = fcmStatus['lastFcmJob'] as String? ?? '';
        }
      });

      // Start bg status polling if service is running
      if (_bgServiceRunning && _bgStatusTimer == null) {
        _startBgStatusPolling();
      } else if (!_bgServiceRunning) {
        _bgStatusTimer?.cancel();
        _bgStatusTimer = null;
      }
    } on PlatformException catch (e) {
      _addLog('Status check error: ${e.message}');
    }
  }

  void _startBgStatusPolling() {
    _bgStatusTimer?.cancel();
    _bgStatusTimer = Timer.periodic(const Duration(seconds: 3), (_) async {
      try {
        final bgStatus = await _channel.invokeMapMethod<String, dynamic>(
          'getBackgroundServiceStatus',
        );
        if (!mounted) return;
        setState(() {
          _bgServiceRunning = bgStatus?['running'] as bool? ?? false;
          _bgServiceStatus =
              bgStatus?['lastPollStatus'] as String? ?? 'Stopped';
          _bgJobsProcessed = bgStatus?['jobsProcessed'] as int? ?? 0;
        });
        if (!_bgServiceRunning) {
          _bgStatusTimer?.cancel();
          _bgStatusTimer = null;
        }
      } catch (_) {}
    });
  }

  Future<void> _openAccessibilitySettings() async {
    try {
      await _channel.invokeMethod('openAccessibilitySettings');
    } on PlatformException catch (e) {
      _addLog('Could not open settings: ${e.message}');
    }
  }

  Future<void> _requestOverlayPermission() async {
    try {
      await _channel.invokeMethod('requestOverlayPermission');
    } on PlatformException catch (e) {
      _addLog('Could not open overlay settings: ${e.message}');
    }
  }

  Future<void> _requestBatteryExemption() async {
    try {
      await _channel.invokeMethod('requestBatteryOptimizationExemption');
    } on PlatformException catch (e) {
      _addLog('Could not request battery exemption: ${e.message}');
    }
  }

  Future<void> _registerFcm() async {
    final url = _serverUrlController.text.trim();
    if (url.isEmpty) {
      _showSnack('Enter your Vercel server URL first');
      return;
    }
    setState(() => _fcmRegistering = true);
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>(
        'registerFcmWithServer',
        {'serverUrl': url},
      );
      final ok = res?['ok'] as bool? ?? false;
      final detail = res?['detail'] as String? ?? '';
      if (!mounted) return;
      setState(() {
        _fcmRegistered = ok;
        _fcmRegistering = false;
      });
      _addLog(ok ? 'FCM registered → $url' : 'FCM registration failed: $detail');
      _showSnack(ok ? 'FCM Push Ready!' : 'Registration failed: $detail');
    } on PlatformException catch (e) {
      if (!mounted) return;
      setState(() => _fcmRegistering = false);
      _addLog('FCM error: ${e.message}');
      _showSnack(e.message ?? 'FCM setup required');
    }
  }

  Future<void> _toggleBackgroundService() async {
    if (_bgServiceRunning) {
      // Stop
      try {
        await _channel.invokeMethod('stopBackgroundService');
        _addLog('Background service stopped');
        setState(() {
          _bgServiceRunning = false;
          _bgServiceStatus = 'Stopped';
        });
        _bgStatusTimer?.cancel();
        _bgStatusTimer = null;
      } catch (e) {
        _addLog('Failed to stop service: $e');
      }
    } else {
      // Start
      final url = _serverUrlController.text.trim();
      if (url.isEmpty) {
        _showSnack('Enter your Vercel server URL first');
        return;
      }

      // Check all permissions
      if (!_accessibilityEnabled) {
        _showSnack('Enable Accessibility Service first');
        return;
      }
      if (!_overlayPermission) {
        _showSnack('Enable "Display over other apps" first');
        return;
      }

      try {
        await _channel.invokeMethod('startBackgroundService', {
          'serverUrl': url,
        });
        _addLog('Background service started → $url');
        setState(() {
          _bgServiceRunning = true;
          _bgServiceStatus = 'Starting...';
        });
        _startBgStatusPolling();
      } on PlatformException catch (e) {
        _addLog('Failed to start service: ${e.message}');
        _showSnack(e.message ?? 'Failed to start background service');
      }
    }
  }

  String _formatPhoneNumber(String rawPhone, String rawCountry) {
    final digits = rawPhone.replaceAll(RegExp(r'[^0-9]'), '');
    final country = rawCountry.replaceAll(RegExp(r'[^0-9]'), '');
    if (rawPhone.trim().startsWith('+') || digits.length > 10) {
      return digits;
    }
    if (digits.length == 10 && country.isNotEmpty) {
      return '$country$digits';
    }
    return digits;
  }

  Future<void> _sendMessage() async {
    final phone = _formatPhoneNumber(
      _phoneController.text,
      _countryCodeController.text,
    );
    final message = _messageController.text.trim();

    if (phone.isEmpty) {
      _showSnack('Please enter a valid phone number.');
      return;
    }
    if (message.isEmpty) {
      _showSnack('Please enter a message to send.');
      return;
    }
    if (!_whatsAppInstalled) {
      _showSnack('WhatsApp is not installed on this device.');
      return;
    }
    if (!_accessibilityEnabled) {
      _showSnack(
        'Enable "Automate WhatsApp Sender" in Accessibility Settings first.',
      );
    }

    final searchDelayMs = 4000 + _random.nextInt(3001);
    final searchDelaySec = (searchDelayMs / 1000.0).toStringAsFixed(1);

    setState(() {
      _isSending = true;
      _statusText = 'Searching +$phone (delay ${searchDelaySec}s)...';
    });
    _addLog('Searching +$phone (random delay ${searchDelaySec}s)');

    try {
      await Future.delayed(Duration(milliseconds: searchDelayMs));
      if (!mounted) return;
      await _channel.invokeMethod('sendMessage', {
        'phone': phone,
        'message': message,
        'autoReturn': _autoReturn,
        'sendDelayMs': 2000,
        'returnDelayMs': 2000,
      });

      _statusTimer?.cancel();
      _statusTimer = Timer.periodic(const Duration(milliseconds: 800), (
        timer,
      ) async {
        final last = await _channel.invokeMapMethod<String, dynamic>(
          'getLastStatus',
        );
        if (last == null || !mounted) return;
        final pending = last['isPending'] as bool? ?? false;
        final status = last['status'] as String? ?? '';
        setState(() {
          _statusText = status;
          _isSending = pending;
        });
        if (!pending) {
          timer.cancel();
          _addLog(status);
        }
      });
    } on PlatformException catch (e) {
      setState(() {
        _isSending = false;
        _statusText = 'Error: ${e.message}';
      });
      _addLog('Error: ${e.message}');
      _showSnack(e.message ?? 'Failed to launch WhatsApp');
    }
  }

  void _showSnack(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  int get _permissionCount {
    int count = 0;
    if (_accessibilityEnabled) count++;
    if (_overlayPermission) count++;
    if (_batteryOptIgnored) count++;
    return count;
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Automate WhatsApp'),
        backgroundColor: cs.primary,
        foregroundColor: cs.onPrimary,
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh),
            tooltip: 'Refresh status',
            onPressed: _refreshStatus,
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // ── Background Mode Section ──
          Card(
            color: _bgServiceRunning
                ? Colors.blue.shade50
                : cs.surfaceContainerHighest,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(
                        _bgServiceRunning
                            ? Icons.cloud_done
                            : Icons.cloud_off,
                        color: _bgServiceRunning
                            ? Colors.blue.shade700
                            : Colors.grey,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _bgServiceRunning
                              ? 'Background Mode: ACTIVE'
                              : 'Background Mode: OFF',
                          style: const TextStyle(
                            fontWeight: FontWeight.bold,
                            fontSize: 15,
                          ),
                        ),
                      ),
                      if (_bgServiceRunning)
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 2,
                          ),
                          decoration: BoxDecoration(
                            color: Colors.blue.shade700,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Text(
                            '$_bgJobsProcessed sent',
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 11,
                            ),
                          ),
                        ),
                    ],
                  ),
                  if (_bgServiceRunning) ...[
                    const SizedBox(height: 6),
                    Text(
                      _bgServiceStatus,
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                  const SizedBox(height: 10),
                  TextField(
                    controller: _serverUrlController,
                    enabled: !_bgServiceRunning,
                    decoration: const InputDecoration(
                      labelText: 'Cloudflare Worker URL',
                      hintText: 'https://wa-automate-api.wa-automate-worker.workers.dev',
                      border: OutlineInputBorder(),
                      prefixIcon: Icon(Icons.link),
                      isDense: true,
                    ),
                    keyboardType: TextInputType.url,
                    style: const TextStyle(fontSize: 13),
                  ),
                  const SizedBox(height: 10),
                  // Primary: FCM Wake-up Push (WhatsApp model)
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: _fcmRegistered
                          ? Colors.green.shade50
                          : Colors.amber.shade50,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(
                        color: _fcmRegistered
                            ? Colors.green.shade300
                            : Colors.amber.shade300,
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Icon(
                              _fcmRegistered
                                  ? Icons.bolt
                                  : (_fcmConfigured
                                      ? Icons.notifications_active_outlined
                                      : Icons.info_outline),
                              size: 18,
                              color: _fcmRegistered
                                  ? Colors.green.shade700
                                  : Colors.amber.shade800,
                            ),
                            const SizedBox(width: 6),
                            Expanded(
                              child: Text(
                                _fcmRegistered
                                    ? 'FCM Wake-Up Push: READY (Zero Battery)'
                                    : (_fcmConfigured
                                        ? 'FCM Ready to Register'
                                        : 'FCM Needs google-services.json'),
                                style: const TextStyle(
                                  fontWeight: FontWeight.bold,
                                  fontSize: 12.5,
                                ),
                              ),
                            ),
                          ],
                        ),
                        if (_lastFcmJob.isNotEmpty) ...[
                          const SizedBox(height: 4),
                          Text(
                            'Last push: $_lastFcmJob',
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                        ],
                        const SizedBox(height: 8),
                        SizedBox(
                          width: double.infinity,
                          child: FilledButton.icon(
                            onPressed: _fcmRegistering ? null : _registerFcm,
                            icon: Icon(
                              _fcmRegistered ? Icons.sync : Icons.bolt,
                              size: 18,
                            ),
                            label: Text(
                              _fcmRegistering
                                  ? 'Registering...'
                                  : (_fcmRegistered
                                      ? 'Re-register FCM Push'
                                      : 'Enable FCM Wake-Up Push'),
                            ),
                            style: FilledButton.styleFrom(
                              backgroundColor: Colors.green.shade700,
                              foregroundColor: Colors.white,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 8),
                  // Secondary: Fallback Foreground Polling
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      onPressed: _toggleBackgroundService,
                      icon: Icon(
                        _bgServiceRunning ? Icons.stop : Icons.play_arrow,
                      ),
                      label: Text(
                        _bgServiceRunning
                            ? 'Stop Fallback Polling'
                            : 'Start Fallback Polling',
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),

          const SizedBox(height: 12),

          // ── Permissions Card ──
          Card(
            color: _permissionCount == 3
                ? Colors.green.shade50
                : Colors.orange.shade50,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(
                        _permissionCount == 3
                            ? Icons.check_circle
                            : Icons.warning_amber_rounded,
                        color: _permissionCount == 3
                            ? Colors.green.shade700
                            : Colors.orange.shade800,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'Permissions: $_permissionCount/3 granted',
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'WhatsApp: ${_whatsAppInstalled ? "✓" : "✗"}',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                  const SizedBox(height: 8),
                  _permissionRow(
                    'Accessibility Service',
                    _accessibilityEnabled,
                    _openAccessibilitySettings,
                  ),
                  _permissionRow(
                    'Display Over Other Apps',
                    _overlayPermission,
                    _requestOverlayPermission,
                  ),
                  _permissionRow(
                    'Battery Optimization Exempt',
                    _batteryOptIgnored,
                    _requestBatteryExemption,
                  ),
                ],
              ),
            ),
          ),

          const SizedBox(height: 16),
          const Divider(),
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Text(
              'Manual Send',
              style: Theme.of(context).textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.bold,
              ),
            ),
          ),

          // ── Manual Send Section ──
          Row(
            children: [
              SizedBox(
                width: 90,
                child: TextField(
                  controller: _countryCodeController,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(
                    labelText: 'Code',
                    prefixText: '+',
                    border: OutlineInputBorder(),
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: TextField(
                  controller: _phoneController,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(
                    labelText: 'Phone Number',
                    hintText: '9207293021',
                    border: OutlineInputBorder(),
                    prefixIcon: Icon(Icons.phone),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _messageController,
            maxLines: 3,
            decoration: const InputDecoration(
              labelText: 'Message',
              hintText: 'Type the message to send...',
              border: OutlineInputBorder(),
              alignLabelWithHint: true,
            ),
          ),
          const SizedBox(height: 8),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Auto-return to app after sending'),
            value: _autoReturn,
            onChanged: (v) => setState(() => _autoReturn = v),
          ),
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text(
              'Search delay: random 4.0s – 7.0s',
              style: Theme.of(context).textTheme.bodySmall,
            ),
          ),
          const SizedBox(height: 8),
          FilledButton.icon(
            onPressed: _isSending ? null : _sendMessage,
            icon: _isSending
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.send),
            label: Text(
              _isSending ? 'Sending...' : 'Search & Send on WhatsApp',
            ),
            style: FilledButton.styleFrom(
              padding: const EdgeInsets.symmetric(vertical: 14),
            ),
          ),
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: cs.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Row(
              children: [
                const Icon(Icons.info_outline, size: 18),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Status: $_statusText',
                    style: const TextStyle(fontWeight: FontWeight.w500),
                  ),
                ),
              ],
            ),
          ),
          if (_logs.isNotEmpty) ...[
            const SizedBox(height: 16),
            Text(
              'Activity Log',
              style: Theme.of(context).textTheme.titleSmall,
            ),
            const SizedBox(height: 6),
            ..._logs.map(
              (log) => Padding(
                padding: const EdgeInsets.symmetric(vertical: 2),
                child: Text(
                  log,
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _permissionRow(String label, bool granted, VoidCallback onFix) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        children: [
          Icon(
            granted ? Icons.check_circle_outline : Icons.error_outline,
            size: 18,
            color: granted ? Colors.green.shade700 : Colors.red.shade700,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              label,
              style: TextStyle(
                fontSize: 13,
                color: granted ? Colors.green.shade900 : Colors.red.shade900,
              ),
            ),
          ),
          if (!granted)
            TextButton(
              onPressed: onFix,
              style: TextButton.styleFrom(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                minimumSize: Size.zero,
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
              child: const Text('Fix', style: TextStyle(fontSize: 12)),
            ),
        ],
      ),
    );
  }
}
