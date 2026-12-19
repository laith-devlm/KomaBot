import { describe, expect, it, vi } from "vitest";
import type { IncomingMessage } from "node:http";

import type { AppConfig } from "../config.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { Actor } from "../host/run-owner.ts";
import type { Store } from "../store.ts";
import { createChannelRoutes } from "./channels.ts";

const lead = { id: "lead", name: "Lead", hidden: false };
const pika = { id: "pika", name: "Pika", hidden: false };
const scout = { id: "scout", name: "Scout", hidden: false };
const quillA = { id: "quill-a", name: "Quill", hidden: false };
const quillB = { id: "quill-b", name: "Quill", hidden: false };
const bots = new Map([lead, pika, scout, quillA, quillB].map((bot) => [bot.id, bot]));

const group = {
  id: "room",
  name: "Launch",
  threadId: "room-thread",
  memberIds: ["lead", "pika", "scout", "quill-a", "quill-b"],
  defaultResponder: { kind: "member" as const, botId: "lead" },
  dm: false,
  holds: {},
};

const SEND = "send-id-order06-0001";

function harness(options?: { stopRefusal?: string; messages?: unknown[] }) {
  const holds: unknown[][] = [];
  const starts: unknown[][] = [];
  const stops: unknown[] = [];
  const cancels: string[] = [];
  const sent: Array<{ status: number; body: unknown }> = [];
  const store = {
    group: (id: string) => (id === group.id ? group : undefined),
    bot: (id: string) => bots.get(id),
    groupTaskByThread: (_groupId: string, threadId: string) => (threadId === group.threadId ? { threadId } : undefined),
    groupTasks: () => [{ threadId: group.threadId }],
    messagesFor: () => options?.messages ?? [],
  };
  const handler = createChannelRoutes({
    store: store as unknown as Store,
    cfg: { budgets: {} } as Pick<AppConfig, "budgets">,
    userName: () => "Ada",
    desktopManaged: true,
    routines: () => null,
    broadcast: () => {},
    notificationListed: () => () => true,
    actorKey: () => "person",
    threadStarters: { set: () => {} },
    phoneSecretSubmissions: { hasGroup: () => false, hasThread: () => false },
    sendSequencer: { run: async (_key, _fingerprint, work) => work() },
    roomMemberContexts: { request: () => false },
    skillReview: { dropThread: () => {} },
    groupSpeakers: new Map(),
    groupTurnOperations: new Map(),
    lastReply: { delete: () => true },
    cloudThreadRefusal: () => null,
    messageSender: () => undefined,
    usageTriggerFor: () => ({ kind: "user" as const }),
    publicGroupState: (record) => record as never,
    groupWithThread: (record) => record as never,
    updateChannel: () => group as never,
    groupIsWorking: () => false,
    groupThreadIsWorking: () => false,
    readCursor: () => ({}),
    pageSize: () => undefined,
    messagePage: () => ({ messages: [], activeLeafId: null }),
    resolveReplyTarget: () => undefined,
    runningTurnInstance: () => null,
    engineSteersImages: () => false,
    startGroupTurn: (...args) => {
      starts.push(args);
      return { id: "m1", at: 1, role: "user", kind: "text", text: args[1], roomRoute: args[6].roomRoute };
    },
    stopRoomParticipant: vi.fn(async (_auth, _group, target) => {
      stops.push(target);
      return { status: 200, body: { ok: true as const, outcome: "stopped" as const } };
    }),
    applyRoomHoldsFromMessage: (...args) => { holds.push(args); },
    cancelGroupTurnOperations: (_groupId, threadId) => { cancels.push(threadId); },
    drainQueuedChannelSends: () => {},
    clearTurnDigestState: () => {},
    closeOpenApprovals: () => {},
    revokeInternalCapabilitiesForThread: () => {},
    stagedSkillCleanupsForThread: () => [],
    rejectDeletedThreadSkillStages: () => {},
    ...(options?.stopRefusal
      ? {
          runOwners: {
            shared: () => false,
            stopRefusal: () => options.stopRefusal!,
            removeRefusal: () => null,
            joinRefusal: () => null,
            retryRefusal: () => null,
          },
          runActor: () => ({ admin: false }) as Actor,
        }
      : {}),
  });
  const auth = { kind: "session", session: { id: "s" }, via: "cookie", scopes: ["client"] } as unknown as RequestAuth;
  const call = async (path: string, body: unknown) => {
    sent.length = 0;
    await handler({
      req: { headers: { origin: "http://127.0.0.1:1" } } as IncomingMessage,
      res: {} as never,
      url: new URL(path, "http://127.0.0.1:1"),
      path,
      method: "POST",
      auth,
      json: ((_res: unknown, status: number, payload: unknown) => { sent.push({ status, body: payload }); }) as never,
      readBody: async () => body,
    });
    return sent[0];
  };
  return { call, holds, starts, stops, cancels };
}

