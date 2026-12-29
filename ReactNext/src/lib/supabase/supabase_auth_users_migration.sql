-- =============================================================================
-- SplitLedger: Supabase Native auth.users Session & Identity Engine
-- Target: auth.users as the Single Sovereign User UUID
-- Supports: Google OAuth + Telegram 1-Tap SIM Verification + Automatic Safe Merging
-- =============================================================================

BEGIN;

-- 1. Profiles Table referencing auth.users(id)
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name VARCHAR(120),
    avatar_url TEXT,
    primary_email VARCHAR(255),
    primary_phone VARCHAR(32),
    default_currency VARCHAR(10) NOT NULL DEFAULT 'INR',
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- Ensure indexes on primary phone and email for ultra-fast lookup
CREATE INDEX IF NOT EXISTS idx_profiles_phone ON public.profiles(primary_phone);
CREATE INDEX IF NOT EXISTS idx_profiles_email ON public.profiles(primary_email);

-- 2. Stored Procedure: Merge Two Separate Accounts into One auth.users.id + app_identities.id
CREATE OR REPLACE FUNCTION public.auth_merge_accounts(
    p_primary_user_id UUID,
    p_secondary_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_sec_phone TEXT;
    v_sec_phone_conf TIMESTAMPTZ;
    v_sec_email TEXT;
    v_sec_email_conf TIMESTAMPTZ;
    v_sec_avatar TEXT;
    v_sec_name TEXT;
    v_sec_has_app_id BOOLEAN := false;
    v_prim_has_app_id BOOLEAN := false;
BEGIN
    IF p_primary_user_id IS NULL OR p_secondary_user_id IS NULL OR p_primary_user_id = p_secondary_user_id THEN
        RETURN true;
    END IF;

    -- Read secondary user details from auth.users
    SELECT phone, phone_confirmed_at, email, email_confirmed_at 
    INTO v_sec_phone, v_sec_phone_conf, v_sec_email, v_sec_email_conf
    FROM auth.users
    WHERE id = p_secondary_user_id;

    SELECT avatar_url, full_name
    INTO v_sec_avatar, v_sec_name
    FROM public.profiles
    WHERE id = p_secondary_user_id;

    SELECT EXISTS (SELECT 1 FROM public.app_identities WHERE id = p_secondary_user_id) INTO v_sec_has_app_id;
    SELECT EXISTS (SELECT 1 FROM public.app_identities WHERE id = p_primary_user_id) INTO v_prim_has_app_id;

    -- Ensure primary exists in app_identities if secondary has 5NF records to transfer
    IF v_sec_has_app_id AND NOT v_prim_has_app_id THEN
        INSERT INTO public.app_identities (id, is_active)
        VALUES (p_primary_user_id, true)
        ON CONFLICT (id) DO NOTHING;

        INSERT INTO public.identity_profiles (identity_id, display_name, avatar_url)
        SELECT p_primary_user_id, COALESCE(NULLIF(display_name, ''), 'User'), avatar_url
        FROM public.identity_profiles
        WHERE identity_id = p_secondary_user_id
        ON CONFLICT (identity_id) DO NOTHING;

        v_prim_has_app_id := true;
    END IF;

    -- 1. Transfer all bills owned by secondary user to primary
    UPDATE public.bills
    SET owner_identity_id = p_primary_user_id
    WHERE owner_identity_id = p_secondary_user_id;

    -- 2. Transfer bill participant links (ignore duplicate (bill_id, name) if primary already listed)
    UPDATE public.bill_people
    SET identity_id = p_primary_user_id
    WHERE identity_id = p_secondary_user_id;

    -- 2b. Transfer 5NF app_identities projection tables when present
    IF v_prim_has_app_id THEN
        -- Phone binding
        IF EXISTS (SELECT 1 FROM public.phone_whatsapp_identities WHERE identity_id = p_secondary_user_id) THEN
            IF NOT EXISTS (SELECT 1 FROM public.phone_whatsapp_identities WHERE identity_id = p_primary_user_id) THEN
                UPDATE public.phone_whatsapp_identities
                SET identity_id = p_primary_user_id
                WHERE identity_id = p_secondary_user_id;
            ELSE
                DELETE FROM public.phone_whatsapp_identities
                WHERE identity_id = p_secondary_user_id;
            END IF;
        END IF;

        -- Telegram binding
        IF to_regclass('public.telegram_accounts') IS NOT NULL
           AND EXISTS (SELECT 1 FROM public.telegram_accounts WHERE identity_id = p_secondary_user_id) THEN
            IF NOT EXISTS (SELECT 1 FROM public.telegram_accounts WHERE identity_id = p_primary_user_id) THEN
                UPDATE public.telegram_accounts
                SET identity_id = p_primary_user_id
                WHERE identity_id = p_secondary_user_id;
            ELSE
                DELETE FROM public.telegram_accounts
                WHERE identity_id = p_secondary_user_id;
            END IF;
        END IF;

        -- Google OAuth binding
        IF EXISTS (SELECT 1 FROM public.google_oauth_accounts WHERE identity_id = p_secondary_user_id) THEN
            IF NOT EXISTS (SELECT 1 FROM public.google_oauth_accounts WHERE identity_id = p_primary_user_id) THEN
                UPDATE public.google_oauth_accounts
                SET identity_id = p_primary_user_id
                WHERE identity_id = p_secondary_user_id;
            ELSE
                DELETE FROM public.google_oauth_accounts
                WHERE identity_id = p_secondary_user_id;
            END IF;
        END IF;

        -- Local credentials
        IF EXISTS (SELECT 1 FROM public.local_credentials WHERE identity_id = p_secondary_user_id) THEN
            IF NOT EXISTS (SELECT 1 FROM public.local_credentials WHERE identity_id = p_primary_user_id) THEN
                UPDATE public.local_credentials
                SET identity_id = p_primary_user_id
                WHERE identity_id = p_secondary_user_id;
            ELSE
                DELETE FROM public.local_credentials
                WHERE identity_id = p_secondary_user_id;
            END IF;
        END IF;

        -- Auth methods & roles
        INSERT INTO public.identity_auth_methods (identity_id, provider_code, linked_at)
        SELECT p_primary_user_id, provider_code, linked_at
        FROM public.identity_auth_methods
        WHERE identity_id = p_secondary_user_id
        ON CONFLICT (identity_id, provider_code) DO NOTHING;
        DELETE FROM public.identity_auth_methods WHERE identity_id = p_secondary_user_id;

        INSERT INTO public.identity_role_assignments (identity_id, role_code, assigned_at)
        SELECT p_primary_user_id, role_code, assigned_at
        FROM public.identity_role_assignments
        WHERE identity_id = p_secondary_user_id
        ON CONFLICT (identity_id, role_code) DO NOTHING;
        DELETE FROM public.identity_role_assignments WHERE identity_id = p_secondary_user_id;

        -- Sessions, challenges, audit logs
        UPDATE public.auth_sessions
        SET identity_id = p_primary_user_id
        WHERE identity_id = p_secondary_user_id;

        UPDATE public.phone_verification_challenges
        SET identity_id = p_primary_user_id
        WHERE identity_id = p_secondary_user_id;

        UPDATE public.cloud_audit_events
        SET identity_id = p_primary_user_id
        WHERE identity_id = p_secondary_user_id;

        UPDATE public.identity_profiles p
        SET avatar_url = COALESCE(p.avatar_url, (SELECT avatar_url FROM public.identity_profiles WHERE identity_id = p_secondary_user_id))
        WHERE p.identity_id = p_primary_user_id;
    END IF;

    -- 2c. Transfer verification history and resequence counts (earliest becomes ACCOUNT_CREATION, rest VERIFICATION)
    IF to_regclass('public.identity_verification_events') IS NOT NULL THEN
        UPDATE public.identity_verification_events
        SET identity_id = p_primary_user_id
        WHERE identity_id = p_secondary_user_id;

        WITH ranked AS (
            SELECT id, ROW_NUMBER() OVER (ORDER BY verified_at ASC, created_at ASC, id ASC) AS rn
            FROM public.identity_verification_events
            WHERE identity_id = p_primary_user_id
        )
        UPDATE public.identity_verification_events ive
        SET verification_count = ranked.rn::INTEGER,
            verification_action = CASE WHEN ranked.rn = 1 THEN 'ACCOUNT_CREATION' ELSE 'VERIFICATION' END
        FROM ranked
        WHERE ive.id = ranked.id;
    END IF;

    -- 3. Delete conflicting provider identities on secondary in auth.identities
    DELETE FROM auth.identities s
    WHERE s.user_id = p_secondary_user_id
      AND EXISTS (
          SELECT 1 FROM auth.identities p
          WHERE p.user_id = p_primary_user_id AND p.provider = s.provider
      );

    -- Transfer remaining identities
    UPDATE auth.identities
    SET user_id = p_primary_user_id
    WHERE user_id = p_secondary_user_id;

    -- 4. Null out secondary user unique constraints before updating primary
    UPDATE auth.users
    SET phone = NULL, email = NULL
    WHERE id = p_secondary_user_id;

    -- Update primary user with secondary's phone / email if missing
    UPDATE auth.users
    SET 
        phone = COALESCE(phone, v_sec_phone),
        phone_confirmed_at = COALESCE(phone_confirmed_at, v_sec_phone_conf),
        email = COALESCE(email, v_sec_email),
        email_confirmed_at = COALESCE(email_confirmed_at, v_sec_email_conf),
        updated_at = clock_timestamp()
    WHERE id = p_primary_user_id;

    -- 5. Update profile
    UPDATE public.profiles
    SET 
        primary_phone = COALESCE(primary_phone, v_sec_phone),
        primary_email = COALESCE(primary_email, v_sec_email),
        avatar_url = COALESCE(avatar_url, v_sec_avatar),
        full_name = CASE
            WHEN (
                COALESCE(TRIM(full_name), '') = ''
                OR LOWER(TRIM(full_name)) IN ('user', 'you', 'guest', 'guest user')
                OR TRIM(full_name) ~* '^User\s+[0-9]{4}$'
                OR TRIM(full_name) ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
                OR TRIM(full_name) ~* '^enc:v[0-9]+:'
            )
            AND NULLIF(TRIM(v_sec_name), '') IS NOT NULL
            AND TRIM(v_sec_name) !~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
            AND LOWER(TRIM(v_sec_name)) NOT IN ('user', 'you', 'guest', 'guest user')
            AND TRIM(v_sec_name) !~* '^enc:v[0-9]+:'
            THEN v_sec_name
            ELSE full_name
        END,
        updated_at = clock_timestamp()
    WHERE id = p_primary_user_id;

    IF to_regclass('public.identity_verification_events') IS NOT NULL THEN
        UPDATE public.profiles p
        SET verification_count = COALESCE((
                SELECT COUNT(*)::INTEGER FROM public.identity_verification_events ive WHERE ive.identity_id = p_primary_user_id
            ), p.verification_count),
            account_created_verified_at = COALESCE((
                SELECT MIN(ive.verified_at) FROM public.identity_verification_events ive WHERE ive.identity_id = p_primary_user_id
            ), p.account_created_verified_at),
            last_verified_at = COALESCE((
                SELECT MAX(ive.verified_at) FROM public.identity_verification_events ive WHERE ive.identity_id = p_primary_user_id
            ), p.last_verified_at)
        WHERE p.id = p_primary_user_id;
    END IF;

    -- 6. Delete secondary user profile, 5NF root identity, and auth records safely
    DELETE FROM public.profiles WHERE id = p_secondary_user_id;
    DELETE FROM public.app_identities WHERE id = p_secondary_user_id;
    DELETE FROM auth.sessions WHERE user_id = p_secondary_user_id;
    DELETE FROM auth.users WHERE id = p_secondary_user_id;

    RETURN true;
END;
$$;

-- 3. Stored Procedure: Lookup / Link Telegram User into auth.users (NEVER auto-registers without Google)
DROP FUNCTION IF EXISTS public.auth_upsert_telegram_user(text, text, bigint, text, uuid);
CREATE OR REPLACE FUNCTION public.auth_upsert_telegram_user(
    p_phone TEXT,
    p_name TEXT DEFAULT NULL,
    p_telegram_user_id BIGINT DEFAULT NULL,
    p_telegram_username TEXT DEFAULT NULL,
    p_current_user_id UUID DEFAULT NULL
)
RETURNS TABLE (
    user_id UUID,
    phone TEXT,
    full_name TEXT,
    is_new_user BOOLEAN,
    is_linked BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
#variable_conflict use_column
DECLARE
    v_user_id UUID;
    v_existing_phone_user UUID;
    v_existing_tg_user UUID;
    v_current_phone TEXT;
    v_current_tg BIGINT;
    v_bound_tg BIGINT;
    v_bound_phone TEXT;
    v_existing_phone_has_primary BOOLEAN := false;
    v_is_new BOOLEAN := false;
    v_is_linked BOOLEAN := false;
    v_clean_p_name TEXT;
    v_existing_profile_name TEXT;
    v_existing_email TEXT;
    v_display_name TEXT;
BEGIN
    v_clean_p_name := NULLIF(TRIM(p_name), '');
    IF v_clean_p_name IS NOT NULL AND (
        v_clean_p_name ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
        OR LOWER(v_clean_p_name) IN ('user', 'you', 'guest', 'guest user')
        OR v_clean_p_name ~* '^User\s+[0-9]{4}$'
        OR v_clean_p_name ~* '^enc:v[0-9]+:'
    ) THEN
        v_clean_p_name := NULL;
    END IF;
    v_display_name := COALESCE(v_clean_p_name, 'User ' || RIGHT(p_phone, 4));

    SELECT u.id INTO v_existing_phone_user
    FROM auth.users u
    WHERE u.phone = p_phone
    LIMIT 1;

    IF v_existing_phone_user IS NULL THEN
        SELECT pr.id INTO v_existing_phone_user
        FROM public.profiles pr
        WHERE pr.primary_phone = p_phone
        LIMIT 1;
    END IF;

    IF p_telegram_user_id IS NOT NULL THEN
        IF to_regclass('public.telegram_accounts') IS NOT NULL THEN
            SELECT ta.identity_id INTO v_existing_tg_user
            FROM public.telegram_accounts ta
            WHERE ta.telegram_user_id = p_telegram_user_id
            LIMIT 1;
        END IF;

        IF v_existing_tg_user IS NULL THEN
            SELECT ai.user_id INTO v_existing_tg_user
            FROM auth.identities ai
            WHERE ai.provider = 'telegram' AND ai.provider_id = p_telegram_user_id::text
            LIMIT 1;
        END IF;
    END IF;

    -- Scenario A: User is already signed in (e.g. via Google) and linking verified Telegram
    IF p_current_user_id IS NOT NULL AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p_current_user_id) THEN
        SELECT COALESCE(NULLIF(TRIM(u.phone), ''), NULLIF(TRIM(p.primary_phone), '')) INTO v_current_phone
        FROM auth.users u
        LEFT JOIN public.profiles p ON p.id = u.id
        WHERE u.id = p_current_user_id;

        IF v_current_phone IS NOT NULL AND v_current_phone <> p_phone THEN
            RAISE EXCEPTION 'ACCOUNT_ALREADY_HAS_PHONE: This account already has phone number % connected. Remove it in Profile Settings first.', v_current_phone;
        END IF;

        IF p_telegram_user_id IS NOT NULL THEN
            IF to_regclass('public.telegram_accounts') IS NOT NULL THEN
                SELECT ta.telegram_user_id INTO v_current_tg
                FROM public.telegram_accounts ta
                WHERE ta.identity_id = p_current_user_id
                LIMIT 1;
            END IF;

            IF v_current_tg IS NULL THEN
                SELECT ai.provider_id::BIGINT INTO v_current_tg
                FROM auth.identities ai
                WHERE ai.user_id = p_current_user_id AND ai.provider = 'telegram' AND ai.provider_id ~ '^[0-9]+$'
                LIMIT 1;
            END IF;

            IF v_current_tg IS NOT NULL AND v_current_tg <> p_telegram_user_id THEN
                RAISE EXCEPTION 'ACCOUNT_ALREADY_HAS_TELEGRAM: This account already has a different Telegram account linked. Remove it in Profile Settings first.';
            END IF;
        END IF;

        IF v_existing_tg_user IS NOT NULL AND v_existing_tg_user <> p_current_user_id THEN
            RAISE EXCEPTION 'TELEGRAM_ALREADY_LINKED: This Telegram account is already linked to another SplitLedger user. One Telegram identity cannot belong to two users.';
        END IF;

        IF v_existing_phone_user IS NOT NULL AND v_existing_phone_user <> p_current_user_id THEN
            SELECT EXISTS (
                SELECT 1 FROM auth.identities ai WHERE ai.user_id = v_existing_phone_user AND ai.provider = 'google'
                UNION ALL
                SELECT 1 FROM auth.users au WHERE au.id = v_existing_phone_user AND COALESCE(TRIM(au.email), '') <> ''
                UNION ALL
                SELECT 1 FROM public.profiles pr WHERE pr.id = v_existing_phone_user AND COALESCE(TRIM(pr.primary_email), '') <> ''
                UNION ALL
                SELECT 1 FROM public.google_oauth_accounts goa WHERE goa.identity_id = v_existing_phone_user
                UNION ALL
                SELECT 1 FROM public.local_credentials lc WHERE lc.identity_id = v_existing_phone_user
            ) INTO v_existing_phone_has_primary;

            IF v_existing_phone_has_primary THEN
                RAISE EXCEPTION 'PHONE_ALREADY_CONNECTED_TO_GOOGLE: Phone number % is already connected to another Google/primary account. One phone number cannot be connected to two Google accounts.', p_phone;
            ELSE
                RAISE EXCEPTION 'TELEGRAM_ALREADY_LINKED: Phone number % is already linked to another SplitLedger account.', p_phone;
            END IF;
        END IF;

        v_user_id := p_current_user_id;
        v_is_linked := true;

        SELECT
            NULLIF(TRIM(COALESCE(
                CASE WHEN COALESCE(TRIM(p.full_name), '') <> ''
                          AND LOWER(TRIM(p.full_name)) NOT IN ('user', 'you', 'guest', 'guest user')
                          AND TRIM(p.full_name) !~* '^User\s+[0-9]{4}$'
                          AND TRIM(p.full_name) !~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
                          AND TRIM(p.full_name) !~* '^enc:v[0-9]+:'
                     THEN TRIM(p.full_name) END,
                CASE WHEN COALESCE(TRIM(u.raw_user_meta_data->>'name'), '') <> ''
                          AND LOWER(TRIM(u.raw_user_meta_data->>'name')) NOT IN ('user', 'you', 'guest', 'guest user')
                          AND TRIM(u.raw_user_meta_data->>'name') !~* '^User\s+[0-9]{4}$'
                          AND TRIM(u.raw_user_meta_data->>'name') !~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
                          AND TRIM(u.raw_user_meta_data->>'name') !~* '^enc:v[0-9]+:'
                     THEN TRIM(u.raw_user_meta_data->>'name') END
            )), ''),
            NULLIF(TRIM(COALESCE(p.primary_email, u.email)), '')
        INTO v_existing_profile_name, v_existing_email
        FROM auth.users u
        LEFT JOIN public.profiles p ON p.id = u.id
        WHERE u.id = v_user_id;

        IF v_existing_profile_name IS NULL AND v_existing_email IS NOT NULL THEN
            v_existing_profile_name := NULLIF(TRIM(INITCAP(REGEXP_REPLACE(
                SPLIT_PART(SPLIT_PART(LOWER(v_existing_email), '@', 1), '+', 1),
                '[._-]+', ' ', 'g'
            ))), '');
            IF v_existing_profile_name IS NOT NULL AND v_existing_profile_name !~ '[a-zA-Z]' THEN
                v_existing_profile_name := NULL;
            END IF;
        END IF;

        v_display_name := COALESCE(v_existing_profile_name, v_clean_p_name, 'User ' || RIGHT(p_phone, 4));

        UPDATE auth.users
        SET phone = p_phone,
            phone_confirmed_at = clock_timestamp(),
            updated_at = clock_timestamp()
        WHERE id = p_current_user_id;

        INSERT INTO auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
        VALUES (
            gen_random_uuid(),
            p_phone,
            p_current_user_id,
            jsonb_build_object('sub', p_phone, 'phone', p_phone, 'telegram_user_id', p_telegram_user_id, 'telegram_username', p_telegram_username),
            'phone',
            clock_timestamp(),
            clock_timestamp(),
            clock_timestamp()
        )
        ON CONFLICT (provider, provider_id) DO UPDATE
        SET user_id = p_current_user_id,
            identity_data = EXCLUDED.identity_data,
            last_sign_in_at = clock_timestamp();

        IF p_telegram_user_id IS NOT NULL THEN
            INSERT INTO auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
            VALUES (
                gen_random_uuid(),
                p_telegram_user_id::text,
                p_current_user_id,
                jsonb_build_object('sub', p_telegram_user_id::text, 'telegram_user_id', p_telegram_user_id, 'telegram_username', p_telegram_username, 'phone', p_phone),
                'telegram',
                clock_timestamp(),
                clock_timestamp(),
                clock_timestamp()
            )
            ON CONFLICT (provider, provider_id) DO UPDATE
            SET identity_data = EXCLUDED.identity_data,
                last_sign_in_at = clock_timestamp(),
                updated_at = clock_timestamp();

            IF to_regclass('public.telegram_accounts') IS NOT NULL THEN
                INSERT INTO public.app_identities (id, is_active)
                VALUES (p_current_user_id, true)
                ON CONFLICT (id) DO NOTHING;

                INSERT INTO public.identity_profiles (identity_id, display_name)
                VALUES (p_current_user_id, v_display_name)
                ON CONFLICT (identity_id) DO NOTHING;

                INSERT INTO public.telegram_accounts (telegram_user_id, identity_id, telegram_username, linked_at, last_sign_in_at)
                VALUES (p_telegram_user_id, p_current_user_id, p_telegram_username, clock_timestamp(), clock_timestamp())
                ON CONFLICT (telegram_user_id) DO UPDATE
                SET telegram_username = COALESCE(EXCLUDED.telegram_username, telegram_accounts.telegram_username),
                    last_sign_in_at = clock_timestamp();

                INSERT INTO public.identity_auth_methods (identity_id, provider_code)
                VALUES (p_current_user_id, 'telegram')
                ON CONFLICT (identity_id, provider_code) DO NOTHING;
            END IF;
        END IF;

        INSERT INTO public.profiles (id, full_name, primary_phone, updated_at)
        VALUES (p_current_user_id, v_display_name, p_phone, clock_timestamp())
        ON CONFLICT (id) DO UPDATE
        SET primary_phone = p_phone,
            full_name = CASE
                WHEN COALESCE(TRIM(profiles.full_name), '') = ''
                     OR LOWER(TRIM(profiles.full_name)) IN ('user', 'you', 'guest', 'guest user')
                     OR TRIM(profiles.full_name) ~* '^User\s+[0-9]{4}$'
                     OR TRIM(profiles.full_name) ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
                     OR TRIM(profiles.full_name) ~* '^enc:v[0-9]+:'
                THEN v_display_name
                ELSE profiles.full_name
            END,
            updated_at = clock_timestamp();

    -- Scenario B: Unauthenticated Telegram login -> STRICT LOOKUP ONLY (Never auto-register!)
    ELSE
        IF v_existing_tg_user IS NOT NULL AND v_existing_phone_user IS NOT NULL AND v_existing_tg_user <> v_existing_phone_user THEN
            RAISE EXCEPTION 'TELEGRAM_IDENTITY_CONFLICT: This Telegram account and phone number belong to different SplitLedger users.';
        END IF;

        v_user_id := COALESCE(v_existing_tg_user, v_existing_phone_user);

        IF v_user_id IS NULL THEN
            RAISE EXCEPTION 'TELEGRAM_NOT_LINKED: This Telegram account isn''t linked to any SplitLedger profile yet. First sign up (or sign in) with Google or Gmail, verify Telegram inside your account, and then sign in anytime with Telegram.';
        END IF;

        IF p_telegram_user_id IS NOT NULL THEN
            SELECT COALESCE(
                (SELECT ta.telegram_user_id FROM public.telegram_accounts ta WHERE ta.identity_id = v_user_id LIMIT 1),
                (SELECT ai.provider_id::BIGINT FROM auth.identities ai WHERE ai.user_id = v_user_id AND ai.provider = 'telegram' AND ai.provider_id ~ '^[0-9]+$' LIMIT 1)
            ) INTO v_bound_tg;

            IF v_bound_tg IS NOT NULL AND v_bound_tg <> p_telegram_user_id THEN
                RAISE EXCEPTION 'TELEGRAM_ACCOUNT_MISMATCH: This phone number is linked to a different Telegram account.';
            END IF;
        END IF;

        SELECT
            COALESCE(NULLIF(TRIM(u.phone), ''), NULLIF(TRIM(p.primary_phone), '')),
            NULLIF(TRIM(COALESCE(
                CASE WHEN COALESCE(TRIM(p.full_name), '') <> ''
                          AND LOWER(TRIM(p.full_name)) NOT IN ('user', 'you', 'guest', 'guest user')
                          AND TRIM(p.full_name) !~* '^User\s+[0-9]{4}$'
                          AND TRIM(p.full_name) !~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
                          AND TRIM(p.full_name) !~* '^enc:v[0-9]+:'
                     THEN TRIM(p.full_name) END,
                CASE WHEN COALESCE(TRIM(u.raw_user_meta_data->>'name'), '') <> ''
                          AND LOWER(TRIM(u.raw_user_meta_data->>'name')) NOT IN ('user', 'you', 'guest', 'guest user')
                          AND TRIM(u.raw_user_meta_data->>'name') !~* '^User\s+[0-9]{4}$'
                          AND TRIM(u.raw_user_meta_data->>'name') !~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
                          AND TRIM(u.raw_user_meta_data->>'name') !~* '^enc:v[0-9]+:'
                     THEN TRIM(u.raw_user_meta_data->>'name') END
            )), ''),
            NULLIF(TRIM(COALESCE(p.primary_email, u.email)), '')
        INTO v_bound_phone, v_existing_profile_name, v_existing_email
        FROM auth.users u
        LEFT JOIN public.profiles p ON p.id = u.id
        WHERE u.id = v_user_id;

        IF v_bound_phone IS NOT NULL AND v_bound_phone <> p_phone THEN
            RAISE EXCEPTION 'TELEGRAM_PHONE_MISMATCH: This Telegram account is linked to a different phone number.';
        END IF;

        IF v_existing_profile_name IS NULL AND v_existing_email IS NOT NULL THEN
            v_existing_profile_name := NULLIF(TRIM(INITCAP(REGEXP_REPLACE(
                SPLIT_PART(SPLIT_PART(LOWER(v_existing_email), '@', 1), '+', 1),
                '[._-]+', ' ', 'g'
            ))), '');
            IF v_existing_profile_name IS NOT NULL AND v_existing_profile_name !~ '[a-zA-Z]' THEN
                v_existing_profile_name := NULL;
            END IF;
        END IF;

        v_display_name := COALESCE(v_existing_profile_name, v_clean_p_name, 'User ' || RIGHT(p_phone, 4));
        v_is_linked := true;

        UPDATE auth.users
        SET phone_confirmed_at = COALESCE(phone_confirmed_at, clock_timestamp()),
            last_sign_in_at = clock_timestamp(),
            updated_at = clock_timestamp()
        WHERE id = v_user_id;

        UPDATE public.profiles
        SET full_name = CASE
                WHEN COALESCE(TRIM(profiles.full_name), '') = ''
                     OR LOWER(TRIM(profiles.full_name)) IN ('user', 'you', 'guest', 'guest user')
                     OR TRIM(profiles.full_name) ~* '^User\s+[0-9]{4}$'
                     OR TRIM(profiles.full_name) ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
                     OR TRIM(profiles.full_name) ~* '^enc:v[0-9]+:'
                THEN v_display_name
                ELSE profiles.full_name
            END,
            updated_at = clock_timestamp()
        WHERE id = v_user_id;

        IF p_telegram_user_id IS NOT NULL THEN
            INSERT INTO auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
            VALUES (
                gen_random_uuid(),
                p_telegram_user_id::text,
                v_user_id,
                jsonb_build_object('sub', p_telegram_user_id::text, 'telegram_user_id', p_telegram_user_id, 'telegram_username', p_telegram_username, 'phone', COALESCE(v_bound_phone, p_phone)),
                'telegram',
                clock_timestamp(),
                clock_timestamp(),
                clock_timestamp()
            )
            ON CONFLICT (provider, provider_id) DO UPDATE
            SET identity_data = EXCLUDED.identity_data,
                last_sign_in_at = clock_timestamp(),
                updated_at = clock_timestamp();

            IF to_regclass('public.telegram_accounts') IS NOT NULL THEN
                INSERT INTO public.app_identities (id, is_active)
                VALUES (v_user_id, true)
                ON CONFLICT (id) DO NOTHING;

                INSERT INTO public.identity_profiles (identity_id, display_name)
                VALUES (v_user_id, v_display_name)
                ON CONFLICT (identity_id) DO NOTHING;

                INSERT INTO public.telegram_accounts (telegram_user_id, identity_id, telegram_username, linked_at, last_sign_in_at)
                VALUES (p_telegram_user_id, v_user_id, p_telegram_username, clock_timestamp(), clock_timestamp())
                ON CONFLICT (telegram_user_id) DO UPDATE
                SET telegram_username = COALESCE(EXCLUDED.telegram_username, telegram_accounts.telegram_username),
                    last_sign_in_at = clock_timestamp();

                INSERT INTO public.identity_auth_methods (identity_id, provider_code)
                VALUES (v_user_id, 'telegram')
                ON CONFLICT (identity_id, provider_code) DO NOTHING;
            END IF;
        END IF;
    END IF;

    INSERT INTO auth.sessions (id, user_id, created_at, updated_at)
    VALUES (gen_random_uuid(), v_user_id, clock_timestamp(), clock_timestamp());

    RETURN QUERY
    SELECT
        v_user_id,
        COALESCE(v_bound_phone, p_phone),
        v_display_name,
        v_is_new,
        v_is_linked;
END;
$$;

-- 4. Stored Procedure: Upsert Google User into auth.users (Primary Registration + Legacy UUID Preservation)
DROP FUNCTION IF EXISTS public.auth_upsert_google_user(text, text, text, text, uuid);
DROP FUNCTION IF EXISTS public.auth_upsert_google_user(text, text, text, text, uuid, boolean);
CREATE OR REPLACE FUNCTION public.auth_upsert_google_user(
    p_google_sub TEXT,
    p_email TEXT,
    p_name TEXT DEFAULT NULL,
    p_avatar_url TEXT DEFAULT NULL,
    p_current_user_id UUID DEFAULT NULL,
    p_confirm_merge BOOLEAN DEFAULT false
)
RETURNS TABLE (
    user_id UUID,
    email TEXT,
    full_name TEXT,
    avatar_url TEXT,
    is_new_user BOOLEAN,
    is_linked BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
#variable_conflict use_column
DECLARE
    v_user_id UUID;
    v_existing_identity_user UUID;
    v_existing_email_user UUID;
    v_merge_source UUID;
    v_current_google_sub TEXT;
    v_is_new BOOLEAN := false;
    v_is_linked BOOLEAN := false;
    v_clean_email TEXT;
    v_raw_name TEXT;
    v_clean_name TEXT;
    v_email_derived_name TEXT;
    v_effective_name TEXT;
    v_saved_name TEXT;
BEGIN
    v_clean_email := LOWER(TRIM(p_email));
    v_raw_name := NULLIF(TRIM(p_name), '');

    IF v_raw_name IS NULL
       OR LOWER(v_raw_name) = v_clean_email
       OR v_raw_name ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
       OR LOWER(v_raw_name) IN ('user', 'you', 'guest', 'guest user')
       OR v_raw_name ~* '^User\s+[0-9]{4}$'
       OR v_raw_name ~* '^enc:v[0-9]+:'
    THEN
        v_clean_name := NULL;
    ELSE
        v_clean_name := LEFT(v_raw_name, 120);
    END IF;

    v_email_derived_name := NULLIF(TRIM(INITCAP(REGEXP_REPLACE(
        SPLIT_PART(SPLIT_PART(v_clean_email, '@', 1), '+', 1),
        '[._-]+', ' ', 'g'
    ))), '');
    IF v_email_derived_name IS NOT NULL AND v_email_derived_name !~ '[a-zA-Z]' THEN
        v_email_derived_name := NULL;
    END IF;
    v_effective_name := COALESCE(v_clean_name, v_email_derived_name, 'Google User');

    SELECT i.user_id INTO v_existing_identity_user
    FROM auth.identities i
    WHERE i.provider = 'google' AND i.provider_id = p_google_sub
    LIMIT 1;

    SELECT u.id INTO v_existing_email_user
    FROM auth.users u
    WHERE LOWER(u.email) = v_clean_email
    LIMIT 1;

    -- Scenario A: User is already signed in (e.g. legacy Telegram user) linking Google onto their existing UUID
    IF p_current_user_id IS NOT NULL AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p_current_user_id) THEN
        SELECT i.provider_id INTO v_current_google_sub
        FROM auth.identities i
        WHERE i.user_id = p_current_user_id AND i.provider = 'google'
        LIMIT 1;

        IF v_current_google_sub IS NULL THEN
            SELECT g.google_sub INTO v_current_google_sub
            FROM public.google_oauth_accounts g
            WHERE g.identity_id = p_current_user_id
            LIMIT 1;
        END IF;

        IF v_current_google_sub IS NOT NULL AND v_current_google_sub <> p_google_sub THEN
            RAISE EXCEPTION 'ACCOUNT_ALREADY_HAS_GOOGLE: This account already has a connected Google account. One phone number cannot be connected to two Google accounts.';
        END IF;

        v_merge_source := COALESCE(
            CASE WHEN v_existing_identity_user IS NOT NULL AND v_existing_identity_user <> p_current_user_id THEN v_existing_identity_user END,
            CASE WHEN v_existing_email_user IS NOT NULL AND v_existing_email_user <> p_current_user_id THEN v_existing_email_user END
        );

        IF v_merge_source IS NOT NULL THEN
            IF EXISTS (
                SELECT 1 FROM auth.users au WHERE au.id = v_merge_source AND COALESCE(TRIM(au.phone), '') <> ''
                UNION ALL
                SELECT 1 FROM public.phone_whatsapp_identities pwi WHERE pwi.identity_id = v_merge_source
            ) THEN
                RAISE EXCEPTION 'GOOGLE_ALREADY_HAS_PHONE: This Google account is already connected to another phone number.';
            END IF;

            IF NOT p_confirm_merge THEN
                RAISE EXCEPTION 'DUPLICATE_GOOGLE_ACCOUNT: This Google account already exists as a separate account without Telegram linked. Confirm safe merge to combine it into your current SplitLedger account.';
            END IF;
        END IF;

        v_user_id := p_current_user_id;
        v_is_linked := true;

        IF v_merge_source IS NOT NULL THEN
            PERFORM public.auth_merge_accounts(p_current_user_id, v_merge_source);
            UPDATE auth.users
            SET email = COALESCE(email, v_clean_email),
                email_confirmed_at = COALESCE(email_confirmed_at, clock_timestamp()),
                raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object(
                    'name', v_effective_name,
                    'email', v_clean_email,
                    'avatar_url', COALESCE(p_avatar_url, raw_user_meta_data->>'avatar_url')
                ),
                updated_at = clock_timestamp()
            WHERE id = p_current_user_id;
        ELSE
            UPDATE auth.users
            SET email = v_clean_email,
                email_confirmed_at = clock_timestamp(),
                raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object(
                    'name', v_effective_name,
                    'email', v_clean_email,
                    'avatar_url', COALESCE(p_avatar_url, raw_user_meta_data->>'avatar_url')
                ),
                updated_at = clock_timestamp()
            WHERE id = p_current_user_id;
        END IF;

        INSERT INTO auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
        VALUES (
            gen_random_uuid(),
            p_google_sub,
            p_current_user_id,
            jsonb_build_object('sub', p_google_sub, 'email', v_clean_email, 'name', v_effective_name),
            'google',
            clock_timestamp(),
            clock_timestamp(),
            clock_timestamp()
        )
        ON CONFLICT (provider, provider_id) DO UPDATE
        SET user_id = p_current_user_id,
            identity_data = EXCLUDED.identity_data,
            last_sign_in_at = clock_timestamp();

        INSERT INTO public.profiles (id, full_name, avatar_url, primary_email, updated_at)
        VALUES (p_current_user_id, v_effective_name, p_avatar_url, v_clean_email, clock_timestamp())
        ON CONFLICT (id) DO UPDATE
        SET primary_email = v_clean_email,
            avatar_url = COALESCE(p_avatar_url, profiles.avatar_url),
            full_name = CASE
                WHEN v_clean_name IS NOT NULL THEN v_clean_name
                WHEN v_current_google_sub IS NULL AND v_email_derived_name IS NOT NULL THEN v_email_derived_name
                WHEN COALESCE(TRIM(profiles.full_name), '') = ''
                     OR LOWER(TRIM(profiles.full_name)) IN ('user', 'you', 'guest', 'guest user')
                     OR TRIM(profiles.full_name) ~* '^User\s+[0-9]{4}$'
                     OR TRIM(profiles.full_name) ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
                     OR TRIM(profiles.full_name) ~* '^enc:v[0-9]+:'
                THEN v_effective_name
                ELSE profiles.full_name
            END,
            updated_at = clock_timestamp();

    -- Scenario B: Google identity already linked to a user
    ELSIF v_existing_identity_user IS NOT NULL THEN
        v_user_id := v_existing_identity_user;

        UPDATE auth.users
        SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || CASE
                WHEN v_clean_name IS NOT NULL THEN jsonb_build_object('name', v_clean_name)
                ELSE '{}'::jsonb
            END,
            last_sign_in_at = clock_timestamp(),
            updated_at = clock_timestamp()
        WHERE id = v_user_id;

        UPDATE public.profiles
        SET avatar_url = COALESCE(p_avatar_url, profiles.avatar_url),
            primary_email = COALESCE(v_clean_email, profiles.primary_email),
            full_name = CASE
                WHEN v_clean_name IS NOT NULL THEN v_clean_name
                WHEN COALESCE(TRIM(profiles.full_name), '') = ''
                     OR LOWER(TRIM(profiles.full_name)) IN ('user', 'you', 'guest', 'guest user')
                     OR TRIM(profiles.full_name) ~* '^User\s+[0-9]{4}$'
                     OR TRIM(profiles.full_name) ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
                     OR TRIM(profiles.full_name) ~* '^enc:v[0-9]+:'
                THEN v_effective_name
                ELSE profiles.full_name
            END,
            updated_at = clock_timestamp()
        WHERE id = v_user_id;

    -- Scenario C: User with matching verified email exists
    ELSIF v_existing_email_user IS NOT NULL THEN
        v_user_id := v_existing_email_user;
        v_is_linked := true;

        UPDATE auth.users
        SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || CASE
                WHEN v_clean_name IS NOT NULL THEN jsonb_build_object('name', v_clean_name)
                ELSE '{}'::jsonb
            END,
            last_sign_in_at = clock_timestamp(),
            updated_at = clock_timestamp()
        WHERE id = v_user_id;

        INSERT INTO auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
        VALUES (
            gen_random_uuid(),
            p_google_sub,
            v_user_id,
            jsonb_build_object('sub', p_google_sub, 'email', v_clean_email, 'name', v_effective_name),
            'google',
            clock_timestamp(),
            clock_timestamp(),
            clock_timestamp()
        )
        ON CONFLICT (provider, provider_id) DO UPDATE
        SET user_id = v_user_id,
            identity_data = EXCLUDED.identity_data,
            last_sign_in_at = clock_timestamp();

        UPDATE public.profiles
        SET avatar_url = COALESCE(p_avatar_url, profiles.avatar_url),
            primary_email = v_clean_email,
            full_name = CASE
                WHEN v_clean_name IS NOT NULL THEN v_clean_name
                WHEN COALESCE(TRIM(profiles.full_name), '') = ''
                     OR LOWER(TRIM(profiles.full_name)) IN ('user', 'you', 'guest', 'guest user')
                     OR TRIM(profiles.full_name) ~* '^User\s+[0-9]{4}$'
                     OR TRIM(profiles.full_name) ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'
                     OR TRIM(profiles.full_name) ~* '^enc:v[0-9]+:'
                THEN v_effective_name
                ELSE profiles.full_name
            END,
            updated_at = clock_timestamp()
        WHERE id = v_user_id;

    -- Scenario D: Brand new Google primary user (or initial sync for newly minted p_current_user_id)
    ELSE
        v_user_id := COALESCE(p_current_user_id, gen_random_uuid());
        v_is_new := true;

        INSERT INTO auth.users (
            id, instance_id, aud, role, email, email_confirmed_at,
            raw_app_meta_data, raw_user_meta_data, created_at, updated_at, last_sign_in_at
        ) VALUES (
            v_user_id,
            '00000000-0000-0000-0000-000000000000',
            'authenticated',
            'authenticated',
            v_clean_email,
            clock_timestamp(),
            jsonb_build_object('provider', 'google', 'providers', jsonb_build_array('google')),
            jsonb_build_object('name', v_effective_name, 'email', v_clean_email, 'avatar_url', p_avatar_url),
            clock_timestamp(),
            clock_timestamp(),
            clock_timestamp()
        );

        INSERT INTO auth.identities (
            id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
        ) VALUES (
            gen_random_uuid(),
            p_google_sub,
            v_user_id,
            jsonb_build_object('sub', p_google_sub, 'email', v_clean_email, 'name', v_effective_name),
            'google',
            clock_timestamp(),
            clock_timestamp(),
            clock_timestamp()
        )
        ON CONFLICT (provider, provider_id) DO UPDATE
        SET user_id = v_user_id,
            identity_data = EXCLUDED.identity_data,
            last_sign_in_at = clock_timestamp();

        INSERT INTO public.profiles (id, full_name, avatar_url, primary_email, created_at, updated_at)
        VALUES (v_user_id, v_effective_name, p_avatar_url, v_clean_email, clock_timestamp(), clock_timestamp())
        ON CONFLICT (id) DO NOTHING;
    END IF;

    INSERT INTO auth.sessions (
        id, user_id, created_at, updated_at
    ) VALUES (
        gen_random_uuid(), v_user_id, clock_timestamp(), clock_timestamp()
    );

    SELECT NULLIF(TRIM(pr.full_name), '') INTO v_saved_name
    FROM public.profiles pr
    WHERE pr.id = v_user_id;

    RETURN QUERY
    SELECT 
        v_user_id,
        v_clean_email,
        COALESCE(v_saved_name, v_effective_name),
        p_avatar_url,
        v_is_new,
        v_is_linked;
END;
$$;

COMMIT;
