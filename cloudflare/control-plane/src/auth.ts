import { betterAuth } from "better-auth";
import { bearer, emailOTP } from "better-auth/plugins";

import type { ControlPlaneConfig } from "./config";
import { buildOTPEmail, sendOTPEmail, sendWithResend, type ResendEmailOutcome, type TransactionalEmailSender } from "./email";

export type OTPDeliveryResult =
  | { type: "accepted" }
  | { type: "unavailable" }
  | Exclude<ResendEmailOutcome, { type: "accepted" }>;

export interface OTPDeliveryState {
  result: OTPDeliveryResult | null;
}

const AUTH_SWEEP_LIMIT = 100;
const RATE_LIMIT_RETENTION_MS = 24 * 60 * 60 * 1_000;

export async function debitDailyOTPSendBudget(env: Env, now: Date = new Date()): Promise<boolean> {
  const utcDay = now.toISOString().slice(0, 10);
  const result = await env.DB.prepare(
    `INSERT INTO otp_daily_send_budget (utc_day, attempts)
     VALUES (?, 1)
     ON CONFLICT(utc_day) DO UPDATE SET attempts = attempts + 1
       WHERE attempts < 80
     RETURNING attempts`,
  ).bind(utcDay).first<{ attempts: number }>();
  return result !== null;
}

export function createAuth(
  env: Env,
  ctx: ExecutionContext,
  config: ControlPlaneConfig,
  requestId: string,
  delivery?: OTPDeliveryState,
  resendFetch?: typeof fetch,
  awaitBackgroundTasks = false,
) {
  return betterAuth({
    appName: "KomaBot",
    baseURL: config.authBaseURL,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    database: env.DB,
    trustedOrigins: [...config.allowedOrigins],
    logger: { disabled: true },
    // Better Auth would otherwise delete expired verification rows inline on
    // every OTP check (two serial D1 round trips). Expired codes still fail
    // their expiresAt check; the sweep runs after the sign-in response.
    verification: { disableCleanup: true },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 60,
      customRules: {
        "/email-otp/send-verification-otp": { window: 60, max: 5 },
        "/sign-in/email-otp": { window: 60, max: 10 },
      },
    },
    advanced: {
      useSecureCookies: true,
      ipAddress: {
        // Cloudflare writes this header at the edge. Do not trust a client-
        // supplied x-forwarded-for chain for rate limits or session metadata.
        ipAddressHeaders: ["cf-connecting-ip"],
      },
      // Better Auth 1.7.3+ introspects D1 as each auth instance starts (once per
      // request here) and makes auth requests wait on it: one more D1 round trip
      // per request for a schema the pinned migrations already fix.
      database: { generateId: "uuid", validateSchema: false },
      // Better Auth 1.7.30 calls backgroundTasks.handler and does not await it.
      // The official send omits the handler so runInBackgroundOrAwait waits for
      // Resend before that route can report success.
      ...(awaitBackgroundTasks ? {} : {
        backgroundTasks: {
          handler(promise) {
            ctx.waitUntil(promise);
          },
        },
      }),
    },
    plugins: [
      emailOTP({
        otpLength: 8,
        expiresIn: 10 * 60,
        allowedAttempts: 5,
        storeOTP: "hashed",
        resendStrategy: "rotate",
        disableSignUp: false,
        rateLimit: { window: 60, max: 5 },
        async sendVerificationOTP(input) {
          if (config.profile === "account-pilot") {
            if (config.emailProvider !== "resend" || !resendFetch) {
              if (delivery) delivery.result = { type: "unavailable" };
              console.error(JSON.stringify({ message: "email delivery is not configured", requestId }));
              return;
            }
            const apiKey = (env as unknown as { RESEND_API_KEY?: string }).RESEND_API_KEY;
            if (!apiKey?.trim()) {
              if (delivery) delivery.result = { type: "unavailable" };
              console.error(JSON.stringify({ message: "email delivery is not configured", requestId }));
              return;
            }
            const outcome = await sendWithResend(apiKey, buildOTPEmail(config.emailFrom, input), resendFetch);
            if (delivery) delivery.result = outcome;
            if (outcome.type !== "accepted") {
              console.error(JSON.stringify({ message: "transactional email send failed", requestId }));
            }
            return;
          }
          const sender = (env as unknown as { EMAIL?: TransactionalEmailSender }).EMAIL;
          if (!sender) {
            console.error(JSON.stringify({ message: "email delivery is not configured", requestId }));
            return;
          }
          await sendOTPEmail(sender, config.emailFrom, input, requestId);
        },
      }),
      bearer({ requireSignature: true }),
    ],
  });
}

export type ControlPlaneAuth = ReturnType<typeof createAuth>;

/**
 * The expired-verification cleanup that `verification.disableCleanup` turns
 * off, bounded to one batch. It is raw D1 so a sign-in pays one statement, and
 * it never needs the Better Auth context to start.
 */
export async function deleteExpiredVerifications(env: Env, limit: number = AUTH_SWEEP_LIMIT): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `DELETE FROM "verification"
      WHERE "verification"."expiresAt" < ?
        AND "id" IN (SELECT "id" FROM "verification" WHERE "expiresAt" < ? ORDER BY "expiresAt" LIMIT ?)`,
  ).bind(now, now, limit).run();
}

/** Hourly account-only maintenance: expired codes and sessions, and rate-limit
 * rows untouched for a day. Each table is capped so one run stays bounded. */
export async function sweepExpiredAuthRows(env: Env, batchSize: number = AUTH_SWEEP_LIMIT): Promise<void> {
  const now = new Date().toISOString();
  const rateLimitBefore = Date.now() - RATE_LIMIT_RETENTION_MS;
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM "verification"
        WHERE "verification"."expiresAt" < ?
          AND "id" IN (SELECT "id" FROM "verification" WHERE "expiresAt" < ? ORDER BY "expiresAt" LIMIT ?)`,
    ).bind(now, now, batchSize),
    env.DB.prepare(
      `DELETE FROM "session"
        WHERE "session"."expiresAt" < ?
          AND "id" IN (SELECT "id" FROM "session" WHERE "expiresAt" < ? ORDER BY "expiresAt" LIMIT ?)`,
    ).bind(now, now, batchSize),
    env.DB.prepare(
      `DELETE FROM "rateLimit"
        WHERE "rateLimit"."lastRequest" < ?
          AND "id" IN (SELECT "id" FROM "rateLimit" WHERE "lastRequest" < ? ORDER BY "lastRequest" LIMIT ?)`,
    ).bind(rateLimitBefore, rateLimitBefore, batchSize),
    env.DB.prepare(
      `DELETE FROM otp_recipient_rate_limits
        WHERE updated_at < ?
          AND recipient_key IN (
            SELECT recipient_key FROM otp_recipient_rate_limits
            WHERE updated_at < ? ORDER BY updated_at LIMIT ?
          )`,
    ).bind(rateLimitBefore, rateLimitBefore, batchSize),
  ]);
}

export async function accountSession(request: Request, auth: ControlPlaneAuth) {
  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer\s+([^\s]+)$/i);
  if (!match || match[1].startsWith("komabot_install_")) return null;

  return auth.api.getSession({
    headers: new Headers({ authorization: `Bearer ${match[1]}` }),
  });
}
