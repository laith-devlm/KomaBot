// Security invariant: stopping one hand-off is allowed for that hand-off's root, not for whoever owns the conversation's
// current turn. The person is the one recorded when the root handed work on. A root with no record is stoppable only
// while it is still that conversation's live request, or by an admin. A private root keeps the private-chat rule. A
// room root stays a room root when the stop is sent from a private descendant.
import { shownPersonName } from "../../shared/bot-owner.ts";
import type { RequestAuth } from "../request-auth.ts";
import { serverLine } from "../server-lines.ts";
import { mayStop, type Actor, type RunAsker } from "./run-owner.ts";

const PERSON = /^p_[\w-]{22}$/;

type RequestLine = {
  role: string;
  kind: string;
  peerAsk?: unknown;
  relayed?: boolean;
  aside?: boolean;
  via?: string;
  sender?: { id?: string; name?: string };
};

/** The person whose own line this is, as the server stored it. A relay, an aside, a bot's ask or an API line is nobody's. */
export function personOnRequestLine(line: RequestLine | undefined): { person: string; name: string } | undefined {
  if (!line || line.role !== "user" || line.kind !== "text" || line.peerAsk || line.relayed || line.aside || line.via === "api") return undefined;
  const person = line.sender?.id;
  return person && PERSON.test(person) ? { person, name: line.sender?.name ?? person } : undefined;
}

/** The asker of this root when it is still the live request. Undefined when it is an earlier root. Null when the live
 * request is one no person asked for. A room run for this root is that request; the thread's direct request is not. */
export function liveAssignmentAsker(input: {
  rootId: string;
  direct?: { generations: ReadonlySet<string>; asker: RunAsker };
  room?: { cancelled: boolean; handedPerson?: string; linePerson?: string; lineName?: string };
  personName(person: string): string | undefined;
}): RunAsker | null | undefined {
  const room = input.room;
  if (room) {
    if (room.cancelled) return undefined;
    const person = room.handedPerson ?? room.linePerson;
    if (!person || !PERSON.test(person)) return null;
    const raw = room.handedPerson ? input.personName(person) ?? person : room.lineName ?? person;
    return { person, name: shownPersonName(raw) };
  }
  return input.direct?.generations.has(input.rootId) ? input.direct.asker : undefined;
}

export interface AssignmentRootStop {
  /** Several people write in the root's conversation. */
  shared: boolean;
  /** The person recorded for this root when it handed work on. Absent: nothing was recorded. */
  recordedPerson?: string;
  recordedName?: string;
  /** Undefined: this root is not the live request. Null: the live request is nobody's. */
  liveAsker: RunAsker | null | undefined;
  by: Actor;
  language: string | undefined;
}

/** The sentence someone who may not stop this root's hand-off reads, or null when they may. */
export function assignmentRootStopRefusal(input: AssignmentRootStop): string | null {
  if (!input.shared) return null;
  const recorded = input.recordedPerson && PERSON.test(input.recordedPerson)
    ? { person: input.recordedPerson, name: shownPersonName(input.recordedName ?? input.recordedPerson) }
    : undefined;
  const asker = recorded ?? input.liveAsker;
  if (asker === undefined) {
    return input.by.admin ? null : serverLine(input.language, "server.runOwner.onlyAskerStops", { name: "its asker" });
  }
  return mayStop({ shared: true, asker, by: input.by }) ? null : serverLine(input.language, "server.runOwner.onlyAskerStops", { name: asker?.name ?? "its asker" });
}

interface JobHandoffStopDeps {
  groupByThread(threadId: string): unknown;
  directRequest(threadId: string): { generations: ReadonlySet<string> } | undefined;
  roomRun(rootId: string): { requestMessageId?: string; cancelled: boolean; handedFor?: { person: string } } | undefined;
  messagesFor(threadId: string): readonly (RequestLine & { id: string })[];
  handedRun(rootId: string): { person: string } | undefined;
  shared(threadId: string): boolean;
  asker(threadId: string): RunAsker;
  personName(person: string): string | undefined;
  actor(auth: RequestAuth): Actor;
  language(threadId: string): string | undefined;
}

/** The sentence someone who may not stop this hand-off's root reads, or null when they may. A missing hand-off is not stoppable. */
export function createJobHandoffStopRefusal(deps: JobHandoffStopDeps) {
  return function jobHandoffStopRefusal(auth: RequestAuth, _sourceThreadId: string, handoff: { rootId: string; rootThreadId: string } | undefined): string | null {
    if (!handoff) return "This stop is not available.";
    // Security invariant: a room's latest direct request is whoever is current there, not this root. Only the run stored
    // for this root id can say whose room request it is.
    const direct = deps.groupByThread(handoff.rootThreadId) ? undefined : deps.directRequest(handoff.rootThreadId);
    const run = deps.roomRun(handoff.rootId);
    const line = run?.requestMessageId ? deps.messagesFor(handoff.rootThreadId).find((message) => message.id === run.requestMessageId) : undefined;
    const speaker = personOnRequestLine(line);
    const recorded = deps.handedRun(handoff.rootId);
    return assignmentRootStopRefusal({
      shared: deps.shared(handoff.rootThreadId),
      ...(recorded ? { recordedPerson: recorded.person, recordedName: deps.personName(recorded.person) } : {}),
      liveAsker: liveAssignmentAsker({
        rootId: handoff.rootId,
        ...(direct ? { direct: { generations: direct.generations, asker: deps.asker(handoff.rootThreadId) } } : {}),
        ...(run ? { room: { cancelled: run.cancelled, ...(run.handedFor ? { handedPerson: run.handedFor.person } : {}), ...(speaker ? { linePerson: speaker.person, lineName: speaker.name } : {}) } } : {}),
        personName: (person) => deps.personName(person),
      }),
      by: deps.actor(auth),
      language: deps.language(handoff.rootThreadId),
    });
  };
}
