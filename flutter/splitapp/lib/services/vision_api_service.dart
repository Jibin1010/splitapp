import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;
import '../core/vision_parser.dart';
import '../models/vision_types.dart';
import 'vision_fallback.dart';

export 'vision_fallback.dart';

class VisionApiService {
  static const String defaultBaseUrl = 'https://integrate.api.nvidia.com/v1';
  // Always route receipt OCR to Cloudflare edge Worker (never Vercel) unless overridden.
  static const String defaultProxyUrl = String.fromEnvironment(
    'VISION_URL',
    defaultValue:
        'https://splitledger-vision-proxy.wa-automate-worker.workers.dev',
  );
  static const String systemPrompt = visionSystemPrompt;

  // Persistent HTTP client reuses TCP+TLS keep-alive socket across scans (-300 to -900ms)
  static final http.Client _sharedClient = http.Client();

  final String? apiKey;
  final String apiBaseUrl;
  final String proxyBaseUrl;

  VisionApiService({
    this.apiKey,
    this.apiBaseUrl = defaultBaseUrl,
    this.proxyBaseUrl = defaultProxyUrl,
  });

  /// Warms TCP+TLS connection to Cloudflare edge before user picks/captures a receipt.
  void prewarm() {
    unawaited(
      _sharedClient
          .get(Uri.parse('$proxyBaseUrl/health'))
          .timeout(const Duration(seconds: 4))
          .then<void>((_) {}, onError: (_) {}),
    );
  }

  /// Sends raw binary image bytes directly to Cloudflare Worker (zero +33% base64 bloat).
  Future<VisionApiResponse> analyzeReceiptBytes({
    required List<int> bytes,
    String mimeType = 'image/jpeg',
    Duration timeout = const Duration(seconds: 45),
  }) async {
    try {
      final url = Uri.parse('$proxyBaseUrl/api/vision');
      final res = await _sharedClient
          .post(url, headers: {'Content-Type': mimeType}, body: bytes)
          .timeout(timeout);
      final parsed = _parseProxyHttpResponse(res, 'cloudflare-edge');
      if (parsed != null) return parsed;
      return const VisionApiResponse(
        ok: false,
        errorCode: 'unavailable',
        errorMessage:
            'Scanning service unavailable. Keep this photo and retry shortly.',
      );
    } on TimeoutException {
      return const VisionApiResponse(
        ok: false,
        errorCode: 'timeout',
        errorMessage: 'Scan timed out. Retry in a moment.',
      );
    } on http.ClientException {
      return const VisionApiResponse(
        ok: false,
        errorCode: 'network',
        errorMessage:
            'Can’t reach the scanner. Check your connection and retry.',
      );
    } catch (_) {
      return const VisionApiResponse(
        ok: false,
        errorCode: 'unavailable',
        errorMessage:
            'Scanning service unavailable. Keep this photo and retry shortly.',
      );
    }
  }

