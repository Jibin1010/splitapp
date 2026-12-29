import { Pool } from 'pg'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { encryptPII, decryptPII, maskPII } from '@/lib/crypto/pii-crypto'
import {
  isPlaceholderDisplayName,
  formatNameFromEmail,
  resolveGoogleProfileName,
  pickBestDisplayName,
} from '@/lib/auth-validation'

if (!process.env.DATABASE_URL) {
  try {
    const envPath = path.resolve(process.cwd(), '.env.local')
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8')
      for (const line of content.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith('#')) continue
        const eqIdx = trimmed.indexOf('=')
        if (eqIdx !== -1) {
          const key = trimmed.slice(0, eqIdx).trim()
          const val = trimmed.slice(eqIdx + 1).trim()
          if (!process.env[key]) {
            process.env[key] = val
          }
        }
      }
    }
  } catch {
    // ignore
  }
}

let rawDbUrl =
  process.env.DATABASE_URL ||
  process.env.SUPABASE_POSTGRES_URL ||
  'postgresql://postgres@localhost:5432/postgres'

// Automatically normalize Supabase pooler port 6543 to direct session port 5432 to prevent pooler handshake timeouts
if (rawDbUrl.includes('pooler.supabase.com:6543')) {
  rawDbUrl = rawDbUrl.replace(':6543', ':5432')
}

const SUPABASE_DB_URL = rawDbUrl



const isLocalhost =
  SUPABASE_DB_URL.includes('localhost') || SUPABASE_DB_URL.includes('127.0.0.1')

const isTestEnv = process.env.NODE_ENV === 'test' && !process.env.TEST_WITH_LIVE_DB

// Initialize PostgreSQL connection pool with SSL for Supabase (disabled on localhost)
export const pool = new Pool({
  connectionString: SUPABASE_DB_URL,
  ssl: isLocalhost ? false : { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
})

// Cryptographic Password Hashing (PBKDF2-SHA256 with 100,000 iterations)
export function hashPassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha256').toString('hex')
  return { hash, salt }
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  const candidateHash = crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha256').toString('hex')
  return crypto.timingSafeEqual(Buffer.from(candidateHash, 'hex'), Buffer.from(hash, 'hex'))
}

