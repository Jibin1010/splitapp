import crypto from 'node:crypto'
import { NextResponse } from 'next/server'
import {
  registerLocalUser,
  loginLocalUser,
  findExistingAccountByEmail,
  createCloudSession,
  verifyCloudSession,
  getUnifiedIdentity,
  getAuthUserProfile,
  upsertLocalAuthUser,
  recordIdentityVerification,
} from '@/lib/supabase/db'
import {
  isGmailEmail,
  validateGmailAddress,
  validateStrongPassword,
  isEmailLikeName,
  pickBestDisplayName,
  formatNameFromEmail,
} from '@/lib/auth-validation'

function deriveSafeUsername(normalizedEmail: string): string {
  if (normalizedEmail.length <= 64) return normalizedEmail
  const prefix = normalizedEmail.split('@')[0].slice(0, 48)
  const hash = crypto.createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 12)
  return `${prefix}_${hash}`
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const rawEmail = typeof body?.email === 'string' ? body.email : ''
    const password = typeof body?.password === 'string' ? body.password : ''
    const displayName =
      typeof body?.displayName === 'string'
        ? body.displayName.trim().slice(0, 80)
        : typeof body?.username === 'string'
        ? body.username.trim().slice(0, 80)
        : ''

    if (!displayName || displayName.length < 2 || !/[a-zA-Z]/.test(displayName) || isEmailLikeName(displayName)) {
      return NextResponse.json(
        {
          success: false,
          code: 'INVALID_NAME',
          error: 'Please enter your full name (at least 2 letters, not an email address).',
        },
        { status: 400 }
      )
    }

    const emailCheck = validateGmailAddress(rawEmail)
    if (!emailCheck.valid || !emailCheck.normalizedEmail) {
      return NextResponse.json(
        {
          success: false,
          code: 'INVALID_GMAIL',
          error: emailCheck.error || 'Please enter a valid @gmail.com address.',
        },
        { status: 400 }
      )
    }
    const cleanEmail = emailCheck.normalizedEmail

    const passwordCheck = validateStrongPassword(password, {
      email: cleanEmail,
      name: displayName,
    })
    if (!passwordCheck.valid) {
      return NextResponse.json(
        {
          success: false,
          code: 'WEAK_PASSWORD',
          error:
            passwordCheck.error ||
            'Please choose a stronger password (8+ chars, uppercase, lowercase, number, and symbol).',
        },
        { status: 400 }
      )
    }

    // Derive active identity strictly from verified cloud session token
    let currentIdentityId: string | undefined
    const authHeader = request.headers.get('authorization')
    const cookieHeader = request.headers.get('cookie') || ''
    let token: string | null = null
    if (authHeader?.startsWith('Bearer ')) {
      token = authHeader.substring(7)
    } else {
      const match = cookieHeader.match(/cloud_session=([^;]+)/)
      if (match) token = match[1]
    }
    if (token) {
      const active = await verifyCloudSession(token)
      if (active?.identityId) {
        currentIdentityId = active.identityId
      }
    }

    // Check existing accounts cleanly to prevent duplicate account creation or passwordless bypass
    const existing = await findExistingAccountByEmail(cleanEmail)
    if (existing.exists) {
      if (existing.hasLocalCredentials) {
        const existingCheck = await loginLocalUser(cleanEmail, password)
        if (!existingCheck.success || !existingCheck.identity) {
          return NextResponse.json(
            {
              success: false,
              code: 'ACCOUNT_ALREADY_EXISTS',
              error:
                'An account with this Gmail already exists. Switch to Sign In with your password or Continue with Google.',
            },
            { status: 409 }
          )
        }

        let verificationEvent: {
          action: 'ACCOUNT_CREATION' | 'VERIFICATION'
          count: number
          timestamp: string
        } | null = null
        try {
          const authUid = await upsertLocalAuthUser({
            identityId: existingCheck.identity.id,
            email: existingCheck.identity.email || cleanEmail,
            name: existingCheck.identity.displayName,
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
          console.warn('Local register-login verification log warning:', evtErr)
        }

        const forwarded = request.headers.get('x-forwarded-for')
        const clientIp = forwarded ? forwarded.split(',')[0].trim() : '127.0.0.1'
        const userAgent = request.headers.get('user-agent') || ''

        const session = await createCloudSession(existingCheck.identity.id, clientIp, userAgent)
        const [unified, authProf] = await Promise.all([
          getUnifiedIdentity(existingCheck.identity.id),
          getAuthUserProfile(existingCheck.identity.id).catch(() => null),
        ])
        const resolvedPhone = unified?.phone?.e164Phone || authProf?.phone || null
        const hasGoogle = Boolean(unified?.google?.email || authProf?.hasGoogle)
        const hasGmail = isGmailEmail(existingCheck.identity.email || cleanEmail)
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

        const resolvedExistingEmail = existingCheck.identity.email || cleanEmail
        const resolvedExistingName =
          pickBestDisplayName(
            unified?.profile?.displayName,
            authProf?.name,
            existingCheck.identity.displayName,
            formatNameFromEmail(resolvedExistingEmail)
          ) || 'User'

        const response = NextResponse.json(
          {
            success: true,
            user: {
              id: existingCheck.identity.id,
              username: existingCheck.identity.username,
              email: resolvedExistingEmail,
              name: resolvedExistingName,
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
            alreadyExisted: true,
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
      }

      if (existing.hasGoogle && (!currentIdentityId || currentIdentityId !== existing.identityId)) {
        return NextResponse.json(
          {
            success: false,
            code: 'GOOGLE_ACCOUNT_EXISTS',
            error:
              'This Gmail is already registered via Google Sign-In. Please click Continue with Google to access your account.',
          },
          { status: 409 }
        )
      }
    }

    const user = await registerLocalUser({
      username: deriveSafeUsername(cleanEmail),
      email: cleanEmail,
      password,
      displayName,
      targetIdentityId: currentIdentityId,
    })

    let verificationEvent: {
      action: 'ACCOUNT_CREATION' | 'VERIFICATION'
      count: number
      timestamp: string
    } | null = null
    try {
      const authUid = await upsertLocalAuthUser({
        identityId: user.identityId,
        email: user.email || cleanEmail,
        name: user.displayName || displayName,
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
      console.warn('Local register verification log warning:', evtErr)
    }

    const forwarded = request.headers.get('x-forwarded-for')
    const clientIp = forwarded ? forwarded.split(',')[0].trim() : '127.0.0.1'
    const userAgent = request.headers.get('user-agent') || ''

    const session = await createCloudSession(user.identityId, clientIp, userAgent)
    const [unified, authProf] = await Promise.all([
      getUnifiedIdentity(user.identityId),
      getAuthUserProfile(user.identityId).catch(() => null),
    ])
    const regPhone = unified?.phone?.e164Phone || authProf?.phone || null
    const regHasGoogle = Boolean(unified?.google?.email || authProf?.hasGoogle)
    const regHasGmail = isGmailEmail(user.email || cleanEmail)
    const regHasPhone = Boolean(regPhone)
    const regTelegram =
      unified?.telegram ||
      (authProf?.hasTelegram
        ? {
            telegramUserId: authProf.telegramUserId,
            telegramUsername: authProf.telegramUsername,
          }
        : null)
    const regHasTelegram = Boolean(regTelegram?.telegramUserId)
    const resolvedRegEmail = user.email || cleanEmail
    const resolvedRegName =
      pickBestDisplayName(
        unified?.profile?.displayName,
        authProf?.name,
        user.displayName,
        displayName,
        formatNameFromEmail(resolvedRegEmail)
      ) || 'User'

    const response = NextResponse.json(
      {
        success: true,
        user: {
          id: user.identityId,
          username: user.username,
          email: resolvedRegEmail,
          name: resolvedRegName,
          phone: regPhone,
          hasGoogle: regHasGoogle,
          hasGmail: regHasGmail,
          hasPhone: regHasPhone,
          hasTelegram: regHasTelegram,
          telegramUserId: regTelegram?.telegramUserId ?? null,
          telegramUsername: regTelegram?.telegramUsername ?? null,
          isNewUser: user.isNewUser,
          isLinked: user.isLinked,
        },
        hasGoogle: regHasGoogle,
        hasGmail: regHasGmail,
        hasPhone: regHasPhone,
        hasTelegram: regHasTelegram,
        unified,
        verification: verificationEvent,
        sessionToken: session.sessionToken,
      },
      { status: 201 }
    )

    response.cookies.set('cloud_session', session.sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60, // 30 days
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
    const msg = error?.message || 'Registration failed'
    const status = msg.includes('already taken') || msg.includes('already registered') ? 409 : 500
    return NextResponse.json({ success: false, error: msg }, { status })
  }
}
