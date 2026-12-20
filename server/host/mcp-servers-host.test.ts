import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

import type { AppConfig } from "../config.ts";
import { mcpServerConfigHash } from "../mcp-app-catalog.ts";
import { HTTP_PROTOCOL_ABSENT } from "../mcp-probe.ts";
import { startFakeHttpMcp } from "../testing/fake-http-mcp-server.ts";
import { VaultStore } from "../vault-store.ts";
import { createMcpKeys } from "../vault/mcp-keys.ts";
import { claimedNotice, createMcpServersHost, startCheckTimeout } from "./mcp-servers-host.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const IRIS = { id: "iris", name: "Iris" }, PAUL = { id: "paul", name: "Paul" }, ROSA = { id: "rosa", name: "Rosa", mcpServers: [] as string[] };
const NOTES_ONLY = { id: "nina", name: "Nina", toolScope: { allow: ["mcp:notes:*"] } }, NO_SERVERS = { id: "otto", name: "Otto" };

function script(data: string, ...parts: string[]): string {
  const path = join(data, ...parts);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "import mcp\n");
  return path;
}

function setup(options: { boxed?: boolean; data?: string; bots?: Array<{ id: string; name: string; mcpServers?: string[]; toolScope?: unknown }> } = {}) {
  const data = options.data ?? mkdtempSync(join(tmpdir(), "komabot-mcp-host-"));
  if (!options.data) dirs.push(data);
  const cfg: AppConfig = {
    mcpServers: {
      "sketch-suite": { command: "/usr/bin/python3", args: [script(data, "task-workspaces", "iris", "t1", "native-sketch", "server.py")], enabled: true },
      blender: { command: "/usr/bin/python3", args: [script(data, "task-workspaces", "iris", "t2", "blender-mcp", "server.py")], enabled: true },
      "blender-own": { command: "/usr/bin/python3", args: [script(data, "workspaces", "iris", "tools", "blender-mcp", "server.py")], enabled: true },
      notes: { command: "npx", args: ["-y", "@x/notes-mcp"], enabled: true },
      broken: { command: "/usr/bin/false", args: [], enabled: true },
    },
  } as AppConfig;
  const told: Array<{ text: string; about: string }> = [];
  const started: string[] = [];
  const host = createMcpServersHost({
    dataDir: data,
    cfg: () => cfg,
    persist: (next) => { cfg.mcpServers = next; },
    bots: () => options.bots ?? [IRIS, PAUL, ROSA, NOTES_ONLY, NO_SERVERS],
    startsServers: (botId) => botId !== NO_SERVERS.id,
    boxed: () => options.boxed ?? true,
    policy: (servers) => servers,
    tell: (text, about) => told.push({ text, about: about.id }),
    // The image's python has no `mcp` module: these start only in Iris's own box, where it is installed.
    start: async (name, server, botId) => {
      started.push(`${name}:${botId}`);
      if (name === "broken") return { ok: false, error: "The server stopped before the MCP handshake finished." };
      const command = "command" in server ? server.command : "";
      return command === "/usr/bin/python3" && botId !== "iris" ? { ok: false, error: "No module named 'mcp'" } : { ok: true };
    },
  });
  return { cfg, host, told, started, data };
}

it("moves servers in one bot's folders to that bot once, says so once, and keeps them out of every other bot's turns", async () => {
  const { cfg, host, told, started, data } = setup();
  host.boot();
  await host.health.settled();
  expect(told).toEqual([
    { text: "The Blender, Blender-own and Sketch-suite tools only work for Iris, so they're off for your other bots.", about: "iris" },
    { text: "The Broken tool doesn't start, so it's off for now. It comes back on its own once it starts.", about: "iris" },
  ]);
  expect((cfg.mcpServers!.blender as { args: string[] }).args).toEqual([join(data, "workspaces", "iris", "tools", "blender-mcp-2", "server.py")]);
  expect(Object.keys(host.mounted(IRIS)).sort()).toEqual(["blender", "blender-own", "notes", "sketch-suite"]);
  expect(Object.keys(host.mounted(PAUL)).sort()).toEqual(["notes"]);
  expect(host.mounted(ROSA), "a bot given no servers gets none").toEqual({});
  expect(started.sort(), "Iris's own servers are started for Iris only, every bot's once for all").toEqual(["blender-own:iris", "blender:iris", "broken:iris", "notes:iris", "sketch-suite:iris"]);
  expect(host.off(PAUL)).toEqual([{ name: "broken", error: "The server stopped before the MCP handshake finished." }]);
  expect(host.given(PAUL).sort(), "a server that did not start is still set for Paul, so a change to it reaches him").toEqual(["broken", "notes"]);
  expect(host.off(NOTES_ONLY), "a bot whose tool selection never reaches it is not told about it").toEqual([]);
  expect(host.health.offFor("broken"), "nor a bot whose AI starts no servers").toEqual(["iris", "paul"]);

  host.boot();
  await host.health.settled();
  expect(told, "a second start says nothing new").toHaveLength(2);
  host.botDeleted("iris");
  expect(Object.keys(cfg.mcpServers!).sort()).toEqual(["broken", "notes"]);
});

