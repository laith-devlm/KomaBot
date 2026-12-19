import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { RoutineManager, type RoutineManagerOptions } from "./routines.ts";
import { routineInstallAvailable } from "./install-availability.ts";
import type { InstallRecord } from "./install-journal.ts";

it("holds manual, due and restarted queued runs until their target install commits", async () => {
  const dir = mkdtempSync(join(tmpdir(), "routine-install-"));
  const now = Date.parse("2026-09-13T08:00:00Z");
  const owner = { installId: "install", kind: "bot", key: "lead", journalManaged: true as const };
  const bot = { id: "bot", importOwner: owner };
  let state: InstallRecord["state"] = "committed";
  const journal: InstallRecord = { operationId: "install", workspace: "ws", receiptId: "r", receiptDigest: "a".repeat(64), principal: "p", idempotencyKey: "k", provenance: { source: "local" }, state: "committed", createdAt: 1, updatedAt: 1, claims: [{ kind: "bot", key: "lead", allocatedId: "bot", resolved: false }], result: [{ kind: "bot", id: "bot" }] };
  const tasks = vi.fn(() => ({ threadId: "thread" })), starts = vi.fn(async () => {}), checks = vi.fn(async () => ({}));
  const options: RoutineManagerOptions = {
    file: join(dir, "routines.json"), now: () => now,
    installAvailable: (routine, target) => routineInstallAvailable(routine, target, { bot: () => bot, group: () => undefined }, () => ({ ...journal, state })),
    botState: () => "busy", createTask: tasks, startTurn: starts,
    checks: { check: checks, release: () => {}, settled: () => {} },
  };
  try {
    const first = new RoutineManager(options);
    const routine = first.create({ name: "Test", prompt: "Test", botId: "bot", schedule: { type: "interval", everyMinutes: 5, anchorAt: now } });
    first.runNow(routine.id);
    await first.tick();
    first.close();
    state = "installing";
    options.botState = () => "ready";
    const resumed = new RoutineManager(options);
    expect(() => resumed.runNow(routine.id)).toThrow(/unavailable/);
    await resumed.tick();
    expect(resumed.listRuns()).toHaveLength(1);
    expect(resumed.listRuns()[0].status).toBe("queued");
    expect(tasks).not.toHaveBeenCalled();
    expect(starts).not.toHaveBeenCalled();
    expect(checks).not.toHaveBeenCalled();
    state = "committed";
    await resumed.tick();
    expect(tasks).toHaveBeenCalledTimes(1);
    expect(starts).toHaveBeenCalledTimes(1);
    resumed.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
