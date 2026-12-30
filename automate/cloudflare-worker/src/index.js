import { DurableObject } from "cloudflare:workers";
import crypto from "node:crypto";
import { Client as PgClient } from "pg";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const PII_PREFIX = "enc:v1:";
const DEFAULT_PII_SALT = "splitapp-master-zero-knowledge-pii-secret-salt-2026";
const DEFAULT_CHALLENGE_SECRET = "splitledger_challenge_secret_32_bytes_min_length_key";

// Allowed telemetry fields to guarantee no OTP, phone number, message body, or token leaks to PostHog
const SENSITIVE_PROP_KEYS = new Set([
  "otp",
  "otpCode",
  "otpHash",
  "phone",
  "phoneNumber",
  "e164",
  "message",
  "claimToken",
  "sessionToken",
  "token",
  "authorization",
  "cookie",
]);

function sanitizeTelemetryProps(props = {}) {
  const clean = {};
  for (const [k, v] of Object.entries(props || {})) {
    if (SENSITIVE_PROP_KEYS.has(k) || SENSITIVE_PROP_KEYS.has(k.toLowerCase())) continue;
    if (typeof v === "string" && v.startsWith(PII_PREFIX)) continue;
    if (v !== undefined) clean[k] = v;
  }
  return clean;
}

function capturePostHog(env, waitUntilFn, event, distinctId, props = {}) {
  const apiKey = env?.POSTHOG_KEY || env?.NEXT_PUBLIC_POSTHOG_KEY;
  if (!apiKey || !event) return;

  const host = (env?.POSTHOG_HOST || "https://us.i.posthog.com").replace(/\/+$/, "");
  const payload = {
    api_key: apiKey,
    event,
    distinct_id: distinctId || "system-wa-worker",
    timestamp: new Date().toISOString(),
    properties: {
      environment: env?.ENVIRONMENT || "production",
      flow: "whatsapp_otp",
      ...sanitizeTelemetryProps(props),
    },
  };

  const reqPromise = fetch(`${host}/capture/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).catch(() => {});

  if (typeof waitUntilFn === "function") {
    waitUntilFn(reqPromise);
  }
}

// In-memory rate limits per edge isolate
const rateLimits = new Map();

function checkRateLimit(key, limit, windowMs) {
  const now = Date.now();
  const entry = rateLimits.get(key);
  if (!entry || now > entry.resetAt) {
    rateLimits.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, resetMs: 0 };
  }
  if (entry.count >= limit) {
    return { allowed: false, resetMs: Math.max(0, entry.resetAt - now) };
  }
  entry.count += 1;
  return { allowed: true, resetMs: 0 };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

// ── PII Encryption (exact parity with Next.js src/lib/crypto/pii-crypto.ts) ──

function getPiiKey(env) {
  const secret = env.DB_PII_ENCRYPTION_KEY || env.GOOGLE_CLIENT_SECRET || DEFAULT_PII_SALT;
  return crypto.createHash("sha256").update(secret).digest();
}

function encryptPII(plaintext, env) {
  if (!plaintext || typeof plaintext !== "string") return "";
  const trimmed = plaintext.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith(PII_PREFIX)) return trimmed;

  const key = getPiiKey(env);
  const iv = crypto.createHmac("sha256", key).update(trimmed).digest().subarray(0, 16);
  const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
  let encrypted = cipher.update(trimmed, "utf8", "hex");
  encrypted += cipher.final("hex");
  return `${PII_PREFIX}${iv.toString("hex")}:${encrypted}`;
}

function decryptPII(ciphertext, env) {
  if (!ciphertext || typeof ciphertext !== "string") return "";
  const trimmed = ciphertext.trim();
  if (!trimmed.startsWith(PII_PREFIX)) return trimmed;
  try {
    const raw = trimmed.slice(PII_PREFIX.length);
    const [ivHex, encHex] = raw.split(":");
    if (!ivHex || !encHex) return trimmed;
    const key = getPiiKey(env);
    const iv = Buffer.from(ivHex, "hex");
    const decipher = crypto.createDecipheriv("aes-256-cbc", key, iv);
    let decrypted = decipher.update(encHex, "hex", "utf8");
    decrypted += decipher.final("utf8");
    return decrypted;
  } catch {
    return trimmed;
  }
}

function maskEmail(email, env) {
  const str = decryptPII(email, env);
  if (!str) return "";
  const [user, domain] = str.split("@");
  if (!domain) return str.slice(0, 2) + "***";
  const maskedUser = user.length > 2 ? `${user[0]}***${user[user.length - 1]}` : `${user[0]}***`;
  return `${maskedUser}@${domain}`;
}

// ── Challenge & Signed Claim Token Crypto ──

function getChallengeSecret(env) {
  return env.CHALLENGE_SECRET || DEFAULT_CHALLENGE_SECRET;
}

function hashToken(token, env) {
  return crypto.createHmac("sha256", getChallengeSecret(env)).update(String(token)).digest("hex");
}

function timingSafeHexEqual(hexA, hexB) {
  try {
    const a = Buffer.from(String(hexA), "hex");
    const b = Buffer.from(String(hexB), "hex");
    if (a.length === 0 || a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function signClaimToken(payloadObj, env) {
  const jsonB64 = base64UrlEncode(JSON.stringify(payloadObj));
  const sigHex = hashToken(jsonB64, env);
  return `${jsonB64}.${sigHex}`;
}

function verifyClaimToken(token, env) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [jsonB64, sigHex] = parts;
  const expectedSig = hashToken(jsonB64, env);
  if (!timingSafeHexEqual(sigHex, expectedSig)) return null;
  try {
    const padded = jsonB64.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = atob(padded);
    const parsed = JSON.parse(decoded);
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.exp === "number" && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function normalizePhoneNumber(rawPhone, defaultCountryCode = "91", strictDefaultCountry = false) {
  const trimmed = String(rawPhone || "").trim();
  const hasPlus = trimmed.startsWith("+");
  let digits = trimmed.replace(/[^0-9]/g, "");
  const code = String(defaultCountryCode || "91").replace(/[^0-9]/g, "") || "91";

  if (!digits) return { isValid: false, e164: "" };

  if (hasPlus) {
    if (digits.length < 8 || digits.length > 15) return { isValid: false, e164: "" };
    return { isValid: true, e164: `+${digits}` };
  }

  if (digits.startsWith("00") && digits.length > 10) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith("0")) {
    digits = code + digits.slice(1);
  } else if (digits.length === 10) {
    digits = code + digits;
  } else if (strictDefaultCountry && !digits.startsWith(code)) {
    digits = code + digits;
  }

  if (digits.length < 8 || digits.length > 15) {
    return { isValid: false, e164: "" };
  }
  return { isValid: true, e164: `+${digits}` };
}

function isGmailEmail(email) {
  if (!email) return false;
  const lower = String(email).trim().toLowerCase();
  return lower.endsWith("@gmail.com") || lower.endsWith("@googlemail.com");
}

function isPlaceholderDisplayName(name) {
  if (!name) return true;
  const trimmed = String(name).trim().toLowerCase();
  return (
    !trimmed ||
    trimmed === "user" ||
    trimmed === "you" ||
    trimmed === "guest" ||
    trimmed === "guest user" ||
    /^user\s+\d{4}$/i.test(trimmed) ||
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ||
    trimmed.startsWith("enc:v")
  );
}

async function withPg(env, fn) {
  const hyperdriveUrl = env.HYPERDRIVE?.connectionString;
  const connectionString = hyperdriveUrl || env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("HYPERDRIVE / DATABASE_URL is not configured on Cloudflare Worker");
  }
  const client = new PgClient(
    hyperdriveUrl
      ? { connectionString }
      : { connectionString, ssl: { rejectUnauthorized: false } }
  );
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch(() => {});
  }
}

function extractBearerToken(request) {
  const auth = request.headers.get("authorization") || "";
  if (auth.startsWith("Bearer ")) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  const cookie = request.headers.get("cookie") || "";
  const m = cookie.match(/cloud_session=([^;]+)/);
  return m ? m[1] : null;
}

// ── WebCrypto OAuth2 JWT for FCM HTTP v1 (zero Node dependencies) ──

function base64UrlEncode(input) {
  const bytes =
    typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem) {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getFcmAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      exp: now + 3600,
      iat: now,
    })
  );

  const unsignedJwt = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(serviceAccount.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsignedJwt)
  );
  const jwt = `${unsignedJwt}.${base64UrlEncode(signature)}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`OAuth token error: HTTP ${tokenRes.status}`);
  }
  const tokenData = await tokenRes.json();
  return tokenData.access_token;
}

