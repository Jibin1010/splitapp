-- =============================================================================
-- SplitLedger: Identity Verification Events & Account Creation Tracker
-- Distinction:
--   - 1st verification/login for a person -> verification_action = 'ACCOUNT_CREATION' (count = 1)
--   - 2nd+ verification/login             -> verification_action = 'VERIFICATION' (count = 2, 3, ...)
-- Stores full millisecond-precision timestamp formatted as 'YYYY-MM-DD HH24:MI:SS.MS'
-- (e.g. '2026-11-10 17:16:40.000') without redundant separate y/m/d/h/m/s/ms columns.
-- =============================================================================

BEGIN;

-- 1. Summary verification columns on public.profiles
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS verification_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS account_created_verified_at TIMESTAMPTZ(3),
    ADD COLUMN IF NOT EXISTS last_verified_at TIMESTAMPTZ(3);

-- 2. Verification events audit & counter table
CREATE TABLE IF NOT EXISTS public.identity_verification_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    challenge_id VARCHAR(64) REFERENCES public.phone_verification_challenges(challenge_id) ON DELETE SET NULL,
    channel VARCHAR(24) NOT NULL,
    verification_action VARCHAR(24) NOT NULL CHECK (verification_action IN ('ACCOUNT_CREATION', 'VERIFICATION')),
    verification_count INTEGER NOT NULL CHECK (verification_count >= 1),
    verified_timestamp VARCHAR(23) NOT NULL,
    verified_timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    verified_at TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp()
);

-- Drop redundant discrete timestamp columns if upgrading from earlier schema
ALTER TABLE public.identity_verification_events
    DROP COLUMN IF EXISTS verified_year,
    DROP COLUMN IF EXISTS verified_month,
    DROP COLUMN IF EXISTS verified_day,
    DROP COLUMN IF EXISTS verified_hour,
    DROP COLUMN IF EXISTS verified_minute,
    DROP COLUMN IF EXISTS verified_second,
    DROP COLUMN IF EXISTS verified_millisecond;

CREATE INDEX IF NOT EXISTS idx_ive_identity_time
    ON public.identity_verification_events(identity_id, verified_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ive_challenge_unique
    ON public.identity_verification_events(challenge_id)
    WHERE challenge_id IS NOT NULL;

-- 3. Strict RLS Protection
ALTER TABLE public.identity_verification_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.identity_verification_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.identity_verification_events FROM anon, public;
GRANT SELECT ON public.identity_verification_events TO authenticated;

DROP POLICY IF EXISTS "Users can view own verification events" ON public.identity_verification_events;
CREATE POLICY "Users can view own verification events"
    ON public.identity_verification_events FOR SELECT
    USING (
        identity_id::text = current_setting('request.jwt.claim.sub', true) OR
        identity_id::text = current_setting('app.current_identity_id', true)
    );

-- 4. Atomic Stored Procedure to Record Each Verification
DROP FUNCTION IF EXISTS public.record_identity_verification(UUID, VARCHAR, VARCHAR, VARCHAR);

CREATE OR REPLACE FUNCTION public.record_identity_verification(
    p_identity_id UUID,
    p_channel VARCHAR(24),
    p_challenge_id VARCHAR(64) DEFAULT NULL,
    p_timezone VARCHAR(64) DEFAULT 'Asia/Kolkata'
)
RETURNS TABLE (
    event_id UUID,
    identity_id UUID,
    verification_action VARCHAR(24),
    verification_count INTEGER,
    verified_timestamp VARCHAR(23),
    verified_at TIMESTAMPTZ(3)
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
#variable_conflict use_column
DECLARE
    v_existing public.identity_verification_events%ROWTYPE;
    v_prev_count INTEGER := 0;
    v_next_count INTEGER := 1;
    v_action VARCHAR(24);
    v_now TIMESTAMPTZ(3);
    v_local_ts TIMESTAMP(3);
    v_tz VARCHAR(64);
    v_formatted VARCHAR(23);
    v_inserted_id UUID;
BEGIN
    v_tz := COALESCE(NULLIF(TRIM(p_timezone), ''), 'Asia/Kolkata');

    -- Lock user row to prevent race conditions on verification_count
    PERFORM 1 FROM auth.users u WHERE u.id = p_identity_id FOR UPDATE;

    -- Idempotency check when tied to a specific verification challenge
    IF p_challenge_id IS NOT NULL THEN
        SELECT * INTO v_existing
        FROM public.identity_verification_events ive
        WHERE ive.challenge_id = p_challenge_id
        LIMIT 1;

        IF FOUND THEN
            RETURN QUERY
            SELECT
                v_existing.id,
                v_existing.identity_id,
                v_existing.verification_action,
                v_existing.verification_count,
                v_existing.verified_timestamp,
                v_existing.verified_at;
            RETURN;
        END IF;
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_prev_count
    FROM public.identity_verification_events ive
    WHERE ive.identity_id = p_identity_id;

    v_next_count := v_prev_count + 1;
    v_action := CASE WHEN v_prev_count = 0 THEN 'ACCOUNT_CREATION' ELSE 'VERIFICATION' END;

    -- Capture millisecond-precise instant and format 'YYYY-MM-DD HH24:MI:SS.MS'
    v_now := date_trunc('milliseconds', clock_timestamp())::TIMESTAMPTZ(3);
    v_local_ts := (v_now AT TIME ZONE v_tz)::TIMESTAMP(3);
    v_formatted := to_char(v_local_ts, 'YYYY-MM-DD HH24:MI:SS.MS');

    INSERT INTO public.identity_verification_events (
        identity_id,
        challenge_id,
        channel,
        verification_action,
        verification_count,
        verified_timestamp,
        verified_timezone,
        verified_at
    ) VALUES (
        p_identity_id,
        p_challenge_id,
        COALESCE(NULLIF(TRIM(p_channel), ''), 'telegram'),
        v_action,
        v_next_count,
        v_formatted,
        v_tz,
        v_now
    )
    RETURNING id INTO v_inserted_id;

    UPDATE public.profiles p
    SET verification_count = v_next_count,
        account_created_verified_at = COALESCE(p.account_created_verified_at, v_now),
        last_verified_at = v_now,
        updated_at = clock_timestamp()
    WHERE p.id = p_identity_id;

    RETURN QUERY
    SELECT
        v_inserted_id,
        p_identity_id,
        v_action,
        v_next_count,
        v_formatted,
        v_now;
END;
$$;

COMMIT;

