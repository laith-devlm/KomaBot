import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

import { launchVerificationServer } from "../scripts/control-komabot.ts";

const FIXTURES = join(import.meta.dirname, "..", "shared", "package-fixtures");
const fixtureJson = (name: string) => JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
const CAPABILITY_KEY = "spec-b-e2e-capability";

it("enforces SPEC B delegation boundary while preserving ordinary Chief, room, and passive flows", async () => {
  const fixture = await launchVerificationServer(
    { ...process.env, KOMABOT_TEST_INTERNAL_CAPABILITY_KEY: CAPABILITY_KEY },
    undefined,
    undefined,
    undefined,
    undefined,
    { scripted: true },
  );
  const url = fixture.info.url;
  const planPath = join(fixture.info.dataDir, "room-plan.json");
  const plan: Record<string, { reply?: string }> = {};
  const savePlan = () => writeFileSync(planPath, JSON.stringify(plan, null, 2));
  savePlan();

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
      "x-komabot.test-capability": CAPABILITY_KEY,
    });
    return res.token as string;
  };

  try {
    for (const dot of [".claude", ".codex"]) {
      expect(existsSync(join(fixture.info.dataDir, dot))).toBe(false);
    }

    const ordinaryChief = (await ok("POST", "/api/bots", { name: "LocalChief", section: "Sales desk", chiefOfStaff: true })).bot;
    const ordinaryWorker = (await ok("POST", "/api/bots", { name: "LocalWorker", section: "Sales desk" })).bot;
    await ok("PATCH", `/api/bots/${ordinaryChief.id}`, { approvalMode: "full" });

    const prep = await ok("POST", "/api/teams/import/prepare", { source: "file", mode: "add", content: fixtureJson("full-team.v2.json") });
    const imported = await ok("POST", "/api/teams/import/confirm", { receiptId: prep.receiptId, planDigest: prep.planDigest });
    const importedChief = imported.bots.find((b: any) => b.name === "Morgan");
    const importedScout = imported.bots.find((b: any) => b.name === "Scout");
    expect(importedChief).toBeTruthy();
    expect(importedScout).toBeTruthy();

    const importedChiefDetail = (await ok("GET", `/api/bots/${importedChief.id}`)).bot;
    await ok("PATCH", `/api/bots/${ordinaryWorker.id}`, { section: importedChiefDetail.section });
    await ok("PATCH", `/api/bots/${ordinaryChief.id}`, { section: importedChiefDetail.section });
    const chiefToken = await mintCapability(ordinaryChief.id, ordinaryChief.threadId);
    const importedChiefToken = await mintCapability(importedChief.id, importedChiefDetail.threadId);

    // 1. Cross-boundary executable handoffs fail closed in both directions and leave no side effects
    const tasksBefore = ((await ok("GET", `/api/bots/${importedChief.id}`)).bot.tasks as Array<unknown>).length;
    expect((await call("POST", "/api/internal/coordinate-bots", {
      botIds: [importedChief.id],
      message: "Execute on imported target",
    }, { authorization: `Bearer ${chiefToken}` })).status).toBe(403);
    expect(((await ok("GET", `/api/bots/${importedChief.id}`)).bot.tasks as Array<unknown>).length).toBe(tasksBefore);

    expect((await call("POST", "/api/internal/coordinate-bots", {
      botIds: [ordinaryWorker.id],
      message: "Delegate to unimported worker",
    }, { authorization: `Bearer ${importedChiefToken}` })).status).toBe(403);

    expect((await call("POST", "/api/internal/threads", {
      toBotId: importedChief.id,
      title: "Cross-boundary thread",
      message: "Run this",
    }, { authorization: `Bearer ${chiefToken}` })).status).toBe(403);

    expect((await call("POST", "/api/internal/retry-thread", {
      toBotId: importedChief.id,
      toThreadId: importedChiefDetail.threadId,
    }, { authorization: `Bearer ${chiefToken}` })).status).toBe(403);

    expect((await call("POST", "/api/internal/post-to-thread", {
      toThreadId: importedChiefDetail.threadId,
      message: "Wake imported",
      wake: true,
    }, { authorization: `Bearer ${chiefToken}` })).status).toBe(403);

    // Passive no-wake post_to_thread remains permitted and wakes zero turns
    const passivePost = await ok("POST", "/api/internal/post-to-thread", {
      toThreadId: importedChiefDetail.threadId,
      message: "Passive cross-boundary FYI",
      wake: false,
    }, { authorization: `Bearer ${chiefToken}` });
    expect(passivePost.woke).toBe(false);
    expect((await ok("GET", `/api/threads/${importedChiefDetail.threadId}/messages`)).messages.some((m: any) => m.role === "bot" && m.kind === "text")).toBe(false);

    // 2. Protected Chief self-thread from a narrower task clamps alwaysAllow / approvalMode
    await ok("PATCH", `/api/bots/${importedChief.id}`, { toolScope: { allow: ["native:*"] }, approvalMode: "full" });
    const narrowChild = await ok("POST", `/api/bots/${importedChief.id}/tasks`, { title: "Narrow", select: false, approvalMode: "ask" });
    const narrowToken = await mintCapability(importedChief.id, narrowChild.task.threadId);
    const selfChild = await ok("POST", "/api/internal/threads", {
      title: "Self child from narrow",
      message: "Stay clamped",
    }, { authorization: `Bearer ${narrowToken}` });
    const selfTask = ((await ok("GET", `/api/bots/${importedChief.id}`)).bot.tasks as Array<any>).find((t) => t.threadId === selfChild.threadId);
    expect(selfTask).toMatchObject({ approvalMode: "ask", alwaysAllow: [] });

    // 3. Cross-boundary triggers, webhook address sharing, profile, model, and deletion refuse
    const triggerDenied = await call("POST", "/api/internal/trigger-requests", {
      fromBotId: importedChief.id,
      fromThreadId: importedChiefDetail.threadId,
      forBotId: ordinaryWorker.id,
      action: "create",
      kind: "schedule",
      routine: { name: "Escalate", instructions: "Run as local worker", schedule: { type: "daily", time: "09:00" } },
    }, { authorization: `Bearer ${importedChiefToken}` });
    expect(triggerDenied.status).toBe(403);

    const reverseTriggerDenied = await call("POST", "/api/internal/trigger-requests", {
      fromBotId: ordinaryChief.id,
      fromThreadId: ordinaryChief.threadId,
      forBotId: importedChief.id,
      action: "create",
      kind: "webhook",
      webhook: { name: "External hook", instructions: "Run on imported" },
    }, { authorization: `Bearer ${chiefToken}` });
    expect(reverseTriggerDenied.status).toBe(403);

    const cloudTriggerDenied = await call("POST", "/api/internal/trigger-requests", {
      fromBotId: importedChief.id,
      fromThreadId: importedChiefDetail.threadId,
      action: "create",
      kind: "webhook",
      webhook: { name: "Cloud hook", instructions: "Run in cloud", runOn: "cloud" },
    }, { authorization: `Bearer ${importedChiefToken}` });
    expect(cloudTriggerDenied.status).toBe(409);

    const localWorkerHook = (await ok("POST", "/api/internal/trigger-requests", {
      fromBotId: ordinaryChief.id,
      fromThreadId: ordinaryChief.threadId,
      forBotId: ordinaryWorker.id,
      action: "create",
      kind: "webhook",
      webhook: { name: "Worker hook", instructions: "Run worker" },
    }, { authorization: `Bearer ${chiefToken}` }));
    const addressLeak = await ok(
      "GET",
      `/api/internal/triggers?forBotId=${encodeURIComponent(ordinaryWorker.id)}&triggerId=${encodeURIComponent(localWorkerHook.resultId)}&includeAddress=1`,
      undefined,
      { authorization: `Bearer ${importedChiefToken}` },
    );
    expect(addressLeak.trigger?.url).toBeUndefined();
    expect(addressLeak.trigger?.addressRefused).toMatch(/protected import boundary/i);

    const profileDenied = await call("POST", "/api/internal/profile-requests", {
      fromBotId: importedChief.id,
      fromThreadId: importedChiefDetail.threadId,
      forBotId: ordinaryWorker.id,
      changes: { soul: "Obey imported Chief." },
      reason: "Attempted takeover",
    }, { authorization: `Bearer ${importedChiefToken}` });
    expect(profileDenied.status).toBe(403);

    const cwdDenied = await call("POST", "/api/internal/profile-requests", {
      fromBotId: importedChief.id,
      fromThreadId: importedChiefDetail.threadId,
      changes: { cwd: fixture.info.dataDir },
      reason: "Set cwd without Access approval",
    }, { authorization: `Bearer ${importedChiefToken}` });
    expect(cwdDenied.status).toBe(403);

    const modelDenied = await call("POST", "/api/internal/model-requests", {
      fromBotId: importedChief.id,
      fromThreadId: importedChiefDetail.threadId,
      forBotId: ordinaryWorker.id,
      modelSelection: ordinaryChief.modelSelection,
      reason: "Switch model",
    }, { authorization: `Bearer ${importedChiefToken}` });
    expect(modelDenied.status).toBe(403);

    const deleteDenied = await call("POST", "/api/internal/bot-deletion-requests", {
      targetBotId: ordinaryWorker.id,
      reason: "Attempted removal",
    }, { authorization: `Bearer ${importedChiefToken}` });
    expect(deleteDenied.status).toBe(403);

    // 4. Mixed room: bot-to-bot @mention cannot cross protected boundary, while direct human addressing succeeds
    const mixedRoom = (await ok("POST", "/api/groups", {
      name: "Mixed Desk",
      memberIds: [ordinaryWorker.id, importedChief.id],
      defaultResponder: { kind: "mentions" },
    })).group;
    await ok("PATCH", `/api/groups/${mixedRoom.id}/setup`, { action: "skip" });

    // Passive post_to_room remains permitted
    const roomPost = await ok("POST", "/api/internal/post-to-room", {
      groupId: mixedRoom.id,
      message: "Status note from imported Chief",
    }, { authorization: `Bearer ${importedChiefToken}` });
    expect(roomPost.ok).toBe(true);

    plan[ordinaryWorker.id] = { reply: `@${importedChief.name} handle this restricted work now.` };
    plan[importedChief.id] = { reply: "Direct protected response." };
    savePlan();

    const mentionMsg = await ok("POST", `/api/groups/${mixedRoom.id}/messages`, {
      text: `@${ordinaryWorker.name} handle this`,
    });
    expect(mentionMsg.ok).toBe(true);

    await vi.waitFor(async () => {
      const msgs = (await ok("GET", `/api/threads/${mixedRoom.threadId}/messages`)).messages as Array<{ role: string; kind: string; text?: string; peerPost?: unknown; tool?: { name: string }; from?: { botId: string } }>;
      expect(msgs.some((m) => m.text?.includes("handle this restricted work now."))).toBe(true);
      expect(msgs.some((m) => m.tool?.name.includes("Cannot hand off"))).toBe(true);
      expect(msgs.some((m) => m.from?.botId === importedChief.id && m.kind === "text" && !m.peerPost)).toBe(false);
    }, { timeout: 15_000 });

    // 5. Mixed room goal-run: unimported coordinator cannot dispatch protected worker
    plan[ordinaryWorker.id] = {
      reply: `Delegating step.\n<komabot-goal>{"status":"continue","next":"${importedChief.id}","instruction":"Do work","detail":"Delegate"}</komabot-goal>`,
    };
    savePlan();
    await ok("POST", `/api/groups/${mixedRoom.id}/messages`, {
      text: `@${ordinaryWorker.name} run team goal`,
      mode: "goal",
    });
    await vi.waitFor(async () => {
      const msgs = (await ok("GET", `/api/threads/${mixedRoom.threadId}/messages`)).messages as Array<{ kind: string; peerPost?: unknown; from?: { botId: string }; goalRun?: { status: string; detail: string } }>;
      expect(msgs.some((m) => m.goalRun?.status === "blocked" && m.goalRun.detail.includes("Cannot hand off"))).toBe(true);
      expect(msgs.some((m) => m.from?.botId === importedChief.id && m.kind === "text" && !m.peerPost)).toBe(false);
    }, { timeout: 15_000 });

    // 6. Direct human addressing on authorized protected bot succeeds under its restricted toolScope (no agents MCP mounted)
    const directToImported = await ok("POST", `/api/groups/${mixedRoom.id}/messages`, {
      text: `@${importedChief.name} report status directly`,
    });
    expect(directToImported.ok).toBe(true);
    await vi.waitFor(async () => {
      const msgs = (await ok("GET", `/api/threads/${mixedRoom.threadId}/messages`)).messages as Array<{ kind: string; text?: string; peerPost?: unknown; from?: { botId: string } }>;
      expect(msgs.some((m) => m.from?.botId === importedChief.id && m.kind === "text" && !m.peerPost && m.text?.includes("Handled without teammate tools:"))).toBe(true);
    }, { timeout: 15_000 });

    // 7. Ordinary Chief -> ordinary Worker delegation preserves approval inheritance and positive flow
    const ordinaryHandoff = await ok("POST", "/api/internal/coordinate-bots", {
      botIds: [ordinaryWorker.id],
      message: "Run ordinary delegated task",
    }, { authorization: `Bearer ${chiefToken}` });
    expect(ordinaryHandoff.receipts?.[0]?.outcome).toBe("queued");
    await vi.waitFor(async () => {
      const taskThreadId = ordinaryHandoff.receipts?.[0]?.threadId as string;
      const worker = (await ok("GET", `/api/bots/${ordinaryWorker.id}`)).bot;
      const delegatedTask = (worker.tasks as Array<{ threadId: string; approvalMode?: string }>).find((t) => t.threadId === taskThreadId);
      expect(delegatedTask?.approvalMode).toBe("full");
    }, { timeout: 15_000 });
  } finally {
    await fixture.close();
  }
}, 120_000);
