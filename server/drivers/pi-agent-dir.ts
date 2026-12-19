import { createHash } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { writeFileAtomic } from "../atomic.ts";
import { DATA_DIR } from "../config.ts";
import { engineHomes } from "../engine-homes/engine-homes.ts";

const MODEL_SETTINGS = ["defaultProvider", "defaultModel", "defaultThinkingLevel", "transport", "retry", "httpProxy", "httpIdleTimeoutMs", "websocketConnectTimeoutMs"];

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

function unlinkIfPresent(path: string): void {
  try { unlinkSync(path); } catch (error) { if (!isMissing(error)) throw error; }
}

export function preparePiOwnedDir(...parts: string[]): string {
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  let path = realpathSync(DATA_DIR);
  for (const part of parts) {
    path = join(path, part);
    try { mkdirSync(path, { mode: 0o700 }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    if (!lstatSync(path).isDirectory()) throw new Error("KomaBot's Pi storage path has been redirected");
  }
  return path;
}

export function piAgentDir(env: NodeJS.ProcessEnv): string {
  const home = env.HOME || env.USERPROFILE || homedir();
  const named = env.PI_CODING_AGENT_DIR?.trim();
  if (!named) return join(home, ".pi", "agent");
  if (named === "~") return home;
  return /^~[/\\]/.test(named) ? resolve(home, named.slice(2)) : resolve(named);
}

export function readPiDefaultModel(env: NodeJS.ProcessEnv): string {
  try {
    const s = JSON.parse(readFileSync(join(piAgentDir(env), "settings.json"), "utf8")) as { defaultProvider?: unknown; defaultModel?: unknown };
    return typeof s.defaultProvider === "string" && typeof s.defaultModel === "string" && s.defaultProvider && s.defaultModel
      ? `${s.defaultProvider}/${s.defaultModel}` : "";
  } catch {
    return "";
  }
}

function seedConfig(source: string, own: string, name: "models.json" | "settings.json"): void {
  const target = join(own, name), mark = join(own, `.${name}.from`);
  let previous: string | undefined;
  try { previous = readFileSync(mark, "utf8"); } catch (error) { if (!isMissing(error)) throw error; }
  let text: string;
  try {
    const raw = readFileSync(join(source, name), "utf8");
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { return; }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
    const record = parsed as Record<string, unknown>;
    text = name === "models.json" ? raw : JSON.stringify(Object.fromEntries(MODEL_SETTINGS.filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]])));
  } catch (error) {
    if (!isMissing(error)) throw error;
    if (previous !== undefined) {
      unlinkIfPresent(target);
      unlinkIfPresent(mark);
    }
    return;
  }
  const hash = createHash("sha256").update(text).digest("hex");
  if (hash === previous) {
    try { if (lstatSync(target).isFile()) return; } catch (error) { if (!isMissing(error)) throw error; }
  }
  writeFileAtomic(target, text, { mode: 0o600 });
  writeFileAtomic(mark, hash, { mode: 0o600 });
}

function shareAuth(source: string, own: string): string | undefined {
  const target = join(own, "auth.json"), marker = join(own, ".auth.json.shared");
  let real: string;
  try { real = realpathSync(join(source, "auth.json")); } catch (error) {
    if (!isMissing(error)) throw error;
    try { lstatSync(marker); } catch (e) { if (isMissing(e)) return; throw e; }
    unlinkIfPresent(target);
    unlinkIfPresent(marker);
    return;
  }
  const expected = statSync(real, { bigint: true });
  if (!expected.isFile()) throw new Error("Pi sign-in must be stored in a regular auth.json file");
  try {
    const current = statSync(target, { bigint: true });
    if (current.dev === expected.dev && current.ino === expected.ino) return lstatSync(target).isSymbolicLink() ? real : undefined;
  } catch (error) { if (!isMissing(error)) throw error; }
  writeFileAtomic(marker, "shared\n", { mode: 0o600 });
  unlinkIfPresent(target);
  try {
    symlinkSync(real, target, "file");
    return real;
  } catch {
    // Windows may only permit hard links. Pi 1.6.0 writes auth.json in place.
    try { linkSync(real, target); } catch { throw new Error("KomaBot could not share the Pi sign-in with its isolated agent folder"); }
    return;
  }
}

export function preparePiAgentHome(sourceEnv: NodeJS.ProcessEnv, instanceId: string): { env: NodeJS.ProcessEnv; rw: string[] } {
  const scope = engineHomes.scope();
  const key = createHash("sha256").update(JSON.stringify([instanceId, scope])).digest("hex");
  const own = preparePiOwnedDir("providers", "pi-own", key, "agent");
  const source = piAgentDir(sourceEnv);
  let authMount: string | undefined;
  if (source !== own) {
    authMount = shareAuth(source, own);
    if (!engineHomes.active() || sourceEnv.PI_CODING_AGENT_DIR) {
      seedConfig(source, own, "models.json");
      seedConfig(source, own, "settings.json");
    }
  }
  return { env: { ...sourceEnv, PI_CODING_AGENT_DIR: own }, rw: authMount ? [own, authMount] : [own] };
}