async function sendFcmPush(rawServiceAccount, fcmToken, job) {
  const sa = JSON.parse(rawServiceAccount);
  const accessToken = await getFcmAccessToken(sa);
  const fcmUrl = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;

  const res = await fetch(fcmUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: {
        token: fcmToken,
        android: {
          priority: "HIGH",
          ttl: "60s",
        },
        data: {
          jobId: job.id,
          phone: job.phone,
          message: job.message,
          countryCode: job.countryCode,
        },
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`FCM HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }
  return true;
}

// ── WhatsApp OTP Backend Handlers (Cloudflare Worker -> Supabase + DO) ──

async function handleOtpStart(request, env, stub, ctx) {
  const reqStart = Date.now();
  const workerRegion = request.cf?.colo || "edge";
  const waitUntilFn = ctx?.waitUntil?.bind(ctx);

  const body = await request.json().catch(() => ({}));
  const rawPhone = typeof body?.phone === "string" ? body.phone : "";
  const displayName = typeof body?.displayName === "string" ? body.displayName.trim().slice(0, 80) : "";
  const countryCode = String(body?.countryCode || "91").replace(/[^0-9]/g, "") || "91";
  const traceId = crypto.randomBytes(8).toString("hex");

  if (!rawPhone) {
    capturePostHog(env, waitUntilFn, "otp_challenge_failed", "anonymous", {
      source: "cloudflare_worker",
      endpoint: "start",
      result: "failure",
      failure_code: "PHONE_REQUIRED",
      http_status: 400,
      latency_ms: Date.now() - reqStart,
      worker_region: workerRegion,
      trace_id: traceId,
    });
    return jsonResponse({ success: false, error: "Phone number is required." }, 400);
  }

  const normalized = normalizePhoneNumber(rawPhone, countryCode, Boolean(body?.countryCode));
  if (!normalized.isValid) {
    capturePostHog(env, waitUntilFn, "otp_challenge_failed", "anonymous", {
      source: "cloudflare_worker",
      endpoint: "start",
      result: "failure",
      failure_code: "INVALID_PHONE",
      http_status: 400,
      latency_ms: Date.now() - reqStart,
      worker_region: workerRegion,
      trace_id: traceId,
    });
    return jsonResponse(
      { success: false, error: "Invalid phone number. Please enter a valid international mobile number." },
      400
    );
  }

  const clientIp =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "127.0.0.1";
  const ipLimit = checkRateLimit(`pv:ip:${clientIp}`, 15, 60_000);
  if (!ipLimit.allowed) {
    capturePostHog(env, waitUntilFn, "otp_challenge_failed", "anonymous", {
      source: "cloudflare_worker",
      endpoint: "start",
      result: "failure",
      failure_code: "IP_RATE_LIMITED",
      http_status: 429,
      latency_ms: Date.now() - reqStart,
      worker_region: workerRegion,
      trace_id: traceId,
    });
    return jsonResponse(
      {
        success: false,
        error: "Too many verification requests from your network. Please try again later.",
        rateLimitResetMs: ipLimit.resetMs,
      },
      429
    );
  }
  const phoneLimit = checkRateLimit(`pv:phone:${normalized.e164}`, 5, 60_000);
  if (!phoneLimit.allowed) {
    capturePostHog(env, waitUntilFn, "otp_challenge_failed", "anonymous", {
      source: "cloudflare_worker",
      endpoint: "start",
      result: "failure",
      failure_code: "PHONE_RATE_LIMITED",
      http_status: 429,
      latency_ms: Date.now() - reqStart,
      worker_region: workerRegion,
      trace_id: traceId,
    });
    return jsonResponse(
      {
        success: false,
        error: "Too many verification attempts for this phone number. Please wait before retrying.",
        rateLimitResetMs: phoneLimit.resetMs,
      },
      429
    );
  }

  const rawSessionToken = extractBearerToken(request);
  const sessionTokenHash = rawSessionToken
    ? crypto.createHash("sha256").update(rawSessionToken).digest("hex")
    : null;
  const requestedMode = body?.mode === "login" ? "login" : body?.mode === "link" ? "link" : null;
  const isLoginMode = requestedMode === "login" || (requestedMode !== "link" && !rawSessionToken);

  const challengeId = traceId;
  const secretToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(secretToken, env);
  const expiresAt = new Date(Date.now() + 10 * 60_000);

  const cleanPhone = normalized.e164;
  const encClaimedE164 = encryptPII(cleanPhone, env);
  const encClaimedPhone = encryptPII(cleanPhone, env);

  // ONE Supabase database request:
  // - Login mode: immediately checks if the entered phone number is linked to a Google account
  //   BEFORE creating any challenge or sending any OTP.
  // - Link mode: validates active Cloud session, checks phone ownership/conflicts, and creates challenge.
  const dbStart = Date.now();
  const row = await withPg(env, async (client) => {
    const res = await client.query(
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
            EXISTS (SELECT 1 FROM auth.identities ai WHERE ai.user_id = p.identity_id AND ai.provider = 'google') AS has_auth_google,
            EXISTS (SELECT 1 FROM public.identity_auth_methods iam WHERE iam.identity_id = p.identity_id AND iam.provider_code = 'google_oauth') AS has_google_method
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
            EXISTS (SELECT 1 FROM auth.identities ai WHERE ai.user_id = u.id AND ai.provider = 'google') AS has_auth_google,
            EXISTS (SELECT 1 FROM public.identity_auth_methods iam WHERE iam.identity_id = u.id AND iam.provider_code = 'google_oauth') AS has_google_method
          FROM auth.users u
          LEFT JOIN public.profiles prof ON prof.id = u.id
          LEFT JOIN public.local_credentials lc ON lc.identity_id = u.id
          LEFT JOIN public.google_oauth_accounts g ON g.identity_id = u.id
          WHERE u.phone = $3 OR prof.primary_phone = $3
        ) combined
        ORDER BY (google_email IS NOT NULL OR has_auth_google OR has_google_method) DESC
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
          COALESCE((SELECT has_google_method FROM owner), false) AS owner_has_google_method,
          COALESCE((SELECT (google_email IS NOT NULL OR has_auth_google OR has_google_method) FROM owner), false) AS owner_has_google,
          (
            CASE
              WHEN $10::boolean THEN (
                (SELECT identity_id FROM owner) IS NOT NULL
                AND COALESCE((SELECT (google_email IS NOT NULL OR has_auth_google OR has_google_method) FROM owner), false) = true
              )
              ELSE (
                EXISTS (SELECT 1 FROM valid_session)
                AND NOT (
                  (SELECT existing_phone FROM caller_phone) IS NOT NULL
                  AND (SELECT existing_phone FROM caller_phone) NOT IN ($2, $3)
                )
                AND NOT (
                  (SELECT identity_id FROM owner) IS NOT NULL
                  AND (SELECT identity_id FROM owner) <> (SELECT identity_id FROM valid_session)
                )
              )
            END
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
          'whatsapp', $7, $8, $9,
          CASE WHEN $10::boolean THEN g.owner_identity_id ELSE g.session_identity_id END
        FROM gate g
        WHERE g.can_create = true
        RETURNING challenge_id
      )
      SELECT g.*, ins.challenge_id AS created_challenge_id
      FROM gate g
      LEFT JOIN inserted ins ON true;`,
      [
        sessionTokenHash,
        encClaimedE164,
        cleanPhone,
        encClaimedPhone,
        challengeId,
        tokenHash,
        expiresAt,
        clientIp,
        request.headers.get("user-agent") || null,
        isLoginMode,
      ]
    );
    return res.rows[0];
  });
  const dbValidationMs = Date.now() - dbStart;

  let identityId = null;
  if (isLoginMode) {
    if (!row?.owner_identity_id || !row?.owner_has_google || !row?.created_challenge_id) {
      capturePostHog(env, waitUntilFn, "otp_challenge_failed", row?.owner_identity_id || "anonymous", {
        source: "cloudflare_worker",
        endpoint: "start",
        mode: "login",
        result: "failure",
        failure_code: "GOOGLE_REQUIRED",
        http_status: 403,
        db_validation_ms: dbValidationMs,
        latency_ms: Date.now() - reqStart,
        worker_region: workerRegion,
        trace_id: traceId,
      });
      return jsonResponse(
        {
          success: false,
          code: "GOOGLE_REQUIRED",
          errorTitle: "Connect with Google first",
          error:
            "This WhatsApp number is not connected to any Google account yet. Please sign in with Google first, then verify your WhatsApp number.",
        },
        403
      );
    }
    identityId = row.owner_identity_id;
  } else {
    if (!row?.session_identity_id) {
      capturePostHog(env, waitUntilFn, "otp_challenge_failed", "anonymous", {
        source: "cloudflare_worker",
        endpoint: "start",
        mode: "link",
        result: "failure",
        failure_code: "INVALID_SESSION",
        http_status: 401,
        db_validation_ms: dbValidationMs,
        latency_ms: Date.now() - reqStart,
        worker_region: workerRegion,
        trace_id: traceId,
      });
      return jsonResponse(
        {
          success: false,
          code: "INVALID_SESSION",
          error: "Please sign in with Google first before verifying WhatsApp.",
        },
        401
      );
    }

    identityId = row.session_identity_id;

    if (
      row.caller_existing_phone &&
      row.caller_existing_phone !== encClaimedE164 &&
      row.caller_existing_phone !== cleanPhone
    ) {
      const existing = decryptPII(row.caller_existing_phone, env) || row.caller_existing_phone;
      capturePostHog(env, waitUntilFn, "otp_challenge_failed", identityId, {
        source: "cloudflare_worker",
        endpoint: "start",
        mode: "link",
        result: "failure",
        failure_code: "ACCOUNT_ALREADY_HAS_PHONE",
        http_status: 409,
        db_validation_ms: dbValidationMs,
        latency_ms: Date.now() - reqStart,
        worker_region: workerRegion,
        trace_id: traceId,
      });
      return jsonResponse(
        {
          success: false,
          code: "ACCOUNT_ALREADY_HAS_PHONE",
          existingUserPhone: existing,
          error: `Your account already has phone number ${existing} attached. You must remove it in Profile Settings before connecting a different number.`,
        },
        409
      );
    }

    if (row.owner_identity_id && row.owner_identity_id !== identityId) {
      const rawGoogleEmail = row.owner_google_email ? decryptPII(row.owner_google_email, env) : "";
      const rawLocalEmail = row.owner_local_email ? decryptPII(row.owner_local_email, env) : "";
      const authEmail = row.owner_auth_email || row.owner_profile_email || "";
      const hasAuthGoogle = Boolean(row.owner_has_auth_google);
      const resolvedPrimaryEmail = rawGoogleEmail || authEmail || rawLocalEmail;
      const isGoogleBound = Boolean(rawGoogleEmail || hasAuthGoogle || authEmail);

      const failureCode =
        rawGoogleEmail || rawLocalEmail || authEmail || hasAuthGoogle
          ? "PHONE_ALREADY_CONNECTED_TO_GOOGLE"
          : "TELEGRAM_ALREADY_LINKED";

      capturePostHog(env, waitUntilFn, "otp_challenge_failed", identityId, {
        source: "cloudflare_worker",
        endpoint: "start",
        mode: "link",
        result: "failure",
        failure_code: failureCode,
        http_status: 409,
        db_validation_ms: dbValidationMs,
        latency_ms: Date.now() - reqStart,
        worker_region: workerRegion,
        trace_id: traceId,
      });

      if (failureCode === "PHONE_ALREADY_CONNECTED_TO_GOOGLE") {
        const maskedHint = resolvedPrimaryEmail ? ` (${maskEmail(resolvedPrimaryEmail, env)})` : "";
        return jsonResponse(
          {
            success: false,
            code: failureCode,
            error: `This phone number (${cleanPhone}) is already attached to another ${
              isGoogleBound ? "Google account" : "account"
            }${maskedHint}. One phone number cannot be connected to two Google accounts — remove it from that account's Profile Settings first.`,
          },
          409
        );
      }

      return jsonResponse(
        {
          success: false,
          code: failureCode,
          error: "This phone number is already linked to another SplitLedger user.",
        },
        409
      );
    }
  }

  // Authoritative challenge creation telemetry
  capturePostHog(env, waitUntilFn, "otp_challenge_created", identityId, {
    source: "cloudflare_worker",
    endpoint: "start",
    result: "success",
    db_validation_ms: dbValidationMs,
    latency_ms: Date.now() - reqStart,
    worker_region: workerRegion,
    trace_id: traceId,
  });

  // Generate 6-digit OTP and dispatch directly to Durable Object -> J2 WebSocket (no extra HTTP hop!)
  const otpCode = crypto.randomInt(100000, 999999).toString();
  const otpHash = hashToken(otpCode, env);

  const digits = cleanPhone.replace(/[^0-9]/g, "");
  const fullPhone = digits.length <= 10 ? countryCode + digits : digits;
  const waJob = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    traceId,
    identityId,
    attempt: 1,
    enqueuedAtMs: Date.now(),
    phone: fullPhone,
    message: `Your SplitLedger verification code is: ${otpCode}\nEnter this code to verify your WhatsApp number.`,
    countryCode,
    createdAt: new Date().toISOString(),
  };

  let automationQueued = false;
  let queuePosition = 1;
  let estimatedWaitSeconds = 8;
  try {
    const enqRes = await stub.fetch(
      new Request("https://do/api/wa?action=enqueue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job: waJob }),
      })
    );
    const enqData = await enqRes.json().catch(() => ({}));
    automationQueued = enqRes.ok;
    if (typeof enqData?.pending === "number" && enqData.pending > 0) {
      queuePosition = enqData.pending;
    }
    estimatedWaitSeconds = enqData?.pushedViaWs ? 6 : Math.max(8, queuePosition * 4);
  } catch {
    // non-fatal
  }

  const businessNumber = (env.WHATSAPP_BUSINESS_NUMBER || "919207293021").replace(/[^0-9]/g, "");
  const verifyMsg = `VERIFY ${challengeId} ${secretToken}`;
  const claimToken = signClaimToken(
    {
      cid: challengeId,
      otpHash,
      e164: cleanPhone,
      name: displayName,
      identityId,
      purpose: isLoginMode ? "login" : "link",
      exp: Date.now() + 600_000,
    },
    env
  );

  return jsonResponse(
    {
      success: true,
      challengeId,
      traceId,
      channel: "whatsapp",
      whatsappUrl: `https://wa.me/${businessNumber}?text=${encodeURIComponent(verifyMsg)}`,
      whatsappAppUrl: `whatsapp://send?phone=${businessNumber}&text=${encodeURIComponent(verifyMsg)}`,
      e164: cleanPhone,
      expiresAt: expiresAt.toISOString(),
      automationQueued,
      queuePosition,
      estimatedWaitSeconds,
      claimToken,
    },
    201
  );
}

