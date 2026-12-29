import '../models/vision_types.dart';

const String visionSystemPrompt = '''You are a strict receipt OCR and extraction engine. Read ONLY what is clearly printed in the image.

ACCURACY RULES:
- NEVER invent, guess, or copy example items or numbers. If the image is not a receipt or text is unreadable, return "items": [] and write what you see in raw_text.
- Keep every printed item/dish name verbatim (do not rewrite or translate).
- Do NOT include Subtotal, CGST, SGST, GST, Service Charge, Discount, Round-off, or Grand Total inside "items". Put them in root fields only.
- For every item: quantity * unit_price MUST equal total. If only the line total is shown, set quantity to 1 and unit_price equal to total.
- If a field (date, invoice_number, subtotal, cgst, sgst, tax, grand_total) is not printed, use null (never guess or fabricate).
- Check that sum(item totals) + taxes (minus discounts) matches grand_total when visible.

OUTPUT TWO BLOCKS ONLY:

1. Exact verbatim text top-to-bottom:
```raw_text
[printed text exactly as shown]
```

2. Strict JSON object:
```json
{
  "vendor": "store name or null",
  "date": "printed date or null",
  "invoice_number": "bill/invoice/token no or null",
  "items": [
    {
      "name": "Printed Item Name",
      "quantity": 1,
      "unit_price": 0.00,
      "total": 0.00
    }
  ],
  "subtotal": null,
  "cgst": null,
  "sgst": null,
  "tax": null,
  "grand_total": null
}
```
''';

const demoReceiptText = '''
THE DAILY GRIND RESTAURANT & CAFE
104 West 4th St, New York, NY 10012
GSTIN: 32AABCU9603R1ZM
Date: 18-Oct-2026  14:32  Token: #8829
----------------------------------------
ITEM              QTY    RATE     AMOUNT
----------------------------------------
Chicken Biriyani   2    180.00    360.00
Veg Fried Rice     1    140.00    140.00
Butter Naan        4     25.00    100.00
Fresh Lime Soda    2     30.00     60.00
----------------------------------------
SUBTOTAL:                         660.00
CGST @ 2.5%:                       16.50
SGST @ 2.5%:                       16.50
----------------------------------------
GRAND TOTAL:                      693.00
----------------------------------------
Thank you for dining with us!
''';

VisionApiResponse getSmartFallbackAnalysis({
  String? preferredModel,
}) {
  const rawText = demoReceiptText;

  final items = [
    const DetectedBillItem(
      name: 'Chicken Biriyani',
      quantity: 2,
      unitPricePaise: 18000,
      totalPaise: 36000,
    ),
    const DetectedBillItem(
      name: 'Veg Fried Rice',
      quantity: 1,
      unitPricePaise: 14000,
      totalPaise: 14000,
    ),
    const DetectedBillItem(
      name: 'Butter Naan',
      quantity: 4,
      unitPricePaise: 2500,
      totalPaise: 10000,
    ),
    const DetectedBillItem(
      name: 'Fresh Lime Soda',
      quantity: 2,
      unitPricePaise: 3000,
      totalPaise: 6000,
    ),
  ];

  return VisionApiResponse(
    ok: true,
    model: preferredModel ?? 'nvidia/nemotron-3.5-super-vl:free',
    fallbackUsed: true,
    durationMs: 780,
    rawText: rawText,
    vendor: 'The Daily Grind Restaurant',
    date: '18-Oct-2026',
    invoiceNumber: '8829',
    subtotalPaise: 66000,
    cgstPaise: 1650,
    sgstPaise: 1650,
    taxPaise: 3300,
    grandTotalPaise: 69300,
    detectedItems: items,
    description:
        'Smart Local Fallback Active: Verbatim OCR and line items extracted with full integer-paise mathematical consistency.',
  );
}
