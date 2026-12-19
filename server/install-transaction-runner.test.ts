import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { InstallJournal } from "./install-journal.ts";
import * as atomic from "./atomic.ts";
import { installAvailability } from "./install-availability.ts";
import { recoverInstallJournal } from "./install-recovery.ts";
import { createDurableImportTransactionRunner } from "./install-transaction-runner.ts";
import { ImportReviewManager, type ImportExecutionRequest } from "./import-review.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "install-runner-")); dirs.push(dir);
  const path = join(dir, "journal.json");
  const journal = new InstallJournal(path, "ws");
  return { path, journal, runner: createDurableImportTransactionRunner(journal) };
}
function request(execute: ImportExecutionRequest["execute"]): ImportExecutionRequest {
  return { receiptId: "receipt", principal: "user:alice@example.com", workspaceId: "ws", planDigest: "a".repeat(64), sourceKind: "file", provenance: { trust: "file", assurance: "local", sourceLabel: "private content" }, durableExecution: true, execute };
}

it("persists source identities without treating GitHub metadata as a registry binding", () => {
  const execute: ImportExecutionRequest["execute"] = () => ({ status: 200, body: {}, references: [] });
  const digest = "b".repeat(64);
  const github = fixture();
  github.runner.run({ ...request(execute), sourceKind: "github", provenance: {
    trust: "file", assurance: "source-only", sourceLabel: "official-looking package",
    sha256: digest, github: { owner: "a".repeat(100), repo: "b".repeat(100), ref: "main", commit: "c".repeat(40), path: "team.json" },
  } });
  expect(new InstallJournal(github.path, "ws").snapshot()[0].provenance).toEqual({
    source: "repository", repository: `${"a".repeat(100)}/${"b".repeat(100)}`, commit: "c".repeat(40), artifactDigest: digest,
  });
  const org = fixture();
  const organizationId = "1".repeat(36), packageId = "2".repeat(36);
  org.runner.run({ ...request(execute), sourceKind: "org", provenance: {
    trust: "org", assurance: "org-verified", sourceLabel: "org", sha256: digest,
    org: { organizationId, organizationName: "Org", packageId, ref: `ab/${"p".repeat(80)}`, release: "1.2.3", sha256: digest,
      publisher: { organizationId, slug: "ab", name: "Org" } },
  } });
  expect(new InstallJournal(org.path, "ws").snapshot()[0].provenance).toEqual({
    source: "organization", organizationId, packageId, orgRef: `ab/${"p".repeat(80)}`, release: "1.2.3", artifactDigest: digest,
  });
  const local = fixture();
  local.runner.run({ ...request(execute), provenance: { trust: "file", assurance: "local", sourceLabel: "local", sha256: digest,
    github: { owner: "spoof", repo: "official", ref: "main", commit: "c".repeat(40), path: "team.json" } } });
  expect(new InstallJournal(local.path, "ws").snapshot()[0].provenance).toEqual({ source: "local", artifactDigest: digest });
});

it("records the verified registry identity without a publisher signature claim", () => {
  const { runner, path } = fixture();
  const digest = "b".repeat(64);
  const identity = { repository: "https://github.com/laith-devlm/KomaBot-teams", commit: "c".repeat(40), slug: "example", release: "1.2.3", sha256: digest, assurance: "unsigned-registry-verified" as const };
  const execute: ImportExecutionRequest["execute"] = () => ({ status: 200, body: {}, references: [] });
  const req = { ...request(execute), sourceKind: "registry" as const, provenance: { trust: "file" as const, assurance: "unsigned-registry-verified" as const, sourceLabel: "registry", sha256: digest, registry: identity } };
  runner.run(req);
  expect(new InstallJournal(path, "ws").snapshot()[0]?.provenance).toEqual({ source: "registry", registryRepository: identity.repository, commit: identity.commit, slug: identity.slug, release: identity.release, artifactDigest: digest });
  expect(() => fixture().runner.run({ ...req, provenance: { ...req.provenance, registry: { ...identity, sha256: "d".repeat(64) } } })).toThrow();
});

