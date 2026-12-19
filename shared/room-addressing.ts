// Room address clusters. Personal classifyAddress stays a separate contract.
import { maskUntrustedSpans } from "./addressing-intent.ts";
import { isMentionBoundary, isMentionNameContinuation } from "./mention-boundary.ts";

/** Version 1 room admission. Server-owned; never accepted from a client body. */
export interface RoomRouteRecord {
  version: 1;
  kind: RoomAddressKind;
  /** Explicit dispatch ids, or the unambiguous ids beside an unresolved duplicate. */
  ids: string[];
  partialIds: string[];
  unavailableIds: string[];
  ambiguousName?: string;
  pointedIds: string[];
  policyKind: "member" | "everyone" | "mentions" | "auto";
  policyBotId?: string;
  eligibleIds?: string[];
  receiptMembers?: RoomAddressMember[];
  /** Readable message ids frozen for an independent multi-recipient send. */
  contextIds?: string[];
  /** A typed hold or resume. Those lines never batch with ordinary chat. */
  control?: true;
  holdOnly?: true;
}

export type RoomAddressKind = "policy" | "explicit" | "broadcast" | "ambiguous";

export interface RoomAddressMember {
  id: string;
  name: string;
  hidden?: boolean;
}

/** `ids` are eligible explicit ids in appearance order. Empty unless `kind` is `explicit`. */
export interface RoomAddress {
  kind: RoomAddressKind;
  ids: string[];
  unavailableIds: string[];
  partialIds: string[];
  ambiguousName?: string;
}

interface Token {
  kind: "everyone" | "member";
  start: number;
  end: number;
  members: RoomAddressMember[];
}

const EVERYONE = "everyone";

function blankRanges(text: string, ranges: Array<[number, number]>): string {
  if (!ranges.length) return text;
  const chars = text.split("");
  for (const [start, end] of ranges) {
    for (let i = start; i < end && i < chars.length; i++) chars[i] = " ";
  }
  return chars.join("");
}

function collect(source: string, re: RegExp, ranges: Array<[number, number]>): void {
  re.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    if (!match[0]) {
      re.lastIndex += 1;
      continue;
    }
    ranges.push([match.index, match.index + match[0].length]);
  }
}

/** Personal masks, plus tilde fences, links, bare URLs, and a forwarded header through the next blank line. */
export function maskRoomText(text: string): string {
  const { masked } = maskUntrustedSpans(text);
  const ranges: Array<[number, number]> = [];
  collect(masked, /(^|[^\p{L}\p{N}])'[^'\n]*'(?=$|[^\p{L}\p{N}])/gu, ranges);
  collect(masked, /~~~[\s\S]*?(?:~~~|$)/g, ranges);
  collect(masked, /<https?:\/\/[^>\n]+>/gi, ranges);
  collect(masked, /https?:\/\/[^\s<>]+/gi, ranges);
  const header = /^(?:[ \t]*[-–—]{2,}[ \t]*)?(?:begin forwarded message|forwarded message|original message)\b[^\n]*$/gim;
  header.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = header.exec(masked))) {
    const start = match.index;
    const blankLine = masked.slice(start).search(/\n[ \t]*\n/);
    ranges.push([start, blankLine === -1 ? masked.length : start + blankLine]);
  }
  return blankRanges(masked, ranges);
}

function isOpeningMark(char: string): boolean {
  return char !== "" && !/\s/u.test(char) && isMentionBoundary(`${char}@`, 1);
}

function matchAt(masked: string, at: number, members: readonly RoomAddressMember[]): Token | null {
  if (!isMentionBoundary(masked, at)) return null;
  let best: Token | null = null;
  const everyoneEnd = at + 1 + EVERYONE.length;
  const everyoneSlice = masked.slice(at + 1, everyoneEnd);
  if (
    everyoneSlice.normalize("NFKC").toLowerCase() === EVERYONE
    && !isMentionNameContinuation(masked.slice(everyoneEnd))
  ) {
    best = { kind: "everyone", start: at, end: everyoneEnd, members: [] };
  }
  const ordered = [...members].filter((member) => member.name.trim()).sort((a, b) => b.name.length - a.name.length);
  for (const member of ordered) {
    const end = at + 1 + member.name.length;
    if (best && end <= best.end) continue;
    const slice = masked.slice(at + 1, end);
    if (slice.normalize("NFKC").toLowerCase() !== member.name.normalize("NFKC").toLowerCase()) continue;
    if (isMentionNameContinuation(masked.slice(end))) continue;
    const key = member.name.normalize("NFKC").toLowerCase();
    const sharing = members.filter((peer) => peer.name.normalize("NFKC").toLowerCase() === key);
    best = { kind: "member", start: at, end, members: sharing };
    break;
  }
  return best;
}

