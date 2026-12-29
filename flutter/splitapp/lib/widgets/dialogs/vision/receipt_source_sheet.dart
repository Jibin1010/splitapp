import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../../receipt_art.dart';

typedef ReceiptImage = ({String name, Uint8List bytes, String mime});

Future<ReceiptImage?> chooseReceipt(BuildContext context) =>
    showModalBottomSheet<ReceiptImage>(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      backgroundColor: paper,
      constraints: const BoxConstraints(maxWidth: 520),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(30)),
      ),
      builder: (_) => const ReceiptSourceSheet(),
    );

class ReceiptSourceSheet extends StatefulWidget {
  const ReceiptSourceSheet({super.key});
  @override
  State<ReceiptSourceSheet> createState() => _ReceiptSourceSheetState();
}

class _ReceiptSourceSheetState extends State<ReceiptSourceSheet> {
  bool busy = false;
  String? error;

  Future<void> pick(bool photos) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final result = await FilePicker.platform.pickFiles(
        type: photos ? FileType.image : FileType.custom,
        allowedExtensions: photos ? null : ['png', 'jpg', 'jpeg', 'webp'],
        allowCompression: photos && Platform.isIOS,
        compressionQuality: 78,
        withData: true,
      );
      if (!mounted || result == null || result.files.isEmpty) return;
      final file = result.files.single;
      final bytes = file.bytes ?? await File(file.path!).readAsBytes();
      final mime = bytes.length < 12
          ? null
          : bytes[0] == 0xff && bytes[1] == 0xd8
          ? 'image/jpeg'
          : bytes[0] == 137 && String.fromCharCodes(bytes, 1, 4) == 'PNG'
          ? 'image/png'
          : String.fromCharCodes(bytes, 0, 4) == 'RIFF' &&
                String.fromCharCodes(bytes, 8, 12) == 'WEBP'
          ? 'image/webp'
          : null;
      if (mime == null) throw const FormatException();
      // Decode a small frame before replacing an existing, usable receipt.
      final codec = await ui.instantiateImageCodec(
        bytes,
        targetWidth: 64,
        allowUpscaling: false,
      );
      try {
        (await codec.getNextFrame()).image.dispose();
      } finally {
        codec.dispose();
      }
      if (mounted) {
        Navigator.of(
          context,
        ).pop<ReceiptImage>((name: file.name, bytes: bytes, mime: mime));
      }
    } catch (e) {
      error = e is FormatException
          ? 'Choose a JPEG, PNG or WebP receipt.'
          : 'Couldn’t open the image. Check access or try another receipt.';
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final reduced = MediaQuery.disableAnimationsOf(context);
    Widget tile(bool photos) {
      final color = photos ? const Color(0xff912c14) : const Color(0xff163f77);
      return Expanded(
        child: TweenAnimationBuilder<double>(
          duration: Duration(
            milliseconds: reduced
                ? 0
                : photos
                ? 390
                : 480,
          ),
          tween: Tween(begin: 0, end: 1),
          builder: (_, t, child) {
            final progress = Curves.easeOutCubic.transform(
              photos ? t : ((t - .16) / .84).clamp(0.0, 1.0),
            );
            return Transform.translate(
              offset: Offset(0, 24 * (1 - progress)),
              child: Opacity(opacity: progress, child: child),
            );
          },
          child: Material(
            color: photos ? const Color(0xffffcbad) : const Color(0xffc9def9),
            borderRadius: BorderRadius.circular(22),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: busy ? null : () => pick(photos),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  vertical: 25,
                  horizontal: 6,
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      photos ? Icons.photo_outlined : Icons.folder_outlined,
                      size: 42,
                      color: color,
                    ),
                    const SizedBox(height: 10),
                    Text(
                      photos ? 'Photos' : 'Files',
                      style: TextStyle(
                        color: color,
                        fontWeight: FontWeight.w800,
                        fontSize: 18,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
    }

    return SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 43,
              height: 5,
              decoration: BoxDecoration(
                color: ink.withValues(alpha: .2),
                borderRadius: BorderRadius.circular(9),
              ),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                const Expanded(
                  child: Text(
                    'Scan a receipt',
                    style: TextStyle(
                      fontFamily: 'LedgerItalic',
                      fontSize: 27,
                      color: ink,
                      letterSpacing: -.9,
                    ),
                  ),
                ),
                IconButton(
                  tooltip: 'Close',
                  icon: const Icon(Icons.close_rounded, color: ink),
                  onPressed: () => Navigator.pop(context),
                ),
              ],
            ),
            const SizedBox(height: 14),
            Row(children: [tile(true), const SizedBox(width: 12), tile(false)]),
            if (busy)
              const Padding(
                padding: EdgeInsets.only(top: 12),
                child: LinearProgressIndicator(color: tomato),
              ),
            if (error != null)
              Padding(
                padding: const EdgeInsets.only(top: 12),
                child: Text(
                  error!,
                  style: const TextStyle(color: Color(0xff912c14)),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
