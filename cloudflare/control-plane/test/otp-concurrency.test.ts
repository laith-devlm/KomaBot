import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { createWorker } from "../src/index";

const BASE_URL = "https://auth.komabot.test";
const SEND_PATH = "/api/auth/email-otp/send-verification-otp";
const SIGN_IN_PATH = "/api/auth/sign-in/email-otp";
const TEST_RESEND_KEY = "test-only-resend-key";

// D1 rejects interactive transactions, so Better Auth's consume and the later
// restore are separate statements. The gate pauses on that boundary.
const VERIFICATION_DELETE = /delete\s+from\s+"verification"/i;
const VERIFICATION_INSERT = /insert\s+into\s+"verification"/i;
const SESSION_INSERT = /insert\s+into\s+"session"/i;

interface CapturedCode {
  readonly text: string;
}

function accountEnv(db: D1Database = env.DB): Env {
  return {
    ...env,
    DB: db,
    CONTROL_PLANE_PROFILE: "account-pilot",
    EMAIL_PROVIDER: "resend",
    RESEND_API_KEY: TEST_RESEND_KEY,
  } as Env;
}

function capturingResend(codes: string[]): typeof fetch {
  return async (_input, init) => {
    const payload = JSON.parse(String(init?.body)) as CapturedCode;
    const code = payload.text.match(/\b\d{8}\b/)?.[0];
    if (!code) throw new Error("Resend payload did not contain an OTP");
    codes.push(code);
    return new Response(null, { status: 202 });
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function elapseRecipientCooldown(): Promise<void> {
  await env.DB.prepare(
    "UPDATE otp_recipient_rate_limits SET updated_at = updated_at - ?",
  ).bind(31_000).run();
}

function gatedDatabase(
  queries: string[],
  control: (sql: string, run: () => Promise<unknown>) => Promise<unknown>,
): D1Database {
  const statements = new WeakMap<object, { statement: D1PreparedStatement; sql: string }>();
  async function roundTrip<T>(sql: string, run: () => Promise<T>): Promise<T> {
    const normalized = sql.replace(/\s+/g, " ").trim();
    queries.push(normalized);
    return control(normalized, run) as Promise<T>;
  }
  function wrap(statement: D1PreparedStatement, sql: string): D1PreparedStatement {
    const traced = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values), sql),
      all: () => roundTrip(sql, () => statement.all()),
      run: () => roundTrip(sql, () => statement.run()),
      first: (column?: string) => roundTrip(sql, () => (
        column === undefined ? statement.first() : statement.first(column)
      )),
    } as unknown as D1PreparedStatement;
    statements.set(traced, { statement, sql });
    return traced;
  }
  return {
    prepare: (sql: string) => wrap(env.DB.prepare(sql), sql),
    batch: (batch: D1PreparedStatement[]) => {
      const entries = batch.map((traced) => {
        const entry = statements.get(traced);
        if (!entry) throw new Error("batch received an untraced statement");
        return entry;
      });
      return roundTrip(
        `batch: ${entries.map((entry) => entry.sql).join("; ")}`,
        () => env.DB.batch(entries.map((entry) => entry.statement)),
      );
    },
    exec: (sql: string) => env.DB.exec(sql),
  } as unknown as D1Database;
}

