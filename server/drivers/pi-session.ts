import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";

import type { SendTurnInput } from "../contracts.ts";
import { engineHomes } from "../engine-homes/engine-homes.ts";
import { preparePiOwnedDir } from "./pi-agent-dir.ts";

export function preparePiSessionDir(turn: Pick<SendTurnInput, "threadId" | "botId">, instanceId: string): string {
  const audience = engineHomes.scope();
  if (engineHomes.active() && audience === null) throw new Error("Pi session requires a conversation audience");
  const key = createHash("sha256").update(JSON.stringify([instanceId, turn.botId ?? null, turn.threadId])).digest("hex");
  return preparePiOwnedDir("providers", "pi-sessions", audience ?? "local", key);
}

export function ownedPiSessionFile(cursor: unknown, dir: string, mustExist: boolean): string | null {
  if (typeof cursor !== "string" || !isAbsolute(cursor) || cursor.includes("\0") || !/^[a-z\d._-]+\.jsonl$/i.test(basename(cursor))) return null;
  const path = resolve(cursor);
  if (dirname(path) !== dir) return null;
  try {
    const stat = lstatSync(path);
    return stat.isFile() && stat.nlink === 1 ? path : null;
  } catch (error) {
    return !mustExist && (error as NodeJS.ErrnoException).code === "ENOENT" ? path : null;
  }
}
