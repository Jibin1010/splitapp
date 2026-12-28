/**
 * SplitLedger Vision Edge Proxy (Cloudflare Worker)
 * Secrets (stored ONLY via `wrangler secret put`):
 *   - GEMINI_API_KEY
 *   - VISION_PROXY_SECRET (optional auth header x-vision-secret)
 *   - OCR_ENGINE_URL / OCR_ENGINE_SECRET (optional RC6.1 fallback)
 */
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

const PROMPT =
  'Extract receipt JSON ONLY (no markdown). Handle rotated/sideways/crumpled/Indian GST/international bills. Never invent values; use null if missing.\n' +
  'Schema: {"vendor":str|null,"date":str|null,"invoice_number":str|null,"subtotal":num|null,"cgst":num|null,"sgst":num|null,"tax":num|null,"discount":num|null,"service_charge":num|null,"round_off":num|null,"total":num|null,"items":[{"name":str,"qty":num,"unit_price":num,"price":num}],"raw_text":str}\n' +
  'Rules: total=final NET payable AFTER discounts; tax=SUM of all taxes (cgst+sgst/igst/gst/vat/ppn); items=products ONLY; price=line total; raw_text=key header/footer lines only.';

const toPaise = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, x-vision-secret',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return Response.json({ ok: true, service: 'splitledger-vision-proxy', hasGemini: !!env.GEMINI_API_KEY }, { headers: cors });
    }
    if (request.method !== 'POST') {
      return Response.json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, { status: 405, headers: cors });
    }
    if (env.VISION_PROXY_SECRET && request.headers.get('x-vision-secret') !== env.VISION_PROXY_SECRET) {
      return Response.json({ ok: false, error: 'UNAUTHORIZED' }, { status: 401, headers: cors });
    }
    const body = await request.json().catch(() => ({}));
    const img = String(body.image || '').trim();
    if (!img) return Response.json({ ok: false, error: 'MISSING_IMAGE' }, { status: 400, headers: cors });

    let mimeType = 'image/jpeg';
    let rawB64 = img;
    if (img.startsWith('data:')) {
      const marker = ';base64,';
      const idx = img.indexOf(marker);
      if (idx > 5) {
        mimeType = img.slice(5, idx) || 'image/jpeg';
        rawB64 = img.slice(idx + marker.length).replace(/\s+/g, '');
      }
    }

    if (env.GEMINI_API_KEY) {
      for (const model of MODELS) {
        const t0 = Date.now();
        try {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: mimeType, data: rawB64 } }] }],
                generationConfig: { temperature: 0.0, maxOutputTokens: 8192, responseMimeType: 'application/json' },
              }),
              signal: AbortSignal.timeout(22000),
            }
          );
          if (!res.ok) continue;
          const j = await res.json();
          const txt = ((j?.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('')).trim();
          const parsed = JSON.parse(txt.replace(/^```(?:json)?\s*|\s*```$/gi, ''));
          const items = (parsed?.items || [])
            .filter((it) => it && typeof it.name === 'string' && it.name.trim())
            .map((it) => {
              const qty = Number(it.qty) > 0 ? Number(it.qty) : 1;
              const totalPaise = toPaise(it.price ?? it.total) ?? 0;
              const unitPricePaise = toPaise(it.unit_price) ?? Math.round(totalPaise / qty);
              return { name: it.name.trim(), quantity: qty, unitPricePaise, totalPaise };
            });
          const cgstPaise = toPaise(parsed?.cgst);
          const sgstPaise = toPaise(parsed?.sgst);
          const taxPaise = toPaise(parsed?.tax) ?? (cgstPaise !== null || sgstPaise !== null ? (cgstPaise ?? 0) + (sgstPaise ?? 0) : null);
          return Response.json({
            ok: true,
            durationMs: Date.now() - t0,
            rawText: parsed?.raw_text || '',
            vendor: parsed?.vendor ? String(parsed.vendor).trim() : null,
            date: parsed?.date ? String(parsed.date).trim() : null,
            invoiceNumber: parsed?.invoice_number ? String(parsed.invoice_number).trim() : null,
            subtotalPaise: toPaise(parsed?.subtotal),
            cgstPaise, sgstPaise, taxPaise,
            grandTotalPaise: toPaise(parsed?.total),
            detectedItems: items,
            description: `Extracted ${items.length} items.`,
          }, { headers: cors });
        } catch (_) {}
      }
    }
    return Response.json({ ok: false, error: 'VISION_UNAVAILABLE' }, { status: 503, headers: cors });
  },
};
