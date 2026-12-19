import { createHash } from "node:crypto";

import { quoteInNote } from "./peer-provenance.ts";
import type { Assignment } from "./runtime/types.ts";

export type JobScope = "job" | "turn";
export type JobState = "running" | "needs-input" | "completed" | "failed" | "stalled" | "idle";
export const FINAL_JOB_STATES: ReadonlySet<JobState> = new Set(["needs-input", "completed", "failed", "stalled", "idle"]);

export interface ConversationState {
  kind: "bot" | "room";
  busy: boolean;
  activity?: string;
  queued: number;
}

export interface JobNode {
  id: string;
  rootId: string;
  parentId?: string;
  depth: number;
  botId: string;
  botName: string;
  threadId: string;
  threadTitle?: string;
  groupId?: string;
  status: Assignment["status"];
  outcome?: Assignment["outcome"];
  outcomeDetail?: string;
  question?: string;
  mode: Assignment["mode"];
  reply: Assignment["reply"];
  awaited: boolean;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  executions: number;
  result?: string;
  /** Who asked, on a desktop-room read, when this reader can see that ask. A person, a routine and an outside run have no bot id. */
  requesterKind?: Assignment["requester"]["kind"];
  requesterBotId?: string;
  /** The asking bot's name, when the asker is a bot this reader can see. */
  requesterName?: string;
  /** The brief, redacted and clipped, on a desktop-room read when this reader can see its source and its requester. */
  task?: string;
  canStop?: boolean;
}

export interface JobView {
  threadId: string;
  scope: JobScope;
  /** Work open at or begun after this server time is the job; pass it back to keep the same job. */
  since: number;
  now: number;
  state: JobState;
  reason: string;
  /** Changes when reported state, a row's result, which rows this reader can see, or a desktop-room brief or requester changes. Pass it back to wait for the next change. */
  version: string;
  conversation: ConversationState;
  roots: string[];
  nodes: JobNode[];
  addressed?: unknown[];
  hidden: number;
  counts: Record<"queued" | "running" | "waiting" | "needsInput" | "completed" | "failed" | "cancelled", number>;
  needsInput: Array<{ id: string; botId: string; botName: string; threadId: string; question: string }>;
}

export interface JobInput {
  threadId: string;
  scope: JobScope;
  since: number;
  now: number;
  scopes: readonly string[];
  rows: readonly Assignment[];
  conversation: ConversationState;
  activityOf(row: Assignment): string | undefined;
  nameOf(botId: string): string | undefined;
  titleOf(row: Assignment): string | undefined;
  visible(threadId: string): boolean;
  full?: boolean;
  canStop?(id: string): boolean;
  /** Adds the brief and the requester for the desktop room list. Any other read leaves them off. */
  projection?: "desktop-room";
}

const RESULT_CLIP = 280;
const NODES_SHOWN = 500;
const ended = (a: Assignment) => a.status === "completed" || a.status === "failed" || a.status === "cancelled";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const names = (rows: readonly Assignment[], label: (row: Assignment) => string) => {
  const unique = [...new Set(rows.map(label))];
  return unique.length > 3 ? `${unique.slice(0, 3).join(", ")} and ${unique.length - 3} more` : unique.join(", ");
};