async function handleOtpVerify(request, env, ctx) {
  const reqStart = Date.now();
  const workerRegion = request.cf?.colo || "edge";
  const waitUntilFn = ctx?.waitUntil?.bind(ctx);

  const body = await request.json().catch(() => ({}));
  const challengeId = typeof body?.challengeId === "string" ? body.challengeId.trim() : "";
  const otp = typeof body?.otp === "string" ? body.otp.trim() : "";
  const claimToken = typeof body?.claimToken === "string" ? body.claimToken.trim() : "";

  if (!challengeId || !otp || otp.length < 4) {
    capturePostHog(env, waitUntilFn, "otp_verify_failed", "anonymous", {
      source: "cloudflare_worker",
      endpoint: "verify",
      result: "failure",
      failure_code: "OTP_REQUIRED",
      http_status: 400,
      latency_ms: Date.now() - reqStart,
      worker_region: workerRegion,
      trace_id: challengeId || undefined,
    });
    return jsonResponse(
      { success: false, error: "Please enter the verification code sent to your WhatsApp." },
      400
    );
  }

  const claim = verifyClaimToken(claimToken, env);
  if (!claim || claim.cid !== challengeId) {
    capturePostHog(env, waitUntilFn, "otp_verify_failed", claim?.identityId || "anonymous", {
      source: "cloudflare_worker",
      endpoint: "verify",
      result: "failure",
      failure_code: "CLAIM_EXPIRED_OR_INVALID",
      http_status: 403,
      latency_ms: Date.now() - reqStart,
      worker_region: workerRegion,
      trace_id: challengeId,
    });
    return jsonResponse(
      { success: false, error: "Verification session expired. Please request a new code." },
      403
    );
  }

  const candidateOtpHash = hashToken(otp, env);
  if (!claim.otpHash || !timingSafeHexEqual(candidateOtpHash, claim.otpHash)) {
    capturePostHog(env, waitUntilFn, "otp_verify_failed", claim.identityId || "anonymous", {
      source: "cloudflare_worker",
      endpoint: "verify",
      result: "failure",
      failure_code: "OTP_MISMATCH",
      http_status: 400,
      latency_ms: Date.now() - reqStart,
      worker_region: workerRegion,
      trace_id: challengeId,
    });
    return jsonResponse(
      { success: false, error: "Invalid verification code. Please check WhatsApp and try again." },
      400
    );
  }

  const e164 = claim.e164 || "";
  if (!e164) {
    return jsonResponse(
      { success: false, error: "Phone number missing from verification session." },
      400
    );
  }

  const encPhone = encryptPII(e164, env);
  const rawSessionToken = extractBearerToken(request);
  const sessionTokenHash = rawSessionToken
    ? crypto.createHash("sha256").update(rawSessionToken).digest("hex")
    : null;

  const dbStart = Date.now();
  const dbOutcome = await withPg(env, async (client) => {
    await client.query(
      `UPDATE public.phone_verification_challenges
       SET verification_status = 'VERIFIED',
           verified_at = clock_timestamp(),
           actual_sender_number = $2,
           actual_sender_e164 = $2,
           numbers_match = true
       WHERE challenge_id = $1
         AND verification_status IN ('PENDING', 'VERIFIED');`,
      [challengeId, encPhone]
    );

    let activeIdentityId = claim.identityId || null;
    let activeDisplayName = "";
    let activeEmail = "";

    let newSessionToken = null;
    const isLoginPurpose = claim.purpose === "login";

    if (isLoginPurpose && claim.identityId) {
      const gRes = await client.query(
        `SELECT
           (
             EXISTS (SELECT 1 FROM public.google_oauth_accounts g WHERE g.identity_id = $1 AND g.email IS NOT NULL)
             OR EXISTS (SELECT 1 FROM auth.identities ai WHERE ai.user_id = $1 AND ai.provider = 'google')
             OR EXISTS (SELECT 1 FROM public.identity_auth_methods iam WHERE iam.identity_id = $1 AND iam.provider_code = 'google_oauth')
           ) AS has_google,
           (SELECT u.email FROM auth.users u WHERE u.id = $1 LIMIT 1) AS auth_email,
           (SELECT up.primary_email FROM public.profiles up WHERE up.id = $1 LIMIT 1) AS profile_email,
           (SELECT up.full_name FROM public.profiles up WHERE up.id = $1 LIMIT 1) AS profile_full_name;`,
        [claim.identityId]
      );
      const gRow = gRes.rows[0];
      if (!gRow?.has_google) {
        return { googleRequired: true };
      }
      activeIdentityId = claim.identityId;
      activeDisplayName = gRow.profile_full_name || "";
      activeEmail = gRow.auth_email || gRow.profile_email || "";
      const rawNewToken = crypto.randomBytes(32).toString("hex");
      const newTokenHash = crypto.createHash("sha256").update(rawNewToken).digest("hex");
      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      await client.query(
        `INSERT INTO public.auth_sessions (identity_id, session_token_hash, ip_address, user_agent, expires_at)
         VALUES ($1, $2, NULL, NULL, $3);`,
        [activeIdentityId, newTokenHash, expiresAt]
      );
      newSessionToken = rawNewToken;
    }

    if (!isLoginPurpose && sessionTokenHash) {
      const sRes = await client.query(
        `SELECT
           i.id AS identity_id,
           p.display_name,
           up.full_name AS profile_full_name,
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
           AND i.is_active = true
         LIMIT 1;`,
        [sessionTokenHash]
      );
      if (sRes.rows.length > 0) {
        const sRow = sRes.rows[0];
        activeIdentityId = sRow.identity_id;
        activeDisplayName = decryptPII(sRow.display_name, env) || sRow.profile_full_name || "";
        activeEmail =
          decryptPII(sRow.local_email || sRow.google_email, env) ||
          sRow.profile_email ||
          sRow.auth_email ||
          "";
      }
    }

    if (!activeIdentityId) {
      return { googleRequired: true };
    }

    if (!isLoginPurpose) {
      await client.query(
        `SELECT * FROM public.cloud_link_phone_identity($1, $2, NULL, NULL);`,
        [encPhone, activeIdentityId]
      );
    }
    const uniRes = await client.query(
      `SELECT public.cloud_get_unified_identity($1) AS unified;`,
      [activeIdentityId]
    );
    const unified = uniRes.rows[0]?.unified || null;
    const googleEmail = unified?.google?.email ? decryptPII(unified.google.email, env) : "";
    const credEmail = unified?.credentials?.email ? decryptPII(unified.credentials.email, env) : "";
    const uniDisplayName = unified?.profile?.displayName
      ? decryptPII(unified.profile.displayName, env)
      : "";
    const email = googleEmail || credEmail || activeEmail || "";
    const resolvedName =
      (!isPlaceholderDisplayName(uniDisplayName) ? uniDisplayName : null) ||
      (!isPlaceholderDisplayName(activeDisplayName) ? activeDisplayName : null) ||
      claim.name ||
      "SplitLedger User";

    return {
      identityId: activeIdentityId,
      newSessionToken,
      user: {
        id: activeIdentityId,
        name: resolvedName,
        phone: e164,
        email,
        hasGoogle: Boolean(googleEmail) || isLoginPurpose,
        hasGmail: isGmailEmail(email),
        hasPhone: true,
        photo: unified?.google?.photo || null,
      },
    };
  });
  const dbValidationMs = Date.now() - dbStart;

  if (dbOutcome?.googleRequired) {
    return jsonResponse(
      {
        success: false,
        code: "GOOGLE_REQUIRED",
        errorTitle: "Connect with Google first",
        error:
          "This WhatsApp number is not connected to any Google account yet. Please sign in with Google first, then verify your WhatsApp number.",
      },
      403
    );
  }

  capturePostHog(env, waitUntilFn, "otp_verified", dbOutcome.identityId, {
    source: "cloudflare_worker",
    endpoint: "verify",
    result: "success",
    http_status: 200,
    db_validation_ms: dbValidationMs,
    latency_ms: Date.now() - reqStart,
    has_google: dbOutcome.user.hasGoogle,
    worker_region: workerRegion,
    trace_id: challengeId,
  });

  return jsonResponse({
    success: true,
    status: "verified",
    phoneNumber: e164,
    identityId: dbOutcome.identityId,
    user: dbOutcome.user,
    hasGoogle: dbOutcome.user.hasGoogle,
    hasGmail: dbOutcome.user.hasGmail,
    ...(dbOutcome.newSessionToken ? { sessionToken: dbOutcome.newSessionToken } : {}),
  });
}

