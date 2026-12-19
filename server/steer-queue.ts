// Mid-turn sends wait here off the transcript (else they become the active leaf mid-turn) and survive Stop: stop-then-steer is the feature.

import { newId } from "./contracts.ts";
import { chatFollowups, markChatFollowupStarted, saveChatFollowup, settleChatFollowups, type FollowupPayload } from "./message-db.ts";
import { drainCoalesceHead } from "./admission.ts";
import { spokenLineFields } from "./live-call-record.ts";
import { workOriginSchema, type WorkOrigin } from "./peer-provenance.ts";
import type { BotQueuedMessages, ResolvedSender, SteerQueueReason } from "../shared/wire.ts";
import type { BotRecord, Message } from "./store.ts";
import type { AddressActor } from "./host/person-authority.ts";
import type { UsageTrigger } from "./usage-ledger.ts";

export interface SteerStore {
  bot(id: string): BotRecord | null;
  projectBotForTask?(botId: string, threadId: string): BotRecord | null;
  appendMessage(threadId: string, message: Omit<Message, "id" | "at">): Message;
  patchMessage(threadId: string, messageId: string, patch: Partial<Message>): Message | null;
  messagesFor?(threadId: string): Message[];
}

interface QueueEntry {
  botId: string;
  items: Array<{
    messageId: string;
    text: string;
    prompt: string;
    replyToId?: string;
    sendId?: string;
    dataContext?: Message["dataContext"];
    reason?: SteerQueueReason;
    /** Queued by a bot running unattended: the drained turn inherits it (a queue is a delay, not a person at the keyboard). */
    unattended?: boolean;
    peerAsk?: Message["peerAsk"];
    origin?: WorkOrigin;
    sender?: ResolvedSender;
    trigger?: UsageTrigger;
    queuedAt: number;
    via?: "call";
    callId?: string;
    fromApp?: Message["fromApp"];
    reaction?: string;
    relay?: Message["relay"];
    /** The person's row already in the transcript, steered into a turn that was stopped before it read it: it runs as
     * it is, never as a second copy. */
    rowId?: string;
    /** Bot ids picked from the @ list. */
    mentions?: string[];
    /** Set, this item is one addressed recipient. It never coalesces with an ordinary prompt. */
    address?: FollowupPayload["address"];
    referenceActor?: AddressActor;
  }>;
}

export type SteerQueueHead = Pick<QueueEntry["items"][number], "trigger" | "sender" | "peerAsk" | "origin" | "mentions" | "referenceActor">;

let queues = new Map<string, QueueEntry>();

export interface HeldSteerQueue {
  botId: string;
  threadId: string;
  items: QueueEntry["items"];
}

/** Placement hints stored beside a follow-up payload; rows from older builds do not carry them. */
type PlacedPayload = FollowupPayload & { first?: boolean; aheadOfOthers?: string; referenceActor?: AddressActor };

/** `first`: ahead of everything queued but the person's own messages sent before it; with `aheadOfOthers` (the person
 * whose request runs, where several people write), ahead of everyone else's too. Live enqueue and restore share this, so
 * the two orders cannot drift. */
function insertQueuedItem(entry: QueueEntry, item: QueueEntry["items"][number], first?: boolean, aheadOfOthers?: string): void {
  const ahead = first ? entry.items.findIndex((other) => other.peerAsk !== undefined || other.unattended === true || other.queuedAt > item.queuedAt
    || (aheadOfOthers !== undefined && other.sender?.id !== aheadOfOthers)) : -1;
  if (ahead < 0) entry.items.push(item);
  else entry.items.splice(ahead, 0, item);
}

