// The one-to-one transcript a provider reads. Pointer rows resolve through an authorized read or drop out.
import { automationContextText, newestAutomationLines } from "../automation-reports.ts";
import type { ContextMessage } from "../delta-context.ts";
import { isContextMessage } from "../delta-context.ts";
import { digestPromptLine } from "../digest.ts";
import { labelledLine, peerLineText } from "../peer-provenance.ts";
import type { LineLabels } from "../provenance-label.ts";
import { transcriptText, type PersonName } from "../replies.ts";
import type { Message } from "../store.ts";
import { addressedContextText, resolveCanonicalReference, type CanReadReference } from "./address-continuity.ts";

export interface DirectContextDeps {
  messagesFor(threadId: string): Message[];
  userName: PersonName;
  labels: LineLabels;
  teammateReport(requestId: string, botId: string): string;
  peerReplay(message: Message, name: string, text: string): string;
  read(threadId: string, messageId: string): Message | null;
  canRead: CanReadReference;
}

export function buildDirectContext(
  bot: { id: string; name: string },
  threadId: string,
  messages: readonly Message[],
  deps: DirectContextDeps,
): ContextMessage[] {
  const quoteIds = new Set(messages.flatMap((message) => message.replyToId ? [message.replyToId] : []));
  const messagesById = new Map(deps.messagesFor(threadId).filter((message) => quoteIds.has(message.id)).flatMap((message) => {
    if (message.delegatedRequestFrom && !deps.canRead(message.delegatedRequestFrom, undefined, threadId, message)) return [];
    const resolved = message.canonicalUser || message.directReply
      ? resolveCanonicalReference(message, deps.canRead, deps.read) : message;
    return resolved ? [[message.id, resolved] as const] : [];
  }));
  const newestReports = newestAutomationLines(messages);
  return messages.filter(isContextMessage).flatMap((m) => {
    if (m.delegatedRequestFrom && !deps.canRead(m.delegatedRequestFrom, undefined, threadId, m)) return [];
    const pointed = m.canonicalUser || (m.addressedSpeech && m.directReply) ? addressedContextText(m, deps.canRead, deps.read) : undefined;
    // An unreadable pointer is omitted. Every other admitted row stays, including an empty compaction marker.
    if (pointed === "") return [];
    const text = pointed !== undefined ? labelledLine(m, pointed, deps.labels)
      : m.kind === "compaction" ? ""
      : m.roomRequest?.phase === "result" ? deps.teammateReport(m.roomRequest.id, bot.id)
        : m.kind === "digest" && m.digest ? digestPromptLine(m.digest, m.from?.name ?? bot.name)
          : m.peerAsk ? peerLineText(m.peerAsk.name, m.text ?? "", "delivered")
            : m.role !== "user" && m.from ? deps.peerReplay(m, m.from.name, transcriptText(m, messagesById, deps.userName))
              : m.automation ? automationContextText(m.automation, m.at, transcriptText(m, messagesById, deps.userName))
                : labelledLine(m, transcriptText(m, messagesById, deps.userName), deps.labels);
    return [{
      id: m.id,
      role: m.role === "user" ? "user" as const : "assistant" as const,
      text,
      keep: m.roomRequest?.phase === "result" || Boolean(m.peerAsk) || (m.role !== "user" && Boolean(m.from)) || newestReports.has(m.id) || m.addressedSpeech === true,
      ...(m.steered ? { steered: true } : {}),
    }];
  });
}
