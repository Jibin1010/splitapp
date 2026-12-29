-- =============================================================================
-- SplitLedger: Google Primary Registration & Mandatory Linked Telegram Architecture
-- Principle:
--   One person -> One Google identity -> One linked Telegram identity -> One SplitLedger UUID
-- Rules:
--   1. Google creates the primary user identity.
--   2. Telegram must be verified before it is linked.
--   3. Both identities must point to the same user UUID (Google=google_sub, Telegram=telegram_user_id).
--   4. Telegram login must look up an existing linked identity (never auto-register).
--   5. If no linked identity exists, reject login with TELEGRAM_NOT_LINKED.
--   6. Never allow one Telegram identity to belong to two users or silently transfer it.
--   7. Legacy Telegram-only users preserve their existing UUID when attaching Google,
--      and duplicate empty accounts require explicit safe merge confirmation (p_confirm_merge = true).
-- =============================================================================

BEGIN;

-- 1. Register canonical 'telegram' auth provider
INSERT INTO public.auth_providers (provider_code, provider_name, is_enabled)
VALUES ('telegram', 'Telegram Linked Login', true)
ON CONFLICT (provider_code) DO UPDATE
SET provider_name = EXCLUDED.provider_name, is_enabled = true;

-- 2. Dedicated 5NF projection keyed by verified Telegram User ID (stable identity key)
CREATE TABLE IF NOT EXISTS public.telegram_accounts (
    telegram_user_id BIGINT PRIMARY KEY,
    identity_id UUID NOT NULL REFERENCES public.app_identities(id) ON DELETE CASCADE,
    telegram_username TEXT,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    last_sign_in_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT uq_telegram_identity UNIQUE (identity_id)
);

CREATE INDEX IF NOT EXISTS idx_telegram_accounts_identity ON public.telegram_accounts(identity_id);

ALTER TABLE public.telegram_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_accounts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_accounts FROM anon, authenticated, public;

ALTER TABLE public.phone_verification_challenges
    ADD COLUMN IF NOT EXISTS failure_code VARCHAR(64),
    ADD COLUMN IF NOT EXISTS failure_reason TEXT;

-- 3. Backfill existing verified Telegram users into public.telegram_accounts & auth.identities(provider='telegram')
INSERT INTO public.app_identities (id, is_active)
SELECT u.id, true
FROM auth.users u
WHERE NOT EXISTS (SELECT 1 FROM public.app_identities ai WHERE ai.id = u.id)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.identity_profiles (identity_id, display_name, avatar_url)
SELECT
    u.id,
    COALESCE(NULLIF(TRIM(p.full_name), ''), 'User'),
    p.avatar_url
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
WHERE EXISTS (SELECT 1 FROM public.app_identities ai WHERE ai.id = u.id)
  AND NOT EXISTS (SELECT 1 FROM public.identity_profiles ip WHERE ip.identity_id = u.id)
ON CONFLICT (identity_id) DO NOTHING;

INSERT INTO public.telegram_accounts (telegram_user_id, identity_id, telegram_username, linked_at, last_sign_in_at)
SELECT
    (ai.identity_data->>'telegram_user_id')::BIGINT,
    ai.user_id,
    NULLIF(TRIM(ai.identity_data->>'telegram_username'), ''),
    COALESCE(ai.created_at, clock_timestamp()),
    COALESCE(ai.last_sign_in_at, clock_timestamp())
FROM auth.identities ai
WHERE ai.provider = 'phone'
  AND (ai.identity_data->>'telegram_user_id') ~ '^[0-9]+$'
  AND EXISTS (SELECT 1 FROM public.app_identities app WHERE app.id = ai.user_id)
ON CONFLICT DO NOTHING;

INSERT INTO public.identity_auth_methods (identity_id, provider_code)
SELECT ta.identity_id, 'telegram'
FROM public.telegram_accounts ta
ON CONFLICT (identity_id, provider_code) DO NOTHING;

INSERT INTO auth.identities (
    id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
)
SELECT
    gen_random_uuid(),
    (ai.identity_data->>'telegram_user_id'),
    ai.user_id,
    jsonb_build_object(
        'sub', (ai.identity_data->>'telegram_user_id'),
        'telegram_user_id', (ai.identity_data->>'telegram_user_id')::BIGINT,
        'telegram_username', ai.identity_data->>'telegram_username',
        'phone', COALESCE(ai.identity_data->>'phone', ai.provider_id)
    ),
    'telegram',
    COALESCE(ai.last_sign_in_at, clock_timestamp()),
    COALESCE(ai.created_at, clock_timestamp()),
    clock_timestamp()