export function restoreSteeredMessages(): void {
  queues.clear();
  for (const row of chatFollowups(["bot", "address"])) {
    if (row.status !== "pending" || (row.kind === "address" && !row.payload.address)) continue;
    const entry = queues.get(row.threadId) ?? { botId: row.ownerId, items: [] };
    if (entry.botId !== row.ownerId) throw new Error("queued task belongs to another bot");
    const { via, callId, origin: storedOrigin, first, aheadOfOthers, ...payload } = row.payload as PlacedPayload;
    const origin = workOriginSchema.safeParse(storedOrigin);
    insertQueuedItem(entry, {
      ...payload,
      ...spokenLineFields(via, callId),
      ...(origin.success ? { origin: origin.data } : {}),
      messageId: row.id,
      prompt: row.payload.prompt ?? row.payload.text,
      // A row from a build before queuedAt has no time of its own: it was written before anything this build queues,
      // and a fixed time keeps a later first insert behind it on every restart.
      queuedAt: row.payload.queuedAt ?? 0,
    }, first, aheadOfOthers);
    queues.set(row.threadId, entry);
  }
}
const listeners = new Set<() => void>();
let deferred: { changes: Array<() => void>; queues: Map<string, QueueEntry> } | null = null;
const notify = () => {
  for (const listener of listeners) {
    try { listener(); }
    catch { console.warn("steer-queue: change listener failed"); }
  }
};
const changed = () => {
  if (deferred) deferred.changes.push(notify);
  else notify();
};
const writableQueues = () => deferred?.queues ?? queues;

/** Nothing leaves this queue until the caller's transaction commits; a discard restores the held rows and drops
 * the callbacks an uncommitted cancel would have fired. */
export function deferSteerQueue(): { install(): void; flush(): void; discard(): void } {
  if (deferred) throw new Error("steer-queue: nested publication deferral");
  const frame = { changes: [] as Array<() => void>, queues: new Map(queues) };
  deferred = frame;
  return {
    install: () => {
      if (deferred !== frame) return;
      deferred = null;
      queues = frame.queues;
    },
    flush: () => { for (const change of frame.changes) change(); },
    discard: () => {
      if (deferred !== frame) return;
      deferred = null;
    },
  };
}

/** Public pending chips only: never expose provider prompts or reply context. `shownSender`: where several people write,
 * whose each chip is. */
export function queuedSteerSnapshot(ownsThread: (botId: string, threadId: string) => boolean, whyHeld: (threadId: string, reason: SteerQueueReason | undefined) => string | undefined = () => undefined,
  shownSender: (threadId: string, sender: ResolvedSender) => ResolvedSender | undefined = () => undefined): BotQueuedMessages {
  return Object.fromEntries([...queues]
    .filter(([threadId, entry]) => ownsThread(entry.botId, threadId))
    .map(([threadId, entry]) => [threadId, entry.items.filter((item) => !item.rowId).map((item) => ({
      queueId: item.messageId, text: item.text, ...(item.reason ? { reason: item.reason, why: whyHeld(threadId, item.reason) } : {}),
      ...(item.sender && shownSender(threadId, item.sender) ? { sender: shownSender(threadId, item.sender) } : {}),
    }))]));
}

export function onSteeredQueueChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export interface QueuedSteer {
  id: string;
}

