// The send contract for an explicit personal address. Absent on older clients, which keep mention picks.
import { isMentionBoundary, isMentionNameContinuation } from "./mention-boundary.ts";

/** A human send names at most this many bots. */
export const ADDRESS_RECIPIENT_CAP = 5;

/** Version 1: stable bot ids the person selected, in selection order. */
export interface AddressingIntent {
  version: 1;
  recipients: string[];
}

const ID = /^[\w-]{1,128}$/;

/** `undefined` when the field was omitted, `null` when it is not version 1 with one to five ids. */
export function parseAddressingIntent(value: unknown): AddressingIntent | undefined | null {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as { version?: unknown; recipients?: unknown };
  if (record.version !== 1 || !Array.isArray(record.recipients)) return null;
  if (record.recipients.length < 1 || record.recipients.length > ADDRESS_RECIPIENT_CAP) return null;
  if (!record.recipients.every((id) => typeof id === "string" && ID.test(id))) return null;
  const recipients = [...new Set(record.recipients)];
  return recipients.length ? { version: 1, recipients } : null;
}

/** The intent a composer sends for a personal chat. Goal mode and an empty pick list send nothing. */
export function addressingFromPicks(ids: readonly string[] | undefined, mode?: string): AddressingIntent | undefined {
  if (mode === "goal" || !ids?.length) return undefined;
  const recipients = [...new Set(ids.filter((id) => ID.test(id)))].slice(0, ADDRESS_RECIPIENT_CAP);
  return recipients.length ? { version: 1, recipients } : undefined;
}

const DELEGATE = /\b(?:coordinate|delegate|verification|verify|cross.check|synthesi[sz]e|combine|independently)\b|(?:نس[ّ]?ق|فو[ّ]?ض|تحق[ّ]?ق|ادمج)/iu;
const SEPARATOR = /^[\s,:،—]+/u;
const TRAILING_PUNCT = /[\s.!?؟،,:—…-]+$/u;
const PARTICLE = /(?:يا|و)$/u;

export type AddressClass = "absent" | "contextual" | "delegate" | "speak";

/** `recipients` are the selected ids that sit in a real address, in selection order. */
export interface AddressDecision {
  kind: AddressClass;
  recipients: string[];
}

export interface AddressableBot {
  id: string;
  name: string;
}

interface Hit {
  id: string;
  start: number;
  end: number;
}

function blankRanges(text: string, ranges: Array<[number, number]>): string {
  if (!ranges.length) return text;
  const chars = text.split("");
  for (const [start, end] of ranges) {
    for (let i = start; i < end && i < chars.length; i++) chars[i] = " ";
  }
  return chars.join("");
}

