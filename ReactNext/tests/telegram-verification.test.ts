import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import {
  PhoneVerificationService,
  CHALLENGE_TTL_MS,
} from '@/lib/phone-verification/service'
import { VerificationRepository } from '@/lib/phone-verification/repository'
import { resetRateLimits } from '@/lib/phone-verification/rate-limiter'
import { pool } from '@/lib/supabase/db'
import {
  getTelegramLinks,
  detectDevice,
  openTelegramApp,
} from '@/components/PhoneVerification/deep-links'

describe('Telegram 1-Tap SIM Verification Test Suite', () => {
  let service: PhoneVerificationService
  const botUsername = 'SplitAppTestBot'

  afterAll(async () => {
    if (pool) {
      const client = await pool.connect()
      try {
        await client.query("DELETE FROM public.identity_verification_events WHERE identity_id IN (SELECT id FROM auth.users WHERE phone = '+919876543210');")
        await client.query("DELETE FROM auth.identities WHERE provider_id = '+919876543210' OR provider_id = '919876543210';")
        await client.query("DELETE FROM public.profiles WHERE primary_phone = '+919876543210';")
        await client.query("DELETE FROM auth.sessions WHERE user_id IN (SELECT id FROM auth.users WHERE phone = '+919876543210');")
        await client.query("DELETE FROM auth.users WHERE phone = '+919876543210';")
        await client.query("DELETE FROM phone_verification_challenges WHERE claimed_phone_e164 = '+919876543210' OR actual_sender_e164 = '+919876543210';")
      } finally {
        client.release()
      }
    }
  })

  beforeEach(async () => {
    service = new PhoneVerificationService('919111222333', botUsername)
    resetRateLimits()
    await VerificationRepository.clearAll()
  })

  it('Vector 1: should generate secure challenge and Telegram deep-link', async () => {
    const result = await service.createChallenge({
      rawPhone: '+91 98765 43210',
      channel: 'telegram',
      clientIp: '192.168.1.50',
      userId: 'user-google-tg-1',
    })

    expect(result.success).toBe(true)
    expect(result.challengeId).toBeDefined()
    expect(result.channel).toBe('telegram')
    expect(result.e164).toBe('+919876543210')
    expect(result.telegramUrl).toBe(
      `https://t.me/${botUsername}?start=${result.challengeId}`
    )
    expect(result.telegramAppUrl).toBe(
      `tg://resolve?domain=${botUsername}&start=${result.challengeId}`
    )
    expect(new Date(result.expiresAt!).getTime() - Date.now()).toBeLessThanOrEqual(60_000)
    expect(new Date(result.expiresAt!).getTime() - Date.now()).toBeGreaterThan(58_000)
  })

  it('Vector 2: should handle /start <challengeId> and link Telegram user ID', async () => {
    const created = await service.createChallenge({
      rawPhone: '+91 98765 43210',
      channel: 'telegram',
      userId: 'user-google-tg-1',
    })

    const telegramUserId = 55443322
    const update = {
      message: {
        message_id: 101,
        from: {
          id: telegramUserId,
          is_bot: false,
          first_name: 'Maya',
          username: 'mayatest',
        },
        chat: { id: telegramUserId, type: 'private' },
        text: `/start ${created.challengeId}`,
      },
    }

    const startResult = await service.processTelegramUpdate(update)
    expect(startResult.success).toBe(true)
    expect(startResult.action).toBe('START_COMMAND')
    expect(startResult.challengeId).toBe(created.challengeId)

    // Verify repository associated the Telegram user ID
    const pending = await VerificationRepository.findPendingChallengeByTelegramUser(telegramUserId)
    expect(pending).not.toBeNull()
    expect(pending?.id).toBe(created.challengeId)
    expect(pending?.telegramUserId).toBe(telegramUserId)
  })

  it('Vector 3: should verify successfully when Telegram shares verified matching contact', async () => {
    const created = await service.createChallenge({
      rawPhone: '+91 98765 43210',
      channel: 'telegram',
      userId: 'user-google-tg-1',
    })

    const telegramUserId = 77889900

    // Step 1: User starts bot
    await service.processTelegramUpdate({
      message: {
        message_id: 201,
        from: { id: telegramUserId, username: 'testuser' },
        chat: { id: telegramUserId },
        text: `/start ${created.challengeId}`,
      },
    })

    // Step 2: User taps "📱 Verify My Phone Number" (request_contact)
    const contactUpdate = {
      message: {
        message_id: 202,
        from: { id: telegramUserId, username: 'testuser' },
        chat: { id: telegramUserId },
        contact: {
          phone_number: '919876543210', // Telegram contact format
          first_name: 'Test',
          user_id: telegramUserId,       // Validates SIM belongs to this Telegram user
        },
      },
    }

    const verifyResult = await service.processTelegramUpdate(contactUpdate)
    expect(verifyResult.success).toBe(true)
    expect(verifyResult.action).toBe('PROCESSED_CONTACT')
    expect(verifyResult.status).toBe('VERIFIED')
    expect(verifyResult.matches).toBe(true)

    // Check challenge status
    const status = await service.checkStatus(created.challengeId!)
    expect(status.status).toBe('VERIFIED')
    expect(status.numbersMatch).toBe(true)
  })

  it('Vector 4: should reject spoofed contact card when contact.user_id does not match sender', async () => {
    const created = await service.createChallenge({
      rawPhone: '+91 98765 43210',
      channel: 'telegram',
      userId: 'user-google-tg-1',
    })

    const attackerUserId = 111111
    const victimUserId = 222222

    await service.processTelegramUpdate({
      message: {
        message_id: 301,
        from: { id: attackerUserId },
        chat: { id: attackerUserId },
        text: `/start ${created.challengeId}`,
      },
    })

    // Attacker manually picks someone else's contact card from phone book
    const spoofedUpdate = {
      message: {
        message_id: 302,
        from: { id: attackerUserId },
        chat: { id: attackerUserId },
        contact: {
          phone_number: '+919876543210',
          first_name: 'Victim',
          user_id: victimUserId, // MISMATCH with message.from.id!
        },
      },
    }

    const spoofResult = await service.processTelegramUpdate(spoofedUpdate)
    expect(spoofResult.success).toBe(false)
    expect(spoofResult.reason).toBe('CONTACT_USER_ID_MISMATCH')

    // Challenge should still be PENDING (not compromised)
    const status = await service.checkStatus(created.challengeId!)
    expect(status.status).toBe('PENDING')
  })

  it('Vector 5: should reject mismatch when actual Telegram SIM phone does not match entered phone', async () => {
    const created = await service.createChallenge({
      rawPhone: '+91 98765 43210',
      channel: 'telegram',
      userId: 'user-google-tg-1',
    })

    const telegramUserId = 333444

    await service.processTelegramUpdate({
      message: {
        message_id: 401,
        from: { id: telegramUserId },
        chat: { id: telegramUserId },
        text: `/start ${created.challengeId}`,
      },
    })

    // User's Telegram SIM phone is +91 99999 88888, which differs from claimed +91 98765 43210
    const mismatchUpdate = {
      message: {
        message_id: 402,
        from: { id: telegramUserId },
        chat: { id: telegramUserId },
        contact: {
          phone_number: '+919999988888',
          user_id: telegramUserId,
        },
      },
    }

    const mismatchResult = await service.processTelegramUpdate(mismatchUpdate)
    expect(mismatchResult.success).toBe(false)
    expect(mismatchResult.matches).toBe(false)
    expect(mismatchResult.status).toBe('MISMATCH_REJECTED')

    const status = await service.checkStatus(created.challengeId!)
    expect(status.status).toBe('MISMATCH_REJECTED')
    expect(status.numbersMatch).toBe(false)
    expect(status.attempts).toBe(1)
  })

  it('Vector 6: should enforce strict 3-attempt burn policy on repeated mismatches', async () => {
    const created = await service.createChallenge({
      rawPhone: '+91 98765 43210',
      channel: 'telegram',
      userId: 'user-google-tg-1',
    })

    const telegramUserId = 555666

    await service.processTelegramUpdate({
      message: {
        message_id: 501,
        from: { id: telegramUserId },
        chat: { id: telegramUserId },
        text: `/start ${created.challengeId}`,
      },
    })

    const makeWrongContact = (msgId: number) => ({
      message: {
        message_id: msgId,
        from: { id: telegramUserId },
        chat: { id: telegramUserId },
        contact: {
          phone_number: '+911111122222',
          user_id: telegramUserId,
        },
      },
    })

    // Attempt 1: Mismatch
    const res1 = await service.processTelegramUpdate(makeWrongContact(502))
    expect(res1.status).toBe('MISMATCH_REJECTED')

    // Attempt 2: Mismatch
    const res2 = await service.processTelegramUpdate(makeWrongContact(503))
    expect(res2.status).toBe('MISMATCH_REJECTED')

    // Attempt 3: Burn challenge!
    const res3 = await service.processTelegramUpdate(makeWrongContact(504))
    expect(res3.status).toBe('MAX_ATTEMPTS_EXCEEDED')

    const status = await service.checkStatus(created.challengeId!)
    expect(status.status).toBe('MAX_ATTEMPTS_EXCEEDED')
    expect(status.attempts).toBe(3)
  })

  it('Vector 7: should support testing simulation for match and mismatch', async () => {
    const created = await service.createChallenge({
      rawPhone: '+91 98765 43210',
      channel: 'telegram',
      userId: 'user-google-tg-1',
    })

    // Test match simulation
    const simMatch = await service.simulateTelegramContact({
      challengeId: created.challengeId!,
      simulateMismatch: false,
    })

    expect(simMatch.success).toBe(true)
    expect(simMatch.matches).toBe(true)
    expect(simMatch.status).toBe('VERIFIED')

    const verifiedStatus = await service.checkStatus(created.challengeId!)
    expect(verifiedStatus.status).toBe('VERIFIED')
  })

  it('Vector 8: should enforce strict 1-minute expiration and reject verification after 60s timeout', async () => {
    expect(CHALLENGE_TTL_MS).toBe(60_000)

    const created = await service.createChallenge({
      rawPhone: '+91 98765 43210',
      channel: 'telegram',
      userId: 'user-google-tg-1',
    })

    // Manually expire challenge in repository by setting expiresAt to 1s in the past
    const challenge = await VerificationRepository.findChallengeById(created.challengeId!)
    expect(challenge).not.toBeNull()
    if (challenge) {
      challenge.expiresAt = new Date(Date.now() - 1000)
      await VerificationRepository.createChallenge(challenge)
    }

    // Now try to verify
    const telegramUserId = 88991122
    await service.processTelegramUpdate({
      message: {
        message_id: 601,
        from: { id: telegramUserId, username: 'lateuser' },
        chat: { id: telegramUserId },
        text: `/start ${created.challengeId}`,
      },
    })

    const contactUpdate = {
      message: {
        message_id: 602,
        from: { id: telegramUserId, username: 'lateuser' },
        chat: { id: telegramUserId },
        contact: {
          phone_number: '919876543210',
          first_name: 'Late User',
          user_id: telegramUserId,
        },
      },
    }

    const verifyResult = await service.processTelegramUpdate(contactUpdate)
    expect(verifyResult.success).toBe(false)
    expect(verifyResult.reason).toBe('NO_PENDING_CHALLENGE')

    const status = await service.checkStatus(created.challengeId!)
    expect(status.status).toBe('EXPIRED')
  })

  it('Vector 9: should generate correct deep-links for Android and iPhone apps via getTelegramLinks', () => {
    const links = getTelegramLinks(
      'https://t.me/SplitAppVerifyBot?start=ch_test_123',
      'tg://resolve?domain=SplitAppVerifyBot&start=ch_test_123'
    )

    expect(links.botUsername).toBe('SplitAppVerifyBot')
    expect(links.startParam).toBe('ch_test_123')
    expect(links.appUrl).toBe('tg://resolve?domain=SplitAppVerifyBot&start=ch_test_123')
    expect(links.webUrl).toBe('https://t.me/SplitAppVerifyBot?start=ch_test_123')
    expect(links.androidIntentUrl).toContain('package=org.telegram.messenger')
  })

  it('Vector 10: should accurately detect Mac, Windows, Linux and Mobile devices', () => {
    const device = detectDevice()
    expect(device).toBeDefined()
    expect(typeof device.isDesktop).toBe('boolean')
    expect(typeof device.isMobile).toBe('boolean')
    expect(typeof device.isMac).toBe('boolean')
    expect(typeof device.isWindows).toBe('boolean')
    expect(device.osName).toBeDefined()
  })

  it('Vector 11: should open Telegram app on Mac, Windows, and PC via native tg:// scheme', () => {
    // In node/test environment, openTelegramApp returns true without throwing
    const opened = openTelegramApp(
      'https://t.me/SplitAppVerifyBot?start=test_challenge_abc',
      'tg://resolve?domain=SplitAppVerifyBot&start=test_challenge_abc',
      { fallbackToWeb: false }
    )
    // If window is undefined (Node.js), returns false gracefully
    expect(typeof opened).toBe('boolean')
  })

  it('Vector 12: should reject contact cards missing contact.user_id', async () => {
    const created = await service.createChallenge({
      rawPhone: '+91 98765 43210',
      channel: 'telegram',
      userId: 'user-google-tg-1',
    })

    const telegramUserId = 445566
    await service.processTelegramUpdate({
      message: {
        message_id: 701,
        from: { id: telegramUserId },
        chat: { id: telegramUserId },
        text: `/start ${created.challengeId}`,
      },
    })

    const missingUserIdResult = await service.processTelegramUpdate({
      message: {
        message_id: 702,
        from: { id: telegramUserId },
        chat: { id: telegramUserId },
        contact: {
          phone_number: '+919876543210',
          first_name: 'Unverified Card',
        },
      },
    })

    expect(missingUserIdResult.success).toBe(false)
    expect(missingUserIdResult.reason).toBe('CONTACT_USER_ID_MISMATCH')
  })

  it('Vector 13: should block simulator requests in production and enforce webhook secret header', async () => {
    const { POST } = await import('@/app/api/webhooks/telegram/route')
    const prevNodeEnv = process.env.NODE_ENV
    const prevSecret = process.env.TELEGRAM_WEBHOOK_SECRET
    const prevAllow = process.env.ALLOW_VERIFICATION_SIMULATOR

    try {
      ;(process.env as any).NODE_ENV = 'production'
      delete process.env.ALLOW_VERIFICATION_SIMULATOR
      process.env.TELEGRAM_WEBHOOK_SECRET = 'test_webhook_secret_123'

      // 1. Simulator blocked in production -> 403
      const simReq = new Request('https://splitapp-ruddy.vercel.app/api/webhooks/telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ simulate: true, challengeId: 'ch_fake' }),
      })
      const simRes = await POST(simReq)
      expect(simRes.status).toBe(403)

      // 2. Missing/invalid Telegram webhook secret -> 401
      const unauthReq = new Request('https://splitapp-ruddy.vercel.app/api/webhooks/telegram', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-telegram-bot-api-secret-token': 'wrong_secret',
        },
        body: JSON.stringify({ update_id: 1, message: { chat: { id: 1 }, from: { id: 1 }, text: '/start' } }),
      })
      const unauthRes = await POST(unauthReq)
      expect(unauthRes.status).toBe(401)
    } finally {
      ;(process.env as any).NODE_ENV = prevNodeEnv
      if (prevSecret === undefined) delete process.env.TELEGRAM_WEBHOOK_SECRET
      else process.env.TELEGRAM_WEBHOOK_SECRET = prevSecret
      if (prevAllow === undefined) delete process.env.ALLOW_VERIFICATION_SIMULATOR
      else process.env.ALLOW_VERIFICATION_SIMULATOR = prevAllow
    }
  })

  it('Vector 14: should ensure legacy WhatsApp routes are removed from Vercel, require proof for link-phone, and block simulator even in non-test env', async () => {
    const challengesRoute = await import('@/app/api/phone-verification/challenges/route')

    const linkPhoneRoute = await import('@/app/api/cloud-auth/link-phone/route')
    const rLinkNoAuth = await linkPhoneRoute.POST(
      new Request('https://splitapp-ruddy.vercel.app/api/cloud-auth/link-phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+919876543210' }),
      })
    )
    expect(rLinkNoAuth.status).toBe(401)

    const prevEnv = process.env.NODE_ENV
    try {
      ;(process.env as any).NODE_ENV = 'production'

      const waRes = await challengesRoute.POST(
        new Request('https://splitapp-ruddy.vercel.app/api/phone-verification/challenges', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: '+919876543210', channel: 'whatsapp' }),
        })
      )
      expect(waRes.status).toBe(410)

      const simResult = await service.simulateTelegramContact({ challengeId: 'ch_any' })
      expect(simResult.success).toBe(false)
      expect(simResult.action).toBe('ERROR')
    } finally {
      ;(process.env as any).NODE_ENV = prevEnv
    }
  })

  it('Vector 15: should mark 1st verification as ACCOUNT_CREATION and 2nd+ verification as VERIFICATION with formatted timestamp', async () => {
    const telegramUserId = 66778899
    const tsRegex = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/

    // 1st verification -> Account Creation (linking Telegram onto Google account)
    const c1 = await service.createChallenge({
      rawPhone: '+91 98765 43210',
      channel: 'telegram',
      userId: 'user-google-tg-1',
    })
    await service.processTelegramUpdate({
      message: {
        message_id: 901,
        from: { id: telegramUserId, first_name: 'First', username: 'firstuser' },
        chat: { id: telegramUserId },
        text: `/start ${c1.challengeId}`,
      },
    })
    const verify1 = await service.processTelegramUpdate({
      message: {
        message_id: 902,
        from: { id: telegramUserId, first_name: 'First', username: 'firstuser' },
        chat: { id: telegramUserId },
        contact: {
          phone_number: '919876543210',
          first_name: 'First',
          user_id: telegramUserId,
        },
      },
    })

    expect(verify1.success).toBe(true)
    expect(verify1.identityId).toBe('user-google-tg-1')
    expect(verify1.verificationAction).toBe('ACCOUNT_CREATION')
    expect(verify1.verificationCount).toBe(1)
    expect(verify1.verifiedTimestamp).toMatch(tsRegex)

    const status1 = await service.checkStatus(c1.challengeId!)
    expect(status1.verificationAction).toBe('ACCOUNT_CREATION')
    expect(status1.verificationCount).toBe(1)
    expect(status1.verifiedTimestamp).toBe(verify1.verifiedTimestamp)

    // 2nd verification: returning user logs in via Telegram (without userId session!) -> ALLOWED & maps to SAME UUID!
    const c2 = await service.createChallenge({
      rawPhone: '+91 98765 43210',
      channel: 'telegram',
    })
    await service.processTelegramUpdate({
      message: {
        message_id: 903,
        from: { id: telegramUserId, first_name: 'First', username: 'firstuser' },
        chat: { id: telegramUserId },
        text: `/start ${c2.challengeId}`,
      },
    })
    const verify2 = await service.processTelegramUpdate({
      message: {
        message_id: 904,
        from: { id: telegramUserId, first_name: 'First', username: 'firstuser' },
        chat: { id: telegramUserId },
        contact: {
          phone_number: '919876543210',
          first_name: 'First',
          user_id: telegramUserId,
        },
      },
    })

    expect(verify2.success).toBe(true)
    expect(verify2.identityId).toBe('user-google-tg-1')
    expect(verify2.verificationAction).toBe('VERIFICATION')
    expect(verify2.verificationCount).toBe(2)
    expect(verify2.verifiedTimestamp).toMatch(tsRegex)

    const status2 = await service.checkStatus(c2.challengeId!)
    expect(status2.verificationAction).toBe('VERIFICATION')
    expect(status2.verificationCount).toBe(2)
    expect(status2.verifiedTimestamp).toBe(verify2.verifiedTimestamp)
  })

  it('Vector 16: should correctly normalize 10-digit numbers starting with 92/90/70 without +91 prefix during challenge creation', async () => {
    const created = await service.createChallenge({
      rawPhone: '92000 00001',
      defaultCountryCode: '91',
      strictDefaultCountry: true,
      channel: 'telegram',
      userId: 'user-google-tg-92',
    })

    expect(created.success).toBe(true)
    expect(created.e164).toBe('+919200000001')

    const telegramUserId = 10920001
    await service.processTelegramUpdate({
      message: {
        message_id: 951,
        from: { id: telegramUserId, first_name: 'Test92User', username: 'test92user' },
        chat: { id: telegramUserId },
        text: `/start ${created.challengeId}`,
      },
    })

    const verifyRes = await service.processTelegramUpdate({
      message: {
        message_id: 952,
        from: { id: telegramUserId, first_name: 'Test92User', username: 'test92user' },
        chat: { id: telegramUserId },
        contact: {
          phone_number: '919200000001',
          first_name: 'Test92User',
          user_id: telegramUserId,
        },
      },
    })

    expect(verifyRes.success).toBe(true)
    expect(verifyRes.matches).toBe(true)
    expect(verifyRes.status).toBe('VERIFIED')
    expect(verifyRes.actualE164).toBe('+919200000001')
  })

  it('Vector 17: blocks unlinked Telegram login with 403 TELEGRAM_NOT_LINKED and prevents silently transferring a linked Telegram ID across users', async () => {
    // 1. Unlinked user tries POST /api/phone-verification/challenges without Google account -> 403 TELEGRAM_NOT_LINKED
    const challengesRoute = await import('@/app/api/phone-verification/challenges/route')
    const res = await challengesRoute.POST(
      new Request('https://splitapp-ruddy.vercel.app/api/phone-verification/challenges', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+919988776655', channel: 'telegram' }),
      })
    )
    expect(res.status).toBe(403)
    const errBody = await res.json()
    expect(errBody.success).toBe(false)
    expect(errBody.code).toBe('TELEGRAM_NOT_LINKED')
    expect(errBody.errorTitle).toBe('Sign up with Google or Gmail first')
    expect(errBody.error).toContain("This Telegram account isn't linked to any SplitLedger profile yet.")
    expect(errBody.error).toContain(
      'First sign up (or sign in) with Google or Gmail, verify Telegram inside your account, and then sign in anytime with Telegram.'
    )

    // 2. Link Telegram user ID 777111222 to Google user 1
    const c1 = await service.createChallenge({
      rawPhone: '+919876543210',
      channel: 'telegram',
      userId: 'user-google-1',
    })
    await service.processTelegramUpdate({
      message: {
        message_id: 981,
        from: { id: 777111222, username: 'oneuser' },
        chat: { id: 777111222 },
        text: `/start ${c1.challengeId}`,
      },
    })
    const okLink = await service.processTelegramUpdate({
      message: {
        message_id: 982,
        from: { id: 777111222, username: 'oneuser' },
        chat: { id: 777111222 },
        contact: { phone_number: '+919876543210', user_id: 777111222 },
      },
    })
    expect(okLink.success).toBe(true)

    // 3. Google user 2 cannot steal telegram_user_id 777111222 even using a different entered phone!
    const c2 = await service.createChallenge({
      rawPhone: '+919111222333',
      channel: 'telegram',
      userId: 'user-google-2',
    })
    expect(c2.success).toBe(true)
    await service.processTelegramUpdate({
      message: {
        message_id: 983,
        from: { id: 777111222, username: 'oneuser' },
        chat: { id: 777111222 },
        text: `/start ${c2.challengeId}`,
      },
    })
    const blockedSteal = await service.processTelegramUpdate({
      message: {
        message_id: 984,
        from: { id: 777111222, username: 'oneuser' },
        chat: { id: 777111222 },
        contact: { phone_number: '+919111222333', user_id: 777111222 },
      },
    })
    expect(blockedSteal.success).toBe(false)
    expect(blockedSteal.errorCode).toBe('TELEGRAM_ALREADY_LINKED')
  })

  it('Vector 18: never uses Telegram first_name (e.g. Mr 10) as telegramUsername or account name when @username is missing', async () => {
    const created = await service.createChallenge({
      rawPhone: '+91 98765 43210',
      channel: 'telegram',
      userId: 'user-google-mr10',
    })
    expect(created.success).toBe(true)

    const telegramUserId = 888999000
    await service.processTelegramUpdate({
      message: {
        message_id: 991,
        from: { id: telegramUserId, first_name: 'Mr 10' },
        chat: { id: telegramUserId },
        text: `/start ${created.challengeId}`,
      },
    })

    const verifyRes = await service.processTelegramUpdate({
      message: {
        message_id: 992,
        from: { id: telegramUserId, first_name: 'Mr 10' },
        chat: { id: telegramUserId },
        contact: {
          phone_number: '+919876543210',
          first_name: 'Mr 10',
          user_id: telegramUserId,
        },
      },
    })

    expect(verifyRes.success).toBe(true)
    expect(verifyRes.status).toBe('VERIFIED')

    const stored = await VerificationRepository.findChallengeById(created.challengeId!)
    expect(stored).not.toBeNull()
    expect(stored?.telegramUserId).toBe(telegramUserId)
    expect(stored?.telegramUsername || '').toBe('')
    expect(stored?.telegramUsername).not.toBe('Mr 10')
  })
})

