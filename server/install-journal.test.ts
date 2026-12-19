import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as atomic from "./atomic.ts";
import { InstallJournal, InstallJournalError } from "./install-journal.ts";

const dirs: string[] = [];
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "install-journal-")); dirs.push(dir);
  const path = join(dir, "journal.json");
  return { path, journal: new InstallJournal(path, "workspace") };
}
const identity = { receiptId: "receipt", receiptDigest: "a".repeat(64), principal: "person", idempotencyKey: "once", provenance: { source: "local" as const } };
const claims = [{ key: "bot", kind: "bot", allocatedId: "bot-1" }, { key: "room", kind: "room", allocatedId: "room-1" }];
afterEach(() => { vi.restoreAllMocks(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("install journal", () => {
  it("reads legacy provenance without changing the record", () => {
    const { path, journal } = fixture();
    const record = journal.begin({ ...identity, provenance: { source: "repository", repository: "owner/repo", commit: "abc", slug: "legacy", release: "1.0.0", publisher: "unverified" } }, []);
    const before = readFileSync(path, "utf8");
    expect(new InstallJournal(path, "workspace").get(record.operationId)).toEqual(record);
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  it("persists immutable identity, claims and commit receipt across reload", () => {
    const { path, journal } = fixture();
    const started = journal.begin(identity, claims);
    expect(new InstallJournal(path, "workspace").begin(identity, claims)).toEqual(started);
    expect(() => journal.begin({ ...identity, receiptDigest: "b".repeat(64) }, claims)).toThrowError(expect.objectContaining({ code: "conflict" }));
    expect(() => journal.begin({ ...identity, receiptId: "other", idempotencyKey: "other" }, claims)).toThrowError(expect.objectContaining({ code: "conflict" }));
    expect(() => journal.begin(identity, [claims[0]!])).toThrowError(expect.objectContaining({ code: "conflict" }));
    journal.commit(started.operationId, [{ kind: "bot", id: "bot-1" }]);
    expect(new InstallJournal(path, "workspace").get(started.operationId)?.state).toBe("committed");
    expect(() => journal.commit(started.operationId, [])).toThrowError(expect.objectContaining({ code: "conflict" }));
  });

  it("retains unresolved rollback ownership through failure and reload", () => {
    const { path, journal } = fixture();
    const record = journal.begin(identity, claims);
    journal.rollbackPending(record.operationId);
    journal.resolveClaim(record.operationId, "bot");
    expect(() => journal.rolledBack(record.operationId)).toThrowError(expect.objectContaining({ code: "state" }));
    const reloaded = new InstallJournal(path, "workspace");
    expect(reloaded.get(record.operationId)?.claims).toEqual([{ ...claims[0], resolved: true }, { ...claims[1], resolved: false }]);
    expect(() => reloaded.begin({ ...identity, receiptId: "next", idempotencyKey: "next" }, claims)).toThrowError(expect.objectContaining({ code: "conflict" }));
    reloaded.resolveClaim(record.operationId, "room");
    expect(reloaded.rolledBack(record.operationId).state).toBe("rolled-back");
    expect(reloaded.begin({ ...identity, receiptId: "next", idempotencyKey: "next" }, claims).state).toBe("installing");
  });

  it("persists sequential claims before use and rejects conflicting ownership", () => {
    const { path, journal } = fixture();
    const record = journal.begin(identity, []);
    journal.claim(record.operationId, claims[0]!);
    expect(new InstallJournal(path, "workspace").get(record.operationId)?.claims).toEqual([{ ...claims[0], resolved: false }]);
    journal.claim(record.operationId, claims[0]!);
    expect(() => journal.claim(record.operationId, { ...claims[0]!, allocatedId: "another" })).toThrowError(expect.objectContaining({ code: "conflict" }));
    journal.claim(record.operationId, { key: "bot", kind: "routine", allocatedId: "routine-1" });
    journal.rollbackPending(record.operationId);
    expect(() => journal.resolveClaim(record.operationId, "bot")).toThrowError(expect.objectContaining({ code: "state" }));
    journal.resolveClaim(record.operationId, "bot", "bot");
    expect(() => journal.claim(record.operationId, claims[1]!)).toThrowError(expect.objectContaining({ code: "state" }));
  });

  it("refuses a claim if persistence fails", () => {
    const { journal } = fixture();
    const record = journal.begin(identity, []);
    vi.spyOn(atomic, "writeFileAtomic").mockImplementation(() => { throw new Error("disk"); });
    expect(() => journal.claim(record.operationId, claims[0]!)).toThrowError(expect.objectContaining({ code: "unavailable" }));
    expect(journal.get(record.operationId)?.claims).toEqual([]);
  });

  it("does not report an in-memory transition when atomic persistence fails", () => {
    const { journal } = fixture();
    const record = journal.begin(identity, claims);
    vi.spyOn(atomic, "writeFileAtomic").mockImplementation(() => { throw new Error("disk"); });
    expect(() => journal.commit(record.operationId, [])).toThrowError(expect.objectContaining({ code: "unavailable" }));
    expect(journal.get(record.operationId)?.state).toBe("installing");
  });

  it("fails closed on corrupt or inaccessible files and rejects extra data", () => {
    const { path, journal } = fixture();
    const unsafe = { ...identity, token: "secret" };
    expect(() => journal.begin(unsafe, claims)).toThrow(InstallJournalError);
    writeFileSync(path, "not json");
    expect(() => journal.snapshot()).toThrowError(expect.objectContaining({ code: "corrupt" }));
    expect(readFileSync(path, "utf8")).toBe("not json");
    expect(() => new InstallJournal(join(path, "child"), "workspace").snapshot()).toThrowError(expect.objectContaining({ code: "unavailable" }));
  });
});