FROM auth.identities ai
WHERE ai.provider = 'phone'
  AND (ai.identity_data->>'telegram_user_id') ~ '^[0-9]+$'
ON CONFLICT (provider, provider_id) DO NOTHING;

-- 4. Drop older function signatures before recreating with expanded parameters
DROP FUNCTION IF EXISTS public.cloud_link_phone_identity(text, uuid);
DROP FUNCTION IF EXISTS public.cloud_link_phone_identity(character varying, uuid);
DROP FUNCTION IF EXISTS public.cloud_link_phone_identity(text, uuid, bigint, text);
DROP FUNCTION IF EXISTS public.cloud_authenticate_google(character varying, text, text, text, jsonb, uuid);
DROP FUNCTION IF EXISTS public.cloud_authenticate_google(character varying, text, text, text, jsonb, uuid, boolean);
DROP FUNCTION IF EXISTS public.auth_upsert_google_user(text, text, text, text, uuid);
DROP FUNCTION IF EXISTS public.auth_upsert_google_user(text, text, text, text, uuid, boolean);

-- 5. Safe Account Merge (transfers telegram_accounts & all 5NF/auth relations onto primary UUID)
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

    -- Transfer bills & participant assignments
    UPDATE public.bills
    SET owner_identity_id = p_primary_user_id
    WHERE owner_identity_id = p_secondary_user_id;

    UPDATE public.bill_people
    SET identity_id = p_primary_user_id
    WHERE identity_id = p_secondary_user_id;

    -- Transfer 5NF projections
    IF v_prim_has_app_id THEN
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

        IF EXISTS (SELECT 1 FROM public.telegram_accounts WHERE identity_id = p_secondary_user_id) THEN
            IF NOT EXISTS (SELECT 1 FROM public.telegram_accounts WHERE identity_id = p_primary_user_id) THEN
                UPDATE public.telegram_accounts
                SET identity_id = p_primary_user_id
                WHERE identity_id = p_secondary_user_id;
            ELSE
                DELETE FROM public.telegram_accounts
                WHERE identity_id = p_secondary_user_id;
            END IF;
        END IF;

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

    -- Transfer verification history and resequence counts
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

    -- Deduplicate & transfer auth.identities
    DELETE FROM auth.identities s
    WHERE s.user_id = p_secondary_user_id
      AND EXISTS (
          SELECT 1 FROM auth.identities p
          WHERE p.user_id = p_primary_user_id AND p.provider = s.provider
      );

    UPDATE auth.identities
    SET user_id = p_primary_user_id
    WHERE user_id = p_secondary_user_id;

    -- Release unique constraints on secondary auth.users before copying onto primary
    UPDATE auth.users
    SET phone = NULL, email = NULL
    WHERE id = p_secondary_user_id;

    UPDATE auth.users
    SET
        phone = COALESCE(phone, v_sec_phone),
        phone_confirmed_at = COALESCE(phone_confirmed_at, v_sec_phone_conf),
        email = COALESCE(email, v_sec_email),
        email_confirmed_at = COALESCE(email_confirmed_at, v_sec_email_conf),
        updated_at = clock_timestamp()
    WHERE id = p_primary_user_id;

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

    DELETE FROM public.profiles WHERE id = p_secondary_user_id;
    DELETE FROM public.app_identities WHERE id = p_secondary_user_id;
    DELETE FROM auth.sessions WHERE user_id = p_secondary_user_id;
    DELETE FROM auth.users WHERE id = p_secondary_user_id;

    RETURN true;
END;
$$;

-- 6. Google OAuth 5NF Authentication + Legacy UUID Preservation + Explicit Duplicate Merge Guard
CREATE OR REPLACE FUNCTION public.cloud_authenticate_google(
    p_google_sub character varying,
    p_email text,
    p_name text,
    p_avatar_url text,
    p_raw_profile jsonb DEFAULT '{}'::jsonb,
    p_current_identity_id uuid DEFAULT NULL::uuid,
    p_confirm_merge boolean DEFAULT false
)
RETURNS TABLE(identity_id uuid, display_name text, email text, avatar_url text, is_new_user boolean, is_linked boolean)
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
#variable_conflict use_column
DECLARE
    v_identity_id UUID;
    v_existing_sub_owner UUID;
    v_existing_email_owner UUID;
    v_conflict_owner UUID;
    v_current_google_sub TEXT;
    v_other_has_phone BOOLEAN := false;
    v_is_new BOOLEAN := false;
    v_is_linked BOOLEAN := false;
