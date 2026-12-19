import type { HandoffView } from "../coordinator.ts";
import { recoverFinishedCollaborations } from "./coordinator-report.ts";
import { describe, expect, it } from "vitest";
import { commandReceipt, runDurableCommand } from "../commands.ts";
import { chatFollowups, closeMessageDb, prepared } from "../message-db.ts";
import { Store, type Message, type StoreChange } from "../store.ts";
import { deferSteerQueue, onSteeredQueueChange, queueSteeredMessage, queuedSteeredMessage, restoreSteeredMessages } from "../steer-queue.ts";
import { keepRecipientThread, recipientThreadRecovery } from "./recipient-thread.ts";
import { createAddressCommit } from "./address-commit.ts";

const selection = () => ({ instanceId: "fixture", model: "fixture-model" });

function admitWork(input: {
  store: Store; commit: ReturnType<typeof createAddressCommit>; source: { id: string; threadId: string };
  peer: { id: string; threadId: string }; requestId: string; operationId: string; actions: string[];
}) {
  const { store, commit, source, peer, requestId, operationId, actions } = input;
  return () => {
    const pointer = store.appendMessage(peer.threadId, {
      role: "user", kind: "text", sendId: operationId,
      canonicalUser: { threadId: source.threadId, messageId: requestId, homeThreadId: peer.threadId },
    });
    const queued = queueSteeredMessage(peer.id, peer.threadId, "", {
      rowId: pointer.id, sendId: operationId,
      address: { operationId, sourceThread: source.threadId, sourceMessageId: requestId },
    });
    store.appendMessage(source.threadId, {
      id: requestId, role: "user", kind: "text", text: "hello", sendId: operationId,
      addressRoute: {
        version: 1, selected: [peer.id], principal: "p_fixture", proof: "desktop",
        recipients: [{ botId: peer.id, operationId, phase: "accepted", threadId: peer.threadId, queueId: queued.id }],
      },
    });
    commit.after(() => actions.push("stop"));
    commit.after(() => store.patchTask(source.id, source.threadId, { rewound: true }));
  };
}

function fixture() {
  const store = new Store(selection);
  const source = store.createBot({ name: "Source" }, { seedMessages: false });
  const peer = store.createBot({ name: "Peer" }, { seedMessages: false });
  const events: StoreChange[] = [];
  const stopEvents = store.onChange((change) => events.push(change));
  let queueEvents = 0;
  const stopQueue = onSteeredQueueChange(() => { queueEvents += 1; });
  const commit = createAddressCommit({
    store,
    queue: deferSteerQueue,
    run: (key, work) => runDurableCommand({ kind: "address.test", key }, work),
  });
  return { store, source, peer, events, queueEvents: () => queueEvents, stopEvents, stopQueue, commit };
}

it("restores a proved historical collaboration while leaving a manual archive in place", () => {
  const { store, source, peer, stopEvents, stopQueue } = fixture();
  const request = store.appendMessage(source.threadId, { role: "user", kind: "text", text: "Review the export" });
  const parent = { id: "root", botId: source.id, threadId: source.threadId, createdAt: request.at, origin: { kind: "user", request: request.text } } as HandoffView;
  const children = [50, 51].map((archivedAt) => {
    const task = store.createTask(peer.id, undefined, false, undefined, { botId: source.id, name: source.name, threadId: source.threadId, oneShot: true, at: 10 })!;
    store.setTaskClosedBy(peer.id, task.threadId, { botId: source.id, name: source.name, at: 50 });
    store.patchTask(peer.id, task.threadId, { archivedAt });
    const id = "child-" + archivedAt;
    store.appendMessage(task.threadId, { role: "bot", kind: "text", roomRequest: { id, phase: "request" } });
    store.appendMessage(source.threadId, { role: "bot", kind: "activity", roomRequest: { id, phase: "result" } });
    return { id, threadId: task.threadId, botId: peer.id, parentId: parent.id, status: "completed", mode: "work" } as HandoffView;
  });
  recoverFinishedCollaborations(store, () => [parent, ...children], (_thread, id) => id === request.id);
  expect(store.taskByThread(peer.id, children[0]!.threadId)).toMatchObject({ collaboration: true });
  expect(store.taskByThread(peer.id, children[0]!.threadId)?.archivedAt).toBeUndefined();
  expect(store.taskByThread(peer.id, children[1]!.threadId)).toMatchObject({ archivedAt: 51 });
  stopEvents(); stopQueue();
});