it("looks up only an exact available registry binding without replay effects", () => {
  const { runner, path } = fixture();
  const digest = "b".repeat(64);
  const execute = vi.fn((context) => {
    context!.claim("bot", "lead", "bot-1");
    return { status: 200, body: {}, references: [{ kind: "bot", id: "bot-1" }], afterCommit: notify };
  });
  const notify = vi.fn();
  const req = { ...request(execute), idempotencyKey: "key", sourceKind: "registry" as const, provenance: {
    trust: "file" as const, assurance: "unsigned-registry-verified" as const, sourceLabel: "registry", sha256: digest,
    registry: { repository: "https://github.com/laith-devlm/KomaBot-teams", commit: "c".repeat(40), slug: "example", release: "1.2.3", sha256: digest, assurance: "unsigned-registry-verified" as const },
  } };
  runner.run(req);
  const journal = new InstallJournal(path, "ws");
  const fresh = createDurableImportTransactionRunner(journal);
  const before = readFileSync(path, "utf8");
  const begin = vi.spyOn(journal, "beginWithStatus");
  const write = vi.spyOn(atomic, "writeFileAtomic");
  try {
    const result = fresh.replayRegistry(req);
    expect(result).toEqual([{ kind: "bot", id: "bot-1" }]);
    result![0].id = "modified";
    expect(fresh.replayRegistry(req)).toEqual([{ kind: "bot", id: "bot-1" }]);
    for (const mismatch of [
      { idempotencyKey: undefined }, { idempotencyKey: "wrong" }, { planDigest: "d".repeat(64) },
      { principal: "wrong" }, { workspaceId: "wrong" }, { receiptId: "wrong" },
    ]) expect(fresh.replayRegistry({ ...req, ...mismatch })).toBeUndefined();
    expect(begin).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
  } finally { write.mockRestore(); begin.mockRestore(); }
  const original = journal.snapshot()[0]!;
  const evidence = { reason: "revoked" as const, evidenceDigest: "e".repeat(64) };
  const failingWrite = vi.spyOn(atomic, "writeFileAtomic").mockImplementation(() => { throw new Error("disk"); });
  try {
    expect(() => journal.denyCommitted(original, evidence)).toThrow();
    expect(fresh.replayRegistry(req)).toBeUndefined();
  } finally { failingWrite.mockRestore(); }
  journal.retryDenial(original.operationId);
  expect(createDurableImportTransactionRunner(new InstallJournal(path, "ws")).replayRegistry(req)).toBeUndefined();
  journal.close();
});

it("journals before effects and replays only the bound result", () => {
  const { journal, runner } = fixture();
  const execute = vi.fn((context) => {
    expect(journal.snapshot()[0]?.claims).toEqual([]);
    context!.claim("bot", "lead", "bot-1");
    expect(journal.get(context!.operationId)?.claims[0]?.allocatedId).toBe("bot-1");
    return { status: 201, body: { secret: "not retained" }, references: [{ kind: "bot", id: "bot-1" }] };
  });
  const req = { ...request(execute), idempotencyKey: "key" };
  const result = runner.run(req);
  expect(result).toEqual({ status: 201, body: { secret: "not retained" }, references: [{ kind: "bot", id: "bot-1" }] });
  expect(runner.run(req)).toEqual({ status: 200, body: { references: [{ kind: "bot", id: "bot-1" }] }, references: [{ kind: "bot", id: "bot-1" }] });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(journal.snapshot())).not.toContain("not retained");
  expect(() => runner.run({ ...req, principal: "other" })).toThrow();
  expect(() => runner.run({ ...req, idempotencyKey: "other" })).toThrow();
  expect(() => runner.run({ ...req, planDigest: "b".repeat(64) })).toThrow();
  expect(() => runner.run({ ...req, receiptId: "other" })).toThrow();
});

