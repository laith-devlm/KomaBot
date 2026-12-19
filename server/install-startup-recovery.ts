import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import type { InstallClaim, InstallJournal } from "./install-journal.ts";
import { recoverInstallJournal, type InstallPresence } from "./install-recovery.ts";

const MAX_REGISTRY_BYTES = 16 * 1024 * 1024;
type Registry = Map<string, unknown> | null;

function readRegistry(path: string, field?: "routines"): Registry {
  let fd: number;
  try { fd = openSync(path, "r"); } catch { return null; }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_REGISTRY_BYTES) return null;
    const buffer = Buffer.alloc(stat.size + 1);
    const size = readSync(fd, buffer, 0, buffer.length, 0);
    if (size !== stat.size) return null;
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size)));
    const rows: unknown = field && parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)[field] : field ? null : parsed;
    if (!Array.isArray(rows)) return null;
    const result = new Map<string, unknown>();
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) return null;
      const id = (row as Record<string, unknown>).id;
      if (typeof id !== "string" || !id || result.has(id)) return null;
      result.set(id, row);
    }
    return result;
  } catch { return null; } finally { closeSync(fd); }
}

export function registryPresence(dataDir: string): (claim: InstallClaim) => InstallPresence {
  const registries: Record<string, Registry> = {
    bot: readRegistry(join(dataDir, "bots.json")),
    group: readRegistry(join(dataDir, "groups.json")),
    routine: readRegistry(join(dataDir, "routines.json"), "routines"),
  };
  return (claim) => {
    if (!Object.hasOwn(registries, claim.kind)) return { status: "unknown", reason: "unsupported" };
    const registry = registries[claim.kind];
    if (!registry) return { status: "unknown", reason: "unreadable" };
    return registry.has(claim.allocatedId) ? { status: "present", owner: "unknown" } : { status: "absent" };
  };
}

export async function recoverWorkspaceInstalls(dataDir: string, journal: InstallJournal): Promise<void> {
  const result = await recoverInstallJournal(journal, registryPresence(dataDir));
  if (result.status === "journal-read-failed") console.warn(`[install-recovery] journal ${result.code}`);
  else if (result.issues.length) {
    const counts = new Map<string, number>();
    for (const issue of result.issues) counts.set(issue.reason, (counts.get(issue.reason) ?? 0) + 1);
    console.warn(`[install-recovery] pending: ${[...counts].map(([reason, count]) => `${reason}=${count}`).join(", ")}`);
  }
}
