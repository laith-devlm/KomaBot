import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchRestartableServer } from "./testing/restartable-server.ts";
import { commitPendingWorkspaceRestore, createWorkspaceBackup, stageWorkspaceBackup } from "./workspace-backup.ts";

it("consumes a refused pending restore and starts again without swapping workspace files", async () => {
  const source = mkdtempSync(join(tmpdir(), "komabot-restore-source-"));
  const server = await launchRestartableServer();
  try {
    await server.stop();
    const password = "isolated backup password";
    writeFileSync(join(source, "original.txt"), "from backup");
    const backup = await createWorkspaceBackup(source, { password });
    const staged = await stageWorkspaceBackup(server.dataDir, backup.path, { password });
    const originalPath = join(server.dataDir, "original.txt");
    const original = "destination original bytes\n";
    writeFileSync(originalPath, original);
    commitPendingWorkspaceRestore(server.dataDir, staged.id);
    const pending = join(server.dataDir, ".backups", "pending-restore.json");
    expect(existsSync(pending)).toBe(true);
    const journalPath = join(server.dataDir, ".backups", staged.id, "staged", "data", "install-journal.json");
    const journal = "legacy staged journal";
    writeFileSync(journalPath, journal);
    await server.start();
    expect(await (await fetch(`${server.url}/api/health`)).json()).toMatchObject({ app: "komabot" });
    expect(readFileSync(originalPath, "utf8")).toBe(original);
    expect(readFileSync(journalPath, "utf8")).toBe(journal);
    expect(existsSync(pending)).toBe(false);
    expect(readFileSync(server.logPath, "utf8")).toContain("Pending workspace restore cancelled: managed install state");
    await server.stop();
    await server.start();
    expect(await (await fetch(`${server.url}/api/health`)).json()).toMatchObject({ app: "komabot" });
    expect(readFileSync(originalPath, "utf8")).toBe(original);
    expect(readFileSync(journalPath, "utf8")).toBe(journal);
    expect(existsSync(pending)).toBe(false);
  } finally {
    await server.close();
    rmSync(source, { recursive: true, force: true });
  }
}, 120_000);
