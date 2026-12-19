import { randomUUID } from "node:crypto";
import type { RuntimeEvent } from "../contracts.ts";
import type { HandoffView } from "../coordinator.ts";
import { redactSecretsInText } from "../redact.ts";
import type { BotRecord } from "../store.ts";

type Projection = Extract<RuntimeEvent, { type: "reply.projected" }>;
type Frame = { kind: "runtime"; event: Projection };

export interface ProjectedReplyDeps {
  assignment(threadId: string): string | undefined;
  node(id: string): HandoffView | undefined;
  operation(id: string): string | undefined;
  speaker(id: string): Pick<BotRecord, "id" | "name" | "color"> | undefined;
  allowed(child: HandoffView, parent: HandoffView): boolean;
  publish(frame: Frame): void;
}

export function createProjectedReplies(deps: ProjectedReplyDeps) {
  const replies = new Map<string, { frame: Frame; itemId?: string; text: string; complete?: boolean }>();
  const seen = new WeakMap<object, Set<string>>();

  function clear(id: string): void {
    const reply = replies.get(id);
    if (!reply) return;
    replies.delete(id);
    deps.publish({ kind: "runtime", event: { ...reply.frame.event, eventId: randomUUID(), text: null } });
  }

  function observe(event: RuntimeEvent): void {
    const delta = event.type === "content.delta" && event.streamKind === "assistant_text";
    const completed = event.type === "item.completed" && event.itemType === "assistant_text";
    const reset = event.type === "turn.retrying" || event.type === "turn.started" || event.type === "session.exited" ||
      event.type === "cap.exhausted" || event.type === "runtime.error" && event.terminal || event.type === "turn.completed" && !event.ok;
    if (!delta && !reset && !completed) return;
    const id = deps.assignment(event.threadId);
    const child = id && deps.node(id);
    const parent = child && child.parentId ? deps.node(child.parentId) : undefined;
    if (!child || !parent || child.threadId !== event.threadId || child.status !== "running") return;
    const previous = replies.get(child.id);
    if (reset || !deps.allowed(child, parent)) { clear(child.id); return; }
    if (completed) {
      if (previous?.frame.event.turnId === event.turnId && previous?.itemId === event.itemId && previous) previous.complete = true;
      return;
    }
    if (!delta || !event.turnId) return;
    const bot = deps.speaker(child.botId);
    if (!bot) return;
    const prefix = previous && !previous.complete && previous.frame.event.turnId === event.turnId && previous.itemId === event.itemId ? previous.text : "";
    const text = (prefix + event.delta).slice(0, 12_000);
    const boundary = Math.max(text.lastIndexOf(" "), text.lastIndexOf("\n")) + 1;
    const frame: Frame = { kind: "runtime", event: {
      type: "reply.projected", eventId: randomUUID(), provider: event.provider, createdAt: event.createdAt,
      threadId: parent.threadId, executionThreadId: child.threadId, turnId: event.turnId,
      assignmentId: child.id, parentAssignmentId: parent.id, operationId: deps.operation(child.id) ?? parent.id,
      speaker: { botId: bot.id, name: bot.name, color: bot.color },
      text: redactSecretsInText(text.slice(0, boundary)),
    } };
    replies.set(child.id, { frame, text, itemId: event.itemId });
    if (frame.event.text || previous?.frame.event.text) deps.publish(frame);
  }

  function authorized(event: Projection, readable: (id: string) => boolean): boolean {
    const child = deps.node(event.assignmentId);
    const parent = child?.parentId ? deps.node(child.parentId) : undefined;
    return Boolean(child && parent && parent.id === event.parentAssignmentId &&
      child.threadId === event.executionThreadId && parent.threadId === event.threadId &&
      readable(child.threadId) && readable(parent.threadId) && deps.allowed(child, parent));
  }

  function forViewer(client: object, event: Projection, readable: (id: string) => boolean): Frame | null {
    let previous = seen.get(client);
    if (event.text !== null && replies.get(event.assignmentId)?.frame.event.eventId === event.eventId &&
        deps.node(event.assignmentId)?.status === "running" && authorized(event, readable)) {
      if (!previous) seen.set(client, previous = new Set());
      previous.add(event.assignmentId);
      return { kind: "runtime", event };
    }
    return previous?.delete(event.assignmentId) ? { kind: "runtime", event: { ...event, text: null } } : null;
  }

  function revoked(client: object, readable: (id: string) => boolean): boolean {
    for (const id of seen.get(client) ?? []) {
      const event = replies.get(id)?.frame.event;
      if (event && !authorized(event, readable)) return true;
    }
    return false;
  }

  return { clear, observe, forViewer, revoked, current: () => [...replies.values()].filter(reply => reply.frame.event.text).map(reply => reply.frame) };
}
