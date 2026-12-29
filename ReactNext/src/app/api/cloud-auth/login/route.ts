import { NextResponse } from 'next/server'
import {
  loginLocalUser,
  findExistingAccountByEmail,
  createCloudSession,
  getUnifiedIdentity,
  getAuthUserProfile,
  upsertLocalAuthUser,
  recordIdentityVerification,
} from '@/lib/supabase/db'
import {
  isGmailEmail,
  validateGmailAddress,
  validateStrongPassword,
  pickBestDisplayName,
  formatNameFromEmail,
} from '@/lib/auth-validation'

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const identifier = typeof body?.identifier === 'string' ? body.identifier : ''
    const password = typeof body?.password === 'string' ? body.password : ''

    const emailCheck = validateGmailAddress(identifier)
    if (!emailCheck.valid || !emailCheck.normalizedEmail) {
      return NextResponse.json(
        {
          success: false,
          code: 'INVALID_GMAIL',
          error: emailCheck.error || 'Please sign in with a valid @gmail.com address.',
        },
        { status: 400 }
      )
    }
    const cleanEmail = emailCheck.normalizedEmail

    const passwordCheck = validateStrongPassword(password, { email: cleanEmail })
    if (!passwordCheck.valid) {
      return NextResponse.json(
        {
          success: false,
          code: 'WEAK_PASSWORD',
          error:
            passwordCheck.error ||
            'Password does not meet quality requirements (8+ chars, uppercase, lowercase, number, symbol, and no weak patterns like 1234).',
        },
        { status: 400 }
      )
    }

    const result = await loginLocalUser(cleanEmail, password)

    if (!result.success || !result.identity) {
      if (result.error === 'User not found') {
        const existingGoogle = await findExistingAccountByEmail(cleanEmail).catch(() => null)
        if (existingGoogle?.exists && existingGoogle.hasGoogle) {
          return NextResponse.json(
            {
              success: false,
              code: 'USE_GOOGLE_OAUTH',
              error:
                'This Gmail was created with Google Sign-In and does not have a separate password. Click Continue with Google above.',
            },
            { status: 401 }
          )
        }

        return NextResponse.json(
          {
            success: false,
            code: 'ACCOUNT_NOT_FOUND',
            error:
              'No SplitLedger account found for this Gmail. Click Create Account or Continue with Google first.',
          },
          { status: 404 }
        )
      }

      return NextResponse.json(
        { success: false, code: 'INVALID_CREDENTIALS', error: result.error || 'Invalid credentials.' },
        { status: 401 }
      )
    }

    let verificationEvent: {
      action: 'ACCOUNT_CREATION' | 'VERIFICATION'
      count: number
      timestamp: string
    } | null = null
    try {
      const authUid = await upsertLocalAuthUser({
        identityId: result.identity.id,
        email: result.identity.email || cleanEmail,
        name: result.identity.displayName,
      })
      const evt = await recordIdentityVerification({
        identityId: authUid,
        channel: 'email',
      })
      if (evt) {
        verificationEvent = {
          action: evt.verificationAction,
          count: evt.verificationCount,
          timestamp: evt.verifiedTimestamp,
        }
      }
    } catch (evtErr) {
      console.warn('Local login verification log warning:', evtErr)
    }

    const forwarded = request.headers.get('x-forwarded-for')
    const clientIp = forwarded ? forwarded.split(',')[0].trim() : '127.0.0.1'
    const userAgent = request.headers.get('user-agent') || ''

    const session = await createCloudSession(result.identity.id, clientIp, userAgent)
    const [unified, authProf] = await Promise.all([
      getUnifiedIdentity(result.identity.id),
      getAuthUserProfile(result.identity.id).catch(() => null),
    ])
    const resolvedPhone = unified?.phone?.e164Phone || authProf?.phone || null
    const resolvedEmail = result.identity.email || cleanEmail
    const resolvedName =
      pickBestDisplayName(
        unified?.profile?.displayName,
        authProf?.name,
        result.identity.displayName,
        formatNameFromEmail(resolvedEmail)
      ) || 'User'
    const hasGoogle = Boolean(unified?.google?.email || authProf?.hasGoogle)
    const hasGmail = isGmailEmail(resolvedEmail)
    const hasPhone = Boolean(resolvedPhone)
    const resolvedTelegram =
      unified?.telegram ||
      (authProf?.hasTelegram
        ? {
            telegramUserId: authProf.telegramUserId,
            telegramUsername: authProf.telegramUsername,
          }
        : null)
    const hasTelegram = Boolean(resolvedTelegram?.telegramUserId)

    const response = NextResponse.json(
      {
        success: true,
        user: {
          id: result.identity.id,
          username: result.identity.username,
          email: resolvedEmail,
          name: resolvedName,
          avatarUrl: result.identity.avatarUrl,
          phone: resolvedPhone,
          hasGoogle,
          hasGmail,
          hasPhone,
          hasTelegram,
          telegramUserId: resolvedTelegram?.telegramUserId ?? null,
          telegramUsername: resolvedTelegram?.telegramUsername ?? null,
        },
        hasGoogle,
        hasGmail,
        hasPhone,
        hasTelegram,
        unified,
        verification: verificationEvent,
        sessionToken: session.sessionToken,
      },
      { status: 200 }
    )

    response.cookies.set('cloud_session', session.sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60,
    })
    response.cookies.set('cloud_session_active', '1', {
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60,
    })

    return response
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Login failed' },
      { status: 500 }
    )
  }
}
