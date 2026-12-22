import type { HandoffView } from "../coordinator.ts";
import { redactSecretsInText } from "../redact.ts";
import { serverLine } from "../server-lines.ts";
import type { BotRecord, Message, Store } from "../store.ts";
import { failedTurnTool } from "../../shared/failed-turn.ts";
import { archivedOnResult, finishHandedThread } from "./finished-work.ts";
import { keptPrivate } from "./acting-person.ts";
import { workOrigin } from "../peer-provenance.ts";
import { teammateResultRow } from "./handoff-sent.ts";

type ReplyView = { thread(id: string): boolean } | undefined;

type RequestOwner = {
  messageId?: string;
  directTeammateId?: string;
  stopped?: boolean;
  generations: { has(id: string): boolean };
};

export interface CoordinatorReportDeps {
  askCards: { closed(node: HandoffView): void };
  stopCards(threadId: string, ids: ReadonlySet<string>): void;
  parkedSeats: { delete(id: string): void };
  followupEndedRoots: {
    has(id: string): boolean;
    get(id: string): string | undefined;
    delete(id: string): void;
  };
  store: Pick<Store, "group" | "groupTaskByThread" | "taskByThread" | "bot" | "appendMessage" | "markGroupThreadUnread" | "patchTask" | "messagesFor" | "setTaskClosedBy">;
  threadLanguage(threadId: string): string | undefined;
  teamMessages: {
    handedResult(work: { botId: string; threadId: string; groupId?: string; text: string }, requester: { botId: string; threadId: string }): void;
  };
  roomHandoffProblem(child: HandoffView, parent: HandoffView): string | undefined;
  directRequestOwners: { get(threadId: string): RequestOwner | undefined };
  directReplyViewer(threadId: string, requestMessageId: string): ReplyView;
  turnRows(node: HandoffView): Message[];
  canReadDirectReply(view: ReplyView, threadId: string): boolean;
  markTaskContextExternallyUpdated(bot: BotRecord, threadId: string): void;
  ownThreads(): { name(parent: HandoffView, child: HandoffView): string | undefined };
  coordinator(): { activeDirect(threadId: string): boolean };
  botWaits(): { list(botId: string): readonly { threadId: string }[] };
  privateTo?(threadId: string): string | null;
}

