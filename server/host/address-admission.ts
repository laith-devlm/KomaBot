// Personal explicit address: one admitted route, one canonical body, one turn per authorized recipient.
import { createHash, randomUUID } from "node:crypto";

import { classifyAddress, type AddressingIntent } from "../../shared/addressing-intent.ts";
import { newId } from "../contracts.ts";
import type { DirectSendInput, DirectSendReceipt } from "../direct-send.ts";
import { canReach, type RosterMember } from "../peer-roster.ts";
import { redactSecretsInText } from "../redact.ts";
import type { AddressActor, AddressViewer, PersonAuthority } from "./person-authority.ts";
import type { PersonalReach } from "./personal-reach.ts";
import type { Message, Store } from "../store.ts";
import type { UsageTrigger } from "../usage-ledger.ts";

/** A bot the admission can name, reach and continue. */
interface AddressBot extends RosterMember {
  threadId: string;
  color: string;
  tasks?: readonly { threadId: string }[];
}

type AddressStore = Pick<Store, "bots" | "bot" | "botByThread" | "messagesFor" | "appendMessage" | "patchMessage" | "branchMessage" | "groupByThread" | "taskByThread" | "onChange" | "activePath">;

interface Recipient {
  botId: string;
  operationId: string;
  phase: "refused" | "accepted" | "started" | "complete";
  error?: string;
  threadId?: string;
  userRefId?: string;
  answerId?: string;
  generation?: string;
  turnId?: string;
  actorId?: string;
  trigger?: "user" | "owner";
  queueId?: string;
}

interface Route {
  version: 1;
  selected: string[];
  principal: string;
  proof: "session" | "desktop";
  sessionId?: string;
  recipients: Recipient[];
}

/** The edit of an already-addressed user line. A null return leaves the ordinary edit turn. `"denied"` is not that person's route. */
export interface AddressBranchInput {
  botId: string;
  threadId: string;
  source: Message;
  text: string;
  sendId?: string;
  sender?: Message["sender"];
  trigger: UsageTrigger;
  authority?: PersonAuthority;
  replyTo?: Message;
  dataContext?: Message["dataContext"];
  app?: DirectSendInput["app"];
}

/** One queued recipient. `text` is not copied: dispatch reads the canonical row. */
export interface AddressJob {
  botId: string;
  threadId: string;
  rowId?: string;
  replyToId?: string;
  sendId?: string;
  sender?: Message["sender"];
  trigger?: UsageTrigger;
  dataContext?: Message["dataContext"];
  address: AddressStamp;
}

export interface AddressStamp {
  operationId: string;
  sourceThread: string;
  sourceMessageId: string;
  sameThread?: true;
  started?: true;
  generation?: string;
  app?: DirectSendInput["app"];
}

export interface AddressQueueItem {
  messageId: string;
  address?: AddressStamp;
}

/** Where one cross-bot address binds: the source conversation's own durable association for that recipient. */
export interface RecipientThreadInput {
  sourceThread: string;
  botId: string;
  anchor: { id: string; name: string };
  /** The admission's own destination checks, so a stale pin or a closed lane is skipped, not refused. */
  validDestination(threadId: string): boolean;
  /** Collect a thread this call created, so a failed admission commits no ghost task. */
  created(threadId: string): void;
}

export interface AddressSpeechDeps {
  store: AddressStore;
  /** Finds or opens an associated task without changing the recipient?s selected conversation. */
  recipientThread(input: RecipientThreadInput): string | null;
  /** Removes a thread this admission created, called when its commit fails so no ghost task is left discoverable. */
  forgetThread(botId: string, threadId: string): void;
  keepThread?(threadId: string): void;
  mayReach?(source: string, destination: string): boolean;
  startTurn(botId: string, text: string, opts?: {
    threadId?: string;
    userMessage?: Message;
    sender?: Message["sender"];
    trigger?: UsageTrigger;
    replyTo?: Message;
    addressedSpeech?: true;
    addressActor?: AddressActor;
    allowRoomTurnElsewhere?: boolean;
    dataContext?: Message["dataContext"];
    app?: DirectSendInput["app"];
    claimUserMessage?: (generation: string) => Message;
    beforeProvider?: () => void;
    onProviderTurn?: (turnId: string) => void;
    onTurnSettled?: (outcome?: { ok: boolean; text?: string }) => void;
  }): Promise<Message>;
  personalReach: Pick<PersonalReach, "hides" | "reaches">;
  cloudTeam: boolean;
  privateTo(threadId: string): string | null;
  holds(actor: AddressActor): boolean;
  afterCommit?(action: () => void): void;
  permits(input: AddressActor & { sourceThread: string; destinationThread: string; requestMessageId: string; replyToId?: string }): boolean;
  quote(threadId: string, message: Message, actor: AddressActor): Message | undefined;
  running?(threadId: string, generation: string): boolean;
  stop?(botId: string, threadId: string, generation: string): void;
  enqueue?(job: AddressJob): { id: string };
  cancelQueue?(botId: string, queueId: string): boolean;
  releaseQueue?(botId: string, queueId: string): void;
  markStarted?(queueId: string, generation: string): void;
  watchCancel?(fn: (item: AddressQueueItem & { botId: string; threadId: string }) => void): void;
  afterQueue?(): void | Promise<void>;
  /** One SQLite receipt around the source row, its pointer and its queue row. Tests omit it and run `work` inline. */
  commit?<T>(key: string, work: () => T): T;
  patchTask?(botId: string, threadId: string, patch: { rewound: true }): void;
}

