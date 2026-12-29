-- =============================================================================
-- SplitLedger: Exclusive 1-Phone <-> 1-Google Enforcement & Mutual Dual-Link Guards
-- Guarantees in PostgreSQL that:
--   1) 1 Phone number can NEVER be connected to 2 Google accounts.
--   2) 1 Account can NEVER bind 2 Google accounts or 2 Phone numbers simultaneously.
--   3) Safe merge only occurs between a phone-only account and a phone-less Google account.
-- =============================================================================

BEGIN;

-- 1. Enforce 1-Google <-> 1-Phone exclusivity in cloud_authenticate_google
CREATE OR REPLACE FUNCTION public.cloud_authenticate_google(
    p_google_sub character varying,
    p_email text,
    p_name text,
    p_avatar_url text,
    p_raw_profile jsonb DEFAULT '{}'::jsonb,
    p_current_identity_id uuid DEFAULT NULL::uuid
)
RETURNS TABLE(identity_id uuid, display_name text, email text, avatar_url text, is_new_user boolean, is_linked boolean)
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
#variable_conflict use_column
DECLARE
    v_identity_id UUID;
    v_is_new BOOLEAN := false;
    v_is_linked BOOLEAN := false;
    v_existing_email_identity UUID;
    v_current_google_sub TEXT;
    v_other_has_phone BOOLEAN := false;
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

    SELECT g.identity_id INTO v_identity_id
    FROM public.google_oauth_accounts g
    WHERE g.google_sub = p_google_sub;

    IF v_identity_id IS NOT NULL AND p_current_identity_id IS NOT NULL AND v_identity_id <> p_current_identity_id THEN
        SELECT EXISTS (
            SELECT 1 FROM public.phone_whatsapp_identities pwi WHERE pwi.identity_id = v_identity_id
            UNION ALL
            SELECT 1 FROM auth.users au WHERE au.id = v_identity_id AND COALESCE(TRIM(au.phone), '') <> ''
        ) INTO v_other_has_phone;

        IF v_other_has_phone THEN
            RAISE EXCEPTION 'GOOGLE_ALREADY_HAS_PHONE: This Google account is already connected to another phone number.';
        END IF;
    END IF;

    IF v_identity_id IS NULL THEN
        IF p_current_identity_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.app_identities WHERE id = p_current_identity_id AND is_active = true
        ) THEN
            v_identity_id := p_current_identity_id;
            v_is_linked := true;
        ELSE
            SELECT c.identity_id INTO v_existing_email_identity
            FROM public.local_credentials c
            WHERE LOWER(c.email) = LOWER(p_email)
            LIMIT 1;

            IF v_existing_email_identity IS NOT NULL THEN
                v_identity_id := v_existing_email_identity;
                v_is_linked := true;
            ELSE
                INSERT INTO public.app_identities (is_active)
                VALUES (true)
                RETURNING id INTO v_identity_id;

                INSERT INTO public.identity_profiles (identity_id, display_name, avatar_url)
                VALUES (v_identity_id, COALESCE(NULLIF(p_name, ''), split_part(p_email, '@', 1)), p_avatar_url);

                INSERT INTO public.identity_role_assignments (identity_id, role_code)
                VALUES (v_identity_id, 'user')
                ON CONFLICT DO NOTHING;

                v_is_new := true;
            END IF;
        END IF;

        INSERT INTO public.identity_auth_methods (identity_id, provider_code)
        VALUES (v_identity_id, 'google_oauth')
        ON CONFLICT (identity_id, provider_code) DO NOTHING;

        INSERT INTO public.google_oauth_accounts (google_sub, identity_id, email, email_verified, raw_profile)
        VALUES (p_google_sub, v_identity_id, p_email, true, p_raw_profile);

        UPDATE public.identity_profiles ip
        SET display_name = COALESCE(NULLIF(ip.display_name, ''), NULLIF(p_name, ''), ip.display_name),
            avatar_url = COALESCE(ip.avatar_url, p_avatar_url),
            updated_at = clock_timestamp()
        WHERE ip.identity_id = v_identity_id;
    ELSE
        UPDATE public.identity_profiles ip
        SET display_name = COALESCE(NULLIF(p_name, ''), ip.display_name),
            avatar_url = COALESCE(p_avatar_url, ip.avatar_url),
            updated_at = clock_timestamp()
        WHERE ip.identity_id = v_identity_id;

        UPDATE public.google_oauth_accounts goa
        SET email = p_email,
            last_sign_in_at = clock_timestamp(),
            raw_profile = p_raw_profile
        WHERE goa.google_sub = p_google_sub;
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

