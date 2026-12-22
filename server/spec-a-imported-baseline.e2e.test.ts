import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

import { launchVerificationServer } from "../scripts/control-komabot.ts";

const FIXTURES = join(import.meta.dirname, "..", "shared", "package-fixtures");
const fixtureJson = (name: string) => JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
const TEST_CAPABILITY_KEY = "spec-a-e2e-capability";

it("enforces SPEC A baseline end-to-end across import, preflight refusal, Access customization, handoffs, GitHub registry guard, and rollback", async () => {
  const fixture = await launchVerificationServer({
    ...process.env,
    KOMABOT_TEST_INTERNAL_CAPABILITY_KEY: TEST_CAPABILITY_KEY,
  });
  console.log(JSON.stringify({ fixture: fixture.info }));
  const url = fixture.info.url;
  const call = async (method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: { "content-type": "application/json", ...extraHeaders },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() as any };
  };
  const ok = async (method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}) => {
    const result = await call(method, path, body, extraHeaders);
    if (result.status >= 300) throw new Error(`${method} ${path} -> ${result.status} ${JSON.stringify(result.body)}`);
    return result.body;
  };
  const mintCapability = async (botId: string, threadId: string) => {
    const res = await ok("POST", "/api/testing/internal-capability", { botId, threadId, kind: "agents" }, {
      "x-komabot.test-capability": TEST_CAPABILITY_KEY,
    });
    return res.token as string;
  };

  try {
    // 1. Isolated fixture home is clean of real user config directories
    for (const dot of [".claude", ".codex"]) {
      expect(existsSync(join(fixture.info.dataDir, dot))).toBe(false);
    }

    // 2. Pinned catalog route stays read-only/failing-closed offline while unpinned community routes refuse on the server
    const catalog = await call("GET", "/api/team-library/catalog");
    if (catalog.status === 400) expect(catalog.body.code).toBe("registry_fetch_failed");
    else expect(catalog.status).toBe(200);
    expect((await call("GET", "/api/team-library/teams/engineering")).status).toBe(403);
    for (const blockedUrl of [
      "https://github.com/laith-devlm/KomaBot-teams",
      "https://github.com/LAITH-DEVLM/komabot-teams/blob/main/team.md",
      "https://raw.githubusercontent.com/laith-devlm/komabot-teams/main/catalog.json",
    ]) {
      const gh = await call("POST", "/api/team-library/github", { url: blockedUrl });
      expect(gh.status).toBe(403);
      expect(gh.body.code).toBe("community_registry_disabled");
    }

    // 3. Configure pre-existing shared MCP server and ordinary bots before import
    await ok("POST", "/api/mcp/servers/import", {
      json: JSON.stringify({ mcpServers: { sharedCrm: { type: "http", url: "http://127.0.0.1:9/unused-mcp" } } }),
    });
    const ordinary = (await ok("POST", "/api/bots", { name: "Ordinary Helper", section: "Sales desk" })).bot;
    const ordinaryChief = (await ok("POST", "/api/bots", { name: "Ordinary Chief", section: "Sales desk", chiefOfStaff: true })).bot;
    await ok("PATCH", `/api/bots/${ordinaryChief.id}`, { approvalMode: "full" });
    await ok("PATCH", `/api/bots/${ordinary.id}`, { phoneApps: {}, computer: "off" });

    // 4. Local team package import produces durable protected baseline in bots.json
    const prep = await ok("POST", "/api/teams/import/prepare", { source: "file", mode: "add", content: fixtureJson("full-team.v2.json") });
    const imported = await ok("POST", "/api/teams/import/confirm", { receiptId: prep.receiptId, planDigest: prep.planDigest });
    const leadId = imported.bots.find((b: { name: string }) => b.name === "Morgan")!.id as string;
    const scoutId = imported.bots.find((b: { name: string }) => b.name === "Scout")!.id as string;
    const groupId = imported.groups[0].id as string;
    const groupThreadId = imported.groups[0].threadId as string;

    const botsJson = JSON.parse(readFileSync(join(fixture.info.dataDir, "bots.json"), "utf8")) as Array<any>;
    const leadDisk = botsJson.find((b) => b.id === leadId)!;
    const scoutDisk = botsJson.find((b) => b.id === scoutId)!;
    for (const record of [leadDisk, scoutDisk]) {
      expect(record).toMatchObject({
        approvalMode: "ask",
        autoApprove: false,
        alwaysAllow: [],
        toolScope: { allow: [] },
        mcpServers: [],
        composio: false,
        connectorTools: {},
        connectorScopes: { apps: {} },
        computer: "off",
        browser: false,
        phoneApps: {},
      });
      expect(record.tasks[0]).toMatchObject({
        approvalMode: "ask",
        autoApprove: false,
        alwaysAllow: [],
        resumeCursors: {},
      });
    }
    expect(botsJson.find((b) => b.id === ordinary.id)!.mcpServers).toBeUndefined();
    expect(existsSync(fixture.fixtureDumpPath)).toBe(false);

    // 5. Direct turn and room turn on unsupported engine (claudeAgent with { allow: [] }) fail preflight with observable denial and zero provider execution
    const directRefused = await call("POST", `/api/bots/${leadId}/messages`, { text: "Run bash" });
    expect(directRefused.status).toBe(409);
    expect(directRefused.body.error).toMatch(/native tool selection is not supported/i);
    expect(existsSync(fixture.fixtureDumpPath)).toBe(false);

    await ok("POST", `/api/groups/${groupId}/messages`, { text: "@Morgan Status check" });
    await vi.waitFor(async () => {
      const { messages } = await ok("GET", `/api/threads/${groupThreadId}/messages`);
      expect(messages.some((m: any) => m.kind === "activity" && m.tool?.ok === false && /native tool selection is not supported/i.test(m.tool?.name ?? ""))).toBe(true);
    });
    expect(existsSync(fixture.fixtureDumpPath)).toBe(false);

    // 6. Existing Access PATCH grants native:* and thread-scoped edits only to the authorized bot/thread
    await ok("PATCH", `/api/bots/${leadId}`, { toolScope: { allow: ["native:*"] } });
    await ok("PATCH", `/api/bots/${leadId}/tasks/${leadDisk.threadId}`, { approvalMode: "edits" });
    const siblingThread = (await ok("POST", `/api/bots/${leadId}/tasks`, {})).task;
    expect(siblingThread.approvalMode).toBe("ask");

    const afterGrantBots = (await ok("GET", "/api/bots")).bots as Array<any>;
    expect(afterGrantBots.find((b) => b.id === leadId).toolScope).toEqual({ allow: ["native:*"] });
    expect(afterGrantBots.find((b) => b.id === scoutId).toolScope).toEqual({ allow: [] });
    expect(afterGrantBots.find((b) => b.id === leadId).mcpServers).toEqual([]);

    // 7. Executable peer handoffs to/from protected bots refuse 403 before child creation/dispatch, while passive posts and ordinary peer paths stay preserved
    const chiefToken = await mintCapability(ordinaryChief.id, ordinaryChief.threadId);
    const leadToken = await mintCapability(leadId, leadDisk.threadId);

    const leadTasksBefore = ((await ok("GET", `/api/bots/${leadId}`)).bot.tasks as Array<unknown>).length;
    const chiefToProtected = await call("POST", "/api/internal/coordinate-bots", {
      botIds: [leadId],
      message: "Do work",
    }, { authorization: `Bearer ${chiefToken}` });
    expect(chiefToProtected.status).toBe(403);
    expect(((await ok("GET", `/api/bots/${leadId}`)).bot.tasks as Array<unknown>).length).toBe(leadTasksBefore);

    const chiefOpenOnProtected = await call("POST", "/api/internal/threads", {
      toBotId: leadId,
      title: "New child",
      message: "Run this",
    }, { authorization: `Bearer ${chiefToken}` });
    expect(chiefOpenOnProtected.status).toBe(403);
    expect(((await ok("GET", `/api/bots/${leadId}`)).bot.tasks as Array<unknown>).length).toBe(leadTasksBefore);

    const chiefRetryProtected = await call("POST", "/api/internal/retry-thread", {
      toBotId: leadId,
      toThreadId: leadDisk.threadId,
    }, { authorization: `Bearer ${chiefToken}` });
    expect(chiefRetryProtected.status).toBe(403);

    const wakePostToProtected = await call("POST", "/api/internal/post-to-thread", {
      toThreadId: leadDisk.threadId,
      message: "Wake up",
      wake: true,
    }, { authorization: `Bearer ${chiefToken}` });
    expect(wakePostToProtected.status).toBe(403);

    const protectedToChief = await call("POST", "/api/internal/coordinate-bots", {
      botIds: [ordinaryChief.id],
      message: "Escalate",
    }, { authorization: `Bearer ${leadToken}` });
    expect(protectedToChief.status).toBe(403);
    expect(existsSync(fixture.fixtureDumpPath)).toBe(false);

    // Passive no-wake post_to_thread and post_to_room remain permitted and wake zero turns
    const passivePost = await ok("POST", "/api/internal/post-to-thread", {
      toThreadId: leadDisk.threadId,
      message: "Passive note",
      wake: false,
    }, { authorization: `Bearer ${chiefToken}` });
    expect(passivePost.woke).toBe(false);
    const passiveRoomPost = await ok("POST", "/api/internal/post-to-room", {
      groupId,
      message: "Passive room note",
    }, { authorization: `Bearer ${leadToken}` });
    expect(passiveRoomPost.ok).toBe(true);
    expect(existsSync(fixture.fixtureDumpPath)).toBe(false);

    // 8. Positive control: direct human addressing on authorized protected bot runs, with no quickModel fallback or ungated email mount
    const directAllowed = await ok("POST", `/api/bots/${leadId}/messages`, { text: "Hi" });
    expect(directAllowed.ok).toBe(true);
    await vi.waitFor(() => {
      expect(existsSync(fixture.fixtureDumpPath)).toBe(true);
    });
    const dump = JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8")) as { mcpConfig?: { mcpServers?: Record<string, unknown> } };
    expect(Object.keys(dump.mcpConfig?.mcpServers ?? {})).not.toContain("email");
    const leadMessages = (await ok("GET", `/api/threads/${leadDisk.threadId}/messages`)).messages as Array<{ role: string; quickModel?: string }>;
    expect(leadMessages.findLast((m) => m.role === "user")?.quickModel).toBeUndefined();

    // Ordinary peer handoff (unimported Chief -> unimported Worker) still succeeds
    rmSync(fixture.fixtureDumpPath, { force: true });
    const ordinaryHandoff = await ok("POST", "/api/internal/coordinate-bots", {
      botIds: [ordinary.id],
      message: "Ordinary peer task",
    }, { authorization: `Bearer ${chiefToken}` });
    expect(ordinaryHandoff.receipts?.[0]?.outcome).toBe("queued");

    // Explicit cloud routine on protected bot with computer off is refused with computer_off; ordinary bot with computer off is not refused with computer_off
    const protectedRoutine = (await ok("POST", "/api/routines", {
      botId: leadId,
      name: "Protected Cloud Check",
      prompt: "Check cloud",
      runOn: "cloud",
      schedule: { type: "daily", time: "09:00", weekdays: [1] },
    })).routine;
    const protectedRun = await ok("POST", `/api/routines/${protectedRoutine.id}/run`, {});
    await expect.poll(async () => {
      const run = ((await ok("GET", "/api/routines")).runs as Array<any>).find((item) => item.id === protectedRun.run.id);
      return run?.status === "failed" ? run.error : null;
    }, { timeout: 15_000 }).toMatch(/unavailable in this bot's Access settings/i);

    const ordinaryRoutine = (await ok("POST", "/api/routines", {
      botId: ordinary.id,
      name: "Ordinary Cloud Check",
      prompt: "Check cloud",
      runOn: "cloud",
      schedule: { type: "daily", time: "09:00", weekdays: [1] },
    })).routine;
    const ordinaryRun = await ok("POST", `/api/routines/${ordinaryRoutine.id}/run`, {});
    await expect.poll(async () => {
      const run = ((await ok("GET", "/api/routines")).runs as Array<any>).find((item) => item.id === ordinaryRun.run.id);
      return run?.status === "failed" || run?.status === "completed" ? run : null;
    }, { timeout: 15_000 }).toBeTruthy();
    const ordinaryRunFinished = ((await ok("GET", "/api/routines")).runs as Array<any>).find((item) => item.id === ordinaryRun.run.id);
    expect(ordinaryRunFinished?.error ?? "").not.toMatch(/unavailable in this bot's Access settings/i);

    // 9. Revoking toolScope back to { allow: [] } immediately restores preflight refusal
    await ok("PATCH", `/api/bots/${leadId}`, { toolScope: { allow: [] } });
    const revokedRefusal = await call("POST", `/api/bots/${leadId}/messages`, { text: "Try again" });
    expect(revokedRefusal.status).toBe(409);
  } finally {
    await fixture.close();
  }
}, 120_000);