type Audience = { kind: "shared" } | { kind: "personal" } | { kind: "person"; id: string };
type Carry = { text: string; dataContext?: Message["dataContext"]; app?: DirectSendInput["app"]; via?: DirectSendInput["via"] };
type Drain = "done" | "retry" | "keep";

const UNAVAILABLE = "that bot is unavailable";
const NOT_SHARED = "that bot isn't shared in this chat";
const NO_CONVERSATION = "that bot's conversation isn't available";
const AUDIENCE = "this chat can't address another bot";
const UNFINISHED = "the answer did not finish";
const NO_TEXT = "the answer had no text";
const SECRET = "this message includes a secret this address can't carry";
const PAYLOAD = "this address can't carry that payload";
const CALL = "this address can't carry a live call";
const CANCELLED = "this reply was cancelled because the message was edited";
const MOVED = "this reply was cancelled because the conversation moved";
const KNOWN = new Set([UNAVAILABLE, NOT_SHARED, NO_CONVERSATION, AUDIENCE, UNFINISHED, NO_TEXT, SECRET, PAYLOAD, CALL, CANCELLED, MOVED]);

/** The provider call was refused before it started. The prompt was not sent. */
export class AddressDenied extends Error {
  readonly code = "address_denied";
  constructor(message: string) { super(message); this.name = "AddressDenied"; }
}

/** One operation is one source thread, request, recipient and branch. A retry of that four-tuple repeats it. */
function operationId(sourceThread: string, requestKey: string, recipientId: string, branchKey: string): string {
  return createHash("sha256").update(`address\0${sourceThread}\0${requestKey}\0${recipientId}\0${branchKey}`).digest("hex").slice(0, 32);
}

function busyError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: string }).code === "thread_busy");
}

function knownReason(text: string | undefined, fallback: string): string {
  return text && KNOWN.has(text) ? text : fallback;
}

/**
 * Admits an explicit personal address before any provider call.
 * The generation is stored before that call. A started route is never sent again.
 */