BEGIN
    IF p_current_identity_id IS NOT NULL THEN
        SELECT g.google_sub INTO v_current_google_sub
        FROM public.google_oauth_accounts g
        WHERE g.identity_id = p_current_identity_id
        LIMIT 1;

        IF v_current_google_sub IS NULL THEN
            SELECT i.provider_id INTO v_current_google_sub
            FROM auth.identities i
            WHERE i.user_id = p_current_identity_id AND i.provider = 'google'
            LIMIT 1;
        END IF;

        IF v_current_google_sub IS NOT NULL AND v_current_google_sub <> p_google_sub THEN
            RAISE EXCEPTION 'ACCOUNT_ALREADY_HAS_GOOGLE: This account is already connected to a Google account. One phone number cannot be connected to two Google accounts.';
        END IF;
    END IF;

    SELECT g.identity_id INTO v_existing_sub_owner
    FROM public.google_oauth_accounts g
    WHERE g.google_sub = p_google_sub
    LIMIT 1;

    SELECT c.identity_id INTO v_existing_email_owner
    FROM public.local_credentials c
    WHERE LOWER(c.email) = LOWER(p_email)
    LIMIT 1;

    IF v_existing_email_owner IS NULL THEN
        SELECT g.identity_id INTO v_existing_email_owner
        FROM public.google_oauth_accounts g
        WHERE LOWER(g.email) = LOWER(p_email)
        LIMIT 1;
    END IF;

    v_conflict_owner := COALESCE(v_existing_sub_owner, v_existing_email_owner);

    -- Mode A: Authenticated user linking Google onto their existing UUID (e.g. legacy Telegram user)
    IF p_current_identity_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.app_identities WHERE id = p_current_identity_id)
           AND EXISTS (SELECT 1 FROM auth.users WHERE id = p_current_identity_id) THEN
            INSERT INTO public.app_identities (id, is_active) VALUES (p_current_identity_id, true) ON CONFLICT (id) DO NOTHING;
            INSERT INTO public.identity_profiles (identity_id, display_name, avatar_url)
            VALUES (p_current_identity_id, COALESCE(NULLIF(p_name, ''), 'User'), p_avatar_url)
            ON CONFLICT (identity_id) DO NOTHING;
        END IF;

        IF v_conflict_owner IS NOT NULL AND v_conflict_owner <> p_current_identity_id THEN
            SELECT EXISTS (
                SELECT 1 FROM public.phone_whatsapp_identities pwi WHERE pwi.identity_id = v_conflict_owner
                UNION ALL
                SELECT 1 FROM public.telegram_accounts ta WHERE ta.identity_id = v_conflict_owner
                UNION ALL
                SELECT 1 FROM auth.users au WHERE au.id = v_conflict_owner AND COALESCE(TRIM(au.phone), '') <> ''
            ) INTO v_other_has_phone;

            IF v_other_has_phone THEN
                RAISE EXCEPTION 'GOOGLE_ALREADY_HAS_PHONE: This Google account is already connected to another Telegram/phone account.';
            END IF;

            IF NOT p_confirm_merge THEN
                RAISE EXCEPTION 'DUPLICATE_GOOGLE_ACCOUNT: This Google account already exists as a separate account without Telegram linked. Confirm safe merge to combine it into your current SplitLedger account.';
            END IF;

            -- Explicit confirmed merge: attach duplicate onto p_current_identity_id, preserving legacy UUID
            PERFORM public.auth_merge_accounts(p_current_identity_id, v_conflict_owner);
        END IF;

        v_identity_id := p_current_identity_id;
        v_is_linked := true;

        INSERT INTO public.identity_auth_methods (identity_id, provider_code)
        VALUES (v_identity_id, 'google_oauth')
        ON CONFLICT (identity_id, provider_code) DO NOTHING;

        INSERT INTO public.google_oauth_accounts (google_sub, identity_id, email, email_verified, raw_profile)
        VALUES (p_google_sub, v_identity_id, p_email, true, p_raw_profile)
        ON CONFLICT (google_sub) DO UPDATE
        SET identity_id = v_identity_id,
            email = p_email,
            last_sign_in_at = clock_timestamp(),
            raw_profile = p_raw_profile;

        UPDATE public.identity_profiles ip
        SET display_name = COALESCE(NULLIF(TRIM(p_name), ''), ip.display_name),
            avatar_url = COALESCE(p_avatar_url, ip.avatar_url),
            updated_at = clock_timestamp()
        WHERE ip.identity_id = v_identity_id;

    -- Mode B: Returning Google user
    ELSIF v_existing_sub_owner IS NOT NULL THEN
        v_identity_id := v_existing_sub_owner;

        UPDATE public.identity_profiles ip
        SET display_name = COALESCE(NULLIF(TRIM(p_name), ''), ip.display_name),
            avatar_url = COALESCE(p_avatar_url, ip.avatar_url),
            updated_at = clock_timestamp()
        WHERE ip.identity_id = v_identity_id;

        UPDATE public.google_oauth_accounts goa
        SET email = p_email,
            last_sign_in_at = clock_timestamp(),
            raw_profile = p_raw_profile
        WHERE goa.google_sub = p_google_sub;

    -- Mode C: Existing local credential email or brand new Google primary registration
    ELSE
        IF v_existing_email_owner IS NOT NULL THEN
            v_identity_id := v_existing_email_owner;
            v_is_linked := true;

            UPDATE public.identity_profiles ip
            SET display_name = COALESCE(NULLIF(TRIM(p_name), ''), ip.display_name),
                avatar_url = COALESCE(p_avatar_url, ip.avatar_url),
                updated_at = clock_timestamp()
            WHERE ip.identity_id = v_identity_id;
        ELSE
            INSERT INTO public.app_identities (is_active)
            VALUES (true)
            RETURNING id INTO v_identity_id;

            INSERT INTO public.identity_profiles (identity_id, display_name, avatar_url)
            VALUES (v_identity_id, COALESCE(NULLIF(TRIM(p_name), ''), 'User'), p_avatar_url);

            INSERT INTO public.identity_role_assignments (identity_id, role_code)
            VALUES (v_identity_id, 'user')
            ON CONFLICT DO NOTHING;

            v_is_new := true;
        END IF;

        INSERT INTO public.identity_auth_methods (identity_id, provider_code)
        VALUES (v_identity_id, 'google_oauth')
        ON CONFLICT (identity_id, provider_code) DO NOTHING;

        INSERT INTO public.google_oauth_accounts (google_sub, identity_id, email, email_verified, raw_profile)
        VALUES (p_google_sub, v_identity_id, p_email, true, p_raw_profile)
        ON CONFLICT (google_sub) DO UPDATE
        SET identity_id = v_identity_id,
            email = p_email,
            last_sign_in_at = clock_timestamp(),
            raw_profile = p_raw_profile;
    END IF;

    INSERT INTO public.cloud_audit_events (identity_id, event_type, metadata)
    VALUES (
        v_identity_id,
        CASE WHEN v_is_linked THEN 'GOOGLE_ACCOUNT_LINKED' ELSE 'GOOGLE_LOGIN_SUCCESS' END,
        jsonb_build_object('google_sub', p_google_sub, 'is_new', v_is_new, 'is_linked', v_is_linked)
    );

    RETURN QUERY
    SELECT
        v_identity_id,
        p.display_name,
        p_email,
        p.avatar_url,
        v_is_new,
        v_is_linked
    FROM public.identity_profiles p
    WHERE p.identity_id = v_identity_id;