// -----------------------------------------------------------------------------
// Native Supabase auth.users Identity & Session Engine
// One Person = One UUID = One Account (Supabase Sovereign Auth)
// -----------------------------------------------------------------------------
export async function upsertTelegramAuthUser(params: {
  phone: string
  name?: string
  telegramUserId?: number
  telegramUsername?: string
  currentUserId?: string
}) {
  const client = await pool.connect()
  try {
    const cleanPhone = params.phone.replace(/[^0-9+]/g, '')
    const res = await client.query(
      `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
      [
        cleanPhone,
        params.name || null,
        params.telegramUserId || null,
        params.telegramUsername || null,
        params.currentUserId || null,
      ]
    )
    const row = res.rows[0]
    return {
      userId: row.user_id as string,
      phone: row.phone as string,
      fullName: row.full_name as string,
      isNewUser: Boolean(row.is_new_user),
      isLinked: Boolean(row.is_linked),
    }
  } finally {
    client.release()
  }
}

export const TELEGRAM_NOT_LINKED_TITLE = 'Sign up with Google or Gmail first'
export const TELEGRAM_NOT_LINKED_BODY =
  "This Telegram account isn't linked to any SplitLedger profile yet. First sign up (or sign in) with Google or Gmail, verify Telegram inside your account, and then sign in anytime with Telegram."

export async function upsertGoogleAuthUser(params: {
  googleSub: string
  email: string
  name?: string
  avatarUrl?: string
  currentUserId?: string
  confirmMerge?: boolean
}) {
  const client = await pool.connect()
  try {
    const cleanEmail = params.email.toLowerCase().trim()
    const res = await client.query(
      `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5, $6);`,
      [
        params.googleSub,
        cleanEmail,
        params.name || null,
        params.avatarUrl || null,
        params.currentUserId || null,
        Boolean(params.confirmMerge),
      ]
    )
    const row = res.rows[0]
    return {
      userId: row.user_id as string,
      email: row.email as string,
      fullName: row.full_name as string,
      avatarUrl: row.avatar_url as string,
      isNewUser: Boolean(row.is_new_user),
      isLinked: Boolean(row.is_linked),
    }
  } finally {
    client.release()
  }
}

export async function upsertLocalAuthUser(params: {
  identityId: string
  email: string
  name?: string
}): Promise<string> {
  const client = await pool.connect()
  try {
    const cleanEmail = params.email.toLowerCase().trim()
    const displayName = pickBestDisplayName(params.name, formatNameFromEmail(cleanEmail)) || 'User'
    const hasRealName = !isPlaceholderDisplayName(displayName, cleanEmail)

    const byId = await client.query(`SELECT id FROM auth.users WHERE id = $1 LIMIT 1;`, [params.identityId])
    if (byId.rows.length > 0) {
      await client.query(
        `UPDATE auth.users
         SET raw_user_meta_data = CASE
               WHEN $2::boolean AND (
                 COALESCE(TRIM(raw_user_meta_data->>'name'), '') = ''
                 OR LOWER(TRIM(raw_user_meta_data->>'name')) IN ('user', 'you', 'guest', 'guest user')
                 OR TRIM(raw_user_meta_data->>'name') ~* '^User\\s+[0-9]{4}$'
                 OR TRIM(raw_user_meta_data->>'name') ~* '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$'
                 OR TRIM(raw_user_meta_data->>'name') ~* '^enc:v[0-9]+:'
               )
               THEN COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('name', $3::text)
               ELSE raw_user_meta_data
             END,
             last_sign_in_at = clock_timestamp(),
             updated_at = clock_timestamp()
         WHERE id = $1;`,
        [params.identityId, hasRealName, displayName]
      )
      await client.query(
        `INSERT INTO public.profiles (id, full_name, primary_email, updated_at)
         VALUES ($1, $2, $3, clock_timestamp())
         ON CONFLICT (id) DO UPDATE
         SET primary_email = COALESCE(public.profiles.primary_email, $3),
             full_name = CASE
               WHEN COALESCE(TRIM(public.profiles.full_name), '') = ''
                    OR LOWER(TRIM(public.profiles.full_name)) IN ('user', 'you', 'guest', 'guest user')
                    OR TRIM(public.profiles.full_name) ~* '^User\\s+[0-9]{4}$'
                    OR TRIM(public.profiles.full_name) ~* '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$'
                    OR TRIM(public.profiles.full_name) ~* '^enc:v[0-9]+:'
               THEN $2 ELSE public.profiles.full_name END,
             updated_at = clock_timestamp();`,
        [params.identityId, displayName, cleanEmail]
      )
      return params.identityId
    }

    const byEmail = await client.query(
      `SELECT id FROM auth.users WHERE LOWER(email) = $1 LIMIT 1;`,
      [cleanEmail]
    )
    if (byEmail.rows.length > 0) {
      const existingId = byEmail.rows[0].id as string
      await client.query(
        `UPDATE auth.users
         SET raw_user_meta_data = CASE
               WHEN $2::boolean AND (
                 COALESCE(TRIM(raw_user_meta_data->>'name'), '') = ''
                 OR LOWER(TRIM(raw_user_meta_data->>'name')) IN ('user', 'you', 'guest', 'guest user')
                 OR TRIM(raw_user_meta_data->>'name') ~* '^User\\s+[0-9]{4}$'
                 OR TRIM(raw_user_meta_data->>'name') ~* '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$'
                 OR TRIM(raw_user_meta_data->>'name') ~* '^enc:v[0-9]+:'
               )
               THEN COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('name', $3::text)
               ELSE raw_user_meta_data
             END,
             last_sign_in_at = clock_timestamp(),
             updated_at = clock_timestamp()
         WHERE id = $1;`,
        [existingId, hasRealName, displayName]
      )
      await client.query(
        `INSERT INTO public.profiles (id, full_name, primary_email, updated_at)
         VALUES ($1, $2, $3, clock_timestamp())
         ON CONFLICT (id) DO UPDATE
         SET primary_email = COALESCE(public.profiles.primary_email, $3),
             full_name = CASE
               WHEN COALESCE(TRIM(public.profiles.full_name), '') = ''
                    OR LOWER(TRIM(public.profiles.full_name)) IN ('user', 'you', 'guest', 'guest user')
                    OR TRIM(public.profiles.full_name) ~* '^User\\s+[0-9]{4}$'
                    OR TRIM(public.profiles.full_name) ~* '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$'
                    OR TRIM(public.profiles.full_name) ~* '^enc:v[0-9]+:'
               THEN $2 ELSE public.profiles.full_name END,
             updated_at = clock_timestamp();`,
        [existingId, displayName, cleanEmail]
      )
      return existingId
    }

    await client.query(
      `INSERT INTO auth.users (
         id, instance_id, aud, role, email, email_confirmed_at,
         raw_app_meta_data, raw_user_meta_data, created_at, updated_at, last_sign_in_at
       ) VALUES (
         $1::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         $2::text, clock_timestamp(),
         jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
         jsonb_build_object('name', $3::text, 'email', $2::text),
         clock_timestamp(), clock_timestamp(), clock_timestamp()
       )
       ON CONFLICT (id) DO NOTHING;`,
      [params.identityId, cleanEmail, displayName]
    )

    await client.query(
      `INSERT INTO public.profiles (id, full_name, primary_email, created_at, updated_at)
       VALUES ($1, $2, $3, clock_timestamp(), clock_timestamp())
       ON CONFLICT (id) DO NOTHING;`,
      [params.identityId, displayName, cleanEmail]
    )

    return params.identityId
  } finally {
    client.release()
  }
}

export async function mergeAuthUsers(primaryUserId: string, secondaryUserId: string) {
  const client = await pool.connect()
  try {
    const res = await client.query(
      `SELECT public.auth_merge_accounts($1, $2) as success;`,
      [primaryUserId, secondaryUserId]
    )
    return Boolean(res.rows[0]?.success)
  } finally {
    client.release()
  }
}

export async function getAuthUserProfile(userId: string) {
  const client = await pool.connect()
  try {
    const res = await client.query(
      `SELECT u.id, u.email, u.phone, u.raw_user_meta_data->>'name' AS meta_name,
              p.full_name, p.avatar_url, p.default_currency,
              p.primary_email, p.primary_phone,
              (
                EXISTS (SELECT 1 FROM auth.identities ai WHERE ai.user_id = u.id AND ai.provider = 'google')
                OR EXISTS (SELECT 1 FROM public.google_oauth_accounts goa WHERE goa.identity_id = u.id)
              ) AS has_google,
              ta.telegram_user_id,
              ta.telegram_username,
              (
                ta.telegram_user_id IS NOT NULL
                OR EXISTS (SELECT 1 FROM auth.identities ai WHERE ai.user_id = u.id AND ai.provider = 'telegram')
              ) AS has_telegram
       FROM auth.users u
       LEFT JOIN public.profiles p ON p.id = u.id
       LEFT JOIN public.telegram_accounts ta ON ta.identity_id = u.id
       WHERE u.id = $1;`,
      [userId]
    )
    if (res.rows.length === 0) return null
    const row = res.rows[0]
    const resolvedEmail = row.email || row.primary_email || ''
    return {
      id: row.id,
      email: resolvedEmail,
      phone: row.phone || row.primary_phone || null,
      hasGoogle: Boolean(row.has_google),
      hasTelegram: Boolean(row.has_telegram),
      telegramUserId: row.telegram_user_id ? Number(row.telegram_user_id) : null,
      telegramUsername: row.telegram_username || null,
      name:
        pickBestDisplayName(
          row.full_name,
          row.meta_name,
          formatNameFromEmail(resolvedEmail)
        ) || 'You',
      avatarUrl: row.avatar_url,
      defaultCurrency: row.default_currency || 'INR',
    }
  } finally {
    client.release()
  }
}

// -----------------------------------------------------------------------------
// 1. Google OAuth Cloud Authentication (5NF) with Auto-Linking
// -----------------------------------------------------------------------------
export async function authenticateGoogleUser(params: {
  googleSub: string
  email: string
  name?: string
  avatarUrl?: string
  rawProfile?: any
  currentIdentityId?: string
  confirmMerge?: boolean
}) {
  const client = await pool.connect()
  try {
    const cleanEmail = params.email.toLowerCase().trim()
    const resolvedName = resolveGoogleProfileName({
      name: params.name,
      givenName: params.rawProfile?.given_name,
      familyName: params.rawProfile?.family_name,
      email: cleanEmail,
    })
    const encEmail = encryptPII(cleanEmail)
    const encName = encryptPII(resolvedName)
    // Sanitize rawProfile so no open email or name fields are leaked into JSONB
    const sanitizedProfile = params.rawProfile
      ? (() => {
          const { given_name: _g, family_name: _f, ...rest } = params.rawProfile
          return {
            ...rest,
            email: encEmail,
            name: encName,
          }
        })()
      : {}

    const res = await client.query(
      `SELECT * FROM public.cloud_authenticate_google($1, $2, $3, $4, $5, $6, $7);`,
      [
        params.googleSub,
        encEmail,
        encName,
        params.avatarUrl || null,
        JSON.stringify(sanitizedProfile),
        params.currentIdentityId || null,
        Boolean(params.confirmMerge),
      ]
    )

    const row = res.rows[0]
    return {
      identityId: row.identity_id,
      displayName: decryptPII(row.display_name),
      email: decryptPII(row.email),
      avatarUrl: row.avatar_url,
      isNewUser: row.is_new_user,
      isLinked: row.is_linked,
    }
  } finally {
    client.release()
  }
}

// -----------------------------------------------------------------------------
// 1b. Phone & Google Identity Attachment & Anti-Collision Engine (5NF + auth.users)
// -----------------------------------------------------------------------------
export async function checkPhoneAttachmentStatus(params: {
  phone: string
  currentIdentityId?: string
}): Promise<{
  allowed: boolean
  code?: string
  errorTitle?: string
  error?: string
  isAttached: boolean
  isBoundToPrimaryAccount?: boolean
  primaryEmail?: string
  primaryProvider?: 'google' | 'email'
  attachedIdentityId?: string
  attachedTelegramUserId?: number | null
  existingUserPhone?: string
}> {
  const cleanPhone = params.phone.replace(/[^0-9+]/g, '')
  const encPhone = encryptPII(cleanPhone)
  const client = await pool.connect()
  try {
    // 1. If user is logged in, check if their current account already has a different phone attached (in 5NF or auth.users/profiles)
    if (params.currentIdentityId) {
      const userPhoneRes = await client.query(
        `SELECT e164_phone FROM public.phone_whatsapp_identities WHERE identity_id = $1 LIMIT 1;`,
        [params.currentIdentityId]
      )
      let existing = userPhoneRes.rows.length > 0 ? decryptPII(userPhoneRes.rows[0].e164_phone) : ''
      if (!existing) {
        const nativeRes = await client.query(
          `SELECT COALESCE(NULLIF(TRIM(u.phone), ''), NULLIF(TRIM(p.primary_phone), '')) AS existing_phone
           FROM auth.users u
           LEFT JOIN public.profiles p ON p.id = u.id
           WHERE u.id = $1
           LIMIT 1;`,
          [params.currentIdentityId]
        )
        existing = nativeRes.rows[0]?.existing_phone || ''
      }
      if (existing && existing !== cleanPhone) {
        return {
          allowed: false,
          code: 'ACCOUNT_ALREADY_HAS_PHONE',
          isAttached: true,
          existingUserPhone: existing,
          error: `Your account already has phone number ${existing} attached. You must remove it in Profile Settings before connecting a different number.`,
        }
      }
    }

    // 2. Check if the candidate phone number is already attached to any identity (5NF OR native auth.users)
    const phoneRes = await client.query(
      `SELECT 
         p.identity_id,
         p.e164_phone,
         lc.email AS local_email,
         g.email AS google_email,
         u.email AS auth_email,
         prof.primary_email AS profile_email,
         ta.telegram_user_id,
         EXISTS (SELECT 1 FROM auth.identities ai WHERE ai.user_id = p.identity_id AND ai.provider = 'google') AS has_auth_google
       FROM public.phone_whatsapp_identities p
       JOIN public.app_identities i ON i.id = p.identity_id
       LEFT JOIN public.local_credentials lc ON lc.identity_id = i.id
       LEFT JOIN public.google_oauth_accounts g ON g.identity_id = i.id
       LEFT JOIN auth.users u ON u.id = i.id
       LEFT JOIN public.profiles prof ON prof.id = i.id
       LEFT JOIN public.telegram_accounts ta ON ta.identity_id = i.id
       WHERE p.e164_phone = $1 OR p.e164_phone = $2
       LIMIT 1;`,
      [encPhone, cleanPhone]
    )

    let ownerIdentityId: string | null = null
    let rawGoogleEmail = ''
    let rawLocalEmail = ''
    let authEmail = ''
    let hasAuthGoogle = false
    let attachedTelegramUserId: number | null = null

    if (phoneRes.rows.length > 0) {
      const row = phoneRes.rows[0]
      ownerIdentityId = row.identity_id
      rawGoogleEmail = row.google_email ? decryptPII(row.google_email) : ''
      rawLocalEmail = row.local_email ? decryptPII(row.local_email) : ''
      authEmail = row.auth_email || row.profile_email || ''
      hasAuthGoogle = Boolean(row.has_auth_google)
      attachedTelegramUserId = row.telegram_user_id ? Number(row.telegram_user_id) : null
    } else {
      const nativeOwnerRes = await client.query(
        `SELECT 
           u.id AS identity_id,
           u.email AS auth_email,
           prof.primary_email AS profile_email,
           lc.email AS local_email,
           g.email AS google_email,
           ta.telegram_user_id,
           EXISTS (SELECT 1 FROM auth.identities ai WHERE ai.user_id = u.id AND ai.provider = 'google') AS has_auth_google
         FROM auth.users u
         LEFT JOIN public.profiles prof ON prof.id = u.id
         LEFT JOIN public.local_credentials lc ON lc.identity_id = u.id
         LEFT JOIN public.google_oauth_accounts g ON g.identity_id = u.id
         LEFT JOIN public.telegram_accounts ta ON ta.identity_id = u.id
         WHERE u.phone = $1 OR prof.primary_phone = $1
         LIMIT 1;`,
        [cleanPhone]
      )
      if (nativeOwnerRes.rows.length > 0) {
        const row = nativeOwnerRes.rows[0]
        ownerIdentityId = row.identity_id
        rawGoogleEmail = row.google_email ? decryptPII(row.google_email) : ''
        rawLocalEmail = row.local_email ? decryptPII(row.local_email) : ''
        authEmail = row.auth_email || row.profile_email || ''
        hasAuthGoogle = Boolean(row.has_auth_google)
        attachedTelegramUserId = row.telegram_user_id ? Number(row.telegram_user_id) : null
      }
    }

    if (ownerIdentityId) {
      const resolvedPrimaryEmail = rawGoogleEmail || authEmail || rawLocalEmail
      const isGoogleBound = Boolean(rawGoogleEmail || hasAuthGoogle || authEmail)

      // Case A: User is logged in, and this phone/Telegram is already linked to a different account
      // Rule 6: Never allow one Telegram identity to belong to two users or silently transfer it.
      if (params.currentIdentityId && ownerIdentityId !== params.currentIdentityId) {
        const hasOtherPrimaryCred = Boolean(rawGoogleEmail || rawLocalEmail || authEmail || hasAuthGoogle)
        if (hasOtherPrimaryCred) {
          const maskedHint = resolvedPrimaryEmail ? ` (${maskPII('email', resolvedPrimaryEmail)})` : ''
          return {
            allowed: false,
            code: 'PHONE_ALREADY_CONNECTED_TO_GOOGLE',
            isAttached: true,
            isBoundToPrimaryAccount: true,
            attachedIdentityId: ownerIdentityId,
            attachedTelegramUserId,
            primaryProvider: isGoogleBound ? 'google' : 'email',
            error: `This phone number (${cleanPhone}) is already attached to another ${isGoogleBound ? 'Google account' : 'account'}${maskedHint}. One phone number cannot be connected to two Google accounts — remove it from that account's Profile Settings first.`,
          }
        }
        return {
          allowed: false,
          code: 'TELEGRAM_ALREADY_LINKED',
          isAttached: true,
          attachedIdentityId: ownerIdentityId,
          attachedTelegramUserId,
          error:
            'This Telegram/phone number is already linked to another SplitLedger user. One Telegram identity cannot belong to two users.',
        }
      }

      // Case B: Returning user signing in via Telegram (already linked in SplitLedger) -> ALLOWED
      if (!params.currentIdentityId) {
        return {
          allowed: true,
          isAttached: true,
          attachedIdentityId: ownerIdentityId,
          attachedTelegramUserId,
          isBoundToPrimaryAccount: Boolean(resolvedPrimaryEmail || hasAuthGoogle),
          primaryEmail: resolvedPrimaryEmail || undefined,
          primaryProvider: isGoogleBound ? 'google' : rawLocalEmail ? 'email' : undefined,
        }
      }

      return {
        allowed: true,
        isAttached: true,
        attachedIdentityId: ownerIdentityId,
        attachedTelegramUserId,
      }
    }

    // Rule 4 & 5: Unauthenticated Telegram login with NO linked SplitLedger identity -> STRICTLY BLOCK!
    // Never auto-register through Telegram without Google account creation first.
    if (!params.currentIdentityId) {
      return {
        allowed: false,
        code: 'TELEGRAM_NOT_LINKED',
        errorTitle: TELEGRAM_NOT_LINKED_TITLE,
        isAttached: false,
        error: TELEGRAM_NOT_LINKED_BODY,
      }
    }

    return { allowed: true, isAttached: false }
  } finally {
    client.release()
  }
}

