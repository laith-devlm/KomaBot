import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runControlKomaBot } from "../scripts/control-komabot.ts";
import { handleToolCall, request } from "../scripts/mcp-server.ts";
import { readHandoffs } from "./testing/handoff-rows.ts";
import { hostTimeout } from "./testing/host-timeout.ts";
import { launchRestartableServer } from "./testing/restartable-server.ts";

it("boots, starts an interrupted routine once more, and reports it back to its source room", async () => {
  const fixture = await launchRestartableServer();
  const { url, dataDir, logPath } = fixture;
  try {
    const { bot } = await runControlKomaBot(["new-bot", "--name", "Recovery lead", "--url", url]) as any;
    const { channel } = await handleToolCall("create_channel", { name: "Recovery room", member_ids: [bot.id] },
      (path, options) => request(path, options, url)) as any;
    await fixture.stop();
    // Reproduce the persisted state of an interrupted process, not a second live writer.
    writeFileSync(join(dataDir, "routines.json"), JSON.stringify({ version: 1, routines: [], runs: [{
      id: "interrupted-room-run", routineId: "interrupted-routine", routineName: "Room report",
      botId: bot.id, target: "bot", runOn: "komabot", sourceThreadId: channel.activeTaskId,
      status: "running", prompt: "Report once", createdAt: Date.now(), scheduledFor: Date.now(),
    }] }));
    await fixture.start();
    const runs = async () => (await request("/api/routines", {}, url) as any).runs as any[];
    expect((await runs())[0]).toMatchObject({ status: "queued", retried: "restarted" });
    await expect.poll(async () => (await runs())[0]?.status, { timeout: hostTimeout(30_000) }).toBe("completed");
    expect(await runs()).toMatchObject([{ id: "interrupted-room-run", retried: "restarted" }]);
    const { messages } = await request(`/api/threads/${channel.activeTaskId}/messages`, {}, url) as any;
    expect(messages.filter((m: any) => m.routineRun?.runId === "interrupted-room-run"))
      .toMatchObject([{ routineRun: { status: "completed" } }]);
    const { groups } = await request("/api/bots", {}, url) as any;
    expect(groups.find((g: any) => g.id === channel.id).working).toBe(false);
    // Store catches subscriber exceptions, so a healthy server alone does not prove recovery broadcasts were safe.
    expect(readFileSync(logPath, "utf8")).not.toMatch(/ReferenceError|store: change listener threw/);
  } finally {
    await fixture.close();
  }
}, hostTimeout(60_000));

it("keeps a routine waiting through a restart, reruns its cut teammate once, and completes it", async () => {
  const fixture = await launchRestartableServer();
  const { url, dataDir } = fixture;
  try {
    const cli = (...args: string[]) => runControlKomaBot([...args, "--url", url]) as Promise<any>;
    const { bot: chief } = await cli("new-bot", "--name", "Clive", "--section", "Leadership");
    const { bot: mate } = await cli("new-bot", "--name", "Mira", "--section", "Engineering");
    await request(`/api/bots/${chief.id}`, { method: "PATCH", body: JSON.stringify({ chiefOfStaff: true, managedSections: ["Engineering"], acknowledgePeerScope: true }) }, url);
    await fixture.stop();
    const at = Date.now() - 60_000;
    writeFileSync(join(dataDir, "routines.json"), JSON.stringify({ version: 1, routines: [], runs: [{
      id: "cut-run", routineId: "cut-routine", routineName: "Weekly export", botId: chief.id, target: "bot", runOn: "komabot",
      threadId: chief.activeTaskId, status: "running", prompt: "Have Engineering build the export", createdAt: at, scheduledFor: at, startedAt: at,
    }] }));
    const node = { result: "", executions: 0, kind: "work", restarts: 0, rootId: "cut-root" };
    writeFileSync(join(dataDir, "room-handoffs.json"), JSON.stringify([
      { ...node, id: "cut-root", key: "root", botId: chief.id, threadId: chief.activeTaskId, text: "Have Engineering build the export", createdAt: at, status: "source", reported: true, executions: 1 },
      { ...node, id: "cut-work", parentId: "cut-root", key: "build", botId: mate.id, threadId: mate.activeTaskId, text: "Build the export", createdAt: at + 1, startedAt: at + 2, status: "running", reported: false },
    ]));
    await fixture.start();
    const run = async () => ((await request("/api/routines", {}, url) as any).runs as any[]).find((r) => r.id === "cut-run");
    const nodes = () => readHandoffs(dataDir);
    expect(existsSync(join(dataDir, "room-handoffs.json.migrated"))).toBe(true);
    expect(await run()).toMatchObject({ status: "waiting" });
    expect((await run()).error).toBeUndefined();
    await expect.poll(() => nodes().find((n: any) => n.id === "cut-work")?.status, { timeout: hostTimeout(20_000) }).toBe("completed");
    expect(nodes().find((n: any) => n.id === "cut-work")).toMatchObject({ restarts: 1, executions: 1, result: expect.stringContaining("hello from fake claude") });
    const mates = (await request(`/api/threads/${mate.activeTaskId}/messages`, {}, url) as any).messages as any[];
    expect(mates.filter((m) => m.tool?.name === "Resuming after a restart")).toHaveLength(1);
    await expect.poll(async () => (await run())?.status, { timeout: hostTimeout(30_000) }).toBe("completed");
    expect((await run()).output).toContain("hello from fake claude");
    await expect.poll(() => nodes().find((n: any) => n.id === "cut-root")?.status, { timeout: hostTimeout(15_000) }).toBe("completed");
    const chiefs = (await request(`/api/threads/${chief.activeTaskId}/messages`, {}, url) as any).messages as any[];
    expect(chiefs.some((m) => m.tool?.name === "Mira was cut off by a restart; resuming")).toBe(true);
    expect(chiefs.some((m) => m.tool?.name === "Mira replied")).toBe(true);
    expect(chiefs.some((m) => String(m.tool?.name ?? "").startsWith("Resumed with Mira results after a restart"))).toBe(true);
    expect(nodes().map((n: any) => [n.id, n.status, n.executions])).toEqual([["cut-root", "completed", 2], ["cut-work", "completed", 1]]);
  } finally {
    await fixture.close();
  }
}, hostTimeout(45_000));
