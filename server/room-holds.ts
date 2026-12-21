/**
 * The design follows Hermes Agent's desktop group chat (MIT), ported to this
 * room model rather than copied.
 */
import { maskRoomText, resolveRoomAddress, safeMentionIds, type RoomAddressMember } from "../shared/room-addressing.ts";
import { isMentionBoundary, isMentionNameContinuation } from "../shared/mention-boundary.ts";
import type { RoomHold, RoomHeldMessage } from "../shared/wire.ts";
import { isServerLine, serverLine } from "./server-lines.ts";

const STOP_WINDOW = 2;
const STOP_WORDS = new Set(["stop", "halt", "pause"]);
const OBJECT_STARTERS = new Set(["this", "that", "these", "those", "the", "a", "an", "my", "our", "your", "his", "her", "their", "its"]);
const OWN_WORK_OR_URGENCY = new Set(["now", "please", "right", "immediately", "asap", "work", "task", "job", "turn", "run", "reply"]);
// Beyond English: the words of the app's own Stop buttons in its language packs ("chat.stop", "vm.safety.stop", "room.holds.stop").
const STOP_COMMANDS = new Set(["stop", "halt", "cancel", "abort", "stopp", "stoppen", "detener", "arrêter", "रोकें", "interrompi", "ferma", "停止",
  "중지", "멈추기", "zatrzymaj", "parar", "стоп", "остановить", "durdur", "зупинити", "dừng"]);
const STOP_FILLERS = new Set(["now", "please", "right", "immediately", "asap", "it", "that", "this", "everything", "all", "alles", "bitte", "sofort", "jetzt",
  "todo", "ahora", "tout", "maintenant", "tutto", "ora", "subito", "tudo", "agora", "wszystko", "teraz", "всё", "все", "сейчас", "пожалуйста", "зараз",
  "hepsini", "şimdi", "lütfen"]);
export const MAX_HELD_MESSAGES = 20;

export type HoldDirective = {
  hold: string[];
  holdAll: boolean;
  release: string[];
  releaseAll: boolean;
};

