import { randomUUID } from "node:crypto";

import type { RequestAuth } from "../request-auth.ts";
import type { HandoffView } from "../coordinator.ts";
import type { GroupRecord } from "../store.ts";
import type { RoomActiveStop } from "../../shared/wire.ts";

const ID = /^[\w-]{1,128}$/;

export type ParticipantPhase = "setup" | "handshake" | "active" | "stopping" | "settled";

export interface ParticipantClaim {
  roomId: string;
  threadId: string;
  operationId: string;
  botId: string;
  generation: string;
  phase: ParticipantPhase;
  outcome?: "failed" | "stopped";
  childId?: string;
  cancellation: AbortController;
  interruptPending?: Promise<void>;
  /** Coordinator root this participant opened. Dependent children stop with the claim. */
  rootId?: string;
}

export type ParticipantInterrupt =
  | { kind: "legacy"; threadId?: string }
  | { kind: "invalid" }
  | { kind: "exact"; threadId: string; operationId: string; botId: string; generation: string };

export type StopClaimResult =
  | { status: 404; body: { error: string } }
  | { status: 200; body: { ok: true; outcome: "stopped" | "already-ended" }; interrupt: boolean; childId?: string; threadId: string; botId: string };

const claims = new Map<string, ParticipantClaim>();
const terminalClaims = new Map<string, ParticipantClaim>();
const TERMINAL_LIMIT = 128;

export function parseParticipantInterrupt(body: object): ParticipantInterrupt {
  const record = body as Record<string, unknown>;
  if (record.turnId !== undefined) return { kind: "invalid" };
  const named = ["operationId", "botId", "generation"].filter((key) => record[key] !== undefined);
  if (!named.length) {
    return { kind: "legacy", threadId: typeof record.threadId === "string" ? record.threadId : undefined };
  }
  const threadId = record.threadId;
  const operationId = record.operationId;
  const botId = record.botId;
  const generation = record.generation;
  if (typeof threadId !== "string" || typeof operationId !== "string" || typeof botId !== "string" || typeof generation !== "string") {
    return { kind: "invalid" };
  }
  if (![threadId, operationId, botId, generation].every((value) => ID.test(value))) return { kind: "invalid" };
  return { kind: "exact", threadId, operationId, botId, generation };
}

export function beginParticipantClaim(input: {
  roomId: string;
  threadId: string;
  operationId: string;
  botId: string;
  childId?: string;
}): ParticipantClaim {
  const generation = randomUUID();
  const claim: ParticipantClaim = { ...input, generation, phase: "setup", cancellation: new AbortController() };
  claims.set(generation, claim);
  return claim;
}

export function participantClaim(generation: string | undefined): ParticipantClaim | undefined {
  return generation ? claims.get(generation) ?? terminalClaims.get(generation) : undefined;
}

export function noteParticipantRoot(generation: string | undefined, rootId: string): void {
  const claim = generation ? claims.get(generation) : undefined;
  if (!claim || claim.phase === "settled" || claim.phase === "stopping") return;
  claim.rootId = rootId;
}

export function noteParticipantChild(generation: string | undefined, childId: string): void {
  const claim = generation ? claims.get(generation) : undefined;
  if (!claim || claim.phase === "settled" || claim.phase === "stopping") return;
  claim.childId = childId;
}

export function markParticipantPhase(generation: string | undefined, phase: ParticipantPhase): void {
  const claim = generation ? claims.get(generation) : undefined;
  if (!claim || claim.phase === "settled" || claim.phase === "stopping") return;
  claim.phase = phase;
}

export function settleParticipantClaim(generation: string | undefined, outcome: "failed" | "stopped"): void {
  const claim = generation ? claims.get(generation) : undefined;
  if (!claim || claim.phase === "settled") return;
  claim.phase = "settled";
  claim.outcome = outcome;
  claims.delete(claim.generation);
  terminalClaims.set(claim.generation, claim);
  if (terminalClaims.size > TERMINAL_LIMIT) terminalClaims.delete(terminalClaims.keys().next().value!);
}

export function settleOperationClaims(operationId: string, outcome: "failed" | "stopped"): void {
  for (const claim of claims.values()) {
    if (claim.operationId === operationId) settleParticipantClaim(claim.generation, outcome);
  }
}

export function activeStopsFor(roomId: string): RoomActiveStop[] | null {
  const list = [...claims.values()].filter((claim) =>
    claim.roomId === roomId && (claim.phase === "setup" || claim.phase === "handshake" || claim.phase === "active"));
  if (!list.length) return null;
  return list.map((claim) => ({
    threadId: claim.threadId,
    operationId: claim.operationId,
    botId: claim.botId,
    generation: claim.generation,
  }));
}

