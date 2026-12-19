import { describe, expect, it } from "vitest";
import { makeClient, waitUntil } from "./api.ts";

// The loop is state-based, but its deadline must also bound each read: a
// request that connects and never completes has to fail the wait, not
// park it forever with the deadline check unreachable.
describe("waitUntil", () => {
  it("rejects when a read never completes before the deadline", async () => {
    const stalled = new Promise<string>(() => {});
    await expect(waitUntil("stalled read", () => stalled, () => true, 50))
      .rejects.toThrow("stalled read timed out: a read never completed");
  });

  it("keeps polling a false read and returns the first accepted value", async () => {
    let reads = 0;
    const value = await waitUntil("counter", async () => ++reads, (count) => count >= 3, 5_000);
    expect(value).toBe(3);
  });
});

describe("makeClient transient transport recovery", () => {
  const reset = (): TypeError => new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });

  it("replays an idempotent read after a reset socket", async () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) throw reset();
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    try {
      const client = await makeClient("http://127.0.0.1:1");
      await expect(client.get("/api/bots")).resolves.toEqual({ status: 200, body: { ok: true } });
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("never replays a write after a transport error", async () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw reset();
    }) as typeof fetch;
    try {
      const client = await makeClient("http://127.0.0.1:1");
      await expect(client.post("/api/bots", { name: "once" })).rejects.toThrow("fetch failed");
      expect(calls).toBe(1);
    } finally {
      globalThis.fetch = original;
    }
  });
});