export function jobView(input: JobInput): JobView {
  const nameOf = (botId: string) => input.nameOf(botId) ?? botId;
  // The reason never names or quotes work in a conversation the reader may not open.
  const shows = (row: Assignment) => input.visible(row.assignee.destination.threadId);
  const label = (row: Assignment) => shows(row) ? nameOf(row.assignee.botId) : "a teammate";
  const byId = new Map(input.rows.map((row) => [row.id, row]));
  const starts = new Set(input.scopes);
  const awaited = new Map<string, boolean>();
  const counts = (row: Assignment): boolean => {
    const known = awaited.get(row.id);
    if (known !== undefined) return known;
    awaited.set(row.id, false);
    const parent = row.parentId ? byId.get(row.parentId) : undefined;
    const result = starts.has(row.id) || (row.reply !== "none" && parent !== undefined && !ended(parent) && counts(parent));
    awaited.set(row.id, result);
    return result;
  };
  const scoped = input.rows.filter((row) => starts.has(row.id));
  const live = input.scope === "turn"
    ? scoped.filter((row) => !ended(row) && row.status !== "waiting")
    : input.rows.filter((row) => !ended(row) && counts(row));
  const parked = live.filter((row) => row.status === "needs_input");
  const asking = live.filter((row) => row.status === "running" && input.activityOf(row) === "waiting-on-you");
  const { conversation } = input;
  const lead = scoped.at(-1);
  const leadName = lead ? nameOf(lead.assignee.botId) : conversation.kind === "room" ? "The room" : "The bot";

  let state: JobState;
  let reason: string;
  if (conversation.activity === "waiting-on-you" || parked.length || asking.length) {
    state = "needs-input";
    const first = parked[0] ?? asking[0];
    reason = !first ? `${leadName} is waiting for your answer in this conversation`
      : shows(first) ? `${nameOf(first.assignee.botId)} needs you: ${first.question ?? "an approval is waiting in its conversation"}`
      : "A teammate needs an answer in a conversation you cannot open";
  } else if (conversation.activity === "dead") {
    state = "failed";
    reason = `${leadName}'s engine stopped unexpectedly`;
  } else if (conversation.activity === "no-signal") {
    state = "stalled";
    reason = `No sign of progress from ${leadName}'s engine`;
  } else if (conversation.busy || conversation.queued > 0 || live.length) {
    state = "running";
    const teammates = live.filter((row) => !starts.has(row.id));
    reason = conversation.busy ? `${leadName} is working`
      : teammates.length ? `Waiting on ${plural(teammates.length, "teammate task", "teammate tasks")}: ${names(teammates, label)}`
      : conversation.queued > 0 ? "A message is waiting its turn"
      : `${leadName} is about to continue`;
  } else if (!lead) {
    state = "idle";
    reason = "Nothing is running in this conversation";
  } else if (lead.status === "completed" || lead.status === "waiting") {
    state = "completed";
    const failed = input.rows.filter((row) => row.id !== lead.id && (row.status === "failed" || row.status === "cancelled"));
    reason = `${leadName} finished${failed.length ? `; ${plural(failed.length, "teammate task", "teammate tasks")} did not complete (${names(failed, label)})` : ""}`;
  } else {
    state = lead.outcome === "stalled" ? "stalled" : "failed";
    reason = `${leadName}'s work ended ${lead.status === "cancelled" || lead.outcome === "stopped" ? "because it was stopped" : `as ${lead.outcome ?? lead.status}`}${lead.outcomeDetail ? `: ${lead.outcomeDetail}` : ""}`;
  }

  const shown = input.rows.filter(shows);
  const listed = shown.slice(-NODES_SHOWN);
  const ordered = [...listed.filter((row) => starts.has(row.id)), ...listed.filter((row) => !starts.has(row.id))];
  const tally = { queued: 0, running: 0, waiting: 0, needsInput: 0, completed: 0, failed: 0, cancelled: 0 };
  for (const row of input.rows) {
    if (row.status === "needs_input") tally.needsInput += 1;
    else if (row.status === "resume") tally.queued += 1;
    else tally[row.status] += 1;
  }
  const clip = (value: string) => input.full || value.length <= RESULT_CLIP ? value : `${value.slice(0, RESULT_CLIP)}…`;
  const room = input.projection === "desktop-room";
  // Security invariant: the origin quote is the person's own words and is never on this response. The brief and the
  // requester are added only for the desktop room projection, and only when this reader can see a person-origin
  // thread and the requester's thread. Destination visibility alone is not enough.
  const disclosed = (row: Assignment): Pick<JobNode, "requesterKind" | "requesterBotId" | "requesterName" | "task"> => {
    if (!room) return {};
    if (row.origin.kind === "person" && (!row.origin.ref || !input.visible(row.origin.ref))) return {};
    if (row.requester.threadId && !input.visible(row.requester.threadId)) return {};
    if (row.requester.kind === "bot_turn" && (!row.requester.botId || !row.requester.threadId)) return {};
    const task = clip(quoteInNote(row.brief, Number.POSITIVE_INFINITY));
    const requesterBotId = row.requester.kind === "bot_turn" ? row.requester.botId : undefined;
    return {
      ...(task ? { task } : {}),
      requesterKind: row.requester.kind,
      ...(requesterBotId ? { requesterBotId, requesterName: nameOf(requesterBotId) } : {}),
    };
  };
  const version = createHash("sha256").update(JSON.stringify([
    state, conversation.busy, conversation.activity ?? "", conversation.queued, asking.map((row) => row.id),
    input.rows.map((row) => {
      const result = ended(row) || row.status === "waiting" || row.status === "needs_input" ? row.result : "";
      const extra = shows(row) ? disclosed(row) : {};
      return [row.id, row.status, row.outcome ?? "", row.executions, row.question ?? "", result, shows(row) ? 1 : 0, extra.task ?? "", extra.requesterKind ?? "", extra.requesterName ?? "", shows(row) ? input.canStop?.(row.id) : undefined];
    }),
  ])).digest("base64url").slice(0, 16);
  const node = (row: Assignment): JobNode => {
    const { destination } = row.assignee;
    const title = input.titleOf(row);
    const result = ended(row) || row.status === "waiting" || row.status === "needs_input" ? row.result : "";
    return {
      id: row.id, rootId: row.rootId, ...(row.parentId ? { parentId: row.parentId } : {}), depth: row.depth,
      botId: row.assignee.botId, botName: nameOf(row.assignee.botId), threadId: destination.threadId,
      ...(title ? { threadTitle: title } : {}), ...(destination.groupId ? { groupId: destination.groupId } : {}),
      status: row.status, ...(row.outcome ? { outcome: row.outcome } : {}), ...(row.outcomeDetail ? { outcomeDetail: row.outcomeDetail } : {}),
      ...(row.question ? { question: row.question } : {}), mode: row.mode, reply: row.reply,
      awaited: input.scope === "job" ? counts(row) : starts.has(row.id),
      createdAt: row.createdAt, ...(row.startedAt !== undefined ? { startedAt: row.startedAt } : {}),
      ...(row.finishedAt !== undefined ? { finishedAt: row.finishedAt } : {}), executions: row.executions,
      ...(result ? { result: clip(result) } : {}),
      ...disclosed(row),
      ...(input.canStop ? { canStop: input.canStop(row.id) } : {}),
    };
  };
  return {
    threadId: input.threadId, scope: input.scope, since: input.since, now: input.now, state, reason, version, conversation,
    roots: [...input.scopes], nodes: ordered.map(node), hidden: input.rows.length - shown.length, counts: tally,
    needsInput: [...parked, ...asking].filter((row) => input.visible(row.assignee.destination.threadId)).map((row) => ({
      id: row.id, botId: row.assignee.botId, botName: nameOf(row.assignee.botId), threadId: row.assignee.destination.threadId,
      question: row.question ?? "An approval is waiting in its conversation",
    })),
  };
}
