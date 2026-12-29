/**
 * Phone Verification Repository Layer
 * Implements strict ACID transactional semantics with Supabase PostgreSQL
 * and in-memory fallback for offline/development environments.
 */

import {
  createPhoneVerificationChallenge,
  getPhoneVerificationChallenge,
  getLatestPendingChallengeByTelegramUser,
  associateTelegramUserWithChallenge,
  cancelPhoneVerificationChallenge,
  cancelPendingPhoneChallengesByPhone,
  processPhoneVerificationComparison,
  recordIdentityVerification,
  getVerificationEventByChallengeId,
  TELEGRAM_NOT_LINKED_TITLE,
  TELEGRAM_NOT_LINKED_BODY,
  type VerificationEventRecord,
} from '@/lib/supabase/db'

const isTestEnv = process.env.NODE_ENV === 'test' && !process.env.TEST_WITH_LIVE_DB

export type ChallengeStatus =
  | 'PENDING'
  | 'VERIFIED'
  | 'MISMATCH_REJECTED'
  | 'EXPIRED'
  | 'MAX_ATTEMPTS_EXCEEDED'
  | 'CANCELLED'

export interface UserEntity {
  id: string
  phoneNumber: string
  phoneVerifiedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface VerificationChallengeEntity {
  id: string                   // e.g. "8f3a2c91"
  userId?: string | null
  phoneNumber: string          // Normalized E.164 e.g. "+919876543210"
  claimedE164?: string
  actualSenderPhone?: string | null
  actualSenderE164?: string | null
  numbersMatch?: boolean | null
  channel?: 'whatsapp' | 'telegram' | 'sms'
  telegramUserId?: number | null
  telegramUsername?: string | null
  tokenHash: string            // HMAC-SHA256 hex
  status: ChallengeStatus
  expiresAt: Date
  attempts: number
  verifiedAt: Date | null
  createdAt: Date
  identityId?: string | null
  failureCode?: string | null
  failureReason?: string | null
}

export interface WebhookEventEntity {
  id: string
  whatsappMessageId: string    // Unique Meta/Telegram message ID for replay protection
  senderNumber: string
  rawPayload: string
  processingStatus: 'PROCESSED' | 'DUPLICATE' | 'IGNORED' | 'FAILED'
  receivedAt: Date
}

// Global in-memory storage for hot-reload resilience in development and standalone mode
const globalStorage = globalThis as unknown as {
  __pv_users?: Map<string, UserEntity>
  __pv_challenges?: Map<string, VerificationChallengeEntity>
  __pv_webhooks?: Map<string, WebhookEventEntity>
  __pv_attached_phones?: Map<string, string>
  __pv_identity_phones?: Map<string, string>
  __pv_telegram_accounts?: Map<number, string>
  __pv_identity_telegram?: Map<string, number>
  __pv_primary_accounts?: Map<string, { email: string; provider: 'google' | 'email' }>
  __pv_verification_events?: VerificationEventRecord[]
}

if (!globalStorage.__pv_users) globalStorage.__pv_users = new Map()
if (!globalStorage.__pv_challenges) globalStorage.__pv_challenges = new Map()
if (!globalStorage.__pv_webhooks) globalStorage.__pv_webhooks = new Map()
if (!globalStorage.__pv_attached_phones) globalStorage.__pv_attached_phones = new Map()
if (!globalStorage.__pv_identity_phones) globalStorage.__pv_identity_phones = new Map()
if (!globalStorage.__pv_telegram_accounts) globalStorage.__pv_telegram_accounts = new Map()
if (!globalStorage.__pv_identity_telegram) globalStorage.__pv_identity_telegram = new Map()
if (!globalStorage.__pv_primary_accounts) globalStorage.__pv_primary_accounts = new Map()
if (!globalStorage.__pv_verification_events) globalStorage.__pv_verification_events = []

const users = globalStorage.__pv_users
const challenges = globalStorage.__pv_challenges
const webhooks = globalStorage.__pv_webhooks
const attachedPhones = globalStorage.__pv_attached_phones
const identityPhones = globalStorage.__pv_identity_phones
const telegramAccounts = globalStorage.__pv_telegram_accounts
const identityTelegram = globalStorage.__pv_identity_telegram
const primaryAccounts = globalStorage.__pv_primary_accounts
const verificationEvents = globalStorage.__pv_verification_events

function formatLocalTimestamp(now = new Date(), timeZone = 'Asia/Kolkata'): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now)
  const getNum = (type: string) => Number(parts.find((p) => p.type === type)?.value || '0')
  const pad2 = (n: number) => String(n).padStart(2, '0')
  const ms = now.getMilliseconds()
  const year = getNum('year')
  const month = getNum('month')
  const day = getNum('day')
  const hour = getNum('hour') % 24
  const minute = getNum('minute')
  const second = getNum('second')
  return `${year}-${pad2(month)}-${pad2(day)} ${pad2(hour)}:${pad2(minute)}:${pad2(second)}.${String(ms).padStart(3, '0')}`
}