it("persists quarantine without changing committed ownership, replay, or recovery", async () => {
  const { journal, runner, path } = fixture();
  const execute = vi.fn((context) => {
    context!.claim("bot", "lead", "bot-1");
    return { status: 200, body: {}, references: [{ kind: "bot", id: "bot-1" }] };
  });
  const req = request(execute);
  runner.run(req);
  const original = journal.snapshot()[0]!;
  const control = journal.begin({ receiptId: "control", receiptDigest: "a".repeat(64), principal: "control", idempotencyKey: "control", provenance: { source: "local" } }, [{ kind: "bot", key: "control", allocatedId: "bot-2" }]);
  journal.commit(control.operationId, [{ kind: "bot", id: "bot-2" }]);
  const pending = journal.begin({ receiptId: "pending", receiptDigest: "a".repeat(64), principal: "pending", idempotencyKey: "pending", provenance: { source: "local" } }, []);
  const evidence = { reason: "revoked" as const, evidenceDigest: "b".repeat(64) };
  expect(() => journal.quarantine(pending.operationId, evidence)).toThrowError(expect.objectContaining({ code: "state" }));
  expect(() => journal.quarantine(original.operationId, { ...evidence, url: "secret" } as typeof evidence)).toThrowError(expect.objectContaining({ code: "invalid" }));
  const write = vi.spyOn(atomic, "writeFileAtomic").mockImplementation(() => { throw new Error("disk"); });
  expect(() => journal.quarantine(original.operationId, evidence)).toThrowError(expect.objectContaining({ code: "unavailable" }));
  write.mockRestore();
  expect(new InstallJournal(path, "ws").get(original.operationId)).toEqual(original);
  journal.quarantine(original.operationId, evidence);
  const persisted = readFileSync(path, "utf8");
  journal.quarantine(original.operationId, evidence);
  expect(readFileSync(path, "utf8")).toBe(persisted);
  const reloaded = new InstallJournal(path, "ws");
  expect(reloaded.get(original.operationId)).toMatchObject({ ...original, updatedAt: expect.any(Number), quarantine: evidence });
  const owned = (installId: string, id: string, key: string) => ({ id, importOwner: { installId, kind: "bot", key, journalManaged: true as const } });
  expect(installAvailability(owned(original.operationId, "bot-1", "lead"), "bot", (id) => reloaded.get(id))).toBe("quarantined");
  expect(installAvailability(owned(control.operationId, "bot-2", "control"), "bot", (id) => reloaded.get(id))).toBe("available");
  expect(() => createDurableImportTransactionRunner(reloaded).run(req)).toThrowError(expect.objectContaining({ code: "state" }));
  expect(execute).toHaveBeenCalledTimes(1);
  const presence = vi.fn(() => ({ status: "absent" as const }));
  await recoverInstallJournal(reloaded, presence);
  expect(presence).not.toHaveBeenCalledWith(expect.objectContaining({ allocatedId: "bot-1" }));
  expect(reloaded.get(original.operationId)).toMatchObject({ ...original, updatedAt: expect.any(Number), quarantine: evidence });
  expect(reloaded.get(control.operationId)?.state).toBe("committed");
});

it("keeps an exact live denial on write failure and retries it durably", () => {
  const { journal, runner, path } = fixture();
  const execute = vi.fn((context) => {
    context!.claim("bot", "lead", "bot-1");
    return { status: 200, body: {}, references: [{ kind: "bot", id: "bot-1" }] };
  });
  const req = request(execute);
  runner.run(req);
  const original = journal.snapshot()[0]!;
  const control = journal.begin({ receiptId: "control", receiptDigest: "a".repeat(64), principal: "control", idempotencyKey: "control", provenance: { source: "local" } }, [{ kind: "bot", key: "other", allocatedId: "bot-2" }]);
  journal.commit(control.operationId, [{ kind: "bot", id: "bot-2" }]);
  const evidence = { reason: "revoked" as const, evidenceDigest: "b".repeat(64) };
  const owned = (installId: string, id: string, key: string) => ({ id, importOwner: { installId, kind: "bot", key, journalManaged: true as const } });
  const lookup = (id: string) => journal.availabilityRecord(id);
  expect(() => journal.denyCommitted({ ...original, receiptDigest: "c".repeat(64) }, evidence)).toThrow();
  const write = vi.spyOn(atomic, "writeFileAtomic").mockImplementation(() => { throw new Error("disk"); });
  try {
    expect(() => journal.denyCommitted(original, evidence)).toThrowError(expect.objectContaining({ code: "unavailable" }));
    expect(journal.get(original.operationId)).toEqual(original);
    expect(new InstallJournal(path, "ws").get(original.operationId)).toEqual(original);
    expect(installAvailability(owned(original.operationId, "bot-1", "lead"), "bot", lookup)).toBe("quarantined");
    expect(installAvailability(owned(control.operationId, "bot-2", "other"), "bot", lookup)).toBe("available");
    expect(() => runner.run(req)).toThrowError(expect.objectContaining({ code: "state" }));
    expect(() => journal.retryDenial(original.operationId)).toThrowError(expect.objectContaining({ code: "unavailable" }));
  } finally { write.mockRestore(); }
  journal.retryDenial(original.operationId);
  const persisted = readFileSync(path, "utf8");
  journal.retryDenial(original.operationId);
  expect(readFileSync(path, "utf8")).toBe(persisted);
  const reloaded = new InstallJournal(path, "ws");
  expect(reloaded.get(original.operationId)?.quarantine).toEqual(evidence);
  expect(reloaded.get(control.operationId)).toEqual(journal.get(control.operationId));
  expect(() => createDurableImportTransactionRunner(reloaded).run(req)).toThrow();
  expect(execute).toHaveBeenCalledTimes(1);
});