/**
 * Checks strict 1-Google <-> 1-Phone exclusivity before linking or merging a Google account.
 * Rejects if:
 *  1) currentIdentityId already has a different Google account attached (1 phone cannot connect to 2 Google accounts).
 *  2) The candidate Google account (googleSub / email) already belongs to another identity that has a phone number attached.
 *  3) The candidate Google account already exists as a separate empty account and confirmMerge !== true.
 */
export async function checkGoogleAttachmentStatus(params: {
  googleSub: string
  email: string
  currentIdentityId?: string
  linkMode?: boolean
  confirmMerge?: boolean
}): Promise<{
  allowed: boolean
  code?: 'ACCOUNT_ALREADY_HAS_GOOGLE' | 'GOOGLE_ALREADY_HAS_PHONE' | 'DUPLICATE_GOOGLE_ACCOUNT'
  error?: string
  existingOwnerId?: string
  duplicateEmail?: string
  bypassMergeOnLoginSwitch?: boolean
}> {
  const cleanEmail = params.email.toLowerCase().trim()
  const encEmail = encryptPII(cleanEmail)
  const client = await pool.connect()

  try {
    let currentPhone = ''
    let existingGoogleSub: string | null = null
    if (params.currentIdentityId) {
      const curRes = await client.query(
        `SELECT 
           COALESCE(g.google_sub, ai.provider_id) AS existing_google_sub,
           COALESCE(NULLIF(TRIM(g.email), ''), NULLIF(TRIM(u.email), ''), NULLIF(TRIM(prof.primary_email), '')) AS existing_email,
           pwi.e164_phone AS enc_phone,
           COALESCE(NULLIF(TRIM(u.phone), ''), NULLIF(TRIM(prof.primary_phone), '')) AS native_phone
         FROM (SELECT $1::uuid AS id) req
         LEFT JOIN public.google_oauth_accounts g ON g.identity_id = req.id
         LEFT JOIN auth.identities ai ON ai.user_id = req.id AND ai.provider = 'google'
         LEFT JOIN auth.users u ON u.id = req.id
         LEFT JOIN public.profiles prof ON prof.id = req.id
         LEFT JOIN public.phone_whatsapp_identities pwi ON pwi.identity_id = req.id
         LIMIT 1;`,
        [params.currentIdentityId]
      )
      const row = curRes.rows[0]
      if (row) {
        currentPhone = (row.enc_phone ? decryptPII(row.enc_phone) : '') || row.native_phone || ''
        existingGoogleSub = row.existing_google_sub || null
        const existingEmailRaw: string = row.existing_email ? decryptPII(row.existing_email) : ''

        if (existingGoogleSub && existingGoogleSub !== params.googleSub) {
          if (params.linkMode || Boolean(currentPhone)) {
            const emailHint = existingEmailRaw ? ` (${maskPII('email', existingEmailRaw)})` : ''
            return {
              allowed: false,
              code: 'ACCOUNT_ALREADY_HAS_GOOGLE',
              error: `This ${currentPhone ? `phone number (${currentPhone})` : 'account'} is already connected to another Google account${emailHint}. One phone number cannot be connected to two Google accounts.`,
            }
          }
          // Signed-in user has no phone yet and clicked Google sign-in on /login with a different Google account -> switch cleanly without merging
          return { allowed: true, bypassMergeOnLoginSwitch: true }
        }
      }
    }

    // Check if target Google account (by googleSub or email) already exists on a DIFFERENT identity
    if (params.currentIdentityId && (params.linkMode || Boolean(currentPhone))) {
      const targetRes = await client.query(
        `SELECT 
           candidate.identity_id,
           pwi.e164_phone AS enc_phone,
           COALESCE(NULLIF(TRIM(u.phone), ''), NULLIF(TRIM(prof.primary_phone), '')) AS native_phone
         FROM (
           SELECT g.identity_id FROM public.google_oauth_accounts g WHERE g.google_sub = $1 OR g.email = $2
           UNION
           SELECT ai.user_id AS identity_id FROM auth.identities ai WHERE ai.provider = 'google' AND ai.provider_id = $1
           UNION
           SELECT u.id AS identity_id FROM auth.users u WHERE LOWER(u.email) = $3
           UNION
           SELECT lc.identity_id FROM public.local_credentials lc WHERE lc.email = $2 OR LOWER(lc.email) = $3
         ) candidate
         LEFT JOIN public.phone_whatsapp_identities pwi ON pwi.identity_id = candidate.identity_id
         LEFT JOIN auth.users u ON u.id = candidate.identity_id
         LEFT JOIN public.profiles prof ON prof.id = candidate.identity_id
         WHERE candidate.identity_id IS NOT NULL
           AND candidate.identity_id <> $4::uuid
         LIMIT 1;`,
        [params.googleSub, encEmail, cleanEmail, params.currentIdentityId]
      )

      if (targetRes.rows.length > 0) {
        const other = targetRes.rows[0]
        const otherPhone = (other.enc_phone ? decryptPII(other.enc_phone) : '') || other.native_phone || ''
        if (otherPhone && otherPhone !== currentPhone) {
          return {
            allowed: false,
            code: 'GOOGLE_ALREADY_HAS_PHONE',
            existingOwnerId: other.identity_id,
            error: `This Google account (${cleanEmail}) is already connected to another phone number (${maskPII('phone', otherPhone)}). Remove that phone number in Profile Settings first, or sign in with that Google account directly.`,
          }
        }
        if (!params.confirmMerge) {
          return {
            allowed: false,
            code: 'DUPLICATE_GOOGLE_ACCOUNT',
            existingOwnerId: other.identity_id,
            duplicateEmail: cleanEmail,
            error: `A separate SplitLedger account already exists for ${cleanEmail} without Telegram linked. Confirm safe merge to combine it into your current SplitLedger account.`,
          }
        }
      }
    }

    return { allowed: true }
  } finally {
    client.release()
  }
}

