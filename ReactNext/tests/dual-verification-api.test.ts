// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockDb = vi.hoisted(() => ({
  verifyCloudSession: vi.fn(),
  checkGoogleAttachmentStatus: vi.fn(),
  authenticateGoogleUser: vi.fn(),
  upsertGoogleAuthUser: vi.fn(),
  mergeAuthUsers: vi.fn(),
  recordIdentityVerification: vi.fn(),
  createCloudSession: vi.fn(),
  getUnifiedIdentity: vi.fn(),
  getAuthUserProfile: vi.fn(),
  syncUnifiedDisplayName: vi.fn(),
}))

vi.mock('@/lib/supabase/db', () => mockDb)

import { POST as GOOGLE_AUTH_POST } from '@/app/api/cloud-auth/google/route'

describe('POST /api/cloud-auth/google exclusivity & session contract', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.recordIdentityVerification.mockResolvedValue({
      verificationAction: 'VERIFICATION',
      verificationCount: 2,
      verifiedTimestamp: '2026-11-11 01:30:00.000',
    })
    mockDb.createCloudSession.mockResolvedValue({
      sessionToken: 'tok_test_123',
      expiresAt: new Date(Date.now() + 86400_000).toISOString(),
    })
    mockDb.syncUnifiedDisplayName.mockResolvedValue(undefined)
  })

  it('returns 409 Conflict when attempting to connect a 2nd Google account onto an account/phone already bound to Google 1', async () => {
    mockDb.verifyCloudSession.mockResolvedValue({ identityId: 'id-user-1' })
    mockDb.checkGoogleAttachmentStatus.mockResolvedValue({
      allowed: false,
      code: 'ACCOUNT_ALREADY_HAS_GOOGLE',
      error:
        'This phone number (+919207293021) is already connected to another Google account (j***@gmail.com). One phone number cannot be connected to two Google accounts.',
    })

    const req = new Request('http://localhost:3000/api/cloud-auth/google', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: 'cloud_session=sess_abc',
      },
      body: JSON.stringify({
        linkMode: true,
        profile: { sub: 'sub_google_2', email: 'second@gmail.com', name: 'Second Google' },
      }),
    })

    const res = await GOOGLE_AUTH_POST(req)
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.code).toBe('ACCOUNT_ALREADY_HAS_GOOGLE')
    expect(body.error).toContain('two Google accounts')
    expect(mockDb.authenticateGoogleUser).not.toHaveBeenCalled()
  })

  it('returns 409 Conflict when a Telegram user tries to link a Google account already bound to a different phone number', async () => {
    mockDb.verifyCloudSession.mockResolvedValue({ identityId: 'id-telegram-2' })
    mockDb.checkGoogleAttachmentStatus.mockResolvedValue({
      allowed: false,
      code: 'GOOGLE_ALREADY_HAS_PHONE',
      error:
        'This Google account (first@gmail.com) is already connected to another phone number (+91•••••3021). Remove that phone number in Profile Settings first, or sign in with that Google account directly.',
    })

    const req = new Request('http://localhost:3000/api/cloud-auth/google', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: 'cloud_session=sess_tg2',
      },
      body: JSON.stringify({
        linkMode: true,
        profile: { sub: 'sub_google_1', email: 'first@gmail.com', name: 'First Google' },
      }),
    })

    const res = await GOOGLE_AUTH_POST(req)
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.code).toBe('GOOGLE_ALREADY_HAS_PHONE')
    expect(mockDb.authenticateGoogleUser).not.toHaveBeenCalled()
  })

  it('returns 200 with hasGoogle=true, hasPhone=false and sets cloud_session + cloud_session_active cookies on Google sign-in without phone', async () => {
    mockDb.verifyCloudSession.mockResolvedValue(null)
    mockDb.checkGoogleAttachmentStatus.mockResolvedValue({ allowed: true })
    mockDb.authenticateGoogleUser.mockResolvedValue({
      identityId: 'id-google-only',
      displayName: 'Maya Google',
      email: 'maya@gmail.com',
      avatarUrl: null,
      isNewUser: true,
      isLinked: false,
    })
    mockDb.upsertGoogleAuthUser.mockResolvedValue({ userId: 'id-google-only' })
    mockDb.getUnifiedIdentity.mockResolvedValue({
      identityId: 'id-google-only',
      profile: { displayName: 'Maya Google', avatarUrl: null },
      google: { email: 'maya@gmail.com' },
      phone: null,
    })
    mockDb.getAuthUserProfile.mockResolvedValue({
      id: 'id-google-only',
      email: 'maya@gmail.com',
      phone: null,
      hasGoogle: true,
    })

    const req = new Request('http://localhost:3000/api/cloud-auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profile: { sub: 'sub_maya', email: 'maya@gmail.com', name: 'Maya Google' },
      }),
    })

    const res = await GOOGLE_AUTH_POST(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.hasGoogle).toBe(true)
    expect(body.hasPhone).toBe(false)
    expect(body.user.hasGoogle).toBe(true)
    expect(body.user.hasPhone).toBe(false)

    const setCookies = res.headers.get('set-cookie') || ''
    expect(setCookies).toContain('cloud_session=tok_test_123')
    expect(setCookies).toContain('cloud_session_active=1')
  })

  it('returns 409 DUPLICATE_GOOGLE_ACCOUNT before merge confirmation, then preserves legacy UUID when confirmMerge=true', async () => {
    mockDb.verifyCloudSession.mockResolvedValue({ identityId: 'uuid-legacy-tg' })
    mockDb.checkGoogleAttachmentStatus.mockResolvedValueOnce({
      allowed: false,
      code: 'DUPLICATE_GOOGLE_ACCOUNT',
      duplicateEmail: 'jibin@gmail.com',
      error:
        'A separate SplitLedger account already exists for jibin@gmail.com without Telegram linked.',
    })

    const resUnconfirmed = await GOOGLE_AUTH_POST(
      new Request('http://localhost:3000/api/cloud-auth/google', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: 'cloud_session=sess_legacy',
        },
        body: JSON.stringify({
          linkMode: true,
          profile: { sub: 'sub_jibin', email: 'jibin@gmail.com', name: 'Jibin' },
        }),
      })
    )
    expect(resUnconfirmed.status).toBe(409)
    const errBody = await resUnconfirmed.json()
    expect(errBody.code).toBe('DUPLICATE_GOOGLE_ACCOUNT')
    expect(errBody.duplicateEmail).toBe('jibin@gmail.com')

    // Confirmed merge: preserves uuid-legacy-tg as the single UUID
    mockDb.checkGoogleAttachmentStatus.mockResolvedValueOnce({ allowed: true })
    mockDb.authenticateGoogleUser.mockResolvedValue({
      identityId: 'uuid-legacy-tg',
      displayName: 'Jibin',
      email: 'jibin@gmail.com',
      avatarUrl: null,
      isNewUser: false,
      isLinked: true,
    })
    mockDb.upsertGoogleAuthUser.mockResolvedValue({ userId: 'uuid-legacy-tg' })
    mockDb.getUnifiedIdentity.mockResolvedValue({
      identityId: 'uuid-legacy-tg',
      profile: { displayName: 'Jibin', avatarUrl: null },
      google: { email: 'jibin@gmail.com' },
      phone: { e164Phone: '+919207293021' },
      telegram: { telegramUserId: 904205981, telegramUsername: 'Mr 10' },
    })
    mockDb.getAuthUserProfile.mockResolvedValue({
      id: 'uuid-legacy-tg',
      email: 'jibin@gmail.com',
      phone: '+919207293021',
      hasGoogle: true,
      hasTelegram: true,
      telegramUserId: 904205981,
      telegramUsername: 'Mr 10',
    })

    const resConfirmed = await GOOGLE_AUTH_POST(
      new Request('http://localhost:3000/api/cloud-auth/google', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          cookie: 'cloud_session=sess_legacy',
        },
        body: JSON.stringify({
          linkMode: true,
          confirmMerge: true,
          profile: { sub: 'sub_jibin', email: 'jibin@gmail.com', name: 'Jibin' },
        }),
      })
    )
    expect(resConfirmed.status).toBe(200)
    const okBody = await resConfirmed.json()
    expect(okBody.user.id).toBe('uuid-legacy-tg')
    expect(okBody.hasGoogle).toBe(true)
    expect(okBody.hasPhone).toBe(true)
    expect(okBody.hasTelegram).toBe(true)
  })

  it('resolves display name from Google given/family claims (never raw email) and persists it in the database', async () => {
    mockDb.verifyCloudSession.mockResolvedValue(null)
    mockDb.checkGoogleAttachmentStatus.mockResolvedValue({ allowed: true })
    mockDb.authenticateGoogleUser.mockImplementation(async (params: any) => ({
      identityId: 'id-google-name-1',
      displayName: params.name,
      email: params.email,
      avatarUrl: null,
      isNewUser: true,
      isLinked: false,
    }))
    mockDb.upsertGoogleAuthUser.mockResolvedValue({ userId: 'id-google-name-1' })
    mockDb.syncUnifiedDisplayName.mockResolvedValue(undefined)
    mockDb.getUnifiedIdentity.mockResolvedValue({
      identityId: 'id-google-name-1',
      profile: { displayName: 'Maya Sharma', avatarUrl: null },
      google: { email: 'maya.sharma@gmail.com' },
      phone: null,
    })
    mockDb.getAuthUserProfile.mockResolvedValue({
      id: 'id-google-name-1',
      email: 'maya.sharma@gmail.com',
      name: 'Maya Sharma',
      hasGoogle: true,
    })

    const res = await GOOGLE_AUTH_POST(
      new Request('http://localhost:3000/api/cloud-auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: {
            sub: 'sub_maya_email_name',
            email: 'maya.sharma@gmail.com',
            name: 'maya.sharma@gmail.com',
            given_name: 'Maya',
            family_name: 'Sharma',
          },
        }),
      })
    )

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.user.name).toBe('Maya Sharma')
    expect(mockDb.authenticateGoogleUser).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Maya Sharma' })
    )
    expect(mockDb.upsertGoogleAuthUser).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Maya Sharma' })
    )
    expect(mockDb.syncUnifiedDisplayName).toHaveBeenCalledWith(
      'id-google-name-1',
      'Maya Sharma',
      true
    )
  })

  it('uses Google People API fallback when userinfo name is blank/email, and derives readable name from Gmail if People API has no names', async () => {
    mockDb.verifyCloudSession.mockResolvedValue(null)
    mockDb.checkGoogleAttachmentStatus.mockResolvedValue({ allowed: true })
    mockDb.authenticateGoogleUser.mockImplementation(async (params: any) => ({
      identityId: 'id-google-people',
      displayName: params.name,
      email: params.email,
      avatarUrl: null,
      isNewUser: true,
      isLinked: false,
    }))
    mockDb.upsertGoogleAuthUser.mockResolvedValue({ userId: 'id-google-people' })
    mockDb.syncUnifiedDisplayName.mockResolvedValue(undefined)
    mockDb.getUnifiedIdentity.mockResolvedValue({
      identityId: 'id-google-people',
      profile: { displayName: 'Jibin Jijo', avatarUrl: null },
      google: { email: 'jibinjijo@gmail.com' },
      phone: null,
    })
    mockDb.getAuthUserProfile.mockResolvedValue({
      id: 'id-google-people',
      email: 'jibinjijo@gmail.com',
      name: 'Jibin Jijo',
      hasGoogle: true,
    })

    const fetchMock = vi.fn(async (url: string | URL) => {
      const urlStr = String(url)
      if (urlStr.includes('/oauth2/v3/userinfo')) {
        return new Response(
          JSON.stringify({
            sub: 'sub_people_jibin',
            email: 'jibinjijo@gmail.com',
            name: 'jibinjijo@gmail.com',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (urlStr.includes('people.googleapis.com')) {
        return new Response(
          JSON.stringify({
            names: [
              {
                metadata: { primary: true },
                displayName: 'Jibin Jijo',
                givenName: 'Jibin',
                familyName: 'Jijo',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response('{}', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    try {
      const res1 = await GOOGLE_AUTH_POST(
        new Request('http://localhost:3000/api/cloud-auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accessToken: 'ya29.mock-access-token' }),
        })
      )
      expect(res1.status).toBe(200)
      const body1 = await res1.json()
      expect(body1.user.name).toBe('Jibin Jijo')
      expect(mockDb.upsertGoogleAuthUser).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Jibin Jijo' })
      )

      // Next: userinfo has only email and People API fails -> derives readable name from Gmail address
      fetchMock.mockImplementationOnce(async () =>
        new Response(
          JSON.stringify({
            sub: 'sub_email_fallback',
            email: 'alex.patel@gmail.com',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      fetchMock.mockImplementationOnce(async () => new Response('{}', { status: 403 }))
      mockDb.getUnifiedIdentity.mockResolvedValueOnce({
        identityId: 'id-google-people',
        profile: { displayName: 'User', avatarUrl: null },
        google: { email: 'alex.patel@gmail.com' },
        phone: null,
      })
      mockDb.getAuthUserProfile.mockResolvedValueOnce({
        id: 'id-google-people',
        email: 'alex.patel@gmail.com',
        name: 'You',
        hasGoogle: true,
      })

      const res2 = await GOOGLE_AUTH_POST(
        new Request('http://localhost:3000/api/cloud-auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accessToken: 'ya29.no-people-api' }),
        })
      )
      expect(res2.status).toBe(200)
      const body2 = await res2.json()
      expect(body2.user.name).toBe('Alex Patel')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