describe("one admission commit", () => {
  it("keeps only recipient tasks whose creation survived the SQLite transaction and a registry reload", () => {
    const { store, source, peer, commit, stopEvents, stopQueue } = fixture();
    let orphan = "";
    const open = () => store.createTask(peer.id, undefined, false, undefined, undefined, undefined, undefined, undefined, undefined, source.threadId)!.threadId;
    expect(() => commit.commit("thread-rollback", () => {
      orphan = open();
      keepRecipientThread(orphan);
      throw new Error("interrupted before commit");
    })).toThrow("interrupted before commit");
    expect(commandReceipt("address.thread", orphan)).toBeNull();
    const accepted = commit.commit("thread-win", () => {
      const id = open();
      keepRecipientThread(id);
      return id;
    });
    const reopened = new Store(selection);
    const forgotten: string[] = [];
    const discard = recipientThreadRecovery(reopened, (id) => forgotten.push(id));
    expect(reopened.taskByThread(peer.id, orphan)).toBeUndefined();
    expect(forgotten).toContain(orphan);
    discard(peer.id, accepted);
    expect(reopened.taskByThread(peer.id, accepted)?.addressSource).toBe(source.threadId);
    stopEvents(); stopQueue();
  });

  it("publishes nothing when the outer receipt transaction rolls back, and a replay commits once", () => {
    const { store, source, peer, events, queueEvents, stopEvents, stopQueue, commit } = fixture();
    const actions: string[] = [];
    const requestId = "request-failed";
    const operationId = "operation-failed";
    const updatedAt = store.taskByThread(source.id, source.threadId)!.updatedAt;
    const work = admitWork({ store, commit, source, peer, requestId, operationId, actions });
    prepared("CREATE TEMP TABLE address_test_parent (id INTEGER PRIMARY KEY)").run();
    prepared("CREATE TEMP TABLE address_test_child (id INTEGER REFERENCES address_test_parent(id) DEFERRABLE INITIALLY DEFERRED)").run();
    const liveSource = store.messagesFor(source.threadId);
    const livePeer = store.messagesFor(peer.threadId);
    expect(() => commit.commit("failed", () => {
      work();
      expect(events).toEqual([]);
      expect(queueEvents()).toBe(0);
      expect(liveSource).toEqual([]);
      expect(livePeer).toEqual([]);
      expect(queuedSteeredMessage(peer.id, peer.threadId, operationId)).toBeNull();
      expect(store.taskByThread(source.id, source.threadId)!.updatedAt).toBe(updatedAt);
      expect(prepared("PRAGMA synchronous").get()).toMatchObject({ synchronous: 2 });
      prepared("INSERT INTO address_test_child VALUES (1)").run();
    })).toThrow(/FOREIGN KEY constraint failed/);

    expect(prepared("SELECT count(*) AS rows FROM address_test_child").get()).toMatchObject({ rows: 0 });
    expect(prepared("PRAGMA synchronous").get()).toMatchObject({ synchronous: 1 });
    prepared("DROP TABLE address_test_child").run();
    prepared("DROP TABLE address_test_parent").run();
    expect(commandReceipt("address.test", "failed")).toBeNull();
    expect(store.messagesFor(source.threadId)).toEqual([]);
    expect(store.messagesFor(peer.threadId)).toEqual([]);
    expect(store.activeLeaf(source.threadId)).toBeNull();
    expect(chatFollowups(["bot", "address"]).filter((row) => row.threadId === peer.threadId)).toEqual([]);
    expect(queuedSteeredMessage(peer.id, peer.threadId, operationId)).toBeNull();
    expect(events).toEqual([]);
    expect(queueEvents()).toBe(0);
    expect(actions).toEqual([]);
    expect(store.taskByThread(source.id, source.threadId)!.rewound).toBeUndefined();
    expect(store.taskByThread(source.id, source.threadId)!.updatedAt).toBe(updatedAt);

    expect(commit.commit("failed", () => { work(); return requestId; })).toBe(requestId);
    expect(actions).toEqual(["stop"]);
    expect(events.some((change) => change.type === "message" && change.threadId === source.threadId)).toBe(true);
    expect(events.some((change) => change.type === "message" && change.threadId === peer.threadId)).toBe(true);
    expect(queueEvents()).toBe(1);
    expect(store.messagesFor(source.threadId).map((row) => row.id)).toEqual([requestId]);
    expect(store.messagesFor(peer.threadId)).toHaveLength(1);
    expect(chatFollowups(["bot", "address"]).filter((row) => row.threadId === peer.threadId)).toHaveLength(1);
    expect(queuedSteeredMessage(peer.id, peer.threadId, operationId)).not.toBeNull();
    expect(store.taskByThread(source.id, source.threadId)!.rewound).toBe(true);

    const eventsAfter = events.length;
    const followups = chatFollowups(["bot", "address"]).length;
    expect(commit.commit("failed", () => { throw new Error("replayed work must not run"); })).toBe(requestId);
    expect(events).toHaveLength(eventsAfter);
    expect(chatFollowups(["bot", "address"])).toHaveLength(followups);

    const reopened = new Store(selection);
    expect(reopened.messagesFor(source.threadId).map((row) => row.id)).toEqual([requestId]);
    expect(reopened.messagesFor(peer.threadId)).toHaveLength(1);
    expect(reopened.activeLeaf(source.threadId)).toBe(requestId);
    restoreSteeredMessages();
    expect(queuedSteeredMessage(peer.id, peer.threadId, operationId)).not.toBeNull();

    stopEvents();
    stopQueue();
  });

  it("keeps the source and its pointer out of memory until the receipt commits", () => {
    const { store, source, peer, events, commit, stopEvents, stopQueue } = fixture();
    const actions: string[] = [];
    let during: Message[] = [];
    let duringPeer: Message[] = [];
    commit.commit("visible", () => {
      admitWork({ store, commit, source, peer, requestId: "request-visible", operationId: "operation-visible", actions })();
      during = store.messagesFor(source.threadId);
      duringPeer = store.messagesFor(peer.threadId);
      expect(events).toHaveLength(0);
    });
    expect(during.map((row) => row.id)).toEqual(["request-visible"]);
    expect(duringPeer).toHaveLength(1);
    expect(store.messagesFor(source.threadId).map((row) => row.id)).toEqual(["request-visible"]);
    expect(events.length).toBeGreaterThan(0);
    stopEvents();
    stopQueue();
  });

  it("recovers committed rows when neither publication phase ran", () => {
    const { store, source, peer, events, queueEvents, stopEvents, stopQueue } = fixture();
    const storeGate = store.deferPublishing();
    const queueGate = deferSteerQueue();
    const live = store.messagesFor(source.threadId);
    runDurableCommand({ kind: "address.test", key: "lost-publication" }, () => {
      store.appendMessage(source.threadId, { id: "persisted-source", role: "user", kind: "text", text: "question" });
      queueSteeredMessage(peer.id, peer.threadId, "", {
        sendId: "persisted-send",
        address: { operationId: "persisted-op", sourceThread: source.threadId, sourceMessageId: "persisted-source" },
      });
    });
    expect(events).toEqual([]);
    expect(queueEvents()).toBe(0);
    expect(queuedSteeredMessage(peer.id, peer.threadId, "persisted-send")).toBeNull();
    expect(live.map((row) => row.id)).toEqual(["persisted-source"]);
    storeGate.discard();
    queueGate.discard();
    closeMessageDb();
    const reopened = new Store(selection);
    restoreSteeredMessages();
    expect(reopened.activeLeaf(source.threadId)).toBe("persisted-source");
    expect(queuedSteeredMessage(peer.id, peer.threadId, "persisted-send")).not.toBeNull();
    stopEvents();
    stopQueue();
  });

  it("never edits a cached frame when a commit rolls back", () => {
    const { store, source, commit, stopEvents, stopQueue } = fixture();
    const frames = Array.from({ length: 4 }, (_, i) => store.appendMessage(source.threadId, { role: "bot", kind: "screen", png: `frame-${i}` }));
    const oldest = frames[0]!;
    expect(oldest.png).toBe("frame-0");

    expect(() => commit.commit("prune", () => {
      store.appendMessage(source.threadId, { role: "bot", kind: "screen", png: "frame-4" });
      throw new Error("crash");
    })).toThrow("crash");

    expect(oldest.png).toBe("frame-0");
    expect(store.messagesFor(source.threadId).map((row) => row.id)).toEqual(frames.map((row) => row.id));
    expect(store.messagesFor(source.threadId)[0]?.png).toBe("frame-0");
    stopEvents();
    stopQueue();
  });
});
