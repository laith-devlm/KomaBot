import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import * as atomic from "./atomic.ts";
import { InstallJournal } from "./install-journal.ts";
import { reconcileRegistryWithdrawalsWithRuntime } from "./registry-withdrawal.ts";
import type { RegistryWithdrawalRuntime } from "./registry-withdrawal-runtime.ts";
import { resolveApprovedWithdrawalCommit, TEAM_LIBRARY_REPOSITORY } from "./team-library.ts";
import { createRegistryWithdrawalAdapter } from "./registry-withdrawal-adapter.ts";
import { createRegistryReviewConfig } from "./registry-withdrawal-host.ts";

it("resolves only the approved main ref to a commit", async () => {
  const base = "https://api.github.com/repos/laith-devlm/KomaBot-teams/git";
  const sha = "a".repeat(40);
  const valid = { ref: "refs/heads/main", url: `${base}/refs/heads/main`, object: { type: "commit", sha, url: `${base}/commits/${sha}` } };
  const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(valid))) as typeof fetch;
  expect(await resolveApprovedWithdrawalCommit(fetcher)).toBe(sha);
  expect(fetcher).toHaveBeenCalledWith(`${base}/ref/heads/main`, expect.objectContaining({ redirect: "error", signal: expect.any(AbortSignal) }));
  for (const bad of [
    { ...valid, ref: "refs/heads/other" },
    { ...valid, url: valid.url.replace("KomaBot-teams", "other") },
    { ...valid, object: { ...valid.object, type: "tag" } },
    { ...valid, object: { ...valid.object, sha: "main" } },
    { ...valid, object: { ...valid.object, url: valid.object.url.replace("KomaBot-teams", "other") } },
  ]) {
    await expect(resolveApprovedWithdrawalCommit(async () => new Response(JSON.stringify(bad)))).rejects.toThrow();
  }
});

it("assembles a pinned adapter and confines cancellation to owned rooms", async () => {
  const dir = mkdtempSync(join(tmpdir(), "registry-host-"));
  const journal = new InstallJournal(join(dir, "journal.json"), "ws");
  try {
    const cancelled: string[] = [], revoked: string[] = [];
    const adapter = createRegistryWithdrawalAdapter({
      resource: (kind, id, operationId) => ({ id, importOwner: { journalManaged: true, installId: operationId, kind, key: id } }),
      directBusy: () => false, interruptAllDirectThreads: async id => { cancelled.push(id); },
      roomThreads: () => ["owned", "foreign"], roomThreadOwned: (_group, thread) => thread === "owned",
      roomBusy: () => false, cancelRoomThread: (_group, thread) => { cancelled.push(thread); },
      cancelBotRoomTurns: () => "pending", activeRuns: () => [], cancelRun: async () => null,
      revokeInternalCapabilitiesForThread: id => { revoked.push(id); },
    });
    expect(createRegistryReviewConfig(undefined, journal, adapter)).toBeUndefined();
    expect(createRegistryReviewConfig("a".repeat(40), journal, adapter)?.durableRunner).toBeDefined();
    expect(adapter.resource("routine", "r", "operation")?.importOwner?.installId).toBe("operation");
    expect(await adapter.cancelOwnedRoom("g")).toBe("pending");
    expect(adapter.cancelBotRoomTurns("b")).toBe("pending");
    expect(await adapter.interruptAllDirectThreads("b")).toBe("complete");
    expect(cancelled).toEqual(["owned", "b"]);
    expect(revoked).toEqual(["owned"]);
  } finally { journal.close(); rmSync(dir, { recursive: true, force: true }); }
});

it("denies before exact retirement, including a live-only denial, and retains uncertainty", async () => {
  const dir = mkdtempSync(join(tmpdir(), "registry-runtime-"));
  const journal = new InstallJournal(join(dir, "journal.json"), "ws");
  try {
    const digest = "a".repeat(64), commit = "b".repeat(40);
    const claims = [{ kind: "bot", key: "worker", allocatedId: "b1" }, { kind: "group", key: "room", allocatedId: "g1" }, { kind: "routine", key: "schedule", allocatedId: "r1" }, { kind: "bot", key: "reassigned", allocatedId: "b2" }];
    const record = journal.begin({ receiptId: "receipt", receiptDigest: digest, principal: "user", idempotencyKey: "key", provenance: { source: "registry", registryRepository: TEAM_LIBRARY_REPOSITORY, commit, slug: "team", release: "1.0.0", artifactDigest: digest } }, claims);
    journal.commit(record.operationId, claims.map(c => ({ kind: c.kind, id: c.allocatedId })));
    const events: string[] = [];
    const assertDenied = () => expect(journal.availabilityRecord(record.operationId)?.quarantine?.reason).toBe("revoked");
    const runtime: RegistryWithdrawalRuntime = {
      resource(kind, id, operationId) { expect(operationId).toBe(record.operationId); const claim = claims.find(c => c.kind === kind && c.allocatedId === id); return claim && { id, importOwner: { journalManaged: true, installId: id === "b2" ? "other" : operationId, kind, key: claim.key } }; },
      async interruptAllDirectThreads(id) { assertDenied(); events.push(`direct:${id}`); return "pending"; },
      cancelOwnedRoom(id) { assertDenied(); events.push(`room:${id}`); return "pending"; },
      cancelBotRoomTurns(id) { assertDenied(); events.push(`bot-room:${id}`); return "pending"; },
      activeRuns() { return [{ id: "run", routineId: "r1", botId: "control", threadId: "t1" }, { id: "control", routineId: "other", botId: "control", threadId: "t2" }]; },
      async cancelRun(id) { assertDenied(); events.push(`run:${id}`); return "pending"; },
      revokeInternalCapabilitiesForThread(id) { events.push(`revoke:${id}`); },
    };
    const fail = vi.spyOn(atomic, "writeFileAtomic").mockImplementationOnce(() => { throw new Error("disk"); });
    const feed = { repository: TEAM_LIBRARY_REPOSITORY, commit, evidenceDigest: digest, withdrawnDigests: [], revoked: { format: "komabot.revoked" as const, version: 1 as const, revoked: [{ slug: "team", release: "1.0.0", sha256: digest, reason: "compromised", date: "2026-12-01" }] } };
    try {
      const result = await reconcileRegistryWithdrawalsWithRuntime(journal, feed, runtime);
      expect(result).toEqual({ matched: [record.operationId], persisted: [], retry: [record.operationId], digestRetry: false, pending: [record.operationId] });
      expect(events).toEqual(["bot-room:b1", "direct:b1", "room:g1", "revoke:t1", "run:run"]);
      expect(journal.get(record.operationId)?.quarantine).toBeUndefined();
    } finally { fail.mockRestore(); }
  } finally { journal.close(); rmSync(dir, { recursive: true, force: true }); }
});
