import { NextResponse } from 'next/server'
import {
  verifyCloudSession,
  linkPhoneIdentity,
  unlinkPhoneIdentity,
  getUnifiedIdentity,
  getAuthUserProfile,
  upsertTelegramAuthUser,
  verifyCompletedPhoneChallengeForLink,
} from '@/lib/supabase/db'
import { VerificationRepository } from '@/lib/phone-verification/repository'
import { isGmailEmail, isPlaceholderDisplayName } from '@/lib/auth-validation'

function extractToken(request: Request): string | null {
  const authHeader = request.headers.get('authorization')
  const cookieHeader = request.headers.get('cookie') || ''

  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.substring(7)
  }
  const match = cookieHeader.match(/cloud_session=([^;]+)/)
  return match ? match[1] : null
}

/**
 * POST: Links a verified phone number to the active cloud identity.
 * Rejects if phone is already attached to another account or if account already has a number.
 */
export async function POST(request: Request) {
  try {
    const token = extractToken(request)
    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: active session required' },
        { status: 401 }
      )
    }

    const session = await verifyCloudSession(token)
    if (!session) {
      return NextResponse.json(
        { success: false, error: 'Invalid or expired session' },
        { status: 401 }
      )
    }

    const body = await request.json().catch(() => ({}))
    const phone = typeof body?.phone === 'string' ? body.phone.trim() : ''
    const challengeId = typeof body?.challengeId === 'string' ? body.challengeId.trim() : ''

    if (!phone) {
      return NextResponse.json(
        { success: false, error: 'Phone number is required' },
        { status: 400 }
      )
    }

    if (!challengeId) {
      return NextResponse.json(
        { success: false, error: 'Verified Telegram challengeId is required to link a phone number.' },
        { status: 403 }
      )
    }

    const proof = await verifyCompletedPhoneChallengeForLink({
      challengeId,
      phone,
      identityId: session.identityId,
    })

    if (!proof.valid) {
      return NextResponse.json(
        { success: false, error: proof.reason || 'Phone verification proof is invalid.' },
        { status: 403 }
      )
    }

    const linked = await linkPhoneIdentity({
      phone,
      targetIdentityId: session.identityId,
      telegramUserId: proof.telegramUserId,
      telegramUsername: proof.telegramUsername,
    })

    // Upsert into Supabase native auth.users & public.profiles
    try {
      await upsertTelegramAuthUser({
        phone,
        name: isPlaceholderDisplayName(session.displayName, session.email)
          ? undefined
          : session.displayName,
        telegramUserId: proof.telegramUserId,
        telegramUsername: proof.telegramUsername,
        currentUserId: session.identityId,
      })
    } catch (e: any) {
      const msg = e?.message || ''
      if (
        msg.includes('PHONE_ALREADY_CONNECTED_TO_GOOGLE') ||
        msg.includes('ACCOUNT_ALREADY_HAS_PHONE') ||
        msg.includes('TELEGRAM_ALREADY_LINKED') ||
        msg.includes('ACCOUNT_ALREADY_HAS_TELEGRAM') ||
        msg.includes('TELEGRAM_ACCOUNT_MISMATCH') ||
        msg.includes('TELEGRAM_IDENTITY_CONFLICT') ||
        msg.includes('two Google accounts') ||
        msg.includes('two users')
      ) {
        throw e
      }
      console.warn('Native auth.users link phone warning:', e)
    }

    // Also update in-memory repository
    await VerificationRepository.attachPhone(
      phone,
      session.identityId,
      {
        email: session.email || '',
        provider: session.email ? 'google' : 'email',
      },
      proof.telegramUserId
    )

    const [unified, authProf] = await Promise.all([
      getUnifiedIdentity(session.identityId),
      getAuthUserProfile(session.identityId).catch(() => null),
    ])

    const hasGoogle = Boolean(unified?.google?.email || authProf?.hasGoogle)
    const hasGmail = isGmailEmail(
      unified?.google?.email || unified?.credentials?.email || authProf?.email || session.email
    )
    const hasTelegram = Boolean(
      unified?.telegram?.telegramUserId || authProf?.hasTelegram || proof.telegramUserId
    )

    return NextResponse.json({
      success: true,
      linked,
      hasGoogle,
      hasGmail,
      hasPhone: true,
      hasTelegram,
      unified,
    })
  } catch (error: any) {
    const msg = error?.message || 'Failed to link phone'
    const conflictCodes = [
      'PHONE_ALREADY_CONNECTED_TO_GOOGLE',
      'ACCOUNT_ALREADY_HAS_PHONE',
      'TELEGRAM_ALREADY_LINKED',
      'ACCOUNT_ALREADY_HAS_TELEGRAM',
      'TELEGRAM_ACCOUNT_MISMATCH',
      'TELEGRAM_PHONE_MISMATCH',
      'TELEGRAM_IDENTITY_CONFLICT',
    ]
    const code = conflictCodes.find((c) => msg.includes(c))
    const isConflict =
      Boolean(code) ||
      msg.includes('already attached') ||
      msg.includes('already has phone') ||
      msg.includes('already connected') ||
      msg.includes('already linked') ||
      msg.includes('two Google accounts') ||
      msg.includes('two users')
    return NextResponse.json(
      { success: false, ...(code ? { code } : {}), error: msg },
      { status: isConflict ? 409 : 500 }
    )
  }
}

/**
 * DELETE: Unlinks/removes the attached phone number from the user's account.
 * Frees up the number so it can be connected again.
 */
export async function DELETE(request: Request) {
  try {
    const token = extractToken(request)
    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: active session required' },
        { status: 401 }
      )
    }

    const session = await verifyCloudSession(token)
    if (!session) {
      return NextResponse.json(
        { success: false, error: 'Invalid or expired session' },
        { status: 401 }
      )
    }

    // 1. Unlink in Supabase database
    const unlinkedDb = await unlinkPhoneIdentity(session.identityId)

    // 2. Unlink in memory repository
    const unlinkedMem = await VerificationRepository.unlinkPhone(session.identityId)

    const unlinkedPhone = unlinkedDb.unlinkedPhone || unlinkedMem || null
    const unified = await getUnifiedIdentity(session.identityId)

    return NextResponse.json({
      success: true,
      unlinkedPhone,
      message: unlinkedPhone
        ? `Phone number ${unlinkedPhone} was removed from your account.`
        : 'No phone number was attached.',
      unified,
    })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to unlink phone number' },
      { status: 500 }
    )
  }
}
