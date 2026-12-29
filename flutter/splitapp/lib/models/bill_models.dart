/// Bill, HistoryEntry, and Settings models for SplitLedger.
library;

import 'currency_models.dart';
import 'allocation_models.dart';
import 'adjustment_models.dart';
import 'settlement_models.dart';

/// Zero-knowledge encrypted receipt file stored in Google Drive Vault
class BillVaultFile {
  final String fileId;
  final String? folderId;
  final String folderName;
  final String fileName;
  final String driveWebLink;
  final String mimeType;
  final String ivBase64;
  final String uploadedAt;
  final bool isEncrypted;

  const BillVaultFile({
    required this.fileId,
    this.folderId,
    required this.folderName,
    required this.fileName,
    required this.driveWebLink,
    required this.mimeType,
    required this.ivBase64,
    required this.uploadedAt,
    this.isEncrypted = true,
  });

  Map<String, dynamic> toJson() => {
    'fileId': fileId,
    if (folderId != null) 'folderId': folderId,
    'folderName': folderName,
    'fileName': fileName,
    'driveWebLink': driveWebLink,
    'mimeType': mimeType,
    'ivBase64': ivBase64,
    'uploadedAt': uploadedAt,
    'isEncrypted': isEncrypted,
  };

  factory BillVaultFile.fromJson(Map<String, dynamic> json) {
    return BillVaultFile(
      fileId: json['fileId'] as String? ?? '',
      folderId: json['folderId'] as String?,
      folderName: json['folderName'] as String? ?? 'SplitLedger Receipts',
      fileName: json['fileName'] as String? ?? 'receipt.enc',
      driveWebLink: json['driveWebLink'] as String? ?? '',
      mimeType: json['mimeType'] as String? ?? 'image/jpeg',
      ivBase64: json['ivBase64'] as String? ?? '',
      uploadedAt: json['uploadedAt'] as String? ?? DateTime.now().toIso8601String(),
      isEncrypted: json['isEncrypted'] as bool? ?? true,
    );
  }
}

class Bill {
  final String id;
  final String name;
  final CurrencyCode currency;
  final List<ProductItem> items;
  final List<Person> people;
  final List<Adjustment> adjustments;
  final String? vendor;
  final String? date;
  final String? invoiceNumber;
  final Map<String, String>? headTailPreferences;
  final BillVaultFile? vaultFile;
  final String createdAt;
  final String updatedAt;

  const Bill({
    required this.id,
    required this.name,
    this.currency = CurrencyCode.inr,
    this.items = const [],
    this.people = const [],
    this.adjustments = const [],
    this.vendor,
    this.date,
    this.invoiceNumber,
    this.headTailPreferences,
    this.vaultFile,
    required this.createdAt,
    required this.updatedAt,
  });

  Bill copyWith({
    String? id,
    String? name,
    CurrencyCode? currency,
    List<ProductItem>? items,
    List<Person>? people,
    List<Adjustment>? adjustments,
    String? vendor,
    String? date,
    String? invoiceNumber,
    Map<String, String>? headTailPreferences,
    BillVaultFile? vaultFile,
    String? createdAt,
    String? updatedAt,
  }) {
    return Bill(
      id: id ?? this.id,
      name: name ?? this.name,
      currency: currency ?? this.currency,
      items: items ?? this.items,
      people: people ?? this.people,
      adjustments: adjustments ?? this.adjustments,
      vendor: vendor ?? this.vendor,
      date: date ?? this.date,
      invoiceNumber: invoiceNumber ?? this.invoiceNumber,
      headTailPreferences: headTailPreferences ?? this.headTailPreferences,
      vaultFile: vaultFile ?? this.vaultFile,
      createdAt: createdAt ?? this.createdAt,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'currency': currency.code,
    'items': items.map((e) => e.toJson()).toList(),
    'people': people.map((e) => e.toJson()).toList(),
    'adjustments': adjustments.map((e) => e.toJson()).toList(),
    if (vendor != null) 'vendor': vendor,
    if (date != null) 'date': date,
    if (invoiceNumber != null) 'invoiceNumber': invoiceNumber,
    if (headTailPreferences != null) 'headTailPreferences': headTailPreferences,
    if (vaultFile != null) 'vaultFile': vaultFile!.toJson(),
    'createdAt': createdAt,
    'updatedAt': updatedAt,
  };

  factory Bill.fromJson(Map<String, dynamic> json) {
    Map<String, String>? prefs;
    if (json['headTailPreferences'] is Map) {
      prefs = (json['headTailPreferences'] as Map).map(
        (k, v) => MapEntry(k.toString(), v.toString()),
      );
    }
    BillVaultFile? vf;
    if (json['vaultFile'] is Map<String, dynamic>) {
      vf = BillVaultFile.fromJson(json['vaultFile'] as Map<String, dynamic>);
    }

    return Bill(
      id: json['id'] as String? ?? '',
      name: json['name'] as String? ?? '',
      currency: CurrencyCodeExtension.fromString(json['currency'] as String? ?? 'INR'),
      items: (json['items'] as List<dynamic>?)
          ?.map((e) => ProductItem.fromJson(e as Map<String, dynamic>))
          .toList() ?? [],
      people: (json['people'] as List<dynamic>?)
          ?.map((e) => Person.fromJson(e as Map<String, dynamic>))
          .toList() ?? [],
      adjustments: (json['adjustments'] as List<dynamic>?)
          ?.map((e) => Adjustment.fromJson(e as Map<String, dynamic>))
          .toList() ?? [],
      vendor: json['vendor'] as String?,
      date: json['date'] as String?,
      invoiceNumber: json['invoiceNumber'] as String?,
      headTailPreferences: prefs,
      vaultFile: vf,
      createdAt: json['createdAt'] as String? ?? DateTime.now().toIso8601String(),
      updatedAt: json['updatedAt'] as String? ?? DateTime.now().toIso8601String(),
    );
  }
}

class HistoryEntry {
  final String id;
  final String savedAt;
  final Bill bill;
  final CalculationResult? result;

  const HistoryEntry({
    required this.id,
    required this.savedAt,
    required this.bill,
    this.result,
  });

  Map<String, dynamic> toJson() => {
    'id': id,
    'savedAt': savedAt,
    'bill': bill.toJson(),
    if (result != null) 'result': result!.toJson(),
  };

  factory HistoryEntry.fromJson(Map<String, dynamic> json) {
    return HistoryEntry(
      id: json['id'] as String? ?? '',
      savedAt: json['savedAt'] as String? ?? '',
      bill: Bill.fromJson(json['bill'] as Map<String, dynamic>? ?? {}),
      result: json['result'] != null
          ? CalculationResult.fromJson(json['result'] as Map<String, dynamic>)
          : null,
    );
  }
}

class Settings {
  final CurrencyCode currency;

  const Settings({this.currency = CurrencyCode.inr});

  Map<String, dynamic> toJson() => {'currency': currency.code};

  factory Settings.fromJson(Map<String, dynamic> json) {
    return Settings(
      currency: CurrencyCodeExtension.fromString(json['currency'] as String? ?? 'INR'),
    );
  }
}
