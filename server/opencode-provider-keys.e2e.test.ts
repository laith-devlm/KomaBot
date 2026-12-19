import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChildProcess } from "node:child_process";
import { afterAll, beforeAll, expect, it } from "vitest";
import { spawnWithSecrets } from "./cloud-home-start.ts";
import { cloudPairingSignature } from "./cloud-home.ts";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { freePortBlock } from "./testing/ports.ts";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const HOST = "komabot-t-0123456789ab.fly.dev";
const secret = randomBytes(32).toString("base64url");
const VENICE = `venice-owner-${randomBytes(8).toString("hex")}`;
const OWNER_ANTHROPIC = `anthropic-owner-${randomBytes(8).toString("hex")}`;
const VENICE_LISTED = "listed-only-by-venice";
let boxEnabled = false;
let home = "";
let dataDir = "";
let dump = "";
let base = "";
let child: ChildProcess;
let log = "";
let owner = "";

async function api(method: string, path: string, body?: unknown) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      host: HOST, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", origin: `https://${HOST}`,
      authorization: `Bearer ${owner}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, body: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
}

async function adminPairing(): Promise<string> {
  const body = JSON.stringify({ label: "KomaBot app (Cloud)", ttlSeconds: 300 });
  const timestamp = String(Math.floor(Date.now() / 1000)), nonce = randomBytes(16).toString("base64url");
  const response = await fetch(`${base}/api/cloud/pairing`, { method: "POST", headers: {
    host: HOST, "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", "content-type": "application/json",
    "x-komabot-cloud-timestamp": timestamp, "x-komabot-cloud-nonce": nonce, "x-komabot-cloud-signature": `v1=${cloudPairingSignature(secret, timestamp, nonce, body)}`,
  }, body });
  const granted = await response.json() as { code: string };
  return (await api("POST", "/api/auth/pair", { code: granted.code })).body.token;
}

const started = () => JSON.parse(readFileSync(dump, "utf8")) as { pid: number; env: Record<string, string> };
/** Existence alone can catch a half-written file on a busy runner (SyntaxError: Unexpected end). */
const written = (file: string, shape: "document" | "lines" = "document") => {
  try {
    const text = readFileSync(file, "utf8");
    JSON.parse(shape === "lines" ? text.trim().split("\n").at(-1)! : text);
    return true;
  } catch { return false; }
};

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "komabot-opencode-keys-"));
  dataDir = join(home, ".komabot");
  mkdirSync(dataDir, { recursive: true });
  dump = join(home, "opencode.json");
  // Only OpenCode: nothing probes a CLI installed on this machine.
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({
    instances: {
      opencodeGo: {
        driver: "opencodeGo", displayName: "OpenCode",
        config: { cli: join(SERVER_DIR, "testing", "fake-acp-cli.ts") },
        environment: { FAKE_ACP_MODELS: "fixture/warm", FAKE_ACP_DUMP: dump },
      },
    },
  }));
  const port = await freePortBlock([0, 1]);
  base = `http://127.0.0.1:${port}`;
  const veniceListing = JSON.stringify({ data: [{ id: VENICE_LISTED }] });
  const offlinePrelude = `data:text/javascript,${encodeURIComponent(`const real = globalThis.fetch; globalThis.fetch = async (url, init) => String(url).startsWith("http://127.0.0.1:") ? real(url, init) : String(url) === "https://api.venice.ai/api/v1/models?type=text" && new Headers(init?.headers).get("authorization") === "Bearer ${VENICE}" ? new Response(${JSON.stringify(veniceListing)}) : new Response("offline fixture", { status: 503 });`)}`;
  child = spawnWithSecrets(process.execPath, ["--import", offlinePrelude, join(SERVER_DIR, "index.ts")], {
    PATH: process.env.PATH, ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    HOME: home, USERPROFILE: home, KOMABOT_DATA_DIR: dataDir, KOMABOT_PORT: String(port), KOMABOT_WEBHOOK_PORT: String(port + 1),
    KOMABOT_CLOUD_ROLE: "home", KOMABOT_CLOUD_MACHINE_ID: "3f9c2a4e-8b1d-4c6e-9a7f-2d5e8c1b0a93", KOMABOT_CLOUD_ADMIN_URL: "https://cloud.example.test",
    KOMABOT_PUBLIC_URL: `https://${HOST}`, KOMABOT_CLOUD_SECRETS_FD: "3",
    // Provider keys in the server's own environment: never the owner's to spend from a bot.
    ANTHROPIC_API_KEY: "anthropic-server-own", OPENAI_API_KEY: "openai-server-own",
  }, { KOMABOT_CLOUD_BOOTSTRAP_SECRET: secret }, undefined, true);
  for (const stream of [child.stdout, child.stderr]) stream?.on("data", (chunk) => { log += chunk; });
  const deadline = Date.now() + 20_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`the Cloud home exited:\n${log}`);
    const health = await fetch(`${base}/api/health`).catch(() => null);
    if (health?.ok) {
      const result = await health.json() as { box?: unknown };
      expect(["on", "off"]).toContain(result.box);
      boxEnabled = result.box === "on";
      break;
    }
    if (Date.now() > deadline) throw new Error(`the Cloud home did not start:\n${log}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  owner = await adminPairing();
}, 40_000);

afterAll(async () => {
  if (child) await waitForExit(child, { signal: "SIGTERM" });
  if (home) await removeTempDir(home);
});

it("saves keys for any OpenCode provider on a Cloud, shows only their names, and hands them to OpenCode alone", async () => {
  expect(owner).toMatch(/^komabot_sess_/);
  expect((await api("GET", "/api/config")).body.opencodeGo).toEqual({ configured: false, providerKeys: [] });
  await expect.poll(() => written(dump), { timeout: 15_000 }).toBe(true);
  expect(started().env.ANTHROPIC_API_KEY).toBeUndefined();
  expect(started().env.OPENAI_API_KEY).toBeUndefined();

  rmSync(dump, { force: true });
  const saved = await api("PUT", "/api/config", { opencodeGo: { providerKeys: { VENICE_API_KEY: VENICE, ANTHROPIC_API_KEY: OWNER_ANTHROPIC } } });
  expect(saved.status, saved.text).toBe(200);
  expect(saved.body.opencodeGo).toEqual({ configured: false, providerKeys: ["ANTHROPIC_API_KEY", "VENICE_API_KEY"] });
  const reread = await api("GET", "/api/config");
  for (const response of [saved.text, reread.text]) {
    expect(response).not.toContain(VENICE);
    expect(response).not.toContain(OWNER_ANTHROPIC);
  }
  expect(reread.body.opencodeGo.providerKeys).toEqual(["ANTHROPIC_API_KEY", "VENICE_API_KEY"]);
  await expect.poll(async () => (await api("GET", "/api/instances?fresh=1")).body.instances
    .find((instance: any) => instance.instanceId === "opencodeGo")?.models.options.map((option: any) => option.id), { timeout: 15_000 })
    .toContain(`venice/${VENICE_LISTED}`);
  await expect.poll(() => written(dump), { timeout: 15_000 }).toBe(true);
  expect(started().env.VENICE_API_KEY).toBe(VENICE);
  expectBrokeredOrUnboxed(started().env);
  expect(started().env.OPENAI_API_KEY).toBeUndefined();

  const { bot } = (await api("POST", "/api/bots", { name: "Venice bot", modelSelection: { instanceId: "opencodeGo", model: "fixture/warm" } })).body;
  const thread = (await api("POST", `/api/bots/${bot.id}/tasks`, { title: "Mine" })).body.task.threadId as string;
  const prompts = `${dump}.prompts.jsonl`;
  rmSync(prompts, { force: true });
  expect((await api("POST", `/api/bots/${bot.id}/messages`, { text: "Hello.", threadId: thread })).status).toBe(202);
  await expect.poll(() => written(prompts, "lines"), { timeout: 15_000 }).toBe(true);
  const turnPid = JSON.parse(readFileSync(prompts, "utf8").trim().split("\n").at(-1)!).pid as number;
  expect(started().pid).toBe(turnPid);
  expect(started().env.VENICE_API_KEY).toBe(VENICE);
  expectBrokeredOrUnboxed(started().env);
  expect(started().env.OPENAI_API_KEY).toBeUndefined();
  await expect.poll(async () => (await api("GET", "/api/bots")).body.bots.find((entry: any) => entry.id === bot.id)
    ?.tasks.find((task: any) => task.threadId === thread)?.busy, { timeout: 15_000 }).toBe(false);

  rmSync(dump, { force: true });
  const removed = await api("PUT", "/api/config", { opencodeGo: { providerKeys: { VENICE_API_KEY: "" } } });
  expect(removed.status, removed.text).toBe(200);
  expect(removed.body.opencodeGo.providerKeys).toEqual(["ANTHROPIC_API_KEY"]);
  await expect.poll(() => written(dump), { timeout: 15_000 }).toBe(true);
  expect(started().env.VENICE_API_KEY).toBeUndefined();
  expectBrokeredOrUnboxed(started().env);
}, 90_000);

/** A boxed cloud substitutes a scoped token. An unboxed host still hands OpenCode the synthetic key, never the server's own. */
function expectBrokeredOrUnboxed(env: Record<string, string>) {
  const value = env.ANTHROPIC_API_KEY;
  expect(value).toBeTruthy();
  expect(value).not.toBe("anthropic-server-own");
  expect(value).not.toContain("openai-server-own");
  if (boxEnabled) {
    expect(value).not.toBe(OWNER_ANTHROPIC);
    expect(value).toMatch(/^komabot_t0_[a-f0-9]{48}$/);
    const brokerUrl = new URL(env.ANTHROPIC_BASE_URL);
    expect(brokerUrl.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(brokerUrl.pathname).toBe(`/b/${value}/anthropic`);
    return;
  }
  expect(value).toBe(OWNER_ANTHROPIC);
  expect(env.ANTHROPIC_BASE_URL ?? "").not.toMatch(/\/b\/komabot_t0_/);
}

it("refuses a name KomaBot keeps, in one plain line, and saves nothing", async () => {
  const before = readFileSync(join(dataDir, "config.json"), "utf8");
  const refused = await api("PUT", "/api/config", { opencodeGo: { providerKeys: { KOMABOT_CLOUD_BOAT_TOKEN: "x-token", VENICE_API_KEY: VENICE } } });
  expect(refused.status).toBe(400);
  expect(refused.body.error).toBe("KomaBot keeps KOMABOT_CLOUD_BOAT_TOKEN for itself, so OpenCode can't be given it here. Put this key in opencode.json instead.");
  expect(readFileSync(join(dataDir, "config.json"), "utf8")).toBe(before);
  const opencodeKey = await api("PUT", "/api/config", { opencodeGo: { providerKeys: { OPENCODE_API_KEY: "zen" } } });
  expect(opencodeKey.status).toBe(400);
  expect(opencodeKey.body.error).toBe("Save the OpenCode key in the OpenCode API key box instead.");
});