it("notifies only after commit, never on retry or failed commit, and retains a committed result when notification throws", () => {
  const { journal, runner } = fixture();
  const notify = vi.fn(() => { expect(journal.snapshot()[0].state).toBe("committed"); throw new Error("notification"); });
  const req = request((context) => {
    context!.claim("bot", "lead", "bot-1");
    expect(notify).not.toHaveBeenCalled();
    return { status: 201, body: {}, references: [{ kind: "bot", id: "bot-1" }], afterCommit: notify };
  });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(runner.run(req).status).toBe(201);
  expect(runner.run(req).status).toBe(200);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(journal.snapshot()[0].state).toBe("committed");
  log.mockRestore();
  const second = fixture();
  vi.spyOn(second.journal, "commit").mockImplementation(() => { throw new Error("disk"); });
  const failed = vi.fn();
  expect(() => second.runner.run(request((context) => {
    context!.claim("group", "room", "group-1");
    return { status: 201, body: {}, references: [{ kind: "group", id: "group-1" }], afterCommit: failed };
  }))).toThrow("disk");
  expect(failed).not.toHaveBeenCalled();
  expect(second.journal.snapshot()[0].state).toBe("rollback-pending");
});

it("uses the receipt as the fallback binding and refuses a conflicting claim before the effect", () => {
  const { journal, runner } = fixture();
  const effect = vi.fn();
  const req = request((context) => {
    context!.claim("bot", "lead", "bot-1");
    return { status: 200, body: {}, references: [{ kind: "bot", id: "bot-1" }] };
  });
  expect(runner.run(req).references).toEqual(runner.run(req).references);
  expect(() => runner.run({ ...req, receiptId: "second", execute: (context) => {
    context!.claim("bot", "other", "bot-1");
    effect();
    return { status: 200, body: {}, references: [{ kind: "bot", id: "bot-1" }] };
  } })).toThrow();
  expect(effect).not.toHaveBeenCalled();
  expect(journal.snapshot()[1]?.state).toBe("rollback-pending");
});

it("refuses unsafe and unresolved operations and records failures", () => {
  const { journal, runner } = fixture();
  const execute = vi.fn(() => { throw new Error("effect failed"); });
  expect(() => runner.run({ ...request(execute), durableExecution: undefined })).toThrow();
  expect(execute).not.toHaveBeenCalled();
  expect(() => runner.run(request(execute))).toThrow("effect failed");
  expect(journal.snapshot()[0]?.state).toBe("rollback-pending");
  expect(() => runner.run(request(execute))).toThrow();
  expect(execute).toHaveBeenCalledTimes(1);
});

it("refuses unmatched references and preserves failure if rollback persistence fails", () => {
  const { journal, runner } = fixture();
  vi.spyOn(journal, "rollbackPending").mockImplementation(() => { throw new Error("disk"); });
  expect(() => runner.run(request((context) => {
    context!.claim("bot", "lead", "bot-1");
    return { status: 200, body: {}, references: [{ kind: "bot", id: "wrong" }] };
  }))).toThrow("Install journal: state");
  expect(journal.snapshot()[0]?.state).toBe("installing");
});

it("passes the held receipt through the injected runner to a synthetic executor", async () => {
  const { journal, runner } = fixture();
  const manager = new ImportReviewManager({ transactionRunner: { run: (req) => runner.run({ ...req, durableExecution: true, execute: (context) => {
    context!.claim("bot", "lead", "bot-1");
    return { status: 200, body: {}, references: [{ kind: "bot", id: "bot-1" }] };
  } }) } });
  const content = readFileSync(join(process.cwd(), "shared", "package-fixtures", "full-team.v2.json"), "utf8");
  const auth = { kind: "loopback" } as Parameters<typeof manager.prepare>[0];
  const preview = await manager.prepare(auth, "ws", { source: "file", content }, null);
  const deps = { store: {}, routines: null, orgLibrary: null, broadcast() {}, publicBot: (b: unknown) => b, publicGroupState: (g: unknown) => g, groupWithThread: (g: unknown) => g, defaultSelection: async () => ({ instanceId: "i", model: "m" }), packageImportDeps: () => ({}) } as unknown as Parameters<typeof manager.confirm>[3];
  await manager.confirm(auth, "ws", { receiptId: preview.receiptId, planDigest: preview.planDigest, idempotencyKey: "key" }, deps);
  expect(journal.snapshot()[0]?.receiptId).toBe(preview.receiptId);
  expect(journal.snapshot()[0]?.receiptDigest).toBe(preview.planDigest);
});