export function stopParticipantClaim(target: { threadId: string; operationId: string; botId: string; generation: string }): StopClaimResult {
  const claim = claims.get(target.generation) ?? terminalClaims.get(target.generation);
  if (!claim || claim.roomId === undefined || claim.threadId !== target.threadId || claim.operationId !== target.operationId || claim.botId !== target.botId) {
    return { status: 404, body: { error: "no such participant" } };
  }
  if (claim.phase === "settled" || claim.phase === "stopping") {
    return { status: 200, body: { ok: true, outcome: "already-ended" }, interrupt: false, threadId: claim.threadId, botId: claim.botId };
  }
  const interrupt = claim.phase === "handshake" || claim.phase === "active";
  const childId = claim.childId;
  claim.phase = "stopping";
  claim.cancellation.abort();
  return { status: 200, body: { ok: true, outcome: "stopped" }, interrupt, ...(childId ? { childId } : {}), threadId: claim.threadId, botId: claim.botId };
}

export function _resetParticipantClaims(): void {
  claims.clear();
  terminalClaims.clear();
}

type StopTarget = NonNullable<RoomActiveStop>;
interface ExactStopDeps {
  ownsThread(group: GroupRecord, threadId: string): boolean;
  visible(auth: RequestAuth, threadId: string): boolean;
  writeRefusal(auth: RequestAuth, threadId: string): string | null;
  assignmentRefusal(auth: RequestAuth, threadId: string, root: { rootId: string; rootThreadId: string }): string | null;
  node(id: string): HandoffView | undefined;
  stopChild(id: string): void;
  children(id: string): readonly HandoffView[];
  interrupt(claim: ParticipantClaim): Promise<void>;
  publish(roomId: string): void;
}

export function createExactRoomStop(deps: ExactStopDeps) {
  const missing = { status: 404, body: { error: "no such participant" } };
  const denied = (error: string) => ({ status: 403, body: { error, code: "stop_not_yours" } });
  return async (auth: RequestAuth, group: GroupRecord, target: StopTarget) => {
    const current = participantClaim(target.generation);
    if (!current || current.roomId !== group.id || current.threadId !== target.threadId ||
        current.operationId !== target.operationId || current.botId !== target.botId ||
        !deps.ownsThread(group, target.threadId) || !deps.visible(auth, target.threadId)) return missing;
    const blocked = deps.writeRefusal(auth, target.threadId);
    if (blocked) return denied(blocked);
    if (current.childId) {
      const child = deps.node(current.childId);
      const root = child && deps.node(child.rootId);
      if (!child?.parentId || !root || !deps.visible(auth, child.threadId) || !deps.visible(auth, root.threadId)) return missing;
      const refusal = deps.writeRefusal(auth, child.threadId) ?? deps.writeRefusal(auth, root.threadId) ??
        deps.assignmentRefusal(auth, child.threadId, { rootId: root.id, rootThreadId: root.threadId });
      if (refusal) return denied(refusal);
    } else if (current.rootId) {
      const refusal = deps.assignmentRefusal(auth, target.threadId, { rootId: current.rootId, rootThreadId: target.threadId });
      if (refusal) return denied(refusal);
    }
    const stopped = stopParticipantClaim(target);
    if (stopped.status === 200 && stopped.body.outcome === "stopped") {
      if (current.childId) deps.stopChild(current.childId);
      else {
        if (current.rootId) for (const child of deps.children(current.rootId)) deps.stopChild(child.id);
        if (stopped.interrupt) await deps.interrupt(current);
      }
      deps.publish(group.id);
    }
    return { status: stopped.status, body: stopped.body };
  };
}

type Availability = "ready" | "cancelled" | "unavailable" | "busy";
type WaitResult = Exclude<Availability, "busy"> | "timed_out";
export function waitForParticipant(
  check: () => Availability, subscribe: (wake: () => void) => () => void,
  signals: readonly AbortSignal[], timeout: number,
): Promise<WaitResult> {
  return new Promise((resolve) => {
    let done = false, unsubscribe = () => {};
    const finish = (result: WaitResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsubscribe();
      for (const signal of signals) signal.removeEventListener("abort", abort);
      resolve(result);
    };
    const abort = () => finish("cancelled");
    const recheck = () => {
      if (done) return;
      const state = check();
      if (state !== "busy") finish(state);
    };
    const timer = setTimeout(() => finish("timed_out"), timeout);
    timer.unref?.();
    unsubscribe = subscribe(recheck);
    for (const signal of signals) signal.addEventListener("abort", abort, { once: true });
    recheck();
  });
}