export function createCoordinatorReport(deps: CoordinatorReportDeps) {
  const {
    askCards, stopCards, parkedSeats, followupEndedRoots, store, threadLanguage, teamMessages, roomHandoffProblem,
    directRequestOwners, directReplyViewer, turnRows, canReadDirectReply, markTaskContextExternallyUpdated,
    ownThreads, coordinator, botWaits, privateTo,
  } = deps;
  return (child: HandoffView, parent?: HandoffView): void => {
      askCards.closed(child); if (child.outcome === "expired" && child.cards?.length) stopCards(child.threadId, new Set(child.cards));
      if (!parent) {
        parkedSeats.delete(child.id);
        const followupEnded = followupEndedRoots.has(child.id);
        const followupLine = followupEndedRoots.get(child.id);
        followupEndedRoots.delete(child.id);
        if (child.status === "completed" || child.outcome === "stopped" || (followupEnded && !followupLine)) return;
        if (child.goalRunId) return;
        const room = child.groupId ? store.group(child.groupId) : undefined;
        if (child.groupId ? !room || !store.groupTaskByThread(room.id, child.threadId) : !store.taskByThread(child.botId, child.threadId)) return;
        const cause = followupLine ?? (child.outcome === "interrupted" && child.outcomeDetail ? child.outcomeDetail : child.result);
        const member = room ? store.bot(child.botId) : undefined;
        store.appendMessage(child.threadId, { role: "bot", kind: "activity",
          ...(member ? { from: { botId: member.id, name: member.name, color: member.color } } : {}), tool: failedTurnTool(cause) });
        if (room) store.markGroupThreadUnread(room.id, child.threadId, true);
        else store.patchTask(child.botId, child.threadId, { unread: true });
        return;
      }
      // A notice's failure is marked in its own thread, so a restart's recovery cannot send it again.
      if (child.mode === "notify") {
        if (child.status !== "completed" && store.taskByThread(child.botId, child.threadId)) {
          store.appendMessage(child.threadId, { role: "bot", kind: "activity",
            tool: { name: serverLine(threadLanguage(child.threadId), "server.teammates.sendFailed", { detail: child.result.split("\n", 1)[0]!.slice(0, 180) }), ok: false, ...(child.id ? { handoffId: child.id } : {}) } });
        }
        return;
      }
      if (child.kind === "assignment" && child.status === "completed") return;
      const group = parent.groupId ? store.group(parent.groupId) : undefined;
      if (parent.groupId ? !group || !store.groupTaskByThread(group.id, parent.threadId) : !store.taskByThread(parent.botId, parent.threadId)) return;
      const bot = store.bot(child.botId);
      if (store.messagesFor(parent.threadId).some(m => m.roomRequest?.id === child.id && m.roomRequest.phase === "result")) return;
      const problem = roomHandoffProblem(child, parent); if (child.status === "completed" && !problem && child.mode === "work" && !child.statusOnly) teamMessages.handedResult({ botId: child.botId, threadId: child.threadId, ...(child.groupId ? { groupId: child.groupId } : {}), text: redactSecretsInText(child.result) }, { botId: parent.botId, threadId: parent.threadId });
      const owner = directRequestOwners.get(parent.threadId);
      const result = redactSecretsInText(child.result.trim());
      const ownsRoot = owner?.generations.has(parent.id);
      const currentOwner = ownsRoot && !owner?.stopped ? owner : undefined;
      const durableRequest = !(ownsRoot && owner?.stopped) && parent.origin?.kind === "user" ? parent.origin.messageId : undefined;
      const sourceMessageId = currentOwner?.messageId ?? durableRequest;
      const viewer = sourceMessageId ? directReplyViewer(parent.threadId, sourceMessageId) : undefined;
      const ownedRequest = sourceMessageId && store.messagesFor(parent.threadId).find((message) => message.id === sourceMessageId);
      const privateReceipt = Boolean(privateTo && keptPrivate({ child: privateTo(child.threadId), parent: privateTo(parent.threadId) }));
      const readable = !problem && !privateReceipt && !parent.groupId && !child.groupId && !parent.parentId && bot && child.botId !== parent.botId
        && child.status === "completed" && ownedRequest
        && canReadDirectReply(viewer, parent.threadId) && canReadDirectReply(viewer, child.threadId);
      const collaboration = Boolean(readable && child.mode === "work" && parent.origin?.kind === "user" && ownedRequest && workOrigin(ownedRequest).kind === "user");
      const directConsult = readable && child.mode === "consult" && currentOwner?.directTeammateId === child.botId;
      const roomContribution = Boolean(!privateReceipt && parent.groupId && child.threadId !== parent.threadId && !problem && bot
        && child.status === "completed");
      const rows = collaboration || directConsult || roomContribution ? turnRows(child) : [];
      const answer = child.statusOnly || !(collaboration || directConsult || roomContribution) ? undefined : rows.findLast((message) =>
        message.role === "bot" && message.kind === "text" && message.turnTerminal && message.turnSucceeded
          && (message.text?.slice(0, 12_000).trim() === result || roomContribution && child.groupId === parent.groupId)
          && (!message.from || message.from.botId === child.botId)
          && (message.coordinatedAnswer === child.id || directConsult && message.coordinatedAnswer === undefined &&
            rows.some((request) => request.at <= message.at && request.roomRequest?.id === child.id && request.roomRequest.phase === "request")));
      const childTask = !child.groupId ? store.taskByThread(child.botId, child.threadId) : undefined;
      store.appendMessage(parent.threadId, answer && bot ? {
        role: "bot", kind: "text",
        directReply: { sourceThreadId: parent.threadId, threadId: child.threadId, messageId: answer.id },
        roomRequest: { id: child.id, phase: "result" },
        from: { botId: bot.id, name: bot.name, color: bot.color },
        requestMessageId: sourceMessageId,
        ...(child.groupId ? { comm: { groupId: child.groupId, threadId: child.threadId, withBotId: bot.id, withName: bot.name, withColor: bot.color } }
          : { threadRef: { botId: bot.id, threadId: child.threadId, title: childTask?.title ?? bot.name } }),
      } : {
        role: "bot", kind: "activity",
        roomRequest: { id: child.id, phase: "result" },
        from: bot ? { botId: bot.id, name: bot.name, color: bot.color } : undefined,
        tool: {
          name: teammateResultRow(threadLanguage(parent.threadId), child, ownThreads().name(parent, child) ?? bot?.name, problem, child.groupId ? store.group(child.groupId)?.name : undefined),
          ok: child.status === "completed" && !problem,
          ...(child.status === "completed" && !problem && child.result.trim()
            ? { output: redactSecretsInText(child.result.trim()).slice(0, 2_000) } : {}),
        },
        ...(child.groupId ? { comm: { groupId: child.groupId, threadId: child.threadId, withBotId: child.botId,
          withName: bot?.name ?? "Teammate", withColor: bot?.color ?? "blue" } }
          : privateReceipt || !childTask || (child.status === "cancelled" && child.result === "The source conversation was deleted") ? {}
          : { threadRef: { botId: child.botId, threadId: child.threadId, title: childTask.title ?? "Teammate work" } }),
      });
      if (group) store.markGroupThreadUnread(group.id, parent.threadId, true);
      else {
        if (!parent.parentId && parent.reply !== "poll") store.patchTask(parent.botId, parent.threadId, { unread: true });
        const source = store.bot(parent.botId);
        if (source) markTaskContextExternallyUpdated(source, parent.threadId);
      }
      if (!child.groupId && child.status === "completed" && !problem && !coordinator().activeDirect(child.threadId)) {
        if (collaboration) keepCollaborationThread(store, child, parent);
        else finishHandedThread(store, child.botId, child.threadId, parent.botId,
          (threadId) => botWaits().list(child.botId).some((wait) => wait.threadId === threadId));
      }
  };
}

