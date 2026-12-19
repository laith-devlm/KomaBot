import { isToolStep } from "@/lib/activity-runs";
import type { Message } from "@/state/store";

export function isCommunicationDetail(message: Message): boolean {
  if (message.tool?.ok === false || message.tool?.setup || message.tool?.rescue) return false;
  if (message.executionDetail || message.roomRequest?.phase === "request") return true;
  if (message.kind !== "activity" || !message.tool) return false;
  const recipient = message.threadRef?.botId ?? message.comm?.withBotId;
  return isToolStep(message) || message.roomRequest?.phase === "result" ||
    Boolean(recipient && (message.tool.handoffId || message.sentDirectly ||
      (message.tool.ok === true && message.from && recipient !== message.from.botId)));
}

export function communicationTimeline(messages: Message[]) {
  const details = messages.filter(isCommunicationDetail);
  return { messages: details.length ? messages.filter((row) => !isCommunicationDetail(row)) : messages, details };
}
