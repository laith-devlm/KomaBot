import type { Message } from "../store.ts";
import { resolveCanonicalReference, stripAddressFields, type CanReadReference, type ReadMessage } from "./address-continuity.ts";

export function directReplyText(message: Message, canRead: CanReadReference, read: ReadMessage): string | undefined {
  return message.directReply ? resolveCanonicalReference(message, canRead, read)?.text : undefined;
}

export function projectConversationMessage(message: Message, canRead: CanReadReference, read: ReadMessage): Message {
  const pointer = message?.directReply || message?.canonicalUser;
  const inaccessibleReceipt = message?.threadRef && (message.roomRequest?.phase === "result" || message.tool?.handoffId) && !canRead(message.threadRef.threadId, undefined, undefined, message);
  const inaccessibleRequest = message?.delegatedRequestFrom && !canRead(message.delegatedRequestFrom, undefined, undefined, message);
  if (!pointer && !inaccessibleReceipt && !inaccessibleRequest) return message ? stripAddressFields(message) : message;
  return (pointer && resolveCanonicalReference(message, canRead, read)) || {
    id: message.id, at: message.at, role: message.role, kind: "text", parentId: message.parentId,
    text: "This exchange transcript is unavailable.", textCode: "chat.exchangeUnavailable",
  };
}

export function projectDirectReplies(body: unknown, canRead: CanReadReference, read: ReadMessage): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const record = body as Record<string, unknown>;
  let projected: Record<string, unknown> | undefined;
  for (const key of ["message", "messages", "bot", "bots", "group", "groups"] as const) {
    const value = record[key];
    if (!value || typeof value !== "object") continue;
    const project = key === "message" || key === "messages"
      ? (row: unknown) => projectConversationMessage(row as Message, canRead, read)
      : (entry: unknown) => projectDirectReplies(entry, canRead, read);
    if (Array.isArray(value)) {
      const entries = value.map(project);
      if (entries.some((entry, index) => entry !== value[index])) (projected ??= { ...record })[key] = entries;
    } else {
      const entry = project(value);
      if (entry !== value) (projected ??= { ...record })[key] = entry;
    }
  }
  return projected ?? body;
}
