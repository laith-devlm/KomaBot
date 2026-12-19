import { randomUUID } from "node:crypto";
import { failedTurnTool } from "../../shared/failed-turn.ts";
import type { ApprovalMode } from "../../shared/approval-mode.ts";
import type { Coordinator, HandoffView } from "../coordinator.ts";
import type { WorkOrigin } from "../peer-provenance.ts";
import type { BotRecord, GroupRecord, Message, Store } from "../store.ts";
import type { ParticipantClaim } from "./room-participant-operation.ts";

type Operation = {
  threadId: string;
  botIds: Set<string>;
  cancellation: AbortController;
  cancelled: boolean;
  requestMessageId?: string;
};

interface Lane<T> {
  operation: T;
  claim?: ParticipantClaim;
  finished(): void;
}

export function createAddressedRoomLanes<T extends Operation>(deps: {
  store: Pick<Store, "taskByThread" | "groupByThread" | "appendMessage" | "deleteTask">;
  coordinator(): Pick<Coordinator, "beginTurn" | "enqueue" | "endTurn" | "stopHandoff">;
  open(room: GroupRecord, threadId: string, bot: BotRecord, text: string): string;
  level(bot: BotRecord, threadId: string): ApprovalMode;
  held(room: GroupRecord, botId: string): boolean;
  canRespond(room: GroupRecord, botId: string): boolean;
  canReadRequest(threadId: string, messageId: string): boolean;
  registerRoot(id: string, operation: T): void;
  finishClaim(claim: ParticipantClaim): void;
}) {
  const lanes = new Map<string, Lane<T>>();
  const admitting = new Map<string, T>();

  function problem(node: HandoffView): string | undefined {
    const opener = deps.store.taskByThread(node.botId, node.threadId)?.openedBy;
    if (!opener?.roomParticipant) return undefined;
    const operation = lanes.get(node.id)?.operation ?? admitting.get(node.threadId);
    if (!operation) return "Room execution was interrupted. Retry explicitly to run it again.";
    const { threadId, requestMessageId } = operation;
    const room = deps.store.groupByThread(threadId);
    if (operation.cancelled || !room || !requestMessageId || !room.memberIds.includes(node.botId) || deps.held(room, node.botId) ||
        !deps.canRespond(room, node.botId) || !deps.canReadRequest(threadId, requestMessageId)) {
      return "The room request or participant is no longer available.";
    }
  }

  function finish(id: string): void {
    const lane = lanes.get(id);
    if (!lane) return;
    lanes.delete(id);
    if (lane.claim) deps.finishClaim(lane.claim);
    lane.finished();
  }

  async function run(room: GroupRecord, operation: T, responders: readonly BotRecord[], request: Message, origin: WorkOrigin): Promise<void> {
    operation.botIds.clear();
    const { threadId } = operation;
    const fanOut = randomUUID();
    const coordinator = deps.coordinator();
    const text = request.text ?? "";
    await Promise.all(responders.map(async bot => {
      const rootId = randomUUID();
      const source = { groupId: room.id, threadId, botId: bot.id };
      let laneThreadId: string | undefined;
      try {
        laneThreadId = deps.open(room, threadId, bot, text);
        admitting.set(laneThreadId, operation);
        coordinator.beginTurn({ id: rootId, address: source, origin, brief: text, level: deps.level(bot, threadId), reply: "poll" });
        deps.registerRoot(rootId, operation);
        const { node } = coordinator.enqueue(source, rootId, undefined, { botId: bot.id, threadId: laneThreadId },
          text, { thread: "new", roomParticipant: true, reply: "poll", fanOut });
        await new Promise<void>(resolve => {
          admitting.delete(node.threadId);
          const stop = () => { coordinator.stopHandoff(node.id); };
          lanes.set(node.id, { operation, finished: () => { operation.cancellation.signal.removeEventListener("abort", stop); resolve(); } });
          coordinator.endTurn(rootId, { ok: true, text: "" });
          operation.cancellation.signal.addEventListener("abort", stop, { once: true });
          if (operation.cancelled) stop();
        });
      } catch (error) {
        if (laneThreadId) {
          admitting.delete(laneThreadId);
          deps.store.deleteTask(bot.id, laneThreadId);
        }
        coordinator.endTurn(rootId, { ok: true, text: "" });
        deps.store.appendMessage(threadId, { role: "bot", kind: "activity", from: { botId: bot.id, name: bot.name, color: bot.color },
          tool: failedTurnTool(error instanceof Error ? error.message : String(error)) });
      }
    }));
  }

  return { get: (id: string) => lanes.get(id), problem, finish, run };
}
