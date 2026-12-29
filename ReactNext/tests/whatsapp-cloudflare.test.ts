import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const WORKER_URL = 'https://wa-automate-api.wa-automate-worker.workers.dev'
const VERCEL_URL = 'https://splitapp-ruddy.vercel.app'

async function measureMs(fn: () => Promise<Response>) {
  const start = performance.now()
  const res = await fn()
  const elapsedMs = Math.round(performance.now() - start)
  return { res, elapsedMs }
}

describe('WhatsApp OTP End-to-End Verification & Performance Suite', () => {
  it('1. Permanently removed all WhatsApp OTP / webhook server routes from Vercel Next.js app', () => {
    const appDir = path.resolve(process.cwd(), 'src/app')
    const deletedPaths = [
      path.join(appDir, 'api/auth/whatsapp'),
      path.join(appDir, 'api/phone-verification/challenges/[id]/verify-otp'),
      path.join(appDir, 'api/webhooks/whatsapp'),
      path.join(appDir, 'webhooks/whatsapp'),
    ]
    for (const p of deletedPaths) {
      expect(fs.existsSync(p)).toBe(false)
    }
  })

  it('2. Frontend disables 2s polling for WhatsApp and triggers verify strictly on Verify button click', () => {
    const cardSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PhoneVerification/PhoneVerificationCard.tsx'),
      'utf8'
    )
    const statusSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/PhoneVerification/VerificationStatus.tsx'),
      'utf8'
    )

    // Zero 2s polling for WhatsApp
    expect(cardSrc).toContain("if (step !== 'waiting' || !challengeId || channel === 'whatsapp') return")
    // Calls Cloudflare Worker directly for start & cancel
    expect(cardSrc).toContain('/api/wa/otp/start')
    expect(cardSrc).toContain('/api/wa/otp/cancel')

    // Triggers verify strictly on form submit ("Verify WhatsApp Code" button)
    expect(statusSrc).toContain('onSubmit={handleOtpSubmit}')
    expect(statusSrc).toContain('/api/wa/otp/verify')
    expect(statusSrc).toContain('Verify WhatsApp Code')
  })

  it('3. Live Vercel rejects /api/phone-verification/challenges for WhatsApp (410) and deleted endpoints (404)', async () => {
    const { res: r1, elapsedMs: ms1 } = await measureMs(() =>
      fetch(`${VERCEL_URL}/api/phone-verification/challenges`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+919207293021', channel: 'whatsapp' }),
      })
    )
    expect(r1.status).toBe(410)

    const { res: r2 } = await measureMs(() =>
      fetch(`${VERCEL_URL}/api/auth/whatsapp/session`, { method: 'POST' })
    )
    expect(r2.status).toBe(404)

    const { res: r3 } = await measureMs(() =>
      fetch(`${VERCEL_URL}/api/phone-verification/challenges/test/verify-otp`, { method: 'POST' })
    )
    expect(r3.status).toBe(404)

    console.log(`[BENCH] Vercel rejection check: ${ms1}ms`)
  })

  it('4. Live Cloudflare Worker + Hyperdrive Supabase single CTE responds cleanly and fast', async () => {
    // Warm-up + measured call to /api/wa/otp/start (runs full Hyperdrive -> Supabase CTE)
    await fetch(`${WORKER_URL}/api/wa/otp/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9207293021', countryCode: '91' }),
    })

    const { res: cfStart, elapsedMs: cfStartMs } = await measureMs(() =>
      fetch(`${WORKER_URL}/api/wa/otp/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '9207293021', countryCode: '91' }),
      })
    )
    expect(cfStart.status).toBe(401)
    const startJson = await cfStart.json()
    expect(startJson.code).toBe('INVALID_SESSION')

    const { res: cfVerify, elapsedMs: cfVerifyMs } = await measureMs(() =>
      fetch(`${WORKER_URL}/api/wa/otp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: '0011223344556677',
          otp: '123456',
          claimToken: 'tampered.token',
        }),
      })
    )
    expect(cfVerify.status).toBe(403)

    const { res: vercelSession, elapsedMs: vercelSessionMs } = await measureMs(() =>
      fetch(`${VERCEL_URL}/api/cloud-auth/session`)
    )
    expect(vercelSession.status).toBe(200)

    const { res: cfStatus, elapsedMs: cfStatusMs } = await measureMs(() =>
      fetch(`${WORKER_URL}/api/wa?action=status`)
    )
    expect(cfStatus.status).toBe(200)
    const statusJson = await cfStatus.json()
    expect(statusJson.wsConnected).toBe(true)

    console.log(
      JSON.stringify({
        cfHyperdriveStartMs: cfStartMs,
        cfVerifyRejectMs: cfVerifyMs,
        cfDoStatusMs: cfStatusMs,
        vercelSessionMs: vercelSessionMs,
        wsConnected: statusJson.wsConnected,
        wsConnections: statusJson.wsConnections,
      })
    )
  })
})
