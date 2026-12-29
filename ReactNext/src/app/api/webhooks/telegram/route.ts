import { NextResponse } from 'next/server'
import { phoneVerification } from '@/lib/phone-verification/service'

export const dynamic = 'force-dynamic'

/**
 * GET Handler: Telegram Webhook Diagnostic & Health Check.
 */
export async function GET() {
  const isBotConfigured = Boolean((process.env.TELEGRAM_BOT_TOKEN || '').trim())
  const rawBotUsername =
    process.env.TELEGRAM_BOT_USERNAME ||
    process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME ||
    'SplitLedgerVerifyBot'
  const botUsername = rawBotUsername.replace(/^@/, '').trim()

  return NextResponse.json({
    status: 'ok',
    service: 'SplitLedger Telegram Contact Verification Webhook',
    botConfigured: isBotConfigured,
    botUsername,
    simulatorDisabled: true,
    timestamp: new Date().toISOString(),
  })
}

/**
 * POST Handler: Processes incoming genuine Telegram Bot API Webhook updates ONLY.
 * All verification simulators are permanently disabled.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))

    // 1. Permanently block any simulated verification requests
    if (body?.simulate === true) {
      return NextResponse.json(
        { ok: false, error: 'Verification simulator is permanently disabled. Use real Telegram verification.' },
        { status: 403 }
      )
    }

    // 2. Verify Secret Token Header (enforced in production)
    const webhookSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim()
    if (process.env.NODE_ENV === 'production' && !webhookSecret) {
      return NextResponse.json(
        { ok: false, error: 'Webhook secret not configured on server' },
        { status: 503 }
      )
    }
    if (webhookSecret) {
      const secretHeader = request.headers.get('x-telegram-bot-api-secret-token')
      if (secretHeader !== webhookSecret) {
        return NextResponse.json(
          { ok: false, error: 'Unauthorized secret token' },
          { status: 401 }
        )
      }
    }

    // 3. Process live Telegram update
    const result = await phoneVerification.processTelegramUpdate(body)

    // Telegram Bot API always requires HTTP 200 OK acknowledgment
    return NextResponse.json({ ok: true, result }, { status: 200 })
  } catch (error: any) {
    console.error('Telegram webhook processing error:', error?.message)
    // Return 200 to Telegram even on non-fatal error so it doesn't repeatedly retry
    return NextResponse.json(
      { ok: true, error: error?.message || 'Handled with internal error' },
      { status: 200 }
    )
  }
}