END;
$function$;

-- 7. Google Native auth.users Upsert (creates primary account OR attaches to legacy Telegram UUID)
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

    -- Scenario A: Authenticated existing user (e.g. legacy Telegram user) linking Google onto their existing UUID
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
                UNION ALL
                SELECT 1 FROM public.telegram_accounts ta WHERE ta.identity_id = v_merge_source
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

    -- Scenario B: Google identity already exists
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

    -- Scenario C: Matching email already exists in auth.users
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

    INSERT INTO auth.sessions (id, user_id, created_at, updated_at)
    VALUES (gen_random_uuid(), v_user_id, clock_timestamp(), clock_timestamp());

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

-- 8. Telegram & Phone 5NF Link/Lookup Stored Procedure
-- Never auto-registers without Google; never silently transfers Telegram across users!
CREATE OR REPLACE FUNCTION public.cloud_link_phone_identity(
    p_phone text,
    p_target_identity_id uuid DEFAULT NULL::uuid,
    p_telegram_user_id bigint DEFAULT NULL::bigint,
    p_telegram_username text DEFAULT NULL::text
)
RETURNS TABLE(identity_id uuid, phone_number text, is_linked boolean, is_merged boolean)
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
#variable_conflict use_column
DECLARE
    v_identity_id UUID;
    v_is_linked BOOLEAN := false;
    v_is_merged BOOLEAN := false;
    v_existing_phone_identity UUID;
    v_existing_tg_identity UUID;
    v_target_existing_phone TEXT;
    v_target_existing_tg BIGINT;
    v_existing_has_primary BOOLEAN := false;
    v_bound_phone TEXT;
    v_bound_tg BIGINT;