export function queueSteeredMessage(
  botId: string,
  threadId: string,
  text: string,
  options: { prompt?: string; replyToId?: string; sendId?: string; dataContext?: Message["dataContext"]; reason?: SteerQueueReason; unattended?: boolean; peerAsk?: Message["peerAsk"]; origin?: WorkOrigin; sender?: ResolvedSender; trigger?: UsageTrigger; callId?: string; via?: "call"; reaction?: string; fromApp?: Message["fromApp"]; relay?: Message["relay"]; rowId?: string; first?: boolean; queuedAt?: number; mentions?: string[]; aheadOfOthers?: string; address?: FollowupPayload["address"]; referenceActor?: AddressActor } = {},
): QueuedSteer {
  const id = newId();
  const target = writableQueues();
  const previous = target.get(threadId);
  const entry = previous ? { ...previous, items: previous.items.slice() } : { botId, items: [] };
  if (entry.botId !== botId) throw new Error("queued task belongs to another bot");
  const item = {
    messageId: id,
    text,
    prompt: options.prompt ?? text,
    replyToId: options.replyToId,
    sendId: options.sendId,
    dataContext: options.dataContext,
    reason: options.reason,
    unattended: options.unattended,
    peerAsk: options.peerAsk,
    ...(options.origin ? { origin: options.origin } : {}),
    sender: options.sender,
    trigger: options.trigger,
    queuedAt: options.queuedAt ?? Date.now(),
    ...spokenLineFields(options.via, options.callId),
    ...(options.fromApp ? { fromApp: options.fromApp } : {}),
    ...(options.reaction ? { reaction: options.reaction } : {}),
    ...(options.relay ? { relay: options.relay } : {}),
    ...(options.rowId ? { rowId: options.rowId } : {}),
    ...(options.mentions?.length ? { mentions: options.mentions } : {}),
    ...(options.address ? { address: options.address } : {}),
    ...(options.referenceActor ? { referenceActor: options.referenceActor } : {}),
  };
  const placed: PlacedPayload = {
    ...item,
    ...(options.first ? { first: true } : {}),
    ...(options.aheadOfOthers !== undefined ? { aheadOfOthers: options.aheadOfOthers } : {}),
  };
  saveChatFollowup({ id, kind: options.address ? "address" : "bot", ownerId: botId, threadId, payload: placed });
  insertQueuedItem(entry, item, options.first, options.aheadOfOthers);
  target.set(threadId, entry);
  changed();
  return { id };
}

export function queuedThreadPosition(botId: string, threadId: string): number | null {
  let position = 0;
  for (const [candidate, entry] of queues) {
    if (entry.botId !== botId || !entry.items.some((item) => item.reason === "capacity" || item.reason === "group-turn")) continue;
    position += 1;
    if (candidate === threadId) return position;
  }
  return null;
}

export function hasQueuedSteeredMessages(botId: string, threadId: string): boolean {
  const entry = queues.get(threadId);
  return entry?.botId === botId && entry.items.length > 0;
}

/** A message the person typed waits to run next, not a teammate's ask, an incident report, a relay or unattended work. */
export function hasQueuedPersonMessage(botId: string, threadId: string): boolean {
  const entry = queues.get(threadId);
  return entry?.botId === botId && entry.items.some((item) => !item.peerAsk && !item.unattended && !item.relay && !item.fromApp);
}

export function isSteeredMessageQueued(botId: string, threadId: string, queueId: string): boolean {
  const entry = queues.get(threadId);
  return entry?.botId === botId && entry.items.some((item) => item.messageId === queueId);
}

