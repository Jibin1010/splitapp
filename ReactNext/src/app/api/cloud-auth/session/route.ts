import { NextResponse } from 'next/server'
import {
  verifyCloudSession,
  revokeCloudSession,
  getUnifiedIdentity,
  getIdentityVerificationStats,
  getAuthUserProfile,
} from '@/lib/supabase/db'
import { isGmailEmail, pickBestDisplayName, formatNameFromEmail } from '@/lib/auth-validation'

export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get('authorization')
    const cookieHeader = request.headers.get('cookie') || ''
    const hasCookieHint = cookieHeader.includes('cloud_session_active=1')

    let token: string | null = null
    if (authHeader?.startsWith('Bearer ')) {
      token = authHeader.substring(7)
    } else {
      const match = cookieHeader.match(/cloud_session=([^;]+)/)
      if (match) token = match[1]
    }

    if (!token) {
      if (hasCookieHint) {
        const res = NextResponse.json(
          {
            authenticated: false,
            sessionExpired: true,
            code: 'SESSION_EXPIRED',
            error: 'Session expired. Please log in again.',
          },
          { status: 200 }
        )
        res.cookies.delete('cloud_session')
        res.cookies.delete('cloud_session_active')
        return res
      }
      return NextResponse.json({ authenticated: false }, { status: 200 })
    }

    const session = await verifyCloudSession(token)
    if (!session) {
      const res = NextResponse.json(
        {
          authenticated: false,
          sessionExpired: true,
          code: 'SESSION_EXPIRED',
          error: 'Session expired or account data is no longer in the database. Please log in again.',
        },
        { status: 200 }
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
      user: {
        id: session.identityId,
        name: resolvedDisplayName,
        username: session.username,
        email: resolvedEmail,
        avatarUrl: session.avatarUrl,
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
      telegram: resolvedTelegram,
      unified,
      verificationStats,
      sessionToken: token,
    })
  } catch (error: any) {
    return NextResponse.json({ authenticated: false, error: error?.message }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const cookieHeader = request.headers.get('cookie') || ''
    const match = cookieHeader.match(/cloud_session=([^;]+)/)
    const token = match ? match[1] : null

    if (token) {
      await revokeCloudSession(token)
    }

    const response = NextResponse.json({ success: true, message: 'Logged out' })
    response.cookies.delete('cloud_session')
    response.cookies.delete('cloud_session_active')
    return response
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error?.message }, { status: 500 })
  }
}

