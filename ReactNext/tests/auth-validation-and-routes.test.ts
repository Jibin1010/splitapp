// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  formatNameFromEmail,
  isEmailLikeName,
  isPlaceholderDisplayName,
  pickBestDisplayName,
  resolveGoogleProfileName,
  validateGmailAddress,
  validateStrongPassword,
} from '@/lib/auth-validation'

const mockDb = vi.hoisted(() => ({
  registerLocalUser: vi.fn(),
  loginLocalUser: vi.fn(),
  findExistingAccountByEmail: vi.fn(),
  createCloudSession: vi.fn(),
  verifyCloudSession: vi.fn(),
  revokeCloudSession: vi.fn(),
  getUnifiedIdentity: vi.fn(),
  getIdentityVerificationStats: vi.fn(),
  getAuthUserProfile: vi.fn(),
  upsertLocalAuthUser: vi.fn(),
  recordIdentityVerification: vi.fn(),
  syncUnifiedDisplayName: vi.fn(),
  pool: {
    connect: vi.fn(),
  },
}))

vi.mock('@/lib/supabase/db', () => mockDb)

import { POST as LOGIN_POST } from '@/app/api/cloud-auth/login/route'
import { POST as REGISTER_POST } from '@/app/api/cloud-auth/register/route'
import { GET as SESSION_GET } from '@/app/api/cloud-auth/session/route'
import { GET as ME_GET, PATCH as ME_PATCH } from '@/app/api/cloud-auth/me/route'
import { GET as BILL_GET } from '@/app/api/cloud-bill/route'

describe('Gmail & Strong Password Validation Rules', () => {
  it('accepts legitimate @gmail.com and @googlemail.com addresses', () => {
    expect(validateGmailAddress('Maya.Sharma@GMAIL.COM')).toEqual({
      valid: true,
      normalizedEmail: 'maya.sharma@gmail.com',
    })
    expect(validateGmailAddress('alex.dev+splits@googlemail.com')).toEqual({
      valid: true,
      normalizedEmail: 'alex.dev+splits@googlemail.com',
    })
  })

  it('rejects non-Gmail, numeric-only, short, or placeholder Gmail addresses', () => {
    expect(validateGmailAddress('maya@yahoo.com').valid).toBe(false)
    expect(validateGmailAddress('user@example.com').valid).toBe(false)
    expect(validateGmailAddress('1234@gmail.com').valid).toBe(false)
    expect(validateGmailAddress('abc@gmail.com').valid).toBe(false)
    expect(validateGmailAddress('test@gmail.com').valid).toBe(false)
    expect(validateGmailAddress('fake123@gmail.com').valid).toBe(false)
  })

  it('enforces quality password strength and rejects weak/personal/sequential passwords', () => {
    expect(validateStrongPassword('1234').valid).toBe(false)
    expect(validateStrongPassword('123456').valid).toBe(false)
    expect(validateStrongPassword('password').valid).toBe(false)
    expect(validateStrongPassword('Pass!1a').valid).toBe(false) // < 8 chars
    expect(validateStrongPassword('alllower9!').valid).toBe(false)
    expect(validateStrongPassword('ALLUPPER9!').valid).toBe(false)
    expect(validateStrongPassword('NoDigitsHere!').valid).toBe(false)
    expect(validateStrongPassword('NoSpecial99A').valid).toBe(false)
    expect(validateStrongPassword('Abcd1234!').valid).toBe(false) // contains 1234
    expect(validateStrongPassword('aaaaB9!xy').valid).toBe(false) // repeated char run
    expect(
      validateStrongPassword('Maya#2026!Q', { email: 'maya@gmail.com', name: 'Maya Sharma' }).valid
    ).toBe(false) // personal info

    const strong = validateStrongPassword('K7$mPq9!xR2w', {
      email: 'maya.sharma@gmail.com',
      name: 'Maya Sharma',
    })
    expect(strong.valid).toBe(true)
  })

  it('resolves human names from Google claims/Gmail and rejects email-like or placeholder display names', () => {
    expect(isEmailLikeName('maya.sharma@gmail.com')).toBe(true)
    expect(isPlaceholderDisplayName('User')).toBe(true)
    expect(isPlaceholderDisplayName('User 3021')).toBe(true)
    expect(isPlaceholderDisplayName('enc:v1:abc:def')).toBe(true)
    expect(isPlaceholderDisplayName('Maya Sharma')).toBe(false)

    expect(formatNameFromEmail('maya.sharma+splits@gmail.com')).toBe('Maya Sharma')
    expect(
      resolveGoogleProfileName({
        name: 'maya.sharma@gmail.com',
        givenName: 'Maya',
        familyName: 'Sharma',
        email: 'maya.sharma@gmail.com',
      })
    ).toBe('Maya Sharma')
    expect(
      resolveGoogleProfileName({
        name: 'jibinjijo321@gmail.com',
        email: 'arjun.nair@gmail.com',
      })
    ).toBe('Arjun Nair')
    expect(
      pickBestDisplayName('User', 'maya@gmail.com', 'Maya Sharma')
    ).toBe('Maya Sharma')
  })
})

