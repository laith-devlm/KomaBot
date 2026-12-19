import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";

import { readConfig } from "../src/config";
import { debitDailyOTPSendBudget } from "../src/auth";
import { createWorker } from "../src/index";

const BASE_URL = "https://auth.komabot.test";
const TEST_RESEND_KEY = "test-only-resend-key";

function accountEnv(overrides: Record<string, unknown> = {}): Env {
  return { ...env, CONTROL_PLANE_PROFILE: "account-pilot", ...overrides };
}

async function request(worker: ReturnType<typeof createWorker>, pathname: string, init: RequestInit, requestEnv: Env) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(`${BASE_URL}${pathname}`, init), requestEnv, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

describe("official auth email delivery wiring", () => {
  it("keeps delivery disabled by default and requires the named Resend binding when enabled", () => {
    expect(readConfig(accountEnv()).emailProvider).toBe("disabled");
    expect(() => readConfig(accountEnv({ EMAIL_PROVIDER: "resend" }))).toThrow(
      "RESEND_API_KEY is required when EMAIL_PROVIDER=resend",
    );
    expect(readConfig(accountEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: TEST_RESEND_KEY })).emailProvider)
      .toBe("resend");
    expect(() => readConfig(accountEnv({ EMAIL_PROVIDER: "smtp" }))).toThrow(
      "EMAIL_PROVIDER must be disabled or resend",
    );
  });

  it("returns unavailable instead of a false success when official sending is disabled", async () => {
    const sender = vi.fn<typeof fetch>();
    const worker = createWorker(fetch, fetch, sender);
    const response = await request(worker, "/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "person@example.net", type: "sign-in" }),
    }, accountEnv());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "email_delivery_unavailable" });
    expect(sender).not.toHaveBeenCalled();
    const verification = await env.DB.prepare('SELECT COUNT(*) AS count FROM "verification" WHERE identifier = ?')
      .bind("sign-in-otp-person@example.net").first<{ count: number }>();
    expect(verification?.count).toBe(0);
  });

  it("uses the production factory's default fetch for configured Resend delivery", async () => {
    const sender = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", sender);
    try {
      const response = await request(createWorker(), "/api/auth/email-otp/send-verification-otp", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://app.komabot.test" },
        body: JSON.stringify({ email: "person@example.net", type: "sign-in" }),
      }, accountEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: TEST_RESEND_KEY }));

      expect(response.status).toBe(200);
      expect(sender).toHaveBeenCalledOnce();
      expect(sender.mock.calls[0][0]).toBe("https://api.resend.com/emails");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports official delivery only after Resend settles", async () => {
    let release: ((response: Response) => void) | undefined;
    const sender = vi.fn<typeof fetch>().mockImplementation(
      () => new Promise((resolve) => {
        release = resolve;
      }),
    );
    const worker = createWorker(fetch, fetch, sender);
    const pending = request(worker, "/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://app.komabot.test" },
      body: JSON.stringify({ email: "delayed-delivery@example.net", type: "sign-in" }),
    }, accountEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: TEST_RESEND_KEY }));

    await vi.waitFor(() => expect(sender).toHaveBeenCalledOnce());
    const early = await Promise.race([
      pending.then((response) => response.status),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 50)),
    ]);
    expect(early).toBeNull();
    release!(new Response(null, { status: 202 }));
    const response = await pending;
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true });
  });

  it("invalidates an earlier code before a refused resend and permits a short-cooldown recovery", async () => {
    vi.useFakeTimers();
    const codes: string[] = [];
    const email = "rotation-recovery@example.net";
    const firstDispatch = vi.fn<typeof fetch>();
    firstDispatch.mockImplementation(async (_input, init) => {
      const payload = JSON.parse(String(init?.body)) as { text: string };
      const code = payload.text.match(/\b\d{8}\b/)?.[0] ?? "";
      codes.push(code);
      return codes.length === 1
        ? new Response(null, { status: 202 })
        : new Response(null, { status: 422 });
    });
    const worker = createWorker(fetch, fetch, firstDispatch);
    const requestEnv = accountEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: TEST_RESEND_KEY });
    const send = () => request(worker, "/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://app.komabot.test" },
      body: JSON.stringify({ email, type: "sign-in" }),
    }, requestEnv);
    const verify = (otp: string) => request(worker, "/api/auth/sign-in/email-otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, otp, name: "Recovery" }),
    }, requestEnv);
    try {
      const initial = await send();
      expect(initial.status).toBe(200);
      expect(codes[0]).toMatch(/^\d{8}$/);
      vi.advanceTimersByTime(30_001);

      const refused = await send();
      expect(refused.status).toBe(502);
      expect(firstDispatch).toHaveBeenCalledTimes(2);
      expect(codes[1]).toMatch(/^\d{8}$/);
      const priorGeneration = await verify(codes[0]!);
      expect(priorGeneration.status).toBe(400);
      const immediate = await send();
      expect(immediate.status).toBe(429);
      expect(immediate.headers.get("retry-after")).toBe("30");
      await expect(immediate.json()).resolves.toEqual({ error: "email_delivery_cooldown" });
      expect(firstDispatch).toHaveBeenCalledTimes(2);

      vi.advanceTimersByTime(30_001);
      const recoveryDispatch = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
        const payload = JSON.parse(String(init?.body)) as { text: string };
        codes.push(payload.text.match(/\b\d{8}\b/)?.[0] ?? "");
        return new Response(null, { status: 202 });
      });
      const recoveryWorker = createWorker(fetch, fetch, recoveryDispatch);
      const recovered = await request(recoveryWorker, "/api/auth/email-otp/send-verification-otp", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://app.komabot.test" },
        body: JSON.stringify({ email, type: "sign-in" }),
      }, requestEnv);
      expect(recovered.status).toBe(200);
      expect(recoveryDispatch).toHaveBeenCalledOnce();
      expect(codes[2]).toMatch(/^\d{8}$/);
      const accepted = await verify(codes[2]!);
      expect(accepted.status).toBe(200);
      const replayed = await verify(codes[2]!);
      expect(replayed.status).toBe(400);
      const sessions = await env.DB.prepare('SELECT COUNT(*) AS count FROM "session"')
        .first<{ count: number }>();
      expect(sessions?.count).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("admits exactly 80 concurrent sends per UTC day and resets at midnight", async () => {
    const beforeMidnight = new Date("2040-12-08T23:59:59.999Z");
    const results = await Promise.all(Array.from({ length: 100 }, () =>
      debitDailyOTPSendBudget(env, beforeMidnight)));
    expect(results.filter(Boolean)).toHaveLength(80);
    expect(results.filter((admitted) => !admitted)).toHaveLength(20);
    expect(await debitDailyOTPSendBudget(env, new Date("2040-12-09T00:00:00.000Z"))).toBe(true);
    const rows = await env.DB.prepare("SELECT utc_day, attempts FROM otp_daily_send_budget ORDER BY utc_day")
      .all<{ utc_day: string; attempts: number }>();
    expect(rows.results).toEqual([
      { utc_day: "2040-12-08", attempts: 80 },
      { utc_day: "2040-12-09", attempts: 1 },
    ]);
  });

  it("admits one simultaneous request for the same recipient across Worker factories", async () => {
    const send = vi.fn<typeof fetch>().mockImplementation(async () => new Response(null, { status: 202 }));
    const requestEnv = accountEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: TEST_RESEND_KEY });
    const workers = [createWorker(fetch, fetch, send), createWorker(fetch, fetch, send)];
    const results = await Promise.all(workers.map((worker, index) => request(
      worker,
      "/api/auth/email-otp/send-verification-otp",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://app.komabot.test",
          "cf-connecting-ip": `192.0.2.${index + 1}`,
        },
        body: JSON.stringify({ email: "simultaneous@example.net", type: "sign-in" }),
      },
      requestEnv,
    )));

    expect(results.map(({ status }) => status).sort()).toEqual([200, 429]);
    const limited = results.find(({ status }) => status === 429);
    await expect(limited?.json()).resolves.toEqual({ error: "email_delivery_cooldown" });
    expect(send).toHaveBeenCalledOnce();
    const budget = await env.DB.prepare("SELECT SUM(attempts) AS attempts FROM otp_daily_send_budget")
      .first<{ attempts: number }>();
    expect(budget?.attempts).toBe(1);
  });

  it("returns a stable cap response without writing an OTP or dispatching", async () => {
    const today = new Date().toISOString().slice(0, 10);
    await env.DB.prepare("INSERT INTO otp_daily_send_budget (utc_day, attempts) VALUES (?, 80) ON CONFLICT(utc_day) DO UPDATE SET attempts = 80")
      .bind(today).run();
    const sender = vi.fn<typeof fetch>();
    const response = await request(createWorker(fetch, fetch, sender), "/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "person@example.net", type: "sign-in" }),
    }, accountEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: TEST_RESEND_KEY }));

    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toEqual({ error: "rate_limited" });
    expect(sender).not.toHaveBeenCalled();
    const verification = await env.DB.prepare('SELECT COUNT(*) AS count FROM "verification" WHERE identifier = ?')
      .bind("sign-in-otp-person@example.net").first<{ count: number }>();
    expect(verification?.count).toBe(0);
    await env.DB.prepare("DELETE FROM otp_daily_send_budget WHERE utc_day = ?").bind(today).run();
  });

  it("fails closed when daily budget storage is unavailable", async () => {
    const sender = vi.fn<typeof fetch>();
    const requestEnv = accountEnv({
      EMAIL_PROVIDER: "resend",
      RESEND_API_KEY: TEST_RESEND_KEY,
      DB: new Proxy(env.DB, {
        get(target, property) {
          if (property === "prepare") {
            return (query: string) => {
              if (query.includes("otp_daily_send_budget")) throw new Error("fixture storage failure");
              return target.prepare(query);
            };
          }
          return Reflect.get(target, property);
        },
      }),
    });
    const response = await request(createWorker(fetch, fetch, sender), "/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "person@example.net", type: "sign-in" }),
    }, requestEnv);

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: "auth_unavailable" });
    expect(sender).not.toHaveBeenCalled();
  });

  it("rejects non sign-in OTP types before rate-limit or Better Auth work", async () => {
    const sender = vi.fn<typeof fetch>();
    const response = await request(createWorker(fetch, fetch, sender), "/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "person@example.net", type: "forget-password" }),
    }, accountEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: TEST_RESEND_KEY }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_request" });
    expect(sender).not.toHaveBeenCalled();
    const rateLimits = await env.DB.prepare('SELECT COUNT(*) AS count FROM "rateLimit"').first<{ count: number }>();
    expect(rateLimits?.count).toBe(0);
  });

  it.each(["bad-address", `${"a".repeat(245)}@example.net`])(
    "rejects an invalid or overlong official email before daily debit (%s)",
    async (email) => {
      const sender = vi.fn<typeof fetch>();
      const worker = createWorker(fetch, fetch, sender);
      const requestEnv = accountEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: TEST_RESEND_KEY });
      const today = new Date().toISOString().slice(0, 10);
      const before = await env.DB.prepare("SELECT attempts FROM otp_daily_send_budget WHERE utc_day = ?")
        .bind(today).first<{ attempts: number }>();
      const response = await request(worker, "/api/auth/email-otp/send-verification-otp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, type: "sign-in" }),
      }, requestEnv);

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: "invalid_request" });
      expect(sender).not.toHaveBeenCalled();
      const after = await env.DB.prepare("SELECT attempts FROM otp_daily_send_budget WHERE utc_day = ?")
        .bind(today).first<{ attempts: number }>();
      expect(after).toEqual(before);
    },
  );

  it("awaits Resend and exposes only a sanitized delivery result", async () => {
    const sender = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));
    const worker = createWorker(fetch, fetch, sender);
    const response = await request(worker, "/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://app.komabot.test" },
      body: JSON.stringify({ email: "person@example.net", type: "sign-in" }),
    }, accountEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: TEST_RESEND_KEY }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true });
    expect(sender).toHaveBeenCalledTimes(1);
    expect(new Headers(sender.mock.calls[0][1]?.headers).get("authorization")).toBe(`Bearer ${TEST_RESEND_KEY}`);
  });

  it.each([
    [429, 429, "email_delivery_throttled"],
    [401, 502, "email_delivery_failed"],
    [422, 502, "email_delivery_failed"],
    [503, 503, "email_delivery_unknown"],
    [302, 503, "email_delivery_unknown"],
  ])("maps provider status %i to a non-sensitive failure", async (providerStatus, expectedStatus, expectedError) => {
    const sender = vi.fn<typeof fetch>().mockResolvedValue(new Response("private provider detail", { status: providerStatus }));
    const worker = createWorker(fetch, fetch, sender);
    const response = await request(worker, "/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "person@example.net", type: "sign-in" }),
    }, accountEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: TEST_RESEND_KEY }));

    expect(response.status).toBe(expectedStatus);
    const body = await response.text();
    expect(body).toBe(JSON.stringify({ error: expectedError }));
    expect(body).not.toContain("private provider detail");
  });

  it("blocks unsupported Better Auth paths and methods while preserving the allowed sign-out route", async () => {
    const sender = vi.fn<typeof fetch>();
    const worker = createWorker(fetch, fetch, sender);
    const requestEnv = accountEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: TEST_RESEND_KEY });
    const unsupported = await request(worker, "/api/auth/sign-up/email", { method: "POST" }, requestEnv);
    expect(unsupported.status).toBe(404);
    await expect(unsupported.json()).resolves.toEqual({ error: "not_found" });

    const wrongMethod = await request(worker, "/api/auth/sign-in/email-otp", { method: "GET" }, requestEnv);
    expect(wrongMethod.status).toBe(404);

    const signOut = await request(worker, "/api/auth/sign-out", { method: "POST" }, requestEnv);
    expect(signOut.status).not.toBe(404);
    expect(sender).not.toHaveBeenCalled();
  });

  it("keeps the configured origin check on allowed email send requests", async () => {
    const sender = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));
    const worker = createWorker(fetch, fetch, sender);
    const response = await request(worker, "/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://attacker.example" },
      body: JSON.stringify({ email: "person@example.net", type: "sign-in" }),
    }, accountEnv({ EMAIL_PROVIDER: "resend", RESEND_API_KEY: TEST_RESEND_KEY }));

    expect(response.status).toBe(403);
    expect(sender).not.toHaveBeenCalled();
  });
});
