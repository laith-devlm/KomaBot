import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { RoutineManager } from "./routines.ts";

it("does not check unavailable routines and releases a check if availability changes during the await", async () => {
  const dir = mkdtempSync(join(tmpdir(), "routine-check-install-"));
  let now = Date.parse("2026-09-13T08:00:00Z"), available = false;
  let finish!: (result: { run: { prompt: string; key: string } }) => void;
  const check = vi.fn(() => new Promise<{ run: { prompt: string; key: string } }>((resolve) => { finish = resolve; }));
  const release = vi.fn(), createTask = vi.fn(() => ({ threadId: "thread" })), startTurn = vi.fn(async () => {});
  const manager = new RoutineManager({ file: join(dir, "routines.json"), now: () => now,
    installAvailable: () => available, botState: () => "ready", createTask, startTurn,
    checks: { check, release, settled: () => {} } });
  try {
    const routine = manager.create({ name: "Checks", prompt: "Check", botId: "bot", checks: ["mail"],
      schedule: { type: "interval", everyMinutes: 5, anchorAt: now + 300_000 } });
    now += 600_000;
    await manager.tick();
    expect(check).not.toHaveBeenCalled();
    expect(manager.listRuns()).toHaveLength(0);
    expect(manager.listRoutines()[0].nextRunAt).toBe(routine.nextRunAt);
    available = true;
    await manager.tick();
    expect(check).toHaveBeenCalledTimes(1);
    available = false;
    finish({ run: { prompt: "result", key: "key" } });
    await Promise.resolve();
    await Promise.resolve();
    expect(release).toHaveBeenCalledWith("key");
    expect(manager.listRuns()).toHaveLength(0);
    expect(createTask).not.toHaveBeenCalled();
    expect(startTurn).not.toHaveBeenCalled();
  } finally {
    manager.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