BEGIN
    SELECT p.identity_id INTO v_existing_phone_identity
    FROM public.phone_whatsapp_identities p
    WHERE p.e164_phone = p_phone
    LIMIT 1;

    IF p_telegram_user_id IS NOT NULL THEN
        SELECT t.identity_id INTO v_existing_tg_identity
        FROM public.telegram_accounts t
        WHERE t.telegram_user_id = p_telegram_user_id
        LIMIT 1;
    END IF;

    IF p_target_identity_id IS NOT NULL THEN
        -- Ensure target exists in app_identities if it exists in auth.users
        IF NOT EXISTS (SELECT 1 FROM public.app_identities WHERE id = p_target_identity_id)
           AND EXISTS (SELECT 1 FROM auth.users WHERE id = p_target_identity_id) THEN
            INSERT INTO public.app_identities (id, is_active) VALUES (p_target_identity_id, true) ON CONFLICT (id) DO NOTHING;
            INSERT INTO public.identity_profiles (identity_id, display_name)
            VALUES (p_target_identity_id, 'User')
            ON CONFLICT (identity_id) DO NOTHING;
        END IF;

        -- Rule: 1 account cannot bind 2 phone numbers
        SELECT p.e164_phone INTO v_target_existing_phone
        FROM public.phone_whatsapp_identities p
        WHERE p.identity_id = p_target_identity_id
        LIMIT 1;

        IF v_target_existing_phone IS NOT NULL AND v_target_existing_phone <> p_phone THEN
            RAISE EXCEPTION 'ACCOUNT_ALREADY_HAS_PHONE: This account already has a phone number linked. Remove it in Profile Settings before linking a new number.';
        END IF;

        -- Rule: 1 account cannot bind 2 Telegram accounts
        IF p_telegram_user_id IS NOT NULL THEN
            SELECT t.telegram_user_id INTO v_target_existing_tg
            FROM public.telegram_accounts t
            WHERE t.identity_id = p_target_identity_id
            LIMIT 1;

            IF v_target_existing_tg IS NOT NULL AND v_target_existing_tg <> p_telegram_user_id THEN
                RAISE EXCEPTION 'ACCOUNT_ALREADY_HAS_TELEGRAM: This account already has a different Telegram account linked. Remove it in Profile Settings first.';
            END IF;
        END IF;

        -- Rule 6: Never allow one Telegram ID to belong to two users or silently transfer it
        IF v_existing_tg_identity IS NOT NULL AND v_existing_tg_identity <> p_target_identity_id THEN
            RAISE EXCEPTION 'TELEGRAM_ALREADY_LINKED: This Telegram account is already linked to another SplitLedger user. One Telegram identity cannot belong to two users.';
        END IF;

        -- Rule 6: Never allow one phone number to belong to two users or silently transfer it
        IF v_existing_phone_identity IS NOT NULL AND v_existing_phone_identity <> p_target_identity_id THEN
            SELECT EXISTS (
                SELECT 1 FROM public.google_oauth_accounts goa WHERE goa.identity_id = v_existing_phone_identity
                UNION ALL
                SELECT 1 FROM public.local_credentials lc WHERE lc.identity_id = v_existing_phone_identity
                UNION ALL
                SELECT 1 FROM auth.identities ai WHERE ai.user_id = v_existing_phone_identity AND ai.provider = 'google'
                UNION ALL
                SELECT 1 FROM auth.users au WHERE au.id = v_existing_phone_identity AND COALESCE(TRIM(au.email), '') <> ''
                UNION ALL
                SELECT 1 FROM public.profiles pr WHERE pr.id = v_existing_phone_identity AND COALESCE(TRIM(pr.primary_email), '') <> ''
            ) INTO v_existing_has_primary;

            IF v_existing_has_primary THEN
                RAISE EXCEPTION 'PHONE_ALREADY_CONNECTED_TO_GOOGLE: This phone number is already connected to another Google account. One phone number cannot be connected to two Google accounts.';
            ELSE
                RAISE EXCEPTION 'TELEGRAM_ALREADY_LINKED: This phone number is already linked to another SplitLedger account. Remove it in Profile Settings first.';
            END IF;
        END IF;

        v_identity_id := p_target_identity_id;

        INSERT INTO public.phone_whatsapp_identities (identity_id, e164_phone, verified_at)
        VALUES (p_target_identity_id, p_phone, clock_timestamp())
        ON CONFLICT (identity_id) DO UPDATE
        SET e164_phone = EXCLUDED.e164_phone, verified_at = clock_timestamp();

        IF p_telegram_user_id IS NOT NULL THEN
            INSERT INTO public.telegram_accounts (telegram_user_id, identity_id, telegram_username, linked_at, last_sign_in_at)
            VALUES (p_telegram_user_id, p_target_identity_id, p_telegram_username, clock_timestamp(), clock_timestamp())
            ON CONFLICT (telegram_user_id) DO UPDATE
            SET telegram_username = COALESCE(EXCLUDED.telegram_username, telegram_accounts.telegram_username),
                last_sign_in_at = clock_timestamp();

            INSERT INTO public.identity_auth_methods (identity_id, provider_code)
            VALUES (p_target_identity_id, 'telegram')
            ON CONFLICT (identity_id, provider_code) DO NOTHING;
        END IF;

        INSERT INTO public.identity_auth_methods (identity_id, provider_code)
        VALUES (p_target_identity_id, 'whatsapp_phone')
        ON CONFLICT (identity_id, provider_code) DO NOTHING;

        v_is_linked := true;
    ELSE
        -- Unauthenticated Telegram Login: Strictly Lookup Only! NEVER auto-register!
        IF v_existing_tg_identity IS NOT NULL AND v_existing_phone_identity IS NOT NULL AND v_existing_tg_identity <> v_existing_phone_identity THEN
            RAISE EXCEPTION 'TELEGRAM_IDENTITY_CONFLICT: This Telegram account and phone number belong to different SplitLedger users.';
        END IF;

        v_identity_id := COALESCE(v_existing_tg_identity, v_existing_phone_identity);

        IF v_identity_id IS NULL THEN
            RAISE EXCEPTION 'TELEGRAM_NOT_LINKED: This Telegram account isn''t linked to any SplitLedger profile yet. First sign up (or sign in) with Google or Gmail, verify Telegram inside your account, and then sign in anytime with Telegram.';
        END IF;

        IF p_telegram_user_id IS NOT NULL THEN
            SELECT t.telegram_user_id INTO v_bound_tg
            FROM public.telegram_accounts t
            WHERE t.identity_id = v_identity_id
            LIMIT 1;

            IF v_bound_tg IS NOT NULL AND v_bound_tg <> p_telegram_user_id THEN
                RAISE EXCEPTION 'TELEGRAM_ACCOUNT_MISMATCH: This phone number is linked to a different Telegram account.';
            END IF;
        END IF;

        SELECT p.e164_phone INTO v_bound_phone
        FROM public.phone_whatsapp_identities p
        WHERE p.identity_id = v_identity_id
        LIMIT 1;

        IF v_bound_phone IS NOT NULL AND v_bound_phone <> p_phone THEN
            RAISE EXCEPTION 'TELEGRAM_PHONE_MISMATCH: This Telegram account is linked to a different phone number.';
        END IF;

        UPDATE public.phone_whatsapp_identities pwi
        SET verified_at = clock_timestamp()
        WHERE pwi.identity_id = v_identity_id;

        IF p_telegram_user_id IS NOT NULL THEN
            INSERT INTO public.telegram_accounts (telegram_user_id, identity_id, telegram_username, linked_at, last_sign_in_at)
            VALUES (p_telegram_user_id, v_identity_id, p_telegram_username, clock_timestamp(), clock_timestamp())
            ON CONFLICT (telegram_user_id) DO UPDATE
            SET telegram_username = COALESCE(EXCLUDED.telegram_username, telegram_accounts.telegram_username),
                last_sign_in_at = clock_timestamp();

            INSERT INTO public.identity_auth_methods (identity_id, provider_code)
            VALUES (v_identity_id, 'telegram')
            ON CONFLICT (identity_id, provider_code) DO NOTHING;
        END IF;
    END IF;

    INSERT INTO public.cloud_audit_events (identity_id, event_type, metadata)
    VALUES (
        v_identity_id,
        CASE WHEN v_is_linked THEN 'TELEGRAM_VERIFIED_AND_LINKED' ELSE 'TELEGRAM_LOGIN_LOOKUP_SUCCESS' END,
        jsonb_build_object('is_linked', v_is_linked, 'telegram_user_id', p_telegram_user_id)
    );

    RETURN QUERY
    SELECT
        v_identity_id,
        p_phone,
        v_is_linked,
        v_is_merged;
