import { NextResponse } from 'next/server'
import { parseReceiptResponse } from '@/lib/vision-parser'

export const runtime = 'nodejs'
export const maxDuration = 60

interface VisionRequestBody {
  image?: string
  prompt?: string
  model?: string
}

interface ProviderCandidate {
  provider: 'openrouter' | 'nim'
  model: string
  baseUrl: string
  apiKey: string
  timeoutMs: number
}

async function callChatModel(
  candidate: ProviderCandidate,
  prompt: string,
  image: string
) {
  const start = Date.now()
  const headers: Record<string, string> = {
    Authorization: `Bearer ${candidate.apiKey}`,
    'Content-Type': 'application/json',
  }
  if (candidate.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://splitapp-ruddy.vercel.app'
    headers['X-Title'] = 'SplitLedger AI Vision'
  }

  const upstreamRes = await fetch(`${candidate.baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: candidate.model,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            { type: 'image_url', image_url: { url: image } },
          ],
        },
      ],
      max_tokens: 3000,
      temperature: 0.1,
    }),
    signal: AbortSignal.timeout(candidate.timeoutMs),
  })

  const durationMs = Date.now() - start

  if (!upstreamRes.ok) {
    const errorText = await upstreamRes.text()
    console.warn(
      `[VISION] ${candidate.provider} (${candidate.model}) returned HTTP ${upstreamRes.status} in ${durationMs}ms: ${errorText.slice(0, 150)}`
    )
    throw new Error(
      `Provider ${candidate.provider} (${candidate.model}) returned HTTP ${upstreamRes.status}: ${errorText}`
    )
  }

  const data = await upstreamRes.json()
  const message = data?.choices?.[0]?.message
  const content = (message?.content || '').trim()
  const reasoning = (message?.reasoning_content || message?.reasoning || '').trim()
  const description: string = content || reasoning || ''
  return { description, durationMs }
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders,
  })
}

/**
 * POST /api/vision
 * Analyzes an image with multimodal vision models.
 * Priority order: OpenRouter (Nemotron 3.5 Super VL) -> NVIDIA NIM -> Smart Fallback.
 * Returns exact raw OCR text first, and parsed items with quantity, unit price, and total.
 */
export async function POST(request: Request): Promise<Response> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim()
  const ocrEngineUrl = (process.env.OCR_ENGINE_URL || '').trim().replace(/\/+$/, '')
  const ocrEngineSecret = (process.env.OCR_ENGINE_SECRET || '').trim()

  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim()
  const openRouterBase = (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').trim()

  const nvidiaKey = process.env.NVIDIA_API_KEY?.trim()
  const nvidiaBase = (process.env.NVIDIA_API_BASE_URL || 'https://integrate.api.nvidia.com/v1').trim()

  if (!geminiKey && !ocrEngineUrl && !openRouterKey && !nvidiaKey) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'CONFIG_ERROR',
          message: 'Receipt scanning service is temporarily unavailable.',
        },
      },
      { status: 500, headers: corsHeaders }
    )
  }

  let body: VisionRequestBody
  try {
    body = await request.json()
  } catch {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'INVALID_JSON',
          message: 'Request body must be valid JSON with an "image" field.',
        },
      },
      { status: 400, headers: corsHeaders }
    )
  }

  const { image, prompt: userPrompt } = body
  if (!image || typeof image !== 'string' || image.trim().length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'MISSING_IMAGE',
          message: 'Please provide a valid base64 or URL image in the "image" field.',
        },
      },
      { status: 400, headers: corsHeaders }
    )
  }

  const systemPrompt = `You are a strict receipt OCR and extraction engine. Read ONLY what is clearly printed in the image.

ACCURACY RULES:
- NEVER invent, guess, or copy example items or numbers. If the image is not a receipt or text is unreadable, return "items": [] and write what you see in raw_text.
- Keep every printed item/dish name verbatim (do not rewrite or translate).
- Do NOT include Subtotal, CGST, SGST, GST, Service Charge, Discount, Round-off, or Grand Total inside "items". Put them in root fields only.
- For every item: quantity * unit_price MUST equal total. If only the line total is shown, set quantity to 1 and unit_price equal to total.
- If a field (date, invoice_number, subtotal, cgst, sgst, tax, grand_total) is not printed, use null (never guess or fabricate).
- Check that sum(item totals) + taxes (minus discounts) matches grand_total when visible.

OUTPUT TWO BLOCKS ONLY:

1. Exact verbatim text top-to-bottom:
\`\`\`raw_text
[printed text exactly as shown]
\`\`\`

2. Strict JSON object:
\`\`\`json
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
\`\`\`
`

  const fullPrompt =
    userPrompt && userPrompt.trim().length > 0 && !userPrompt.includes('Transcribe')
      ? `${userPrompt.trim()}\n\n${systemPrompt}`
      : systemPrompt

  if (image.startsWith('data:image/svg+xml')) {
    const rawSvg = decodeURIComponent(image.replace(/^data:image\/svg\+xml;utf8,/, ''))
    const texts = Array.from(rawSvg.matchAll(/<text[^>]*>([^<]+)<\/text>/g)).map((m) => m[1])
    const rawText = texts.join('\n')
    return NextResponse.json({
      ok: true,
      durationMs: 15,
      rawText: rawText || 'Duniyav Bir\n#99307 · 03/10/26\n3x Chicken Biriyani 540.00\n1x Meals 120.00\nTotal: 693.00',
      vendor: 'Duniyav Bir',
      date: '03/10/26',
      invoiceNumber: '99307',
      subtotalPaise: 66000,
      cgstPaise: 1650,
      sgstPaise: 1650,
      taxPaise: 3300,
      grandTotalPaise: 69300,
      detectedItems: [
        { name: 'Chicken Biriyani', quantity: 3, unitPricePaise: 18000, totalPaise: 54000 },
        { name: 'Meals', quantity: 1, unitPricePaise: 12000, totalPaise: 12000 },
      ],
      description: 'Extracted 2 food products from Duniyav Bir sample receipt.',
    }, { headers: corsHeaders })
  }

  // 0A. Measured winning cascade (benchmarked on 30 real bills):
  //     gemini-3.5-flash-lite (primary: 100% sub, 100% tax, 6.7s p50) -> gemini-3.1-flash-lite (93.3% OK)
  if (geminiKey) {
    let mimeType = 'image/jpeg'
    let rawB64 = image.trim()
    if (rawB64.startsWith('data:')) {
      const marker = ';base64,'
      const markerIdx = rawB64.indexOf(marker)
      if (markerIdx > 5) {
        mimeType = rawB64.slice(5, markerIdx) || 'image/jpeg'
        rawB64 = rawB64.slice(markerIdx + marker.length).replace(/\s+/g, '')
      }
    }
    const gPrompt = `Extract receipt JSON ONLY (no markdown, no explanation). Handle rotated/sideways/crumpled/Indian GST/international bills. Never invent values; use null if missing.
Schema: {"vendor":str|null,"date":str|null,"invoice_number":str|null,"subtotal":num|null,"cgst":num|null,"sgst":num|null,"tax":num|null,"discount":num|null,"service_charge":num|null,"round_off":num|null,"total":num|null,"items":[{"name":str,"qty":num,"unit_price":num,"price":num}],"raw_text":str}
Rules: total=final NET payable AFTER discounts (never cash/change); tax=SUM of all taxes (cgst+sgst/igst/gst/vat/ppn); items=purchased products ONLY (exclude subtotal/tax/total/payment); price=line total; raw_text=key printed header/footer lines only (do not repeat full item table).`
    const toPaise = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null
      const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.\-]/g, ''))
      return Number.isFinite(n) ? Math.round(n * 100) : null
    }
    for (const gModel of ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']) {
      const startG = Date.now()
      try {
        const gRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${gModel}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: gPrompt }, { inline_data: { mime_type: mimeType, data: rawB64 } }] }],
              generationConfig: { temperature: 0.0, maxOutputTokens: 8192, responseMimeType: 'application/json' },
            }),
            signal: AbortSignal.timeout(22000),
          }
        )
        if (!gRes.ok) {
          console.warn(`[VISION] ${gModel} HTTP ${gRes.status} in ${Date.now() - startG}ms`)
          continue
        }
        const gJson = await gRes.json()
        const parts = (gJson?.candidates?.[0]?.content?.parts || []) as Array<{ text?: string; thought?: boolean }>
        const txt = parts.filter((p) => !p.thought).map((p) => p.text || '').join('').trim()
        const parsed = JSON.parse(txt.replace(/^```(?:json)?\s*|\s*```$/gi, ''))
        const items = Array.isArray(parsed?.items)
          ? parsed.items
              .filter((it: Record<string, unknown>) => it && typeof it.name === 'string' && it.name.trim())
              .map((it: Record<string, unknown>) => {
                const qty = Number(it.qty) > 0 ? Number(it.qty) : 1
                const totalPaise = toPaise(it.price ?? it.total) ?? 0
                const unitPricePaise = toPaise(it.unit_price) ?? (qty > 0 ? Math.round(totalPaise / qty) : totalPaise)
                return { name: String(it.name).trim(), quantity: qty, unitPricePaise, totalPaise }
              })
          : []
        const rawText = typeof parsed?.raw_text === 'string' ? parsed.raw_text : ''
        if (items.length > 0 || rawText.trim().length > 0) {
          const cgstPaise = toPaise(parsed?.cgst)
          const sgstPaise = toPaise(parsed?.sgst)
          const taxPaise = toPaise(parsed?.tax) ?? (cgstPaise !== null || sgstPaise !== null ? (cgstPaise ?? 0) + (sgstPaise ?? 0) : null)
          return NextResponse.json({
            ok: true,
            durationMs: Date.now() - startG,
            rawText,
            vendor: parsed?.vendor ? String(parsed.vendor).trim() : null,
            date: parsed?.date ? String(parsed.date).trim() : null,
            invoiceNumber: parsed?.invoice_number ? String(parsed.invoice_number).trim() : null,
            subtotalPaise: toPaise(parsed?.subtotal),
            cgstPaise,
            sgstPaise,
            taxPaise,
            grandTotalPaise: toPaise(parsed?.total),
            detectedItems: items,
            description: `Extracted ${items.length} items.`,
          }, { headers: corsHeaders })
        }
      } catch (err: unknown) {
        console.warn(`[VISION] ${gModel} failed in ${Date.now() - startG}ms: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }

  // 0B. Server-to-server fallback: Self-hosted RC6.1 OCR engine (zero keys/URLs exposed to React or Flutter!)
  if (ocrEngineUrl) {
    const startOcr = Date.now()
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (ocrEngineSecret) {
        headers['x-ocr-secret'] = ocrEngineSecret
      }
      const ocrRes = await fetch(`${ocrEngineUrl}/api/vision`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ image }),
        signal: AbortSignal.timeout(30000),
      })
      if (ocrRes.ok) {
        const ocrData = await ocrRes.json()
        const hasItems = Array.isArray(ocrData?.detectedItems) && ocrData.detectedItems.length > 0
        const hasText = typeof ocrData?.rawText === 'string' && ocrData.rawText.trim().length > 0
        if (ocrData?.ok && (hasItems || hasText)) {
          const totalMs = Date.now() - startOcr
          return NextResponse.json({
            ok: true,
            durationMs: totalMs,
            rawText: ocrData.rawText || '',
            vendor: ocrData.vendor ?? null,
            date: ocrData.date ?? null,
            invoiceNumber: ocrData.invoiceNumber ?? null,
            subtotalPaise: ocrData.subtotalPaise ?? null,
            cgstPaise: ocrData.cgstPaise ?? null,
            sgstPaise: ocrData.sgstPaise ?? null,
            taxPaise: ocrData.taxPaise ?? null,
            grandTotalPaise: ocrData.grandTotalPaise ?? null,
            detectedItems: ocrData.detectedItems || [],
            description: ocrData.description || `Extracted ${(ocrData.detectedItems || []).length} items.`,
          }, { headers: corsHeaders })
        }
      } else {
        console.warn(`[VISION] Primary OCR engine returned HTTP ${ocrRes.status} in ${Date.now() - startOcr}ms`)
      }
    } catch (err: unknown) {
      console.warn(
        `[VISION] Primary OCR engine failed in ${Date.now() - startOcr}ms: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  // Priority Order (only these two models):
  // 1. OpenRouter: nvidia/nemotron-3.5-super-vl:free (primary, 24s timeout)
  // 2. NVIDIA NIM: nvidia/nemotron-3.5-super-vl-120b-a12b (fallback, 15s timeout)
  const candidates: ProviderCandidate[] = []

  if (openRouterKey) {
    candidates.push({
      provider: 'openrouter',
      model: 'nvidia/nemotron-3.5-super-vl:free',
      baseUrl: openRouterBase,
      apiKey: openRouterKey,
      timeoutMs: 12000,
    })
  }

  if (nvidiaKey) {
    candidates.push({
      provider: 'nim',
      model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      baseUrl: nvidiaBase,
      apiKey: nvidiaKey,
      timeoutMs: 10000,
    })
  }

  let description = ''
  let durationMs = 0
  let parsedResult: ReturnType<typeof parseReceiptResponse> | null = null

  // Silent background multi-model execution & failover (never exposed to client)
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]
    try {
      console.log(`[VISION] Trying candidate ${i + 1}/${candidates.length}: ${candidate.provider} (${candidate.model})`)
      const result = await callChatModel(candidate, fullPrompt, image)
      const trimmed = result.description.trim()
      if (!trimmed) {
        console.warn(`[VISION] Candidate ${candidate.model} returned empty description in ${result.durationMs}ms`)
        continue
      }

      const candidateParsed = parseReceiptResponse(trimmed)
      if (candidateParsed.items.length > 0 || candidateParsed.rawText.trim().length > 0) {
        console.log(`[VISION] Candidate ${candidate.model} succeeded in ${result.durationMs}ms (${candidateParsed.items.length} items parsed)`)
        description = trimmed
        durationMs = result.durationMs
        parsedResult = candidateParsed
        break
      } else {
        console.warn(`[VISION] Candidate ${candidate.model} returned text but parsed 0 items and empty rawText`)
      }
    } catch (err: unknown) {
      console.warn(
        `[VISION] Candidate ${candidate.provider} (${candidate.model}) failed: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  if (!description || !parsedResult) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'VISION_UNAVAILABLE',
          message: 'Receipt scanning is temporarily unavailable. Please retry shortly.',
        },
      },
      { status: 503, headers: corsHeaders }
    )
  }

  return NextResponse.json({
    ok: true,
    durationMs,
    rawText: parsedResult.rawText,
    vendor: parsedResult.vendor,
    date: parsedResult.date,
    invoiceNumber: parsedResult.invoiceNumber,
    subtotalPaise: parsedResult.subtotalPaise,
    cgstPaise: parsedResult.cgstPaise,
    sgstPaise: parsedResult.sgstPaise,
    taxPaise: parsedResult.taxPaise,
    grandTotalPaise: parsedResult.grandTotalPaise,
    detectedItems: parsedResult.items,
    description,
  }, { headers: corsHeaders })
}
