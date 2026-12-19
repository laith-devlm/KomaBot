import { randomUUID } from "node:crypto";
import type { RoomMemberLock } from "../room-member-lock.ts";
import type { RoomPick } from "../room-pointed.ts";
import type { BotRecord, Store } from "../store.ts";
import type { HandedRun } from "./acting-person.ts";
import type { LiveGoalRun } from "./goal-cards.ts";
import type { RoomRoundLine } from "./room-jobs.ts";
import { participantClaim, settleOperationClaims, waitForParticipant } from "./room-participant-operation.ts";

export interface GroupTurnOperation {
  id: string;
  threadId: string;
  botIds: Set<string>;
  cancelled: boolean;
  cancellation: AbortController;
  providerHandshakePending: boolean;
  queuedQueueIds?: string[];
  line?: RoomRoundLine;
  /** The person's room line this run answers, or the handed-on work it does. */
  requestMessageId?: string;
  handedFor?: HandedRun;
  goalRun?: LiveGoalRun;
  pick?: RoomPick;
  claimGeneration: Map<string, string>;
  plannedBotIds?: Set<string>;
  frozenContextIds?: Set<string>;
  frozenAnchorId?: string;
}

type Availability = "ready" | "busy" | "unavailable" | "cancelled";

export function createRoomOperations(deps: {
  store(): Pick<Store, "bot" | "groupByThread" | "onChange">;
  lock: RoomMemberLock;
  atCapacity(groupId: string): boolean;
  memberWorkingInLane(groupId: string, botId: string): boolean;
  publish(groupId: string): void;
  ended(groupId: string, operation: GroupTurnOperation): void;
  drain(): void;
  waitMs: number;
}) {
  const operations = new Map<string, Set<GroupTurnOperation>>();

  function begin(groupId: string, threadId: string, botIds: Iterable<string> = []): GroupTurnOperation {
    const operation: GroupTurnOperation = {
      id: randomUUID(), threadId, botIds: new Set(botIds), cancelled: false,
      cancellation: new AbortController(), providerHandshakePending: false, claimGeneration: new Map(),
    };
    const pending = operations.get(groupId) ?? new Set<GroupTurnOperation>();
    pending.add(operation);
    operations.set(groupId, pending);
    deps.publish(groupId);
    return operation;
  }

  function finish(groupId: string, operation: GroupTurnOperation): void {
    settleOperationClaims(operation.id, "stopped");
    deps.lock.releaseThread(operation.threadId);
    deps.ended(groupId, operation);
    const pending = operations.get(groupId);
    pending?.delete(operation);
    if (pending?.size === 0) operations.delete(groupId);
    deps.publish(groupId);
    deps.drain();
  }

  function claim(botId: string, operation: GroupTurnOperation): Availability {
    if (operation.cancelled || operation.cancellation.signal.aborted) return "cancelled";
    const participant = participantClaim(operation.claimGeneration.get(botId));
    if (participant?.phase === "stopping" || participant?.phase === "settled") return "cancelled";
    const store = deps.store(), bot = store.bot(botId), room = store.groupByThread(operation.threadId);
    if (!bot || bot.hidden) return "unavailable";
    if (room && (deps.atCapacity(room.id) || deps.memberWorkingInLane(room.id, botId))) return "busy";
    if (bot.busy || !deps.lock.claim(botId, operation.threadId)) return "busy";
    return "ready";
  }

  async function waitForMember(bot: BotRecord, operation: GroupTurnOperation, onWaiting: (detail: string) => void) {
    operation.botIds.delete(bot.id);
    const initial = claim(bot.id, operation);
    if (initial !== "busy") return initial;
    onWaiting(`${bot.name} is finishing another conversation.`);
    const participant = participantClaim(operation.claimGeneration.get(bot.id));
    return waitForParticipant(() => claim(bot.id, operation), (wake) => {
      const updated = deps.store().onChange(change => { if ((change.type === "bot" || change.type === "bot.deleted") && change.botId === bot.id) wake(); });
      const released = deps.lock.onRelease(() => wake());
      return () => { updated(); released(); };
    }, [operation.cancellation.signal, ...(participant ? [participant.cancellation.signal] : [])], deps.waitMs);
  }

  return { operations, begin, finish, waitForMember };
}