/** Fenced and inline code, block quotes, markdown links, and quoted spans. Apostrophes stay, so a contraction is not a quote. */
export function maskUntrustedSpans(text: string): { masked: string; ranges: Array<[number, number]> } {
  const ranges: Array<[number, number]> = [];
  const take = (re: RegExp) => {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text))) {
      if (!match[0]) {
        re.lastIndex += 1;
        continue;
      }
      ranges.push([match.index, match.index + match[0].length]);
    }
  };
  take(/```[\s\S]*?(?:```|$)/g);
  take(/`[^`\n]*`/g);
  take(/^[ \t]*>[^\n]*/gm);
  take(/\[[^\]\n]*\]\([^)\n]*\)/g);
  take(/"[^"\n]*"/g);
  take(/“[^”\n]*”/g);
  take(/«[^»\n]*»/g);
  take(/「[^」\n]*」/g);
  take(/‘[^’\n]*’/g);
  return { masked: blankRanges(text, ranges), ranges };
}

function hits(masked: string, selected: readonly AddressableBot[]): Hit[] {
  const found: Hit[] = [];
  for (let at = masked.indexOf("@"); at !== -1; at = masked.indexOf("@", at + 1)) {
    if (!isMentionBoundary(masked, at)) continue;
    const hit = selected.find((peer) => {
      if (!peer.name) return false;
      const slice = masked.slice(at + 1, at + 1 + peer.name.length);
      return slice.normalize("NFKC").toLowerCase() === peer.name.normalize("NFKC").toLowerCase()
        && !isMentionNameContinuation(masked.slice(at + 1 + peer.name.length));
    });
    if (!hit || found.some((one) => one.start === at)) continue;
    found.push({ id: hit.id, start: at, end: at + 1 + hit.name.length });
  }
  return found;
}

function leading(masked: string, found: readonly Hit[]): { ids: string[]; question: string } | null {
  const start = masked.search(/\S/u);
  if (start < 0) return null;
  const ordered = [...found].sort((a, b) => a.start - b.start);
  if (ordered[0]?.start !== start) return null;
  const ids: string[] = [];
  let cursor = start;
  while (true) {
    const hit = ordered.find((one) => one.start === cursor);
    if (!hit) break;
    ids.push(hit.id);
    cursor = hit.end;
    const sep = SEPARATOR.exec(masked.slice(cursor));
    if (!sep) break;
    const next = cursor + sep[0].length;
    if (ordered.some((one) => one.start === next)) {
      cursor = next;
      continue;
    }
    cursor = next;
    break;
  }
  const question = masked.slice(cursor).trim();
  return ids.length && question ? { ids, question } : null;
}

function trailing(masked: string, found: readonly Hit[]): { ids: string[]; question: string } | null {
  const end = masked.trimEnd().length;
  if (!end) return null;
  const ordered = [...found].sort((a, b) => a.start - b.start);
  let cursor = masked.slice(0, end).replace(TRAILING_PUNCT, "").length;
  const ids: string[] = [];
  let sawYa = false;
  while (cursor > 0) {
    const hit = ordered.find((one) => one.end === cursor);
    if (!hit) break;
    const beforeAt = masked.slice(0, hit.start).replace(/[ \t]+$/u, "");
    const particle = PARTICLE.exec(beforeAt);
    if (!particle) break;
    if (particle[0] === "يا") sawYa = true;
    ids.unshift(hit.id);
    cursor = beforeAt.length - particle[0].length;
    const gap = /[\s,،:.—]+$/u.exec(masked.slice(0, cursor));
    if (gap && ordered.some((one) => one.end === cursor - gap[0].length)) cursor -= gap[0].length;
    else break;
  }
  const question = masked.slice(0, cursor).trim();
  return ids.length && sawYa && question ? { ids, question } : null;
}

/**
 * An explicit selection is speech only when a selected id is a leading address or a trailing يا-vocative,
 * outside quotes, code, links and block quotes. A delegation verb on the question keeps the coordinator.
 * Anything else is contextual: the ids are not dispatched.
 */
export function classifyAddress(text: string, intent: AddressingIntent | undefined, peers: readonly AddressableBot[]): AddressDecision {
  if (!intent) return { kind: "absent", recipients: [] };
  const byId = new Map(peers.filter((peer) => peer.name.trim()).map((peer) => [peer.id, peer]));
  const selected = intent.recipients.flatMap((id) => {
    const peer = byId.get(id);
    return peer ? [peer] : [];
  });
  const { masked } = maskUntrustedSpans(text);
  const found = hits(masked, selected);
  const head = leading(masked, found);
  const tail = trailing(masked, found);
  const positioned = new Set([...(head?.ids ?? []), ...(tail?.ids ?? [])]);
  const recipients = intent.recipients.filter((id) => positioned.has(id));
  if (!recipients.length) return { kind: "contextual", recipients: [] };
  const body = blankRanges(masked, found.filter((hit) => positioned.has(hit.id)).map((hit) => [hit.start, hit.end]));
  if (!body.replace(/[\s,:،—@]+/gu, "").length) return { kind: "contextual", recipients: [] };
  if (DELEGATE.test(body)) return { kind: "delegate", recipients };
  return { kind: "speak", recipients };
}
