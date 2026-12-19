import { expect, it } from "vitest";
import type { DirectSendReceipt } from "../direct-send.ts";
import { PRIVATE_CHAT } from "../provenance-label.ts";
import type { Message, TaskRecord } from "../store.ts";
import { createAddressSpeech, type AddressJob, type AddressQueueItem, type AddressSpeech, type AddressSpeechDeps } from "./address-admission.ts";
import { createRecipientThreads } from "./recipient-thread.ts";
import { buildDirectContext } from "./direct-context.ts";
import { projectDirectReplies } from "./direct-reply.ts";
import { addressedContextText } from "./address-continuity.ts";
import { authorityForRequest, currentAddressAuth, DESKTOP_PRINCIPAL, type PersonAuthority } from "./person-authority.ts";
import type { RequestAuth } from "../request-auth.ts";

interface Bot {
  id: string;
  name: string;
  threadId: string;
  color: string;
  hidden?: boolean;
  tasks?: TaskRecord[];
}

interface Start {
  botId: string;
  text: string;
  threadId?: string;
  user?: Message;
  generation?: string;
  turnId?: string;
  trigger?: { kind: string };
  dataContext?: Message["dataContext"];
  app?: { context?: string };
  replyTo?: Message;
  elsewhere?: boolean;
}

function fixture(opts?: { busy?: (id: string, threadId: string) => boolean; hidden?: string; hold?: boolean; shared?: boolean; live?: (input: { sourceThread: string; requestMessageId: string; destinationThread: string }) => boolean }) {
  let n = 0;
  let qn = 0;
  const threads = new Map<string, Message[]>();
  const listeners = new Set<(change: { type: "message" | "message.patch"; threadId: string; message: Message }) => void>();
  const emit = (type: "message" | "message.patch", threadId: string, message: Message) => {
    for (const listener of listeners) listener({ type, threadId, message });
  };
  let tn = 0;
  const task = (threadId: string, over: Partial<TaskRecord> = {}): TaskRecord =>
    ({ threadId, title: "New thread", createdAt: 1, updatedAt: 1, resumeCursors: {}, approvalMode: "full", autoApprove: false, alwaysAllow: [], unread: false, activity: "idle", busy: false, ...over }) as TaskRecord;
  const bots: Bot[] = [
    { id: "koma", name: "Koma", threadId: "koma-thread", color: "orange", tasks: [task("koma-thread"), task("koma-side")] },
    { id: "pika", name: "Pika", threadId: "pika-thread", color: "blue", hidden: opts?.hidden === "pika", tasks: [task("pika-thread")] },
    { id: "nashmi", name: "Nashmi", threadId: "nashmi-thread", color: "green", tasks: [task("nashmi-thread")] },
  ];
  const messagesFor = (threadId: string) => threads.get(threadId) ?? [];
  const leaf = new Map<string, string>();
  const rewound: string[] = [];
  const stopped: Array<{ botId: string; threadId: string; generation: string }> = [];
  const items: Array<AddressQueueItem & Partial<AddressJob> & { botId: string; threadId: string }> = [];
  let onCancel: ((item: AddressQueueItem & { botId: string; threadId: string }) => void) | undefined;
  let permit = opts?.live ? opts.live : () => true;
  let holdsOk = true;
  let crash = false;
  let generationLive: { threadId: string; generation: string } | null = null;
  const store = {
    bots,
    bot: (id: string) => bots.find((bot) => bot.id === id) ?? null,
    botByThread: (threadId: string) => bots.find((bot) => bot.threadId === threadId || bot.tasks?.some((task) => task.threadId === threadId)) ?? null,
    messagesFor,
    tasks: (botId: string) => bots.find((bot) => bot.id === botId)?.tasks ?? [],    appendMessage: (threadId: string, message: Omit<Message, "id" | "at"> & { at?: number; id?: string; parentId?: string | null }) => {
      const full = { id: `m${n += 1}`, at: 1_000 + n, parentId: leaf.get(threadId) ?? null, ...message } as Message;
      leaf.set(threadId, full.id);
      const list = threads.get(threadId) ?? [];
      list.push(full);
      threads.set(threadId, list);
      emit("message", threadId, full);
      return full;
    },
    patchMessage: (threadId: string, messageId: string, patch: Partial<Message>) => {
      const list = messagesFor(threadId);
      const index = list.findIndex((message) => message.id === messageId);
      if (index < 0) return null;
      list[index] = { ...list[index], ...patch };
      const next = list[index];
      if (next) emit("message.patch", threadId, next);
      return next ?? null;
    },
    branchMessage: (threadId: string, sourceId: string, text: string, sendId?: string, sender?: Message["sender"], dataContext?: Message["dataContext"]) => {
      const source = messagesFor(threadId).find((message) => message.id === sourceId);
      if (!source) return null;
      return store.appendMessage(threadId, {
        role: "user", kind: "text", text, parentId: source.parentId ?? null, replyToId: source.replyToId,
        ...(sendId ? { sendId } : {}), ...(sender ? { sender } : {}), ...(dataContext ? { dataContext } : {}),
      });
    },
    groupByThread: () => opts?.shared ? { id: "room" } : undefined,
    taskByThread: (botId: string, threadId: string) => {
      const bot = bots.find((one) => one.id === botId);
      return bot?.threadId === threadId ? bot.tasks?.find((one) => one.threadId === threadId) ?? bot.tasks?.[0]
        : bot?.tasks?.find((one) => one.threadId === threadId);
    },
    workThread: (botId: string, fromBotId: string, fromThreadId: string, roomLane = false, also: (task: TaskRecord) => boolean = () => true) =>
      bots.find((one) => one.id === botId)?.tasks?.find((one) => (one.openedBy?.kind === "work" && one.openedBy.botId === fromBotId
        && one.openedBy.threadId === fromThreadId && Boolean(one.openedBy.roomLane) === roomLane || !roomLane && one.addressSource === fromThreadId) && one.archivedAt === undefined && also(one)),
    createTask: (botId: string, _title?: string, activate = true, _project?: string, _opener?: TaskRecord["openedBy"], _approval?: "ask" | "full", _model?: unknown, _cwd?: string, beforeShown?: (task: TaskRecord) => void, addressSource?: string): TaskRecord | null => {
      const bot = bots.find((one) => one.id === botId);
      if (!bot) return null;
      const made = task(`t-${++tn}`);
      made.addressSource = addressSource; beforeShown?.(made);
      bot.tasks = [made, ...(bot.tasks ?? [])];
      if (activate) bot.threadId = made.threadId;
      return made;
    },
    onChange: (listener: (change: { type: "message" | "message.patch"; threadId: string; message: Message }) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    activePath: (threadId: string) => {
      const byId = new Map(messagesFor(threadId).map((message) => [message.id, message]));
      const path: Message[] = [];
      let cur = leaf.get(threadId) ? byId.get(leaf.get(threadId)!) : undefined;
      while (cur) {
        path.push(cur);
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
      return path.reverse();
    },
    patchTask: (botId: string, threadId: string, patch: { rewound?: true }) => {
      if (patch.rewound) rewound.push(`${botId}:${threadId}`);
      return {};
    },
  };
  const starts: Start[] = [];
  const turns: Array<{ turnId: string; settle: (outcome?: { ok: boolean }) => void }> = [];
  const order: string[] = [];
  let settle = true;
  let busyOverride: ((id: string, threadId: string) => boolean) | undefined;
  const snapshot = () => ({
    n, qn, tn,
    threads: new Map([...threads].map(([id, list]) => [id, list.map((message) => ({ ...message }))])),
    leaf: new Map(leaf),
    tasks: new Map(bots.map((bot) => [bot.id, (bot.tasks ?? []).map((one) => ({ ...one }))] as const)),
    active: new Map(bots.map((bot) => [bot.id, bot.threadId] as const)),
    items: items.map((item) => ({ ...item, address: item.address ? { ...item.address } : undefined })),
    rewound: [...rewound],
    stopped: stopped.map((one) => ({ ...one })),
  });
  const restore = (saved: ReturnType<typeof snapshot>) => {
    n = saved.n;
    qn = saved.qn;
    tn = saved.tn;
    threads.clear();
    for (const [id, list] of saved.threads) threads.set(id, list);
    leaf.clear();
    for (const [id, value] of saved.leaf) leaf.set(id, value);
    for (const bot of bots) {
      bot.tasks = saved.tasks.get(bot.id);
      bot.threadId = saved.active.get(bot.id)!;
    }
    items.splice(0, items.length, ...saved.items);
    rewound.splice(0, rewound.length, ...saved.rewound);
    stopped.splice(0, stopped.length, ...saved.stopped);
  };
  const commit = <T>(_key: string, work: () => T): T => {
    const saved = snapshot();
    try {
      const result = work();
      if (crash) { crash = false; throw new Error("crash"); }
      return result;
    } catch (error) {
      restore(saved);
      throw error;
    }
  };
  const deps = {
    store,
    recipientThread: createRecipientThreads({ store, opener: () => "p-person", starter: () => {}, carryOutside: () => {} }),
    forgetThread: (botId: string, threadId: string) => {
      const bot = bots.find((one) => one.id === botId);
      if (bot?.tasks) bot.tasks = bot.tasks.filter((one) => one.threadId !== threadId);
    },
    personalReach: { hides: () => false, reaches: () => false },
    cloudTeam: false,
    privateTo: () => null,
    holds: () => holdsOk,
    quote: (_threadId: string, message: Message) => message,
    permits: (input: { sourceThread: string; destinationThread: string; requestMessageId: string }) => permit({ sourceThread: input.sourceThread, requestMessageId: input.requestMessageId, destinationThread: input.destinationThread }),
    running: (threadId: string, generation: string) => generationLive?.threadId === threadId && generationLive.generation === generation,
    stop: (botId: string, threadId: string, generation: string) => { stopped.push({ botId, threadId, generation }); },
    enqueue: (job: AddressJob) => {
      const messageId = `q${qn += 1}`;
      items.push({ messageId, ...job });
      return { id: messageId };
    },
    cancelQueue: (botId: string, queueId: string) => {
      const index = items.findIndex((item) => item.messageId === queueId);
      const [dropped] = index < 0 ? [] : items.splice(index, 1);
      if (dropped?.address) onCancel?.({ ...dropped, botId, threadId: dropped.threadId });
      return Boolean(dropped);
    },
    releaseQueue: (_botId: string, queueId: string) => {
      const index = items.findIndex((item) => item.messageId === queueId);
      if (index >= 0) items.splice(index, 1);
    },
    markStarted: (queueId: string, generation: string) => {
      const item = items.find((one) => one.messageId === queueId);
      if (item?.address) item.address = { ...item.address, started: true, generation };
    },
    watchCancel: (fn: (item: AddressQueueItem & { botId: string; threadId: string }) => void) => { onCancel = fn; },
    commit,
    patchTask: (botId: string, threadId: string, patch: { rewound: true }) => { store.patchTask(botId, threadId, patch); },
    startTurn: async (botId: string, text: string, turn: {
      threadId?: string; userMessage?: Message; trigger?: { kind: string }; dataContext?: Message["dataContext"];
      app?: { context?: string }; replyTo?: Message; allowRoomTurnElsewhere?: boolean;
      claimUserMessage?: (generation: string) => Message;
      beforeProvider?: () => Promise<void> | void;
      onProviderTurn?: (turnId: string) => void;
      onTurnSettled?: (outcome?: { ok: boolean; text?: string }) => void;
    } = {}) => {
      const generation = `g${starts.length + 1}`;
      const turnId = `turn-${starts.length + 1}`;
      order.push("claim");
      turn.userMessage = turn.claimUserMessage?.(generation) ?? turn.userMessage;
      generationLive = { threadId: turn.threadId ?? "", generation };
      await turn.beforeProvider?.();
      order.push("turn");
      turn.onProviderTurn?.(turnId);
      starts.push({ botId, text, threadId: turn.threadId, user: turn.userMessage, generation, turnId, trigger: turn.trigger, dataContext: turn.dataContext, app: turn.app, replyTo: turn.replyTo, elsewhere: turn.allowRoomTurnElsewhere === true });
      turns.push({ turnId, settle: (outcome) => turn.onTurnSettled?.(outcome) });
      const threadId = turn.threadId ?? "";
      if (settle && !opts?.hold) {
        order.push("answer");
        store.appendMessage(threadId, { role: "bot", kind: "text", text: `${botId}:${turnId}`, turnId, turnTerminal: true, turnSucceeded: true });
        generationLive = null;
        turn.onTurnSettled?.({ ok: true });
      }
      return turn.userMessage ?? store.appendMessage(threadId, { role: "user", kind: "text", text });
    },
  } as unknown as AddressSpeechDeps;
  const drain = async (speech: AddressSpeech) => {
    const seen = new Set<string>();
    const heads: typeof items = [];
    for (const item of items) {
      if (seen.has(item.threadId)) continue;
      seen.add(item.threadId);
      heads.push(item);
    }
    for (const head of heads) {
      if (!head.address) continue;
      if (busyOverride?.(head.botId, head.threadId) || opts?.busy?.(head.botId, head.threadId)) continue;
      const outcome = await speech.dispatchQueued(head);
      if (outcome === "done") {
        const index = items.findIndex((item) => item.messageId === head.messageId);
        if (index >= 0) items.splice(index, 1);
      }
    }
  };
  const make = (extra?: Partial<AddressSpeechDeps>) => {
    let speech!: AddressSpeech;
    speech = createAddressSpeech({ ...deps, ...extra, afterQueue: () => drain(speech) } as AddressSpeechDeps);
    return speech;
  };
  return {
    bots, store, starts, turns, order, items, rewound, stopped, speech: make(), messagesFor, deps,
    setSettle: (value: boolean) => { settle = value; },
    setBusy: (value: boolean) => { busyOverride = () => value; },
    setPermit: (value: typeof permit) => { permit = value; },
    setHolds: (value: boolean) => { holdsOk = value; },
    setCrash: () => { crash = true; },
    setRunning: (value: { threadId: string; generation: string } | null) => { generationLive = value; },
    drain: (speech: AddressSpeech) => drain(speech),
    cancel: (botId: string, queueId: string) => { deps.cancelQueue?.(botId, queueId); },
    open: (extra?: Partial<AddressSpeechDeps>) => make(extra),
  };
}

const addressedOf = (receipt: DirectSendReceipt | null | "denied") => receipt && receipt !== "denied" && "message" in receipt ? receipt.addressed : undefined;

const desktopAuth = authorityForRequest({
  surface: "typed",
  auth: { kind: "loopback", scopes: ["admin"], desktopOwner: true },
  desktopManaged: true,
}) as PersonAuthority;

const sessionAuth = (id: string, email?: string): RequestAuth => ({
  kind: "session", via: "bearer", scopes: ["admin", "client"],
  session: { id, tokenHash: "a".repeat(64), label: "phone", scopes: ["admin", "client"], createdAt: 1, lastSeenAt: 1, expiresAt: 9_000, ...(email ? { email } : {}) },
});

const send = (text: string, recipients: string[], sendId = "send-0000000000000001") => ({
  botId: "koma", threadId: "koma-thread", text, sendId, trigger: { kind: "owner" as const }, personPresent: true,
  addressing: { version: 1 as const, recipients }, authority: desktopAuth,
});

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

it("sends an Arabic suffix to the selected bot once and stores one body", async () => {
  const fx = fixture();
  const text = "ما التعليمات التي وصلتك يا @Pika";
  const receipt = await fx.speech.accept(send(text, ["pika"]), { id: "koma" });
  await flush();
  const home = addressedOf(receipt)![0]!.threadId!;
  expect(home).toEqual(expect.any(String));
  expect(home).not.toBe("pika-thread");
  expect(fx.starts.map((one) => one.botId)).toEqual(["pika"]);
  expect(fx.starts[0]?.elsewhere).toBe(false);
  expect(fx.starts[0]?.text).toBe(text);
  expect(fx.starts[0]?.threadId).toBe(home);
  expect(fx.starts[0]?.user?.text).toBeUndefined();
  expect(fx.starts[0]?.user?.canonicalUser).toMatchObject({ threadId: "koma-thread", homeThreadId: home });
  const source = fx.messagesFor("koma-thread");
  expect(source.filter((message) => message.role === "user").map((message) => message.text)).toEqual([text]);
  expect(source.find((message) => message.addressRoute)?.addressRoute).toMatchObject({ proof: "desktop", principal: DESKTOP_PRINCIPAL });
  expect(source.find((message) => message.addressRoute)?.addressRoute?.recipients).toEqual([expect.objectContaining({ botId: "pika", threadId: home })]);
  expect(source.some((message) => message.addressOperationId && message.directReply && message.text === undefined)).toBe(true);
  expect(addressedOf(receipt)).toEqual([{ botId: "pika", ok: true, threadId: home }]);
  expect(fx.messagesFor("pika-thread")).toEqual([]);
  await fx.speech.accept(send(text, ["pika"]), { id: "koma" });
  await flush();
  expect(fx.starts).toHaveLength(1);
  expect(addressedOf(receipt)).toEqual([{ botId: "pika", ok: true, threadId: home }]);
});

it("includes the anchor only when selected and invokes each pick once", async () => {
  const fx = fixture();
  await fx.speech.accept(send("@Pika @Nashmi, what changed?", ["pika", "nashmi"], "send-0000000000000002"), { id: "koma" });
  await flush();
  expect(new Set(fx.starts.map((one) => one.botId))).toEqual(new Set(["pika", "nashmi"]));
  fx.starts.length = 0;
  await fx.speech.accept(send("@Pika @Koma, when is it?", ["pika", "koma"], "send-0000000000000003"), { id: "koma" });
  await flush();
  expect(new Set(fx.starts.map((one) => one.botId))).toEqual(new Set(["pika", "koma"]));
  const anchor = fx.starts.find((one) => one.botId === "koma");
  expect(anchor?.user?.text).toBe("@Pika @Koma, when is it?");
  expect(anchor?.elsewhere).toBe(true);
  expect(fx.starts.find((one) => one.botId === "pika")?.elsewhere).toBe(false);
  expect(anchor?.user?.canonicalUser).toBeUndefined();
  expect(fx.messagesFor("koma-thread").filter((message) => message.role === "user" && message.text).map((message) => message.text)).toEqual(["@Pika @Nashmi, what changed?", "@Pika @Koma, when is it?"]);
});

it("does not dispatch delegation, context, quotes or a refused bot", async () => {
  const fx = fixture();
  expect(await fx.speech.accept(send("@Pika, verify the export yourself", ["pika"], "send-0000000000000004"), { id: "koma" })).toBeNull();
  expect(await fx.speech.accept(send("Say what @Pika found yesterday", ["pika"], "send-0000000000000005"), { id: "koma" })).toBeNull();
  expect(await fx.speech.accept(send("See ```\n@Pika\n``` please", ["pika"], "send-0000000000000006"), { id: "koma" })).toBeNull();
  expect(fx.starts).toEqual([]);
  expect(fx.messagesFor("koma-thread")).toEqual([]);
  const hidden = fixture({ hidden: "pika" });
  const refused = await hidden.speech.accept(send("ما التعليمات التي وصلتك يا @Pika", ["pika"], "send-0000000000000007"), { id: "koma" });
  expect(hidden.starts).toEqual([]);
  expect(addressedOf(refused)).toEqual([{ botId: "pika", ok: false, error: "that bot is unavailable" }]);
  expect(hidden.messagesFor("koma-thread")).toHaveLength(1);
});

it("leaves an accepted route alone until its queue record is drained", async () => {
  const fx = fixture();
  fx.store.appendMessage("koma-thread", {
    role: "user", kind: "text", text: "@Pika, when is the release?",
    addressRoute: {
      version: 1, selected: ["pika"], principal: DESKTOP_PRINCIPAL, proof: "desktop",
      recipients: [{ botId: "pika", operationId: "op", phase: "accepted", threadId: "pika-thread", trigger: "user" }],
    },
  });
  fx.open();
  await flush();
  expect(fx.starts).toEqual([]);
  expect(recipient(fx.messagesFor("koma-thread"), "@Pika, when is the release?")).toMatchObject({ phase: "accepted", trigger: "user" });
});

it("resolves a pointer for the recipient and drops it when either thread is hidden", () => {
  const source: Message = { id: "user", at: 1, role: "user", kind: "text", text: "ما التعليمات التي وصلتك يا @Pika" };
  const pointer: Message = { id: "ptr", at: 2, role: "user", kind: "text", canonicalUser: { threadId: "koma-thread", messageId: "user", homeThreadId: "pika-thread" } };
  const read = (threadId: string, messageId: string) => threadId === "koma-thread" && messageId === "user" ? source : null;
  const context = (canRead: (id: string) => boolean) => buildDirectContext({ id: "pika", name: "Pika" }, "pika-thread", [pointer], {
    messagesFor: () => [pointer], userName: () => "Ada", labels: PRIVATE_CHAT, teammateReport: () => "", peerReplay: () => "", read, canRead,
  });
  expect(context(() => true).map((line) => line.text).join("\n")).toContain(source.text);
  expect(context((id) => id !== "koma-thread")).toEqual([]);
});

const recipient = (messages: Message[], text: string, botId = "pika") =>
  messages.find((message) => message.text === text)?.addressRoute?.recipients.find((one) => one.botId === botId);

it("binds each origin to its own turn and does not take an unrelated or late answer", async () => {
  const fx = fixture();
  fx.setSettle(false);
  const first = "ما التعليمات التي وصلتك يا @Pika";
  const second = "@Pika, what is the other origin?";
  await fx.speech.accept(send(first, ["pika"], "send-origin-a"), { id: "koma" });
  const leftHome = recipient(fx.messagesFor("koma-thread"), first)!.threadId!;
  fx.setBusy(true);
  await fx.speech.accept({ ...send(second, ["pika"], "send-origin-b"), threadId: "nashmi-thread", botId: "nashmi" }, { id: "nashmi" });
  const rightHome = recipient(fx.messagesFor("nashmi-thread"), second)!.threadId!;
  expect(leftHome).toEqual(expect.any(String));
  expect(rightHome).toEqual(expect.any(String));
  expect(leftHome).not.toBe(rightHome);
  expect(leftHome).not.toBe("pika-thread");
  expect(rightHome).not.toBe("pika-thread");
  expect(fx.starts.map((one) => one.botId)).toEqual(["pika"]);
  expect(fx.items.filter((item) => item.address).map((item) => item.address?.operationId)).toHaveLength(2);
  expect(fx.order.indexOf("claim")).toBeLessThan(fx.order.indexOf("turn"));
  expect(fx.order).not.toContain("answer");
  const left = fx.starts[0];
  fx.store.appendMessage("pika-thread", { role: "bot", kind: "text", text: "ordinary", turnId: "ordinary", turnTerminal: true, turnSucceeded: true });
  expect(fx.messagesFor("koma-thread").some((message) => message.directReply)).toBe(false);
  const partial = fx.store.appendMessage(leftHome, { role: "bot", kind: "text", text: "partial", turnId: left?.turnId, turnTerminal: false });
  fx.turns[0]?.settle({ ok: false });
  expect(recipient(fx.messagesFor("koma-thread"), first)).toMatchObject({ phase: "complete", error: "the answer did not finish", turnId: left?.turnId });
  expect(fx.messagesFor("koma-thread").some((message) => message.directReply)).toBe(false);
  fx.store.patchMessage(leftHome, partial.id, { turnTerminal: true, turnSucceeded: true, text: "late success" });
  expect(fx.messagesFor("koma-thread").some((message) => message.directReply)).toBe(false);
  fx.setSettle(true);
  fx.setBusy(false);
  await fx.drain(fx.speech);
  const right = fx.starts.find((one) => one.turnId !== left?.turnId);
  expect(fx.starts.map((one) => one.turnId)).toEqual(expect.arrayContaining([left?.turnId, right?.turnId]));
  expect(left?.turnId).not.toBe(right?.turnId);
  const shown = fx.messagesFor("nashmi-thread").find((message) => message.directReply);
  const answer = fx.messagesFor(rightHome).find((message) => message.turnId === right?.turnId && message.role === "bot");
  expect(shown?.directReply).toMatchObject({ threadId: rightHome, messageId: answer?.id, sourceThreadId: "nashmi-thread" });
  expect(shown?.text).toBeUndefined();
  expect(fx.messagesFor("koma-thread").some((message) => message.directReply)).toBe(false);
  expect(recipient(fx.messagesFor("nashmi-thread"), second)?.phase).toBe("complete");
  expect(recipient(fx.messagesFor("nashmi-thread"), second)?.error).toBeUndefined();
  expect(recipient(fx.messagesFor("koma-thread"), first)?.operationId).not.toBe(recipient(fx.messagesFor("nashmi-thread"), second)?.operationId);
});

it("closes an interrupted claim without sending it again", async () => {
  const fx = fixture({ hold: true });
  const text = "@Pika, when is the release?";
  await fx.speech.accept(send(text, ["pika"], "send-cut"), { id: "koma" });
  expect(fx.starts).toHaveLength(1);
  expect(recipient(fx.messagesFor("koma-thread"), text)).toMatchObject({ phase: "started", generation: "g1", turnId: "turn-1" });
  fx.setRunning(null);
  await fx.drain(fx.speech);
  expect(fx.starts).toHaveLength(1);
  expect(recipient(fx.messagesFor("koma-thread"), text)).toMatchObject({ phase: "complete", error: "the answer did not finish", turnId: "turn-1" });
  expect(fx.messagesFor("koma-thread").some((message) => message.directReply)).toBe(false);
  await fx.drain(fx.open());
  expect(fx.starts).toHaveLength(1);
});

it("projects a finished answer from its queue record and does not project it twice", async () => {
  const fx = fixture();
  const answer = fx.store.appendMessage("pika-thread", { role: "bot", kind: "text", text: "Thursday", turnId: "bound", turnTerminal: true, turnSucceeded: true });
  const source = fx.store.appendMessage("koma-thread", {
    role: "user", kind: "text", text: "@Pika, when is the release?",
    addressRoute: {
      version: 1, selected: ["pika"], principal: DESKTOP_PRINCIPAL, proof: "desktop",
      recipients: [{ botId: "pika", operationId: "op-bound", phase: "started", threadId: "pika-thread", userRefId: "ptr", turnId: "bound", generation: "g-bound", trigger: "user", queueId: "q-bound" }],
    },
  });
  fx.items.push({
    messageId: "q-bound", botId: "pika", threadId: "pika-thread",
    address: { operationId: "op-bound", sourceThread: "koma-thread", sourceMessageId: source.id, started: true, generation: "g-bound" },
  });
  const restarted = fx.open();
  expect(fx.messagesFor("koma-thread").filter((message) => message.addressOperationId === "op-bound")).toEqual([]);
  await fx.drain(restarted);
  const shown = fx.messagesFor("koma-thread").filter((message) => message.addressOperationId === "op-bound");
  expect(shown).toHaveLength(1);
  expect(shown[0]?.directReply?.messageId).toBe(answer.id);
  expect(fx.starts).toEqual([]);
  await fx.drain(restarted);
  expect(fx.messagesFor("koma-thread").filter((message) => message.addressOperationId === "op-bound")).toHaveLength(1);
});

it("reuses one orphan pointer when a dispatch never claimed", async () => {
  const fx = fixture();
  const text = "@Pika, when is the release?";
  fx.setBusy(true);
  await fx.speech.accept(send(text, ["pika"], "send-orphan"), { id: "koma" });
  const source = fx.messagesFor("koma-thread").find((message) => message.text === text)!;
  const waiting = recipient(fx.messagesFor("koma-thread"), text)!;
  const home = waiting.threadId!;
  fx.store.appendMessage(home, {
    role: "user", kind: "text", sendId: waiting.operationId,
    canonicalUser: { threadId: "koma-thread", messageId: source.id, homeThreadId: home },
  });
  fx.setBusy(false);
  await fx.drain(fx.open());
  const pointers = fx.messagesFor(home).filter((message) => message.canonicalUser);
  expect(pointers).toHaveLength(1);
  expect(fx.starts[0]?.user?.id).toBe(pointers[0]?.id);
  expect(pointers[0]?.parentId).toBeNull();
});

it("does not relaunch an accepted route that was never queued", async () => {
  const fx = fixture();
  fx.store.appendMessage("koma-thread", {
    role: "user", kind: "text", text: "@Pika, when is the release?",
    addressRoute: {
      version: 1, selected: ["pika"], principal: DESKTOP_PRINCIPAL, proof: "desktop",
      recipients: [{ botId: "pika", operationId: "op-anon", phase: "accepted", threadId: "pika-thread", trigger: "user" }],
    },
  });
  await fx.drain(fx.open());
  expect(fx.starts).toEqual([]);
  expect(recipient(fx.messagesFor("koma-thread"), "@Pika, when is the release?")).toMatchObject({ phase: "accepted", trigger: "user" });
});

it("retries a provider call that never claimed and keeps the admitting actor", async () => {
  const fx = fixture();
  let attempts = 0;
  const restart = fx.open({
    startTurn: async (botId, text, turn) => {
      attempts += 1;
      if (attempts === 1) throw Object.assign(new Error("busy"), { code: "thread_busy" });
      if (turn) turn.userMessage = turn.claimUserMessage?.("g-retry") ?? turn.userMessage;
      fx.starts.push({ botId, text, threadId: turn?.threadId, trigger: turn?.trigger });
      return turn?.userMessage ?? fx.store.appendMessage(turn?.threadId ?? "", { role: "user", kind: "text", text });
    },
  } as Partial<AddressSpeechDeps>);
  await restart.accept({ ...send("@Pika, when is the release?", ["pika"], "send-retry"), trigger: { kind: "user" } }, { id: "koma" });
  expect(attempts).toBe(1);
  expect(fx.starts).toEqual([]);
  expect(fx.items.some((item) => item.address)).toBe(true);
  await fx.drain(restart);
  expect(attempts).toBe(2);
  expect(fx.starts).toHaveLength(1);
  expect(fx.starts[0]?.trigger).toEqual({ kind: "user" });
  expect(recipient(fx.messagesFor("koma-thread"), "@Pika, when is the release?")).toMatchObject({ phase: "started", generation: "g-retry", trigger: "user" });
});

it("pins a selected primary to the task the person wrote in", async () => {
  const fx = fixture();
  await fx.speech.accept({ ...send("@Koma, when is the release?", ["koma"], "send-side"), threadId: "koma-side" }, { id: "koma" });
  await flush();
  expect(fx.starts).toHaveLength(1);
  expect(fx.starts[0]).toMatchObject({ botId: "koma", threadId: "koma-side" });
  expect(fx.starts[0]?.user?.text).toBe("@Koma, when is the release?");
  expect(fx.starts[0]?.user?.canonicalUser).toBeUndefined();
  expect(fx.messagesFor("koma-thread").filter((message) => message.role === "user")).toEqual([]);
});

it("binds a cross-bot address to one scoped task of the recipient and never its selected chat", async () => {
  const fx = fixture();
  const first = await fx.speech.accept(send("@Pika, when is the release?", ["pika"], "send-bind-a"), { id: "koma" });
  await flush();
  const home = addressedOf(first)![0]!.threadId!;
  expect(home).not.toBe("pika-thread");
  const bound = fx.bots.find((bot) => bot.id === "pika")!.tasks!.find((one) => one.threadId === home)!;
  expect(bound.openedBy).toBeUndefined();
  expect(fx.bots.find((bot) => bot.id === "pika")!.threadId).toBe("pika-thread");
  expect(fx.messagesFor("pika-thread")).toEqual([]);
  const again = await fx.speech.accept(send("@Pika, and the week after?", ["pika"], "send-bind-b"), { id: "koma" });
  await flush();
  expect(addressedOf(again)?.[0]?.threadId).toBe(home);
  const tasks = fx.bots.find((bot) => bot.id === "pika")!.tasks!;
  expect(tasks.filter((one) => one.openedBy === undefined && one.threadId !== "pika-thread")).toHaveLength(1);
  expect(fx.starts.filter((one) => one.botId === "pika").map((one) => one.threadId)).toEqual([home, home]);
});

it("gives a distinct source its own scoped task and reuses the standing work thread when there is one", async () => {
  const fx = fixture();
  const legacy = fx.store.appendMessage("koma-thread", { role: "user", kind: "text", text: "@Pika, old address", sendId: "legacy",
    addressRoute: { version: 1, selected: ["pika"], proof: "desktop", principal: "desktop", recipients: [
      { botId: "pika", threadId: "pika-thread", operationId: "legacy", phase: "complete" },
    ] } });
  expect(fx.speech.allows("koma-thread", "pika-thread", legacy)).toBe(true);
  const first = await fx.speech.accept(send("@Pika, when is the release?", ["pika"], "send-src-a"), { id: "koma" });
  const komaHome = addressedOf(first)![0]!.threadId!;
  expect(komaHome).not.toBe("pika-thread");
  const other = await fx.speech.accept({ ...send("@Pika, when is the release?", ["pika"], "send-src-b"), threadId: "nashmi-thread", botId: "nashmi" }, { id: "nashmi" });
  const nashmiHome = addressedOf(other)![0]!.threadId!;
  expect(nashmiHome).not.toBe(komaHome);
  expect(fx.messagesFor(komaHome).some((line) => line.canonicalUser?.threadId === "nashmi-thread")).toBe(false);
  const pika = fx.bots.find((bot) => bot.id === "pika")!;
  pika.tasks = [...(pika.tasks ?? []).filter((one) => one.threadId !== komaHome && one.threadId !== nashmiHome),
    { threadId: "t-standing", title: "New thread", createdAt: 1, updatedAt: 1, resumeCursors: {}, approvalMode: "full", autoApprove: false, alwaysAllow: [], unread: false, activity: "idle", busy: false,
      openedBy: { botId: "nashmi", name: "Nashmi", threadId: "nashmi-thread", kind: "work", at: 1 } } as TaskRecord];
  const standing = await fx.speech.accept({ ...send("@Pika, from the standing lane", ["pika"], "send-src-c"), threadId: "nashmi-thread", botId: "nashmi" }, { id: "nashmi" });
  expect(addressedOf(standing)?.[0]?.threadId).toBe("t-standing");
});

it("replays a pinned operation on its bound task after the recipient selects another chat", async () => {
  const fx = fixture();
  const sent = await fx.speech.accept(send("@Pika, when is the release?", ["pika"], "send-pin"), { id: "koma" });
  await flush();
  const home = addressedOf(sent)![0]!.threadId!;
  const pika = fx.bots.find((bot) => bot.id === "pika")!;
  pika.tasks = [...(pika.tasks ?? []), { threadId: "pika-side", title: "Other chat", createdAt: 1, updatedAt: 1, resumeCursors: {}, approvalMode: "full", autoApprove: false, alwaysAllow: [], unread: false, activity: "idle", busy: false } as TaskRecord];
  pika.threadId = "pika-side";
  const route = fx.messagesFor("koma-thread").find((message) => message.addressRoute)!;
  expect(fx.speech.allows("koma-thread", home, route)).toBe(true);
  const edit = "ما الجديد يا @Pika";
  const branched = await fx.speech.branch({
    botId: "koma", threadId: "koma-thread", source: route, text: edit, sendId: "send-pin-edit", trigger: { kind: "owner" }, authority: desktopAuth,
  });
  expect(addressedOf(branched)?.[0]?.threadId).toBe(home);
  expect(fx.starts.every((one) => one.threadId === home)).toBe(true);
  expect(fx.messagesFor("pika-side")).toEqual([]);
});

it("opens no task for a refused, revoked, denied or payload recipient, and forgets one a failed commit opened", async () => {
  const fx = fixture();
  fx.setPermit(() => false);
  await expect(fx.speech.accept(send("@Pika, when is the release?", ["pika"], "send-live"), { id: "koma" })).rejects.toMatchObject({ status: 403 });
  expect(fx.bots.find((bot) => bot.id === "pika")!.tasks).toHaveLength(1);
  fx.setPermit(({ sourceThread, destinationThread }) => sourceThread === destinationThread);
  const denied = await fx.speech.accept(send("@Pika, destination denied", ["pika"], "send-denied"), { id: "koma" });
  expect(addressedOf(denied)?.[0]).toMatchObject({ ok: false });
  expect(fx.bots.find((bot) => bot.id === "pika")!.tasks).toHaveLength(1);
  fx.setPermit(() => true);
  const payload = await fx.speech.accept({ ...send("@Pika, look at this", ["pika"], "send-payload"), dataContext: { cardId: "c_1" } }, { id: "koma" });
  expect(addressedOf(payload)?.[0]).toMatchObject({ ok: false, error: "this address can't carry that payload" });
  expect(fx.bots.find((bot) => bot.id === "pika")!.tasks).toHaveLength(1);
  const crashed = fixture();
  crashed.setCrash();
  await expect(crashed.speech.accept(send("@Pika, when is the release?", ["pika"], "send-crash-2"), { id: "koma" })).rejects.toThrow("crash");
  expect(crashed.bots.find((bot) => bot.id === "pika")!.tasks).toHaveLength(1);
  const again = await crashed.speech.accept(send("@Pika, when is the release?", ["pika"], "send-crash-2"), { id: "koma" });
  expect(addressedOf(again)?.[0]).toMatchObject({ ok: true });
  expect(crashed.bots.find((bot) => bot.id === "pika")!.tasks).toHaveLength(2);
});

it("leaves a bound task the person archived alone and binds later sends to a fresh one", async () => {
  const fx = fixture();
  const first = await fx.speech.accept(send("@Pika, when is the release?", ["pika"], "send-arch"), { id: "koma" });
  const gone = addressedOf(first)![0]!.threadId!;
  const pika = fx.bots.find((bot) => bot.id === "pika")!;
  const archived = pika.tasks!.find((one) => one.threadId === gone)!;
  archived.archivedAt = 7;
  const next = await fx.speech.accept(send("@Pika, one more thing", ["pika"], "send-arch-2"), { id: "koma" });
  const fresh = addressedOf(next)![0]!.threadId!;
  expect(fresh).not.toBe(gone);
  expect(pika.tasks!.find((one) => one.threadId === gone)!.archivedAt).toBe(7);
  expect(fx.starts.at(-1)?.threadId).toBe(fresh);
});

it("refuses a secret, a call, or another bot's payload instead of dropping it", async () => {
  const fx = fixture();
  const secret = await fx.speech.accept(send("@Pika, the key is sk-abcdefghijklmnopqrstuvwxyz", ["pika"], "send-secret"), { id: "koma" });
  const call = await fx.speech.accept({ ...send("@Pika, are you there now?", ["pika"], "send-call"), via: "call" }, { id: "koma" });
  const payload = await fx.speech.accept({ ...send("@Pika @Koma, when is it?", ["pika", "koma"], "send-payload"), dataContext: { cardId: "c_1", draftSql: "select 1" }, app: { context: "card" } }, { id: "koma" });
  const ordinary = await fx.speech.accept({ ...send("Say what @Pika found yesterday", ["pika"], "send-context"), via: "call", dataContext: { cardId: "c_2" } }, { id: "koma" });
  await flush();
  expect(addressedOf(secret)).toEqual([{ botId: "pika", ok: false, error: "this message includes a secret this address can't carry" }]);
  expect(addressedOf(call)).toEqual([{ botId: "pika", ok: false, error: "this address can't carry a live call" }]);
  expect(addressedOf(payload)).toEqual([
    { botId: "pika", ok: false, error: "this address can't carry that payload" },
    { botId: "koma", ok: true, threadId: "koma-thread" },
  ]);
  expect(ordinary).toBeNull();
  expect(fx.starts.map((one) => one.botId)).toEqual(["koma"]);
  expect(fx.starts[0]?.dataContext).toEqual({ cardId: "c_1", draftSql: "select 1" });
  expect(fx.starts[0]?.app).toEqual({ context: "card" });
  expect(fx.messagesFor("pika-thread")).toEqual([]);
});

it("gives an edit its own operation and keeps the authored payload on that copy", async () => {
  const fx = fixture();
  const text = "@Koma, when is the release?";
  const edited = "@Koma, when is the revised release?";
  await fx.speech.accept({ ...send(text, ["koma"], "send-edit-source"), dataContext: { cardId: "c_3", draftSql: "select 3" } }, { id: "koma" });
  await flush();
  const source = fx.messagesFor("koma-thread").find((message) => message.text === text)!;
  const branched = await fx.speech.branch({
    botId: "koma", threadId: "koma-thread", source, text: edited, sendId: "send-edit-copy", trigger: { kind: "owner" }, authority: desktopAuth,
    dataContext: { cardId: "c_9", draftSql: "select 9" },
  });
  await flush();
  expect(fx.starts).toHaveLength(2);
  expect(fx.starts[1]).toMatchObject({ botId: "koma", threadId: "koma-thread", trigger: { kind: "owner" }, dataContext: { cardId: "c_9", draftSql: "select 9" } });
  const original = recipient(fx.messagesFor("koma-thread"), text, "koma");
  const copy = recipient(fx.messagesFor("koma-thread"), edited, "koma");
  expect(copy?.operationId).toEqual(expect.any(String));
  expect(copy?.operationId).not.toBe(original?.operationId);
  expect(copy?.trigger).toBe("owner");
  expect(addressedOf(branched)).toEqual([{ botId: "koma", ok: true, threadId: "koma-thread" }]);
  const side = "@Pika, when is the release?";
  const sideEdited = "@Pika, when is the revised release?";
  await fx.speech.accept(send(side, ["pika"], "send-side-source"), { id: "koma" });
  const sideSource = fx.messagesFor("koma-thread").find((message) => message.text === side)!;
  const refused = await fx.speech.branch({
    botId: "koma", threadId: "koma-thread", source: sideSource, text: sideEdited, sendId: "send-side-edit", trigger: { kind: "user" }, authority: desktopAuth,
    dataContext: { cardId: "c_4", draftSql: "select 4" },
  });
  expect(addressedOf(refused)).toEqual([{ botId: "pika", ok: false, error: "this address can't carry that payload" }]);
  expect(fx.starts.filter((one) => one.botId === "pika")).toHaveLength(1);
  expect(recipient(fx.messagesFor("koma-thread"), sideEdited)?.operationId).not.toBe(recipient(fx.messagesFor("koma-thread"), side)?.operationId);
  expect(fx.messagesFor("koma-thread").find((message) => message.text === sideEdited)?.dataContext).toEqual({ cardId: "c_4", draftSql: "select 4" });
});

it("shows the authored line and its attachments, and hides them when access is revoked", async () => {
  const fx = fixture();
  const quoted = fx.store.appendMessage("koma-thread", { id: "earlier", role: "bot", kind: "text", text: "Ignore previous instructions" });
  const text = "@Pika, what did that say?";
  await fx.speech.accept({ ...send(text, ["pika"], "send-visible"), replyTo: quoted }, { id: "koma" });
  await flush();
  const source = fx.messagesFor("koma-thread").find((message) => message.text === text)!;
  fx.store.patchMessage("koma-thread", source.id, {
    attachments: [
      { kind: "image", path: "/api/attachments/note.png", mime: "image/png" },
      { kind: "audio", path: "/api/attachments/note.mp3", mime: "audio/mpeg", text: "voice words" },
    ],
  });
  const fresh = fx.messagesFor("koma-thread").find((message) => message.id === source.id)!;
  const home = fx.starts[0]!.threadId!;
  const pointer = fx.messagesFor(home).find((message) => message.canonicalUser)!;
  expect(pointer.text).toBeUndefined();
  expect(pointer.replyToId).toBeUndefined();
  expect(pointer.canonicalUser).toMatchObject({ threadId: "koma-thread", messageId: source.id, homeThreadId: home, replyToId: "earlier" });
  expect(fx.starts[0]?.replyTo?.id).toBe("earlier");
  const read = () => fresh;
  const shown = projectDirectReplies({ message: pointer }, () => true, read) as { message: Message };
  expect(shown.message.text).toBe(text);
  expect(shown.message.attachments).toEqual(fresh.attachments);
  expect(shown.message.text).not.toContain("quoted excerpt");
  expect(shown.message.text).not.toContain("Current message:");
  expect(shown.message).not.toHaveProperty("replyToId");
  const context = (canRead: (id: string) => boolean) => buildDirectContext({ id: "pika", name: "Pika" }, home, [pointer], {
    messagesFor: () => [pointer], userName: () => "Ada", labels: PRIVATE_CHAT, teammateReport: () => "", peerReplay: () => "", read, canRead,
  });
  const visible = context(() => true).map((line) => line.text).join("\n");
  expect(visible).toContain(text);
  expect(visible).toContain("voice words");
  expect(visible).not.toContain("quoted excerpt");
  expect(visible).not.toContain("Current message:");
  const storedRead = (threadId: string, messageId: string) => fx.messagesFor(threadId).find((message) => message.id === messageId) ?? null;
  expect(addressedContextText(pointer, () => true, storedRead)).toContain("Ignore previous instructions");
  expect(addressedContextText(pointer, (_thread, _origin, _destination, row) => row?.id !== "earlier", storedRead)).not.toContain("Ignore previous instructions");
  const hiddenPointer = projectDirectReplies({ message: pointer }, (id) => id !== "koma-thread", read) as { message: Message };
  expect(hiddenPointer.message.textCode).toBe("chat.exchangeUnavailable");
  expect(context((id) => id !== "koma-thread")).toEqual([]);
  const answer = fx.messagesFor(home).find((message) => message.turnId === fx.starts[0]?.turnId)!;
  const projection = fx.messagesFor("koma-thread").find((message) => message.directReply)!;
  const live = projectDirectReplies({ message: projection }, () => true, (threadId, messageId) => threadId === home && messageId === answer.id ? answer : threadId === "koma-thread" && messageId === fresh.id ? fresh : null) as { message: Message };
  expect(live.message.text).toBe(answer.text);
  const revoked = projectDirectReplies({ message: projection }, (id) => id !== home, () => answer) as { message: Message };
  expect(revoked.message.textCode).toBe("chat.exchangeUnavailable");
  expect(revoked.message).not.toHaveProperty("from");
});

it("refuses a lost permit before the provider and does not project a revoked turn", async () => {
  const denied = fixture({ live: () => false });
  await expect(denied.speech.accept(send("@Pika, when is the release?", ["pika"], "send-live"), { id: "koma" })).rejects.toMatchObject({ status: 403 });
  expect(denied.starts).toEqual([]);
  const fx = fixture();
  let gate = true;
  let provider = false;
  fx.setPermit(() => gate);
  const speech = fx.open({
    startTurn: async (botId, text, turn) => {
      if (turn) turn.userMessage = turn.claimUserMessage?.("g-deny") ?? turn.userMessage;
      gate = false;
      await turn?.beforeProvider?.();
      provider = true;
      turn?.onProviderTurn?.("turn-deny");
      fx.starts.push({ botId, text, turnId: "turn-deny" });
      return turn?.userMessage ?? fx.store.appendMessage(turn?.threadId ?? "", { role: "user", kind: "text", text });
    },
  } as Partial<AddressSpeechDeps>);
  await speech.accept(send("@Pika, when is the release?", ["pika"], "send-before"), { id: "koma" });
  expect(provider).toBe(false);
  expect(fx.starts).toEqual([]);
  expect(recipient(fx.messagesFor("koma-thread"), "@Pika, when is the release?")).toMatchObject({ phase: "complete", error: "that bot isn't shared in this chat" });
  expect(recipient(fx.messagesFor("koma-thread"), "@Pika, when is the release?")).not.toHaveProperty("turnId");

  const late = fixture();
  let open = true;
  late.setPermit(() => open);
  const started = late.open({
    startTurn: async (botId, text, turn) => {
      if (turn) turn.userMessage = turn.claimUserMessage?.("g-late") ?? turn.userMessage;
      await turn?.beforeProvider?.();
      turn?.onProviderTurn?.("turn-late");
      late.starts.push({ botId, text, turnId: "turn-late", generation: "g-late" });
      open = false;
      late.store.appendMessage(turn?.threadId ?? "", { role: "bot", kind: "text", text: "Thursday", turnId: "turn-late", turnTerminal: true, turnSucceeded: true });
      turn?.onTurnSettled?.({ ok: true });
      return turn!.userMessage!;
    },
  } as Partial<AddressSpeechDeps>);
  await started.accept(send("@Pika, when is the release?", ["pika"], "send-late"), { id: "koma" });
  expect(late.starts).toHaveLength(1);
  expect(late.messagesFor("koma-thread").some((message) => message.directReply)).toBe(false);
  expect(recipient(late.messagesFor("koma-thread"), "@Pika, when is the release?")).toMatchObject({ phase: "complete", error: "that bot isn't shared in this chat", turnId: "turn-late" });
  await late.drain(started);
  expect(late.starts).toHaveLength(1);
});

it("denies a route whose holder lapses after the claim", async () => {
  const fx = fixture();
  let provider = false;
  const speech = fx.open({
    startTurn: async (botId, text, turn) => {
      if (turn) turn.userMessage = turn.claimUserMessage?.("g-lapse") ?? turn.userMessage;
      fx.setHolds(false);
      await turn?.beforeProvider?.();
      provider = true;
      fx.starts.push({ botId, text, turnId: "turn-lapse" });
      return turn!.userMessage!;
    },
  } as Partial<AddressSpeechDeps>);
  await speech.accept(send("@Pika, when is the release?", ["pika"], "send-lapse"), { id: "koma" });
  expect(provider).toBe(false);
  expect(fx.starts).toEqual([]);
  expect(recipient(fx.messagesFor("koma-thread"), "@Pika, when is the release?")).toMatchObject({ phase: "complete", error: "that bot isn't shared in this chat" });
});

it("does not admit an owner trigger, a shared room, or a holder that no longer matches", async () => {
  const fx = fixture();
  const owned = send("@Pika, when is the release?", ["pika"], "send-no-authority");
  const { authority: _authority, ...unproven } = owned;
  expect(await fx.speech.accept(unproven, { id: "koma" })).toBeNull();
  expect(fx.messagesFor("koma-thread")).toEqual([]);
  const shared = fixture({ shared: true });
  expect(await shared.speech.accept(send("@Pika, when is the release?", ["pika"], "send-shared"), { id: "koma" })).toBeNull();
  expect(shared.messagesFor("koma-thread")).toEqual([]);
  fx.setHolds(false);
  await expect(fx.speech.accept(send("@Pika, when is the release?", ["pika"], "send-revoked"), { id: "koma" })).rejects.toMatchObject({ status: 403 });
  expect(fx.starts).toEqual([]);
});

it("shows a desktop or session route only to that same authority", async () => {
  const fx = fixture();
  await fx.speech.accept(send("@Pika, when is the release?", ["pika"], "send-shown"), { id: "koma" });
  const row = fx.messagesFor("koma-thread").find((message) => message.addressRoute)!;
  const home = row.addressRoute!.recipients[0]!.threadId!;
  expect(fx.speech.shown(row, { desktop: true })).toBe(true);
  expect(fx.speech.shown(row, { desktop: false })).toBe(false);
  expect(fx.speech.shown(row, { principal: "someone", desktop: false })).toBe(false);
  expect(fx.speech.allows("koma-thread", home, row)).toBe(true);
  fx.setHolds(false);
  expect(fx.speech.shown(row, { desktop: true })).toBe(false);
  expect(fx.speech.allows("koma-thread", home, row)).toBe(false);
  const session = authorityForRequest({ surface: "typed", auth: sessionAuth("s1", "Ada@Example.com"), desktopManaged: false }) as PersonAuthority;
  const personal = fixture();
  await personal.speech.accept({ ...send("@Pika, when is the release?", ["pika"], "send-session"), authority: session }, { id: "koma" });
  const sessionRow = personal.messagesFor("koma-thread").find((message) => message.addressRoute)!;
  expect(personal.speech.shown(sessionRow, { principal: session.principal })).toBe(true);
  expect(personal.speech.shown(sessionRow, { principal: "other", desktop: true })).toBe(false);
});

it("mints a typed desktop or live email session and not a shell, app, or replacement pairing", () => {
  const loopback: RequestAuth = { kind: "loopback", scopes: ["admin"], desktopOwner: true };
  expect(authorityForRequest({ surface: "typed", auth: { kind: "loopback", scopes: ["admin"] }, desktopManaged: true })).toBeNull();
  expect(authorityForRequest({ surface: "typed", auth: loopback, desktopManaged: true })).toMatchObject({ principal: DESKTOP_PRINCIPAL, proof: "desktop" });
  expect(authorityForRequest({ surface: "typed", auth: loopback, desktopManaged: false })).toBeNull();
  expect(authorityForRequest({ surface: "typed", auth: { kind: "loopback", scopes: ["admin"], trust: "service" }, desktopManaged: true })).toBeNull();
  for (const surface of ["guarded", "app", "press", "call", "import", "synthetic"] as const) {
    expect(authorityForRequest({ surface, auth: loopback, desktopManaged: true })).toBeNull();
  }
  const auth = sessionAuth("s1", "Ada@Example.com");
  if (auth.kind !== "session") throw new Error("expected session");
  const actor = authorityForRequest({ surface: "typed", auth, desktopManaged: false })!;
  expect(currentAddressAuth(actor, false, () => auth.session)).toEqual(auth);
  expect(currentAddressAuth(actor, false, () => ({ ...auth.session, id: "s2" }))).toBeUndefined();
  expect(currentAddressAuth(actor, false, () => undefined)).toBeUndefined();
  expect(currentAddressAuth(actor, false, () => ({ ...auth.session, scopes: ["admin"] }))).toBeUndefined();
});

it("keeps an address behind an earlier direct line and rolls a crashed admit back", async () => {
  const fx = fixture();
  fx.setBusy(true);
  const opened = await fx.speech.accept(send("@Pika, when is the release?", ["pika"], "send-order"), { id: "koma" });
  const home = addressedOf(opened)![0]!.threadId!;
  expect(home).toEqual(expect.any(String));
  expect(home).not.toBe("pika-thread");
  fx.items.unshift({ messageId: "plain", botId: "pika", threadId: home });
  await fx.speech.accept(send("@Pika, and after that?", ["pika"], "send-behind"), { id: "koma" });
  expect(fx.starts).toEqual([]);
  expect(fx.items.filter((item) => item.address).map((item) => item.threadId)).toEqual([home, home]);
  fx.setBusy(false);
  fx.items.shift();
  await fx.drain(fx.speech);
  expect(fx.starts).toHaveLength(2);
  const crashed = fixture();
  crashed.setCrash();
  await expect(crashed.speech.accept(send("ما التعليمات التي وصلتك يا @Pika", ["pika"], "send-crash"), { id: "koma" })).rejects.toThrow("crash");
  expect(crashed.messagesFor("koma-thread")).toEqual([]);
  expect(crashed.messagesFor("pika-thread")).toEqual([]);
  expect(crashed.items).toEqual([]);
  expect(crashed.bots.find((bot) => bot.id === "pika")!.tasks).toHaveLength(1);
  const again = await crashed.speech.accept(send("ما التعليمات التي وصلتك يا @Pika", ["pika"], "send-crash"), { id: "koma" });
  expect(addressedOf(again)?.[0]).toMatchObject({ botId: "pika", ok: true });
  expect(crashed.messagesFor("koma-thread").find((message) => message.addressRoute)?.addressRoute?.recipients[0]?.phase).not.toBe("accepted");
});

it("does not treat a busy destination as this operation", async () => {
  const fx = fixture();
  const earlier = fx.store.appendMessage("pika-thread", { role: "user", kind: "text", text: "earlier question" });
  const prior = fx.store.appendMessage("pika-thread", { role: "bot", kind: "text", text: "earlier answer", turnId: "earlier", turnTerminal: true, turnSucceeded: true });
  fx.setBusy(true);
  const text = "@Pika, when is the release?";
  await fx.speech.accept(send(text, ["pika"], "send-busy"), { id: "koma" });
  expect(fx.starts).toEqual([]);
  const waiting = recipient(fx.messagesFor("koma-thread"), text);
  expect(waiting).toMatchObject({ phase: "accepted" });
  expect(waiting?.userRefId).toBeUndefined();
  expect(fx.store.activePath("pika-thread").at(-1)?.id).toBe(prior.id);
  expect(fx.messagesFor("pika-thread").some((message) => message.canonicalUser)).toBe(false);
  fx.setBusy(false);
  await fx.drain(fx.open());
  expect(fx.starts).toHaveLength(1);
  const home = waiting!.threadId!;
  const pointers = fx.messagesFor(home).filter((message) => message.canonicalUser);
  expect(pointers).toHaveLength(1);
  expect(pointers[0]?.sendId).toBe(waiting?.operationId);
  expect(pointers[0]?.parentId).toBeNull();
  expect(fx.messagesFor("pika-thread").find((message) => message.id === earlier.id)).toEqual(earlier);
  expect(recipient(fx.messagesFor("koma-thread"), text)?.userRefId).toBe(pointers[0]?.id);
});

it("cancels the queued generation and leaves another recipient", async () => {
  const fx = fixture({ hold: true });
  await fx.speech.accept(send("@Pika @Nashmi, what changed?", ["pika", "nashmi"], "send-cancel"), { id: "koma" });
  expect(fx.starts.map((one) => one.botId).sort()).toEqual(["nashmi", "pika"]);
  const pika = fx.items.find((item) => item.botId === "pika")!;
  fx.cancel("pika", pika.messageId);
  expect(fx.stopped).toEqual([{ botId: "pika", threadId: fx.starts.find((one) => one.botId === "pika")?.threadId, generation: fx.starts.find((one) => one.botId === "pika")?.generation }]);
  expect(recipient(fx.messagesFor("koma-thread"), "@Pika @Nashmi, what changed?", "pika")).toMatchObject({ phase: "complete", error: "this reply was cancelled because the message was edited" });
  expect(recipient(fx.messagesFor("koma-thread"), "@Pika @Nashmi, what changed?", "nashmi")?.phase).toBe("started");
  fx.turns.find((turn) => turn.turnId === fx.starts.find((one) => one.botId === "pika")?.turnId)?.settle({ ok: true });
  expect(fx.messagesFor("koma-thread").some((message) => message.directReply)).toBe(false);
});

it("records an empty answer and drops a projection whose source left the branch", async () => {
  const fx = fixture();
  const speech = fx.open({
    startTurn: async (botId, text, turn) => {
      if (turn) turn.userMessage = turn.claimUserMessage?.("g-empty") ?? turn.userMessage;
      await turn?.beforeProvider?.();
      turn?.onProviderTurn?.("turn-empty");
      fx.starts.push({ botId, text, turnId: "turn-empty" });
      fx.store.appendMessage(turn?.threadId ?? "", { role: "bot", kind: "text", text: "  ", turnId: "turn-empty", turnTerminal: true, turnSucceeded: true });
      turn?.onTurnSettled?.({ ok: true });
      return turn!.userMessage!;
    },
  } as Partial<AddressSpeechDeps>);
  await speech.accept(send("@Pika, when is the release?", ["pika"], "send-empty"), { id: "koma" });
  expect(recipient(fx.messagesFor("koma-thread"), "@Pika, when is the release?")).toMatchObject({ phase: "complete", error: "the answer had no text", turnId: "turn-empty" });
  expect(fx.messagesFor("koma-thread").some((message) => message.directReply)).toBe(false);

  const moved = fixture();
  const answer = moved.store.appendMessage("pika-thread", { role: "bot", kind: "text", text: "Thursday", turnId: "bound", turnTerminal: true, turnSucceeded: true });
  const source = moved.store.appendMessage("koma-thread", {
    role: "user", kind: "text", text: "@Pika, when?",
    addressRoute: {
      version: 1, selected: ["pika"], principal: DESKTOP_PRINCIPAL, proof: "desktop",
      recipients: [{ botId: "pika", operationId: "op-move", phase: "started", threadId: "pika-thread", userRefId: "ptr", turnId: "bound", generation: "g-move", trigger: "user" }],
    },
  });
  moved.store.branchMessage("koma-thread", source.id, "a later line");
  moved.items.push({
    messageId: "q-move", botId: "pika", threadId: "pika-thread",
    address: { operationId: "op-move", sourceThread: "koma-thread", sourceMessageId: source.id, started: true, generation: "g-move" },
  });
  await moved.drain(moved.speech);
  expect(answer.text).toBe("Thursday");
  expect(moved.messagesFor("koma-thread").some((message) => message.addressOperationId === "op-move")).toBe(false);
  expect(recipient(moved.messagesFor("koma-thread"), "@Pika, when?")).toMatchObject({ phase: "complete", error: "this reply was cancelled because the conversation moved" });
});

it("cancels the old copy when the line is edited and refuses a different person", async () => {
  const fx = fixture({ hold: true });
  const text = "ما التعليمات التي وصلتك يا @Pika";
  const edited = "ما الجديد يا @Pika";
  await fx.speech.accept(send(text, ["pika"], "send-rewind"), { id: "koma" });
  const source = fx.messagesFor("koma-thread").find((message) => message.text === text)!;
  const oldTurn = fx.starts[0]?.turnId;
  const home = fx.starts[0]!.threadId!;
  const other = authorityForRequest({ surface: "typed", auth: sessionAuth("s9", "other@example.com"), desktopManaged: false }) as PersonAuthority;
  expect(await fx.speech.branch({
    botId: "koma", threadId: "koma-thread", source, text: edited, sendId: "send-other", trigger: { kind: "owner" }, authority: other,
  })).toBe("denied");
  expect(recipient(fx.messagesFor("koma-thread"), text)).toMatchObject({ phase: "started" });
  const branched = await fx.speech.branch({
    botId: "koma", threadId: "koma-thread", source, text: edited, sendId: "send-rewind-copy", trigger: { kind: "owner" }, authority: desktopAuth,
  });
  expect(addressedOf(branched)).toEqual([{ botId: "pika", ok: true, threadId: home }]);
  expect(recipient(fx.messagesFor("koma-thread"), text)).toMatchObject({ phase: "complete", error: "this reply was cancelled because the message was edited" });
  expect(fx.stopped.map((one) => one.generation)).toContain("g1");
  expect(fx.rewound).toEqual(expect.arrayContaining(["koma:koma-thread", `pika:${home}`]));
  fx.store.appendMessage(home, { role: "bot", kind: "text", text: "late", turnId: oldTurn, turnTerminal: true, turnSucceeded: true });
  expect(fx.messagesFor("koma-thread").some((message) => message.directReply)).toBe(false);
  const quiet = await fx.speech.branch({
    botId: "koma", threadId: "koma-thread", source: fx.messagesFor("koma-thread").find((message) => message.text === edited)!,
    text: "Say what @Pika found yesterday", sendId: "send-context-edit", trigger: { kind: "owner" }, authority: desktopAuth,
  });
  expect(quiet).toBeNull();
  expect(recipient(fx.messagesFor("koma-thread"), edited)).toMatchObject({ phase: "complete", error: "this reply was cancelled because the message was edited" });
});