export async function unlinkPhoneIdentity(identityId: string) {
  const client = await pool.connect()
  try {
    const res = await client.query(
      `DELETE FROM public.phone_whatsapp_identities 
       WHERE identity_id = $1 
       RETURNING e164_phone;`,
      [identityId]
    )

    await client.query(
      `DELETE FROM public.telegram_accounts WHERE identity_id = $1;`,
      [identityId]
    ).catch(() => {})

    await client.query(
      `DELETE FROM public.identity_auth_methods 
       WHERE identity_id = $1 AND provider_code IN ('whatsapp_phone', 'telegram');`,
      [identityId]
    )

    // Keep native auth.users, auth.identities, and public.profiles in sync when unlinking phone/Telegram
    await client.query(
      `DELETE FROM auth.identities WHERE user_id = $1 AND provider IN ('phone', 'telegram');`,
      [identityId]
    ).catch(() => {})

    await client.query(
      `UPDATE auth.users 
       SET phone = NULL, phone_confirmed_at = NULL, updated_at = clock_timestamp()
       WHERE id = $1;`,
      [identityId]
    ).catch(() => {})

    await client.query(
      `UPDATE public.profiles 
       SET primary_phone = NULL, updated_at = clock_timestamp()
       WHERE id = $1;`,
      [identityId]
    ).catch(() => {})

    const unlinkedPhone = decryptPII(res.rows[0]?.e164_phone) || null
    return {
      success: true,
      unlinkedPhone,
    }
  } finally {
    client.release()
  }
}

export async function linkPhoneIdentity(params: {
  phone: string
  targetIdentityId?: string
  telegramUserId?: number
  telegramUsername?: string
}) {
  const check = await checkPhoneAttachmentStatus({
    phone: params.phone,
    currentIdentityId: params.targetIdentityId,
  })

  if (!check.allowed) {
    throw new Error(check.error || 'Phone attachment check failed')
  }

  const cleanPhone = params.phone.trim()
  const encPhone = encryptPII(cleanPhone)
  const client = await pool.connect()
  try {
    const res = await client.query(
      `SELECT * FROM public.cloud_link_phone_identity($1, $2, $3, $4);`,
      [
        encPhone,
        params.targetIdentityId || null,
        params.telegramUserId || null,
        params.telegramUsername || null,
      ]
    )
    const row = res.rows[0]
    return {
      identityId: row?.identity_id,
      phoneNumber: decryptPII(row?.phone_number) || cleanPhone,
      isLinked: row?.is_linked,
      isMerged: row?.is_merged,
    }
  } finally {
    client.release()
  }
}

// -----------------------------------------------------------------------------
// 1c. Get 5NF Unified Identity (Safe Profile - No Hashes or Secrets Exposed)
// -----------------------------------------------------------------------------
export async function getUnifiedIdentity(identityId: string) {
  const client = await pool.connect()
  try {
    const res = await client.query(
      `SELECT public.cloud_get_unified_identity($1) AS unified;`,
      [identityId]
    )
    const unified = res.rows[0]?.unified || null
    if (unified) {
      if (unified.profile?.displayName) {
        unified.profile.displayName = decryptPII(unified.profile.displayName)
      }
      if (unified.credentials?.email) {
        unified.credentials.email = decryptPII(unified.credentials.email)
      }
      if (unified.google?.email) {
        unified.google.email = decryptPII(unified.google.email)
      }
      if (unified.phone?.e164Phone) {
        unified.phone.e164Phone = decryptPII(unified.phone.e164Phone)
      }
    }
    return unified
  } finally {
    client.release()
  }
}

export async function syncUnifiedDisplayName(identityId: string, displayName: string, force = false) {
  const cleanName = displayName?.trim().slice(0, 80)
  if (!cleanName || !identityId || isPlaceholderDisplayName(cleanName)) return
  const client = await pool.connect()
  try {
    // 1. Update public.profiles
    await client.query(
      `UPDATE public.profiles
       SET full_name = CASE
         WHEN $3 = true
              OR COALESCE(TRIM(full_name), '') = ''
              OR LOWER(TRIM(full_name)) IN ('user', 'you', 'guest', 'guest user')
              OR TRIM(full_name) ~* '^User\\s+[0-9]{4}$'
              OR TRIM(full_name) ~* '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$'
              OR TRIM(full_name) ~* '^enc:v[0-9]+:'
         THEN $2 ELSE full_name END,
         updated_at = clock_timestamp()
       WHERE id = $1;`,
      [identityId, cleanName, force]
    )

    // 1b. Keep auth.users raw_user_meta_data.name synced when forced
    if (force) {
      await client.query(
        `UPDATE auth.users
         SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('name', $2::text),
             updated_at = clock_timestamp()
         WHERE id = $1;`,
        [identityId, cleanName]
      ).catch(() => {})
    }

    // 2. Check existing identity_profiles name before deciding whether to overwrite (or insert if 5NF identity exists)
    const profRes = await client.query(
      `SELECT display_name FROM public.identity_profiles WHERE identity_id = $1 LIMIT 1;`,
      [identityId]
    )
    if (profRes.rows.length > 0) {
      const currentDecrypted = decryptPII(profRes.rows[0].display_name) || ''
      const isGeneric = isPlaceholderDisplayName(currentDecrypted)
      if (force || isGeneric) {
        const encName = encryptPII(cleanName)
        await client.query(
          `UPDATE public.identity_profiles SET display_name = $2, updated_at = clock_timestamp() WHERE identity_id = $1;`,
          [identityId, encName]
        )
      }
    } else {
      const hasIdentity = await client.query(
        `SELECT 1 FROM public.app_identities WHERE id = $1 LIMIT 1;`,
        [identityId]
      )
      if (hasIdentity.rows.length > 0) {
        const encName = encryptPII(cleanName)
        await client.query(
          `INSERT INTO public.identity_profiles (identity_id, display_name)
           VALUES ($1, $2)
           ON CONFLICT (identity_id) DO NOTHING;`,
          [identityId, encName]
        )
      }
    }
  } finally {
    client.release()
  }
}

