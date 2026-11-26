import { DurableObject } from "cloudflare:workers";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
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

// ── Persistent Durable Object Queue & Device Token Store ──

export class WhatsAppQueueDO extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    const action = url.searchParams.get("action");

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

      // Enqueue job
      if (effectiveAction === "enqueue") {
        const queue = (await this.ctx.storage.get("queue")) || [];
        queue.push(body.job);
        if (queue.length > 100) queue.shift();
        await this.ctx.storage.put("queue", queue);
        return jsonResponse({ queued: true, pending: queue.length });
      }

      if (effectiveAction === "get_token") {
        const record = await this.ctx.storage.get("fcm_token");
        return jsonResponse({ record: record || null });
      }
    }

    if (request.method === "GET") {
      if (action === "poll") {
        const queue = (await this.ctx.storage.get("queue")) || [];
        const job = queue.shift() || null;
        if (job) {
          await this.ctx.storage.put("queue", queue);
        }
        return jsonResponse({ job });
      }

      if (action === "status") {
        const queue = (await this.ctx.storage.get("queue")) || [];
        const record = await this.ctx.storage.get("fcm_token");
        return jsonResponse({
          pending: queue.length,
          fcmTokenRegistered: Boolean(record?.token),
          device: record?.device || null,
          updatedAt: record?.updatedAt || null,
        });
      }
    }

    return jsonResponse({ error: "Not found" }, 404);
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (url.pathname !== "/api/wa" && url.pathname !== "/") {
      return jsonResponse({ error: "Not found" }, 404);
    }

    const id = env.WA_QUEUE.idFromName("default");
    const stub = env.WA_QUEUE.get(id);
    const action = url.searchParams.get("action");

    if (request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const effectiveAction = action || body.action;

      if (effectiveAction === "register") {
        return stub.fetch(
          new Request("https://do/api/wa?action=register", {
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
        phone: fullPhone,
        message: String(message),
        countryCode: code,
        createdAt: new Date().toISOString(),
      };

      // Try instant high-priority FCM push if configured
      let fcmSent = false;
      let fcmError = null;
      if (env.FIREBASE_SERVICE_ACCOUNT) {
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

      if (!fcmSent) {
        await stub.fetch(
          new Request("https://do/api/wa?action=enqueue", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ job }),
          })
        );
      }

      return jsonResponse(
        {
          queued: !fcmSent,
          fcmSent,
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
        service: "wa-automate-api (Cloudflare Worker + Durable Object)",
        usage: {
          register_fcm: "POST /api/wa?action=register { fcmToken, device? }",
          send_message: "POST /api/wa { phone, message, countryCode? }",
          poll_fallback: "GET /api/wa?action=poll",
          check_status: "GET /api/wa?action=status",
        },
      });
    }

    return jsonResponse({ error: "Method not allowed" }, 405);
  },
};
