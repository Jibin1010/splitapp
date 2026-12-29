import { NextResponse } from 'next/server'
import { phoneVerification } from '@/lib/phone-verification/service'
import { verifyToken } from '@/lib/phone-verification/crypto'
import {
  isGmailEmail,
  isPlaceholderDisplayName,
  pickBestDisplayName,
  formatNameFromEmail,
} from '@/lib/auth-validation'
import {
  createCloudSession,
  verifyCloudSession,
  getUnifiedIdentity,
  getAuthUserProfile,
  syncUnifiedDisplayName,
  TELEGRAM_NOT_LINKED_TITLE,
} from '@/lib/supabase/db'

function parseCookie(cookieHeader: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`))
  return match ? decodeURIComponent(match[1]) : null
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    if (!id) {
      return NextResponse.json({ success: false, error: 'Challenge ID is required' }, { status: 400 })
    }

    const result = await phoneVerification.checkStatus(id)
    if (result.status === 'NOT_FOUND') {
      return NextResponse.json({ success: false, status: 'not_found', error: 'Challenge not found' }, { status: 404 })
    }

    let userObj: any = null
    let sessionTokenToSet: string | null = null
    let shouldSetActiveCookie = false
    let shouldClearClaim = false

    const isTest = process.env.NODE_ENV === 'test' && !process.env.TEST_WITH_LIVE_DB

    if (result.status === 'VERIFIED' && result.identityId && !isTest) {
      const cookieHeader = request.headers.get('cookie') || ''
      const rawSessionToken = parseCookie(cookieHeader, 'cloud_session')
      const rawClaim = parseCookie(cookieHeader, 'pv_claim')

      let existingSession: any = null
      if (rawSessionToken) {
        existingSession = await verifyCloudSession(rawSessionToken).catch(() => null)
      }

      let claimValid = false
      let claimName = ''
      if (rawClaim) {
        try {
          const parsed = JSON.parse(rawClaim)
          if (parsed?.cid === id && typeof parsed?.sig === 'string' && verifyToken(id, parsed.sig)) {
            claimValid = true
            claimName = typeof parsed.name === 'string' ? parsed.name.trim() : ''
          }
        } catch {
          // ignore malformed claim cookie
        }
      }

      // Apply optional typed name from login form (only if non-placeholder and not overwriting an established name)
      if (claimValid && claimName && !isPlaceholderDisplayName(claimName)) {
        await syncUnifiedDisplayName(result.identityId, claimName, false).catch(() => {})
      }

      // Issue an HTTP-only cloud_session cookie for the verified user if they don't already have one for this account
      if (claimValid && (!existingSession || existingSession.identityId !== result.identityId)) {
        try {
          const forwarded = request.headers.get('x-forwarded-for')
          const clientIp = forwarded ? forwarded.split(',')[0].trim() : '127.0.0.1'
          const userAgent = request.headers.get('user-agent') || ''
          const session = await createCloudSession(result.identityId, clientIp, userAgent)
          sessionTokenToSet = session.sessionToken
          shouldSetActiveCookie = true
          shouldClearClaim = true
        } catch (err) {
          console.warn('Telegram challenge cloud session issue warning:', err)
        }
      } else {
        if (existingSession?.identityId === result.identityId) {
          shouldSetActiveCookie = true
        }
        if (claimValid) {
          shouldClearClaim = true
        }
      }

      // Load unified profile so client receives the real merged identity details
      try {
        const [unified, authProf] = await Promise.all([
          getUnifiedIdentity(result.identityId).catch(() => null),
          getAuthUserProfile(result.identityId).catch(() => null),
        ])

        const resolvedEmail =
          unified?.google?.email ||
          unified?.credentials?.email ||
          authProf?.email ||
          ''

        const hasGoogle = Boolean(unified?.google?.email || authProf?.hasGoogle)

        const resolvedName =
          pickBestDisplayName(
            !hasGoogle && claimName ? claimName : null,
            unified?.profile?.displayName,
            authProf?.name,
            formatNameFromEmail(resolvedEmail)
          ) || 'User'

        const resolvedPhone =
          unified?.phone?.e164Phone ||
          authProf?.phone ||
          result.phoneNumber ||
          null

        const resolvedPhoto =
          unified?.profile?.avatarUrl ||
          authProf?.avatarUrl ||
          null

        const hasGmail = isGmailEmail(resolvedEmail)
        const resolvedTelegram = unified?.telegram?.telegramUserId
          ? unified.telegram
          : authProf?.hasTelegram
          ? {
              telegramUserId: authProf.telegramUserId,
              telegramUsername: authProf.telegramUsername,
            }
          : null
        const hasTelegram = Boolean(resolvedTelegram?.telegramUserId || result.channel === 'telegram')

        userObj = {
          id: result.identityId,
          name: resolvedName,
          email: resolvedEmail,
          phone: resolvedPhone,
          hasGoogle,
          hasGmail,
          hasPhone: Boolean(resolvedPhone),
          hasTelegram,
          telegramUserId: resolvedTelegram?.telegramUserId ?? null,
          telegramUsername: resolvedTelegram?.telegramUsername ?? null,
          photo: resolvedPhoto,
          createdAt: new Date().toISOString(),
        }
      } catch {
        // fallback handled cleanly by client
      }
    }

    const resolvedErrorCode = result.errorCode || null
    const conflictError =
      result.error ||
      (result.status === 'CANCELLED' &&
      result.actualSenderPhone &&
      result.phoneNumber &&
      result.actualSenderPhone === result.phoneNumber &&
      !result.numbersMatch
        ? 'This phone number cannot be connected because it is already linked to another Google account. One phone number cannot be connected to two Google accounts.'
        : undefined)

    const response = NextResponse.json({
      success: true,
      challengeId: id,
      status: result.status.toLowerCase(), // 'pending' | 'verified' | 'mismatch_rejected' | 'max_attempts_exceeded' | 'expired' | 'cancelled'
      channel: result.channel,
      phoneNumber: result.phoneNumber,
      actualSenderPhone: result.actualSenderPhone,
      numbersMatch: result.numbersMatch,
      attempts: result.attempts,
      verifiedAt: result.verifiedAt,
      expiresAt: result.expiresAt,
      identityId: result.identityId,
      userId: result.identityId,
      hasGoogle: userObj?.hasGoogle ?? false,
      hasGmail: userObj?.hasGmail ?? false,
      hasPhone: userObj?.hasPhone ?? result.status === 'VERIFIED',
      hasTelegram:
        userObj?.hasTelegram ?? (result.status === 'VERIFIED' && result.channel === 'telegram'),
      telegramUsername: userObj?.telegramUsername ?? null,
      verificationAction: result.verificationAction ?? null,
      verificationCount: result.verificationCount ?? null,
      verifiedTimestamp: result.verifiedTimestamp ?? null,
      ...(resolvedErrorCode ? { errorCode: resolvedErrorCode } : {}),
      ...(resolvedErrorCode === 'TELEGRAM_NOT_LINKED' ? { errorTitle: TELEGRAM_NOT_LINKED_TITLE } : {}),
      ...(conflictError ? { error: conflictError } : {}),
      ...(userObj ? { user: userObj } : {}),
    })

    if (sessionTokenToSet) {
      response.cookies.set('cloud_session', sessionTokenToSet, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 30 * 24 * 60 * 60,
      })
    }

    if (shouldSetActiveCookie) {
      response.cookies.set('cloud_session_active', '1', {
        httpOnly: false,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 30 * 24 * 60 * 60,
      })
    }

    if (shouldClearClaim) {
      response.cookies.delete('pv_claim')
    }

    return response
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Internal server error' },
      { status: 500 }
    )
  }
}