async function handleOtpCancel(request, env, ctx) {
  const reqStart = Date.now();
  const workerRegion = request.cf?.colo || "edge";
  const waitUntilFn = ctx?.waitUntil?.bind(ctx);

  const body = await request.json().catch(() => ({}));
  const challengeId = typeof body?.challengeId === "string" ? body.challengeId.trim() : "";
  const reason = body?.reason === "expired" ? "expired" : "user_cancelled";
  if (!challengeId) {
    return jsonResponse({ success: false, error: "Challenge ID is required" }, 400);
  }

  const nextStatus = reason === "expired" ? "EXPIRED" : "CANCELLED";
  const row = await withPg(env, async (client) => {
    const res = await client.query(
      `UPDATE public.phone_verification_challenges
       SET verification_status = $2
       WHERE challenge_id = $1 AND verification_status = 'PENDING'
       RETURNING identity_id;`,
      [challengeId, nextStatus]
    );
    return res.rows[0] || null;
  });

  if (row) {
    const eventName = reason === "expired" ? "otp_challenge_expired" : "otp_challenge_cancelled";
    capturePostHog(env, waitUntilFn, eventName, row.identity_id || "anonymous", {
      source: "cloudflare_worker",
      endpoint: "cancel",
      result: reason,
      http_status: 200,
      latency_ms: Date.now() - reqStart,
      worker_region: workerRegion,
      trace_id: challengeId,
    });
  }

  return jsonResponse({ success: true, challengeId, cancelled: Boolean(row), status: nextStatus });
}