  VisionApiResponse? _parseProxyHttpResponse(
    http.Response res,
    String fallbackModel,
  ) {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      final data =
          jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
      if (data['ok'] == true) {
        final itemsRaw = data['detectedItems'] as List<dynamic>? ?? [];
        final items = itemsRaw
            .map((e) => DetectedBillItem.fromJson(e as Map<String, dynamic>))
            .toList();
        if (data['rawText']?.toString().trim() == demoReceiptText.trim() ||
            data['description'] ==
                'Extracted 2 food products from Duniyav Bir sample receipt.') {
          return const VisionApiResponse(ok: false, errorCode: 'unavailable');
        }
        if (items.isEmpty) {
          return const VisionApiResponse(ok: false, errorCode: 'empty');
        }
        return VisionApiResponse(
          ok: true,
          model: data['model']?.toString() ?? fallbackModel,
          fallbackUsed: data['fallbackUsed'] == true,
          durationMs: (data['durationMs'] as num?)?.toInt() ?? 0,
          rawText: data['rawText']?.toString(),
          vendor: data['vendor']?.toString(),
          date: data['date']?.toString(),
          invoiceNumber: data['invoiceNumber']?.toString(),
          subtotalPaise: (data['subtotalPaise'] as num?)?.toInt(),
          cgstPaise: (data['cgstPaise'] as num?)?.toInt(),
          sgstPaise: (data['sgstPaise'] as num?)?.toInt(),
          taxPaise: (data['taxPaise'] as num?)?.toInt(),
          grandTotalPaise: (data['grandTotalPaise'] as num?)?.toInt(),
          detectedItems: items,
          description: data['description']?.toString() ?? '',
        );
      }
    }
    return VisionApiResponse(
      ok: false,
      errorCode: res.statusCode == 413 ? 'size' : 'unavailable',
      errorMessage: res.statusCode == 413
          ? 'Photo too large. Crop to the receipt and retry.'
          : 'Scanning service unavailable. Keep this photo and retry shortly.',
    );
  }

  /// Exposes proxy vision call for web clients and integration tests
  Future<VisionApiResponse?> callProxyVision({
    required String image,
    String? prompt,
    String? model,
    Duration timeout = const Duration(seconds: 55),
  }) async {
    return _callProxy(
      image: image,
      prompt: prompt ?? systemPrompt,
      model: model ?? 'nvidia/nemotron-3.5-super-vl:free',
      timeout: timeout,
    );
  }

  /// Calls the local Next.js proxy at /api/vision to avoid browser CORS restrictions
  Future<VisionApiResponse?> _callProxy({
    required String image,
    required String prompt,
    required String model,
    Duration timeout = const Duration(seconds: 55),
  }) async {
    try {
      final url = Uri.parse('$proxyBaseUrl/api/vision');
      final res = await _sharedClient
          .post(
            url,
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'image': image,
              'prompt': prompt,
              'model': model,
            }),
          )
          .timeout(timeout);

      return _parseProxyHttpResponse(res, model);
    } on TimeoutException {
      return const VisionApiResponse(ok: false, errorCode: 'timeout');
    } on http.ClientException {
      return const VisionApiResponse(ok: false, errorCode: 'network');
    } catch (_) {
      return const VisionApiResponse(ok: false, errorCode: 'unavailable');
    }
  }

  Future<_ModelCallResult> _callModel({
    required String model,
    required String prompt,
    required String image,
    required Duration timeout,
  }) async {
    final stopwatch = Stopwatch()..start();
    final url = Uri.parse('$apiBaseUrl/chat/completions');

    final response = await http
        .post(
          url,
          headers: {
            'Authorization': 'Bearer $apiKey',
            'Content-Type': 'application/json',
          },
          body: jsonEncode({
            'model': model,
            'messages': [
              {
                'role': 'user',
                'content': [
                  {'type': 'text', 'text': prompt},
                  {
                    'type': 'image_url',
                    'image_url': {'url': image},
                  },
                ],
              },
            ],
            'max_tokens': 2000,
            'temperature': 0.1,
          }),
        )
        .timeout(timeout);

    stopwatch.stop();

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw Exception(
        'Model $model returned HTTP ${response.statusCode}: ${response.body}',
      );
    }

    final data = jsonDecode(response.body) as Map<String, dynamic>;
    final choices = data['choices'] as List<dynamic>?;
    final message = choices?.isNotEmpty == true ? choices![0]['message'] : null;
    final content =
        message?['content']?.toString() ?? 'No description returned.';

    return _ModelCallResult(
      description: content,
      durationMs: stopwatch.elapsedMilliseconds,
    );
  }

  Future<VisionApiResponse> analyzeReceipt({
    required String imageBase64OrUrl,
    String? userPrompt,
    String? requestedModel,
  }) async {
    final fullPrompt =
        (userPrompt != null &&
            userPrompt.trim().isNotEmpty &&
            !userPrompt.contains('Transcribe'))
        ? '${userPrompt.trim()}\n\n$systemPrompt'
        : systemPrompt;

    const primaryModel = 'nvidia/nemotron-3.5-super-vl:free';
    const nimFallbackModel = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
    final effectiveModel =
        (requestedModel == primaryModel || requestedModel == nimFallbackModel)
        ? requestedModel!
        : primaryModel;

    // 1. ALWAYS route vision via the secure cloud backend server proxy to keep API keys server-side
    final proxyRes = await _callProxy(
      image: imageBase64OrUrl,
      prompt: fullPrompt,
      model: effectiveModel,
    );
    // Older proxy deployments return this fixed demo receipt on a timeout.
    if (proxyRes != null &&
        proxyRes.ok &&
        proxyRes.rawText?.trim() != demoReceiptText.trim()) {
      return proxyRes;
    }

    // 2. Direct NVIDIA NIM call only if a custom apiKey was explicitly supplied at runtime
    if (apiKey != null && apiKey!.trim().isNotEmpty) {
      try {
        final res = await _callModel(
          model: nimFallbackModel,
          prompt: fullPrompt,
          image: imageBase64OrUrl,
          timeout: const Duration(seconds: 15),
        );
        final parsed = parseReceiptResponse(res.description);
        return VisionApiResponse(
          ok: true,
          model: nimFallbackModel,
          fallbackUsed: false,
          durationMs: res.durationMs,
          rawText: parsed.rawText,
          vendor: parsed.vendor,
          date: parsed.date,
          invoiceNumber: parsed.invoiceNumber,
          subtotalPaise: parsed.subtotalPaise,
          cgstPaise: parsed.cgstPaise,
          sgstPaise: parsed.sgstPaise,
          taxPaise: parsed.taxPaise,
          grandTotalPaise: parsed.grandTotalPaise,
          detectedItems: parsed.items,
          description: res.description,
        );
      } catch (_) {}
    }

    return VisionApiResponse(
      ok: false,
      errorCode: proxyRes?.errorCode,
      errorMessage: switch (proxyRes?.errorCode) {
        'size' => 'Photo too large. Crop to the receipt and retry.',
        'empty' => 'No items detected. Try a closer photo with even lighting.',
        'timeout' => 'Scan timed out. Retry in a moment.',
        'network' =>
          'Can’t reach the scanner. Check your connection and retry.',
        _ => 'Scanning service unavailable. Keep this photo and retry shortly.',
      },
    );
  }
}

class _ModelCallResult {
  final String description;
  final int durationMs;
  _ModelCallResult({required this.description, required this.durationMs});
}
