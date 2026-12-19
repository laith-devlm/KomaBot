import type { InstalledPackageMetadata } from "./store.ts";
import type { OrgInstall, OrgLibraryStateFile } from "./org-library.ts";

export function emptyState(): OrgLibraryStateFile {
  return { version: 1, source: null, appliedDigest: null, installs: {}, adding: {} };
}

export interface LiveRecords {
  bots: Record<string, string>;
  rooms: Record<string, string>;
  routines: Record<string, string>;
  skills: number;
  sections: string[];
  meta?: InstalledPackageMetadata;
}

export function teamAlive(live: LiveRecords | undefined): boolean {
  return Boolean(live && (Object.keys(live.bots).length || Object.keys(live.rooms).length || Object.keys(live.routines).length));
}

export function noteRemovedParts(install: OrgInstall, next: Pick<LiveRecords, "bots" | "rooms" | "routines">): boolean {
  const removed = new Set(install.removedLocally);
  const present = new Set<string>();
  for (const [kind, was, now] of [
    ["agent", install.bots, next.bots],
    ["room", install.rooms, next.rooms],
    ["routine", install.routines, next.routines],
  ] as const) {
    for (const key of Object.keys(was)) if (!Object.hasOwn(now, key)) removed.add(`${kind}:${key}`);
    for (const key of Object.keys(now)) present.add(`${kind}:${key}`);
  }
  const after = [...removed].filter((part) => !present.has(part));
  if (after.length === install.removedLocally.length && after.every((part, index) => part === install.removedLocally[index])) return false;
  install.removedLocally = after;
  return true;
}



export function mostCommon(values: string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best: string | undefined;
  let bestCount = 0;
  for (const [value, total] of counts) {
    if (total > bestCount) {
      best = value;
      bestCount = total;
    }
  }
  return best;
}