function scanTokens(masked: string, members: readonly RoomAddressMember[]): Token[] {
  const found: Token[] = [];
  for (let at = masked.indexOf("@"); at !== -1; at = masked.indexOf("@", at + 1)) {
    const token = matchAt(masked, at, members);
    if (!token || found.some((one) => one.start === token.start)) continue;
    found.push(token);
    at = token.end - 1;
  }
  return found;
}

function nextMention(masked: string, from: number, tokens: readonly Token[]): number | null {
  let i = from;
  let progressed = false;
  while (i < masked.length) {
    const rest = masked.slice(i);
    const punct = /^[\s,،:：\u2014\u2013-]+/u.exec(rest);
    if (punct) {
      i += punct[0].length;
      progressed = true;
      continue;
    }
    const and = /^and\s+/iu.exec(rest);
    if (and) {
      i += and[0].length;
      progressed = true;
      continue;
    }
    const wa = /^\u0648\s*/u.exec(rest);
    if (wa) {
      i += wa[0].length;
      progressed = true;
      continue;
    }
    break;
  }
  if (!progressed || !tokens.some((token) => token.start === i)) return null;
  return i;
}

function leadingCluster(masked: string, tokens: readonly Token[]): Token[] | null {
  let i = 0;
  while (i < masked.length && /\s/u.test(masked[i] ?? "")) i += 1;
  while (i < masked.length && isOpeningMark(masked[i] ?? "")) i += 1;
  if (masked.slice(i, i + 2) === "يا" && /\s/u.test(masked[i + 2] ?? "")) {
    i += 2;
    while (i < masked.length && /\s/u.test(masked[i] ?? "")) i += 1;
  }
  const picked: Token[] = [];
  let cursor = i;
  while (tokens.some((token) => token.start === cursor)) {
    const hit = tokens.find((token) => token.start === cursor)!;
    picked.push(hit);
    const next = nextMention(masked, hit.end, tokens);
    if (next === null) break;
    cursor = next;
  }
  if (!picked.length || picked[0]!.start !== i) return null;
  const after = masked.slice(picked[picked.length - 1]!.end).replace(/^[\s*_~)\]】」』>）.,!！?？،:：\-—–]+/u, "");
  return /[\p{L}\p{N}]/u.test(after) ? picked : null;
}

function trailingCluster(masked: string, tokens: readonly Token[]): Token[] | null {
  const end = masked.trimEnd().length;
  if (!end) return null;
  let cursor = masked.slice(0, end).replace(/[\s.!?؟،,:：—…\u2013-]+$/u, "").length;
  const picked: Token[] = [];
  let sawYa = false;
  while (cursor > 0) {
    const hit = tokens.find((token) => token.end === cursor);
    if (!hit) break;
    const before = masked.slice(0, hit.start).replace(/[ \t]+$/u, "");
    const particle = /(?:يا|\u0648)$/u.exec(before);
    if (!particle) break;
    if (particle[0] === "يا") sawYa = true;
    picked.unshift(hit);
    cursor = before.length - particle[0].length;
    const gap = /[\s,،:.\u2014\u2013-]+$/u.exec(masked.slice(0, cursor));
    if (gap && tokens.some((token) => token.end === cursor - gap[0].length)) cursor -= gap[0].length;
    else break;
  }
  const question = masked.slice(0, cursor).trim();
  return picked.length && sawYa && /[\p{L}\p{N}]/u.test(question) ? picked : null;
}