it("where every bot reaches every folder (a desktop), keeps such servers every bot's and says nothing about them", async () => {
  const { cfg, host, told, data } = setup({ boxed: false });
  host.boot();
  await host.health.settled();
  expect(Object.values(cfg.mcpServers!).some((server) => "bot" in (server as object))).toBe(false);
  expect((cfg.mcpServers!.blender as { args: string[] }).args[0], "nothing moved").toBe(join(data, "task-workspaces", "iris", "t2", "blender-mcp", "server.py"));
  expect(told.map((entry) => entry.text)).toEqual(["The Broken tool doesn't start, so it's off for now. It comes back on its own once it starts."]);
  expect(existsSync(join(data, "mcp-bot-servers.json")), "a later boxed start still moves them over").toBe(false);
});

it("moves servers over once: a server added in Settings afterwards stays every bot's across restarts", () => {
  const first = setup();
  first.host.boot();
  first.cfg.mcpServers!.shared = { command: "/usr/bin/python3", args: [script(first.data, "workspaces", "iris", "tools", "shared", "server.py")], enabled: true };
  const again = createMcpServersHost({
    dataDir: first.data, cfg: () => first.cfg, persist: (next) => { first.cfg.mcpServers = next; }, bots: () => [IRIS, PAUL], policy: (servers) => servers,
    tell: () => {}, startsServers: () => true, boxed: () => true, start: async () => ({ ok: true }),
  });
  again.boot();
  expect(first.cfg.mcpServers!.shared).not.toHaveProperty("bot");
  expect(Object.keys(again.mounted(PAUL))).toContain("shared");
});

it("never makes a server the own of a deleted bot whose folder was left behind", () => {
  const { cfg, host } = setup({ bots: [PAUL, ROSA] });
  host.boot();
  expect(Object.values(cfg.mcpServers!).some((server) => "bot" in (server as object)), "Iris is gone").toBe(false);
});

it("says it in one plain line per bot", () => {
  expect(claimedNotice("Iris", ["blender"])).toBe("The Blender tool only works for Iris, so it's off for your other bots.");
});

it("tests a command server as its bot's turns start it, from that bot's own folder, and any other as any bot's", () => {
  const { host, data } = setup();
  expect(host.probeAs({})).toEqual({});
  expect(host.probeAs({ bot: "paul" })).toEqual({ id: "paul", cwd: data });
  mkdirSync(join(data, "workspaces", "iris"), { recursive: true });
  expect(host.probeAs({ bot: "iris" })).toEqual({ id: "iris", cwd: join(data, "workspaces", "iris") });
});

it("a restart, or turning a server off and on, shows in what the next turn starts, so an engine that kept the old process replaces it", async () => {
  const { cfg, host } = setup({ boxed: false, bots: [PAUL] });
  host.boot();
  await host.health.settled();
  const notes = () => host.mounted(PAUL).notes as { env: Record<string, string> };
  const fresh = JSON.stringify(host.mounted(PAUL).notes);
  expect(notes().env.KOMABOT_MCP_RESTART).toBeUndefined();

  host.health.changed("notes");
  const restarted = JSON.stringify(host.mounted(PAUL).notes);
  expect(restarted).not.toBe(fresh);
  expect(mcpServerConfigHash(JSON.parse(restarted)), "still the server the apps catalog learned").toBe(mcpServerConfigHash(JSON.parse(fresh)));

  const entry = cfg.mcpServers!.notes as { enabled: boolean };
  entry.enabled = false;
  host.health.changed("notes");
  entry.enabled = true;
  host.health.changed("notes");
  expect(JSON.stringify(host.mounted(PAUL).notes), "off and on in one turn leaves the config the same").not.toBe(restarted);
  expect(JSON.stringify(host.mounted(PAUL).blender)).toBe(JSON.stringify(host.mounted(PAUL).blender));
});