// -----------------------------------------------------------------------------
// 2. Local Registration (Username/Password) in 5NF
// -----------------------------------------------------------------------------
export async function registerLocalUser(params: {
  username: string
  email: string
  password: string
  displayName?: string
  targetIdentityId?: string
}) {
  const client = await pool.connect()
  try {
    const { hash, salt } = hashPassword(params.password)
    const cleanEmail = params.email.toLowerCase().trim()
    const encEmail = encryptPII(cleanEmail)
    const resolvedDisplayName =
      pickBestDisplayName(params.displayName, formatNameFromEmail(cleanEmail)) || params.username
    const encDisplayName = encryptPII(resolvedDisplayName)
    const res = await client.query(
      `SELECT * FROM public.cloud_register_local($1, $2, $3, $4, $5, $6);`,
      [
        params.username.toLowerCase().trim(),
        encEmail,
        encDisplayName,
        hash,
        salt,
        params.targetIdentityId || null,
      ]
    )

    const row = res.rows[0]
    return {
      identityId: row?.identity_id,
      username: row?.username,
      email: decryptPII(row?.email),
      displayName: decryptPII(row?.display_name),
      isNewUser: row?.is_new_user,
      isLinked: row?.is_linked,
    }
  } finally {
    client.release()
  }
}

// -----------------------------------------------------------------------------
// 3. Local Login (Username or Email) in 5NF
// -----------------------------------------------------------------------------
export async function loginLocalUser(identifier: string, candidatePass: string) {
  const client = await pool.connect()
  try {
    const cleanId = identifier.toLowerCase().trim()
    const encCleanId = encryptPII(cleanId)
    const res = await client.query(
      `SELECT 
        c.identity_id,
        c.username,
        c.email,
        c.password_hash,
        c.password_salt,
        c.failed_login_attempts,
        c.locked_until,
        p.display_name,
        p.avatar_url
       FROM public.local_credentials c
       JOIN public.identity_profiles p ON p.identity_id = c.identity_id
       WHERE c.username = $1 OR c.email = $1 OR c.email = $2;`,
      [cleanId, encCleanId]
    )

    if (res.rows.length === 0) {
      return { success: false, error: 'User not found' }
    }

    const row = res.rows[0]

    // Check account lockout
    if (row.locked_until && new Date(row.locked_until) > new Date()) {
      return { success: false, error: 'Account is temporarily locked. Please try again later.' }
    }

    const isValid = verifyPassword(candidatePass, row.password_hash, row.password_salt)
    if (!isValid) {
      const attempts = row.failed_login_attempts + 1
      const lockUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null
      await client.query(
        `UPDATE public.local_credentials 
         SET failed_login_attempts = $1, locked_until = $2 
         WHERE identity_id = $3`,
        [attempts, lockUntil, row.identity_id]
      )

      await client.query(
        `INSERT INTO public.cloud_audit_events (identity_id, event_type, metadata)
         VALUES ($1, 'LOGIN_FAILED_BAD_PASSWORD', $2)`,
        [row.identity_id, JSON.stringify({ attempts })]
      )

      return { success: false, error: 'Incorrect password' }
    }

    // Reset failed attempts on success
    await client.query(
      `UPDATE public.local_credentials 
       SET failed_login_attempts = 0, locked_until = NULL, updated_at = clock_timestamp() 
       WHERE identity_id = $1`,
      [row.identity_id]
    )

    await client.query(
      `INSERT INTO public.cloud_audit_events (identity_id, event_type, metadata)
       VALUES ($1, 'LOGIN_SUCCESS_LOCAL', '{}'::jsonb)`,
      [row.identity_id]
    )

    return {
      success: true,
      identity: {
        id: row.identity_id,
        username: row.username,
        email: decryptPII(row.email),
        displayName: decryptPII(row.display_name),
        avatarUrl: row.avatar_url,
      },
    }
  } finally {
    client.release()
  }
}

export async function findExistingAccountByEmail(email: string): Promise<{
  exists: boolean
  identityId?: string
  hasLocalCredentials?: boolean
  hasGoogle?: boolean
}> {
  const cleanEmail = email.toLowerCase().trim()
  const encEmail = encryptPII(cleanEmail)
  const client = await pool.connect()
  try {
    const res = await client.query(
      `SELECT
         COALESCE(lc.identity_id, goa.identity_id, u.id, pr.id) AS identity_id,
         (lc.identity_id IS NOT NULL) AS has_local,
         (
           goa.identity_id IS NOT NULL
           OR EXISTS (
             SELECT 1 FROM auth.identities ai
             WHERE ai.user_id = COALESCE(lc.identity_id, goa.identity_id, u.id, pr.id)
               AND ai.provider = 'google'
           )
         ) AS has_google
       FROM (SELECT $1::text AS clean_email, $2::text AS enc_email) q
       LEFT JOIN public.local_credentials lc
         ON lc.email = q.enc_email OR LOWER(lc.email) = q.clean_email
       LEFT JOIN public.google_oauth_accounts goa
         ON goa.email = q.enc_email OR LOWER(goa.email) = q.clean_email
       LEFT JOIN auth.users u
         ON LOWER(u.email) = q.clean_email
       LEFT JOIN public.profiles pr
         ON LOWER(pr.primary_email) = q.clean_email
       WHERE COALESCE(lc.identity_id, goa.identity_id, u.id, pr.id) IS NOT NULL
       LIMIT 1;`,
      [cleanEmail, encEmail]
    )
    if (res.rows.length === 0) {
      return { exists: false }
    }
    const row = res.rows[0]
    return {
      exists: true,
      identityId: row.identity_id,
      hasLocalCredentials: Boolean(row.has_local),
      hasGoogle: Boolean(row.has_google),
    }
  } finally {
    client.release()
  }
}

