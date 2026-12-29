import 'dart:convert';
import 'dart:typed_data';
import 'package:cryptography/cryptography.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import '../../../models/split_types.dart';
import '../../../services/cloud.dart';
import '../../../state/bill_state.dart';
import '../../account_screen.dart';

class BillVaultCard extends StatefulWidget {
  final BillState state;
  final VoidCallback? onOpenVision;
  const BillVaultCard({super.key, required this.state, this.onOpenVision});
  @override
  State<BillVaultCard> createState() => _BillVaultCardState();
}

class _BillVaultCardState extends State<BillVaultCard> {
  final cloud = Cloud.instance;
  final cipher = AesGcm.with256bits();
  bool busy = false;
  String? error;
  Future<void> upload(Bill bill) async {
    if (!await confirm(
      context,
      'Save receipt to Drive?',
      'This saves the current bill to the cloud and uploads an encrypted image. The server stores the key for group members.',
      'Choose receipt',
    )) {
      return;
    }
    final selection = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['png', 'jpg', 'jpeg', 'webp'],
      withData: true,
    );
    if (selection == null) return;
    final file = selection.files.single;
    if (file.bytes == null || file.size > 3000000) {
      throw CloudError('Choose a receipt image smaller than 3 MB.');
    }
    final access = await cloud.googleToken(drive: true);
    if (!identical(bill, widget.state.bill)) {
      throw CloudError('The bill changed. Try again.');
    }
    final saved = await cloud.request(
      'cloud-bill',
      body: {'bill': bill.toJson()},
    );
    final current = Bill.fromJson(saved['bill']);
    final key = await cipher.newSecretKey();
    final box = await cipher.encrypt(file.bytes!, secretKey: key);
    final response = await cloud.request(
      'vault/upload',
      body: {
        'billId': current.id,
        'billName': current.name,
        'fileName': file.name,
        'mimeType':
            'image/${file.extension?.toLowerCase() == 'jpg' ? 'jpeg' : file.extension?.toLowerCase()}',
        'people': current.people.map((person) => person.toJson()).toList(),
        'googleAccessToken': access,
        'keyBase64': base64Encode(await key.extractBytes()),
        'ivBase64': base64Encode(box.nonce),
        'ciphertextBase64': base64Encode([...box.cipherText, ...box.mac.bytes]),
      },
    );
    final vault = BillVaultFile.fromJson(response['vaultFile']);
    if (vault.fileId.isEmpty || vault.fileId.startsWith('vault-')) {
      throw CloudError(
        'Drive did not confirm storage. Check Drive permissions.',
      );
    }
    final updated = current.copyWith(vaultFile: vault);
    if (identical(widget.state.bill, bill)) widget.state.loadBill(updated);
    await cloud.request('cloud-bill', body: {'bill': updated.toJson()});
  }

  Future<void> preview(Bill bill, BillVaultFile file) async {
    final data = await cloud.request(
      'vault/key?billId=${Uri.encodeQueryComponent(bill.id)}',
    );
    final access = await cloud.googleToken(drive: true);
    final response = await http
        .get(
          Uri.https('www.googleapis.com', '/drive/v3/files/${file.fileId}', {
            'alt': 'media',
          }),
          headers: {'Authorization': 'Bearer $access'},
        )
        .timeout(const Duration(seconds: 30));
    if (response.statusCode != 200) {
      throw CloudError('This Google account cannot open the Drive file.');
    }
    final box = SecretBox.fromConcatenation(
      [...base64Decode(file.ivBase64), ...response.bodyBytes],
      nonceLength: 12,
      macLength: 16,
    );
    final bytes = await cipher.decrypt(
      box,
      secretKey: SecretKey(base64Decode(data['keyBase64'])),
    );
    if (!mounted) return;
    await showDialog(
      context: context,
      builder: (dialog) => Dialog.fullscreen(
        child: Scaffold(
          appBar: AppBar(title: const Text('Receipt')),
          body: Center(
            child: InteractiveViewer(
              maxScale: 6,
              child: Image.memory(
                Uint8List.fromList(bytes),
                errorBuilder: (_, error, stack) =>
                    const Text('Unsupported image format'),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Future<void> open() async {
    if (!cloud.signedIn) {
      await Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => AccountScreen(state: widget.state)),
      );
      return;
    }
    final bill = widget.state.bill;
    final file = bill.vaultFile;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      if (file == null) {
        await upload(bill);
      } else {
        await preview(bill, file);
      }
    } catch (problem) {
      error = problem.toString();
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final file = widget.state.bill.vaultFile;
    return Card(
      child: Column(
        children: [
          ListTile(
            leading: const Icon(Icons.lock_outline),
            title: const Text('Receipt vault'),
            subtitle: Text(
              file?.fileName ?? 'Store an encrypted receipt in Google Drive.',
            ),
            trailing: const Icon(Icons.chevron_right),
            onTap: busy ? null : open,
          ),
          if (busy) const LinearProgressIndicator(),
          if (error != null)
            Padding(padding: const EdgeInsets.all(12), child: Text(error!)),
          OverflowBar(
            children: [
              TextButton(
                onPressed: busy ? null : widget.onOpenVision,
                child: const Text('Scan bill'),
              ),
              FilledButton(
                onPressed: busy ? null : open,
                child: Text(
                  !cloud.signedIn
                      ? 'Sign in'
                      : file == null
                      ? 'Upload receipt'
                      : 'Preview',
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
