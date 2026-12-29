import { NextResponse } from 'next/server'
import { phoneVerification } from '@/lib/phone-verification/service'
import { verifyCloudSession } from '@/lib/supabase/db'

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const rawPhone = typeof body?.phone === 'string' ? body.phone : ''
    const requestedChannel = body?.channel === 'telegram' ? 'telegram' : 'whatsapp'

    // WhatsApp OTP backend has permanently moved to Cloudflare Workers
    if (requestedChannel === 'whatsapp') {
      return NextResponse.json(
        {
          success: false,
          code: 'WHATSAPP_MOVED_TO_CLOUDFLARE',
          error:
            'WhatsApp OTP backend has been moved to Cloudflare Workers (POST /api/wa/otp/start).',
        },
        { status: 410 }
      )
    }

    if (!rawPhone) {
      return NextResponse.json(
        { success: false, error: 'Phone number is required.' },
        { status: 400 }
      )
    }

    const forwarded = request.headers.get('x-forwarded-for')
    const realIp = request.headers.get('x-real-ip')
    const clientIp = forwarded ? forwarded.split(',')[0].trim() : realIp || '127.0.0.1'

    const authHeader = request.headers.get('authorization')
    const cookieHeader = request.headers.get('cookie') || ''
    let rawSessionToken: string | null = null
    if (authHeader?.startsWith('Bearer ')) {
      rawSessionToken = authHeader.substring(7)
    } else {
      const match = cookieHeader.match(/cloud_session=([^;]+)/)
      if (match) rawSessionToken = match[1]
    }

    const isOfflineTest = process.env.NODE_ENV === 'test' && !process.env.TEST_WITH_LIVE_DB
    let userId: string | undefined
    if (!isOfflineTest && rawSessionToken) {
      const session = await verifyCloudSession(rawSessionToken)
      if (session?.identityId) userId = session.identityId
    }

    const result = await phoneVerification.createChallenge({
      rawPhone,
      channel: 'telegram',
      clientIp,
      defaultCountryCode: body?.countryCode || '91',
      strictDefaultCountry: Boolean(body?.countryCode),
      userId,
    })

    if (!result.success) {
      let status = 400
      if (result.rateLimitResetMs) {
        status = 429
      } else if (result.code === 'TELEGRAM_NOT_LINKED') {
        status = 403
      } else if (
        result.code === 'TELEGRAM_ALREADY_LINKED' ||
        result.code === 'PHONE_ALREADY_CONNECTED_TO_GOOGLE' ||
        result.code === 'ACCOUNT_ALREADY_HAS_PHONE' ||
        result.code === 'ACCOUNT_ALREADY_HAS_TELEGRAM'
      ) {
        status = 409
      }
      return NextResponse.json(result, { status })
    }

    return NextResponse.json(result, { status: 201 })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Internal server error' },
      { status: 500 }
    )
  }
}
