import { NextResponse } from 'next/server'
import {
  authenticateGoogleUser,
  checkGoogleAttachmentStatus,
  createCloudSession,
  verifyCloudSession,
  getUnifiedIdentity,
  getAuthUserProfile,
  upsertGoogleAuthUser,
  mergeAuthUsers,
  recordIdentityVerification,
  syncUnifiedDisplayName,
} from '@/lib/supabase/db'
import {
  isGmailEmail,
  hasRealGoogleNameClaim,
  resolveGoogleProfileName,
  pickBestDisplayName,
  formatNameFromEmail,
  isPlaceholderDisplayName,
} from '@/lib/auth-validation'

const CONFLICT_CODES = [
  'ACCOUNT_ALREADY_HAS_GOOGLE',
  'GOOGLE_ALREADY_HAS_PHONE',
  'DUPLICATE_GOOGLE_ACCOUNT',
  'PHONE_ALREADY_CONNECTED_TO_GOOGLE',
  'TELEGRAM_ALREADY_LINKED',
] as const

function extractConflictCode(msg: string): string | undefined {
  return CONFLICT_CODES.find((c) => msg.includes(c))
}

function isConflictErrorMessage(msg: string): boolean {
  return (
    Boolean(extractConflictCode(msg)) ||
    msg.includes('two Google accounts') ||
    msg.includes('already connected to another')
  )
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const { accessToken, idToken, profile, linkMode, confirmMerge } = body

    let googleSub: string | undefined
    let email: string | undefined
    let name: string | undefined
    let givenName: string | undefined
    let familyName: string | undefined
    let picture: string | undefined
    let rawGoogleProfile: any = null

    // Derive active identity strictly from server-verified cloud_session token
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

    // Always verify accessToken directly against Google API (never trust raw client-submitted profile alone)
    if (accessToken) {
      const googleRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
      })

      if (!googleRes.ok) {
        return NextResponse.json(
          { success: false, error: 'Failed to verify Google access token' },
          { status: 401 }
        )
      }

      const googleData = await googleRes.json()
      googleSub = googleData.sub
      email = googleData.email
      name = googleData.name
      givenName = googleData.given_name
      familyName = googleData.family_name
      picture = googleData.picture
      rawGoogleProfile = googleData

      // Best-effort Google People API fallback if OpenID userinfo omitted a real display name
      if (!hasRealGoogleNameClaim({ name, givenName, familyName, email })) {
        try {
          const peopleRes = await fetch(
            'https://people.googleapis.com/v1/people/me?personFields=names',
            { headers: { Authorization: `Bearer ${accessToken}` } }
          )
          if (peopleRes.ok) {
            const peopleData = await peopleRes.json().catch(() => null)
            const primaryName =
              peopleData?.names?.find((n: any) => n?.metadata?.primary) || peopleData?.names?.[0]
            if (primaryName) {
              name = primaryName.displayName || name
              givenName = primaryName.givenName || givenName
              familyName = primaryName.familyName || familyName
            }
          }
        } catch {
          // People API may be disabled on the Cloud project; ignore cleanly
        }
      }
    } else if (idToken) {
      const tokenInfoRes = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
      )
      if (!tokenInfoRes.ok) {
        return NextResponse.json(
          { success: false, error: 'Failed to verify Google ID token' },
          { status: 401 }
        )
      }
      const tokenInfo = await tokenInfoRes.json()
      googleSub = tokenInfo.sub
      email = tokenInfo.email
      name = tokenInfo.name
      givenName = tokenInfo.given_name
      familyName = tokenInfo.family_name
      picture = tokenInfo.picture
      rawGoogleProfile = tokenInfo
    } else if (process.env.NODE_ENV !== 'production' && profile?.sub && profile?.email) {
      googleSub = profile.sub
      email = profile.email
      name = profile.name
      givenName = profile.given_name
      familyName = profile.family_name
      picture = profile.picture
      rawGoogleProfile = profile
    }

    if (!googleSub || !email) {
      return NextResponse.json(
        { success: false, error: 'Google authentication token or verified profile incomplete' },
        { status: 401 }
      )
    }

    const hasExplicitGoogleName = hasRealGoogleNameClaim({
      name,
      givenName,
      familyName,
      email,
    })
    const resolvedGoogleName = resolveGoogleProfileName({
      name,
      givenName,
      familyName,
      email,
    })

    // Strict 1-Phone <-> 1-Google Exclusivity & Safe Merge Check before linking/authenticating
    const attachmentCheck = await checkGoogleAttachmentStatus({
      googleSub,
      email,
      currentIdentityId,
      linkMode: Boolean(linkMode),
      confirmMerge: Boolean(confirmMerge),
    })

    if (!attachmentCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          code: attachmentCheck.code,
          ...(attachmentCheck.duplicateEmail ? { duplicateEmail: attachmentCheck.duplicateEmail } : {}),
          error:
            attachmentCheck.error ||
            'One phone number cannot be connected to two Google accounts.',
        },
        { status: 409 }
      )
    }

    const effectiveCurrentIdentityId = attachmentCheck.bypassMergeOnLoginSwitch
      ? undefined
      : currentIdentityId

    // Upsert into Supabase 5NF database (attaches Google onto existing legacy UUID, or safely merges empty duplicate on confirmMerge)
    const user = await authenticateGoogleUser({
      googleSub,
      email,
      name: resolvedGoogleName,
      avatarUrl: picture,
      rawProfile: rawGoogleProfile || profile || { sub: googleSub, email, name: resolvedGoogleName, picture },
      currentIdentityId: effectiveCurrentIdentityId,
      confirmMerge: Boolean(confirmMerge),
    })

    // Upsert into Supabase native auth.users & public.profiles
    try {
      await upsertGoogleAuthUser({
        googleSub,
        email,
        name: resolvedGoogleName,
        avatarUrl: picture,
        currentUserId: user.identityId || effectiveCurrentIdentityId,
        confirmMerge: Boolean(confirmMerge),
      })
    } catch (e: any) {
      if (isConflictErrorMessage(e?.message || '')) {
        throw e
      }
      console.warn('Native auth.users Google upsert warning:', e)
    }

    // Legacy UUID Preservation Rule: if current session was a legacy Telegram-only UUID and differed,
    // preserve effectiveCurrentIdentityId as the primary UUID and merge any secondary into it.
    let mergedAccounts = false
    if (effectiveCurrentIdentityId && user.identityId && effectiveCurrentIdentityId !== user.identityId) {
      try {
        await mergeAuthUsers(effectiveCurrentIdentityId, user.identityId)
        user.identityId = effectiveCurrentIdentityId
        mergedAccounts = true
      } catch (mergeErr: any) {
        if (isConflictErrorMessage(mergeErr?.message || '')) {
          throw mergeErr
        }
        console.warn('Account merge during Google linking warning:', mergeErr)
      }
    }

    // Persist Google/Gmail name across all database identity stores (overwriting placeholders, emails, or legacy Telegram names)
    if (
      user.identityId &&
      !isPlaceholderDisplayName(resolvedGoogleName, email) &&
      typeof syncUnifiedDisplayName === 'function'
    ) {
      const shouldForceNameSync = hasExplicitGoogleName || Boolean(effectiveCurrentIdentityId)
      await Promise.resolve(
        syncUnifiedDisplayName(user.identityId, resolvedGoogleName, shouldForceNameSync)
      ).catch(() => {})
    }

    // Track 1st verification as ACCOUNT_CREATION vs subsequent as VERIFICATION with IST millisecond timestamp
    let verificationEvent: {
      action: 'ACCOUNT_CREATION' | 'VERIFICATION'
      count: number
      timestamp: string
    } | null = null
    try {
      const evt = await recordIdentityVerification({
        identityId: user.identityId,
        channel: 'google',
      })
      if (evt) {
        verificationEvent = {
          action: evt.verificationAction,
          count: evt.verificationCount,
          timestamp: evt.verifiedTimestamp,
        }
      }
    } catch (evtErr) {
      console.warn('Google verification event logging warning:', evtErr)
    }

    const forwarded = request.headers.get('x-forwarded-for')
    const clientIp = forwarded ? forwarded.split(',')[0].trim() : '127.0.0.1'
    const userAgent = request.headers.get('user-agent') || ''

    const session = await createCloudSession(user.identityId, clientIp, userAgent)
    const [unified, authProf] = await Promise.all([
      getUnifiedIdentity(user.identityId),
      getAuthUserProfile(user.identityId).catch(() => null),
    ])

    const resolvedPhone = unified?.phone?.e164Phone || authProf?.phone || null
    const resolvedEmail = unified?.google?.email || user.email
    const resolvedHasGoogle = Boolean(unified?.google?.email || authProf?.hasGoogle || email)
    const resolvedHasGmail = isGmailEmail(resolvedEmail)
    const resolvedTelegram = unified?.telegram || (authProf?.hasTelegram ? {
      telegramUserId: authProf.telegramUserId,
      telegramUsername: authProf.telegramUsername,
    } : null)
    const resolvedHasTelegram = Boolean(resolvedTelegram?.telegramUserId)
    const resolvedDisplayName =
      pickBestDisplayName(
        unified?.profile?.displayName,
        authProf?.name,
        user.displayName,
        resolvedGoogleName,
        formatNameFromEmail(resolvedEmail)
      ) || 'Google User'

    const response = NextResponse.json(
      {
        success: true,
        user: {
          id: user.identityId,
          name: resolvedDisplayName,
          email: resolvedEmail,
          phone: resolvedPhone,
          hasGoogle: resolvedHasGoogle,
          hasGmail: resolvedHasGmail,
          hasPhone: Boolean(resolvedPhone),
          hasTelegram: resolvedHasTelegram,
          telegramUserId: resolvedTelegram?.telegramUserId ?? null,
          telegramUsername: resolvedTelegram?.telegramUsername ?? null,
          avatarUrl: unified?.profile?.avatarUrl || user.avatarUrl,
          isNewUser: user.isNewUser,
          isLinked: user.isLinked || mergedAccounts,
        },
        hasGoogle: resolvedHasGoogle,
        hasGmail: resolvedHasGmail,
        hasPhone: Boolean(resolvedPhone),
        hasTelegram: resolvedHasTelegram,
        telegram: resolvedTelegram,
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
    const msg = error?.message || 'Google authentication failed'
    const code = extractConflictCode(msg)
    const status = code || isConflictErrorMessage(msg) ? 409 : 500
    return NextResponse.json(
      { success: false, ...(code ? { code } : {}), error: msg },
      { status }
    )
  }
}

