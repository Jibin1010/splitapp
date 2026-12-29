import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseReceiptResponse } from '@/lib/vision-parser'
import { POST as visionPost } from '@/app/api/vision/route'

describe('parseReceiptResponse', () => {
  it('correctly extracts exact raw text and calculates items from the user receipt', () => {
    const rawAiOutput = `
# PART 1: EXACT TRANSCRIBED TEXT (RAW OCR FIRST)
\`\`\`raw_text
Duniyav
Duniyav Blr
9th Cross Maruthi Nagar, Tavarekere,
Madiwala, 1st Stage, BTM Layout,
Bengaluru, Karnataka
PH:9895062429
GSTIN : 29AAZFD5913E1Z0
Name:
Date: 03/10/26 Dine In: TB 11
14:26
Cashier: 1234 Bill No.: 99307
Token No.: 214
Item Qty. Price Amount
Chicken Biriyani 3 180.00 540.00
Meals 1 120.00 120.00
Total Qty: 4 Sub Total 660.00
CGST@2.5 2.5% 16.50
SGST@2.5 2.5% 16.50
Grand Total ₹693.00
Paid via UPI
Thankyou and Visit Again..!!
\`\`\`

# PART 2: STRUCTURED PRODUCTS & TOTALS
\`\`\`json
{
  "vendor": "Duniyav Blr",
  "date": "03/10/26",
  "invoice_number": "99307",
  "items": [
    {
      "name": "Chicken Biriyani",
      "quantity": 3,
      "unit_price": 180.00,
      "total": 540.00
    },
    {
      "name": "Meals",
      "quantity": 1,
      "unit_price": 120.00,
      "total": 120.00
    }
  ],
  "subtotal": 660.00,
  "cgst": 16.50,
  "sgst": 16.50,
  "tax": 33.00,
  "grand_total": 693.00
}
\`\`\`
`

    const result = parseReceiptResponse(rawAiOutput)

    // 1. Raw text verification
    expect(result.rawText).toContain('Duniyav')
    expect(result.rawText).toContain('Chicken Biriyani 3 180.00 540.00')
    expect(result.rawText).toContain('Grand Total ₹693.00')

    // 2. Metadata verification
    expect(result.vendor).toBe('Duniyav Blr')
    expect(result.date).toBe('03/10/26')
    expect(result.invoiceNumber).toBe('99307')
    expect(result.subtotalPaise).toBe(66000)
    expect(result.taxPaise).toBe(3300)
    expect(result.grandTotalPaise).toBe(69300)

    // 3. Items with exact Quantity, Unit Price, and Total
    expect(result.items).toHaveLength(2)

    expect(result.items[0]).toEqual({
      name: 'Chicken Biriyani',
      quantity: 3,
      unitPricePaise: 18000,
      totalPaise: 54000,
    })

    expect(result.items[1]).toEqual({
      name: 'Meals',
      quantity: 1,
      unitPricePaise: 12000,
      totalPaise: 12000,
    })
  })

  it('mathematically reconciles swapped quantity and price errors from vision models', () => {
    // Simulated model error where price (180) was placed in quantity and total (540) in price
    const modelErrorAiOutput = `
\`\`\`raw_text
Item Qty. Price Amount
Chicken Biriyani 3 180.00 540.00
Meals 1 120.00 120.00
\`\`\`

\`\`\`json
{
  "items": [
    {
      "name": "Chicken Biriyani",
      "quantity": 180,
      "unit_price": 540.00,
      "total": 540.00
    },
    {
      "name": "Meals",
      "quantity": 120,
      "unit_price": 120.00,
      "total": 120.00
    }
  ]
}
\`\`\`
`

    const result = parseReceiptResponse(modelErrorAiOutput)
    expect(result.items).toHaveLength(2)

    // Reconciled correctly:
    expect(result.items[0].quantity).toBe(3)
    expect(result.items[0].unitPricePaise).toBe(18000)
    expect(result.items[0].totalPaise).toBe(54000)

    expect(result.items[1].quantity).toBe(1)
    expect(result.items[1].unitPricePaise).toBe(12000)
    expect(result.items[1].totalPaise).toBe(12000)
  })

  it('falls back to regex line parser if model outputs only raw text lines', () => {
    const rawOnly = `
\`\`\`raw_text
Duniyav Blr
Item Qty. Price Amount
Chicken Biriyani 3 180.00 540.00
Meals 1 120.00 120.00
Sub Total 660.00
CGST 16.50
SGST 16.50
Grand Total 693.00
\`\`\`
`
    const result = parseReceiptResponse(rawOnly)
    expect(result.items).toHaveLength(2)
    expect(result.items[0].name).toBe('Chicken Biriyani')
    expect(result.items[0].quantity).toBe(3)
    expect(result.items[0].unitPricePaise).toBe(18000)
    expect(result.items[0].totalPaise).toBe(54000)
  })

  it('correctly parses receipts with currency symbols and prefix quantities (e.g. 3x, 1x)', () => {
    const rawWithPrefix = `
\`\`\`raw_text
THE DAILY GRIND RESTAURANT & CAFE
Date: 08-Nov-2026
3x Chicken Biriyani ₹540.00
1x Meals ₹120.00
Subtotal: ₹660.00
GST: ₹33.00
Total: ₹693.00
\`\`\`
`
    const result = parseReceiptResponse(rawWithPrefix)
    expect(result.items).toHaveLength(2)
    expect(result.items[0].name).toBe('Chicken Biriyani')
    expect(result.items[0].quantity).toBe(3)
    expect(result.items[0].totalPaise).toBe(54000)
    expect(result.items[1].name).toBe('Meals')
    expect(result.items[1].quantity).toBe(1)
    expect(result.items[1].totalPaise).toBe(12000)
  })

  it('parses JSON with products key and trailing commas gracefully', () => {
    const jsonProducts = `
\`\`\`json
{
  "vendor": "Duniyav Bir",
  "products": [
    { "name": "Chicken Biriyani", "quantity": 3, "unit_price": 180, "total": 540, },
    { "name": "Meals", "quantity": 1, "unit_price": 120, "total": 120, },
  ],
  "subtotal": 660,
  "grand_total": 693,
}
\`\`\`
`
    const result = parseReceiptResponse(jsonProducts)
    expect(result.items).toHaveLength(2)
    expect(result.items[0].name).toBe('Chicken Biriyani')
    expect(result.items[0].quantity).toBe(3)
    expect(result.items[0].totalPaise).toBe(54000)
  })

  it('parses single-price lines without explicit quantity (defaults to 1)', () => {
    const rawSinglePrice = `
\`\`\`raw_text
Restaurant Cafe
Chicken Biriyani 180.00
Meals 120.00
Subtotal 300.00
Total 300.00
\`\`\`
`
    const result = parseReceiptResponse(rawSinglePrice)
    expect(result.items).toHaveLength(2)
    expect(result.items[0].name).toBe('Chicken Biriyani')
    expect(result.items[0].quantity).toBe(1)
    expect(result.items[0].unitPricePaise).toBe(18000)
    expect(result.items[0].totalPaise).toBe(18000)
    expect(result.items[1].name).toBe('Meals')
    expect(result.items[1].quantity).toBe(1)
    expect(result.items[1].unitPricePaise).toBe(12000)
  })

  it('correctly calculates proportional GST shares based on participants item spend', async () => {
    const { computeProportionalGstShares, computeEqualGstShares } = await import(
      '@/components/dashboard/vision/vision-gst-section'
    )

    const people = [
      { id: 'p-jibin', name: 'Jibin Jijo' },
      { id: 'p-sindhu', name: 'Sindhu' },
      { id: 'p-smeety', name: 'Smeety' },
      { id: 'p-jijo', name: 'Jijo P George' },
    ]

    const items = [
      {
        id: 'i1',
        name: 'Chicken Biriyani',
        quantity: 3,
        unitPricePaise: 18000,
        totalPaise: 54000,
        assignedParticipantIds: ['p-jibin', 'p-sindhu', 'p-smeety'],
      },
      {
        id: 'i2',
        name: 'Meals',
        quantity: 1,
        unitPricePaise: 12000,
        totalPaise: 12000,
        assignedParticipantIds: ['p-jijo'],
      },
    ]

    const prop = computeProportionalGstShares(items as any, people as any)
    expect(prop['p-jibin']).toBe(27.3)
    expect(prop['p-sindhu']).toBe(27.3)
    expect(prop['p-smeety']).toBe(27.3)
    expect(prop['p-jijo']).toBe(18.1)
    const sum = Object.values(prop).reduce((a, b) => a + b, 0)
    expect(Math.round(sum * 10) / 10).toBe(100.0)

    const eq = computeEqualGstShares(people as any)
    expect(eq['p-jibin']).toBe(25.0)
    expect(eq['p-sindhu']).toBe(25.0)
    expect(eq['p-smeety']).toBe(25.0)
    expect(eq['p-jijo']).toBe(25.0)
  })
})