// ── Persistent Durable Object Queue, WebSocket Hibernation, ACK & Telemetry ──

export class WhatsAppQueueDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.lastDisconnectedAt = null;
  }

  emitTelemetry(event, distinctId, props = {}) {
    capturePostHog(
      this.env,
      (p) => this.ctx.waitUntil(p),
      event,
      distinctId || "device-sm-j200g",
      {
        device_model: "SM-J200G",
        ...props,
      }
    );
  }

  async getState() {
    const [queue, inflight] = await Promise.all([
      this.ctx.storage.get("queue"),
      this.ctx.storage.get("inflight"),
    ]);
    return {
      queue: Array.isArray(queue) ? queue : [],
      inflight: inflight && typeof inflight === "object" ? inflight : {},
    };
  }

  async saveState(queue, inflight) {
    await Promise.all([
      this.ctx.storage.put("queue", queue),
      this.ctx.storage.put("inflight", inflight),
    ]);
  }

  /**
   * Moves any un-ACKed inflight jobs back to the front of the queue for safe retry.
   */
  async requeueInflight(onlyStaleMs = 0) {
    const { queue, inflight } = await this.getState();
    const now = Date.now();
    const toRestore = [];

    for (const [jobId, entry] of Object.entries(inflight)) {
      const elapsedMs = now - (entry.sentAt || now);
      if (!onlyStaleMs || elapsedMs >= onlyStaleMs) {
        if (elapsedMs >= 30_000) {
          this.emitTelemetry("wa_ack_timeout", entry.job?.identityId || "device-sm-j200g", {
            source: "durable_object",
            result: "timeout",
            latency_ms: elapsedMs,
            attempt_number: entry.job?.attempt || 1,
            trace_id: entry.job?.traceId || jobId,
          });
        }
        const recoveredJob = {
          ...entry.job,
          attempt: (entry.job?.attempt || 1) + 1,
        };
        toRestore.push(recoveredJob);
        delete inflight[jobId];

        this.emitTelemetry("wa_job_recovered", recoveredJob.identityId || "device-sm-j200g", {
          source: "durable_object",
          result: "recovered",
          attempt_number: recoveredJob.attempt,
          trace_id: recoveredJob.traceId || jobId,
        });
      }
    }

    if (toRestore.length > 0) {
      queue.unshift(...toRestore);
      await this.saveState(queue, inflight);
    }
    return { queue, inflight, restoredCount: toRestore.length };
  }

  async dispatchNextIfReady(targetWs = null) {
    const sockets = targetWs ? [targetWs] : this.ctx.getWebSockets();
    if (sockets.length === 0) return false;

    const { queue, inflight } = await this.getState();
    if (Object.keys(inflight).length > 0 || queue.length === 0) {
      return false;
    }

    const job = queue.shift();
    const attempt = job.attempt || 1;
    const dispatchedAt = Date.now();
    inflight[job.id] = { job, sentAt: dispatchedAt };
    await this.saveState(queue, inflight);

    if (attempt > 1) {
      this.emitTelemetry("wa_job_retry_started", job.identityId || "device-sm-j200g", {
        source: "durable_object",
        result: "retrying",
        attempt_number: attempt,
        queue_wait_ms: job.enqueuedAtMs ? dispatchedAt - job.enqueuedAtMs : undefined,
        trace_id: job.traceId || job.id,
      });
    }

    const payload = JSON.stringify({ type: "job", job });
    for (const ws of sockets) {
      try {
        ws.send(payload);
        return true;
      } catch {
        // try next
      }
    }

    delete inflight[job.id];
    queue.unshift(job);
    await this.saveState(queue, inflight);
    return false;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const action = url.searchParams.get("action");

    // ── WebSocket Upgrade (Hibernation API) ──
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      this.ctx.acceptWebSocket(server);

      const { queue, restoredCount } = await this.requeueInflight(0);
      const isReconnect = Boolean(this.lastDisconnectedAt);
      const reconnectGapMs = this.lastDisconnectedAt ? Date.now() - this.lastDisconnectedAt : 0;
      this.lastDisconnectedAt = null;

      this.emitTelemetry(
        isReconnect ? "wa_device_reconnected" : "wa_device_connected",
        "device-sm-j200g",
        {
          source: "durable_object",
          result: "connected",
          pending_count: queue.length,
          recovered_count: restoredCount,
          ...(isReconnect ? { reconnect_gap_ms: reconnectGapMs } : {}),
        }
      );

      await this.dispatchNextIfReady(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const effectiveAction = action || body.action;

      if (effectiveAction === "register") {
        if (!body.fcmToken) {
          return jsonResponse({ error: "fcmToken is required" }, 400);
        }
        const record = {
          token: String(body.fcmToken),
          device: body.device || "Android",
          updatedAt: new Date().toISOString(),
        };
        await this.ctx.storage.put("fcm_token", record);
        return jsonResponse({ registered: true, storage: "cloudflare-durable-object" });
      }

      if (effectiveAction === "enqueue") {
        const { queue, inflight } = await this.getState();
        const job = body.job;
        queue.push(job);
        if (queue.length > 500) queue.shift();
        await this.saveState(queue, inflight);

        this.emitTelemetry("otp_job_queued", job.identityId || "device-sm-j200g", {
          source: "durable_object",
          result: "queued",
          pending_count: queue.length + Object.keys(inflight).length,
          ws_connected: this.ctx.getWebSockets().length > 0,
          attempt_number: job.attempt || 1,
          trace_id: job.traceId || job.id,
        });

        const pushedViaWs = await this.dispatchNextIfReady();
        const after = await this.getState();
        const totalPending = after.queue.length + Object.keys(after.inflight).length;

        return jsonResponse({
          queued: true,
          pushedViaWs,
          pending: totalPending,
        });
      }

      if (effectiveAction === "ack") {
        const jobId = body.jobId;
        const { queue, inflight } = await this.getState();
        const entry = jobId ? inflight[jobId] : null;
        if (entry) {
          delete inflight[jobId];
          await this.saveState(queue, inflight);
          this.emitTelemetry("otp_job_acknowledged", entry.job?.identityId || "device-sm-j200g", {
            source: "durable_object",
            result: "success",
            latency_ms: Date.now() - (entry.sentAt || Date.now()),
            attempt_number: entry.job?.attempt || 1,
            trace_id: entry.job?.traceId || jobId,
          });
          await this.dispatchNextIfReady();
        }
        return jsonResponse({ acked: Boolean(entry) });
      }

      if (effectiveAction === "get_token") {
        const record = await this.ctx.storage.get("fcm_token");
        return jsonResponse({ record: record || null });
      }
    }

    if (request.method === "GET") {
      if (action === "poll") {
        const { queue, inflight } = await this.getState();
        const job = queue.shift() || null;
        if (job) {
          await this.saveState(queue, inflight);
        }
        return jsonResponse({ job });
      }

      if (action === "status") {
        const { queue, inflight } = await this.getState();
        const record = await this.ctx.storage.get("fcm_token");
        const wsCount = this.ctx.getWebSockets().length;
        const inflightCount = Object.keys(inflight).length;
        return jsonResponse({
          pending: queue.length + inflightCount,
          queued: queue.length,
          inflight: inflightCount,
          wsConnected: wsCount > 0,
          wsConnections: wsCount,
          fcmTokenRegistered: Boolean(record?.token),
          device: record?.device || null,
          updatedAt: record?.updatedAt || null,
        });
      }
    }

    return jsonResponse({ error: "Not found" }, 404);
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== "string") return;
    if (message === "ping") {
      ws.send("pong");
      return;
    }

    let data;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }

    // J2 confirms job delivery right after receiving it over WebSocket
    if (data.type === "delivered" && data.jobId) {
      const { inflight } = await this.getState();
      const entry = inflight[data.jobId];
      const job = entry?.job;
      this.emitTelemetry("otp_job_delivered_to_device", job?.identityId || "device-sm-j200g", {
        source: "durable_object",
        result: "delivered",
        queue_wait_ms: job?.enqueuedAtMs ? Date.now() - job.enqueuedAtMs : undefined,
        attempt_number: job?.attempt || 1,
        device_model: data.deviceModel || "SM-J200G",
        app_version: data.appVersion || "1.0.0",
        trace_id: data.traceId || job?.traceId || data.jobId,
      });
      return;
    }

    // J2 sends ACK only after WhatsApp launch/send execution (or dedup confirmation)
    if (data.type === "ack" && data.jobId) {
      const { queue, inflight } = await this.getState();
      const entry = inflight[data.jobId];
      if (entry) {
        delete inflight[data.jobId];
        await this.saveState(queue, inflight);
        this.emitTelemetry("otp_job_acknowledged", entry.job?.identityId || "device-sm-j200g", {
          source: "durable_object",
          result: "success",
          latency_ms: Date.now() - (entry.sentAt || Date.now()),
          attempt_number: entry.job?.attempt || 1,
          deduplicated: Boolean(data.deduplicated),
          device_model: data.deviceModel || "SM-J200G",
          app_version: data.appVersion || "1.0.0",
          trace_id: entry.job?.traceId || data.jobId,
        });
      }
      await this.dispatchNextIfReady(ws);
      return;
    }

    if (data.type === "nack" && data.jobId) {
      const { queue, inflight } = await this.getState();
      const entry = inflight[data.jobId];
      if (entry) {
        queue.unshift({ ...entry.job, attempt: (entry.job?.attempt || 1) + 1 });
        delete inflight[data.jobId];
        await this.saveState(queue, inflight);
      }
      return;
    }

    // Forward sanitized J2 lifecycle/execution telemetry to PostHog via Worker
    if (data.type === "telemetry" && data.event) {
      const props = data.props && typeof data.props === "object" ? data.props : {};
      let distinctId = "device-sm-j200g";
      if (props.jobId) {
        const { inflight } = await this.getState();
        distinctId = inflight[props.jobId]?.job?.identityId || distinctId;
      }
      this.emitTelemetry(String(data.event), distinctId, {
        source: "android",
        device_model: data.deviceModel || "SM-J200G",
        app_version: data.appVersion || "1.0.0",
        ...props,
      });
      return;
    }

    if (data.type === "ready") {
      await this.requeueInflight(0);
      await this.dispatchNextIfReady(ws);
    }
  }

  async webSocketClose(ws, code) {
    try {
      ws.close(1000, "Closed");
    } catch {
      // ignore
    }
    if (this.ctx.getWebSockets().length === 0) {
      this.lastDisconnectedAt = Date.now();
      const { queue, restoredCount } = await this.requeueInflight(0);
      this.emitTelemetry("wa_device_disconnected", "device-sm-j200g", {
        source: "durable_object",
        result: "disconnected",
        close_code: code || 1000,
        pending_count: queue.length,
        recovered_count: restoredCount,
      });
    }
  }

  async webSocketError(ws) {
    try {
      ws.close(1011, "WebSocket error");
    } catch {
      // ignore
    }
    if (this.ctx.getWebSockets().length === 0) {
      this.lastDisconnectedAt = Date.now();
      const { queue, restoredCount } = await this.requeueInflight(0);
      this.emitTelemetry("wa_device_disconnected", "device-sm-j200g", {
        source: "durable_object",
        result: "error",
        pending_count: queue.length,
        recovered_count: restoredCount,
      });
    }
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const id = env.WA_QUEUE.idFromName("default");
    const stub = env.WA_QUEUE.get(id);

    // ── Complete WhatsApp OTP Backend Endpoints (Cloudflare -> Supabase + DO) ──
    if (request.method === "POST") {
      try {
        if (url.pathname === "/api/wa/otp/start") {
          return await handleOtpStart(request, env, stub, ctx);
        }
        if (url.pathname === "/api/wa/otp/verify") {
          return await handleOtpVerify(request, env, ctx);
        }
        if (url.pathname === "/api/wa/otp/cancel") {
          return await handleOtpCancel(request, env, ctx);
        }
      } catch (err) {
        capturePostHog(env, ctx?.waitUntil?.bind(ctx), "otp_challenge_failed", "anonymous", {
          source: "cloudflare_worker",
          endpoint: url.pathname,
          result: "failure",
          failure_code: "INTERNAL_ERROR",
          http_status: 500,
          worker_region: request.cf?.colo || "edge",
        });
        return jsonResponse(
          { success: false, error: err?.message || "WhatsApp OTP backend error" },
          500
        );
      }
    }

    if (url.pathname !== "/api/wa" && url.pathname !== "/") {
      return jsonResponse({ error: "Not found" }, 404);
    }

    const action = url.searchParams.get("action");

    // Forward WebSocket upgrades directly to the Durable Object
    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      return stub.fetch(request);
    }

    if (request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const effectiveAction = action || body.action;

      if (effectiveAction === "register" || effectiveAction === "ack") {
        return stub.fetch(
          new Request(`https://do/api/wa?action=${effectiveAction}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          })
        );
      }

      const { phone, message, countryCode } = body;
      if (!phone || !message) {
        return jsonResponse({ error: "phone and message are required" }, 400);
      }
      const cleanPhone = String(phone).replace(/[^0-9]/g, "");
      const code = String(countryCode || "91").replace(/[^0-9]/g, "");
      const fullPhone = cleanPhone.length <= 10 ? code + cleanPhone : cleanPhone;

      const job = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        traceId: body.traceId || null,
        attempt: 1,
        enqueuedAtMs: Date.now(),
        phone: fullPhone,
        message: String(message),
        countryCode: code,
        createdAt: new Date().toISOString(),
      };

      const enqRes = await stub.fetch(
        new Request("https://do/api/wa?action=enqueue", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ job }),
        })
      );
      const enqData = await enqRes.json().catch(() => ({}));
      const pushedViaWs = Boolean(enqData.pushedViaWs);
      const pending = typeof enqData.pending === "number" ? enqData.pending : 1;

      let fcmSent = false;
      let fcmError = null;
      if (!pushedViaWs && env.FIREBASE_SERVICE_ACCOUNT) {
        try {
          const tokenRes = await stub.fetch(
            new Request("https://do/api/wa?action=get_token", { method: "POST" })
          );
          const { record } = await tokenRes.json();
          if (record?.token) {
            await sendFcmPush(env.FIREBASE_SERVICE_ACCOUNT, record.token, job);
            fcmSent = true;
          }
        } catch (err) {
          fcmError = err?.message || String(err);
        }
      }

      return jsonResponse(
        {
          queued: true,
          pushedViaWs,
          fcmSent,
          pending,
          storage: "cloudflare-durable-object",
          ...(fcmError ? { fcmError } : {}),
          job,
        },
        201
      );
    }

    if (request.method === "GET") {
      if (action === "poll") {
        return stub.fetch(new Request("https://do/api/wa?action=poll"));
      }

      if (action === "status") {
        const doRes = await stub.fetch(new Request("https://do/api/wa?action=status"));
        const statusData = await doRes.json();
        return jsonResponse({
          ok: true,
          storage: "cloudflare-durable-object",
          fcmConfigured: Boolean(env.FIREBASE_SERVICE_ACCOUNT),
          ...statusData,
        });
      }

      return jsonResponse({
        ok: true,
        service: "wa-automate-api (Cloudflare Worker + Durable Object + Supabase + PostHog)",
        usage: {
          otp_start: "POST /api/wa/otp/start",
          otp_verify: "POST /api/wa/otp/verify",
          otp_cancel: "POST /api/wa/otp/cancel",
          websocket: "GET /api/wa?action=ws (Upgrade: websocket)",
          send_message: "POST /api/wa { phone, message, countryCode? }",
          check_status: "GET /api/wa?action=status",
        },
      });
    }

    return jsonResponse({ error: "Not found" }, 404);
  },
};
