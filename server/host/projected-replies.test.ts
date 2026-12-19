import { describe, expect, it } from "vitest";
import type { RuntimeEvent } from "../contracts.ts";
import type { HandoffView } from "../coordinator.ts";
import { createProjectedReplies } from "./projected-replies.ts";

type Frame = { kind: "runtime"; event: Extract<RuntimeEvent, { type: "reply.projected" }> };

function fixture() {
  const child = { id: "child", parentId: "parent", threadId: "execution", botId: "bot", status: "running" } as HandoffView;
  const parent = { id: "parent", threadId: "origin" } as HandoffView;
  const sent: Frame[] = [];
  let allowed = true;
  const replies = createProjectedReplies({
    assignment: () => child.id,
    node: id => id === child.id ? child : id === parent.id ? parent : undefined,
    operation: () => "room-operation",
    speaker: () => ({ id: "bot", name: "Pika", color: "blue" }),
    allowed: () => allowed,
    publish: frame => sent.push(frame),
  });
  const event = { eventId: "provider", provider: "claudeAgent", threadId: "execution", createdAt: "", turnId: "first", itemId: "item" };
  const delta = (text: string) => replies.observe({ ...event, type: "content.delta", streamKind: "assistant_text", delta: text });
  return { replies, sent, child, event, delta, revoke: () => { allowed = false; } };
}

describe("projected replies", () => {
  it("checks both conversations for live delivery, replay, and reconnect snapshots", () => {
    const { replies, sent, delta, revoke } = fixture();
    const readable = new Set(["execution", "origin"]);
    const read = (id: string) => readable.has(id);
    const viewer = {};
    delta("first ");
    expect(replies.forViewer({}, sent[0]!.event, id => id === "origin")).toBeNull();
    expect(replies.forViewer({}, sent[0]!.event, id => id === "execution")).toBeNull();
    expect(replies.forViewer(viewer, sent[0]!.event, read)?.event.text).toBe("first ");
    delta("second ");
    expect(replies.forViewer({}, sent[0]!.event, read)).toBeNull();
    expect(replies.forViewer({}, replies.current()[0]!.event, read)?.event).toMatchObject({
      text: "first second ", executionThreadId: "execution", threadId: "origin", operationId: "room-operation",
    });

    readable.delete("execution");
    expect(replies.revoked(viewer, read)).toBe(true);
    expect(replies.forViewer(viewer, sent[1]!.event, read)?.event.text).toBeNull();
    expect(replies.forViewer({}, replies.current()[0]!.event, read)).toBeNull();
    revoke();
    expect(replies.forViewer({}, sent[1]!.event, () => true)).toBeNull();
  });

  it("clears retries and rejects replay after settlement", () => {
    const { replies, child, event, sent, delta } = fixture();
    delta("abandoned ");
    replies.observe({ ...event, type: "turn.retrying", attempt: 1, delayMs: 0, reason: "provider retry" });
    expect(sent[1]?.event.text).toBeNull();
    delta("replacement ");
    expect(replies.current()[0]?.event.text).toBe("replacement ");
    child.status = "completed";
    expect(replies.forViewer({}, sent[2]!.event, () => true)).toBeNull();
    replies.clear(child.id);
    expect(replies.current()).toEqual([]);
  });
});
