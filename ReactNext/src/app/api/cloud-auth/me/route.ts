import { NextResponse } from 'next/server'
import {
  verifyCloudSession,
  getUnifiedIdentity,
  getIdentityVerificationStats,
  getAuthUserProfile,
  syncUnifiedDisplayName,
} from '@/lib/supabase/db'
import {
  isGmailEmail,
  isEmailLikeName,
  pickBestDisplayName,
  formatNameFromEmail,
} from '@/lib/auth-validation'

function extractSessionToken(request: Request): string | null {
  const authHeader = request.headers.get('authorization')
  const cookieHeader = request.headers.get('cookie') || ''

  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.substring(7)
  }
  const match = cookieHeader.match(/cloud_session=([^;]+)/)
  return match ? match[1] : null
}

export async function GET(request: Request) {
  try {
    const cookieHeader = request.headers.get('cookie') || ''
    const hasCookieHint = cookieHeader.includes('cloud_session_active=1')
    const token = extractSessionToken(request)

    if (!token) {
      if (hasCookieHint) {
        const res = NextResponse.json(
          {
            authenticated: false,
            sessionExpired: true,
            code: 'SESSION_EXPIRED',
            error: 'Session expired. Please log in again.',
          },
          { status: 401 }
        )
        res.cookies.delete('cloud_session')
        res.cookies.delete('cloud_session_active')
        return res
      }
      return NextResponse.json(
        { authenticated: false, error: 'No active session token' },
        { status: 401 }
      )
    }

    const session = await verifyCloudSession(token)
    if (!session) {
      const res = NextResponse.json(
        {
          authenticated: false,
          sessionExpired: true,
          code: 'SESSION_EXPIRED',
          error: 'Session expired. Please log in again.',
        },
        { status: 401 }
      )
      res.cookies.delete('cloud_session')
      res.cookies.delete('cloud_session_active')
      return res
    }

    const [unified, verificationStats, authProfile] = await Promise.all([
      getUnifiedIdentity(session.identityId),
      getIdentityVerificationStats(session.identityId).catch(() => null),
      getAuthUserProfile(session.identityId).catch(() => null),
    ])

    const resolvedPhone = unified?.phone?.e164Phone || authProfile?.phone || null
    const resolvedEmail =
      session.email ||
      authProfile?.email ||
      unified?.google?.email ||
      unified?.credentials?.email ||
      ''
    const resolvedDisplayName =
      pickBestDisplayName(
        unified?.profile?.displayName,
        authProfile?.name,
        session.displayName,
        formatNameFromEmail(resolvedEmail)
      ) || 'User'
    const resolvedAvatar = session.avatarUrl || authProfile?.avatarUrl || null
    const hasGoogle = Boolean(unified?.google?.email || authProfile?.hasGoogle)
    const hasGmail = isGmailEmail(resolvedEmail) || isGmailEmail(unified?.credentials?.email)
    const hasPhone = Boolean(resolvedPhone)
    const resolvedTelegram = unified?.telegram || (authProfile?.hasTelegram ? {
      telegramUserId: authProfile.telegramUserId,
      telegramUsername: authProfile.telegramUsername,
    } : null)
    const hasTelegram = Boolean(resolvedTelegram?.telegramUserId)

    return NextResponse.json({
      authenticated: true,
      identityId: session.identityId,
      user: {
        id: session.identityId,
        displayName: resolvedDisplayName,
        username: session.username,
        email: resolvedEmail,
        avatarUrl: resolvedAvatar,
        phone: resolvedPhone,
        hasGoogle,
        hasGmail,
        hasPhone,
        hasTelegram,
        telegramUserId: resolvedTelegram?.telegramUserId ?? null,
        telegramUsername: resolvedTelegram?.telegramUsername ?? null,
      },
      phone: resolvedPhone,
      hasGoogle,
      hasGmail,
      hasPhone,
      sessionToken: token,
      hasTelegram,
      telegram: resolvedTelegram,
      unified,
      verificationStats,
    })
  } catch (error: any) {
    return NextResponse.json(
      { authenticated: false, error: error?.message || 'Internal server error' },
      { status: 500 }
    )
  }
}

export async function PATCH(request: Request) {
  try {
    const token = extractSessionToken(request)
    if (!token) {
      return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 })
    }

    const session = await verifyCloudSession(token)
    if (!session) {
      const res = NextResponse.json(
        {
          success: false,
          sessionExpired: true,
          code: 'SESSION_EXPIRED',
          error: 'Session expired. Please log in again.',
        },
        { status: 401 }
      )
      res.cookies.delete('cloud_session')
      res.cookies.delete('cloud_session_active')
      return res
    }

    const body = await request.json().catch(() => ({}))
    const cleanName = typeof body?.displayName === 'string' ? body.displayName.trim().slice(0, 80) : ''

    if (cleanName.length < 2) {
      return NextResponse.json(
        { success: false, error: 'Please enter a display name of at least 2 characters.' },
        { status: 400 }
      )
    }

    if (isEmailLikeName(cleanName, session.email) || !/[a-zA-Z]/.test(cleanName)) {
      return NextResponse.json(
        { success: false, error: 'Please enter your name (with letters), not an email address.' },
        { status: 400 }
      )
    }

    await syncUnifiedDisplayName(session.identityId, cleanName, true)

    return NextResponse.json({
      success: true,
      displayName: cleanName,
    })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to update profile' },
      { status: 500 }
    )
  }
}