export function maskQuotedAndCode(value: string): string {
  const mentionsOnly = (): string => "quoted";
  const kept: string[] = [];
  let fence = "";
  for (const line of value.split("\n")) {
    if (fence) {
      const closing = line.trim().startsWith(fence);
      kept.push(closing ? "" : mentionsOnly());
      if (closing) fence = "";
      continue;
    }
    const opened = /^\s*(`{3,}|~{3,})/.exec(line);
    if (opened) {
      fence = opened[1]!;
      continue;
    }
    if (/^\s*>/.test(line)) {
      kept.push(mentionsOnly());
      continue;
    }
    // Typographic quotes too: smart-quote substitution rewrites straight ones.
    kept.push(line.replace(/`[^`\n]*`/g, mentionsOnly).replace(/["“”][^"“”\n]*["“”]/g, mentionsOnly));
  }
  return kept.join("\n");
}

/** Ids a hold or resume may use. A mention that exists only inside a quote or fence contributes none. */
export function roomHoldMentionIds(
  text: string,
  members: readonly RoomAddressMember[],
  picks: readonly string[] = [],
): string[] {
  return safeMentionIds(text, members, picks);
}

export function stopWordPlacement(text: string): "adjacent" | "distant" | null {
  const tokens = maskQuotedAndCode(text).toLowerCase().match(/@[\p{L}\p{N}._-]+|[\p{L}\p{N}_-]+/gu) ?? [];
  const mentions: number[] = [];
  const stops: number[] = [];
  const takesObject = (index: number) => {
    const next = tokens[index + 1];
    const after = tokens[index + 2];
    return next !== undefined && OBJECT_STARTERS.has(next) && after !== undefined && !after.startsWith("@") && !OWN_WORK_OR_URGENCY.has(after);
  };
  tokens.forEach((token, index) => {
    if (token.startsWith("@")) mentions.push(index);
    else if (STOP_WORDS.has(token) && !takesObject(index)) stops.push(index);
  });
  if (stops.some((stop) => mentions.some((mention) => Math.abs(stop - mention) <= STOP_WINDOW))) return "adjacent";
  return stops.length ? "distant" : null;
}

export function addressesEveryone(text: string): boolean {
  const surface = maskQuotedAndCode(text);
  for (const word of ["everyone", "all"]) {
    for (let at = surface.indexOf("@"); at !== -1; at = surface.indexOf("@", at + 1)) {
      const candidate = surface.slice(at + 1, at + 1 + word.length);
      if (
        isMentionBoundary(surface, at) &&
        candidate.toLocaleLowerCase() === word &&
        !isMentionNameContinuation(surface.slice(at + 1 + word.length))
      ) return true;
    }
  }
  return false;
}

const RESUME_WORDS = new Set(["resume", "retomar", "retome"]);
const RESUME_TAIL = new Set(["all", "everyone", "please", "todos", "por", "favor"]);

function isBareResume(text: string): boolean {
  const words = maskQuotedAndCode(text).toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [];
  return words.length > 0 && RESUME_WORDS.has(words[0]!) && words.slice(1).every((word) => RESUME_TAIL.has(word));
}

/** `ownName`: the bot it was sent to, which may be tagged. A tag of anyone else is a message about them, not a stop. */
export function isStopCommand(text: string, ownName?: string): boolean {
  const line = maskQuotedAndCode(text).normalize("NFC").toLowerCase();
  const untagged = ["everyone", ...(ownName ? [ownName.normalize("NFC").toLowerCase()] : [])].reduce((rest, name) => rest.split(`@${name}`).join(" "), line);
  const words = untagged.match(/[\p{L}\p{M}\p{N}_-]+/gu) ?? [];
  return words.some((word) => STOP_COMMANDS.has(word)) && words.every((word) => STOP_COMMANDS.has(word) || STOP_FILLERS.has(word));
}

/** A stop word far from every mention changes nothing: re-dispatching a bot the person just stopped is the one mistake to avoid. */
export function classifyHoldDirective(text: string, mentioned: readonly string[]): HoldDirective {
  const everyone = addressesEveryone(text);
  const stop = stopWordPlacement(text);
  if (stop === "adjacent") return { hold: [...mentioned], holdAll: everyone, release: [], releaseAll: false };
  return {
    hold: [],
    holdAll: false,
    release: stop === "distant" ? [] : [...mentioned],
    releaseAll: stop === null && (everyone || isBareResume(text)),
  };
}

export function roomHoldDirective(text: string, members: readonly RoomAddressMember[], picks?: readonly string[]): HoldDirective {
  const safe = maskRoomText(text);
  const address = resolveRoomAddress(safe, members, picks);
  const controlLead = /^\s*(?:(?:please\s+)?(?:stop|pause|halt|resume|retomar|retome)\s+(?:the\s+)?@|@all\s+(?:stop|pause|halt|resume|retomar|retome)\b)/iu.test(safe);
  const targeted = address.kind === "explicit" || address.kind === "broadcast";
  const directive = classifyHoldDirective(safe, targeted || controlLead ? safeMentionIds(safe, members, picks) : []);
  if (targeted || controlLead || isBareResume(safe)) return directive;
  return { hold: [], release: [], holdAll: false, releaseAll: false };
}

export type HoldChange = {
  holds: Record<string, RoomHold>;
  held: string[];
  released: string[];
};

export function applyHoldDirective(
  holds: Record<string, RoomHold> | undefined,
  directive: HoldDirective,
  memberIds: readonly string[],
  at: number,
): HoldChange {
  const prior = holds ?? {};
  if (directive.releaseAll) {
    const released = Object.keys(prior);
    return { holds: released.length ? {} : prior, held: [], released };
  }
  let next = prior;
  const held: string[] = [];
  const released: string[] = [];
  const toHold = directive.holdAll ? memberIds : directive.hold.filter((id) => memberIds.includes(id));
  for (const id of toHold) {
    if (next[id]) continue;
    if (next === prior) next = { ...prior };
    next[id] = { at };
    held.push(id);
  }
  for (const id of directive.release) {
    if (!next[id]) continue;
    if (next === prior) next = { ...prior };
    delete next[id];
    released.push(id);
  }
  return { holds: next, held, released };
}

export function rememberHeldMessage(
  heldMessages: Record<string, RoomHeldMessage[]> | undefined,
  botId: string,
  entry: RoomHeldMessage,
): Record<string, RoomHeldMessage[]> {
  const current = heldMessages?.[botId] ?? [];
  if (current.some((item) => item.messageId === entry.messageId)) return heldMessages ?? {};
  return { ...heldMessages, [botId]: [...current, entry].slice(-MAX_HELD_MESSAGES) };
}

/** The room's status row for a held member, in the room's language; a coordinator reads it in English. */
export function heldMemberLine(name: string, language?: string): string {
  return serverLine(language, "server.rooms.held", { bot: name });
}

export function isHeldMemberLine(text: string): boolean {
  return isServerLine("server.rooms.held", text);
}

export interface HeldSkipStore {
  group(groupId: string): {
    holds?: Record<string, RoomHold>;
    heldMessages?: Record<string, RoomHeldMessage[]>;
  } | undefined;
  patchGroup(groupId: string, patch: {
    holds?: Record<string, RoomHold>;
    heldMessages?: Record<string, RoomHeldMessage[]>;
  }): unknown;
  appendMessage(threadId: string, message: {
    role: "bot";
    kind: "activity";
    from: { botId: string; name: string; color: string };
    tool: { name: string; ok: false };
  }): unknown;
}

export function noteHeldSkip(
  store: HeldSkipStore,
  language: (threadId: string) => string | undefined,
  groupId: string,
  threadId: string,
  bot: { id: string; name: string; color: string },
  messageId: string | undefined,
): void {
  const group = store.group(groupId);
  const hold = group?.holds?.[bot.id];
  if (!group || !hold) return;
  const heldMessages = messageId
    ? rememberHeldMessage(group.heldMessages, bot.id, { threadId, messageId })
    : group.heldMessages;
  store.patchGroup(groupId, {
    ...(heldMessages !== group.heldMessages ? { heldMessages } : {}),
    ...(hold.noted ? {} : { holds: { ...group.holds, [bot.id]: { ...hold, noted: true } } }),
  });
  if (hold.noted) return;
  store.appendMessage(threadId, {
    role: "bot",
    kind: "activity",
    from: { botId: bot.id, name: bot.name, color: bot.color },
    tool: { name: heldMemberLine(bot.name, language(threadId)), ok: false },
  });
}
