import { rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { VisibleSet } from "../bot-visibility.ts";
import { DATA_DIR } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import type { HandoffView } from "../coordinator.ts";
import { json, readBody } from "../harness/http.ts";
import type { RequestAuth } from "../request-auth.ts";
import { requiredScope, serviceAllowed } from "../request-auth.ts";
import type { Assignment } from "../runtime/types.ts";
import { Store } from "../store.ts";
import { createJobRoutes } from "./jobs.ts";
import { dispatchRoutes } from "./table.ts";

const sonnet: ModelSelection = { instanceId: "claude", model: "claude-sonnet-5" };
const servers: Server[] = [];
beforeEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});

interface Fixture {
  store: Store; rows: Assignment[]; reads: number; hidden: Set<string>; subscribers: () => number; failing?: boolean;
  session?: { live: boolean };
  nodes?: Map<string, Partial<HandoffView>>; stops?: string[]; refusal?: string; service?: boolean; unwired?: boolean;
  sourceWrite?: (threadId: string) => string | null;
  rootRefusal?: (handoff: { rootId: string; rootThreadId: string }) => string | null;
}

async function serve(f: Fixture, recheckMs = 60_000): Promise<string> {
  let listeners = 0;
  const onChange = f.store.onChange.bind(f.store);
  const store = Object.assign(Object.create(f.store) as Store, {
    onChange: (listener: Parameters<Store["onChange"]>[0]) => {
      listeners += 1;
      const off = onChange(listener);
      return () => { listeners -= 1; return off(); };
    },
  });
  f.subscribers = () => listeners;
  const routes = [createJobRoutes({
    store,
    coordinator: { job: () => {
      f.reads += 1;
      if (f.failing) throw new Error("runtime.db is not readable");
      return { scopes: f.rows.filter((row) => !row.parentId).map((row) => row.id), rows: f.rows };
    },
    node: (id: string) => f.nodes?.get(id) as HandoffView | undefined,
    stopHandoff: (id: string) => {
      const node = f.nodes?.get(id);
      if (!node?.parentId) return undefined;
      if (node.status === "completed" || node.status === "cancelled" || node.status === "failed") return "ended";
      f.stops?.push(id);
      node.status = "cancelled";
      return "stopped";
    } },
    ...(f.sourceWrite ? { sourceWriteRefusal: (_auth: RequestAuth, threadId: string) => f.sourceWrite!(threadId) } : {}),
    ...(f.unwired ? {} : { stopRefusal: (_auth: RequestAuth, _threadId: string, handoff: { rootId: string; rootThreadId: string }) => f.rootRefusal?.(handoff) ?? f.refusal ?? null }),
    groupThreadIsWorking: () => false,
    viewerFor: () => ({ kind: "all" }),
    visibleTo: () => ({ thread: (threadId: string) => !f.hidden.has(threadId) }) as VisibleSet,
    sessions: { isLive: (id: string) => id === "phone" && f.session?.live === true },
    now: () => 5_000,
    recheckMs,
  })];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      const auth: RequestAuth = f.service
        ? { kind: "loopback", scopes: ["client"], trust: "service" }
        : f.session
        ? { kind: "session", session: { id: "phone" }, via: "bearer", scopes: ["client"] } as unknown as RequestAuth
        : { kind: "loopback", scopes: ["admin", "client"] };
      const handled = await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody });
      if (!handled) json(res, 404, { from: "inline routes" });
    } catch (error) {
      json(res, 500, { error: String(error) });
    }
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function fixture(): Fixture & { botId: string; threadId: string; root: (patch?: Partial<Assignment>) => Assignment } {
  const store = new Store(() => sonnet);
  const bot = store.createBot({ name: "Room Lead" });
  const root = (patch: Partial<Assignment> = {}): Assignment => ({
    id: "root", rootId: "root", depth: 0, origin: { kind: "person", source: "chat" },
    requester: { kind: "person", threadId: bot.threadId, botId: bot.id },
    assignee: { botId: bot.id, destination: { kind: "standing_thread", threadId: bot.threadId } },
    mode: "work", reply: "resume", brief: "Rehearse", status: "running", level: "full", levelSource: "own",
    executions: 1, restarts: 0, createdAt: 1_000, lastActivityAt: 1_000, result: "", rework: false, version: 1, ...patch,
  });
  return { store, rows: [], reads: 0, hidden: new Set(), subscribers: () => 0, botId: bot.id, threadId: bot.threadId, root };
}