// -----------------------------------------------------------------------------
// 4. Cloud Authoritative Sessions (5NF)
// -----------------------------------------------------------------------------
export async function createCloudSession(identityId: string, clientIp?: string, userAgent?: string) {
  const client = await pool.connect()
  try {
    const rawToken = crypto.randomBytes(32).toString('hex')
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex')
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) // 30 days

    await client.query(
      `INSERT INTO public.auth_sessions (identity_id, session_token_hash, client_ip, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [identityId, tokenHash, clientIp || null, userAgent || null, expiresAt]
    )

    return { sessionToken: rawToken, expiresAt: expiresAt.toISOString() }
  } finally {
    client.release()
  }
}

export async function verifyCloudSession(rawToken: string) {
  const client = await pool.connect()
  try {
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex')
    const res = await client.query(
      `SELECT 
        s.id AS session_id,
        s.expires_at,
        i.id AS identity_id,
        i.is_active,
        p.display_name,
        up.full_name AS profile_full_name,
        u.raw_user_meta_data->>'name' AS meta_name,
        COALESCE(p.avatar_url, up.avatar_url) AS avatar_url,
        c.username,
        c.email AS local_email,
        g.email AS google_email,
        up.primary_email AS profile_email,
        u.email AS auth_email
       FROM public.auth_sessions s
       JOIN public.app_identities i ON i.id = s.identity_id
       LEFT JOIN public.identity_profiles p ON p.identity_id = i.id
       LEFT JOIN public.profiles up ON up.id = i.id
       LEFT JOIN auth.users u ON u.id = i.id
       LEFT JOIN public.local_credentials c ON c.identity_id = i.id
       LEFT JOIN public.google_oauth_accounts g ON g.identity_id = i.id
       WHERE s.session_token_hash = $1 
         AND s.revoked_at IS NULL 
         AND s.expires_at > clock_timestamp()
         AND i.is_active = true`,
      [tokenHash]
    )

    if (res.rows.length === 0) {
      return null
    }

    const row = res.rows[0]
    const decryptedIdName = decryptPII(row.display_name)
    const resolvedEmail =
      decryptPII(row.local_email || row.google_email) || row.profile_email || row.auth_email || ''
    const resolvedName =
      pickBestDisplayName(
        decryptedIdName,
        row.profile_full_name,
        row.meta_name,
        formatNameFromEmail(resolvedEmail)
      ) || 'User'

    return {
      sessionId: row.session_id,
      identityId: row.identity_id,
      displayName: resolvedName,
      avatarUrl: row.avatar_url,
      username: row.username,
      email: resolvedEmail,
    }
  } finally {
    client.release()
  }
}

export async function revokeCloudSession(rawToken: string) {
  const client = await pool.connect()
  try {
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex')
    await client.query(
      `UPDATE public.auth_sessions 
       SET revoked_at = clock_timestamp() 
       WHERE session_token_hash = $1`,
      [tokenHash]
    )
    return true
  } finally {
    client.release()
  }
}

// -----------------------------------------------------------------------------
// 5. Phone & Telegram / WhatsApp Verification Comparison Engine (5NF Audit)
// -----------------------------------------------------------------------------
// 6. Zero-Trust Inbound Phone Verification & Comparison Engine
// -----------------------------------------------------------------------------
export async function validateSessionAndCreatePhoneChallenge(params: {
  rawSessionToken: string | null
  challengeId: string
  tokenHash: string
  claimedPhone: string
  claimedE164: string
  channel: 'whatsapp' | 'telegram' | 'sms'
  expiresAt: Date
  clientIp?: string
  userAgent?: string
}): Promise<
  | { ok: true; identityId: string; challengeId: string; createdAt: Date }
  | {
      ok: false
      reason: 'INVALID_SESSION' | 'ACCOUNT_ALREADY_HAS_PHONE' | 'PHONE_ALREADY_CONNECTED_TO_GOOGLE' | 'TELEGRAM_ALREADY_LINKED'
      error: string
      existingUserPhone?: string
    }
> {
  const cleanPhone = params.claimedE164.replace(/[^0-9+]/g, '')
  const encClaimedE164 = encryptPII(cleanPhone)
  const encClaimedPhone = encryptPII(params.claimedPhone)
  const sessionTokenHash = params.rawSessionToken
    ? crypto.createHash('sha256').update(params.rawSessionToken).digest('hex')
    : null

  // Single atomic Supabase query: validates session, checks phone ownership/conflicts,
  // cancels stale pending challenges for the phone, and inserts the new challenge ONLY if valid.
  const res = await pool.query(
    `WITH valid_session AS (
      SELECT s.identity_id
      FROM public.auth_sessions s
      JOIN public.app_identities i ON i.id = s.identity_id
      WHERE $1::text IS NOT NULL
        AND s.session_token_hash = $1
        AND s.revoked_at IS NULL
        AND s.expires_at > clock_timestamp()
        AND i.is_active = true
      LIMIT 1
    ),
    caller_phone AS (
      SELECT COALESCE(
        (SELECT pwi.e164_phone FROM public.phone_whatsapp_identities pwi, valid_session vs WHERE pwi.identity_id = vs.identity_id LIMIT 1),
        (SELECT NULLIF(TRIM(u.phone), '') FROM auth.users u, valid_session vs WHERE u.id = vs.identity_id LIMIT 1),
        (SELECT NULLIF(TRIM(prof.primary_phone), '') FROM public.profiles prof, valid_session vs WHERE prof.id = vs.identity_id LIMIT 1)
      ) AS existing_phone
    ),
    owner AS (
      SELECT * FROM (
        SELECT
          p.identity_id,
          lc.email AS local_email,
          g.email AS google_email,
          u.email AS auth_email,
          prof.primary_email AS profile_email,
          EXISTS (SELECT 1 FROM auth.identities ai WHERE ai.user_id = p.identity_id AND ai.provider = 'google') AS has_auth_google
        FROM public.phone_whatsapp_identities p
        JOIN public.app_identities i ON i.id = p.identity_id
        LEFT JOIN public.local_credentials lc ON lc.identity_id = i.id
        LEFT JOIN public.google_oauth_accounts g ON g.identity_id = i.id
        LEFT JOIN auth.users u ON u.id = i.id
        LEFT JOIN public.profiles prof ON prof.id = i.id
        WHERE p.e164_phone = $2 OR p.e164_phone = $3
        UNION ALL
        SELECT
          u.id AS identity_id,
          lc.email AS local_email,
          g.email AS google_email,
          u.email AS auth_email,
          prof.primary_email AS profile_email,
          EXISTS (SELECT 1 FROM auth.identities ai WHERE ai.user_id = u.id AND ai.provider = 'google') AS has_auth_google
        FROM auth.users u
        LEFT JOIN public.profiles prof ON prof.id = u.id
        LEFT JOIN public.local_credentials lc ON lc.identity_id = u.id
        LEFT JOIN public.google_oauth_accounts g ON g.identity_id = u.id
        WHERE u.phone = $3 OR prof.primary_phone = $3
      ) combined
      LIMIT 1
    ),
    gate AS (
      SELECT
        (SELECT identity_id FROM valid_session) AS session_identity_id,
        (SELECT existing_phone FROM caller_phone) AS caller_existing_phone,
        (SELECT identity_id FROM owner) AS owner_identity_id,
        (SELECT local_email FROM owner) AS owner_local_email,
        (SELECT google_email FROM owner) AS owner_google_email,
        (SELECT auth_email FROM owner) AS owner_auth_email,
        (SELECT profile_email FROM owner) AS owner_profile_email,
        COALESCE((SELECT has_auth_google FROM owner), false) AS owner_has_auth_google,
        (
          EXISTS (SELECT 1 FROM valid_session)
          AND NOT (
            (SELECT existing_phone FROM caller_phone) IS NOT NULL
            AND (SELECT existing_phone FROM caller_phone) NOT IN ($2, $3)
          )
          AND NOT (
            (SELECT identity_id FROM owner) IS NOT NULL
            AND (SELECT identity_id FROM owner) <> (SELECT identity_id FROM valid_session)
          )
        ) AS can_create
    ),
    cancelled AS (
      UPDATE public.phone_verification_challenges
      SET verification_status = 'CANCELLED'
      WHERE (claimed_phone_e164 = $2 OR claimed_phone_e164 = $3)
        AND verification_status = 'PENDING'
        AND (SELECT can_create FROM gate) = true
    ),
    inserted AS (
      INSERT INTO public.phone_verification_challenges (
        challenge_id, token_hash, claimed_phone_number, claimed_phone_e164,
        channel, expires_at, ip_address, user_agent, identity_id
      )
      SELECT
        $5, $6, $4, $2,
        $7, $8, $9, $10, g.session_identity_id
      FROM gate g
      WHERE g.can_create = true
      RETURNING challenge_id, identity_id, created_at
    )
    SELECT
      g.*,
      ins.challenge_id AS created_challenge_id,
      ins.created_at AS created_at
    FROM gate g
    LEFT JOIN inserted ins ON true;`,
    [
      sessionTokenHash,
      encClaimedE164,
      cleanPhone,
      encClaimedPhone,
      params.challengeId,
      params.tokenHash,
      params.channel,
      params.expiresAt,
      params.clientIp || null,
      params.userAgent || null,
    ]
  )

  const row = res.rows[0]
  if (!row?.session_identity_id) {
    return {
      ok: false,
      reason: 'INVALID_SESSION',
      error: 'Please sign in with Google first before verifying WhatsApp.',
    }
  }

  if (row.caller_existing_phone && row.caller_existing_phone !== encClaimedE164 && row.caller_existing_phone !== cleanPhone) {
    const existing = decryptPII(row.caller_existing_phone) || row.caller_existing_phone
    return {
      ok: false,
      reason: 'ACCOUNT_ALREADY_HAS_PHONE',
      existingUserPhone: existing,
      error: `Your account already has phone number ${existing} attached. You must remove it in Profile Settings before connecting a different number.`,
    }
  }

  if (row.owner_identity_id && row.owner_identity_id !== row.session_identity_id) {
    const rawGoogleEmail = row.owner_google_email ? decryptPII(row.owner_google_email) : ''
    const rawLocalEmail = row.owner_local_email ? decryptPII(row.owner_local_email) : ''
    const authEmail = row.owner_auth_email || row.owner_profile_email || ''
    const hasAuthGoogle = Boolean(row.owner_has_auth_google)
    const resolvedPrimaryEmail = rawGoogleEmail || authEmail || rawLocalEmail
    const isGoogleBound = Boolean(rawGoogleEmail || hasAuthGoogle || authEmail)

    if (rawGoogleEmail || rawLocalEmail || authEmail || hasAuthGoogle) {
      const maskedHint = resolvedPrimaryEmail ? ` (${maskPII('email', resolvedPrimaryEmail)})` : ''
      return {
        ok: false,
        reason: 'PHONE_ALREADY_CONNECTED_TO_GOOGLE',
        error: `This phone number (${cleanPhone}) is already attached to another ${isGoogleBound ? 'Google account' : 'account'}${maskedHint}. One phone number cannot be connected to two Google accounts — remove it from that account's Profile Settings first.`,
      }
    }

    return {
      ok: false,
      reason: 'TELEGRAM_ALREADY_LINKED',
      error: 'This phone number is already linked to another SplitLedger user.',
    }
  }

  return {
    ok: true,
    identityId: row.session_identity_id,
    challengeId: row.created_challenge_id || params.challengeId,
    createdAt: row.created_at ? new Date(row.created_at) : new Date(),
  }
}

