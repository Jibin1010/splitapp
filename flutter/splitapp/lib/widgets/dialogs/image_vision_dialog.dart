import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../services/receipt_recovery.dart';
import 'package:image/image.dart' as img;
import 'vision/receipt_source_sheet.dart';
import 'package:flutter/material.dart';
import '../../models/vision_types.dart';
import '../../services/vision_api_service.dart';
import '../../state/bill_state.dart';
import '../ledger_sheet.dart';
import 'vision/receipt_viewfinder.dart';
import 'vision/vision_detected_items_tab.dart';
import 'vision/vision_upload_area.dart';

export 'vision/vision_detected_items_tab.dart';
export 'vision/vision_dialog_header.dart';
export 'vision/vision_dialog_models.dart';
export 'vision/vision_gst_section.dart';
export 'vision/vision_heads_tails.dart';
export 'vision/vision_import_footer.dart';
export 'vision/vision_import_helper.dart';
export 'vision/vision_item_assignment_sheet.dart';
export 'vision/vision_model_selector.dart';
export 'vision/vision_people_section.dart';
export 'vision/vision_products_table.dart';
export 'vision/vision_results_panel.dart';
export 'vision/vision_text_tabs.dart';
export 'vision/vision_upload_area.dart';

class ImageVisionDialog extends StatefulWidget {
  final BillState state;
  final VisionApiService visionService;
  final ReceiptImage? initialReceipt;

  const ImageVisionDialog({
    super.key,
    required this.state,
    required this.visionService,
    this.initialReceipt,
  });

  @override
  State<ImageVisionDialog> createState() => _ImageVisionDialogState();
}

class _ImageVisionDialogState extends State<ImageVisionDialog> {
  late ReceiptImage? _receipt = widget.initialReceipt;
  bool _loading = false;
  int _elapsedSeconds = 0;
  Timer? _timer;
  VisionApiResponse? _result;
  List<DetectedBillItem> _itemsList = [];

  @override
  void initState() {
    super.initState();
    // Warm Cloudflare edge TCP+TLS socket immediately when scanner opens
    widget.visionService.prewarm();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _startTimer() {
    _elapsedSeconds = 0;
    _timer?.cancel();
    _timer = Timer.periodic(const Duration(seconds: 1), (t) {
      setState(() => _elapsedSeconds += 1);
    });
  }

  void _stopTimer() {
    _timer?.cancel();
  }

  Future<void> _pickImage() async {
    final receipt = await chooseReceipt(context);
    if (!mounted || receipt == null) return;
    setState(() {
      _receipt = receipt;
      _result = null;
      _itemsList = [];
    });
  }

  Future<({Uint8List bytes, String mime})> _prepareUploadBytes(
    ReceiptImage receipt,
  ) async {
    try {
      final compressed = await compute(_resizeForUpload, receipt.bytes);
      if (compressed != null &&
          (compressed.length < receipt.bytes.length ||
              receipt.bytes.length > 180 * 1024)) {
        return (bytes: compressed, mime: 'image/jpeg');
      }
    } catch (_) {}
    return (bytes: receipt.bytes, mime: receipt.mime);
  }

  static Uint8List? _resizeForUpload(Uint8List raw) {
    final decoded = img.decodeImage(raw);
    if (decoded == null) return null;
    final baked = img.bakeOrientation(decoded);
    final maxSide = baked.width > baked.height ? baked.width : baked.height;
    final resized = maxSide > 1280
        ? img.copyResize(
            baked,
            width: baked.width >= baked.height ? 1280 : null,
            height: baked.height > baked.width ? 1280 : null,
            interpolation: img.Interpolation.linear,
          )
        : baked;
    final gray = img.grayscale(resized);
    return Uint8List.fromList(img.encodeJpg(gray, quality: 75));
  }

  void _handleAnalyze() async {
    final receipt = _receipt;
    if (receipt == null || _loading) return;
    setState(() {
      _loading = true;
      _result = null;
      _itemsList = [];
    });
    _startTimer();

    try {
      final prepared = await _prepareUploadBytes(receipt);
      // Send raw binary directly to Cloudflare edge Worker (never Vercel, no +33% base64 bloat)
      final cloud = widget.visionService.analyzeReceiptBytes(
        bytes: prepared.bytes,
        mimeType: prepared.mime,
      );
      final res = !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS
          ? await recoverReceipt(cloud, () => readReceiptRows(receipt.bytes))
          : await cloud;
      if (!mounted) return;
      setState(() {
        _result = res;
        _itemsList = List.from(res.detectedItems);
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _result = const VisionApiResponse(ok: false);
      });
    } finally {
      _stopTimer();
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final result = _result;
    if (result != null && result.ok) {
      return Dialog.fullscreen(
        child: VisionDetectedItemsTab(
          state: widget.state,
          result: result,
          initialDetectedItems: _itemsList,
          onImportDone: () => Navigator.pop(context),
          onRescan: () => setState(() => _result = null),
        ),
      );
    }
    final receipt = _receipt;
    if (receipt == null) {
      return LedgerSheet(
        title: 'Scan a receipt',
        category: 'SPLITLEDGER',
        children: [
          VisionUploadArea(
            imageRawBytes: null,
            imageName: '',
            onPickImage: _pickImage,
            onClearImage: null,
          ),
        ],
      );
    }
    return ReceiptViewfinder(
      photo: receipt,
      busy: _loading,
      seconds: _elapsedSeconds,
      failureMessage: result?.errorMessage,
      failed: result != null && !result.ok,
      onScan: _handleAnalyze,
      onChange: _pickImage,
      onRemove: () => setState(() {
        _receipt = null;
        _result = null;
        _itemsList = [];
      }),
    );
  }
}
