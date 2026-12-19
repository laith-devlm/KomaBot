// Two jobs one bot is doing for a room stay two rows on that room's thread.
// The room's own turn is not a hand-off the stop route accepts. A later thread
// of the room does not inherit the first thread's jobs, and a result still
// leaves the thread unread.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlKomaBot } from "../scripts/control-komabot.ts";
import { handleToolCall, request } from "../scripts/mcp-server.ts";
import { readHandoffs } from "./testing/handoff-rows.ts";
import type { Assignment } from "./runtime/types.ts";

function readAssignments(dataDir: string): Assignment[] {
  const db = new DatabaseSync(join(dataDir, "runtime.db"), { readOnly: true });
  try {
    const rows = db.prepare("SELECT json FROM assignments").all() as Array<{ json: string }>;
    return rows.map((row) => JSON.parse(row.json) as Assignment);
  } finally {
    db.close();
  }
}

it("shows two jobs one bot is doing, keeps them off the next thread, and leaves the room's own turn unstoppable", async () => {
  const session = await launchVerificationServer(process.env, undefined, undefined, undefined, undefined, { scripted: true });
  const env = { KOMABOT_URL: session.info.url };
  const cli = (...args: string[]) => runControlKomaBot(args, { env }) as Promise<any>;
  const api = (path: string, body?: unknown, method = "POST") => request(path, body === undefined ? {} : { method, headers: { Origin: session.info.url }, body: JSON.stringify(body) }, session.info.url) as Promise<any>;
  const post = (path: string) => request(path, { method: "POST", headers: { Origin: session.info.url }, body: "{}" }, session.info.url)
    .then((body: any) => ({ status: 200, body }), (error: { status?: number }) => ({ status: error.status }));
  const tool = (name: string, args: Record<string, unknown>) => handleToolCall(name, args, (path, options) => request(path, options, session.info.url)) as Promise<any>;
  let roomId = "";
  let roomThread = "";
  const unreadOf = () => {
    const saved = JSON.parse(readFileSync(join(session.info.dataDir, "groups.json"), "utf8")) as Array<{ id: string; unread?: boolean; tasks?: Array<{ threadId: string; unread?: boolean }> }>;
    const group = saved.find((candidate) => candidate.id === roomId);
    const task = group?.tasks?.find((item) => item.threadId === roomThread);
    return { group: group?.unread === true, task: task?.unread === true };
  };
  try {
    expect((await api("/api/config", { features: { parallelRoomJobs: true } }, "PATCH")).features.parallelRoomJobs).toBe(true);
    const lead = (await cli("new-bot", "--name", "Lead", "--section", "A")).bot;
    const research = (await cli("new-bot", "--name", "Research", "--section", "A")).bot;
    const room = (await tool("create_channel", { name: "Studio", member_ids: [lead.id, research.id] })).channel as { id: string; activeTaskId: string };
    roomId = room.id;
    roomThread = room.activeTaskId;
    const planPath = join(session.info.dataDir, "room-plan.json");
    const gate = join(session.info.dataDir, "research.gate");
    writeFileSync(planPath, JSON.stringify({
      [lead.id]: {
        steps: [
          { arguments: { bot_ids: [research.id], message: "Look up the mail host" } },
          { arguments: { bot_ids: [research.id], message: "Look up the web host" } },
        ],
        reply: "Assigned both",
        resumeReply: "Both hosts reviewed",
      },
      [research.id]: { script: [
        { key: "mail", match: ["Look up the mail host"], gateFile: gate, reply: "Mail lives at mail.example" },
        { key: "web", match: ["Look up the web host"], gateFile: gate, reply: "Web lives at web.example" },
      ] },
    }));
    await api(`/api/groups/${roomId}/messages`, { text: "@Lead Where does the mail live?", threadId: roomThread });
    await expect.poll(() => {
      const jobs = readHandoffs(session.info.dataDir).filter((node) => node.parentId && node.botId === research.id);
      return {
        texts: jobs.map((node) => node.text).sort(),
        statuses: jobs.map((node) => node.status).sort(),
        ids: new Set(jobs.map((node) => node.id)).size,
      };
    }, { timeout: 30_000 }).toEqual({
      texts: ["Look up the mail host", "Look up the web host"],
      statuses: ["queued", "running"],
      ids: 2,
    });

    const ordinary = await api(`/api/threads/${roomThread}/job`, undefined, "GET");
    const ordinaryResearch = (ordinary.nodes as Array<{ parentId?: string; botName: string; status: string }>)
      .filter((node) => node.parentId && node.botName === "Research");
    expect(ordinaryResearch.map((node) => node.status).sort()).toEqual(["queued", "running"]);
    for (const node of ordinary.nodes as Array<Record<string, unknown>>) {
      expect(node).not.toHaveProperty("task");
      expect(node).not.toHaveProperty("context");
      expect(node).not.toHaveProperty("requesterKind");
      expect(node).not.toHaveProperty("requesterName");
      expect(node).not.toHaveProperty("requesterBotId");
    }

    const job = await api(`/api/threads/${roomThread}/job?projection=desktop-room`, undefined, "GET");
    const researchJobs = (job.nodes as Array<{ id: string; parentId?: string; botId: string; botName: string; status: string; task?: string; requesterKind?: string; requesterName?: string; context?: string; threadId: string }>)
      .filter((node) => node.parentId && node.botName === "Research");
    expect(researchJobs.map((node) => node.status).sort()).toEqual(["queued", "running"]);
    expect(researchJobs.map((node) => node.task).sort()).toEqual(["Look up the mail host", "Look up the web host"]);
    expect(new Set(researchJobs.map((node) => node.id)).size).toBe(2);
    expect(new Set(researchJobs.map((node) => node.botId)).size).toBe(1);
    expect(researchJobs.every((node) => node.requesterKind === "bot_turn" && node.requesterName === "Lead")).toBe(true);
    expect(researchJobs.every((node) => !node.task?.includes("Where does the mail live"))).toBe(true);
    const root = (job.nodes as Array<{ id: string; parentId?: string; threadId: string; requesterKind?: string; requesterName?: string; context?: string }>).find((node) => !node.parentId && node.threadId === roomThread);
    expect(root).toMatchObject({ requesterKind: "person" });
    expect(root).not.toHaveProperty("requesterName");
    expect(root).not.toHaveProperty("context");
    expect((job.nodes as Array<Record<string, unknown>>).every((node) => !Object.hasOwn(node, "context"))).toBe(true);
    const quoted = readAssignments(session.info.dataDir).filter((row) => row.origin.quote?.includes("Where does the mail live"));
    expect(quoted.length).toBeGreaterThan(0);
    for (const row of quoted) {
      const shown = (job.nodes as Array<Record<string, unknown>>).find((node) => node.id === row.id);
      if (!shown) continue;
      expect(shown).not.toHaveProperty("context");
    }

    const openBefore = readHandoffs(session.info.dataDir).filter((node) => node.parentId).map((node) => [node.id, node.status]);
    expect(await post(`/api/threads/${roomThread}/job/${root!.id}/stop`)).toEqual({ status: 404 });
    expect(readHandoffs(session.info.dataDir).filter((node) => node.parentId).map((node) => [node.id, node.status])).toEqual(openBefore);

    const created = await api(`/api/groups/${roomId}/tasks`, { title: "Other work" });
    const otherThread = created.task.threadId as string;
    expect(otherThread).not.toBe(roomThread);
    const other = await api(`/api/threads/${otherThread}/job`, undefined, "GET");
    const firstIds = new Set((job.nodes as Array<{ id: string }>).map((node) => node.id));
    expect((other.nodes as Array<{ id: string }>).some((node) => firstIds.has(node.id))).toBe(false);

    writeFileSync(gate, "release");
    await expect.poll(() => {
      const unread = unreadOf();
      return unread.group || unread.task;
    }, { timeout: 20_000 }).toBe(true);
    const marked = unreadOf();
    await api(`/api/threads/${roomThread}/job?since=${job.since}`, undefined, "GET");
    expect(unreadOf()).toEqual(marked);

    expect((await cli("wait", "--channel", roomId, "--task", roomThread, "--timeout", "45")).status).toBe("settled");
    const settled = await api(`/api/threads/${roomThread}/job?projection=desktop-room&since=${job.since}`, undefined, "GET");
    const done = (settled.nodes as Array<{ parentId?: string; botName: string; status: string; task?: string; result?: string }>)
      .filter((node) => node.parentId && node.botName === "Research");
    expect(done.map((node) => [node.task, node.status, node.result]).sort()).toEqual([
      ["Look up the mail host", "completed", "Mail lives at mail.example"],
      ["Look up the web host", "completed", "Web lives at web.example"],
    ]);
    const saved = unreadOf();
    expect(saved.group || saved.task).toBe(true);
  } finally {
    await session.close();
  }
}, 120_000);
