import { describe, it, expect, beforeEach } from 'vitest'
import { PhoneVerificationService } from '@/lib/phone-verification/service'
import { VerificationRepository } from '@/lib/phone-verification/repository'
import { resetRateLimits } from '@/lib/phone-verification/rate-limiter'

describe('Phone Number Exclusive Binding & Settings Removal Test Suite', () => {
  let service: PhoneVerificationService

  beforeEach(async () => {
    service = new PhoneVerificationService('919111222333', 'SplitAppTestBot')
    resetRateLimits()
    await VerificationRepository.clearAll()
  })

  it('Rule 1 & 2: should attach a phone number to an account and stop another account from claiming it', async () => {
    const userAIdentityId = 'user_identity_A_google'
    const phone = '+919876543210'

    // Attach phone to User A
    await VerificationRepository.attachPhone(phone, userAIdentityId, {
      email: 'usera@gmail.com',
      provider: 'google',
    })

    // User A can verify their own number
    const checkUserA = await VerificationRepository.checkPhoneAttachment(phone, userAIdentityId)
    expect(checkUserA.allowed).toBe(true)

    // User B (another account) tries to attach User A's phone number -> STOPPED!
    const userBIdentityId = 'user_identity_B_email'
    const checkUserB = await VerificationRepository.checkPhoneAttachment(phone, userBIdentityId)
    expect(checkUserB.allowed).toBe(false)
    expect(checkUserB.error).toContain('already attached to another account')
    expect(checkUserB.error).toContain('two Google accounts')
    expect(checkUserB.error).toContain('Settings')

    // Challenge creation for User B with User A's phone is blocked
    const challengeResult = await service.createChallenge({
      rawPhone: phone,
      userId: userBIdentityId,
      channel: 'telegram',
    })
    expect(challengeResult.success).toBe(false)
    expect(challengeResult.error).toContain('already attached to another account')
  })

  it('Rule 3: should stop an account that already has an attached phone from attaching a second phone', async () => {
    const userIdentity = 'user_identity_alice'
    const existingPhone = '+919876543210'
    const secondPhone = '+919111122222'

    // Attach first phone to Alice
    await VerificationRepository.attachPhone(existingPhone, userIdentity, {
      email: 'alice@example.com',
      provider: 'email',
    })

    // Alice tries to attach a second different phone -> STOPPED!
    const checkSecond = await VerificationRepository.checkPhoneAttachment(secondPhone, userIdentity)
    expect(checkSecond.allowed).toBe(false)
    expect(checkSecond.error).toContain('already has phone number')
    expect(checkSecond.error).toContain(existingPhone)
    expect(checkSecond.error).toContain('Settings')

    // Challenge creation is blocked
    const challengeResult = await service.createChallenge({
      rawPhone: secondPhone,
      userId: userIdentity,
      channel: 'telegram',
    })
    expect(challengeResult.success).toBe(false)
    expect(challengeResult.error).toContain('already has phone number')
  })

  it('Rule 4: allows returning linked Telegram login onto the same UUID, but blocks unlinked Telegram login with TELEGRAM_NOT_LINKED', async () => {
    const userGoogleId = 'user_google_123'
    const linkedPhone = '+919876543210'
    const unlinkedPhone = '+919123456789'

    // 4a. Unlinked phone tries Telegram login without Google -> STRICTLY BLOCKED!
    const checkUnlinked = await VerificationRepository.checkPhoneAttachment(unlinkedPhone, undefined)
    expect(checkUnlinked.allowed).toBe(false)
    expect(checkUnlinked.code).toBe('TELEGRAM_NOT_LINKED')
    expect(checkUnlinked.errorTitle).toBe('Sign up with Google or Gmail first')
    expect(checkUnlinked.error).toContain("This Telegram account isn't linked to any SplitLedger profile yet.")
    expect(checkUnlinked.error).toContain(
      'First sign up (or sign in) with Google or Gmail, verify Telegram inside your account, and then sign in anytime with Telegram.'
    )

    const blockedChallenge = await service.createChallenge({
      rawPhone: unlinkedPhone,
      channel: 'telegram',
    })
    expect(blockedChallenge.success).toBe(false)
    expect(blockedChallenge.code).toBe('TELEGRAM_NOT_LINKED')
    expect(blockedChallenge.errorTitle).toBe('Sign up with Google or Gmail first')

    // 4b. User links Telegram onto their Google account -> returning Telegram login is ALLOWED into the same UUID!
    await VerificationRepository.attachPhone(
      linkedPhone,
      userGoogleId,
      { email: 'jibin@gmail.com', provider: 'google' },
      904205981
    )

    const checkLinkedReturning = await VerificationRepository.checkPhoneAttachment(linkedPhone, undefined)
    expect(checkLinkedReturning.allowed).toBe(true)
    expect(checkLinkedReturning.attachedIdentityId).toBe(userGoogleId)
    expect(checkLinkedReturning.isBoundToPrimaryAccount).toBe(true)

    const returningChallenge = await service.createChallenge({
      rawPhone: linkedPhone,
      channel: 'telegram',
    })
    expect(returningChallenge.success).toBe(true)
  })

  it('Rule 5: allows attaching a new number once removed, and blocks Telegram login on the removed unlinked number', async () => {
    const userGoogleId = 'user_google_123'
    const phoneA = '+919876543210'
    const phoneB = '+919111122222'

    // User initially has Phone A attached
    await VerificationRepository.attachPhone(
      phoneA,
      userGoogleId,
      { email: 'jibin@gmail.com', provider: 'google' },
      904205981
    )

    // User removes Phone A from Profile Settings
    const unlinked = await VerificationRepository.unlinkPhone(userGoogleId)
    expect(unlinked).toBe(phoneA)

    // Now, the user can attach Phone B!
    const checkPhoneB = await VerificationRepository.checkPhoneAttachment(phoneB, userGoogleId)
    expect(checkPhoneB.allowed).toBe(true)

    const attachBResult = await service.createChallenge({
      rawPhone: phoneB,
      userId: userGoogleId,
      channel: 'telegram',
    })
    expect(attachBResult.success).toBe(true)

    // Phone A is no longer linked to any SplitLedger user -> direct unauthenticated Telegram login is blocked!
    const checkPhoneAUnlinked = await VerificationRepository.checkPhoneAttachment(phoneA, undefined)
    expect(checkPhoneAUnlinked.allowed).toBe(false)
    expect(checkPhoneAUnlinked.code).toBe('TELEGRAM_NOT_LINKED')

    // Another authenticated Google user can now link Phone A cleanly!
    const checkOtherGoogleUser = await VerificationRepository.checkPhoneAttachment(phoneA, 'other_google_user')
    expect(checkOtherGoogleUser.allowed).toBe(true)
  })
})

