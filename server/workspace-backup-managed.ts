import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { InstallJournal, type InstallRecord } from "./install-journal.ts";

export class ManagedInstallRestoreRefusal extends Error {
  constructor(cause?: unknown) {
    super("Workspace restore cannot safely transfer managed install state. Original workspace files have not been changed.", { cause });
  }
}

function entryExists(path: string): boolean {
  try { lstatSync(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}

function boundedText(path: string, maxBytes: number): string {
  if (!lstatSync(path).isFile()) throw new Error("Registry is not a regular file.");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) throw new Error("Invalid registry size or type.");
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    if (length !== stat.size) throw new Error("Registry changed while reading.");
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
  } finally { closeSync(fd); }
}

function containsMarker(value: unknown): boolean {
  const remaining = [value];
  while (remaining.length) {
    const item = remaining.pop();
    if (!item || typeof item !== "object") continue;
    if (!Array.isArray(item) && (item as Record<string, unknown>).journalManaged === true) return true;
    for (const child of Object.values(item)) remaining.push(child);
  }
  return false;
}

function validateDestinationMarkers(value: unknown, kind: string, records: InstallRecord[]): void {
  const container = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  const rows = Array.isArray(value) ? value : kind === "routine" ? container?.routines : kind === "preset" ? container?.presets : undefined;
  const resources = new Set(Array.isArray(rows) ? rows : []);
  const remaining: Array<{ value: unknown; parent?: Record<string, unknown>; key?: string }> = [{ value }];
  while (remaining.length) {
    const current = remaining.pop()!;
    if (!current.value || typeof current.value !== "object") continue;
    const item = current.value as Record<string, unknown>;
    if (item.journalManaged === true) {
      const owner = item, resource = current.parent;
      const record = records.find((entry) => entry.operationId === owner.installId && entry.state !== "rolled-back");
      if (current.key !== "importOwner" || !resource || !resources.has(resource) || owner.kind !== kind || typeof resource.id !== "string"
        || !record?.claims.some((claim) => !claim.resolved && claim.kind === kind && claim.key === owner.key && claim.allocatedId === resource.id)) {
        throw new Error("Unknown managed owner.");
      }
    }
    for (const [key, child] of Object.entries(item)) remaining.push({ value: child, parent: item, key });
  }
}

export function refuseManagedInstallRestore(dataDir: string, stagedData: string, maxBytes: number): void {
  if (entryExists(join(stagedData, "install-journal.json"))) throw new ManagedInstallRestoreRefusal();
  let records: InstallRecord[] | undefined;
  const registries = [["bots.json", "bot"], ["groups.json", "group"], ["routines.json", "routine"], ["org-library/presets.json", "preset"]] as const;
  for (const root of [dataDir, stagedData]) {
    for (const [name, kind] of registries) {
      const path = join(root, name);
      try {
        if (name.startsWith("org-library/") && entryExists(join(root, "org-library")) && !lstatSync(join(root, "org-library")).isDirectory()) throw new Error("Invalid registry directory.");
        if (!entryExists(path)) continue;
        const value = JSON.parse(boundedText(path, maxBytes));
        if (!containsMarker(value)) continue;
        if (root === stagedData) throw new Error("Managed marker found.");
        if (!records) {
          const workspace = boundedText(join(dataDir, "environment-id"), 128).trim();
          if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspace)) throw new Error("Invalid workspace identity.");
          const journalPath = join(dataDir, "install-journal.json");
          boundedText(journalPath, 4 * 1024 * 1024);
          records = new InstallJournal(journalPath, workspace).snapshot();
        }
        validateDestinationMarkers(value, kind, records);
      } catch (error) {
        throw new ManagedInstallRestoreRefusal(error);
      }
    }
  }
}