it("leaves servers reached by URL alone", async () => {
  const { cfg, host } = setup({ boxed: false, bots: [PAUL] });
  cfg.mcpServers!.linear = { type: "http", url: "https://mcp.linear.app/mcp", headers: {}, enabled: true };
  host.health.changed("linear");
  expect(host.mounted(PAUL).linear).toEqual({ type: "http", url: "https://mcp.linear.app/mcp", headers: {} });
});

it("a package runner's first check waits for its download; any other program's keeps the short wait", () => {
  for (const command of ["uvx", "npx", "/opt/homebrew/bin/uvx", "npx.cmd"]) expect(startCheckTimeout(command), command).toBe(120_000);
  for (const command of ["node", "python3", "/usr/local/bin/my-server"]) expect(startCheckTimeout(command), command).toBeUndefined();
});

it("starts a server with its key read from the Vault, tells a bot the item keeps out, and says when the key is gone", async () => {
  const data = mkdtempSync(join(tmpdir(), "komabot-mcp-host-"));
  dirs.push(data);
  const vault = new VaultStore({ dataDir: data });
  const secret = vault.saveSecret({ name: "Stripe secret key", value: "sk_fake-mounted", source: "card", bots: ["iris"] });
  vault.grantMcpKeys("stripe", [secret.id]);
  const keys = createMcpKeys({ store: vault, linked: { fresh: async () => {}, byId: () => null } });
  const cfg = { mcpServers: { stripe: { command: "npx", args: ["stripe-mcp"], env: { STRIPE_KEY: `vault:${secret.id}` }, enabled: true }, plain: { command: "npx", args: ["plain-mcp"], env: { TOKEN: "plain-value" }, enabled: true } } } as unknown as AppConfig;
  const started: string[] = [];
  const told: string[] = [];
  const host = createMcpServersHost({
    dataDir: data, cfg: () => cfg, persist: (next) => { cfg.mcpServers = next; }, bots: () => [IRIS, PAUL], startsServers: () => true, boxed: () => false, policy: (servers) => servers,
    tell: (text) => told.push(text), keys,
    start: async (name, server) => { started.push(`${name}:${"env" in server ? JSON.stringify(server.env) : ""}`); return { ok: true }; },
  });
  await host.prepare(IRIS);
  const mounted = host.mounted(IRIS);
  expect(mounted.stripe && "env" in mounted.stripe ? mounted.stripe.env.STRIPE_KEY : null).toBe("sk_fake-mounted");
  expect(JSON.stringify(cfg.mcpServers)).not.toContain("sk_fake-mounted");
  expect(started.find((line) => line.startsWith("stripe:"))).toContain(`vault:${secret.id}`);
  expect(host.mounted(IRIS).plain).toEqual({ command: "npx", args: ["plain-mcp"], env: { TOKEN: "plain-value" } });
  expect(Object.keys(host.mounted(PAUL))).toEqual(["plain"]);
  expect(host.off(PAUL)).toEqual([{ name: "stripe", error: expect.stringContaining("kept to other bots"), key: true }]);
  expect(host.listing({ name: "stripe" })).toEqual({ name: "stripe" });
  vault.removeSecret(secret.id);
  expect(host.mounted(IRIS).stripe).toBeUndefined();
  expect(host.off(IRIS)).toEqual([{ name: "stripe", error: expect.stringContaining("no longer in the Vault"), key: true }]);
  expect(host.listing({ name: "stripe" })).toEqual({ name: "stripe", keyOff: true });
  expect(told.join()).not.toContain("doesn't start");
});

it("forgets which Vault items a server could read when its bot's own server goes with the bot", () => {
  const data = mkdtempSync(join(tmpdir(), "komabot-mcp-host-"));
  dirs.push(data);
  const vault = new VaultStore({ dataDir: data });
  vault.grantMcpKeys("bot-server", ["77777777-7777-4777-8777-777777777777"]);
  const keys = createMcpKeys({ store: vault, linked: { fresh: async () => {}, byId: () => null } });
  const cfg = { mcpServers: { "bot-server": { command: "/bin/x", args: [], env: {}, enabled: true, bot: "iris" } } } as unknown as AppConfig;
  const host = createMcpServersHost({ dataDir: data, cfg: () => cfg, persist: (next) => { cfg.mcpServers = next; }, bots: () => [IRIS], startsServers: () => true, boxed: () => false, policy: (servers) => servers, tell: () => {}, keys });
  host.botDeleted("iris");
  expect(cfg.mcpServers).toEqual({});
  expect(vault.mcpServerKeys("bot-server")).toEqual([]);
});