describe("order 06 room admission", () => {
  it("refuses a room the server does not have and a task it does not own", async () => {
    const { call, starts } = harness();
    expect((await call("/api/groups/missing/messages", { text: "hello" })).status).toBe(404);
    const missed = await call("/api/groups/room/messages", { text: "hello", threadId: "other-task" });
    expect(missed.status).toBe(409);
    expect(starts).toEqual([]);
  });

  it("keeps the authored text and still applies a typed hold", async () => {
    const { call, holds, starts } = harness();
    const text = "@Pika check the gate";
    const sent = await call("/api/groups/room/messages", { text });
    expect(sent.status).toBe(202);
    expect(starts[0]?.[1]).toBe(text);
    expect((starts[0]?.[6] as { roomRoute?: { kind: string; ids: string[] } } | undefined)?.roomRoute).toMatchObject({ kind: "explicit", ids: ["pika"] });
    expect(JSON.stringify(sent.body)).not.toContain("roomRoute");
    expect(holds[0]?.[1]).toBe(text);
  });

  it("passes a quoted command through unchanged", async () => {
    const { call, holds } = harness();
    const text = "> stop @Scout\nwhat did they mean?";
    await call("/api/groups/room/messages", { text });
    expect(holds[0]?.[1]).toBe(text);
  });

  it("returns 409 when a retry names the other duplicate and does not start again", async () => {
    const stored = {
      id: "old", role: "user", kind: "text", text: "@Quill please look", sendId: SEND, channelMode: "chat",
      roomRoute: {
        version: 1, kind: "explicit", ids: ["quill-a"], partialIds: [], unavailableIds: [], pointedIds: [],
        policyKind: "member", policyBotId: "lead",
      },
    };
    const { call, starts, holds } = harness({ messages: [stored] });
    await expect(call("/api/groups/room/messages", { text: "@Quill please look", sendId: SEND, mentions: ["quill-b"] })).rejects.toMatchObject({ status: 409 });
    expect(starts).toEqual([]);
    expect(holds).toEqual([]);
  });

  it("matches accepted typed and picked retries after a rename", async () => {
    const text = "@OldPika please look";
    const { call, starts } = harness({ messages: [{
      id: "old", role: "user", kind: "text", text, sendId: SEND, channelMode: "chat",
      roomRoute: { version: 1, kind: "explicit", ids: ["pika"], unavailableIds: [], pointedIds: [],
        receiptMembers: [{ id: "pika", name: "OldPika" }] },
    }] });
    for (const mentions of [undefined, ["pika"]]) {
      expect(await call("/api/groups/room/messages", { text, sendId: SEND, mentions })).toMatchObject({
        status: 202, body: { message: { id: "old" } },
      });
    }
    expect(starts).toEqual([]);
  });

  it("returns the legacy receipt and does not dispatch a second time", async () => {
    const stored = { id: "old", role: "user", kind: "text", text: "hello", sendId: SEND, channelMode: "chat" };
    const { call, starts } = harness({ messages: [stored] });
    const sent = await call("/api/groups/room/messages", { text: "hello", sendId: SEND });
    expect(sent.status).toBe(202);
    expect(starts).toEqual([]);
    expect(sent.body).toMatchObject({ ok: true, message: { id: "old" } });
  });

  it("rejects a partial participant body before any stop", async () => {
    const { call, stops, cancels } = harness();
    const sent = await call("/api/groups/room/interrupt", { operationId: "op-1" });
    expect(sent.status).toBe(400);
    expect(stops).toEqual([]);
    expect(cancels).toEqual([]);
  });

  it("keeps a legacy interrupt on the room-wide path", async () => {
    const { call, stops, cancels } = harness();
    const sent = await call("/api/groups/room/interrupt", { threadId: "room-thread" });
    expect(sent.status).toBe(200);
    expect(stops).toEqual([]);
    expect(cancels).toEqual(["room-thread"]);
  });

  it("refuses an exact stop the actor does not own", async () => {
    const { call, stops } = harness({ stopRefusal: "Only Ada or an admin can stop this." });
    const sent = await call("/api/groups/room/interrupt", {
      threadId: "room-thread", operationId: "op-1", botId: "pika", generation: "gen-1",
    });
    expect(sent.status).toBe(403);
    expect(stops).toEqual([]);
  });
});