describe('/api/cloud-auth/login & /api/cloud-auth/register security contracts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.createCloudSession.mockResolvedValue({
      sessionToken: 'tok_gmail_123',
      expiresAt: new Date(Date.now() + 86400_000).toISOString(),
    })
    mockDb.upsertLocalAuthUser.mockResolvedValue('id-gmail-1')
    mockDb.recordIdentityVerification.mockResolvedValue({
      verificationAction: 'ACCOUNT_CREATION',
      verificationCount: 1,
      verifiedTimestamp: '2026-11-12 08:15:00.000',
    })
  })

  it('POST /api/cloud-auth/login rejects non-Gmail and trivial passwords, never auto-creates unknown accounts', async () => {
    const badEmailRes = await LOGIN_POST(
      new Request('http://localhost:3000/api/cloud-auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'maya@yahoo.com', password: 'K7$mPq9!xR2w' }),
      })
    )
    expect(badEmailRes.status).toBe(400)
    expect((await badEmailRes.json()).code).toBe('INVALID_GMAIL')

    const weakPwdRes = await LOGIN_POST(
      new Request('http://localhost:3000/api/cloud-auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'maya.sharma@gmail.com', password: '1234' }),
      })
    )
    expect(weakPwdRes.status).toBe(400)
    expect((await weakPwdRes.json()).code).toBe('WEAK_PASSWORD')

    // Unknown Gmail -> 404 ACCOUNT_NOT_FOUND (no auto-create)
    mockDb.loginLocalUser.mockResolvedValue({ success: false, error: 'User not found' })
    mockDb.findExistingAccountByEmail.mockResolvedValue({ exists: false })
    const unknownRes = await LOGIN_POST(
      new Request('http://localhost:3000/api/cloud-auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'maya.sharma@gmail.com', password: 'K7$mPq9!xR2w' }),
      })
    )
    expect(unknownRes.status).toBe(404)
    expect((await unknownRes.json()).code).toBe('ACCOUNT_NOT_FOUND')
    expect(mockDb.registerLocalUser).not.toHaveBeenCalled()

    // Google OAuth only Gmail -> 401 USE_GOOGLE_OAUTH
    mockDb.findExistingAccountByEmail.mockResolvedValue({
      exists: true,
      identityId: 'id-google-only',
      hasGoogle: true,
      hasLocalCredentials: false,
    })
    const googleOnlyRes = await LOGIN_POST(
      new Request('http://localhost:3000/api/cloud-auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'maya.sharma@gmail.com', password: 'K7$mPq9!xR2w' }),
      })
    )
    expect(googleOnlyRes.status).toBe(401)
    expect((await googleOnlyRes.json()).code).toBe('USE_GOOGLE_OAUTH')

    // Valid Gmail + Strong Password -> 200 hasGmail=true, hasPhone=false
    mockDb.loginLocalUser.mockResolvedValue({
      success: true,
      identity: {
        id: 'id-gmail-1',
        username: 'maya.sharma@gmail.com',
        email: 'maya.sharma@gmail.com',
        displayName: 'Maya Sharma',
        avatarUrl: null,
      },
    })
    mockDb.getUnifiedIdentity.mockResolvedValue({
      identityId: 'id-gmail-1',
      profile: { displayName: 'Maya Sharma', avatarUrl: null },
      google: null,
      phone: null,
      telegram: null,
    })
    mockDb.getAuthUserProfile.mockResolvedValue({
      id: 'id-gmail-1',
      email: 'maya.sharma@gmail.com',
      phone: null,
      hasGoogle: false,
      hasTelegram: false,
    })

    const okRes = await LOGIN_POST(
      new Request('http://localhost:3000/api/cloud-auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'maya.sharma@gmail.com', password: 'K7$mPq9!xR2w' }),
      })
    )
    expect(okRes.status).toBe(200)
    const okBody = await okRes.json()
    expect(okBody.success).toBe(true)
    expect(okBody.hasGmail).toBe(true)
    expect(okBody.hasPhone).toBe(false)
    expect(okBody.user.hasGmail).toBe(true)
  })

  it('POST /api/cloud-auth/register blocks weak passwords, prevents existing-account password bypass (409), and creates Gmail+Strong-Password users (201)', async () => {
    const numericGmailRes = await REGISTER_POST(
      new Request('http://localhost:3000/api/cloud-auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: 'Maya Sharma',
          email: '1234@gmail.com',
          password: 'K7$mPq9!xR2w',
        }),
      })
    )
    expect(numericGmailRes.status).toBe(400)
    expect((await numericGmailRes.json()).code).toBe('INVALID_GMAIL')

    // Existing account with wrong password must return 409 ACCOUNT_ALREADY_EXISTS (never silently issue session)
    mockDb.findExistingAccountByEmail.mockResolvedValue({
      exists: true,
      identityId: 'id-existing-local',
      hasLocalCredentials: true,
      hasGoogle: false,
    })
    mockDb.loginLocalUser.mockResolvedValue({ success: false, error: 'Incorrect password' })

    const dupWrongPwdRes = await REGISTER_POST(
      new Request('http://localhost:3000/api/cloud-auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: 'Maya Sharma',
          email: 'maya.sharma@gmail.com',
          password: 'K7$mPq9!xR2w',
        }),
      })
    )
    expect(dupWrongPwdRes.status).toBe(409)
    expect((await dupWrongPwdRes.json()).code).toBe('ACCOUNT_ALREADY_EXISTS')
    expect(mockDb.createCloudSession).not.toHaveBeenCalled()

    // Existing Google-only account -> 409 GOOGLE_ACCOUNT_EXISTS
    mockDb.findExistingAccountByEmail.mockResolvedValue({
      exists: true,
      identityId: 'id-google-only',
      hasLocalCredentials: false,
      hasGoogle: true,
    })
    const googleDupRes = await REGISTER_POST(
      new Request('http://localhost:3000/api/cloud-auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: 'Maya Sharma',
          email: 'maya.sharma@gmail.com',
          password: 'K7$mPq9!xR2w',
        }),
      })
    )
    expect(googleDupRes.status).toBe(409)
    expect((await googleDupRes.json()).code).toBe('GOOGLE_ACCOUNT_EXISTS')

    // Fresh registration -> 201 with hasGmail=true, hasPhone=false
    mockDb.findExistingAccountByEmail.mockResolvedValue({ exists: false })
    mockDb.registerLocalUser.mockResolvedValue({
      identityId: 'id-new-gmail',
      username: 'maya.sharma@gmail.com',
      email: 'maya.sharma@gmail.com',
      displayName: 'Maya Sharma',
      isNewUser: true,
      isLinked: false,
    })
    mockDb.getUnifiedIdentity.mockResolvedValue({
      identityId: 'id-new-gmail',
      profile: { displayName: 'Maya Sharma', avatarUrl: null },
      credentials: { username: 'maya.sharma@gmail.com', email: 'maya.sharma@gmail.com' },
      google: null,
      phone: null,
      telegram: null,
    })
    mockDb.getAuthUserProfile.mockResolvedValue({
      id: 'id-new-gmail',
      email: 'maya.sharma@gmail.com',
      phone: null,
      hasGoogle: false,
      hasTelegram: false,
    })

    const createRes = await REGISTER_POST(
      new Request('http://localhost:3000/api/cloud-auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: 'Maya Sharma',
          email: 'maya.sharma@gmail.com',
          password: 'K7$mPq9!xR2w',
        }),
      })
    )
    expect(createRes.status).toBe(201)
    const createBody = await createRes.json()
    expect(createBody.success).toBe(true)
    expect(createBody.hasGmail).toBe(true)
    expect(createBody.hasPhone).toBe(false)
    expect(createBody.user.hasGmail).toBe(true)
  })
})