const get = async (base: string, path: string) => {
  const response = await fetch(`${base}${path}`);
  return { status: response.status, body: await response.json() as any };
};

describe("GET /api/threads/:id/job", () => {
  it("is a client read, like the transcript", () => {
    expect(requiredScope("GET", "/api/threads/thread-1/job")).toBe("client");
  });

  it("projects only visible exchanges handed out from this thread", async () => {
    const f = fixture();
    const child = (id: string, parentId: string, threadId: string): Assignment => f.root({
      id, parentId, depth: 1,
      assignee: { botId: id, destination: { kind: "standing_thread", threadId } },
    });
    f.rows = [f.root(), child("mine", "root", "helper"), child("other", "foreign", "elsewhere")];
    f.nodes = new Map([
      ["root", { id: "root", threadId: f.threadId }],
      ["mine", { id: "mine", rootId: "root", parentId: "root", threadId: "helper" }],
      ["foreign", { id: "foreign", threadId: "unrelated" }],
      ["other", { id: "other", rootId: "foreign", parentId: "foreign", threadId: "elsewhere" }],
    ]);
    const base = await serve(f);
    const path = "/api/threads/" + f.threadId + "/job?projection=exchanges";
    expect((await get(base, path)).body.nodes.map((node: { id: string }) => node.id)).toEqual(["root", "mine"]);
    expect((await get(base, path)).body.nodes[1].canStop).toBe(true);
    f.hidden.add("helper");
    expect((await get(base, path)).body.nodes.map((node: { id: string }) => node.id)).toEqual(["root"]);
  });

  it("answers with the conversation's job now, and refuses what it cannot read", async () => {
    const f = fixture();
    f.rows = [f.root({ status: "completed" })];
    const base = await serve(f);
    const { status, body } = await get(base, `/api/threads/${f.threadId}/job?since=0`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ threadId: f.threadId, scope: "job", since: 0, now: 5_000, state: "completed", roots: ["root"],
      conversation: { kind: "bot", busy: false, queued: 0 } });
    expect((await get(base, `/api/threads/${f.threadId}/job`)).body.since).toBe(5_000);
    expect((await get(base, "/api/threads/nobody/job")).status).toBe(404);
    f.hidden.add(f.threadId);
    expect((await get(base, `/api/threads/${f.threadId}/job`)).status).toBe(404);
    f.hidden.clear();
    expect((await get(base, `/api/threads/${f.threadId}/job?scope=all`)).status).toBe(400);
    expect((await get(base, `/api/threads/${f.threadId}/job?wait=999999`)).status).toBe(400);
    expect((await get(base, `/api/threads/${f.threadId}/job?since=-1`)).status).toBe(400);
  });

  it("holds a read until the job changes, waking on the store's change feed", async () => {
    const f = fixture();
    f.rows = [f.root()];
    f.store.setTaskActivity(f.botId, f.threadId, "working");
    const base = await serve(f);
    const first = (await get(base, `/api/threads/${f.threadId}/job?since=0`)).body;
    expect(first).toMatchObject({ state: "running", reason: "Room Lead is working" });
    const started = Date.now();
    const held = get(base, `/api/threads/${f.threadId}/job?since=0&wait=20000&version=${first.version}`);
    await expect.poll(() => f.subscribers()).toBe(1);
    f.rows = [f.root({ status: "completed", result: "Done", finishedAt: 4_000 })];
    f.store.setTaskActivity(f.botId, f.threadId, "idle");
    const answered = await held;
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(answered.body).toMatchObject({ state: "completed", reason: "Room Lead finished" });
    expect(answered.body.version).not.toBe(first.version);
    expect(f.subscribers()).toBe(0);
  });

  it("answers with the same job when its wait runs out, and looks again for changes the feed does not carry", async () => {
    const f = fixture();
    f.rows = [f.root({ status: "waiting" })];
    const base = await serve(f, 50);
    const first = (await get(base, `/api/threads/${f.threadId}/job?since=0`)).body;
    const timedOut = await get(base, `/api/threads/${f.threadId}/job?since=0&wait=300&version=${first.version}`);
    expect(timedOut.body.version).toBe(first.version);
    expect(f.subscribers()).toBe(0);
    // a runtime-only transition (no store change): the recheck finds it
    const held = get(base, `/api/threads/${f.threadId}/job?since=0&wait=20000&version=${first.version}`);
    await expect.poll(() => f.subscribers()).toBe(1);
    f.rows = [f.root({ status: "completed" })];
    expect((await held).body).toMatchObject({ state: "completed" });
  });

  it("answers a held read whose last look fails with that failure, instead of throwing from its timer and never answering", async () => {
    const f = fixture();
    f.rows = [f.root()];
    const base = await serve(f);
    const first = (await get(base, `/api/threads/${f.threadId}/job?since=0`)).body;
    const held = get(base, `/api/threads/${f.threadId}/job?since=0&wait=200&version=${first.version}`);
    await expect.poll(() => f.subscribers()).toBe(1);
    f.failing = true;
    expect(await held).toEqual({ status: 500, body: { error: "Error: runtime.db is not readable" } });
    expect(f.subscribers()).toBe(0);
  });

  it("asks again who is reading before a held read answers: signed out meanwhile is 401, no longer allowed to see it is 404", async () => {
    const f = fixture();
    f.rows = [f.root()];
    f.store.setTaskActivity(f.botId, f.threadId, "working");
    f.session = { live: true };
    const base = await serve(f);
    const first = (await get(base, `/api/threads/${f.threadId}/job?since=0`)).body;
    expect(first).toMatchObject({ state: "running" });
    const signedOut = get(base, `/api/threads/${f.threadId}/job?since=0&wait=20000&version=${first.version}`);
    await expect.poll(() => f.subscribers()).toBe(1);
    f.session.live = false;
    f.rows = [f.root({ status: "completed" })];
    f.store.setTaskActivity(f.botId, f.threadId, "idle");
    expect(await signedOut).toEqual({ status: 401, body: { error: "unauthorized: this session has expired or was revoked" } });

    f.session.live = true;
    f.rows = [f.root()];
    f.store.setTaskActivity(f.botId, f.threadId, "working");
    const again = (await get(base, `/api/threads/${f.threadId}/job?since=0`)).body;
    const hidden = get(base, `/api/threads/${f.threadId}/job?since=0&wait=20000&version=${again.version}`);
    await expect.poll(() => f.subscribers()).toBe(1);
    f.hidden.add(f.threadId);
    f.rows = [f.root({ status: "completed" })];
    f.store.setTaskActivity(f.botId, f.threadId, "idle");
    expect(await hidden).toEqual({ status: 404, body: { error: "no such conversation" } });
  });

  it("lets go of a held read whose client went away", async () => {
    const f = fixture();
    f.rows = [f.root()];
    const base = await serve(f);
    const first = (await get(base, `/api/threads/${f.threadId}/job?since=0`)).body;
    const controller = new AbortController();
    const held = fetch(`${base}/api/threads/${f.threadId}/job?since=0&wait=20000&version=${first.version}`, { signal: controller.signal });
    await expect.poll(() => f.subscribers()).toBe(1);
    controller.abort();
    await expect(held).rejects.toThrow();
    await expect.poll(() => f.subscribers()).toBe(0);
  });

  it("keeps a stopped hand-off's result and a sibling's result and question on the job the desktop already reads", async () => {
    const f = fixture();
    const helper = { botId: "helper", destination: { kind: "work_thread" as const, threadId: "helper-work" } };
    f.rows = [
      f.root(),
      f.root({ id: "as-help", parentId: "root", status: "cancelled", outcome: "stopped", result: "Stopped by user", assignee: helper }),
      f.root({ id: "as-sib", parentId: "root", status: "completed", outcome: "done", result: "web.example.test", assignee: helper }),
      f.root({ id: "as-ask", parentId: "root", status: "needs_input", question: "Which host?", result: "asked", assignee: { botId: "scout", destination: { kind: "work_thread", threadId: "scout-work" } } }),
    ];
    const base = await serve(f);
    const { status, body } = await get(base, `/api/threads/${f.threadId}/job?since=0`);
    expect(status).toBe(200);
    const byId = new Map((body.nodes as Array<{ id: string; status: string; result?: string; question?: string }>).map((node) => [node.id, node]));
    expect(byId.get("as-help")).toMatchObject({ status: "cancelled", result: "Stopped by user" });
    expect(byId.get("as-sib")).toMatchObject({ status: "completed", result: "web.example.test" });
    expect(byId.get("as-ask")).toMatchObject({ status: "needs_input", question: "Which host?", result: "asked" });
    expect(body.counts).toMatchObject({ cancelled: 1, completed: 1, needsInput: 1 });
  });

  it("leaves the brief and the requester off an ordinary read, and discloses them only for a visible desktop room source", async () => {
    const f = fixture();
    const secret = "sk-ant-api03-jobview-fixture-secret-0123456789abcdef";
    f.rows = [
      f.root({
        origin: { kind: "person", source: "chat", ref: f.threadId, quote: "PRIVATE-QUOTE-91" },
        brief: `Rehearse ${secret}`,
      }),
      f.root({
        id: "as-help", parentId: "root", status: "running", brief: "SECRET-BRIEF-91",
        origin: { kind: "person", source: "chat", ref: "private-chat", quote: "PRIVATE-QUOTE-92" },
        requester: { kind: "bot_turn", botId: f.botId, threadId: "private-chat" },
        assignee: { botId: "helper", destination: { kind: "work_thread", threadId: "helper-work" } },
      }),
    ];
    f.hidden.add("private-chat");
    const base = await serve(f);
    const plain = await get(base, `/api/threads/${f.threadId}/job?since=0`);
    expect(plain.status).toBe(200);
    expect(JSON.stringify(plain.body)).not.toContain("PRIVATE-QUOTE");
    expect(JSON.stringify(plain.body)).not.toContain(secret);
    expect(JSON.stringify(plain.body)).not.toContain("SECRET-BRIEF-91");
    for (const node of plain.body.nodes as Array<Record<string, unknown>>) {
      expect(node).not.toHaveProperty("task");
      expect(node).not.toHaveProperty("context");
      expect(node).not.toHaveProperty("requesterKind");
      expect(node).not.toHaveProperty("requesterName");
      expect(node).not.toHaveProperty("requesterBotId");
    }
    expect((await get(base, `/api/threads/${f.threadId}/job?projection=mobile`)).status).toBe(400);
    const room = await get(base, `/api/threads/${f.threadId}/job?since=0&projection=desktop-room`);
    expect(room.status).toBe(200);
    const byId = new Map((room.body.nodes as Array<{ id: string; task?: string }>).map((node) => [node.id, node]));
    expect(byId.get("root")!.task).toContain("«redacted");
    expect(byId.get("root")!.task).not.toContain(secret);
    expect(byId.get("root")).toMatchObject({ requesterKind: "person" });
    expect(byId.get("root")).not.toHaveProperty("requesterName");
    expect(byId.get("root")).not.toHaveProperty("context");
    expect(byId.get("as-help")).not.toHaveProperty("task");
    expect(byId.get("as-help")).not.toHaveProperty("context");
    expect(byId.get("as-help")).not.toHaveProperty("requesterKind");
    expect(byId.get("as-help")).not.toHaveProperty("requesterName");
    expect(JSON.stringify(room.body)).not.toContain("PRIVATE-QUOTE");
    expect(JSON.stringify(room.body)).not.toContain("SECRET-BRIEF-91");
  });
});

