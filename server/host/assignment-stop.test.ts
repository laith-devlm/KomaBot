import { describe, expect, it } from "vitest";

import type { RequestAuth } from "../request-auth.ts";
import { assignmentRootStopRefusal, createJobHandoffStopRefusal, liveAssignmentAsker, personOnRequestLine } from "./assignment-stop.ts";

const PRIYA = "p_priyapriyapriyapriyapr";
const TOM = "p_tomtomtomtomtomtomtomt";
const priya = { person: PRIYA, name: "Priya" };
const tom = { person: TOM, name: "Tom" };

describe("the person on a request line", () => {
  it("is the person the server recorded, and nobody for a relay, an aside, a bot's ask or an API line", () => {
    expect(personOnRequestLine({ role: "user", kind: "text", sender: { id: PRIYA, name: "Priya" } })).toEqual({ person: PRIYA, name: "Priya" });
    expect(personOnRequestLine({ role: "user", kind: "text", sender: { id: PRIYA, name: "Priya" }, relayed: true })).toBeUndefined();
    expect(personOnRequestLine({ role: "user", kind: "text", sender: { id: PRIYA, name: "Priya" }, aside: true })).toBeUndefined();
    expect(personOnRequestLine({ role: "user", kind: "text", sender: { id: PRIYA, name: "Priya" }, peerAsk: { botId: "b" } })).toBeUndefined();
    expect(personOnRequestLine({ role: "user", kind: "text", sender: { id: PRIYA, name: "Priya" }, via: "api" })).toBeUndefined();
    expect(personOnRequestLine({ role: "bot", kind: "text", sender: { id: PRIYA, name: "Priya" } })).toBeUndefined();
    expect(personOnRequestLine(undefined)).toBeUndefined();
  });
});

describe("which root is the live request", () => {
  const name = (person: string) => (person === TOM ? "tom@acme.test" : undefined);

  it("is the direct request's asker only when this root is one of that request's generations", () => {
    const direct = { generations: new Set(["root-tom"]), asker: tom };
    expect(liveAssignmentAsker({ rootId: "root-tom", direct, personName: name })).toEqual(tom);
    expect(liveAssignmentAsker({ rootId: "root-priya", direct, personName: name })).toBeUndefined();
  });

  it("is the room run's person, and nobody when that live run has no person", () => {
    expect(liveAssignmentAsker({ rootId: "room-root", room: { cancelled: false, handedPerson: TOM }, personName: name })).toEqual({ person: TOM, name: "Tom" });
    expect(liveAssignmentAsker({ rootId: "room-root", room: { cancelled: false, linePerson: PRIYA, lineName: "Priya" }, personName: name })).toEqual(priya);
    expect(liveAssignmentAsker({ rootId: "room-root", room: { cancelled: false }, personName: name })).toBeNull();
    expect(liveAssignmentAsker({ rootId: "room-root", room: { cancelled: true, handedPerson: TOM }, personName: name })).toBeUndefined();
  });

  it("does not treat the thread's direct request as the asker of a room run", () => {
    const direct = { generations: new Set(["room-root"]), asker: tom };
    expect(liveAssignmentAsker({ rootId: "room-root", direct, room: { cancelled: false, handedPerson: PRIYA }, personName: () => "Priya" })).toEqual(priya);
    expect(liveAssignmentAsker({ rootId: "room-root", direct, room: { cancelled: true, handedPerson: PRIYA }, personName: name })).toBeUndefined();
  });
});

describe("who may stop one hand-off", () => {
  const stop = (over: Partial<Parameters<typeof assignmentRootStopRefusal>[0]>) => assignmentRootStopRefusal({
    shared: true, liveAsker: tom, by: { person: TOM, admin: false }, language: undefined, ...over,
  });

  it("refuses the current turn's owner when the root was recorded for someone else", () => {
    expect(stop({ recordedPerson: PRIYA, recordedName: "Priya" })).toBe("Only Priya or an admin can stop this.");
    expect(stop({ recordedPerson: PRIYA, recordedName: "Priya", by: { person: PRIYA, admin: false } })).toBeNull();
    expect(stop({ recordedPerson: PRIYA, recordedName: "priya@acme.test", by: { person: TOM, admin: true } })).toBeNull();
  });

  it("uses the live request's asker only when nothing was recorded for this root", () => {
    expect(stop({})).toBeNull();
    expect(stop({ by: { person: PRIYA, admin: false } })).toBe("Only Tom or an admin can stop this.");
    expect(stop({ liveAsker: null, by: { person: PRIYA, admin: false } })).toBeNull();
  });

  it("refuses an earlier root with no record, and still lets an admin stop it", () => {
    expect(stop({ liveAsker: undefined, by: { person: TOM, admin: false } })).toBe("Only its asker or an admin can stop this.");
    expect(stop({ liveAsker: undefined, by: { person: TOM, admin: true } })).toBeNull();
  });

  it("keeps a private root on the private-chat rule, including a stop sent from that chat", () => {
    expect(stop({ shared: false, recordedPerson: PRIYA, by: { person: TOM, admin: false } })).toBeNull();
  });

  it("keeps a room root on the room's asker when the stop is not sent from the room", () => {
    expect(stop({ recordedPerson: PRIYA, recordedName: "Priya", liveAsker: null, by: { person: TOM, admin: false } })).toBe("Only Priya or an admin can stop this.");
  });
});

describe("a hand-off stop reads the root it belongs to", () => {
  const auth: RequestAuth = { kind: "loopback", scopes: [] };
  const unused = () => { throw new Error("not this root"); };

  it("is not stoppable when the hand-off is missing", () => {
    const stop = createJobHandoffStopRefusal({
      groupByThread: unused, directRequest: unused, roomRun: unused, messagesFor: unused, handedRun: unused,
      shared: unused, asker: unused, personName: unused, actor: unused, language: unused,
    });
    expect(stop(auth, "source", undefined)).toBe("This stop is not available.");
  });

  it("uses the run stored for this root, not the room's latest direct request", () => {
    const directRequest = () => { throw new Error("a room's latest direct request is not this root"); };
    const recorded = createJobHandoffStopRefusal({
      groupByThread: () => ({ id: "room" }), directRequest, roomRun: () => ({ cancelled: false, handedFor: { person: TOM } }),
      messagesFor: () => [], handedRun: () => ({ person: PRIYA }), shared: () => true, asker: directRequest,
      personName: () => "Priya", actor: () => ({ person: TOM, admin: false }), language: () => undefined,
    });
    expect(recorded(auth, "source", { rootId: "room-root", rootThreadId: "room-thread" })).toBe("Only Priya or an admin can stop this.");
    const fromTheLine = createJobHandoffStopRefusal({
      groupByThread: () => ({ id: "room" }), directRequest, roomRun: () => ({ cancelled: false, requestMessageId: "line-1" }),
      messagesFor: () => [{ id: "line-1", role: "user", kind: "text", sender: { id: PRIYA, name: "Priya" } }],
      handedRun: () => undefined, shared: () => true, asker: directRequest,
      personName: () => "Priya", actor: () => ({ person: TOM, admin: false }), language: () => undefined,
    });
    expect(fromTheLine(auth, "source", { rootId: "room-root", rootThreadId: "room-thread" })).toBe("Only Priya or an admin can stop this.");
  });
});