export function createAddressSpeech(deps: AddressSpeechDeps) {
  const { store } = deps;
  const running = new Set<string>();
  const open = new Set<string>();

  const audienceOf = (threadId: string): Audience => {
    if (store.groupByThread(threadId)) return { kind: "shared" };
    const person = deps.privateTo(threadId);
    if (person) return { kind: "person", id: person };
    return deps.cloudTeam ? { kind: "shared" } : { kind: "personal" };
  };
  const audiencesMatch = (left: Audience, right: Audience): boolean => {
    if (left.kind === "shared" || right.kind === "shared") return false;
    if (left.kind === "personal" && right.kind === "personal") return true;
    return left.kind === "person" && right.kind === "person" && left.id === right.id;
  };
  const keyOf = (threadId: string, messageId: string) => `${threadId}\0${messageId}`;
  const watch = (threadId: string, message: Message) => {
    const key = keyOf(threadId, message.id);
    const live = message.addressRoute?.recipients.some((one) => one.phase === "accepted" || one.phase === "started");
    if (live) open.add(key);
    else open.delete(key);
  };
  const readRoute = (threadId: string, messageId: string) => {
    const message = store.messagesFor(threadId).find((one) => one.id === messageId);
    return message?.addressRoute ? { message, route: message.addressRoute as Route } : null;
  };
  const updateRecipient = (threadId: string, messageId: string, operation: string, patch: Partial<Recipient>) => {
    const current = readRoute(threadId, messageId);
    if (!current) return null;
    const recipients = current.route.recipients.map((one) => one.operationId === operation ? { ...one, ...patch } : one);
    const next = store.patchMessage(threadId, messageId, { addressRoute: { ...current.route, recipients } });
    if (next) {
      const publish = () => watch(threadId, next);
      if (deps.afterCommit) deps.afterCommit(publish);
      else publish();
    }
    return next;
  };
  const peers = () => store.bots.map((bot) => ({ id: bot.id, name: bot.name }));
  const refuse = (id: string, operation: string, error: string, actorId?: string): Recipient =>
    ({ botId: id, operationId: operation, phase: "refused", error, ...(actorId ? { actorId } : {}) });
  /** Who may be addressed at all, before any destination exists: no side effects here. */
  const admitBot = (anchor: AddressBot, id: string, audience: Audience, sourceThread: string): string | null => {
    const target = store.bot(id);
    if (!target) return "no such bot";
    if (target.hidden || (target.id !== anchor.id && deps.personalReach.hides(anchor, target))) return UNAVAILABLE;
    if (target.id !== anchor.id) {
      const allowed = audience.kind === "person"
        ? deps.personalReach.reaches(anchor, target, sourceThread)
        : audience.kind === "personal" && canReach(anchor, target);
      if (!allowed) return NOT_SHARED;
    }
    return null;
  };
  /** One task of `botId` the route may write in: present, not archived, not a room, and the same audience as the source. */
  const destinationProblem = (botId: string, destination: string, audience: Audience, sourceThread: string, dispatch = true): string | null => {
    const task = store.taskByThread(botId, destination);
    if (!task || (dispatch && task.archivedAt !== undefined) || store.groupByThread(destination)) return NO_CONVERSATION;
    if (deps.mayReach?.(sourceThread, destination) === false) return NOT_SHARED;
    if (!audiencesMatch(audience, audienceOf(destination))) return AUDIENCE;
    return null;
  };
  const admitOne = (anchor: AddressBot, id: string, audience: Audience, sourceThread: string, operation: string, input: Carry, created: (threadId: string) => void, actorId?: string): Recipient => {
    const botProblem = admitBot(anchor, id, audience, sourceThread);
    if (botProblem) return refuse(id, operation, botProblem, actorId);
    // Payload, secrets and live calls are judged before any thread is opened, so a refused recipient creates none.
    if (input.via === "call") return refuse(id, operation, CALL, actorId);
    if (redactSecretsInText(input.text) !== input.text) return refuse(id, operation, SECRET, actorId);
    if (id !== anchor.id && (input.dataContext || input.app)) return refuse(id, operation, PAYLOAD, actorId);
    // The selected primary stays on the task the person wrote in. Another bot binds to its own scoped conversation.
    const destination = id === anchor.id ? sourceThread
      : deps.recipientThread({
        sourceThread, botId: id, anchor: { id: anchor.id, name: anchor.name },
        validDestination: (threadId) => destinationProblem(id, threadId, audience, sourceThread) === null,
        created,
      });
    if (!destination) return refuse(id, operation, NO_CONVERSATION, actorId);
    const problem = destinationProblem(id, destination, audience, sourceThread);
    if (problem) return refuse(id, operation, problem, actorId);
    return { botId: id, operationId: operation, phase: "accepted", threadId: destination, ...(actorId ? { actorId } : {}) };
  };
  const sessionOwns = (principal: string, proof: "session" | "desktop", threadId: string): boolean => {
    if (proof !== "session") return true;
    const person = deps.privateTo(threadId);
    return !person || person === principal;
  };
  /** Validates the destination a route already pinned, never recalculating one: where the work was bound stays where it runs. */
  const recheck = (sourceThread: string, requestMessageId: string, recipient: Recipient, dispatch = true): string | null => {
    const current = readRoute(sourceThread, requestMessageId);
    if (!current?.route.principal || !current.route.proof) return NOT_SHARED;
    if (!deps.holds(current.route)) return NOT_SHARED;
    if (!recipient.threadId || !sessionOwns(current.route.principal, current.route.proof, sourceThread) || !sessionOwns(current.route.principal, current.route.proof, recipient.threadId)) return NOT_SHARED;
    const anchor = store.botByThread(sourceThread);
    if (!anchor) return UNAVAILABLE;
    const audience = audienceOf(sourceThread);
    const botProblem = admitBot(anchor, recipient.botId, audience, sourceThread);
    if (botProblem) return botProblem;
    if (recipient.botId === anchor.id && recipient.threadId !== sourceThread) return NO_CONVERSATION;
    const problem = destinationProblem(recipient.botId, recipient.threadId, audience, sourceThread, dispatch);
    if (problem) return problem;
    if (!deps.permits({
      principal: current.route.principal, proof: current.route.proof, sessionId: current.route.sessionId, sourceThread, destinationThread: recipient.threadId, requestMessageId, replyToId: current.message.replyToId,
    })) return NOT_SHARED;
    return null;
  };
  const boundAnswer = (recipient: Recipient): Message | undefined => {
    if (!recipient.threadId || !recipient.turnId || !recipient.userRefId || !recipient.generation) return undefined;
    return [...store.messagesFor(recipient.threadId)].reverse().find((message) =>
      message.role === "bot" && message.kind === "text" && message.turnId === recipient.turnId
      && !message.from && !message.directReply && !message.canonicalUser);
  };
  const project = (sourceThread: string, messageId: string, operation: string, recipient: Recipient, answer: Message) => {
    if (!store.activePath(sourceThread).some((message) => message.id === messageId)) {
      updateRecipient(sourceThread, messageId, operation, { phase: "complete", error: MOVED });
      return;
    }
    if (recipient.threadId && recipient.threadId !== sourceThread
      && !store.messagesFor(sourceThread).some((message) => message.addressOperationId === operation)) {
      const bot = store.bot(recipient.botId);
      if (!bot) {
        updateRecipient(sourceThread, messageId, operation, { phase: "complete", error: UNAVAILABLE });
        return;
      }
      store.appendMessage(sourceThread, {
        role: "bot", kind: "text", addressedSpeech: true, addressOperationId: operation, requestMessageId: messageId,
        from: { botId: bot.id, name: bot.name, color: bot.color },
        directReply: { sourceThreadId: sourceThread, threadId: recipient.threadId, messageId: answer.id },
        threadRef: { botId: bot.id, threadId: recipient.threadId, title: store.taskByThread(bot.id, recipient.threadId)?.title ?? bot.name },
      });
    }
    updateRecipient(sourceThread, messageId, operation, { phase: "complete", answerId: answer.id, error: undefined });
  };
  const finish = (source: string, request: string, recipient: Recipient, queueId?: string, answer?: Message, error?: string) => {
    commit(`address.finish:${recipient.operationId}`, () => {
      if (answer) project(source, request, recipient.operationId, recipient, answer);
      else updateRecipient(source, request, recipient.operationId, { phase: "complete", error });
      if (queueId) deps.releaseQueue?.(recipient.botId, queueId);
    });
    const advance = () => queueMicrotask(() => { void deps.afterQueue?.(); });
    if (deps.afterCommit) deps.afterCommit(advance);
    else advance();
  };
  const settle = (sourceThread: string, messageId: string, operation: string, queueId: string | undefined, outcome?: { ok: boolean; text?: string }) => {
    const current = readRoute(sourceThread, messageId);
    const recipient = current?.route.recipients.find((one) => one.operationId === operation);
    if (!current || !recipient || recipient.phase === "complete" || recipient.phase === "refused" || !recipient.threadId) return;
    if (outcome && outcome.ok === false) {
      finish(sourceThread, messageId, recipient, queueId, undefined, knownReason(outcome.text, UNFINISHED));
      return;
    }
    const denial = recheck(sourceThread, messageId, recipient);
    if (denial && !recipient.turnId) {
      finish(sourceThread, messageId, recipient, queueId, undefined, denial);
      return;
    }
    const answer = boundAnswer(recipient);
    if (!answer?.turnTerminal) return;
    if (denial || answer.turnSucceeded !== true) {
      finish(sourceThread, messageId, recipient, queueId, undefined, denial ?? UNFINISHED);
      return;
    }
    if (!answer.text?.trim()) {
      finish(sourceThread, messageId, recipient, queueId, undefined, NO_TEXT);
      return;
    }
    finish(sourceThread, messageId, recipient, queueId, answer);
  };
  const quoted = (sourceThread: string, message: Message): Message | undefined => {
    const route = message.addressRoute as Route | undefined;
    if (!message.replyToId || !route?.principal || !route.proof) return undefined;
    const reply = store.messagesFor(sourceThread).find((one) => one.id === message.replyToId);
    return reply && deps.quote(sourceThread, reply, route);
  };
  const pointerFor = (sourceThread: string, message: Message, recipient: Recipient, destination: string): Message => {
    const existing = recipient.userRefId
      ? store.messagesFor(destination).find((one) => one.id === recipient.userRefId)
      : store.messagesFor(destination).find((one) => one.role === "user" && one.sendId === recipient.operationId && one.canonicalUser);
    if (existing) return existing;
    return store.appendMessage(destination, {
      role: "user", kind: "text", sendId: recipient.operationId, sender: message.sender,
      canonicalUser: {
        threadId: sourceThread, messageId: message.id, homeThreadId: destination,
        ...(message.replyToId ? { replyToId: message.replyToId } : {}),
      },
    });
  };
  const launch = async (sourceThread: string, messageId: string, recipient: Recipient, queueId: string, carryInput?: Carry): Promise<Drain> => {
    const current = readRoute(sourceThread, messageId);
    if (!current?.message.text || recipient.phase !== "accepted" || running.has(recipient.operationId)) return "done";
    const bot = store.bot(recipient.botId);
    const destination = recipient.threadId;
    if (!bot || !destination) return "done";
    const denial = recheck(sourceThread, messageId, recipient);
    if (denial) {
      finish(sourceThread, messageId, recipient, queueId, undefined, denial);
      return "done";
    }
    running.add(recipient.operationId);
    let claimed = false;
    const operation = recipient.operationId;
    const sameThread = destination === sourceThread;
    const replyTo = quoted(sourceThread, current.message);
    const trigger = recipient.trigger ? { kind: recipient.trigger } as UsageTrigger : { kind: "user" as const };
    try {
      try {
        await deps.startTurn(bot.id, current.message.text, {
          threadId: destination, addressedSpeech: true, addressActor: current.route, sender: current.message.sender, trigger,
          ...(replyTo ? { replyTo } : {}),
          ...(sameThread && current.message.dataContext ? { dataContext: current.message.dataContext } : {}),
          ...(sameThread && carryInput?.app ? { app: carryInput.app } : {}),
          ...(sameThread ? { allowRoomTurnElsewhere: true } : {}),
          claimUserMessage: (generation) => {
            const fresh = readRoute(sourceThread, messageId)?.route.recipients.find((one) => one.operationId === operation);
            if (fresh?.phase !== "accepted") throw new AddressDenied(CANCELLED);
            const reason = recheck(sourceThread, messageId, fresh);
            if (reason) throw new AddressDenied(reason);
            let row: Message = current.message;
            commit(`address.start:${operation}`, () => {
              if (!sameThread) row = pointerFor(sourceThread, current.message, fresh, destination);
              updateRecipient(sourceThread, messageId, operation, { phase: "started", generation, threadId: destination, userRefId: row.id });
              deps.markStarted?.(queueId, generation);
            });
            claimed = true;
            return row;
          },
          beforeProvider: () => {
            const fresh = readRoute(sourceThread, messageId)?.route.recipients.find((one) => one.operationId === operation);
            if (!fresh || fresh.phase === "complete" || fresh.phase === "refused") throw new AddressDenied(CANCELLED);
            const again = recheck(sourceThread, messageId, fresh);
            if (again || (replyTo && quoted(sourceThread, current.message)?.text !== replyTo.text)) throw new AddressDenied(again ?? NOT_SHARED);
          },
          onProviderTurn: (turnId) => { updateRecipient(sourceThread, messageId, operation, { turnId }); },
          onTurnSettled: (outcome) => settle(sourceThread, messageId, operation, queueId, outcome),
        });
      } catch (error) {
        if (!claimed && busyError(error)) return "retry";
        const reason = error instanceof AddressDenied ? error.message : claimed ? UNFINISHED : UNAVAILABLE;
        finish(sourceThread, messageId, recipient, queueId, undefined, knownReason(reason, claimed ? UNFINISHED : UNAVAILABLE));
        return "done";
      }
      return claimed ? "keep" : "done";
    } finally {
      running.delete(operation);
    }
  };
  const reconcile = (sourceThread: string, messageId: string, recipient: Recipient, queueId: string): Drain => {
    if (recipient.phase === "complete" || recipient.phase === "refused") return "done";
    if (recipient.threadId && recipient.generation && deps.running?.(recipient.threadId, recipient.generation)) return "keep";
    const again = recheck(sourceThread, messageId, recipient);
    const answer = boundAnswer(recipient);
    if (again && !recipient.turnId) {
      finish(sourceThread, messageId, recipient, queueId, undefined, again);
      return "done";
    }
    if (answer?.turnTerminal && answer.turnSucceeded === true && answer.text?.trim() && !again) {
      finish(sourceThread, messageId, recipient, queueId, answer);
      return "done";
    }
    // Started, and this process is not running it. A delivered prompt cannot be recalled and is not sent again.
    const reason = again && recipient.turnId ? again : answer?.turnTerminal && answer.turnSucceeded === true ? NO_TEXT : UNFINISHED;
    finish(sourceThread, messageId, recipient, queueId, undefined, reason);
    return "done";
  };
  const remembered = (admitted: Recipient, trigger: UsageTrigger): Recipient =>
    trigger.kind === "user" || trigger.kind === "owner" ? { ...admitted, trigger: trigger.kind } : admitted;
  const commit = <T>(key: string, work: () => T): T => deps.commit ? deps.commit(key, work) : work();
  const supersede = (threadId: string, message: Message) => {
    const route = message.addressRoute as Route | undefined;
    if (!route) return;
    const anchor = store.botByThread(threadId);
    if (anchor) deps.patchTask?.(anchor.id, threadId, { rewound: true });
    for (const recipient of route.recipients) {
      if (recipient.phase !== "accepted" && recipient.phase !== "started") continue;
      const cancelled = recipient.queueId && deps.cancelQueue?.(recipient.botId, recipient.queueId);
      if (!cancelled && recipient.phase === "started" && recipient.generation && recipient.threadId) deps.stop?.(recipient.botId, recipient.threadId, recipient.generation);
      if (recipient.threadId && recipient.threadId !== threadId) deps.patchTask?.(recipient.botId, recipient.threadId, { rewound: true });
    }
    const recipients = route.recipients.map((one) => one.phase === "accepted" || one.phase === "started"
      ? { ...one, phase: "complete" as const, error: CANCELLED } : one);
    const next = store.patchMessage(threadId, message.id, { addressRoute: { ...route, recipients } });
    if (next) {
      const publish = () => watch(threadId, next);
      if (deps.afterCommit) deps.afterCommit(publish);
      else publish();
    }
  };
  const enqueueRecipient = (sourceThread: string, message: Message, recipient: Recipient, input: Carry): Recipient => {
    if (recipient.phase !== "accepted" || !recipient.threadId || !deps.enqueue) return recipient;
    const onSource = recipient.threadId === sourceThread;
    const same = onSource ? { sameThread: true as const } : {};
    const app = onSource && input.app ? { app: input.app } : {};
    const queued = deps.enqueue({
      botId: recipient.botId, threadId: recipient.threadId, ...(onSource ? { rowId: message.id } : {}), replyToId: message.replyToId, sendId: message.sendId,
      sender: message.sender, trigger: recipient.trigger ? { kind: recipient.trigger } : undefined,
      ...(onSource && input.dataContext ? { dataContext: input.dataContext } : {}),
      address: { operationId: recipient.operationId, sourceThread, sourceMessageId: message.id, ...same, ...app },
    });
    return { ...recipient, queueId: queued.id, ...(onSource ? { userRefId: message.id } : {}), threadId: recipient.threadId };
  };

  function routeRecipient(
    anchor: AddressBot, id: string, audience: Audience, source: string, requestId: string, key: string, input: Carry,
    authority: PersonAuthority, created: Map<string, string>, replyToId: string | undefined, actorId: string | undefined, trigger: UsageTrigger,
  ): Recipient {
    let opened: string | undefined;
    const recipient = remembered(admitOne(anchor, id, audience, source, operationId(source, key, id, requestId), input,
      (threadId) => { opened = threadId; created.set(threadId, id); }, actorId), trigger);
    const denial = recipient.phase === "accepted" ? recheckDraft(authority, source, requestId, recipient, replyToId) : recipient.error;
    if (!denial) { if (opened) deps.keepThread?.(opened); return recipient; }
    if (opened) { deps.forgetThread(id, opened); created.delete(opened); }
    return refuse(id, recipient.operationId, denial, actorId);
  }

  async function accept(input: DirectSendInput, anchor: { id: string }): Promise<DirectSendReceipt | null> {
    const authority = input.authority;
    if (!authority || !input.addressing) return null;
    const sourceThread = input.threadId;
    const audience = audienceOf(sourceThread);
    if (audience.kind === "shared") return null;
    if (input.sendId) {
      const prior = store.messagesFor(sourceThread).find((message) => message.role === "user" && message.sendId === input.sendId);
      if (prior) return receipt(sourceThread, prior, authority);
    }
    const decision = classifyAddress(input.text, input.addressing, peers());
    if (decision.kind !== "speak") return null;
    if (!deps.holds(authority) || !deps.permits({ ...authority, sourceThread, destinationThread: sourceThread, requestMessageId: "" })) throw Object.assign(new Error(NOT_SHARED), { status: 403 });
    const anchorBot = store.bot(anchor.id);
    if (!anchorBot) return null;
    const requestKey = input.sendId ?? randomUUID();
    const messageId = newId();
    let message: Message | null = null;
    const created = new Map<string, string>();
    try {
      commit(`address.admit:${messageId}`, () => {
        const drafted: Message = {
          id: messageId, at: Date.now(), role: "user", kind: "text", text: input.text, replyToId: input.replyTo?.id, sendId: input.sendId, sender: input.sender,
          ...(input.dataContext ? { dataContext: input.dataContext } : {}),
        };
        const recipients = decision.recipients.map((id) => routeRecipient(anchorBot, id, audience, sourceThread, messageId,
          requestKey, input, authority, created, input.replyTo?.id, input.sender?.id, input.trigger));
        const queued = recipients.map((recipient) => recipient.phase === "accepted" ? enqueueRecipient(sourceThread, drafted, recipient, input) : recipient);
        message = store.appendMessage(sourceThread, {
          id: messageId, role: "user", kind: "text", text: input.text, replyToId: input.replyTo?.id, sendId: input.sendId, sender: input.sender,
          ...(input.dataContext ? { dataContext: input.dataContext } : {}),
          addressRoute: { version: 1, selected: input.addressing!.recipients, principal: authority.principal, proof: authority.proof, sessionId: authority.sessionId, recipients: queued },
        });
      });
    } catch (error) {
      for (const [threadId, botId] of created) deps.forgetThread(botId, threadId);
      throw error;
    }
    if (message) watch(sourceThread, message);
    await deps.afterQueue?.();
    return receipt(sourceThread, store.messagesFor(sourceThread).find((one) => one.id === messageId) ?? message!, authority);
  }

  function recheckDraft(authority: PersonAuthority, sourceThread: string, requestMessageId: string, recipient: Recipient, replyToId?: string): string | null {
    if (!recipient.threadId) return NO_CONVERSATION;
    if (!deps.holds(authority)) return NOT_SHARED;
    if (!sessionOwns(authority.principal, authority.proof, sourceThread) || !sessionOwns(authority.principal, authority.proof, recipient.threadId)) return NOT_SHARED;
    if (!deps.permits({ principal: authority.principal, proof: authority.proof, sessionId: authority.sessionId, sourceThread, destinationThread: recipient.threadId, requestMessageId, replyToId })) return NOT_SHARED;
    return null;
  }

  async function branch(input: AddressBranchInput): Promise<DirectSendReceipt | null | "denied"> {
    const existing = input.source.addressRoute as Route | undefined;
    if (!existing) return null;
    const authority = input.authority;
    if (!authority || !deps.holds(authority) || existing.principal !== authority.principal || existing.proof !== authority.proof || existing.sessionId !== authority.sessionId) return "denied";
    const audience = audienceOf(input.threadId);
    if (audience.kind === "shared" || !deps.permits({ ...authority, sourceThread: input.threadId, destinationThread: input.threadId, requestMessageId: input.source.id })) return "denied";
    const intent: AddressingIntent = { version: 1, recipients: existing.selected };
    const decision = classifyAddress(input.text, intent, peers());
    const anchorBot = store.bot(input.botId);
    if (!anchorBot) return null;
    let siblingId: string | null;
    const created = new Map<string, string>();
    try {
      siblingId = commit(`address.branch:${input.source.id}:${input.sendId ?? input.text}`, () => {
        supersede(input.threadId, input.source);
        if (decision.kind !== "speak") return null;
        const sibling = store.branchMessage(input.threadId, input.source.id, input.text, input.sendId, input.sender ?? input.source.sender, input.dataContext);
        if (!sibling) throw new Error("addressed edit source is missing");
        const requestKey = input.sendId ?? sibling.id;
        const drafted: Message = { ...sibling, id: sibling.id, text: input.text, replyToId: input.source.replyToId, sender: input.sender ?? input.source.sender };
        const carry: Carry = { text: input.text, dataContext: input.dataContext, app: input.app };
        const recipients = decision.recipients.map((id) => enqueueRecipient(input.threadId, drafted,
          routeRecipient(anchorBot, id, audience, input.threadId, sibling.id, requestKey, carry, authority, created,
            input.source.replyToId, input.sender?.id ?? input.source.sender?.id, input.trigger), carry));
        store.patchMessage(input.threadId, sibling.id, {
          addressRoute: { version: 1, selected: intent.recipients, principal: authority.principal, proof: authority.proof, sessionId: authority.sessionId, recipients },
          ...(input.dataContext ? { dataContext: input.dataContext } : {}),
        });
        return sibling.id;
      });
    } catch (error) {
      for (const [threadId, botId] of created) deps.forgetThread(botId, threadId);
      throw error;
    }
    if (siblingId === null) return null;
    const saved = typeof siblingId === "string" ? readRoute(input.threadId, siblingId) : null;
    if (!saved || saved.message.text !== input.text) return "denied";
    watch(input.threadId, saved.message);
    await deps.afterQueue?.();
    const current = readRoute(input.threadId, siblingId);
    return current ? receipt(input.threadId, current.message, authority) : "denied";
  }

  async function dispatchQueued(item: AddressQueueItem): Promise<Drain> {
    const stamp = item.address;
    if (!stamp) return "done";
    const current = readRoute(stamp.sourceThread, stamp.sourceMessageId);
    const recipient = current?.route.recipients.find((one) => one.operationId === stamp.operationId);
    if (!current || !recipient || recipient.phase === "complete" || recipient.phase === "refused") return "done";
    watch(stamp.sourceThread, current.message);
    if (recipient.phase === "started" || stamp.started) return reconcile(stamp.sourceThread, current.message.id, recipient, item.messageId);
    const app = stamp.app;
    return launch(stamp.sourceThread, current.message.id, recipient, item.messageId, app || current.message.dataContext
      ? { text: current.message.text ?? "", ...(current.message.dataContext ? { dataContext: current.message.dataContext } : {}), ...(app ? { app } : {}) }
      : undefined);
  }

  function allows(sourceThread: string, destinationThread: string, row?: Message, reference?: Message): boolean {
    const route = row?.addressRoute as Route | undefined;
    if (!route || !row) return false;
    const recipient = route.recipients.find((one) => one.threadId === destinationThread);
    if (!recipient || recheck(sourceThread, row.id, recipient, false) !== null) return false;
    if (reference?.canonicalUser) return recipient.userRefId === reference.id;
    if (reference?.directReply) return reference.addressOperationId === recipient.operationId && reference.directReply.messageId === recipient.answerId;
    return true;
  }

  function shown(row: Message | undefined, viewer: AddressViewer): boolean {
    const route = row?.addressRoute;
    return Boolean(route?.principal && route.proof && deps.holds(route as Route) &&
      (route.proof === "desktop" ? viewer.desktop === true : viewer.principal === route.principal));
  }

  function summary(message: Message, sourceThread: string, viewer: AddressViewer): { addressed?: NonNullable<Extract<DirectSendReceipt, { message: Message }>["addressed"]> } {
    const route = message.addressRoute;
    if (!route?.principal || !route.proof || !shown(message, viewer) || !deps.permits({ ...route, principal: route.principal, proof: route.proof, sourceThread, destinationThread: sourceThread, requestMessageId: message.id })) return {};
    return { addressed: route.recipients.flatMap((recipient) => {
      const failed = recipient.phase === "refused" || (recipient.phase === "complete" && Boolean(recipient.error));
      if (recipient.threadId && recheck(sourceThread, message.id, recipient, false) !== null) return [];
      return [{
        botId: recipient.botId, ok: !failed,
        ...(recipient.error ? { error: recipient.error } : {}),
        ...(recipient.threadId && !failed ? { threadId: recipient.threadId } : {}),
      }];
    }) };
  }

  function projectReceipt(body: unknown, viewer: AddressViewer): unknown {
    if (!body || typeof body !== "object" || !("addressed" in body) || !("message" in body)) return body;
    const { addressed: _addressed, message, ...rest } = body as { addressed: unknown; message: Message; threadId?: string };
    return { ...rest, message, ...(rest.threadId && message ? summary(message, rest.threadId, viewer) : {}) };
  }

  function receipt(threadId: string, message: Message, authority: PersonAuthority): DirectSendReceipt {
    const viewer = { principal: authority.principal, desktop: authority.proof === "desktop" };
    return { ok: true, threadId, message, ...summary(message, threadId, viewer) };
  }

  deps.watchCancel?.((item) => {
    const stamp = item.address;
    if (!stamp) return;
    const current = readRoute(stamp.sourceThread, stamp.sourceMessageId);
    const recipient = current?.route.recipients.find((one) => one.operationId === stamp.operationId);
    if (!current || !recipient || recipient.phase === "complete" || recipient.phase === "refused") return;
    finish(stamp.sourceThread, current.message.id, recipient, undefined, undefined, CANCELLED);
    if (recipient.phase === "started" && recipient.generation && recipient.threadId) deps.stop?.(recipient.botId, recipient.threadId, recipient.generation);
  });
  store.onChange?.((change) => {
    if ((change.type !== "message" && change.type !== "message.patch") || !("message" in change)) return;
    const row = change.message;
    if (!row || row.role !== "bot" || row.kind !== "text" || !row.turnId || row.turnTerminal !== true || row.turnSucceeded === undefined) return;
    const home = change.threadId;
    for (const key of Array.from(open)) {
      const split = key.indexOf("\0");
      const threadId = key.slice(0, split);
      const messageId = key.slice(split + 1);
      const message = store.messagesFor(threadId).find((one) => one.id === messageId);
      const recipient = message?.addressRoute?.recipients.find((one) =>
        one.turnId === row.turnId && one.threadId === home && (one.phase === "accepted" || one.phase === "started"));
      if (!message || !recipient) continue;
      if (row.turnSucceeded === true) settle(threadId, message.id, recipient.operationId, recipient.queueId, { ok: true });
      else finish(threadId, message.id, recipient, recipient.queueId, undefined, UNFINISHED);
    }
  });
  function activity(source: string, viewer: AddressViewer, visible: (thread: string) => boolean) {
    return [...open].flatMap((key) => {
      const split = key.indexOf("\0");
      if (key.slice(0, split) !== source) return [];
      const current = readRoute(source, key.slice(split + 1));
      if (!current || !shown(current.message, viewer)) return [];
      return current.route.recipients.flatMap((recipient) => {
        const threadId = recipient.threadId;
        if (!threadId || threadId === source || !visible(threadId) ||
          (recipient.phase !== "accepted" && recipient.phase !== "started") ||
          recheck(source, current.message.id, recipient)) return [];
        const bot = store.bot(recipient.botId);
        if (!bot) return [];
        return [{ id: recipient.operationId, parentId: current.message.id, threadId, botId: bot.id, botName: bot.name,
          status: recipient.phase === "started" ? "running" : "queued", turnId: recipient.turnId, queueId: recipient.queueId,
          canStop: Boolean(recipient.queueId) }];
      });
    });
  }

  return { accept, branch, dispatchQueued, allows, shown, summary, projectReceipt, activity };
}

export type AddressSpeech = ReturnType<typeof createAddressSpeech>;
