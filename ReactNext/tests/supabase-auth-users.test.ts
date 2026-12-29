import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import crypto from 'crypto'
import { pool, upsertLocalAuthUser, recordIdentityVerification } from '@/lib/supabase/db'
import { encryptPII } from '@/lib/crypto/pii-crypto'

describe('Supabase Native auth.users Session & Identity Engine', () => {
  const testPhone = '+919999900001'
  const testPhone2 = '+919999900002'
  const testPhone5nf = '+919999900003'
  const testPhone5nf2 = '+919999900004'
  const testEmail = 'splituser@example.com'
  const testEmail2 = 'splituser2@example.com'
  const testEmail3 = 'splituser3@example.com'
  const testGmail = 'maya.sharma.test@gmail.com'
  const testEmail5nf = 'splituser5nf@example.com'
  const testEmail5nf2 = 'splituser5nf2@example.com'
  const testGoogleSub = 'sub_google_split_123456'
  const testGoogleSub2 = 'sub_google_split_222222'
  const testGoogleSub3 = 'sub_google_split_333333'
  const testGoogleSub5nf = 'sub_google_5nf_111111'
  const testGoogleSub5nf2 = 'sub_google_5nf_222222'
  let createdUserIds: string[] = []
  let created5nfIds: string[] = []

  beforeEach(async () => {
    // Ensure clean state for test phones and emails
    if (pool) {
      const client = await pool.connect()
      try {
        const phones = [testPhone, testPhone2, testPhone5nf, testPhone5nf2]
        const emails = [testEmail, testEmail2, testEmail3, testGmail, testEmail5nf, testEmail5nf2]
        const subs = [testGoogleSub, testGoogleSub2, testGoogleSub3, testGoogleSub5nf, testGoogleSub5nf2]
        const tgIds = [998877, 112233, 445566, 778899, 123123, 101010, 202020, 303030, 505050, 606060]
        const encPhones = phones.map((p) => encryptPII(p))
        const encEmails = emails.map((e) => encryptPII(e))

        const priorAuthIdsRes = await client.query(
          `SELECT id FROM auth.users WHERE phone = ANY($1::text[]) OR email = ANY($2::text[]);`,
          [phones, emails]
        )
        const priorAuthIds: string[] = priorAuthIdsRes.rows.map((r: any) => r.id)

        await client.query(
          `DELETE FROM public.identity_verification_events WHERE identity_id IN (SELECT id FROM auth.users WHERE phone = ANY($1::text[]) OR email = ANY($2::text[]));`,
          [phones, emails]
        )
        await client.query(
          `DELETE FROM public.telegram_accounts WHERE telegram_user_id = ANY($1::bigint[]) OR identity_id IN (SELECT id FROM auth.users WHERE phone = ANY($2::text[]) OR email = ANY($3::text[]));`,
          [tgIds, phones, emails]
        )
        await client.query(
          `DELETE FROM auth.identities WHERE provider_id = ANY($1::text[]) OR provider_id = ANY($2::text[]) OR provider_id = ANY($3::text[]);`,
          [phones, subs, tgIds.map(String)]
        )
        await client.query(
          `DELETE FROM public.profiles WHERE primary_phone = ANY($1::text[]) OR primary_email = ANY($2::text[]);`,
          [phones, emails]
        )
        await client.query(
          `DELETE FROM auth.sessions WHERE user_id IN (SELECT id FROM auth.users WHERE phone = ANY($1::text[]) OR email = ANY($2::text[]));`,
          [phones, emails]
        )
        await client.query(
          `DELETE FROM auth.users WHERE phone = ANY($1::text[]) OR email = ANY($2::text[]);`,
          [phones, emails]
        )
        await client.query(
          `DELETE FROM public.app_identities WHERE id = ANY($5::uuid[]) OR id IN (
             SELECT identity_id FROM public.google_oauth_accounts WHERE google_sub = ANY($1::text[]) OR email = ANY($2::text[])
             UNION
             SELECT identity_id FROM public.phone_whatsapp_identities WHERE e164_phone = ANY($3::text[]) OR e164_phone = ANY($4::text[])
           );`,
          [subs, [...emails, ...encEmails], phones, encPhones, priorAuthIds]
        )
      } finally {
        client.release()
      }
    }
  })

  afterAll(async () => {
    if (pool && (createdUserIds.length > 0 || created5nfIds.length > 0)) {
      const client = await pool.connect()
      try {
        if (createdUserIds.length > 0) {
          await client.query(
            `DELETE FROM public.identity_verification_events WHERE identity_id = ANY($1::uuid[]);`,
            [createdUserIds]
          )
          await client.query(
            `DELETE FROM public.telegram_accounts WHERE identity_id = ANY($1::uuid[]);`,
            [createdUserIds]
          )
          await client.query(
            `DELETE FROM auth.identities WHERE user_id = ANY($1::uuid[]);`,
            [createdUserIds]
          )
          await client.query(
            `DELETE FROM public.profiles WHERE id = ANY($1::uuid[]);`,
            [createdUserIds]
          )
          await client.query(
            `DELETE FROM auth.sessions WHERE user_id = ANY($1::uuid[]);`,
            [createdUserIds]
          )
          await client.query(
            `DELETE FROM auth.users WHERE id = ANY($1::uuid[]);`,
            [createdUserIds]
          )
        }
        const allIds = [...new Set([...createdUserIds, ...created5nfIds])]
        if (allIds.length > 0) {
          await client.query(
            `DELETE FROM public.app_identities WHERE id = ANY($1::uuid[]);`,
            [allIds]
          )
        }
      } finally {
        client.release()
      }
    }
  })

  it('1. Telegram Lookup-Only Rule: blocks unlinked Telegram auto-registration with TELEGRAM_NOT_LINKED and authenticates after linking to Google UUID', async () => {
    const client = await pool.connect()
    try {
      // A. Unlinked Telegram login (NULL current user) MUST reject & never auto-register
      await expect(
        client.query(
          `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
          [testPhone, 'Unlinked Telegram', 998877, 'unlinkedtg', null]
        )
      ).rejects.toThrow(/TELEGRAM_NOT_LINKED/)

      const checkNoUser = await client.query(`SELECT id FROM auth.users WHERE phone = $1;`, [testPhone])
      expect(checkNoUser.rows.length).toBe(0)

      // B. User registers with Google first, then links Telegram onto that UUID
      const gRes = await client.query(
        `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
        [testGoogleSub, testEmail, 'Jibin Google', null, null]
      )
      const primaryUuid = gRes.rows[0].user_id
      createdUserIds.push(primaryUuid)

      const linkRes = await client.query(
        `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
        [testPhone, 'Jibin Telegram', 998877, 'jibintg', primaryUuid]
      )
      expect(linkRes.rows[0].user_id).toBe(primaryUuid)
      expect(linkRes.rows[0].is_linked).toBe(true)

      // C. Returning user logs in via Telegram (NULL currentUserId) -> matches telegram_user_id and returns same UUID!
      const retRes = await client.query(
        `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
        [testPhone, 'Jibin Telegram', 998877, 'jibintg', null]
      )
      const row = retRes.rows[0]
      expect(row.user_id).toBe(primaryUuid)
      expect(row.phone).toBe(testPhone)
      expect(row.is_new_user).toBe(false)
      expect(row.is_linked).toBe(true)

      // Verify auth.users & telegram_accounts & auth.sessions
      const userRes = await client.query(
        `SELECT id, email, phone, phone_confirmed_at, role FROM auth.users WHERE id = $1;`,
        [row.user_id]
      )
      expect(userRes.rows.length).toBe(1)
      expect(userRes.rows[0].email).toBe(testEmail)
      expect(userRes.rows[0].phone).toBe(testPhone)
      expect(userRes.rows[0].phone_confirmed_at).not.toBeNull()
      expect(userRes.rows[0].role).toBe('authenticated')

      const tgTbl = await client.query(
        `SELECT identity_id, telegram_user_id, telegram_username FROM public.telegram_accounts WHERE telegram_user_id = $1;`,
        [998877]
      )
      expect(tgTbl.rows[0]?.identity_id).toBe(primaryUuid)
      expect(tgTbl.rows[0]?.telegram_username).toBe('jibintg')

      const sessRes = await client.query(
        `SELECT id, user_id FROM auth.sessions WHERE user_id = $1;`,
        [row.user_id]
      )
      expect(sessRes.rows.length).toBeGreaterThanOrEqual(2)
    } finally {
      client.release()
    }
  })

  it('2. Google Authentication: should securely create user in auth.users and establish an auth.sessions record', async () => {
    const client = await pool.connect()
    try {
      const res = await client.query(
        `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
        [testGoogleSub, testEmail, 'Jibin Google', 'https://avatar.example.com/jibin.jpg', null]
      )
      const row = res.rows[0]
      expect(row.user_id).toBeDefined()
      expect(row.email).toBe(testEmail)
      expect(row.is_new_user).toBe(true)
      createdUserIds.push(row.user_id)

      // Verify auth.users
      const userRes = await client.query(
        `SELECT id, email, email_confirmed_at FROM auth.users WHERE id = $1;`,
        [row.user_id]
      )
      expect(userRes.rows.length).toBe(1)
      expect(userRes.rows[0].email).toBe(testEmail)
      expect(userRes.rows[0].email_confirmed_at).not.toBeNull()

      // Verify auth.sessions
      const sessRes = await client.query(
        `SELECT id, user_id FROM auth.sessions WHERE user_id = $1;`,
        [row.user_id]
      )
      expect(sessRes.rows.length).toBeGreaterThanOrEqual(1)

      // Verify public profile
      const profRes = await client.query(
        `SELECT id, primary_email, avatar_url FROM public.profiles WHERE id = $1;`,
        [row.user_id]
      )
      expect(profRes.rows[0].primary_email).toBe(testEmail)
      expect(profRes.rows[0].avatar_url).toBe('https://avatar.example.com/jibin.jpg')
    } finally {
      client.release()
    }
  })

  it('3. Google First, Telegram Second: should link Telegram phone to the permanent Google UUID', async () => {
    const client = await pool.connect()
    try {
      // Step A: User signs in with Google
      const gRes = await client.query(
        `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
        [testGoogleSub, testEmail, 'Jibin Jijo', 'https://avatar.example.com/jibin.jpg', null]
      )
      const permanentUserId = gRes.rows[0].user_id
      createdUserIds.push(permanentUserId)

      // Step B: User links Telegram phone on mobile
      const tgRes = await client.query(
        `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
        [testPhone, 'Jibin TG', 112233, 'jibintg', permanentUserId]
      )
      expect(tgRes.rows[0].user_id).toBe(permanentUserId)
      expect(tgRes.rows[0].is_linked).toBe(true)

      // Verify auth.users has BOTH email and phone under the exact same UUID
      const finalUser = await client.query(
        `SELECT id, email, phone, email_confirmed_at, phone_confirmed_at FROM auth.users WHERE id = $1;`,
        [permanentUserId]
      )
      expect(finalUser.rows[0].id).toBe(permanentUserId)
      expect(finalUser.rows[0].email).toBe(testEmail)
      expect(finalUser.rows[0].phone).toBe(testPhone)
      expect(finalUser.rows[0].email_confirmed_at).not.toBeNull()
      expect(finalUser.rows[0].phone_confirmed_at).not.toBeNull()

      // Verify auth.identities has google, phone, and telegram providers
      const idents = await client.query(
        `SELECT provider, provider_id FROM auth.identities WHERE user_id = $1 ORDER BY provider;`,
        [permanentUserId]
      )
      expect(idents.rows.map(r => r.provider)).toEqual(['google', 'phone', 'telegram'])
    } finally {
      client.release()
    }
  })

  it('4. Legacy Telegram-Only Migration: authenticates existing Telegram user, attaches Google onto existing UUID, and requires confirmMerge for duplicate Google account', async () => {
    const client = await pool.connect()
    try {
      // Seed an existing pre-migration legacy Telegram-only account
      const legacyUuid = crypto.randomUUID()
      createdUserIds.push(legacyUuid)
      await client.query(
        `INSERT INTO auth.users (id, phone, phone_confirmed_at, role, aud, raw_user_meta_data)
         VALUES ($1, $2, clock_timestamp(), 'authenticated', 'authenticated', '{"name":"Maya Mobile"}'::jsonb);`,
        [legacyUuid, testPhone]
      )
      await client.query(
        `INSERT INTO public.profiles (id, full_name, primary_phone) VALUES ($1, 'Maya Mobile', $2) ON CONFLICT (id) DO NOTHING;`,
        [legacyUuid, testPhone]
      )
      await client.query(
        `INSERT INTO public.app_identities (id, is_active) VALUES ($1, true) ON CONFLICT (id) DO NOTHING;`,
        [legacyUuid]
      )
      await client.query(
        `INSERT INTO public.identity_profiles (identity_id, display_name) VALUES ($1, 'Maya Mobile') ON CONFLICT (identity_id) DO NOTHING;`,
        [legacyUuid]
      )
      await client.query(
        `INSERT INTO public.telegram_accounts (identity_id, telegram_user_id, telegram_username)
         VALUES ($1, $2, $3) ON CONFLICT (identity_id) DO NOTHING;`,
        [legacyUuid, 445566, 'mayamobile']
      )

      // Step A: Existing user authenticates through Telegram (lookup-only allowed because linked!)
      const tgRes = await client.query(
        `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
        [testPhone, 'Maya Mobile', 445566, 'mayamobile', null]
      )
      const permanentUserId = tgRes.rows[0].user_id
      expect(permanentUserId).toBe(legacyUuid)

      // Step B: Simulate accidental duplicate phone-less Google account existing separately
      const dupGoogle = (await client.query(
        `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
        [testGoogleSub, testEmail, 'Maya Duplicate', 'https://avatar.example.com/maya.png', null]
      )).rows[0]
      createdUserIds.push(dupGoogle.user_id)

      // Without p_confirm_merge=true -> must reject with DUPLICATE_GOOGLE_ACCOUNT (never silently merge)
      await expect(
        client.query(
          `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5, false);`,
          [testGoogleSub, testEmail, 'Maya Sharma', 'https://avatar.example.com/maya.png', permanentUserId]
        )
      ).rejects.toThrow(/DUPLICATE_GOOGLE_ACCOUNT/)

      // With p_confirm_merge=true -> merges duplicate into permanentUserId & PRESERVES legacy UUID!
      const gRes = await client.query(
        `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5, true);`,
        [testGoogleSub, testEmail, 'Maya Sharma', 'https://avatar.example.com/maya.png', permanentUserId]
      )
      expect(gRes.rows[0].user_id).toBe(permanentUserId)
      expect(gRes.rows[0].is_linked).toBe(true)

      // Verify unified auth.users row kept legacy UUID & duplicate UUID was removed
      const finalUser = await client.query(
        `SELECT id, email, phone FROM auth.users WHERE id = $1;`,
        [permanentUserId]
      )
      expect(finalUser.rows[0].id).toBe(permanentUserId)
      expect(finalUser.rows[0].phone).toBe(testPhone)
      expect(finalUser.rows[0].email).toBe(testEmail)

      const dupCheck = await client.query(`SELECT id FROM auth.users WHERE id = $1;`, [dupGoogle.user_id])
      expect(dupCheck.rows.length).toBe(0)
    } finally {
      client.release()
    }
  })

  it('5. Safe Account Merge: should cleanly merge two accidental accounts into a single auth.users UUID', async () => {
    const client = await pool.connect()
    try {
      // Accidental Account A (Google)
      const userA = (await client.query(
        `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
        [testGoogleSub, testEmail, 'User A', null, null]
      )).rows[0].user_id
      createdUserIds.push(userA)

      // Accidental Account B (Google + Telegram)
      const userB = (await client.query(
        `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
        [testGoogleSub2, testEmail2, 'User B', null, null]
      )).rows[0].user_id
      createdUserIds.push(userB)
      await client.query(
        `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
        [testPhone, 'User B', 778899, 'userb', userB]
      )

      expect(userA).not.toBe(userB)

      // Merge B into A
      const mergeRes = await client.query(
        `SELECT public.auth_merge_accounts($1, $2) as success;`,
        [userA, userB]
      )
      expect(mergeRes.rows[0].success).toBe(true)

      // Account B must no longer exist in auth.users
      const checkB = await client.query(`SELECT id FROM auth.users WHERE id = $1;`, [userB])
      expect(checkB.rows.length).toBe(0)

      // Account A must hold both credentials & transferred Telegram ID
      const checkA = await client.query(`SELECT id, email, phone FROM auth.users WHERE id = $1;`, [userA])
      expect(checkA.rows[0].email).toBe(testEmail)
      expect(checkA.rows[0].phone).toBe(testPhone)
      const tgA = await client.query(
        `SELECT identity_id, telegram_user_id FROM public.telegram_accounts WHERE telegram_user_id = $1;`,
        [778899]
      )
      expect(tgA.rows[0]?.identity_id).toBe(userA)
    } finally {
      client.release()
    }
  })

  it('6. Identity Verification Tracking: first verification is ACCOUNT_CREATION, subsequent ones are VERIFICATION with millisecond timestamps', async () => {
    const client = await pool.connect()
    try {
      // Create Google account A & link Telegram
      const accA = (await client.query(
        `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
        [testGoogleSub2, testEmail2, 'Track User', null, null]
      )).rows[0]
      createdUserIds.push(accA.user_id)
      await client.query(
        `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
        [testPhone, 'Track User', 123123, 'tracktg', accA.user_id]
      )

      // 1st verification -> ACCOUNT_CREATION (count = 1)
      const ev1 = (await client.query(
        `SELECT * FROM public.record_identity_verification($1, $2, $3, $4);`,
        [accA.user_id, 'telegram', null, 'Asia/Kolkata']
      )).rows[0]

      expect(ev1.verification_action).toBe('ACCOUNT_CREATION')
      expect(ev1.verification_count).toBe(1)
      expect(ev1.verified_timestamp).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/)

      // 2nd verification -> VERIFICATION (count = 2)
      const ev2 = (await client.query(
        `SELECT * FROM public.record_identity_verification($1, $2, $3, $4);`,
        [accA.user_id, 'telegram', null, 'Asia/Kolkata']
      )).rows[0]

      expect(ev2.verification_action).toBe('VERIFICATION')
      expect(ev2.verification_count).toBe(2)
      expect(ev2.verified_timestamp).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/)

      // Profiles summary stays synchronized
      const profRes = await client.query(
        `SELECT verification_count, account_created_verified_at, last_verified_at
         FROM public.profiles WHERE id = $1;`,
        [accA.user_id]
      )
      expect(profRes.rows[0].verification_count).toBe(2)
      expect(profRes.rows[0].account_created_verified_at).not.toBeNull()
      expect(profRes.rows[0].last_verified_at).not.toBeNull()

      // Merge into Google user B and verify resequencing preserves single ACCOUNT_CREATION
      const gUser = (await client.query(
        `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
        [testGoogleSub, testEmail, 'Track Google', null, null]
      )).rows[0]
      createdUserIds.push(gUser.user_id)

      await client.query(
        `SELECT * FROM public.record_identity_verification($1, $2, $3, $4);`,
        [gUser.user_id, 'google', null, 'Asia/Kolkata']
      )

      const mergeOk = await client.query(
        `SELECT public.auth_merge_accounts($1, $2) AS success;`,
        [gUser.user_id, accA.user_id]
      )
      expect(mergeOk.rows[0].success).toBe(true)

      const allEvents = await client.query(
        `SELECT verification_action, verification_count
         FROM public.identity_verification_events
         WHERE identity_id = $1
         ORDER BY verification_count ASC;`,
        [gUser.user_id]
      )
      expect(allEvents.rows).toEqual([
        { verification_action: 'ACCOUNT_CREATION', verification_count: 1 },
        { verification_action: 'VERIFICATION', verification_count: 2 },
        { verification_action: 'VERIFICATION', verification_count: 3 },
      ])

      const mergedProf = await client.query(
        `SELECT verification_count FROM public.profiles WHERE id = $1;`,
        [gUser.user_id]
      )
      expect(mergedProf.rows[0].verification_count).toBe(3)
    } finally {
      client.release()
    }
  })

  it('7. Unified First Login + Subsequent Verifications in Same Table across Email, Google & Telegram', async () => {
    const localUuid = crypto.randomUUID()
    createdUserIds.push(localUuid)

    const authUid = await upsertLocalAuthUser({
      identityId: localUuid,
      email: testEmail,
      name: 'First Login User',
    })
    expect(authUid).toBe(localUuid)

    // 1st login -> ACCOUNT_CREATION (#1)
    const ev1 = await recordIdentityVerification({ identityId: authUid, channel: 'email' })
    expect(ev1?.verificationAction).toBe('ACCOUNT_CREATION')
    expect(ev1?.verificationCount).toBe(1)
    expect(ev1?.verifiedTimestamp).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/)

    // 2nd login -> VERIFICATION (#2) in the same table
    const ev2 = await recordIdentityVerification({ identityId: authUid, channel: 'email' })
    expect(ev2?.verificationAction).toBe('VERIFICATION')
    expect(ev2?.verificationCount).toBe(2)

    // 3rd verification via Telegram -> VERIFICATION (#3) in the same table
    const ev3 = await recordIdentityVerification({ identityId: authUid, channel: 'telegram' })
    expect(ev3?.verificationAction).toBe('VERIFICATION')
    expect(ev3?.verificationCount).toBe(3)

    const client = await pool.connect()
    try {
      const rows = await client.query(
        `SELECT channel, verification_action, verification_count, verified_timestamp
         FROM public.identity_verification_events
         WHERE identity_id = $1
         ORDER BY verification_count ASC;`,
        [authUid]
      )
      expect(rows.rows.map((r) => [r.channel, r.verification_action, r.verification_count])).toEqual([
        ['email', 'ACCOUNT_CREATION', 1],
        ['email', 'VERIFICATION', 2],
        ['telegram', 'VERIFICATION', 3],
      ])
    } finally {
      client.release()
    }
  })

  it('8. Strict 1-Phone <-> 1-Google Exclusivity in PG: blocks connecting 1 phone to 2 Google accounts across native & 5NF procedures', async () => {
    const client = await pool.connect()
    try {
      // A. Google 1 + Phone 1 paired cleanly
      const g1 = (await client.query(
        `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
        [testGoogleSub, testEmail, 'Google One', null, null]
      )).rows[0]
      createdUserIds.push(g1.user_id)

      const tg1 = (await client.query(
        `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
        [testPhone, 'Google One', 101010, 'googleone', g1.user_id]
      )).rows[0]
      expect(tg1.user_id).toBe(g1.user_id)

      // 1) Connecting a 2nd Google account onto that same user/phone MUST fail
      await expect(
        client.query(
          `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
          [testGoogleSub2, testEmail2, 'Google Two', null, g1.user_id]
        )
      ).rejects.toThrow(/ACCOUNT_ALREADY_HAS_GOOGLE/)

      // 2) Creating Google 3 separately and trying to link Phone 1 (already tied to Google 1) MUST fail
      const g3 = (await client.query(
        `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
        [testGoogleSub3, testEmail3, 'Google Three', null, null]
      )).rows[0]
      createdUserIds.push(g3.user_id)

      await expect(
        client.query(
          `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
          [testPhone, 'Google Three', 202020, 'googlethree', g3.user_id]
        )
      ).rejects.toThrow(/PHONE_ALREADY_CONNECTED_TO_GOOGLE/)

      // 3) Another Google + Phone 2 account trying to connect Google 1 (already tied to Phone 1) MUST fail
      const g2 = (await client.query(
        `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
        [testGoogleSub2, testEmail2, 'Phone Two', null, null]
      )).rows[0]
      createdUserIds.push(g2.user_id)
      const tg2 = (await client.query(
        `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
        [testPhone2, 'Phone Two', 303030, 'phonetwo', g2.user_id]
      )).rows[0]

      await expect(
        client.query(
          `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
          [testGoogleSub, testEmail, 'Google One Steal', null, tg2.user_id]
        )
      ).rejects.toThrow(/ACCOUNT_ALREADY_HAS_GOOGLE|GOOGLE_ALREADY_HAS_PHONE/)

      // B. Verify 5NF cloud_* functions enforce identical exclusivity & lookup-only Telegram rule
      await expect(
        client.query(
          `SELECT * FROM public.cloud_link_phone_identity($1, NULL, $2, $3);`,
          [encryptPII(testPhone5nf), 505050, 'unlinked5nf']
        )
      ).rejects.toThrow(/TELEGRAM_NOT_LINKED/)

      const cGoogle1 = (await client.query(
        `SELECT * FROM public.cloud_authenticate_google($1, $2, $3, $4, '{}'::jsonb, NULL);`,
        [testGoogleSub5nf, encryptPII(testEmail5nf), encryptPII('5NF Google 1'), null]
      )).rows[0]
      created5nfIds.push(cGoogle1.identity_id)

      await client.query(
        `SELECT * FROM public.cloud_link_phone_identity($1, $2, $3, $4);`,
        [encryptPII(testPhone5nf), cGoogle1.identity_id, 505050, 'googleone5nf']
      )

      // 5NF returning Telegram lookup succeeds and returns cGoogle1.identity_id
      const cLookup = (await client.query(
        `SELECT * FROM public.cloud_link_phone_identity($1, NULL, $2, $3);`,
        [encryptPII(testPhone5nf), 505050, 'googleone5nf']
      )).rows[0]
      expect(cLookup.identity_id).toBe(cGoogle1.identity_id)

      // 5NF: Connecting 2nd Google to cGoogle1 identity MUST fail
      await expect(
        client.query(
          `SELECT * FROM public.cloud_authenticate_google($1, $2, $3, $4, '{}'::jsonb, $5);`,
          [testGoogleSub5nf2, encryptPII(testEmail5nf2), encryptPII('5NF Google 2'), null, cGoogle1.identity_id]
        )
      ).rejects.toThrow(/ACCOUNT_ALREADY_HAS_GOOGLE/)

      // 5NF: Another Google identity trying to link encrypted testPhone5nf or telegram_user_id 505050 MUST fail
      const cGoogle2 = (await client.query(
        `SELECT * FROM public.cloud_authenticate_google($1, $2, $3, $4, '{}'::jsonb, NULL);`,
        [testGoogleSub5nf2, encryptPII(testEmail5nf2), encryptPII('5NF Google 2'), null]
      )).rows[0]
      created5nfIds.push(cGoogle2.identity_id)

      await expect(
        client.query(
          `SELECT * FROM public.cloud_link_phone_identity($1, $2, $3, $4);`,
          [encryptPII(testPhone5nf), cGoogle2.identity_id, 606060, 'googletwo5nf']
        )
      ).rejects.toThrow(/PHONE_ALREADY_CONNECTED_TO_GOOGLE/)

      await expect(
        client.query(
          `SELECT * FROM public.cloud_link_phone_identity($1, $2, $3, $4);`,
          [encryptPII(testPhone5nf2), cGoogle2.identity_id, 505050, 'googleone5nf']
        )
      ).rejects.toThrow(/TELEGRAM_ALREADY_LINKED/)
    } finally {
      client.release()
    }
  })

  it('9. Gmail Name Priority: derives name from Gmail (never stores raw email) and never overwrites it with Telegram name', async () => {
    const client = await pool.connect()
    try {
      // Case A: Google upsert receives raw email as p_name -> stores derived human name, not email
      const gRes = (
        await client.query(
          `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
          [testGoogleSub, testGmail, testGmail, null, null]
        )
      ).rows[0]
      createdUserIds.push(gRes.user_id)
      expect(gRes.full_name).toBe('Maya Sharma Test')

      // Link Telegram without passing Telegram first_name -> preserves Gmail-derived name
      const tgLink = (
        await client.query(
          `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
          [testPhone, null, 778899, null, gRes.user_id]
        )
      ).rows[0]
      expect(tgLink.user_id).toBe(gRes.user_id)
      expect(tgLink.full_name).toBe('Maya Sharma Test')

      // Subsequent Telegram login with a stale Telegram name parameter still preserves Google/Gmail name
      const tgLogin = (
        await client.query(
          `SELECT * FROM public.auth_upsert_telegram_user($1, $2, $3, $4, $5);`,
          [testPhone, 'Mr 10', 778899, null, null]
        )
      ).rows[0]
      expect(tgLogin.full_name).toBe('Maya Sharma Test')

      const stored = await client.query(
        `SELECT p.full_name, u.raw_user_meta_data->>'name' AS meta_name
         FROM public.profiles p
         JOIN auth.users u ON u.id = p.id
         WHERE p.id = $1;`,
        [gRes.user_id]
      )
      expect(stored.rows[0].full_name).toBe('Maya Sharma Test')
      expect(stored.rows[0].meta_name).toBe('Maya Sharma Test')

      // Case B: Legacy Telegram account with 'Mr 10' linking Google replaces 'Mr 10' with Gmail name
      const legacyId = crypto.randomUUID()
      createdUserIds.push(legacyId)
      await client.query(
        `INSERT INTO auth.users (id, phone, phone_confirmed_at, role, aud, raw_user_meta_data)
         VALUES ($1, $2, clock_timestamp(), 'authenticated', 'authenticated', '{"name":"Mr 10"}'::jsonb);`,
        [legacyId, testPhone2]
      )
      await client.query(
        `INSERT INTO public.profiles (id, full_name, primary_phone) VALUES ($1, 'Mr 10', $2);`,
        [legacyId, testPhone2]
      )

      const linkedGoogle = (
        await client.query(
          `SELECT * FROM public.auth_upsert_google_user($1, $2, $3, $4, $5);`,
          [testGoogleSub2, testEmail2, null, null, legacyId]
        )
      ).rows[0]
      expect(linkedGoogle.user_id).toBe(legacyId)
      expect(linkedGoogle.full_name).toBe('Splituser2')
    } finally {
      client.release()
    }
  })
})

