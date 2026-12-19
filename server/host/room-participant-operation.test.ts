import { describe, expect, it, beforeEach } from "vitest";

import {
  _resetParticipantClaims,
  activeStopsFor,
  beginParticipantClaim,
  markParticipantPhase,
  parseParticipantInterrupt,
  participantClaim,
  settleParticipantClaim,
  stopParticipantClaim,
} from "./room-participant-operation.ts";

beforeEach(() => {
  _resetParticipantClaims();
});

describe("participant interrupt bodies", () => {
  it("keeps a legacy body and rejects a partial one", () => {
    expect(parseParticipantInterrupt({})).toEqual({ kind: "legacy", threadId: undefined });
    expect(parseParticipantInterrupt({ threadId: "thread-1" })).toEqual({ kind: "legacy", threadId: "thread-1" });
    expect(parseParticipantInterrupt({ operationId: "op-1" }).kind).toBe("invalid");
    expect(parseParticipantInterrupt({ threadId: "thread-1", operationId: "op-1", botId: "bee" }).kind).toBe("invalid");
    expect(parseParticipantInterrupt({ threadId: "bad id", operationId: "op-1", botId: "bee", generation: "g-1" }).kind).toBe("invalid");
  });
});

describe("exact participant claims", () => {
  it("stops one claim without cancelling its sibling, and a second stop is already ended", () => {
    const ada = beginParticipantClaim({ roomId: "room", threadId: "thread-1", operationId: "op-1", botId: "ada" });
    const bee = beginParticipantClaim({ roomId: "room", threadId: "thread-1", operationId: "op-1", botId: "bee" });
    expect(ada.generation).not.toBe(bee.generation);
    expect(activeStopsFor("room")?.map((stop) => stop.botId).sort()).toEqual(["ada", "bee"]);
    const stopped = stopParticipantClaim({ threadId: "thread-1", operationId: "op-1", botId: "ada", generation: ada.generation });
    expect(stopped).toMatchObject({ status: 200, body: { outcome: "stopped" }, interrupt: false });
    expect(activeStopsFor("room")?.map((stop) => stop.botId)).toEqual(["bee"]);
    expect(stopParticipantClaim({ threadId: "thread-1", operationId: "op-1", botId: "ada", generation: ada.generation }).body).toMatchObject({ outcome: "already-ended" });
    expect(participantClaim(bee.generation)?.phase).toBe("setup");
  });

  it("answers a stale generation as not found and retires a handshake so it cannot be reused", () => {
    const claim = beginParticipantClaim({ roomId: "room", threadId: "thread-1", operationId: "op-1", botId: "ada", childId: "child-1" });
    expect(stopParticipantClaim({ threadId: "thread-1", operationId: "op-1", botId: "ada", generation: "missing-generation" }).status).toBe(404);
    markParticipantPhase(claim.generation, "handshake");
    const stopped = stopParticipantClaim({ threadId: "thread-1", operationId: "op-1", botId: "ada", generation: claim.generation });
    expect(stopped).toMatchObject({ status: 200, interrupt: true, childId: "child-1" });
    settleParticipantClaim(claim.generation, "stopped");
    expect(activeStopsFor("room")).toBeNull();
    expect(stopParticipantClaim({ threadId: "thread-1", operationId: "op-1", botId: "ada", generation: claim.generation }).body).toMatchObject({ outcome: "already-ended" });
  });
});