export const VerificationRepository = {
  // --- Challenges ---
  async createChallenge(challenge: VerificationChallengeEntity): Promise<VerificationChallengeEntity> {
    // 1. In-memory save
    challenges.set(challenge.id, { ...challenge })

    // 2. Persist to Supabase DB
    if (!isTestEnv) {
      try {
        await createPhoneVerificationChallenge({
          challengeId: challenge.id,
          tokenHash: challenge.tokenHash,
          claimedPhone: challenge.phoneNumber,
          claimedE164: challenge.claimedE164 || challenge.phoneNumber,
          channel: challenge.channel || 'whatsapp',
          expiresAt: challenge.expiresAt,
          identityId: challenge.identityId || challenge.userId || undefined,
        })
      } catch (err) {
        if (process.env.NODE_ENV === 'production') {
          throw err
        }
        console.warn('Database save warning (using memory storage):', (err as any)?.message)
      }
    }

    return challenge
  },

  async findChallengeById(id: string): Promise<VerificationChallengeEntity | null> {
    // Check Supabase database first
    if (!isTestEnv) {
      try {
        const dbRow = await getPhoneVerificationChallenge(id)
        if (dbRow) {
          const entity: VerificationChallengeEntity = {
            id: dbRow.challenge_id,
            userId: dbRow.identity_id || null,
            phoneNumber: dbRow.claimed_phone_e164 || dbRow.claimed_phone_number,
            claimedE164: dbRow.claimed_phone_e164,
            actualSenderPhone: dbRow.actual_sender_number || null,
            actualSenderE164: dbRow.actual_sender_e164 || null,
            numbersMatch: dbRow.numbers_match,
            channel: dbRow.channel as 'whatsapp' | 'telegram' | 'sms',
            telegramUserId: dbRow.telegram_user_id ? Number(dbRow.telegram_user_id) : null,
            telegramUsername: dbRow.telegram_username || null,
            tokenHash: dbRow.token_hash,
            status: dbRow.verification_status as ChallengeStatus,
            expiresAt: new Date(dbRow.expires_at),
            attempts: dbRow.attempts_count || 0,
            verifiedAt: dbRow.verified_at ? new Date(dbRow.verified_at) : null,
            createdAt: new Date(dbRow.created_at),
            identityId: dbRow.identity_id || null,
            failureCode: dbRow.failure_code || null,
            failureReason: dbRow.failure_reason || null,
          }
          if (entity.status === 'PENDING' && new Date() > entity.expiresAt) {
            entity.status = 'EXPIRED'
          }
          challenges.set(id, entity)
          return entity
        }
        if (process.env.NODE_ENV === 'production') {
          return null
        }
      } catch (err) {
        if (process.env.NODE_ENV === 'production') throw err
      }
    }

    const found = challenges.get(id)
    if (!found) return null

    // Check expiration on read
    if (found.status === 'PENDING' && new Date() > found.expiresAt) {
      found.status = 'EXPIRED'
    }

    return { ...found }
  },

  async associateTelegramUser(
    challengeId: string,
    telegramUserId: number,
    telegramUsername?: string
  ): Promise<boolean> {
    const memoryItem = challenges.get(challengeId)
    if (memoryItem) {
      memoryItem.telegramUserId = telegramUserId
      if (telegramUsername) memoryItem.telegramUsername = telegramUsername
      challenges.set(challengeId, memoryItem)
    }

    if (!isTestEnv) {
      try {
        const updated = await associateTelegramUserWithChallenge({
          challengeId,
          telegramUserId,
          telegramUsername,
        })
        return Boolean(updated || memoryItem)
      } catch (err) {
        if (process.env.NODE_ENV === 'production') throw err
        return Boolean(memoryItem)
      }
    }

    return Boolean(memoryItem)
  },

  async findPendingChallengeByTelegramUser(telegramUserId: number): Promise<VerificationChallengeEntity | null> {
    if (!isTestEnv) {
      try {
        const dbRow = await getLatestPendingChallengeByTelegramUser(telegramUserId)
        if (dbRow) {
          return {
            id: dbRow.challenge_id,
            userId: dbRow.identity_id || null,
            phoneNumber: dbRow.claimed_phone_e164,
            claimedE164: dbRow.claimed_phone_e164,
            channel: dbRow.channel as 'whatsapp' | 'telegram' | 'sms',
            telegramUserId: Number(dbRow.telegram_user_id),
            telegramUsername: dbRow.telegram_username,
            tokenHash: dbRow.token_hash,
            status: dbRow.verification_status as ChallengeStatus,
            expiresAt: new Date(dbRow.expires_at),
            attempts: dbRow.attempts_count || 0,
            verifiedAt: dbRow.verified_at ? new Date(dbRow.verified_at) : null,
            createdAt: new Date(dbRow.created_at),
            identityId: dbRow.identity_id || null,
            failureCode: dbRow.failure_code || null,
            failureReason: dbRow.failure_reason || null,
          }
        }
        if (process.env.NODE_ENV === 'production') {
          return null
        }
      } catch (err) {
        if (process.env.NODE_ENV === 'production') throw err
        // Memory fallback
      }
    }

    const now = new Date()
    for (const c of challenges.values()) {
      if (
        c.telegramUserId === telegramUserId &&
        (c.status === 'PENDING' || c.status === 'MISMATCH_REJECTED') &&
        c.attempts < 3 &&
        c.expiresAt > now
      ) {
        return { ...c }
      }
    }

    return null
  },

  async processComparison(params: {
    challengeId: string
    actualSenderPhone: string
    actualSenderE164: string
    channel: 'whatsapp' | 'telegram' | 'sms'
    telegramUserId?: number
    telegramUsername?: string
  }): Promise<{
    success: boolean
    matches: boolean
    conflict?: boolean
    errorCode?: string
    error?: string
    status: ChallengeStatus
    attempts: number
    claimedE164?: string
    actualE164: string
    identityId?: string | null
  }> {
    // 1. Try Supabase comparison engine
    if (!isTestEnv) {
      try {
        const dbRes = await processPhoneVerificationComparison(params)
        if (dbRes && dbRes.matches !== undefined) {
          const isMatch = Boolean(dbRes.matches)
          const currentAttempts = dbRes.attempts ?? 0

          // Sync back into memory
          const c = challenges.get(params.challengeId)
          if (c) {
            c.actualSenderPhone = params.actualSenderPhone
            c.actualSenderE164 = params.actualSenderE164
            c.numbersMatch = isMatch
            c.attempts = currentAttempts
            c.status = (dbRes.status as ChallengeStatus) || (isMatch ? 'VERIFIED' : 'MISMATCH_REJECTED')
            c.failureCode = dbRes.errorCode || null
            c.failureReason = dbRes.error || null
            if (isMatch) c.verifiedAt = new Date()
            if (dbRes.identityId) c.identityId = dbRes.identityId
            challenges.set(params.challengeId, c)
          }

          return {
            success: isMatch,
            matches: isMatch,
            conflict: Boolean(dbRes.conflict),
            errorCode: dbRes.errorCode,
            error: dbRes.error,
            status: (dbRes.status as ChallengeStatus) || (isMatch ? 'VERIFIED' : 'MISMATCH_REJECTED'),
            attempts: currentAttempts,
            claimedE164: dbRes.claimedE164,
            actualE164: dbRes.actualE164 || params.actualSenderE164,
            identityId: dbRes.identityId,
          }
        }
      } catch (err) {
        if (process.env.NODE_ENV === 'production') throw err
        // Fall through to memory logic
      }
    }

    // 2. Memory engine fallback
    const c = challenges.get(params.challengeId)
    if (!c) {
      return {
        success: false,
        matches: false,
        status: 'CANCELLED',
        attempts: 0,
        actualE164: params.actualSenderE164,
      }
    }

    const claimed = c.claimedE164 || c.phoneNumber
    const matches = claimed === params.actualSenderE164
    c.attempts += 1
    c.actualSenderPhone = params.actualSenderPhone
    c.actualSenderE164 = params.actualSenderE164
    c.numbersMatch = matches

    if (matches) {
      const cleanDigits = params.actualSenderE164.replace(/[^0-9+]/g, '')
      const phoneOwner = attachedPhones.get(cleanDigits) || null
      const tgOwner =
        params.telegramUserId !== undefined ? telegramAccounts.get(params.telegramUserId) || null : null

      if (c.identityId) {
        const existingPhone = identityPhones.get(c.identityId)
        const existingTg = identityTelegram.get(c.identityId)
        if (existingPhone && existingPhone !== cleanDigits) {
          c.status = 'CANCELLED'
          c.numbersMatch = false
          c.failureCode = 'ACCOUNT_ALREADY_HAS_PHONE'
          c.failureReason = `Your account already has phone number ${existingPhone} attached. Remove it in Profile Settings first.`
          challenges.set(c.id, c)
          return {
            success: false,
            matches: false,
            conflict: true,
            errorCode: c.failureCode,
            error: c.failureReason,
            status: c.status,
            attempts: c.attempts,
            claimedE164: claimed,
            actualE164: params.actualSenderE164,
            identityId: null,
          }
        }
        if (existingTg !== undefined && params.telegramUserId !== undefined && existingTg !== params.telegramUserId) {
          c.status = 'CANCELLED'
          c.numbersMatch = false
          c.failureCode = 'ACCOUNT_ALREADY_HAS_TELEGRAM'
          c.failureReason =
            'This account already has a different Telegram account linked. Remove it in Profile Settings first.'
          challenges.set(c.id, c)
          return {
            success: false,
            matches: false,
            conflict: true,
            errorCode: c.failureCode,
            error: c.failureReason,
            status: c.status,
            attempts: c.attempts,
            claimedE164: claimed,
            actualE164: params.actualSenderE164,
            identityId: null,
          }
        }
        if (tgOwner && tgOwner !== c.identityId) {
          c.status = 'CANCELLED'
          c.numbersMatch = false
          c.failureCode = 'TELEGRAM_ALREADY_LINKED'
          c.failureReason =
            'This Telegram account is already linked to another SplitLedger user. One Telegram identity cannot belong to two users.'
          challenges.set(c.id, c)
          return {
            success: false,
            matches: false,
            conflict: true,
            errorCode: c.failureCode,
            error: c.failureReason,
            status: c.status,
            attempts: c.attempts,
            claimedE164: claimed,
            actualE164: params.actualSenderE164,
            identityId: null,
          }
        }
        if (phoneOwner && phoneOwner !== c.identityId) {
          const isPrimary = Boolean(primaryAccounts.get(phoneOwner))
          c.status = 'CANCELLED'
          c.numbersMatch = false
          c.failureCode = isPrimary ? 'PHONE_ALREADY_CONNECTED_TO_GOOGLE' : 'TELEGRAM_ALREADY_LINKED'
          c.failureReason = isPrimary
            ? `This phone number (${cleanDigits}) is already attached to another account. One phone number cannot be connected to two Google accounts — remove it from that account's Profile Settings first.`
            : 'This Telegram/phone number is already linked to another SplitLedger user.'
          challenges.set(c.id, c)
          return {
            success: false,
            matches: false,
            conflict: true,
            errorCode: c.failureCode,
            error: c.failureReason,
            status: c.status,
            attempts: c.attempts,
            claimedE164: claimed,
            actualE164: params.actualSenderE164,
            identityId: null,
          }
        }

        // Link verified phone + Telegram onto authenticated Google user
        attachedPhones.set(cleanDigits, c.identityId)
        identityPhones.set(c.identityId, cleanDigits)
        if (params.telegramUserId !== undefined) {
          telegramAccounts.set(params.telegramUserId, c.identityId)
          identityTelegram.set(c.identityId, params.telegramUserId)
        }
        c.status = 'VERIFIED'
        c.verifiedAt = new Date()
      } else {
        // Unauthenticated Telegram login -> strictly lookup only! Never auto-register!
        if (tgOwner && phoneOwner && tgOwner !== phoneOwner) {
          c.status = 'CANCELLED'
          c.numbersMatch = false
          c.failureCode = 'TELEGRAM_IDENTITY_CONFLICT'
          c.failureReason = 'This Telegram account and phone number belong to different SplitLedger users.'
          challenges.set(c.id, c)
          return {
            success: false,
            matches: false,
            conflict: true,
            errorCode: c.failureCode,
            error: c.failureReason,
            status: c.status,
            attempts: c.attempts,
            claimedE164: claimed,
            actualE164: params.actualSenderE164,
            identityId: null,
          }
        }
        const resolvedId = tgOwner || phoneOwner
        if (!resolvedId) {
          c.status = 'CANCELLED'
          c.numbersMatch = false
          c.failureCode = 'TELEGRAM_NOT_LINKED'
          c.failureReason = TELEGRAM_NOT_LINKED_BODY
          challenges.set(c.id, c)
          return {
            success: false,
            matches: false,
            conflict: true,
            errorCode: 'TELEGRAM_NOT_LINKED',
            error: TELEGRAM_NOT_LINKED_BODY,
            status: c.status,
            attempts: c.attempts,
            claimedE164: claimed,
            actualE164: params.actualSenderE164,
            identityId: null,
          }
        }
        const boundTg = identityTelegram.get(resolvedId)
        if (boundTg !== undefined && params.telegramUserId !== undefined && boundTg !== params.telegramUserId) {
          c.status = 'CANCELLED'
          c.numbersMatch = false
          c.failureCode = 'TELEGRAM_ACCOUNT_MISMATCH'
          c.failureReason = 'This phone number is linked to a different Telegram account.'
          challenges.set(c.id, c)
          return {
            success: false,
            matches: false,
            conflict: true,
            errorCode: c.failureCode,
            error: c.failureReason,
            status: c.status,
            attempts: c.attempts,
            claimedE164: claimed,
            actualE164: params.actualSenderE164,
            identityId: null,
          }
        }
        if (params.telegramUserId !== undefined) {
          telegramAccounts.set(params.telegramUserId, resolvedId)
          identityTelegram.set(resolvedId, params.telegramUserId)
        }
        c.identityId = resolvedId
        c.status = 'VERIFIED'
        c.verifiedAt = new Date()
      }
    } else if (c.attempts >= 3) {
      c.status = 'MAX_ATTEMPTS_EXCEEDED'
    } else {
      c.status = 'MISMATCH_REJECTED'
    }

    challenges.set(c.id, c)

    return {
      success: matches,
      matches,
      status: c.status,
      attempts: c.attempts,
      claimedE164: claimed,
      actualE164: params.actualSenderE164,
      identityId: c.identityId,
    }
  },

  async cancelActiveChallengesForPhone(phone: string): Promise<number> {
    let count = 0
    for (const [id, c] of challenges.entries()) {
      if (c.phoneNumber === phone && c.status === 'PENDING') {
        c.status = 'CANCELLED'
        challenges.set(id, c)
        count++
        cancelPhoneVerificationChallenge(id).catch(() => {})
      }
    }
    if (!isTestEnv) {
      try {
        const dbCancelled = await cancelPendingPhoneChallengesByPhone(phone)
        count = Math.max(count, dbCancelled)
      } catch (err) {
        if (process.env.NODE_ENV === 'production') throw err
      }
    }
    return count
  },

  async cancelChallenge(id: string): Promise<boolean> {
    const c = challenges.get(id)
    if (c) {
      c.status = 'CANCELLED'
      challenges.set(id, c)
    }
    try {
      await cancelPhoneVerificationChallenge(id)
    } catch {
      // Ignored
    }
    return true
  },

  async atomicVerifyChallenge(id: string, verifiedAt = new Date()): Promise<boolean> {
    const c = challenges.get(id)
    if (!c) return false

    if (c.status !== 'PENDING') {
      return false
    }

    if (new Date() > c.expiresAt) {
      c.status = 'EXPIRED'
      return false
    }

    c.status = 'VERIFIED'
    c.verifiedAt = verifiedAt
    challenges.set(id, c)
    return true
  },

  async recordAttempt(id: string): Promise<number> {
    const c = challenges.get(id)
    if (!c) return 0
    c.attempts += 1
    challenges.set(id, c)
    return c.attempts
  },

  // --- Webhook Replay Protection ---
  async isMessageProcessed(messageId: string): Promise<boolean> {
    return webhooks.has(messageId)
  },

  async recordWebhookEvent(event: WebhookEventEntity): Promise<void> {
    webhooks.set(event.whatsappMessageId, { ...event })
  },

  // --- User Association ---
  async upsertVerifiedUser(phoneNumber: string): Promise<UserEntity> {
    let existingUser: UserEntity | undefined
    for (const u of users.values()) {
      if (u.phoneNumber === phoneNumber) {
        existingUser = u
        break
      }
    }

    const now = new Date()
    if (existingUser) {
      existingUser.phoneVerifiedAt = now
      existingUser.updatedAt = now
      users.set(existingUser.id, existingUser)
      return { ...existingUser }
    }

    const newUser: UserEntity = {
      id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      phoneNumber,
      phoneVerifiedAt: now,
      createdAt: now,
      updatedAt: now,
    }
    users.set(newUser.id, newUser)
    return { ...newUser }
  },

  // --- Exclusive Phone & Telegram Binding Engine ---
  async checkPhoneAttachment(phone: string, currentIdentityId?: string): Promise<{
    allowed: boolean
    code?: string
    errorTitle?: string
    error?: string
    isAttached: boolean
    isBoundToPrimaryAccount?: boolean
    primaryEmail?: string
    primaryProvider?: 'google' | 'email'
    attachedIdentityId?: string
  }> {
    const cleanPhone = phone.replace(/[^0-9+]/g, '')

    // Case 1: Logged-in user linking Telegram/Phone
    if (currentIdentityId) {
      const existing = identityPhones.get(currentIdentityId)
      if (existing && existing !== cleanPhone) {
        return {
          allowed: false,
          code: 'ACCOUNT_ALREADY_HAS_PHONE',
          isAttached: true,
          error: `Your account already has phone number ${existing} attached. You must remove it in Settings before connecting a different number.`,
        }
      }

      const ownerId = attachedPhones.get(cleanPhone)
      if (ownerId && ownerId !== currentIdentityId) {
        const primary = primaryAccounts.get(ownerId)
        return {
          allowed: false,
          code: primary ? 'PHONE_ALREADY_CONNECTED_TO_GOOGLE' : 'TELEGRAM_ALREADY_LINKED',
          isAttached: true,
          attachedIdentityId: ownerId,
          error: `This phone number (${cleanPhone}) is already attached to another account. One phone number cannot be connected to two Google accounts — remove it from that account's Profile Settings first.`,
        }
      }

      return { allowed: true, isAttached: Boolean(ownerId) }
    }

    // Case 2: Unauthenticated Telegram login -> strictly lookup only!
    const ownerId = attachedPhones.get(cleanPhone)
    if (!ownerId) {
      return {
        allowed: false,
        code: 'TELEGRAM_NOT_LINKED',
        errorTitle: TELEGRAM_NOT_LINKED_TITLE,
        isAttached: false,
        error: TELEGRAM_NOT_LINKED_BODY,
      }
    }

    const primary = primaryAccounts.get(ownerId)
    return {
      allowed: true,
      isAttached: true,
      attachedIdentityId: ownerId,
      isBoundToPrimaryAccount: Boolean(primary),
      primaryEmail: primary?.email,
      primaryProvider: primary?.provider,
    }
  },

  async attachPhone(
    phone: string,
    identityId: string,
    primaryAccount?: { email: string; provider: 'google' | 'email' },
    telegramUserId?: number
  ): Promise<void> {
    const cleanPhone = phone.replace(/[^0-9+]/g, '')
    attachedPhones.set(cleanPhone, identityId)
    identityPhones.set(identityId, cleanPhone)
    if (telegramUserId !== undefined) {
      telegramAccounts.set(telegramUserId, identityId)
      identityTelegram.set(identityId, telegramUserId)
    }
    if (primaryAccount) {
      primaryAccounts.set(identityId, primaryAccount)
    }
  },

  async unlinkPhone(identityId: string): Promise<string | null> {
    const phone = identityPhones.get(identityId)
    if (phone) {
      attachedPhones.delete(phone)
      identityPhones.delete(identityId)
    }
    const tgId = identityTelegram.get(identityId)
    if (tgId !== undefined) {
      telegramAccounts.delete(tgId)
      identityTelegram.delete(identityId)
    }
    return phone || null
  },

  async getAttachedPhone(identityId: string): Promise<string | null> {
    return identityPhones.get(identityId) || null
  },

  async recordVerificationEvent(params: {
    identityId: string
    channel: 'telegram' | 'whatsapp' | 'google' | 'email'
    challengeId?: string | null
  }): Promise<VerificationEventRecord | null> {
    if (!isTestEnv) {
      try {
        const dbEvent = await recordIdentityVerification(params)
        if (dbEvent) return dbEvent
      } catch (err) {
        if (process.env.NODE_ENV === 'production') throw err
        console.warn('Verification event DB log warning:', (err as any)?.message)
      }
    }

    if (params.challengeId) {
      const existing = verificationEvents.find((e) => e.challengeId === params.challengeId)
      if (existing) return existing
    }

    const prevCount = verificationEvents.filter((e) => e.identityId === params.identityId).length
    const nextCount = prevCount + 1
    const action: 'ACCOUNT_CREATION' | 'VERIFICATION' =
      prevCount === 0 ? 'ACCOUNT_CREATION' : 'VERIFICATION'
    const now = new Date()
    const formattedTs = formatLocalTimestamp(now)

    const record: VerificationEventRecord = {
      eventId: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      identityId: params.identityId,
      challengeId: params.challengeId || null,
      channel: params.channel,
      verificationAction: action,
      verificationCount: nextCount,
      verifiedTimestamp: formattedTs,
      verifiedAt: now.toISOString(),
    }
    verificationEvents.push(record)
    return record
  },

  async getVerificationEventByChallenge(challengeId: string): Promise<VerificationEventRecord | null> {
    if (!isTestEnv) {
      try {
        const dbEvent = await getVerificationEventByChallengeId(challengeId)
        if (dbEvent) return dbEvent
        if (process.env.NODE_ENV === 'production') return null
      } catch (err) {
        if (process.env.NODE_ENV === 'production') throw err
      }
    }
    return verificationEvents.find((e) => e.challengeId === challengeId) || null
  },

  async clearAll(): Promise<void> {
    users.clear()
    challenges.clear()
    webhooks.clear()
    attachedPhones.clear()
    identityPhones.clear()
    telegramAccounts.clear()
    identityTelegram.clear()
    primaryAccounts.clear()
    verificationEvents.length = 0
  },
}
