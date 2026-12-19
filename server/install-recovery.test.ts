import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import * as atomic from "./atomic.ts";
import { InstallJournal } from "./install-journal.ts";
import { recoverInstallJournal } from "./install-recovery.ts";

const dirs: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "install-recovery-")); dirs.push(dir);
  const path = join(dir, "journal.json");
  return { path, journal: new InstallJournal(path, "workspace") };
}
function identity(id: string) {
  return { receiptId: id, receiptDigest: "a".repeat(64), principal: "person", idempotencyKey: id, provenance: { source: "local" as const } };
}
const claims = [
  { key: "missing", kind: "bot", allocatedId: "bot-1" },
  { key: "owned", kind: "room", allocatedId: "room-1" },
  { key: "other", kind: "routine", allocatedId: "routine-1" },
  { key: "uncertain", kind: "asset", allocatedId: "asset-1" },
];

it("durably enters rollback before inspection, preserves present and unknown claims across restart", async () => {
  const { path, journal } = fixture();
  const pending = journal.begin(identity("pending"), claims);
  const committed = journal.begin(identity("committed"), [{ key: "c", kind: "bot", allocatedId: "bot-2" }]);
  journal.commit(committed.operationId, [{ kind: "bot", id: "bot-2" }]);
  const done = journal.begin(identity("done"), []);
  journal.rollbackPending(done.operationId); journal.rolledBack(done.operationId);
  const presence = vi.fn((claim: typeof claims[number]) => {
    expect(new InstallJournal(path, "workspace").get(pending.operationId)?.state).toBe("rollback-pending");
    if (claim.key === "missing") return { status: "absent" as const };
    if (claim.key === "owned") return { status: "present" as const, owner: "install" as const };
    if (claim.key === "other") return { status: "present" as const, owner: "other" as const };
    return { status: "unknown" as const, reason: "unsupported" as const };
  });
  const result = await recoverInstallJournal(new InstallJournal(path, "workspace"), presence);
  expect(result.status).toBe("completed");
  if (result.status === "completed") expect(result.issues.map((issue) => issue.reason)).toEqual(["present-owned", "present-other", "unsupported"]);
  expect(presence).toHaveBeenCalledTimes(4);
  const reloaded = new InstallJournal(path, "workspace");
  expect(reloaded.get(pending.operationId)?.claims.map((claim) => claim.resolved)).toEqual([true, false, false, false]);
  expect(reloaded.get(committed.operationId)).toEqual(journal.get(committed.operationId));
  expect(reloaded.get(done.operationId)?.state).toBe("rolled-back");
  await recoverInstallJournal(reloaded, () => ({ status: "absent" }));
  expect(new InstallJournal(path, "workspace").get(pending.operationId)?.state).toBe("rolled-back");
});

it("retains failed inspections and retries only unresolved claims", async () => {
  const { path, journal } = fixture();
  const record = journal.begin(identity("retry"), claims.slice(0, 2));
  const first = await recoverInstallJournal(journal, (claim) => {
    if (claim.key === "owned") throw new Error("private details");
    return { status: "absent" };
  });
  expect(first).toMatchObject({ status: "completed", issues: [{ reason: "presence-failed" }] });
  const reloaded = new InstallJournal(path, "workspace");
  expect(reloaded.get(record.operationId)?.claims.map((claim) => claim.resolved)).toEqual([true, false]);
  const presence = vi.fn(() => ({ status: "absent" as const }));
  await recoverInstallJournal(reloaded, presence);
  expect(presence).toHaveBeenCalledTimes(1);
  expect(reloaded.get(record.operationId)?.state).toBe("rolled-back");
});

it("does not inspect if the pending transition cannot be persisted, and retries", async () => {
  const { path, journal } = fixture();
  const record = journal.begin(identity("write-fail"), [claims[0]!]);
  const presence = vi.fn(() => ({ status: "absent" as const }));
  const spy = vi.spyOn(atomic, "writeFileAtomic").mockImplementation(() => { throw new Error("disk"); });
  expect(await recoverInstallJournal(journal, presence)).toMatchObject({ issues: [{ reason: "journal-failed", journalCode: "unavailable" }] });
  expect(presence).not.toHaveBeenCalled();
  expect(new InstallJournal(path, "workspace").get(record.operationId)?.state).toBe("installing");
  spy.mockRestore();
  await recoverInstallJournal(new InstallJournal(path, "workspace"), presence);
  expect(journal.get(record.operationId)?.state).toBe("rolled-back");
});

it("preserves a claim when resolution cannot be persisted and retries it", async () => {
  const { path, journal } = fixture();
  const record = journal.begin(identity("resolve-fail"), [claims[0]!]);
  journal.rollbackPending(record.operationId);
  const spy = vi.spyOn(atomic, "writeFileAtomic").mockImplementation(() => { throw new Error("disk"); });
  expect(await recoverInstallJournal(journal, () => ({ status: "absent" }))).toMatchObject({ issues: [{ reason: "journal-failed", journalCode: "unavailable" }] });
  expect(new InstallJournal(path, "workspace").get(record.operationId)?.claims[0]?.resolved).toBe(false);
  spy.mockRestore();
  await recoverInstallJournal(new InstallJournal(path, "workspace"), () => ({ status: "absent" }));
  expect(journal.get(record.operationId)?.state).toBe("rolled-back");
});

it("reports journal read failure without inspecting claims", async () => {
  const { path, journal } = fixture();
  writeFileSync(path, "invalid");
  const presence = vi.fn(() => ({ status: "absent" as const }));
  expect(await recoverInstallJournal(journal, presence)).toEqual({ status: "journal-read-failed", code: "corrupt" });
  expect(presence).not.toHaveBeenCalled();
});