describe('Stale session expiry when DB data is lost', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.verifyCloudSession.mockResolvedValue(null)
    mockDb.pool.connect.mockResolvedValue({
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    })
  })

  it('does NOT flag sessionExpired for pure unauthenticated Guest Mode requests', async () => {
    const sessRes = await SESSION_GET(new Request('http://localhost:3000/api/cloud-auth/session'))
    expect(sessRes.status).toBe(200)
    const sessBody = await sessRes.json()
    expect(sessBody.authenticated).toBe(false)
    expect(sessBody.sessionExpired).toBeUndefined()

    const meRes = await ME_GET(new Request('http://localhost:3000/api/cloud-auth/me'))
    expect(meRes.status).toBe(401)
    const meBody = await meRes.json()
    expect(meBody.authenticated).toBe(false)
    expect(meBody.sessionExpired).toBeUndefined()

    const billRes = await BILL_GET(new Request('http://localhost:3000/api/cloud-bill'))
    expect(billRes.status).toBe(401)
    const billBody = await billRes.json()
    expect(billBody.ok).toBe(false)
    expect(billBody.sessionExpired).toBeUndefined()
  })

  it('flags SESSION_EXPIRED and clears cookies across /session, /me, and /cloud-bill when stale session exists after DB wipe', async () => {
    const staleHeaders = {
      cookie: 'cloud_session=stale_wiped_token; cloud_session_active=1',
    }

    const sessRes = await SESSION_GET(
      new Request('http://localhost:3000/api/cloud-auth/session', { headers: staleHeaders })
    )
    expect(sessRes.status).toBe(200)
    const sessBody = await sessRes.json()
    expect(sessBody.authenticated).toBe(false)
    expect(sessBody.sessionExpired).toBe(true)
    expect(sessBody.code).toBe('SESSION_EXPIRED')
    expect(sessBody.error.toLowerCase()).toContain('log in again')
    const sessCookies = sessRes.headers.getSetCookie?.() || [sessRes.headers.get('set-cookie') || '']
    expect(sessCookies.join(';')).toContain('cloud_session=;')
    expect(sessCookies.join(';')).toContain('cloud_session_active=;')

    const meRes = await ME_GET(
      new Request('http://localhost:3000/api/cloud-auth/me', { headers: staleHeaders })
    )
    expect(meRes.status).toBe(401)
    const meBody = await meRes.json()
    expect(meBody.authenticated).toBe(false)
    expect(meBody.sessionExpired).toBe(true)
    expect(meBody.code).toBe('SESSION_EXPIRED')
    const meCookies = meRes.headers.getSetCookie?.() || [meRes.headers.get('set-cookie') || '']
    expect(meCookies.join(';')).toContain('cloud_session=;')

    const mePatchRes = await ME_PATCH(
      new Request('http://localhost:3000/api/cloud-auth/me', {
        method: 'PATCH',
        headers: { ...staleHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'New Name' }),
      })
    )
    expect(mePatchRes.status).toBe(401)
    expect((await mePatchRes.json()).code).toBe('SESSION_EXPIRED')

    const billRes = await BILL_GET(
      new Request('http://localhost:3000/api/cloud-bill', {
        headers: {
          ...staleHeaders,
          'x-identity-id': 'ae274748-9585-4be1-b07d-e78a2761b487',
        },
      })
    )
    expect(billRes.status).toBe(401)
    const billBody = await billRes.json()
    expect(billBody.ok).toBe(false)
    expect(billBody.sessionExpired).toBe(true)
    expect(billBody.code).toBe('SESSION_EXPIRED')
    const billCookies = billRes.headers.getSetCookie?.() || [billRes.headers.get('set-cookie') || '']
    expect(billCookies.join(';')).toContain('cloud_session=;')
  })

  it('never leaks raw email or placeholder names across /session and /me, and rejects email addresses in PATCH /me', async () => {
    mockDb.verifyCloudSession.mockResolvedValue({
      sessionId: 'sess-1',
      identityId: 'id-real-name',
      displayName: 'User',
      avatarUrl: null,
      username: 'maya.sharma@gmail.com',
      email: 'maya.sharma@gmail.com',
    })
    mockDb.getUnifiedIdentity.mockResolvedValue({
      identityId: 'id-real-name',
      profile: { displayName: 'maya.sharma@gmail.com', avatarUrl: null },
      google: { email: 'maya.sharma@gmail.com' },
      phone: null,
      telegram: { telegramUserId: 904205981, telegramUsername: null },
    })
    mockDb.getAuthUserProfile.mockResolvedValue({
      id: 'id-real-name',
      email: 'maya.sharma@gmail.com',
      name: 'You',
      hasGoogle: true,
      hasTelegram: true,
      telegramUserId: 904205981,
      telegramUsername: null,
    })
    mockDb.getIdentityVerificationStats.mockResolvedValue(null)

    const headers = { cookie: 'cloud_session=valid_tok' }
    const sessRes = await SESSION_GET(
      new Request('http://localhost:3000/api/cloud-auth/session', { headers })
    )
    expect(sessRes.status).toBe(200)
    const sessBody = await sessRes.json()
    expect(sessBody.user.name).toBe('Maya Sharma')

    const meRes = await ME_GET(
      new Request('http://localhost:3000/api/cloud-auth/me', { headers })
    )
    expect(meRes.status).toBe(200)
    const meBody = await meRes.json()
    expect(meBody.user.displayName).toBe('Maya Sharma')

    const patchBad = await ME_PATCH(
      new Request('http://localhost:3000/api/cloud-auth/me', {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'maya.sharma@gmail.com' }),
      })
    )
    expect(patchBad.status).toBe(400)
    expect(mockDb.syncUnifiedDisplayName).not.toHaveBeenCalled()
  })
})