it("leaves a healthy HTTP server mounted, and takes one off only when initialize answers 405, until its address is corrected", async () => {
  const credential = "Bearer synthetic-credential";
  const healthy = await startFakeHttpMcp({ tools: [{ name: "kept" }] });
  const events = await startFakeHttpMcp({ transport: "sse", tools: [{ name: "stream" }] });
  const answered = async (status: number) => {
    let authorization: string | undefined;
    const server = createServer((req, res) => {
      if (typeof req.headers.authorization === "string") authorization = req.headers.authorization;
      res.writeHead(status).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return {
      url: `http://127.0.0.1:${port}/mcp`,
      get authorization() { return authorization; },
      close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
    };
  };
  const locked = await answered(401);
  const blip = await answered(503);
  const plain = await answered(405);
  const data = mkdtempSync(join(tmpdir(), "komabot-mcp-host-"));
  dirs.push(data);
  const cfg = {
    mcpServers: {
      docs: { type: "http", url: healthy.url, headers: { Authorization: credential }, enabled: true },
      events: { type: "sse", url: events.url, headers: { Authorization: credential }, enabled: true },
      locked: { type: "http", url: locked.url, headers: {}, enabled: true },
      blip: { type: "http", url: blip.url, headers: {}, enabled: true },
      plain: { type: "http", url: plain.url, headers: { Authorization: credential }, enabled: true },
    },
  } as AppConfig;
  const told: string[] = [];
  const host = createMcpServersHost({
    dataDir: data, cfg: () => cfg, persist: (next) => { cfg.mcpServers = next; }, bots: () => [PAUL],
    startsServers: () => true, boxed: () => false, policy: (servers) => servers, tell: (text) => told.push(text),
  });
  try {
    await host.prepare(PAUL);
    expect(Object.keys(host.mounted(PAUL)).sort()).toEqual(["blip", "docs", "events", "locked"]);
    expect(host.mounted(PAUL).docs).toEqual({ type: "http", url: healthy.url, headers: { Authorization: credential } });
    expect(host.mounted(PAUL).events).toEqual({ type: "sse", url: events.url, headers: { Authorization: credential } });
    expect(host.off(PAUL)).toEqual([{ name: "plain", error: HTTP_PROTOCOL_ABSENT }]);
    expect(told).toEqual(["The Plain tool doesn't start, so it's off for now. It comes back on its own once it starts."]);
    expect(events.seenHeaders).toEqual([]);
    expect(plain.authorization).toBe(credential);
    expect(healthy.seenHeaders.some((headers) => headers.authorization === credential)).toBe(true);
    expect(readFileSync(join(data, "mcp-health.json"), "utf8")).not.toContain(credential);
    expect(told.join(" ")).not.toContain(credential);

    (cfg.mcpServers!.plain as { url: string }).url = healthy.url;
    expect(host.mounted(PAUL).plain).toMatchObject({ url: healthy.url });
    await host.prepare(PAUL);
    expect(host.off(PAUL)).toEqual([]);
    expect(host.mounted(PAUL).plain).toMatchObject({ type: "http", url: healthy.url, headers: { Authorization: credential } });
    expect(told).toHaveLength(1);
  } finally {
    await Promise.all([healthy.close(), events.close(), locked.close(), blip.close(), plain.close()]);
  }
});

it("skips automatic health probes for personal-scoped MCP servers while still probing team servers", async () => {
  const data = mkdtempSync(join(tmpdir(), "komabot-mcp-host-"));
  dirs.push(data);
  const probed: string[] = [];
  const cfg = {
    mcpServers: {
      team_docs: { type: "http", url: "http://127.0.0.1:1/team", headers: { Authorization: "Bearer team" }, enabled: true },
      personal_mail: { type: "http", url: "http://127.0.0.1:1/personal", headers: { Authorization: "" }, enabled: true },
    },
  } as AppConfig;
  const host = createMcpServersHost({
    dataDir: data, cfg: () => cfg, persist: (next) => { cfg.mcpServers = next; }, bots: () => [PAUL],
    startsServers: () => true, boxed: () => false, policy: (servers) => servers, tell: () => {},
    personMcp: () => ["personal_mail"],
    start: async (name) => { probed.push(name); return { ok: true }; },
  });
  host.boot();
  host.health.changed("personal_mail");
  host.health.changed("team_docs");
  await host.health.settled();
  expect(probed).toContain("team_docs");
  expect(probed).not.toContain("personal_mail");
});
