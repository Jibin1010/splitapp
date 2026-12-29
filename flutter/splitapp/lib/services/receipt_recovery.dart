import 'dart:async';
import 'package:flutter/services.dart';
import '../models/vision_types.dart';

Future<List<String>> readReceiptRows(Uint8List bytes) async =>
    await const MethodChannel(
      'splitledger/receipt',
    ).invokeListMethod<String>('read', bytes) ??
    [];

/// Prefer the cloud. Start local recognition after a short head start or
/// immediately on failure. Never wait on the network after a balanced recovery.
Future<VisionApiResponse> recoverReceipt(
  Future<VisionApiResponse> cloud,
  Future<List<String>> Function() read, {
  Duration headStart = const Duration(seconds: 4),
}) async {
  final early = await cloud.timeout(
    headStart,
    onTimeout: () => const VisionApiResponse(ok: false),
  );
  if (early.ok) return early;
  Future<VisionApiResponse> local() async {
    try {
      final rows = await read().timeout(const Duration(seconds: 10));
      final result = reconcileRows(rows);
      if (result != null) return result;
    } catch (_) {
      // Vision may be unavailable. Keep the original cloud error.
    }
    return cloud;
  }

  final backup = local();
  return Future.any([
    backup,
    cloud.then((result) async => result.ok ? result : await backup),
  ]);
}

VisionApiResponse? reconcileRows(List<String> rows) {
  final items = <DetectedBillItem>[];
  final money = RegExp(r'^\d{1,8}(?:\.\d{1,2})?$');
  int paise(String value) => (double.parse(value) * 100).round();
  int? total, subtotal, tax;
  var splitTax = 0;
  bool? rateBeforeQty;
  for (final raw in rows) {
    final lower = raw.toLowerCase();
    final rate = lower.indexOf(RegExp(r'\b(rate|price)\b'));
    final quantity = lower.indexOf(RegExp(r'\b(qty|quantity)\b'));
    if (quantity >= 0 && rate >= 0) rateBeforeQty = rate < quantity;
    final line = raw
        .replaceAll(RegExp(r'[,₹]'), '')
        .replaceAll(RegExp(r'\b(?:rs\.?|inr)\s*', caseSensitive: false), '')
        .replaceAll(RegExp(r'/-+\s*$'), '')
        .replaceAll(RegExp(r'[:=]+\s*$'), '')
        .trim();
    final parts = line.split(RegExp(r'\s+'));
    if (parts.length < 2 || !money.hasMatch(parts.last)) continue;
    final amount = paise(parts.removeLast());
    final label = parts.join(' ').toLowerCase();
    if (RegExp(
      r'^(grand\s*total|net payable|amount due|net total|bill total|total)(?:\s+(?:amount|payable|rs\.?|inr))?\s*[:=-]?$',
    ).hasMatch(label)) {
      total = amount;
    } else if (RegExp(r'^(sub\s*total|items?\s*total)').hasMatch(label)) {
      subtotal = amount;
    } else if (RegExp(r'^[cs]gst\b').hasMatch(label)) {
      splitTax += amount;
    } else if (RegExp(r'^(total )?(gst|tax|igst|vat)\b').hasMatch(label)) {
      tax = amount;
    } else {
      if (RegExp(
        r'^(cash|date|bill|change|invoice|token|table|phone|gstin|paid|qty|round|discount|service|total|balance|order|card|upi|mobile|tel)\b',
      ).hasMatch(label)) {
        continue;
      }
      if (subtotal != null || total != null || amount == 0) continue;
      final nums = <String>[];
      while (parts.isNotEmpty &&
          money.hasMatch(parts.last) &&
          nums.length < 2) {
        nums.insert(0, parts.removeLast());
      }
      final name = parts
          .join(' ')
          .replaceFirst(RegExp(r'^\d+[.)]?\s+'), '')
          .trim();
      if (!RegExp(r'[a-zA-Z]').hasMatch(name)) continue;
      var qty = 1;
      var unit = amount;
      if (nums.length == 2) {
        final a = paise(nums.first), b = paise(nums.last);
        if (a * b != amount * 100 || (a % 100 != 0 && b % 100 != 0)) {
          return null;
        }
        final rateFirst =
            rateBeforeQty ?? (a % 100 != 0 || (b % 100 == 0 && a > b));
        qty = (rateFirst ? b : a) ~/ 100;
        unit = rateFirst ? a : b;
      } else if (nums.length == 1) {
        final n = paise(nums.first);
        if (n == 0) return null;
        if (n == amount) {
          qty = 1;
        } else if (n % 100 == 0 && n <= 1000 && amount % (n ~/ 100) == 0) {
          qty = n ~/ 100;
          unit = amount ~/ qty;
        } else if (amount % n == 0) {
          qty = amount ~/ n;
          unit = n;
        } else {
          return null;
        }
      }
      if (qty < 1 || qty > 999 || unit * qty != amount) return null;
      items.add(
        DetectedBillItem(
          name: name,
          quantity: qty,
          unitPricePaise: unit,
          totalPaise: amount,
        ),
      );
    }
  }
  final sum = items.fold<int>(0, (s, i) => s + i.totalPaise);
  final taxes = tax ?? splitTax;
  if (items.isEmpty ||
      total != sum + taxes ||
      (subtotal != null && subtotal != sum)) {
    return null;
  }
  return VisionApiResponse(
    ok: true,
    model: 'apple-vision',
    fallbackUsed: true,
    rawText: rows.join('\n'),
    detectedItems: items,
    subtotalPaise: sum,
    taxPaise: taxes,
    grandTotalPaise: total,
  );
}
