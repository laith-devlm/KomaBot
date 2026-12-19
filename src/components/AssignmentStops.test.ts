import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("@/state/store-select", () => ({ useStoreSelector: () => undefined }));
import type { Message } from "@/state/store";
import { HandoffChip } from "./HandoffReply";
import {
  AssignmentStopList, assignmentLabel, assignmentStopPath, stoppableNodes, withoutStopped, type StoppableAssignment,
} from "./AssignmentStops";

const threadId = "chat-1";
const node = (patch: Partial<StoppableAssignment> & Pick<StoppableAssignment, "id" | "status">): StoppableAssignment => ({
  parentId: "root", threadId: "helper-work", botName: "Research", ...patch,
});

const nodes: StoppableAssignment[] = [
  node({ id: "root", status: "running", parentId: undefined, threadId }),
  node({ id: "room", status: "running", groupId: "g1", threadId: "room-1", canStop: false }),
  node({ id: "own", status: "running", threadId }),
  node({ id: "done", status: "completed", result: "web.example.test" }),
  node({ id: "stopped", status: "cancelled", result: "Stopped by user" }),
  node({ id: "failed", status: "failed" }),
  node({ id: "queued", status: "queued", botName: "Research" }),
  node({ id: "running", status: "running", botName: "Research", result: "still looking" }),
  node({ id: "waiting", status: "waiting", botName: "Scout", parentId: "running", threadId: "scout-work" }),
  node({ id: "asking", status: "needs_input", botName: "Scout", question: "Which host?", threadId: "scout-work" }),
  node({ id: "resume", status: "resume", botName: "Research" }),
];

describe("assignment stop control", () => {
  it("stops only an open hand-off from this conversation, by the id the job returned", () => {
    expect(stoppableNodes(nodes, threadId).map((row) => row.id)).toEqual(["room", "queued", "running", "waiting", "asking", "resume"]);
    expect(assignmentStopPath(threadId, "running")).toBe("/api/threads/chat-1/job/running/stop");
    const markup = renderToStaticMarkup(createElement(AssignmentStopList, { threadId, nodes, onStop: () => {} }));
    expect(markup).toContain('data-assignment-stop="running"');
    expect(markup).toContain('data-assignment-stop="asking"');
    expect(markup).toContain("Stop Research");
    expect(markup).toContain("Stop Scout");
    expect(markup).toContain('data-assignment-question="asking"');
    expect(markup).toContain("Which host?");
    expect(markup).not.toContain("still looking");
    expect(markup).toContain('data-participant-operation="room"');
    expect(markup).not.toContain('data-assignment-stop="root"');
    expect(markup).not.toContain('data-assignment-stop="room"');
    expect(markup).not.toContain('data-assignment-stop="own"');
    expect(markup).not.toContain('data-assignment-stop="done"');
    expect(markup).not.toContain('data-assignment-stop="stopped"');
  });

  it("drops the stopped hand-off and the work under it, and keeps a sibling's result", () => {
    const next = withoutStopped(nodes, "running");
    expect(next.map((row) => row.id)).not.toContain("running");
    expect(next.map((row) => row.id)).not.toContain("waiting");
    expect(next.find((row) => row.id === "done")?.result).toBe("web.example.test");
    expect(next.find((row) => row.id === "asking")?.question).toBe("Which host?");
  });

  it("shows a refusal and leaves the hand-off listed", () => {
    const markup = renderToStaticMarkup(createElement(AssignmentStopList, {
      threadId, nodes: [node({ id: "running", status: "running" })], notice: "Only Ana can stop this request.", onStop: () => {},
    }));
    expect(markup).toContain("Only Ana can stop this request.");
    expect(markup).toContain('data-assignment-stop="running"');
  });

  it("leaves a teammate's reply on the hand-off chip", () => {
    const message: Message = {
      id: "h1-result", role: "bot", kind: "activity", at: 1,
      roomRequest: { id: "h1", phase: "result" },
      comm: { groupId: "room-1", threadId: "room-1-main", withBotId: "mira", withName: "Mira", withColor: "teal" },
      tool: { name: "Mira replied", ok: true, output: "Tests pass on main." },
    };
    const markup = renderToStaticMarkup(createElement("div", null,
      createElement(HandoffChip, { message, bots: [], title: "Open Mira", onClick: () => {} }),
      createElement(AssignmentStopList, { threadId, nodes: [node({ id: "running", status: "running", botName: "Mira" })], onStop: () => {} }),
    ));
    expect(markup).toContain('data-handoff-reply="h1"');
    expect(markup).toContain("Tests pass on main.");
    expect(markup).toContain('data-assignment-stop="running"');
    expect(markup).toContain("Stop Mira");
  });

  it("names two jobs on one bot by the title the job already returned", () => {
    const rows = [
      node({ id: "mail", status: "running", botName: "Research", threadTitle: "Mail host" }),
      node({ id: "web", status: "running", botName: "Research", threadTitle: "Web host" }),
    ];
    expect(rows.map((row) => assignmentLabel(row, rows))).toEqual(["Research · Mail host", "Research · Web host"]);
    const markup = renderToStaticMarkup(createElement(AssignmentStopList, { threadId, nodes: rows, onStop: () => {} }));
    expect(markup).toContain("Stop Research · Mail host");
    expect(markup).toContain("Stop Research · Web host");
  });

  it("separates two jobs that share a bot and a title by a question or position", () => {
    const rows = [
      node({ id: "mail-ask", status: "running", botName: "Research", threadTitle: "Lookup", question: "Which mailbox?" }),
      node({ id: "web-ask", status: "running", botName: "Research", threadTitle: "Lookup" }),
    ];
    expect(rows.map((row) => assignmentLabel(row, rows))).toEqual([
      "Research · Lookup · Which mailbox?",
      "Research · Lookup · 2",
    ]);
  });
});
