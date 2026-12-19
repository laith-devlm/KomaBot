import { DRAIN_COALESCE_MAX_ITEMS } from "../admission.ts";
import { digestPromptLine } from "../digest.ts";
import { escapeNotes, peerProvenanceNote, webhookPostNote } from "../peer-provenance.ts";
import { lineNote } from "../provenance-label.ts";
import { peerName } from "../peer-roster.ts";
import { roomReactionNote } from "../reactions.ts";
import { speakerOf, transcriptText, type PersonName } from "../replies.ts";
import { roomTurnNarrationIds } from "../room-reply.ts";
import type { Message, Store } from "../store.ts";

export const GROUP_CONTEXT_MESSAGES = DRAIN_COALESCE_MAX_ITEMS;

export interface RoomLine {
  id: string;
  text: string;
}

export interface RoomWindow {
  text: string;
  lines: RoomLine[];
  order: string[];
  readable: string[];
}

export function boundedRoomContextIds(messages: readonly Message[]): string[] {
  const narration = roomTurnNarrationIds(messages);
  return messages.filter(isRoomContextMessage).filter((message) => !narration.has(message.id)).slice(-GROUP_CONTEXT_MESSAGES).map((message) => message.id);
}

export function isRoomContextMessage(m: Pick<Message, "kind" | "text" | "digest" | "roomRequest">): boolean {
  return Boolean((m.kind === "text" && m.text) || (m.kind === "digest" && m.digest) || m.roomRequest?.phase === "result");
}

export interface RoomTranscriptDeps {
  store: Pick<Store, "messagesFor">;
  teammateReportContext(requestId: string, readerBotId?: string): string;
}

export function createRoomTranscript({ store, teammateReportContext }: RoomTranscriptDeps) {
  function window(
    threadId: string,
    userName: PersonName,
    textOverrides?: ReadonlyArray<{ messageId: string; text: string }>,
    readerBotId?: string,
    allowIds?: ReadonlySet<string>,
    replyToId?: string,
  ): RoomWindow {
    const messages = store.messagesFor(threadId);
    const messagesById = new Map(messages.map((message) => [message.id, message]));
    const lookup = allowIds
      ? new Map([...messagesById].filter(([id]) => allowIds.has(id) || id === replyToId))
      : messagesById;
    const overrides = new Map(textOverrides?.map((override) => [override.messageId, override.text]));
    const narration = roomTurnNarrationIds(messages);
    const context = messages.filter(isRoomContextMessage);
    const readable = context.filter((m) => !narration.has(m.id) && (!allowIds || allowIds.has(m.id)));
    const shown = readable.slice(-GROUP_CONTEXT_MESSAGES);
    const texts = shown
      .map((m) => {
        if (m.kind === "digest" && m.digest) {
          return digestPromptLine(m.digest, m.from ? peerName(m.from.name) : "a bot");
        }
        if (m.roomRequest?.phase === "result") {
          return teammateReportContext(m.roomRequest.id, readerBotId);
        }
        const overridden = overrides.get(m.id);
        const rendered = overridden !== undefined ? { ...m, text: overridden } : m;
        const person = speakerOf(userName, m);
        const speaker = m.role === "user" ? person : m.from ? peerName(m.from.name) : "Bot";
        const body = escapeNotes(transcriptText(rendered, lookup, userName));
        // An outside app chose these words: the bot it is shown as reads the note too, and one JSON string cannot start a line of its own.
        if (m.webhookPost && m.role === "bot") return `${webhookPostNote(m.from?.name ?? "Bot")}\n${speaker}: ${JSON.stringify(body)}`;
        const note = lineNote(m, { shared: false, name: () => person });
        if (note) return `${note}\n${speaker}: ${JSON.stringify(body)}${roomReactionNote(m, userName)}`;
        const line = `${speaker}: ${body}${roomReactionNote(m, userName)}`;
        if (!m.peerPost || !m.from || m.from.botId === readerBotId) return line;
        return `${peerProvenanceNote({ botName: m.from.name, delivery: "post_to_room", unattended: m.peerPost.unattended })}\n${line}`;
      });
    return {
      text: texts.join("\n"),
      lines: shown.map((m, index) => ({ id: m.id, text: texts[index]! })),
      order: context.map((m) => m.id),
      readable: readable.map((m) => m.id),
    };
  }

  return { window };
}

export function heldRoomReplay(
  entries: readonly { threadId: string; messageId: string }[], messages: readonly Message[],
  threadId: string, userName: PersonName, roomContext: string,
): { block: string; messageIds: string[] } {
  const byId = new Map(messages.map((message) => [message.id, message]));
  const ids = entries.filter(entry => entry.threadId === threadId).map(entry => entry.messageId);
  const lines = ids.flatMap(id => {
    const message = byId.get(id);
    if (!message?.text) return [];
    const speaker = message.role === "user" ? speakerOf(userName, message) : message.from ? peerName(message.from.name) : "Bot";
    const note = lineNote(message, { shared: false, name: () => speaker });
    const line = `${note ? `${note}\n` : ""}${speaker}: ${escapeNotes(transcriptText(message, byId, userName)).slice(0, 1_000)}`;
    return roomContext.includes(line) ? [`${speaker}: (in the conversation above) ${escapeNotes(message.text).slice(0, 120)}`] : [line];
  });
  return {
    block: lines.length ? `\n\nYou were stopped (held) in this room and have just been brought back. While you were held, these messages were addressed to you:\n${lines.join("\n")}` : "",
    messageIds: ids,
  };
}

export function roomRoutingHistory(messages: readonly Message[]): Message[] {
  const narration = roomTurnNarrationIds(messages);
  return messages.filter(m => m.kind === "text" && m.text && !narration.has(m.id)).slice(-GROUP_CONTEXT_MESSAGES);
}

export function frozenRoomContext(
  ids: readonly string[], anchor: string, items: readonly { id: string }[] | undefined, rows: () => readonly Message[],
): Set<string> {
  const frozen = new Set([...ids, anchor]);
  if (items?.length) {
    const queueIds = new Set(items.map(item => item.id));
    for (const row of rows()) if (row.queueId && queueIds.has(row.queueId)) frozen.add(row.id);
  }
  return frozen;
}