export async function createPhoneVerificationChallenge(params: {
  challengeId: string
  tokenHash: string
  claimedPhone: string
  claimedE164: string
  channel: 'whatsapp' | 'telegram' | 'sms'
  expiresAt: Date
  clientIp?: string
  userAgent?: string
  identityId?: string
}) {
  const client = await pool.connect()
  try {
    const encClaimed = encryptPII(params.claimedPhone)
    const encClaimedE164 = encryptPII(params.claimedE164)
    const res = await client.query(
      `INSERT INTO public.phone_verification_challenges (
        challenge_id, token_hash, claimed_phone_number, claimed_phone_e164,
        channel, expires_at, ip_address, user_agent, identity_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *;`,
      [
        params.challengeId,
        params.tokenHash,
        encClaimed,
        encClaimedE164,
        params.channel,
        params.expiresAt,
        params.clientIp || null,
        params.userAgent || null,
        params.identityId || null,
      ]
    )
    const row = res.rows[0]
    return {
      ...row,
      claimed_phone_number: decryptPII(row.claimed_phone_number),
      claimed_phone_e164: decryptPII(row.claimed_phone_e164),
    }
  } finally {
    client.release()
  }
}

export async function getPhoneVerificationChallenge(challengeId: string) {
  const client = await pool.connect()
  try {
    const res = await client.query(
      `SELECT * FROM public.phone_verification_challenges WHERE challenge_id = $1 LIMIT 1;`,
      [challengeId]
    )
    const row = res.rows[0] || null
    if (!row) return null
    return {
      ...row,
      claimed_phone_number: decryptPII(row.claimed_phone_number),
      claimed_phone_e164: decryptPII(row.claimed_phone_e164),
      actual_sender_number: decryptPII(row.actual_sender_number),
      actual_sender_e164: decryptPII(row.actual_sender_e164),
    }
  } finally {
    client.release()
  }
}

export async function getLatestPendingChallengeByTelegramUser(telegramUserId: number) {
  const client = await pool.connect()
  try {
    const res = await client.query(
      `SELECT * FROM public.phone_verification_challenges 
       WHERE telegram_user_id = $1 
         AND verification_status IN ('PENDING', 'MISMATCH_REJECTED')
         AND attempts_count < 3
         AND expires_at > NOW() 
       ORDER BY created_at DESC 
       LIMIT 1;`,
      [telegramUserId]
    )
    const row = res.rows[0] || null
    if (!row) return null
    return {
      ...row,
      claimed_phone_number: decryptPII(row.claimed_phone_number),
      claimed_phone_e164: decryptPII(row.claimed_phone_e164),
      actual_sender_number: decryptPII(row.actual_sender_number),
      actual_sender_e164: decryptPII(row.actual_sender_e164),
    }
  } finally {
    client.release()
  }
}

export async function associateTelegramUserWithChallenge(params: {
  challengeId: string
  telegramUserId: number
  telegramUsername?: string
}) {
  const client = await pool.connect()
  try {
    const res = await client.query(
      `UPDATE public.phone_verification_challenges
       SET telegram_user_id = $1,
           telegram_username = COALESCE($2, telegram_username)
       WHERE challenge_id = $3
       RETURNING *;`,
      [params.telegramUserId, params.telegramUsername || null, params.challengeId]
    )
    const row = res.rows[0] || null
    if (!row) return null
    return {
      ...row,
      claimed_phone_number: decryptPII(row.claimed_phone_number),
      claimed_phone_e164: decryptPII(row.claimed_phone_e164),
      actual_sender_number: decryptPII(row.actual_sender_number),
      actual_sender_e164: decryptPII(row.actual_sender_e164),
    }
  } finally {
    client.release()
  }
}

export async function cancelPhoneVerificationChallenge(challengeId: string) {
  const client = await pool.connect()
  try {
    await client.query(
      `UPDATE public.phone_verification_challenges
       SET verification_status = 'CANCELLED'
       WHERE challenge_id = $1 AND verification_status = 'PENDING';`,
      [challengeId]
    )
    return true
  } finally {
    client.release()
  }
}

export async function cancelPendingPhoneChallengesByPhone(e164Phone: string): Promise<number> {
  const client = await pool.connect()
  try {
    const clean = e164Phone.replace(/[^0-9+]/g, '')
    const enc = encryptPII(clean)
    const res = await client.query(
      `UPDATE public.phone_verification_challenges
       SET verification_status = 'CANCELLED'
       WHERE (claimed_phone_e164 = $1 OR claimed_phone_e164 = $2)
         AND verification_status = 'PENDING';`,
      [enc, clean]
    )
    return res.rowCount || 0
  } finally {
    client.release()
  }
}

export async function verifyCompletedPhoneChallengeForLink(params: {
  challengeId: string
  phone: string
  identityId: string
}): Promise<{ valid: boolean; reason?: string; telegramUserId?: number; telegramUsername?: string }> {
  const client = await pool.connect()
  try {
    const res = await client.query(
      `SELECT challenge_id, verification_status, claimed_phone_e164, actual_sender_e164,
              identity_id, expires_at, telegram_user_id, telegram_username
       FROM public.phone_verification_challenges
       WHERE challenge_id = $1
       LIMIT 1;`,
      [params.challengeId]
    )
    if (res.rows.length === 0) {
      return { valid: false, reason: 'Verification challenge not found.' }
    }
    const row = res.rows[0]
    if (row.verification_status !== 'VERIFIED') {
      return { valid: false, reason: 'Challenge has not completed SIM verification.' }
    }
    if (row.identity_id && row.identity_id !== params.identityId) {
      return { valid: false, reason: 'Verification challenge belongs to a different account.' }
    }
    const cleanTarget = params.phone.replace(/[^0-9+]/g, '')
    const actualDec = decryptPII(row.actual_sender_e164)
    const claimedDec = decryptPII(row.claimed_phone_e164)
    if (actualDec !== cleanTarget && claimedDec !== cleanTarget) {
      return { valid: false, reason: 'Verified phone number does not match requested phone number.' }
    }
    return {
      valid: true,
      telegramUserId: row.telegram_user_id ? Number(row.telegram_user_id) : undefined,
      telegramUsername: row.telegram_username || undefined,
    }
  } finally {
    client.release()
  }
}