/** Entries leave the map before running, so racing settles never fire one queue twice; one coalesced group drains per settle. */
export function drainSteeredMessages(
  store: SteerStore,
  run: (
    botId: string,
    threadId: string,
    prompt: string,
    userMessage: Message,
    excludeIds: string[],
    unattended: boolean,
    head: SteerQueueHead,
  ) => void | Promise<void>,
  isBlocked?: (botId: string, threadId: string, head: SteerQueueHead) => boolean,
  addressRun?: (item: QueueEntry["items"][number]) => Promise<"done" | "retry" | "keep"> | "done" | "retry" | "keep",
  advance?: () => void,
): void {
  // deleting only the entry being visited is safe under Map iteration
  for (const [threadId, entry] of queues) {
    const bot = store.projectBotForTask
      ? store.projectBotForTask(entry.botId, threadId)
      : store.bot(entry.botId);
    if (!bot) {
      settleChatFollowups(entry.items.map((item) => item.messageId), "cancelled");
      queues.delete(threadId);
      changed();
      continue;
    }
    if (bot.busy || isBlocked?.(entry.botId, threadId, entry.items[0])) continue;
    // isBlocked can re-enter this drain; if a nested drain took this entry, it is stale.
    if (queues.get(threadId) !== entry) continue;
    const head = entry.items[0];
    if (head?.address) {
      if (!addressRun) continue;
      if (addressInflight.has(head.messageId)) continue;
      addressInflight.add(head.messageId);
      void Promise.resolve(addressRun(head)).then((outcome) => {
        addressInflight.delete(head.messageId);
        if (outcome === "done" && releaseSteeredMessage(entry.botId, head.messageId)) advance?.();
      }, () => { addressInflight.delete(head.messageId); });
      continue;
    }
    const group = drainCoalesceHead(entry.items, coalesceIdentity, (item) => item.queuedAt);
    const ids = group.map((item) => item.messageId);
    settleChatFollowups(ids, "dispatching");
    const rest = entry.items.slice(group.length);
    if (rest.length > 0) queues.set(threadId, { botId: entry.botId, items: rest });
    else queues.delete(threadId);
    changed();
    const appended: Message[] = [];
    for (const item of group) {
      const recorded = item.rowId ? store.messagesFor?.(threadId).find((message) => message.id === item.rowId) : undefined;
      appended.push(
        recorded ?? store.appendMessage(threadId, {
          role: "user",
          kind: "text",
          text: item.text,
          replyToId: item.replyToId,
          sendId: item.sendId,
          ...(item.dataContext ? { dataContext: item.dataContext } : {}),
          queueId: item.messageId,
          peerAsk: item.peerAsk,
          sender: item.sender,
          ...spokenLineFields(item.via, item.callId),
          ...(item.fromApp ? { fromApp: item.fromApp } : {}),
          ...(item.relay ? { relay: item.relay } : {}),
          ...(item.reaction ? { reaction: item.reaction } : {}),
        }),
      );
    }
    const last = appended.at(-1);
    if (!last) continue;
    // A blank line keeps each message its own Markdown block; otherwise a trailing attachment tag merges into the next and stops being an image.
    const prompt = group.map((item) => item.prompt).join("\n\n");
    const mentions = group.flatMap((item) => item.mentions ?? []);
    let running: void | Promise<void>;
    try {
      running = run(
        entry.botId,
        threadId,
        prompt,
        last,
        appended.map((message) => message.id),
        // One unattended line makes the turn unattended: a person's words in the group cannot re-attend a bot's own.
        group.some((item) => item.unattended === true),
        { trigger: group[0].trigger, sender: group[0].sender, referenceActor: group[0].referenceActor, peerAsk: group[0].peerAsk, origin: group[0].origin, ...(mentions.length ? { mentions } : {}) },
      );
    } catch (error) { console.warn("steer-queue: queued dispatch threw", error); running = Promise.reject(error); }
    void Promise.resolve(running).then(
      () => settleChatFollowups(ids, null),
      () => settleChatFollowups(ids, "interrupted"),
    ).catch((error) => console.warn("steer-queue: could not settle durable follow-up", error));
  }
}

/** Who sent it, provenance included: a bot's own work never merges with a person's texts, nor a spoken line with a typed one. */
const addressInflight = new Set<string>();
let commitCancellation: ((key: string, work: () => void) => void) | undefined;
let addressCancel: ((item: QueueEntry["items"][number] & { botId: string; threadId: string }) => void) | undefined;

/** The address module hears a queued recipient dropped before it runs, including an active generation. */
export function watchAddressCancel(fn: (item: QueueEntry["items"][number] & { botId: string; threadId: string }) => void, commit: (key: string, work: () => void) => void): void {
  addressCancel = fn;
  commitCancellation = commit;
}

/** The claim is on disk before the provider call. A restart sees `started` and does not send the row again. */
export function noteAddressStarted(queueId: string, generation: string): void {
  markChatFollowupStarted(queueId, generation);
  const target = writableQueues();
  for (const [threadId, entry] of target) {
    const item = entry.items.find((one) => one.messageId === queueId);
    if (!item?.address) continue;
    const claimed = { ...item, address: { ...item.address, started: true as const, generation } };
    target.set(threadId, { ...entry, items: entry.items.map((one) => one === item ? claimed : one) });
    return;
  }
}

export function releaseSteeredMessage(botId: string, messageId: string): boolean {
  const target = writableQueues();
  for (const [threadId, entry] of target) {
    if (entry.botId !== botId) continue;
    const items = entry.items.filter((item) => item.messageId !== messageId);
    if (items.length === entry.items.length) continue;
    settleChatFollowups([messageId], null);
    if (items.length === 0) target.delete(threadId);
    else target.set(threadId, { botId: entry.botId, items });
    changed();
    return true;
  }
  return false;
}