async function settle<T>(promise: Promise<T>, label: string, queries: string[]): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out\n${queries.slice(-12).join("\n")}`));
    }, 8_000);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

describe("OTP issuance and verification overlap", () => {
  async function post(
    worker: ReturnType<typeof createWorker>,
    requestEnv: Env,
    path: string,
    body: unknown,
    ip: string,
  ): Promise<Response> {
    const ctx = createExecutionContext();
    const response = await worker.fetch(new Request(`${BASE_URL}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://app.komabot.test",
        "cf-connecting-ip": ip,
      },
      body: JSON.stringify(body),
    }), requestEnv, ctx);
    await waitOnExecutionContext(ctx);
    return response;
  }

  async function send(worker: ReturnType<typeof createWorker>, requestEnv: Env, email: string, ip: string) {
    const response = await post(worker, requestEnv, SEND_PATH, { email, type: "sign-in" }, ip);
    expect(response.status, await response.clone().text()).toBe(200);
  }

  async function signIn(
    worker: ReturnType<typeof createWorker>,
    requestEnv: Env,
    email: string,
    otp: string,
    ip: string,
  ) {
    return post(worker, requestEnv, SIGN_IN_PATH, { email, otp, name: "Overlap" }, ip);
  }

  async function verificationRows(email: string) {
    const rows = await env.DB.prepare(
      'SELECT value FROM "verification" WHERE identifier = ? ORDER BY createdAt DESC, id DESC',
    ).bind(`sign-in-otp-${email}`).all<{ value: string }>();
    return rows.results;
  }

  async function userCount(email: string): Promise<number> {
    const row = await env.DB.prepare('SELECT COUNT(*) AS count FROM "user" WHERE email = ?')
      .bind(email).first<{ count: number }>();
    return row?.count ?? 0;
  }

  async function sessionCount(email: string): Promise<number> {
    const row = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM "session" WHERE userId IN (SELECT id FROM "user" WHERE email = ?)',
    ).bind(email).first<{ count: number }>();
    return row?.count ?? 0;
  }

  it("rejects the consumed generation after a resend lands during a failed check", async () => {
    const email = "overlap-failed@example.net";
    const codes: string[] = [];
    const queries: string[] = [];
    const held = deferred();
    const release = deferred();
    let watchRestore = false;
    let verificationDeletes = 0;
    const db = gatedDatabase(queries, async (sql, run) => {
      if (!watchRestore || !VERIFICATION_DELETE.test(sql)) return run();
      verificationDeletes += 1;
      const result = await run();
      // The second delete is the consume transaction's last statement. Pausing
      // its return leaves the failed guess before it builds the restored row.
      if (verificationDeletes === 2) {
        held.resolve();
        await release.promise;
      }
      return result;
    });
    const worker = createWorker(fetch, fetch, capturingResend(codes));
    const requestEnv = accountEnv(db);

    await send(worker, requestEnv, email, "203.0.113.10");
    const replaced = codes[0];
    expect(replaced).toMatch(/^\d{8}$/);
    watchRestore = true;
    const wrong = replaced === "00000000" ? "11111111" : "00000000";
    const failed = signIn(worker, requestEnv, email, wrong, "203.0.113.11");
    await settle(held.promise, "restore insert", queries);
    await elapseRecipientCooldown();
    await send(worker, requestEnv, email, "203.0.113.12");
    const replacement = codes[1];
    expect(replacement).toMatch(/^\d{8}$/);
    expect(replacement).not.toBe(replaced);
    release.resolve();

    const failedResponse = await failed;
    expect(failedResponse.status).toBe(400);
    const rows = await verificationRows(email);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.value.endsWith(":0")).toBe(true);
    await expect(failedResponse.json()).resolves.toEqual({ error: "invalid_otp" });
    const obsolete = await signIn(worker, requestEnv, email, replaced, "203.0.113.13");
    expect(obsolete.status).toBe(400);
    await expect(obsolete.json()).resolves.toEqual({ error: "invalid_otp" });
    const current = await signIn(worker, requestEnv, email, replacement, "203.0.113.14");
    expect(current.status).toBe(200);
    expect(await userCount(email)).toBe(1);
    expect(await sessionCount(email)).toBe(1);
    expect(await verificationRows(email)).toHaveLength(0);

    const replay = await signIn(worker, requestEnv, email, replacement, "203.0.113.15");
    expect(replay.status).toBe(400);
    expect(await sessionCount(email)).toBe(1);
  });

  it("keeps the replacement when it lands after the failed check has read an empty identifier", async () => {
    const email = "overlap-restore-write@example.net";
    const codes: string[] = [];
    const queries: string[] = [];
    const held = deferred();
    const release = deferred();
    let watchWrite = false;
    let verificationDeletes = 0;
    let pauseRestoreWrite = false;
    const db = gatedDatabase(queries, async (sql, run) => {
      if (!watchWrite) return run();
      if (VERIFICATION_DELETE.test(sql)) {
        verificationDeletes += 1;
        const result = await run();
        if (verificationDeletes === 2) pauseRestoreWrite = true;
        return result;
      }
      // The restore write follows an empty read. Pausing before the insert
      // lets the resend store the current generation first. The deterministic
      // verification id then collides on the primary key.
      if (pauseRestoreWrite && VERIFICATION_INSERT.test(sql)) {
        pauseRestoreWrite = false;
        held.resolve();
        await release.promise;
      }
      return run();
    });
    const worker = createWorker(fetch, fetch, capturingResend(codes));
    const requestEnv = accountEnv(db);

    await send(worker, requestEnv, email, "203.0.113.70");
    const replaced = codes[0];
    expect(replaced).toMatch(/^\d{8}$/);
    watchWrite = true;
    const wrong = replaced === "00000000" ? "11111111" : "00000000";
    const failed = signIn(worker, requestEnv, email, wrong, "203.0.113.71");
    await settle(held.promise, "restore write", queries);
    await elapseRecipientCooldown();
    await send(worker, requestEnv, email, "203.0.113.72");
    const replacement = codes[1];
    expect(replacement).toMatch(/^\d{8}$/);
    expect(replacement).not.toBe(replaced);
    release.resolve();

    const failedResponse = await failed;
    expect(failedResponse.status).toBe(400);
    await expect(failedResponse.json()).resolves.toEqual({ error: "invalid_otp" });
    const rows = await verificationRows(email);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.value.endsWith(":0")).toBe(true);
    const obsolete = await signIn(worker, requestEnv, email, replaced, "203.0.113.73");
    expect(obsolete.status).toBe(400);
    await expect(obsolete.json()).resolves.toEqual({ error: "invalid_otp" });
    const current = await signIn(worker, requestEnv, email, replacement, "203.0.113.74");
    expect(current.status).toBe(200);
    expect(await userCount(email)).toBe(1);
    expect(await sessionCount(email)).toBe(1);
  });

  it("keeps a session whose code was consumed before the replacement was stored", async () => {
    const email = "overlap-success@example.net";
    const codes: string[] = [];
    const queries: string[] = [];
    const held = deferred();
    const release = deferred();
    let watchSession = false;
    let consumed = false;
    const db = gatedDatabase(queries, async (sql, run) => {
      if (watchSession && VERIFICATION_DELETE.test(sql)) consumed = true;
      if (watchSession && consumed && SESSION_INSERT.test(sql)) {
        consumed = false;
        held.resolve();
        await release.promise;
      }
      return run();
    });
    const worker = createWorker(fetch, fetch, capturingResend(codes));
    const requestEnv = accountEnv(db);

    await send(worker, requestEnv, email, "203.0.113.20");
    await elapseRecipientCooldown();
    watchSession = true;
    const inFlight = signIn(worker, requestEnv, email, codes[0] ?? "", "203.0.113.21");
    await settle(held.promise, "session insert", queries);
    await send(worker, requestEnv, email, "203.0.113.22");
    release.resolve();

    const completed = await inFlight;
    expect(completed.status).toBe(200);
    const obsolete = await signIn(worker, requestEnv, email, codes[0] ?? "", "203.0.113.23");
    expect(obsolete.status).toBe(400);
    const current = await signIn(worker, requestEnv, email, codes[1] ?? "", "203.0.113.24");
    expect(current.status).toBe(200);
    expect(await userCount(email)).toBe(1);
    expect(await sessionCount(email)).toBe(2);
  });

  it("admits one of two simultaneous official sends", async () => {
    const email = "overlap-concurrent-send@example.net";
    const codes: string[] = [];
    const worker = createWorker(fetch, fetch, capturingResend(codes));
    const requestEnv = accountEnv();
    const responses = await Promise.all([
      post(worker, requestEnv, SEND_PATH, { email, type: "sign-in" }, "203.0.113.30"),
      post(worker, requestEnv, SEND_PATH, { email, type: "sign-in" }, "203.0.113.31"),
    ]);
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([200, 429]);
    expect(codes).toHaveLength(1);
    expect(await verificationRows(email)).toHaveLength(1);
    const accepted = await signIn(worker, requestEnv, email, codes[0] ?? "", "203.0.113.32");
    expect(accepted.status).toBe(200);
    expect(await userCount(email)).toBe(1);
    expect(await sessionCount(email)).toBe(1);
  });

  it("drops the earlier code when a later send replaces it", async () => {
    const email = "overlap-sequential@example.net";
    const codes: string[] = [];
    const worker = createWorker(fetch, fetch, capturingResend(codes));
    const requestEnv = accountEnv();
    await send(worker, requestEnv, email, "203.0.113.40");
    await elapseRecipientCooldown();
    await send(worker, requestEnv, email, "203.0.113.41");
    expect(await verificationRows(email)).toHaveLength(1);
    expect((await verificationRows(email))[0]?.value.endsWith(":0")).toBe(true);
    const obsolete = await signIn(worker, requestEnv, email, codes[0] ?? "", "203.0.113.42");
    expect(obsolete.status).toBe(400);
    const current = await signIn(worker, requestEnv, email, codes[1] ?? "", "203.0.113.43");
    expect(current.status).toBe(200);
    expect(await userCount(email)).toBe(1);
  });

  it("counts one wave of wrong guesses once and still accepts the current code", async () => {
    const email = "overlap-wrong-wave@example.net";
    const codes: string[] = [];
    const worker = createWorker(fetch, fetch, capturingResend(codes));
    const requestEnv = accountEnv();
    await send(worker, requestEnv, email, "203.0.113.50");
    const wrong = codes[0] === "00000000" ? "11111111" : "00000000";
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, index) => signIn(
        worker,
        requestEnv,
        email,
        wrong,
        `203.0.113.${60 + index}`,
      )),
    );
    expect(responses.map((response) => response.status).every((status) => status === 400)).toBe(true);
    const accepted = await signIn(worker, requestEnv, email, codes[0] ?? "", "203.0.113.70");
    expect(accepted.status).toBe(200);
    expect(await sessionCount(email)).toBe(1);
  });

  it("opens one session when the same code is submitted concurrently", async () => {
    const email = "overlap-success-wave@example.net";
    const codes: string[] = [];
    const worker = createWorker(fetch, fetch, capturingResend(codes));
    const requestEnv = accountEnv();
    await send(worker, requestEnv, email, "203.0.113.80");
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, index) => signIn(
        worker,
        requestEnv,
        email,
        codes[0] ?? "",
        `203.0.113.${81 + index}`,
      )),
    );
    expect(responses.filter((response) => response.status === 200)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 400)).toHaveLength(4);
    expect(await userCount(email)).toBe(1);
    expect(await sessionCount(email)).toBe(1);
  });

  it("rejects an expired code and spends five wrong guesses", async () => {
    const email = "overlap-expiry@example.net";
    const codes: string[] = [];
    const worker = createWorker(fetch, fetch, capturingResend(codes));
    const requestEnv = accountEnv();
    await send(worker, requestEnv, email, "203.0.113.90");
    await env.DB.prepare('UPDATE "verification" SET "expiresAt" = ? WHERE identifier = ?')
      .bind(new Date(Date.now() - 1_000).toISOString(), `sign-in-otp-${email}`).run();
    const expired = await signIn(worker, requestEnv, email, codes[0] ?? "", "203.0.113.91");
    expect(expired.status).toBe(400);
    await expect(expired.json()).resolves.toEqual({ error: "otp_expired" });

    const limitedEmail = "overlap-attempts@example.net";
    const limitedCodes: string[] = [];
    const limitedWorker = createWorker(fetch, fetch, capturingResend(limitedCodes));
    await send(limitedWorker, requestEnv, limitedEmail, "203.0.113.92");
    const wrong = limitedCodes[0] === "00000000" ? "11111111" : "00000000";
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await signIn(limitedWorker, requestEnv, limitedEmail, wrong, "203.0.113.93");
      expect(response.status).toBe(400);
    }
    const exhausted = await signIn(limitedWorker, requestEnv, limitedEmail, limitedCodes[0] ?? "", "203.0.113.94");
    expect(exhausted.status).toBe(403);
    expect(await verificationRows(limitedEmail)).toHaveLength(0);
    expect(await userCount(limitedEmail)).toBe(0);
  });
});
