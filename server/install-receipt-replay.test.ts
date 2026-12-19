import { mkdtempSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { ImportReviewManager, type ImportTransactionRunner } from "./import-review.ts";
import { InstallJournal } from "./install-journal.ts";
import * as atomic from "./atomic.ts";
import { createDurableImportTransactionRunner } from "./install-transaction-runner.ts";

it("checks durable receipt replay against the live journal without executing again", async () => {
  const dir = mkdtempSync(join(tmpdir(), "install-replay-"));
  try {
    const path = join(dir, "journal.json");
    const journal = new InstallJournal(path, "ws-1");
    const durable = createDurableImportTransactionRunner(journal);
    const execute = vi.fn((context?: { claim: (kind: string, key: string, id: string) => void }) => {
      context?.claim("bot", "key", "bot-1");
      return { status: 200, body: { custom: "original" }, references: [{ kind: "bot", id: "bot-1" }] };
    });
    const runner: ImportTransactionRunner = { run: (request) => durable.run({ ...request, durableExecution: true, execute }) };
    const manager = new ImportReviewManager({ transactionRunner: runner });
    const auth = { kind: "loopback" } as any;
    const content = readFileSync(join(import.meta.dirname, "..", "shared", "package-fixtures", "full-team.v2.json"), "utf8");
    const preview = await manager.prepare(auth, "ws-1", { source: "file", content }, null);
    const body = { receiptId: preview.receiptId, planDigest: preview.planDigest, idempotencyKey: "same-key" };
    const deps = { store: {} as any, routines: null, orgLibrary: null, broadcast: () => {}, publicBot: (b: any) => b, publicGroupState: (g: any) => g, groupWithThread: (g: any) => g, defaultSelection: async () => ({ instanceId: "i", model: "m" }), packageImportDeps: () => ({} as any) };
    const initial = await manager.confirm(auth, "ws-1", body, deps);
    expect(await manager.confirm(auth, "ws-1", body, deps)).toEqual(initial);
    expect(initial.body).toEqual({ custom: "original" });
    expect(execute).toHaveBeenCalledTimes(1);
    const record = journal.snapshot()[0]!;
    const write = vi.spyOn(atomic, "writeFileAtomic").mockImplementationOnce(() => { throw new Error("disk"); });
    expect(() => journal.denyCommitted(record, { reason: "revoked", evidenceDigest: "b".repeat(64) })).toThrow();
    expect(journal.get(record.operationId)?.quarantine).toBeUndefined();
    await expect(manager.confirm(auth, "ws-1", body, deps)).rejects.toMatchObject({ code: "state" });
    write.mockRestore();
    journal.retryDenial(record.operationId);
    await expect(manager.confirm(auth, "ws-1", body, deps)).rejects.toMatchObject({ code: "state" });
    unlinkSync(path);
    await expect(manager.confirm(auth, "ws-1", body, deps)).rejects.toMatchObject({ code: "state" });
    expect(execute).toHaveBeenCalledTimes(1);
  } finally { vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); }
});