-- 2. Enforce 1-Phone <-> 1-Google exclusivity in cloud_link_phone_identity
CREATE OR REPLACE FUNCTION public.cloud_link_phone_identity(
    p_phone text,
    p_target_identity_id uuid DEFAULT NULL::uuid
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
    v_target_existing_phone TEXT;
    v_existing_has_primary BOOLEAN := false;
BEGIN
    SELECT p.identity_id INTO v_existing_phone_identity
    FROM public.phone_whatsapp_identities p
    WHERE p.e164_phone = p_phone
    LIMIT 1;

    IF p_target_identity_id IS NOT NULL THEN
        SELECT p.e164_phone INTO v_target_existing_phone
        FROM public.phone_whatsapp_identities p
        WHERE p.identity_id = p_target_identity_id
        LIMIT 1;

        IF v_target_existing_phone IS NOT NULL AND v_target_existing_phone <> p_phone THEN
            RAISE EXCEPTION 'ACCOUNT_ALREADY_HAS_PHONE: This account already has a phone number linked. Remove it in Profile Settings before linking a new number.';
        END IF;

        v_identity_id := p_target_identity_id;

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
            END IF;

            UPDATE public.phone_whatsapp_identities pwi
            SET identity_id = p_target_identity_id, verified_at = clock_timestamp()
            WHERE pwi.e164_phone = p_phone;

            v_is_merged := true;
        ELSE
            INSERT INTO public.phone_whatsapp_identities (identity_id, e164_phone, verified_at)
            VALUES (p_target_identity_id, p_phone, clock_timestamp())
            ON CONFLICT (identity_id) DO UPDATE 
            SET e164_phone = EXCLUDED.e164_phone, verified_at = clock_timestamp();
        END IF;

        INSERT INTO public.identity_auth_methods (identity_id, provider_code)
        VALUES (p_target_identity_id, 'whatsapp_phone')
        ON CONFLICT (identity_id, provider_code) DO NOTHING;

        v_is_linked := true;
    ELSE
        IF v_existing_phone_identity IS NOT NULL THEN
            v_identity_id := v_existing_phone_identity;
            UPDATE public.phone_whatsapp_identities pwi
            SET verified_at = clock_timestamp()
            WHERE pwi.e164_phone = p_phone;
        ELSE
            INSERT INTO public.app_identities (is_active)
            VALUES (true)
            RETURNING id INTO v_identity_id;

            INSERT INTO public.identity_profiles (identity_id, display_name)
            VALUES (v_identity_id, 'User');

            INSERT INTO public.phone_whatsapp_identities (identity_id, e164_phone)
            VALUES (v_identity_id, p_phone);

            INSERT INTO public.identity_auth_methods (identity_id, provider_code)
            VALUES (v_identity_id, 'whatsapp_phone');

            INSERT INTO public.identity_role_assignments (identity_id, role_code)
            VALUES (v_identity_id, 'user')
            ON CONFLICT DO NOTHING;
        END IF;
    END IF;

    INSERT INTO public.cloud_audit_events (identity_id, event_type, metadata)
    VALUES (
        v_identity_id,
        'PHONE_VERIFIED_AND_LINKED',
        jsonb_build_object('is_linked', v_is_linked, 'is_merged', v_is_merged)
    );

    RETURN QUERY
    SELECT 
        v_identity_id,
        p_phone,
        v_is_linked,
        v_is_merged;
END;
$function$;

-- 3. Enforce 1-Phone <-> 1-Google exclusivity in auth_upsert_telegram_user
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
    v_current_phone TEXT;
    v_existing_phone_has_primary BOOLEAN := false;
    v_is_new BOOLEAN := false;
    v_is_linked BOOLEAN := false;
    v_display_name TEXT;
BEGIN
    v_display_name := COALESCE(NULLIF(TRIM(p_name), ''), 'User ' || RIGHT(p_phone, 4));

    SELECT u.id INTO v_existing_phone_user
    FROM auth.users u
    WHERE u.phone = p_phone
    LIMIT 1;

    -- Scenario A: User is already logged in (e.g. via Google) and linking their Telegram phone
    IF p_current_user_id IS NOT NULL AND EXISTS (SELECT 1 FROM auth.users au WHERE au.id = p_current_user_id) THEN
        SELECT COALESCE(NULLIF(TRIM(u.phone), ''), NULLIF(TRIM(p.primary_phone), '')) INTO v_current_phone
        FROM auth.users u
        LEFT JOIN public.profiles p ON p.id = u.id
        WHERE u.id = p_current_user_id;

        IF v_current_phone IS NOT NULL AND v_current_phone <> p_phone THEN
            RAISE EXCEPTION 'ACCOUNT_ALREADY_HAS_PHONE: This account already has phone number % connected. Remove it in Profile Settings first.', v_current_phone;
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
            END IF;
        END IF;

        v_user_id := p_current_user_id;
        v_is_linked := true;

        IF v_existing_phone_user IS NOT NULL AND v_existing_phone_user <> p_current_user_id THEN
            PERFORM public.auth_merge_accounts(p_current_user_id, v_existing_phone_user);
        ELSE
            UPDATE auth.users
            SET phone = p_phone,
                phone_confirmed_at = clock_timestamp(),
                updated_at = clock_timestamp()
            WHERE id = p_current_user_id;
        END IF;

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
        SET user_id = p_current_user_id, last_sign_in_at = clock_timestamp();

        INSERT INTO public.profiles (id, full_name, primary_phone, updated_at)
        VALUES (p_current_user_id, v_display_name, p_phone, clock_timestamp())
        ON CONFLICT (id) DO UPDATE
        SET primary_phone = p_phone,
            full_name = COALESCE(NULLIF(profiles.full_name, ''), v_display_name),
            updated_at = clock_timestamp();

    -- Scenario B: Standalone Telegram login (phone already registered in auth.users)
    ELSIF v_existing_phone_user IS NOT NULL THEN
        v_user_id := v_existing_phone_user;

        UPDATE auth.users
        SET phone_confirmed_at = clock_timestamp(),
            last_sign_in_at = clock_timestamp(),
            updated_at = clock_timestamp()
        WHERE id = v_user_id;

        UPDATE public.profiles
        SET full_name = CASE WHEN COALESCE(TRIM(profiles.full_name), '') IN ('', 'User') THEN v_display_name ELSE profiles.full_name END,
            updated_at = clock_timestamp()
        WHERE id = v_user_id;

    -- Scenario C: Brand new user signing in with Telegram (or syncing existing UUID)
    ELSE
        v_user_id := COALESCE(p_current_user_id, gen_random_uuid());
        v_is_new := true;

        INSERT INTO auth.users (
            id,
            instance_id,
            aud,
            role,
            phone,
            phone_confirmed_at,
            raw_app_meta_data,
            raw_user_meta_data,
            created_at,
            updated_at,
            last_sign_in_at
        ) VALUES (
            v_user_id,
            '00000000-0000-0000-0000-000000000000',
            'authenticated',
            'authenticated',
            p_phone,
            clock_timestamp(),
            jsonb_build_object('provider', 'phone', 'providers', jsonb_build_array('phone')),
            jsonb_build_object('name', v_display_name, 'phone', p_phone),
            clock_timestamp(),
            clock_timestamp(),
            clock_timestamp()
        );

        INSERT INTO auth.identities (
            id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
        ) VALUES (
            gen_random_uuid(),
            p_phone,
            v_user_id,
            jsonb_build_object('sub', p_phone, 'phone', p_phone, 'telegram_user_id', p_telegram_user_id, 'telegram_username', p_telegram_username),
            'phone',
            clock_timestamp(),
            clock_timestamp(),
            clock_timestamp()
        )
        ON CONFLICT (provider, provider_id) DO UPDATE
        SET user_id = v_user_id, last_sign_in_at = clock_timestamp();

        INSERT INTO public.profiles (id, full_name, primary_phone, created_at, updated_at)
        VALUES (v_user_id, v_display_name, p_phone, clock_timestamp(), clock_timestamp());
    END IF;

    INSERT INTO auth.sessions (
        id, user_id, created_at, updated_at
    ) VALUES (
        gen_random_uuid(), v_user_id, clock_timestamp(), clock_timestamp()
    );

    RETURN QUERY
    SELECT 
        v_user_id,
        p_phone,
        v_display_name,
        v_is_new,
        v_is_linked;
END;
$$;

-- 4. Enforce 1-Phone <-> 1-Google exclusivity in auth_upsert_google_user
CREATE OR REPLACE FUNCTION public.auth_upsert_google_user(
    p_google_sub TEXT,
    p_email TEXT,
    p_name TEXT DEFAULT NULL,
    p_avatar_url TEXT DEFAULT NULL,
    p_current_user_id UUID DEFAULT NULL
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
    v_merge_source_phone TEXT;
    v_is_new BOOLEAN := false;
    v_is_linked BOOLEAN := false;
    v_clean_email TEXT;
BEGIN
    v_clean_email := LOWER(TRIM(p_email));

    SELECT i.user_id INTO v_existing_identity_user
    FROM auth.identities i
    WHERE i.provider = 'google' AND i.provider_id = p_google_sub
    LIMIT 1;

    SELECT u.id INTO v_existing_email_user
    FROM auth.users u
    WHERE LOWER(u.email) = v_clean_email
    LIMIT 1;

    -- Scenario A: User is already signed in (e.g. via Telegram) and linking Google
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

        IF v_existing_identity_user IS NOT NULL AND v_existing_identity_user <> p_current_user_id THEN
            IF EXISTS (
                SELECT 1 FROM auth.users au WHERE au.id = v_existing_identity_user AND COALESCE(TRIM(au.phone), '') <> ''
                UNION ALL
                SELECT 1 FROM public.phone_whatsapp_identities pwi WHERE pwi.identity_id = v_existing_identity_user
            ) THEN
                RAISE EXCEPTION 'GOOGLE_ALREADY_HAS_PHONE: This Google account is already connected to another phone number.';
            END IF;
        END IF;

        IF v_existing_email_user IS NOT NULL AND v_existing_email_user <> p_current_user_id THEN
            IF EXISTS (
                SELECT 1 FROM auth.users au WHERE au.id = v_existing_email_user AND COALESCE(TRIM(au.phone), '') <> ''
                UNION ALL
                SELECT 1 FROM public.phone_whatsapp_identities pwi WHERE pwi.identity_id = v_existing_email_user
            ) THEN
                RAISE EXCEPTION 'GOOGLE_ALREADY_HAS_PHONE: This Google email is already connected to another phone number.';
            END IF;
        END IF;

        v_merge_source := COALESCE(v_existing_identity_user, v_existing_email_user);

        v_user_id := p_current_user_id;
        v_is_linked := true;

        IF v_merge_source IS NOT NULL AND v_merge_source <> p_current_user_id THEN
            PERFORM public.auth_merge_accounts(p_current_user_id, v_merge_source);
        ELSE
            UPDATE auth.users
            SET email = v_clean_email,
                email_confirmed_at = clock_timestamp(),
                updated_at = clock_timestamp()
            WHERE id = p_current_user_id;
        END IF;

        INSERT INTO auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
        VALUES (
            gen_random_uuid(),
            p_google_sub,
            p_current_user_id,
            jsonb_build_object('sub', p_google_sub, 'email', v_clean_email),
            'google',
            clock_timestamp(),
            clock_timestamp(),
            clock_timestamp()
        )
        ON CONFLICT (provider, provider_id) DO UPDATE
        SET user_id = p_current_user_id, last_sign_in_at = clock_timestamp();

        INSERT INTO public.profiles (id, full_name, avatar_url, primary_email, updated_at)
        VALUES (p_current_user_id, p_name, p_avatar_url, v_clean_email, clock_timestamp())
        ON CONFLICT (id) DO UPDATE
        SET primary_email = v_clean_email,
            avatar_url = COALESCE(p_avatar_url, profiles.avatar_url),
            full_name = COALESCE(NULLIF(profiles.full_name, ''), p_name),
            updated_at = clock_timestamp();

    -- Scenario B: Google identity already linked to a user
    ELSIF v_existing_identity_user IS NOT NULL THEN
        v_user_id := v_existing_identity_user;

        UPDATE auth.users
        SET last_sign_in_at = clock_timestamp(),
            updated_at = clock_timestamp()
        WHERE id = v_user_id;

        UPDATE public.profiles
        SET avatar_url = COALESCE(p_avatar_url, profiles.avatar_url),
            updated_at = clock_timestamp()
        WHERE id = v_user_id;

    -- Scenario C: User with matching verified email exists
    ELSIF v_existing_email_user IS NOT NULL THEN
        v_user_id := v_existing_email_user;
        v_is_linked := true;

        INSERT INTO auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
        VALUES (
            gen_random_uuid(),
            p_google_sub,
            v_user_id,
            jsonb_build_object('sub', p_google_sub, 'email', v_clean_email),
            'google',
            clock_timestamp(),
            clock_timestamp(),
            clock_timestamp()
        )
        ON CONFLICT (provider, provider_id) DO UPDATE
        SET user_id = v_user_id, last_sign_in_at = clock_timestamp();

        UPDATE public.profiles
        SET avatar_url = COALESCE(p_avatar_url, profiles.avatar_url),
            primary_email = v_clean_email,
            updated_at = clock_timestamp()
        WHERE id = v_user_id;

    -- Scenario D: Brand new user signing in with Google (or syncing existing UUID)
    ELSE
        v_user_id := COALESCE(p_current_user_id, gen_random_uuid());
        v_is_new := true;

        INSERT INTO auth.users (
            id,
            instance_id,
            aud,
            role,
            email,
            email_confirmed_at,
            raw_app_meta_data,
            raw_user_meta_data,
            created_at,
            updated_at,
            last_sign_in_at
        ) VALUES (
            v_user_id,
            '00000000-0000-0000-0000-000000000000',
            'authenticated',
            'authenticated',
            v_clean_email,
            clock_timestamp(),
            jsonb_build_object('provider', 'google', 'providers', jsonb_build_array('google')),
            jsonb_build_object('name', p_name, 'email', v_clean_email, 'avatar_url', p_avatar_url),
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
            jsonb_build_object('sub', p_google_sub, 'email', v_clean_email),
            'google',
            clock_timestamp(),
            clock_timestamp(),
            clock_timestamp()
        )
        ON CONFLICT (provider, provider_id) DO UPDATE
        SET user_id = v_user_id, last_sign_in_at = clock_timestamp();

        INSERT INTO public.profiles (id, full_name, avatar_url, primary_email, created_at, updated_at)
        VALUES (v_user_id, p_name, p_avatar_url, v_clean_email, clock_timestamp(), clock_timestamp());
    END IF;

    INSERT INTO auth.sessions (
        id, user_id, created_at, updated_at
    ) VALUES (
        gen_random_uuid(), v_user_id, clock_timestamp(), clock_timestamp()
    );

    RETURN QUERY
    SELECT 
        v_user_id,
        v_clean_email,
        COALESCE(p_name, split_part(v_clean_email, '@', 1)),
        p_avatar_url,
        v_is_new,
        v_is_linked;
END;
$$;

COMMIT;