function coalesceIdentity(item: QueueEntry["items"][number]): string {
  if (item.referenceActor && item.replyToId) return `quote:${item.messageId}`;
  if (item.address?.operationId) return `address:${item.address.operationId}`;
  if (item.peerAsk?.incident) return "incident";
  if (item.peerAsk) return `peer:${item.peerAsk.botId}:${item.unattended === true ? "unattended" : "attended"}:${JSON.stringify(item.origin ?? null)}`;
  if (item.unattended === true) return "unattended";
  const person = item.sender ? `person:${item.sender.id ?? item.sender.name}` : "person:local";
  return item.via === "call" ? `call:${item.callId ?? ""}|${person}` : person;
}

export function queuedSteeredMessage(
  botId: string,
  threadId: string,
  sendId: string,
): { id: string; text: string; replyToId?: string; reason?: SteerQueueReason } | null {
  const entry = queues.get(threadId);
  if (!entry || entry.botId !== botId) return null;
  const item = entry.items.find((candidate) => candidate.sendId === sendId);
  return item ? { id: item.messageId, text: item.text, replyToId: item.replyToId, ...(item.reason ? { reason: item.reason } : {}) } : null;
}

/** Whose waiting line this is, or null when nothing waits under that id. */
export function queuedSteerSender(botId: string, threadId: string, queueId: string): { sender?: ResolvedSender } | null {
  const item = queues.get(threadId)?.botId === botId ? queues.get(threadId)!.items.find((candidate) => candidate.messageId === queueId) : undefined;
  if (!item) return null;
  return item.sender ? { sender: item.sender } : {};
}

export function cancelSteeredMessage(botId: string, messageId: string, expectedThreadId?: string): boolean {
  const target = writableQueues();
  for (const [threadId, entry] of target) {
    if (entry.botId !== botId || (expectedThreadId !== undefined && threadId !== expectedThreadId)) continue;
    const dropped = entry.items.find((item) => item.messageId === messageId);
    const items = entry.items.filter((item) => item.messageId !== messageId);
    if (items.length === entry.items.length) continue;
    if (dropped?.address && commitCancellation && !deferred) {
      let cancelled = false;
      commitCancellation(`address.cancel:${messageId}`, () => { cancelled = cancelSteeredMessage(botId, messageId, threadId); });
      return cancelled;
    }
    settleChatFollowups([messageId], "cancelled");
    if (items.length === 0) target.delete(threadId);
    else target.set(threadId, { botId: entry.botId, items });
    if (dropped?.address) {
      const cancelled = { ...dropped, botId: entry.botId, threadId };
      addressCancel?.(cancelled);
    }
    changed();
    return true;
  }
  return false;
}

/** The entry leaves first, so a racing settle cannot also dispatch these words; the caller must restore or settle it. */
export function holdSteeredQueue(botId: string, threadId: string, queueId: string): HeldSteerQueue | null {
  const entry = queues.get(threadId);
  if (!entry || entry.botId !== botId || entry.items.some((item) => item.address) || !entry.items.some((item) => item.messageId === queueId)) return null;
  queues.delete(threadId);
  changed();
  return { botId, threadId, items: entry.items };
}

export function restoreHeldSteeredQueue(held: HeldSteerQueue): void {
  const existing = queues.get(held.threadId);
  if (existing && existing.botId !== held.botId) throw new Error("queued task belongs to another bot");
  queues.set(held.threadId, {
    botId: held.botId,
    items: existing ? [...held.items, ...existing.items] : held.items,
  });
  changed();
}

export function settleHeldSteeredQueue(held: HeldSteerQueue): void {
  settleChatFollowups(held.items.map((item) => item.messageId), null);
}

export function _queuedCount(threadId: string): number {
  return queues.get(threadId)?.items.length ?? 0;
}
