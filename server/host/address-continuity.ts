// Canonical pointers: one stored body, shown elsewhere only while both threads stay readable.
import { contextText } from "../delta-context.ts";
import { redactSecretsInText } from "../redact.ts";
import type { Message } from "../store.ts";
import { promptWithReply, replyTargetIn, type ReplyTarget } from "../replies.ts";
import type { RequestAuth } from "../request-auth.ts";
import { addressViewer, type AddressViewer } from "./person-authority.ts";

export type ReadMessage = (threadId: string, messageId: string) => Message | null;
export type CanReadReference = (threadId: string, origin?: Message, destination?: string, reference?: Message) => boolean;

/** Drops route and pointer fields so a client payload cannot carry another thread's id. */
export function stripAddressFields<T extends Partial<Message>>(message: T): T {
  if (!message.addressRoute && !message.roomRoute && !message.canonicalUser && message.addressOperationId === undefined
    && message.addressedSpeech !== true && !message.directReply && !message.coordinatedAnswer && !message.delegatedRequestFrom) return message;
  const { addressRoute: _route, roomRoute: _room, canonicalUser: _user, addressOperationId: _operation, addressedSpeech: _speech, directReply: _reply, coordinatedAnswer: _assignment, delegatedRequestFrom: _delegator, ...rest } = message;
  return rest as T;
}

export function resolveCanonicalReference(message: Message, canRead: CanReadReference, read: ReadMessage): Message | undefined {
  const pointer = message.canonicalUser;
  const reply = message.directReply;
  if (Boolean(pointer) === Boolean(reply)) return undefined;
  const sourceThread = pointer?.threadId ?? reply?.sourceThreadId;
  const destination = pointer?.homeThreadId ?? reply?.threadId;
  const targetId = pointer?.messageId ?? reply?.messageId;
  if (typeof sourceThread !== "string" || !sourceThread || typeof destination !== "string" || !destination ||
    typeof targetId !== "string" || !targetId || targetId === message.id || !canRead(sourceThread) || !canRead(destination)) return undefined;
  if (message.kind !== "text" || message.role !== (pointer ? "user" : "bot")) return undefined;
  const addressed = Boolean(pointer) || message.addressedSpeech === true;
  if (!addressed && !canRead(sourceThread, undefined, destination, message)) return undefined;
  const originId = pointer?.messageId ?? message.requestMessageId;
  const origin = addressed && typeof originId === "string" && originId ? read(sourceThread, originId) : undefined;
  if (addressed && (!origin || origin.id !== originId || origin.role !== "user" || origin.kind !== "text" || origin.directReply || origin.canonicalUser || !canRead(sourceThread, origin, destination, message))) return undefined;
  const target = pointer ? origin : read(destination, targetId);
  if (!target || target.id !== targetId || target.kind !== "text" || target.canonicalUser || target.directReply) return undefined;
  if (reply && (!message.from || (!addressed && message.roomRequest?.phase !== "result") || target.role !== "bot" ||
    !target.turnTerminal || !target.turnSucceeded || (target.coordinatedAnswer && !addressed && target.coordinatedAnswer !== message.roomRequest?.id) || (target.from && target.from.botId !== message.from.botId))) return undefined;
  if (target.text !== undefined && typeof target.text !== "string") return undefined;
  if (target.attachments && (!Array.isArray(target.attachments) || target.attachments.some((file) => !file || typeof file.path !== "string"))) return undefined;
  const text = redactSecretsInText(target.text ?? "");
  if (!text.trim() && !target.attachments?.length) return undefined;
  const attachments = target.attachments?.map((file) => "text" in file && typeof file.text === "string"
    ? { ...file, text: redactSecretsInText(file.text) } : file);
  return { ...stripAddressFields(message), text, attachments };
}