END;
$function$;

-- 9. Native auth.users Telegram Lookup / Link Stored Procedure
-- Never auto-registers unlinked Telegram users; preserves verified telegram_user_id as stable key!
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
        SELECT ta.identity_id INTO v_existing_tg_user
        FROM public.telegram_accounts ta
        WHERE ta.telegram_user_id = p_telegram_user_id
        LIMIT 1;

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
            SELECT ta.telegram_user_id INTO v_current_tg
            FROM public.telegram_accounts ta
            WHERE ta.identity_id = p_current_user_id
            LIMIT 1;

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

            IF EXISTS (SELECT 1 FROM public.app_identities WHERE id = p_current_user_id)
               OR EXISTS (SELECT 1 FROM auth.users WHERE id = p_current_user_id) THEN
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

-- 10. Include linked Telegram profile inside Unified 5NF Identity JSON
CREATE OR REPLACE FUNCTION public.cloud_get_unified_identity(p_identity_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_result JSONB;
BEGIN
    SELECT jsonb_build_object(
        'identityId', i.id,
        'isActive', i.is_active,
        'createdAt', i.created_at,
        'profile', jsonb_build_object(
            'displayName', pr.display_name,
            'avatarUrl', pr.avatar_url
        ),
        'credentials', CASE
            WHEN lc.identity_id IS NOT NULL THEN jsonb_build_object(
                'username', lc.username,
                'email', lc.email
            )
            ELSE NULL
        END,
        'google', CASE
            WHEN g.identity_id IS NOT NULL THEN jsonb_build_object(
                'email', g.email,
                'emailVerified', g.email_verified,
                'linkedAt', g.linked_at
            )
            ELSE NULL
        END,
        'phone', CASE
            WHEN p.identity_id IS NOT NULL THEN jsonb_build_object(
                'e164Phone', p.e164_phone,
                'verifiedAt', p.verified_at
            )
            ELSE NULL
        END,
        'telegram', CASE
            WHEN tg.identity_id IS NOT NULL THEN jsonb_build_object(
                'telegramUserId', tg.telegram_user_id,
                'telegramUsername', tg.telegram_username,
                'linkedAt', tg.linked_at
            )
            ELSE NULL
        END,
        'authMethods', COALESCE((
            SELECT jsonb_agg(m.provider_code)
            FROM public.identity_auth_methods m
            WHERE m.identity_id = i.id
        ), '[]'::jsonb),
        'roles', COALESCE((
            SELECT jsonb_agg(r.role_code)
            FROM public.identity_role_assignments r
            WHERE r.identity_id = i.id
        ), '[]'::jsonb)
    ) INTO v_result
    FROM public.app_identities i
    LEFT JOIN public.identity_profiles pr ON pr.identity_id = i.id
    LEFT JOIN public.local_credentials lc ON lc.identity_id = i.id
    LEFT JOIN public.google_oauth_accounts g ON g.identity_id = i.id
    LEFT JOIN public.phone_whatsapp_identities p ON p.identity_id = i.id
    LEFT JOIN public.telegram_accounts tg ON tg.identity_id = i.id
    WHERE i.id = p_identity_id;

    RETURN v_result;
END;
$$;

COMMIT;