export function keepCollaborationThread(
  store: Pick<Store, "taskByThread" | "patchTask" | "setTaskClosedBy">, child: HandoffView, parent: HandoffView,
): void {
  const task = store.taskByThread(child.botId, child.threadId);
  if (task?.openedBy?.threadId !== parent.threadId || task.openedBy.botId !== parent.botId || task.openedBy.roomLane || task.openedBy.burstId) return;
  const reopen = archivedOnResult(task);
  if (task.closedBy?.botId === parent.botId && (task.archivedAt === undefined || reopen)) {
    store.setTaskClosedBy(child.botId, child.threadId, null);
  }
  if (!task.collaboration || reopen) store.patchTask(child.botId, child.threadId, { collaboration: true, ...(reopen ? { archivedAt: undefined } : {}) });
}

export function recoverFinishedCollaborations(
  store: Pick<Store, "bots" | "messagesFor" | "taskByThread" | "setTaskClosedBy" | "patchTask">,
  nodes: () => HandoffView[], canRead: (threadId: string, messageId: string, destination: string) => boolean,
): void {
  const closed = new Set(store.bots.flatMap((bot) => (bot.tasks ?? [])
    .filter((task) => task.closedBy && task.openedBy?.threadId && !task.collaboration &&
      (task.archivedAt === undefined || archivedOnResult(task))).map((task) => task.threadId)));
  if (!closed.size) return;
  const history = nodes();
  const byId = new Map(history.map((node) => [node.id, node]));
  for (const child of history) {
    if (!closed.has(child.threadId) || !child.parentId || child.groupId || child.status !== "completed" || child.mode === "notify") continue;
    const parent = byId.get(child.parentId);
    if (!parent || parent.groupId || parent.parentId || parent.origin?.kind !== "user" || child.botId === parent.botId) continue;
    const origin = parent.origin;
    const sourceRows = store.messagesFor(parent.threadId);
    const report = sourceRows.find((row) => row.roomRequest?.id === child.id && row.roomRequest.phase === "result");
    if (!report || !store.messagesFor(child.threadId).some((row) => row.roomRequest?.id === child.id && row.roomRequest.phase === "request")) continue;
    const exact = origin.messageId ?? report.requestMessageId;
    const requests = sourceRows.filter((row) => {
      if (exact ? row.id !== exact : row.at > parent.createdAt) return false;
      const authored = workOrigin(row);
      return authored.kind === "user" && authored.request === origin.request;
    });
    if (requests.length !== 1 || !canRead(parent.threadId, requests[0]!.id, child.threadId)) continue;
    keepCollaborationThread(store, child, parent);
  }
}

export function mayReadCoordinatedMessage(
  message: Message, node: (id: string) => HandoffView | undefined, readable: (thread: string) => boolean,
  problem: CoordinatorReportDeps["roomHandoffProblem"],
): boolean {
  if (!message.roomRequest || !(message.directReply || message.threadRef || message.delegatedRequestFrom)) return true;
  const child = node(message.roomRequest.id);
  const parent = child?.parentId ? node(child.parentId) : undefined;
  return Boolean(child && parent && !problem(child, parent) && readable(child.threadId) && readable(parent.threadId));
}

export function bindCoordinatedAnswer(store: Pick<Store, "activePath" | "patchMessage">, node: HandoffView, turnId: string): void {
  const answer = store.activePath(node.threadId).findLast((row) => row.turnId === turnId && row.role === "bot" && row.kind === "text");
  if (answer) store.patchMessage(node.threadId, answer.id, { coordinatedAnswer: node.id });
}