export function addressedContextText(message: Message, canRead: CanReadReference, read: ReadMessage): string {
  const visible = resolveCanonicalReference(message, canRead, read);
  if (!visible) return "";
  const pointer = message.canonicalUser;
  const quote = pointer?.replyToId && read(pointer.threadId, pointer.replyToId);
  if (!quote || quote.id !== pointer?.replyToId || quote.id === pointer.messageId || !canRead(pointer.threadId, undefined, undefined, quote)) return contextText(visible);
  const target = quote.canonicalUser || quote.directReply ? resolveCanonicalReference(quote, canRead, read) : quote;
  return promptWithReply(contextText(visible), target ? { ...target, text: redactSecretsInText(contextText(target)) } : undefined);
}

const referenceQuote = Symbol("referenceQuote");
export type CanonicalQuote = ReplyTarget & { [referenceQuote]?: () => Message | undefined };

export function isReference(row: Message | undefined | null): boolean {
  return Boolean(row?.canonicalUser || row?.directReply || row?.delegatedRequestFrom);
}

export const withoutCanonicalQuote = (target?: CanonicalQuote) => target?.[referenceQuote] ? undefined : target;

export function assertCurrentQuote(target?: CanonicalQuote): void {
  if (target?.[referenceQuote] && target[referenceQuote]()?.text !== target.text) {
    throw Object.assign(new Error("the message being replied to is no longer available"), { status: 404 });
  }
}

export function createReferenceTargets<V extends { thread(id: string): boolean }>(deps: {
  read: ReadMessage;
  messagesFor(threadId: string): Message[];
  visible(auth: RequestAuth): V;
  reader(visible: V | undefined, viewer: AddressViewer): CanReadReference;
  current(auth: RequestAuth): RequestAuth | undefined;
}) {
  function referenceTarget(threadId: string, message: Message, auth?: RequestAuth): Message | undefined {
    if (!isReference(message)) return message;
    const live = auth && deps.current(auth);
    if (!live) return undefined;
    const visible = deps.visible(live);
    if (!visible.thread(threadId)) return undefined;
    if (message.delegatedRequestFrom) return deps.reader(visible, addressViewer(live))(message.delegatedRequestFrom, undefined, threadId, message) ? stripAddressFields(message) : undefined;
    if (message.canonicalUser?.homeThreadId !== threadId && message.directReply?.sourceThreadId !== threadId) return undefined;
    return resolveCanonicalReference(message, deps.reader(visible, addressViewer(live)), deps.read);
  }

  function resolveReplyTarget(threadId: string, value: unknown, auth?: RequestAuth): CanonicalQuote | undefined {
    const stored = typeof value === "string" && value ? deps.messagesFor(threadId).find((row) => row.id === value) : undefined;
    if (!stored || !isReference(stored)) return replyTargetIn(stored ? [stored] : [], value);
    const read = () => {
      const fresh = deps.read(threadId, stored.id);
      return fresh && isReference(fresh) ? referenceTarget(threadId, fresh, auth) : undefined;
    };
    const canonical = read();
    const result = replyTargetIn(canonical ? [canonical] : [], value);
    return result && { ...result, [referenceQuote]: read };
  }
  function queuedReferenceQuote(threadId: string, id: string | undefined, auth?: RequestAuth): CanonicalQuote | undefined {
    const row = auth && id ? deps.read(threadId, id) : null;
    return row && isReference(row) && referenceTarget(threadId, row, auth) ? resolveReplyTarget(threadId, id, auth) : undefined;
  }
  return { referenceTarget, resolveReplyTarget, queuedReferenceQuote };
}

export function trackReferenceReads(reader: () => CanReadReference) {
  const checks: Array<() => boolean> = [];
  let denied = false;
  return {
    read: ((...args) => {
      const allowed = reader()(...args);
      if (allowed) checks.push(() => reader()(...args));
      else denied = true;
      return allowed;
    }) satisfies CanReadReference,
    denied: () => denied,
    current: () => checks.every((check) => check()),
  };
}
