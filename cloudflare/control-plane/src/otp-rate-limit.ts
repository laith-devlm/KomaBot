import { z } from "zod";

import { json } from "./http";

const OTP_SEND_PATH = "/api/auth/email-otp/send-verification-otp";
const RECIPIENT_WINDOW_MS = 15 * 60 * 1_000;
const RECIPIENT_MAX_ATTEMPTS = 3;
const RECIPIENT_COOLDOWN_MS = 30 * 1_000;
const RETENTION_MS = 24 * 60 * 60 * 1_000;
const recipientSchema = z.object({
  email: z.string().trim().min(1).max(254).toLowerCase(),
});

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function recipientKey(email: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(email)));
}

async function normalizedRecipient(request: Request): Promise<string | null> {
  try {
    const parsed = recipientSchema.safeParse(await request.clone().json());
    return parsed.success ? parsed.data.email : null;
  } catch {
    return null;
  }
}

/** Invalid requests keep flowing to Better Auth for validation. */
export async function limitedOTPResponse(
  request: Request,
  env: Env,
  profile: "account-pilot" | "legacy",
): Promise<Response | null> {
  const url = new URL(request.url);
  if (request.method !== "POST" || url.pathname !== OTP_SEND_PATH) return null;

  const email = await normalizedRecipient(request);
  if (!email) return null;

  const now = Date.now();
  const windowCutoff = now - RECIPIENT_WINDOW_MS;
  const key = await recipientKey(email, env.BETTER_AUTH_SECRET);
  const rateLimit = env.DB.prepare(
      `INSERT INTO otp_recipient_rate_limits
        (recipient_key, window_started_at, attempts, updated_at)
       VALUES (?, ?, 1, ?)
       ON CONFLICT(recipient_key) DO UPDATE SET
         window_started_at = CASE
           WHEN window_started_at <= ? THEN excluded.window_started_at
           ELSE window_started_at
         END,
         attempts = CASE
           WHEN window_started_at <= ? THEN 1
           ELSE attempts + 1
         END,
         updated_at = excluded.updated_at
       WHERE (? = 0 OR updated_at <= ?) AND (window_started_at <= ? OR attempts < ?)`,
    ).bind(
      key,
      now,
      now,
      windowCutoff,
      windowCutoff,
      profile === "account-pilot" ? 1 : 0,
      now - RECIPIENT_COOLDOWN_MS,
      windowCutoff,
      RECIPIENT_MAX_ATTEMPTS,
    );
  const [result] = profile === "account-pilot"
    ? [await rateLimit.run()]
    : await env.DB.batch([
      rateLimit,
      env.DB.prepare(
        "DELETE FROM otp_recipient_rate_limits WHERE updated_at < ?",
      ).bind(now - RETENTION_MS),
    ]);

  if (result.meta.changes !== 0) return null;
  if (profile === "legacy") return json({ success: true });
  const current = await env.DB.prepare(
    "SELECT window_started_at, attempts, updated_at FROM otp_recipient_rate_limits WHERE recipient_key = ?",
  ).bind(key).first<{ window_started_at: number; attempts: number; updated_at: number }>();
  const coolingDown = current && current.updated_at > now - RECIPIENT_COOLDOWN_MS;
  if (coolingDown) {
    const retryAfter = Math.max(1, Math.ceil((current.updated_at + RECIPIENT_COOLDOWN_MS - now) / 1_000));
    return new Response(JSON.stringify({ error: "email_delivery_cooldown" }), {
      status: 429,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "retry-after": String(retryAfter),
      },
    });
  }
  return json({ error: "rate_limited" }, 429);
}
