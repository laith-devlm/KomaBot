import { existsSync } from "node:fs";
import { join } from "node:path";
import { applyPendingWorkspaceRestore, readLastWorkspaceRestore, type WorkspaceRestoreResult } from "./workspace-backup.ts";

export function workspaceRestoreAtStartup(dataDir: string): { workspaceRestore: WorkspaceRestoreResult; restoredAtStart: string | undefined } {
  if (!existsSync(join(dataDir, ".backups"))) return { workspaceRestore: { restored: false }, restoredAtStart: undefined };
  const result = applyPendingWorkspaceRestore(dataDir);
  if (result.refusal === "managed-install-state") console.warn("Pending workspace restore cancelled: managed install state cannot be safely transferred. Original workspace files were not changed.");
  const workspaceRestore = !result.restored && !result.rolledBack && !result.refusal ? readLastWorkspaceRestore(dataDir) ?? result : result;
  return { workspaceRestore, restoredAtStart: result.restored ? result.id : undefined };
}