export async function processPhoneVerificationComparison(params: {
  challengeId: string
  actualSenderPhone: string
  actualSenderE164: string
  channel: 'whatsapp' | 'telegram' | 'sms'
  telegramUserId?: number
  telegramUsername?: string
}) {
  const client = await pool.connect()
  try {
    const checkRes = await client.query(
      `SELECT * FROM public.phone_verification_challenges WHERE challenge_id = $1;`,
      [params.challengeId]
    )

    if (checkRes.rows.length === 0) {
      return { success: false, reason: 'CHALLENGE_NOT_FOUND' }
    }

    const challenge = checkRes.rows[0]

    if (challenge.verification_status !== 'PENDING' && challenge.verification_status !== 'MISMATCH_REJECTED') {
      return { success: false, reason: `ALREADY_${challenge.verification_status}` }
    }

    if (new Date() > new Date(challenge.expires_at)) {
      await client.query(
        `UPDATE public.phone_verification_challenges SET verification_status = 'EXPIRED' WHERE id = $1;`,
        [challenge.id]
      )
      return { success: false, reason: 'CHALLENGE_EXPIRED' }
    }

    const decryptedClaimed = decryptPII(challenge.claimed_phone_e164)
    const matches =
      decryptedClaimed === params.actualSenderE164 ||
      challenge.claimed_phone_e164 === params.actualSenderE164 ||
      decryptedClaimed === params.actualSenderPhone
    const newAttempts = (challenge.attempts_count || 0) + 1
    const isBurned = !matches && newAttempts >= 3

    let newStatus: string
    if (matches) {
      newStatus = 'VERIFIED'
    } else if (isBurned) {
      newStatus = 'MAX_ATTEMPTS_EXCEEDED'
    } else {
      newStatus = 'MISMATCH_REJECTED'
    }

    // Lookup existing linked identity OR link verified Telegram to authenticated Google user
    let finalIdentityId = challenge.identity_id || null
    let conflictError: string | undefined
    let failureCode: string | undefined
    if (matches) {
      const cleanDigits = params.actualSenderE164.replace(/[^0-9+]/g, '')
      const attachmentCheck = await checkPhoneAttachmentStatus({
        phone: cleanDigits,
        currentIdentityId: challenge.identity_id || undefined,
      })
      if (!attachmentCheck.allowed) {
        failureCode = attachmentCheck.code || 'TELEGRAM_CONFLICT'
        conflictError =
          attachmentCheck.error || 'This phone number cannot be used for Telegram verification.'
        newStatus = 'CANCELLED'
        finalIdentityId = null
      } else {
        try {
          const encPhone = encryptPII(cleanDigits)
          const linkRes = await client.query(
            `SELECT * FROM public.cloud_link_phone_identity($1, $2, $3, $4);`,
            [
              encPhone,
              challenge.identity_id || null,
              params.telegramUserId || null,
              params.telegramUsername || null,
            ]
          )
          if (linkRes.rows[0]?.identity_id) {
            finalIdentityId = linkRes.rows[0].identity_id
          }
        } catch (linkErr: any) {
          const msg = linkErr?.message || ''
          const knownCodes = [
            'TELEGRAM_NOT_LINKED',
            'TELEGRAM_ALREADY_LINKED',
            'ACCOUNT_ALREADY_HAS_TELEGRAM',
            'ACCOUNT_ALREADY_HAS_PHONE',
            'PHONE_ALREADY_CONNECTED_TO_GOOGLE',
            'TELEGRAM_ACCOUNT_MISMATCH',
            'TELEGRAM_PHONE_MISMATCH',
            'TELEGRAM_IDENTITY_CONFLICT',
          ]
          const matchedCode = knownCodes.find((c) => msg.includes(c))
          if (
            matchedCode ||
            msg.includes('already attached') ||
            msg.includes('already linked') ||
            msg.includes('two Google accounts') ||
            msg.includes('two users')
          ) {
            failureCode = matchedCode || 'TELEGRAM_CONFLICT'
            conflictError = matchedCode === 'TELEGRAM_NOT_LINKED' ? TELEGRAM_NOT_LINKED_BODY : msg
            newStatus = 'CANCELLED'
            finalIdentityId = null
          } else {
            console.error('5NF link phone identity error (non-fatal):', linkErr)
          }
        }
      }
    }

    const effectiveMatch = matches && !conflictError
    const encActual = encryptPII(params.actualSenderPhone)
    const encActualE164 = encryptPII(params.actualSenderE164)

    await client.query(
      `UPDATE public.phone_verification_challenges 
       SET actual_sender_number = $1,
           actual_sender_e164 = $2,
           numbers_match = $3,
           attempts_count = $4,
           telegram_user_id = COALESCE($5, telegram_user_id),
           telegram_username = COALESCE($6, telegram_username),
           verification_status = $7,
           verified_at = CASE WHEN $3 = true THEN clock_timestamp() ELSE verified_at END,
           identity_id = COALESCE($8, identity_id),
           failure_code = COALESCE($9, failure_code),
           failure_reason = COALESCE($10, failure_reason)
       WHERE id = $11;`,
      [
        encActual,
        encActualE164,
        effectiveMatch,
        newAttempts,
        params.telegramUserId || null,
        params.telegramUsername || null,
        newStatus,
        finalIdentityId,
        failureCode || null,
        conflictError || null,
        challenge.id,
      ]
    )

    return {
      success: effectiveMatch,
      matches: effectiveMatch,
      conflict: Boolean(conflictError),
      errorCode: failureCode,
      error: conflictError,
      status: newStatus,
      attempts: newAttempts,
      claimedE164: decryptedClaimed,
      actualE164: params.actualSenderE164,
      identityId: finalIdentityId,
    }
  } finally {
    client.release()
  }
}

// -----------------------------------------------------------------------------
// 7. Identity Verification Event Logging (Account Creation vs Verification)
// -----------------------------------------------------------------------------
export interface VerificationEventRecord {
  eventId: string
  identityId: string
  challengeId?: string | null
  channel: string
  verificationAction: 'ACCOUNT_CREATION' | 'VERIFICATION'
  verificationCount: number
  verifiedTimestamp: string
  verifiedAt: string
}

function mapVerificationRow(row: any): VerificationEventRecord {
  return {
    eventId: row.event_id || row.id,
    identityId: row.identity_id,
    challengeId: row.challenge_id || null,
    channel: row.channel || 'telegram',
    verificationAction: row.verification_action,
    verificationCount: Number(row.verification_count),
    verifiedTimestamp: row.verified_timestamp,
    verifiedAt: new Date(row.verified_at).toISOString(),
  }
}

export async function recordIdentityVerification(params: {
  identityId: string
  channel: 'telegram' | 'whatsapp' | 'google' | 'email'
  challengeId?: string | null
  timezone?: string
}): Promise<VerificationEventRecord | null> {
  const client = await pool.connect()
  try {
    const res = await client.query(
      `SELECT * FROM public.record_identity_verification($1, $2, $3, $4);`,
      [
        params.identityId,
        params.channel,
        params.challengeId || null,
        params.timezone || 'Asia/Kolkata',
      ]
    )
    if (res.rows.length === 0) return null
    return mapVerificationRow({ ...res.rows[0], channel: params.channel, challenge_id: params.challengeId || null })
  } finally {
    client.release()
  }
}

export async function getVerificationEventByChallengeId(
  challengeId: string
): Promise<VerificationEventRecord | null> {
  const client = await pool.connect()
  try {
    const res = await client.query(
      `SELECT * FROM public.identity_verification_events WHERE challenge_id = $1 LIMIT 1;`,
      [challengeId]
    )
    if (res.rows.length === 0) return null
    return mapVerificationRow(res.rows[0])
  } finally {
    client.release()
  }
}

export async function getIdentityVerificationStats(identityId: string): Promise<{
  totalVerifications: number
  accountCreatedVerifiedAt: string | null
  lastVerifiedAt: string | null
  lastVerifiedTimestamp: string | null
  lastVerificationAction: 'ACCOUNT_CREATION' | 'VERIFICATION' | null
  recentEvents: VerificationEventRecord[]
}> {
  const client = await pool.connect()
  try {
    const res = await client.query(
      `SELECT * FROM public.identity_verification_events
       WHERE identity_id = $1
       ORDER BY verification_count DESC, verified_at DESC
       LIMIT 20;`,
      [identityId]
    )
    const countRes = await client.query(
      `SELECT COUNT(*)::INTEGER AS total,
              MIN(verified_at) AS first_at,
              MAX(verified_at) AS last_at
       FROM public.identity_verification_events
       WHERE identity_id = $1;`,
      [identityId]
    )
    const events = res.rows.map(mapVerificationRow)
    const agg = countRes.rows[0]
    return {
      totalVerifications: Number(agg?.total || events.length || 0),
      accountCreatedVerifiedAt: agg?.first_at ? new Date(agg.first_at).toISOString() : null,
      lastVerifiedAt: agg?.last_at ? new Date(agg.last_at).toISOString() : null,
      lastVerifiedTimestamp: events[0]?.verifiedTimestamp || null,
      lastVerificationAction: events[0]?.verificationAction || null,
      recentEvents: events,
    }
  } finally {
    client.release()
  }
}

