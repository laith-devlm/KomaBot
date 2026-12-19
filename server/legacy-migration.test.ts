import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { freePortBlock } from "./testing/ports.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SERVER_DIR, "..");
const UNRELATED_PROFILE = ".unrelated-app-data";
const SHADOW_CONFIG = JSON.stringify({
  instances: { fixture: { driver: "migration-test-shadow" } },
});

let home: string | undefined;
let child: ChildProcess | undefined;

function freshHome(): string {
  home = mkdtempSync(join(tmpdir(), "komabot-legacy-test-"));
  return home;
}

async function boot(extra: Record<string, string> = {}): Promise<void> {
  const port = await freePortBlock([0, 1]);
  const origin = `http://127.0.0.1:${port}`;
  let output = "";
  let launchError: Error | undefined;
  child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
    cwd: ROOT,
    env: {
      PATH: dirname(process.execPath),
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      HOME: home!,
      USERPROFILE: home!,
      APPDATA: join(home!, "AppData", "Roaming"),
      LOCALAPPDATA: join(home!, "AppData", "Local"),
      TEMP: home!,
      TMP: home!,
      TMPDIR: home!,
      KOMABOT_PORT: String(port),
      KOMABOT_WEBHOOK_PORT: String(port + 1),
      KOMABOT_DISABLE_MODEL_MANIFEST_FETCH: "1",
      KOMABOT_DISABLE_MODEL_CATALOG_FETCH: "1",
      KOMABOT_DISABLE_ANNOUNCEMENTS: "1",
      KOMABOT_BROWSER_CONNECTION: join(home!, "browser-test-connection.json"),
      KOMABOT_USER_DATA: join(home!, "user-data"),
      KOMABOT_TEST_SEALED_PATH: "1",
      ...extra,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.on("error", (error) => { launchError = error; });
  child.stdout?.on("data", (chunk) => (output += String(chunk)));
  child.stderr?.on("data", (chunk) => (output += String(chunk)));
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (launchError || child.exitCode !== null || child.signalCode !== null) break;
    if (output.includes(`komabot server on ${origin}`)) {
      try {
        const res = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(500) });
        await res.body?.cancel();
        if (res.ok) return;
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`fixture server did not start at ${origin} (${launchError ?? child.signalCode ?? child.exitCode ?? "not ready"}):\n${output}`);
}

afterEach(async () => {
  await waitForExit(child, { signal: "SIGTERM" });
  child = undefined;
  if (home) await removeTempDir(home);
  home = undefined;
});

describe("workspace selection beside unrelated app data", () => {
  it("leaves unrelated data in place when the default data directory is created", async () => {
    const dir = freshHome();
    const unrelated = join(dir, UNRELATED_PROFILE);
    mkdirSync(unrelated, { recursive: true });
    writeFileSync(join(unrelated, "keep-me.txt"), "left behind");
    await boot();
    const fresh = join(dir, ".komabot");
    expect(existsSync(unrelated)).toBe(true);
    expect(readFileSync(join(unrelated, "keep-me.txt"), "utf8")).toBe("left behind");
    expect(existsSync(join(fresh, "keep-me.txt"))).toBe(false);
    expect(readFileSync(join(fresh, "environment-id"), "utf8").trim()).toMatch(/^[0-9a-f-]{36}$/);
  }, 30_000);

  it("opens an existing data directory and leaves unrelated data alone", async () => {
    const dir = freshHome();
    const fresh = join(dir, ".komabot");
    const unrelated = join(dir, UNRELATED_PROFILE);
    mkdirSync(fresh, { recursive: true });
    mkdirSync(unrelated, { recursive: true });
    writeFileSync(join(fresh, "config.json"), SHADOW_CONFIG);
    writeFileSync(join(fresh, "keep-me.txt"), "already here");
    writeFileSync(join(unrelated, "keep-me.txt"), "unrelated");
    await boot();
    expect(readFileSync(join(fresh, "keep-me.txt"), "utf8")).toBe("already here");
    expect(readFileSync(join(unrelated, "keep-me.txt"), "utf8")).toBe("unrelated");
    expect(readFileSync(join(fresh, "environment-id"), "utf8").trim()).toMatch(/^[0-9a-f-]{36}$/);
  }, 30_000);

  it("creates an absent custom data directory and leaves unrelated data alone", async () => {
    const dir = freshHome();
    const custom = join(dir, "custom-profile");
    const unrelated = join(dir, UNRELATED_PROFILE);
    mkdirSync(unrelated, { recursive: true });
    writeFileSync(join(unrelated, "keep-me.txt"), "unrelated");
    await boot({ KOMABOT_DATA_DIR: custom });
    expect(existsSync(join(dir, ".komabot"))).toBe(false);
    expect(readFileSync(join(unrelated, "keep-me.txt"), "utf8")).toBe("unrelated");
    expect(existsSync(join(custom, "keep-me.txt"))).toBe(false);
    expect(readFileSync(join(custom, "environment-id"), "utf8").trim()).toMatch(/^[0-9a-f-]{36}$/);
  }, 30_000);
});