const MISSING = { error: "no such hand-off in this conversation" };

describe("POST /api/threads/:id/job/:assignmentId/stop", () => {
  /** The person's turn in their chat handed work to a helper, which handed some on. */
  const handedOut = () => {
    const f = fixture();
    f.stops = [];
    f.nodes = new Map<string, Partial<HandoffView>>([
      ["root", { id: "root", rootId: "root", threadId: f.threadId, botId: f.botId, status: "source" }],
      ["as-help", { id: "as-help", rootId: "root", parentId: "root", threadId: "helper-work", botId: "helper", status: "running" }],
      ["as-deep", { id: "as-deep", rootId: "root", parentId: "as-help", threadId: "scout-work", botId: "scout", status: "queued" }],
      ["as-room", { id: "as-room", rootId: "root", parentId: "root", threadId: "room-1", groupId: "g1", botId: "helper", status: "running" }],
      ["other", { id: "other", rootId: "other", threadId: "elsewhere", botId: "helper", status: "source" }],
      ["as-other", { id: "as-other", rootId: "other", parentId: "other", threadId: "helper-work", botId: "helper", status: "running" }],
    ]);
    return f;
  };
  const post = async (base: string, path: string) => {
    const response = await fetch(`${base}${path}`, { method: "POST" });
    return { status: response.status, body: await response.json() as any };
  };

  it("is a client action, like stopping the conversation, and not a service route", () => {
    expect(requiredScope("POST", "/api/threads/thread-1/job/as-1/stop")).toBe("client");
    expect(serviceAllowed("POST", "/api/threads/thread-1/job/as-1/stop")).toBe(false);
    expect(serviceAllowed("GET", "/api/threads/thread-1/job/as-1/stop")).toBe(false);
  });

  it("stops a hand-off this conversation made, a deeper one included, and says when it had already ended", async () => {
    const f = handedOut();
    const base = await serve(f);
    expect(await post(base, `/api/threads/${f.threadId}/job/as-deep/stop`)).toEqual({ status: 200, body: { ok: true, outcome: "stopped" } });
    expect(await post(base, `/api/threads/${f.threadId}/job/as-help/stop`)).toEqual({ status: 200, body: { ok: true, outcome: "stopped" } });
    expect(f.stops).toEqual(["as-deep", "as-help"]);
    expect(await post(base, `/api/threads/${f.threadId}/job/as-help/stop`)).toEqual({ status: 200, body: { ok: true, outcome: "already-ended" } });
    expect(f.stops).toEqual(["as-deep", "as-help"]);
  });

  it("finds nothing to stop outside this conversation's hand-offs, and every miss looks the same", async () => {
    const f = handedOut();
    const base = await serve(f);
    const misses = [];
    for (const id of ["root", "as-room", "as-other", "missing"]) misses.push(await post(base, `/api/threads/${f.threadId}/job/${id}/stop`));
    misses.push(await post(base, "/api/threads/elsewhere/job/as-help/stop"));
    f.hidden.add("helper-work");
    misses.push(await post(base, `/api/threads/${f.threadId}/job/as-help/stop`));
    f.hidden.clear();
    f.hidden.add(f.threadId);
    misses.push(await post(base, `/api/threads/${f.threadId}/job/as-help/stop`));
    f.hidden.clear();
    f.service = true;
    const shared = await serve(f);
    misses.push(await post(shared, `/api/threads/${f.threadId}/job/as-help/stop`));
    for (const miss of misses) expect(miss).toEqual({ status: 404, body: MISSING });
    expect(f.stops).toEqual([]);
  });

  it("refuses a reader who may not stop this conversation's work, with the code the client knows", async () => {
    const f = handedOut();
    f.refusal = "Only Ana can stop this request.";
    const base = await serve(f);
    expect(await post(base, `/api/threads/${f.threadId}/job/as-help/stop`)).toEqual({ status: 403, body: { error: "Only Ana can stop this request.", code: "stop_not_yours" } });
    expect(f.stops).toEqual([]);
  });

  it("lets a client session stop when its rule allows, and refuses a stop when no rule is wired", async () => {
    const paired = handedOut();
    paired.session = { live: true };
    const phone = await serve(paired);
    expect(await post(phone, `/api/threads/${paired.threadId}/job/as-help/stop`)).toEqual({ status: 200, body: { ok: true, outcome: "stopped" } });
    expect(paired.stops).toEqual(["as-help"]);

    const closed = handedOut();
    closed.unwired = true;
    const base = await serve(closed);
    expect(await post(base, `/api/threads/${closed.threadId}/job/as-help/stop`)).toEqual({ status: 403, body: { error: "This stop is not available.", code: "stop_not_yours" } });
    expect(closed.stops).toEqual([]);
    closed.service = true;
    const shared = await serve(closed);
    expect(await post(shared, `/api/threads/${closed.threadId}/job/as-help/stop`)).toEqual({ status: 404, body: MISSING });
    expect(closed.stops).toEqual([]);
  });

  it("requires write permission on the source conversation and on the root's when that is another conversation", async () => {
    const guest = "On this Cloud you can only write in conversations you started. Start a new conversation with this bot.";
    const source = handedOut();
    source.sourceWrite = (threadId) => threadId === source.threadId ? guest : null;
    const sourceBase = await serve(source);
    expect(await post(sourceBase, `/api/threads/${source.threadId}/job/as-help/stop`)).toEqual({ status: 403, body: { error: guest, code: "stop_not_yours" } });
    expect(source.stops).toEqual([]);

    const descendant = handedOut();
    descendant.nodes!.set("room-root", { id: "room-root", rootId: "room-root", threadId: "room-1", groupId: "g1", status: "source" });
    descendant.nodes!.set("from-room", { id: "from-room", rootId: "room-root", parentId: "private-turn", threadId: "helper-work", botId: "helper", status: "running" });
    descendant.nodes!.set("private-turn", { id: "private-turn", rootId: "room-root", parentId: "room-root", threadId: descendant.threadId, botId: descendant.botId, status: "waiting" });
    descendant.sourceWrite = (threadId) => threadId === "room-1" ? guest : null;
    const descendantBase = await serve(descendant);
    expect(await post(descendantBase, `/api/threads/${descendant.threadId}/job/from-room/stop`)).toEqual({ status: 403, body: { error: guest, code: "stop_not_yours" } });
    descendant.hidden.add("room-1");
    expect(await post(descendantBase, `/api/threads/${descendant.threadId}/job/from-room/stop`)).toEqual({ status: 404, body: MISSING });
    expect(descendant.stops).toEqual([]);
  });

  it("stops by the hand-off's root, so the current turn's owner cannot stop another root", async () => {
    const f = handedOut();
    f.nodes!.set("older", { id: "older", rootId: "older", threadId: f.threadId, botId: f.botId, status: "source" });
    f.nodes!.set("older-help", { id: "older-help", rootId: "older", parentId: "older", threadId: "helper-work", botId: "helper", status: "running" });
    f.rootRefusal = (handoff) => handoff.rootId === "older" ? "Only Priya or an admin can stop this." : null;
    const base = await serve(f);
    expect(await post(base, `/api/threads/${f.threadId}/job/older-help/stop`)).toEqual({ status: 403, body: { error: "Only Priya or an admin can stop this.", code: "stop_not_yours" } });
    expect(await post(base, `/api/threads/${f.threadId}/job/as-help/stop`)).toEqual({ status: 200, body: { ok: true, outcome: "stopped" } });
    expect(f.stops).toEqual(["as-help"]);
  });

  it("refuses a hand-off whose root is no longer on record", async () => {
    const f = handedOut();
    f.nodes!.get("as-help")!.rootId = "gone";
    const base = await serve(f);
    expect(await post(base, `/api/threads/${f.threadId}/job/as-help/stop`)).toEqual({ status: 403, body: { error: "This stop is not available.", code: "stop_not_yours" } });
    expect(f.stops).toEqual([]);
  });

  it("leaves other methods and paths to the routes after it", async () => {
    const f = handedOut();
    const base = await serve(f);
    expect(await get(base, `/api/threads/${f.threadId}/job/as-help/stop`)).toEqual({ status: 404, body: { from: "inline routes" } });
    expect(await post(base, `/api/threads/${f.threadId}/stop`)).toEqual({ status: 404, body: { from: "inline routes" } });
  });
});
