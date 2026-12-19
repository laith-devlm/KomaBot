import { expect, it } from "vitest";
import type { Message } from "@/state/store";
import { communicationTimeline } from "./communication-timeline";

const row = (id: string, patch: Partial<Message>): Message => ({ id, at: 1, role: "bot", kind: "text", ...patch });

it("keeps attributed replies and actionable failures in the timeline and puts operational evidence in details", () => {
  const result = { id: "assignment", phase: "result" } as const;
  const answer = row("answer", { text: "Actual **reply**", roomRequest: result });
  const conversation = row("genuine", { text: "Please check my work.", from: { botId: "peer", name: "Peer", color: "blue" } });
  const failed = row("failure", { kind: "activity", roomRequest: result, tool: { name: "Permission denied", ok: false } });
  const details = [
    row("same-room-send", {
      kind: "activity", from: { botId: "owner", name: "Lead", color: "green" },
      comm: { groupId: "room", threadId: "room-thread", withBotId: "peer", withName: "Peer", withColor: "blue" },
      tool: { name: "Sent to Peer", ok: true },
    }),
    row("routine", { kind: "activity", tool: { name: "read_file", ok: true } }),
    row("receipt", { kind: "activity", roomRequest: result, tool: { name: "Replied", ok: true, output: "Old result" } }),
    row("request", { roomRequest: { id: "assignment", phase: "request" }, text: "Internal coordination" }),
    row("budget", { kind: "activity", executionDetail: "tool-capacity" }),
    row("lookup", { kind: "activity", executionDetail: "tool-discovery" }),
  ];
  const approval = row("approval", { kind: "options" });
  expect(communicationTimeline([details[0]!, answer, ...details.slice(1), conversation, failed, approval]))
    .toEqual({ messages: [answer, conversation, failed, approval], details });
});
