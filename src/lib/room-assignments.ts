import type { LocaleKey } from "@/locales";
import { t } from "@/lib/i18n";

/** The fields the room reads from the job the thread already returns. */
export interface RoomAssignment {
  id: string;
  parentId?: string;
  botId: string;
  botName: string;
  threadId: string;
  threadTitle?: string;
  groupId?: string;
  status: string;
  requesterKind?: string;
  requesterName?: string;
  task?: string;
  question?: string;
  result?: string;
}

/** A hand-off under this conversation. The conversation's own turn has no parent. */
export function roomDelegatedRows(nodes: readonly RoomAssignment[]): RoomAssignment[] {
  return nodes.filter((node) => Boolean(node.parentId));
}

/** The destination is a thread this reader can open: a bot's, or another room's. */
export function roomAssignmentCanOpen(
  node: RoomAssignment,
  owners: readonly { threadId: string; tasks?: readonly { threadId: string }[] }[],
): boolean {
  return owners.some((owner) => owner.threadId === node.threadId || (owner.tasks ?? []).some((task) => task.threadId === node.threadId));
}

const STATUS_KEY: Record<string, LocaleKey> = {
  queued: "room.assignment.status.queued",
  running: "room.assignment.status.running",
  waiting: "room.assignment.status.waiting",
  needs_input: "room.assignment.status.needsInput",
  resume: "room.assignment.status.resume",
  completed: "room.assignment.status.completed",
  failed: "room.assignment.status.failed",
  cancelled: "room.assignment.status.cancelled",
};

export function roomAssignmentStatus(status: string): string | null {
  const key = STATUS_KEY[status];
  return key ? t(key) : null;
}

export function roomRequesterName(node: RoomAssignment): string {
  if (node.requesterKind === "bot_turn" && node.requesterName) return node.requesterName;
  if (node.requesterKind === "routine_run") return t("room.assignment.routine");
  if (node.requesterKind === "external_runtime") return t("room.assignment.outside");
  return t("room.assignment.person");
}

function flat(text: string | undefined): string {
  return text?.replace(/\s+/g, " ").trim() ?? "";
}

/** Another row for the same asker, bot and task. The caller adds a question, a result or the id. */
export function roomAssignmentMark(node: RoomAssignment, rows: readonly RoomAssignment[]): string | null {
  const task = flat(node.task);
  const peers = rows.filter((row) => row.botName === node.botName && roomRequesterName(row) === roomRequesterName(node) && flat(row.task) === task);
  if (peers.length < 2) return null;
  const question = flat(node.question);
  if (question && peers.filter((row) => flat(row.question) === question).length === 1) return question;
  const result = flat(node.result);
  if (result && peers.filter((row) => flat(row.result) === result).length === 1) return result;
  return node.id;
}

/** The result line in this thread, or the request line when the result is not here yet. */
export function roomAssignmentMessageId(
  messages: readonly { id: string; roomRequest?: { id: string; phase: string } }[],
  assignmentId: string,
): string | undefined {
  const rows = messages.filter((message) => message.roomRequest?.id === assignmentId);
  return (rows.find((message) => message.roomRequest?.phase === "result") ?? rows.find((message) => message.roomRequest?.phase === "request"))?.id;
}