function dedupe(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function classify(cluster: readonly Token[], picks: ReadonlySet<string>): RoomAddress {
  if (cluster.some((token) => token.kind === "everyone")) {
    return { kind: "broadcast", ids: [], unavailableIds: [], partialIds: [] };
  }
  const ids: string[] = [];
  const unavailableIds: string[] = [];
  let ambiguousName: string | undefined;
  for (const token of cluster) {
    const visible = token.members.filter((member) => !member.hidden);
    const hidden = token.members.filter((member) => member.hidden);
    const chosen = token.members.filter((member) => picks.has(member.id));
    if (visible.length > 1 && !chosen.some((member) => !member.hidden)) {
      ambiguousName ??= token.members[0]?.name;
      continue;
    }
    if (visible.length > 1) {
      for (const member of chosen) (member.hidden ? unavailableIds : ids).push(member.id);
      continue;
    }
    if (chosen.length) {
      for (const member of chosen) (member.hidden ? unavailableIds : ids).push(member.id);
      continue;
    }
    if (visible.length === 1) {
      ids.push(visible[0]!.id);
      continue;
    }
    if (hidden.length === 1) {
      unavailableIds.push(hidden[0]!.id);
      continue;
    }
    if (hidden.length > 1) {
      const pickedHidden = hidden.filter((member) => picks.has(member.id));
      if (!pickedHidden.length) ambiguousName ??= hidden[0]?.name;
      else for (const member of pickedHidden) unavailableIds.push(member.id);
    }
  }
  const uniqueIds = dedupe(ids);
  const uniqueUnavailable = dedupe(unavailableIds);
  if (ambiguousName) {
    return { kind: "ambiguous", ids: [], partialIds: uniqueIds, unavailableIds: uniqueUnavailable, ambiguousName };
  }
  if (!uniqueIds.length && !uniqueUnavailable.length) {
    return { kind: "policy", ids: [], unavailableIds: [], partialIds: [] };
  }
  return { kind: "explicit", ids: uniqueIds, unavailableIds: uniqueUnavailable, partialIds: [] };
}

/** A dispatching chat address is a leading cluster or a trailing يا-vocative with request text outside it. */
export function resolveRoomAddress(
  text: string,
  members: readonly RoomAddressMember[],
  picks: readonly string[] = [],
): RoomAddress {
  const masked = maskRoomText(text);
  const tokens = scanTokens(masked, members);
  const lead = leadingCluster(masked, tokens) ?? [];
  const tail = trailingCluster(masked, tokens) ?? [];
  const seen = new Set(lead.map((token) => token.start));
  const cluster = [...lead, ...tail.filter((token) => !seen.has(token.start))];
  if (!cluster.length) return { kind: "policy", ids: [], unavailableIds: [], partialIds: [] };
  return classify(cluster, new Set(picks));
}

/** Member ids named in unmasked spans. A shared name with no pick contributes none. */
export function safeMentionIds(
  text: string,
  members: readonly RoomAddressMember[],
  picks: readonly string[] = [],
): string[] {
  const pick = new Set(picks);
  const ids: string[] = [];
  for (const token of scanTokens(maskRoomText(text), members)) {
    if (token.kind !== "member") continue;
    const visible = token.members.filter((member) => !member.hidden);
    const selected = visible.length > 1 ? visible.filter((member) => pick.has(member.id)) : visible;
    for (const member of selected) if (!ids.includes(member.id)) ids.push(member.id);
  }
  return ids;
}

export function roomRouteRecord(
  address: RoomAddress,
  pointedIds: readonly string[],
  policy: { kind: "member"; botId: string } | { kind: "everyone" } | { kind: "mentions" } | { kind: "auto"; fallbackBotId?: string },
  extra?: { contextIds?: readonly string[]; control?: boolean; holdOnly?: boolean; members?: readonly RoomAddressMember[] },
): RoomRouteRecord {
  return {
    version: 1,
    kind: address.kind,
    ids: address.kind === "explicit" ? address.ids : address.kind === "ambiguous" ? address.partialIds : [],
    partialIds: address.partialIds,
    unavailableIds: address.unavailableIds,
    ...(address.ambiguousName ? { ambiguousName: address.ambiguousName } : {}),
    pointedIds: [...new Set(pointedIds)],
    ...(extra?.members ? {
      eligibleIds: extra.members.filter((member) => !member.hidden).map((member) => member.id),
      receiptMembers: extra.members.map(({ id, name, hidden }) => ({ id, name, hidden })),
    } : {}),
    policyKind: policy.kind,
    ...(policy.kind === "member"
      ? { policyBotId: policy.botId }
      : policy.kind === "auto" && policy.fallbackBotId
        ? { policyBotId: policy.fallbackBotId }
        : {}),
    ...(extra?.contextIds ? { contextIds: [...extra.contextIds] } : {}),
    ...(extra?.control ? { control: true as const } : {}),
    ...(extra?.holdOnly ? { holdOnly: true as const } : {}),
  };
}

/** Equality ignores pick order, policy, and scheduling. */
export function roomRouteKey(route: Pick<RoomRouteRecord, "kind" | "ids" | "pointedIds"> & Partial<Pick<RoomRouteRecord, "unavailableIds">>): string {
  return JSON.stringify([route.kind, [...new Set([...route.ids, ...(route.unavailableIds ?? [])])].sort(), [...new Set(route.pointedIds)].sort()]);
}

/** A client mentions list or a pointed page is an affirmative target a legacy receipt cannot verify. */
export function roomRouteAffirmative(input: { mentions?: readonly string[]; pointedIds?: readonly string[] }): boolean {
  return Boolean(input.mentions?.length) || Boolean(input.pointedIds?.length);
}

/** The one bot a steer may enter, when the frozen route proves a single target. */
export function soleSteerBotId(route: RoomRouteRecord | undefined): string | null {
  if (!route || route.control || route.kind === "broadcast" || route.kind === "ambiguous") return null;
  if (route.kind === "explicit") return route.ids.length === 1 ? route.ids[0]! : null;
  if (route.policyKind === "member" && route.policyBotId) return route.policyBotId;
  return null;
}
