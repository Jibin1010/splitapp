import 'dart:typed_data';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pdf;
import 'package:printing/printing.dart';
import '../../../models/split_types.dart';

Future<Uint8List> splitDocument(
  PdfPageFormat page,
  Bill bill,
  CalculationResult result,
) async {
  final document = pdf.Document();
  final names = {for (final person in bill.people) person.id: person.name};
  String amount(int value) => (value / 100).toStringAsFixed(2);
  pdf.Widget table(List<String> labels, List<List<String>> rows) =>
      pdf.TableHelper.fromTextArray(
        headers: labels,
        data: rows,
        headerDecoration: const pdf.BoxDecoration(color: PdfColors.blueGrey100),
        border: null,
        oddRowDecoration: const pdf.BoxDecoration(color: PdfColors.grey100),
        cellStyle: const pdf.TextStyle(fontSize: 10),
        headerStyle: pdf.TextStyle(
          fontSize: 10,
          fontWeight: pdf.FontWeight.bold,
        ),
      );
  document.addPage(
    pdf.MultiPage(
      pageFormat: page,
      maxPages: 500,
      margin: const pdf.EdgeInsets.all(32),
      footer: (context) => pdf.Text(
        'SplitLedger    ${context.pageNumber} / ${context.pagesCount}',
      ),
      build: (context) => [
        pdf.Header(
          level: 0,
          text: bill.name.isEmpty ? 'Shared bill' : bill.name,
        ),
        pdf.Text(
          [
            bill.vendor,
            bill.date,
            bill.invoiceNumber,
          ].whereType<String>().join('  '),
        ),
        pdf.Header(
          level: 1,
          text:
              '${result.valid ? 'Total' : 'Draft total'}   ${bill.currency.code} ${amount(result.billTotal)}',
        ),
        if (bill.items.isNotEmpty)
          table(
            ['Item', 'Qty', 'Unit price', 'Subtotal'],
            [
              for (final item in bill.items)
                [
                  item.name,
                  item.quantity.toString(),
                  amount(item.unitPrice),
                  amount(item.quantity * item.unitPrice),
                ],
            ],
          ),
        pdf.Text('Adjustments   ${amount(result.adjustmentsTotal)}'),
        if (bill.people.isNotEmpty) ...[
          pdf.Header(level: 1, text: 'Individual shares'),
          table(
            ['Person', 'Share', 'Paid', 'Net'],
            [
              for (final person in bill.people)
                [
                  person.name,
                  amount(result.people[person.id]?.share ?? 0),
                  amount(person.paidAmount),
                  amount(result.people[person.id]?.net ?? 0),
                ],
            ],
          ),
        ],
        if (result.valid && result.settlements.isNotEmpty) ...[
          pdf.Header(level: 1, text: 'Transfers'),
          table(
            ['From', 'To', 'Amount'],
            [
              for (final transfer in result.settlements)
                [
                  names[transfer.fromPersonId] ?? '',
                  names[transfer.toPersonId] ?? '',
                  amount(transfer.amount),
                ],
            ],
          ),
        ],
        if (!result.valid)
          for (final issue in result.issues) pdf.Text(issue.message),
      ],
    ),
  );
  return document.save();
}

Future<bool> printSplit(Bill bill, CalculationResult result) =>
    Printing.layoutPdf(
      name: 'SplitLedger',
      onLayout: (format) => splitDocument(format, bill, result),
    );