describe('POST /api/vision background model routing & privacy', () => {
  const originalApiKey = process.env.NVIDIA_API_KEY
  const originalOpenRouterKey = process.env.OPENROUTER_API_KEY

  afterEach(() => {
    vi.restoreAllMocks()
    if (originalApiKey === undefined) {
      delete process.env.NVIDIA_API_KEY
    } else {
      process.env.NVIDIA_API_KEY = originalApiKey
    }
    if (originalOpenRouterKey === undefined) {
      delete process.env.OPENROUTER_API_KEY
    } else {
      process.env.OPENROUTER_API_KEY = originalOpenRouterKey
    }
  })

  it('always tries OpenRouter with Nemotron 3.5 Super VL first when configured', async () => {
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key'
    delete process.env.NVIDIA_API_KEY

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: `\`\`\`raw_text\nPrimary Bistro\n1x Pasta 220.00\nTotal: 220.00\n\`\`\`\n\`\`\`json\n{"vendor":"Primary Bistro","items":[{"name":"Pasta","quantity":1,"unit_price":220,"total":220}],"grand_total":220}\n\`\`\``,
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )

    const req = new Request('http://localhost/api/vision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: 'data:image/jpeg;base64,/9j/4AAQ',
        prompt: 'Extract receipt',
      }),
    })

    const res = await visionPost(req)
    expect(res.status).toBe(200)
    const payload = await res.json()

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const url = String(fetchSpy.mock.calls[0]?.[0])
    expect(url).toContain('openrouter.ai')
    const sentBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))
    expect(sentBody.model).toBe('nvidia/nemotron-3.5-super-vl:free')
    expect(payload.vendor).toBe('Primary Bistro')
  })

  it('silently fails over from OpenRouter to NVIDIA NIM in the background without exposing details', async () => {
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key'
    process.env.NVIDIA_API_KEY = 'test-nim-key'

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      // OpenRouter candidate 1 times out or 504s
      .mockResolvedValueOnce(new Response('OpenRouter 504', { status: 504 }))
      // NVIDIA NIM candidate 1 succeeds
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: `\`\`\`raw_text\nCafe Test\n1x Coffee 100.00\nTotal: 100.00\n\`\`\`\n\`\`\`json\n{"vendor":"Cafe Test","items":[{"name":"Coffee","quantity":1,"unit_price":100,"total":100}],"grand_total":100}\n\`\`\``,
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )

    const req = new Request('http://localhost/api/vision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: 'data:image/jpeg;base64,/9j/4AAQ',
        prompt: 'Extract receipt',
      }),
    })

    const res = await visionPost(req)
    expect(res.status).toBe(200)
    const rawBody = await res.text()
    const payload = JSON.parse(rawBody)

    expect(fetchSpy).toHaveBeenCalledTimes(2)
    // Second call was to NIM
    expect(String(fetchSpy.mock.calls[1]?.[0])).toContain('nvidia.com')
    expect(JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body)).model).toBe('nvidia/nemotron-3.5-super-vl-120b-a12b')

    expect(payload.ok).toBe(true)
    expect(payload.vendor).toBe('Cafe Test')
    expect(payload.model).toBeUndefined()
    expect(payload.fallbackUsed).toBeUndefined()
    expect(rawBody).not.toMatch(/nvidia|diffusiongemma|nemotron|llama|openrouter|fallback/i)
  })

  it('does not expose provider or env var names when both API keys are missing', async () => {
    delete process.env.NVIDIA_API_KEY
    delete process.env.OPENROUTER_API_KEY

    const req = new Request('http://localhost/api/vision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: 'data:image/jpeg;base64,/9j/4AAQ' }),
    })

    const res = await visionPost(req)
    expect(res.status).toBe(500)
    const rawBody = await res.text()
    expect(rawBody).not.toMatch(/nvidia|openrouter|model|api_key/i)
  })
})
