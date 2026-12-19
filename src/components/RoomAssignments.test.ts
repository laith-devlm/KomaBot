// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import { RoomAssignmentList } from "./RoomAssignments";
import type { RoomAssignment } from "@/lib/room-assignments";

const node = (patch: Partial<RoomAssignment> & Pick<RoomAssignment, "id" | "status">): RoomAssignment => ({
  botId: "research", botName: "Research", threadId: "research-work", parentId: "root",
  requesterKind: "bot_turn", requesterName: "Lead", ...patch,
});

describe("room assignment list", () => {
  it("keeps two jobs for one bot apart, with the question and the result", () => {
    setLocale("en");
    const mail = node({
      id: "mail", status: "running", task: "Look up the mail host",
      question: "Which mailbox?", threadTitle: "Mail host",
    });
    const web = node({
      id: "web", status: "queued", task: "Look up the web host",
      result: "web.example", threadTitle: "Web host",
    });
    const html = renderToStaticMarkup(createElement(RoomAssignmentList, {
      threadId: "room-1",
      nodes: [mail, web],
      onOpen: () => {},
    }));
    expect(html).toContain("Lead asked Research");
    expect(html).toContain("Look up the mail host");
    expect(html).toContain("Look up the web host");
    expect(html).toContain("Working");
    expect(html).toContain("Queued");
    expect(html).toContain("Which mailbox?");
    expect(html).toContain("web.example");
    expect(html).not.toContain("From the start:");
    expect(html).toContain('data-room-assignments=""');
    expect(html).toContain('data-room-assignment="mail"');
    expect(html).toContain('data-room-assignment="web"');
    expect(html).not.toContain("Show in this thread");
    expect(html).toContain('data-room-assignment-open="mail"');
    expect(html).toContain("Open Mail host");
    expect(html).toContain("Open Web host");
    expect(html).toContain('dir="auto"');
    expect(html).toContain("ps-12");
    expect(html).not.toContain("data-assignment-stop");
    expect(html).not.toContain(">Stop<");
    expect(html).not.toMatch(/\b(?:pl|pr|ml|mr)-/);
  });

  it("leaves out the conversation's own turn and opens another room's thread only while that room still has it", () => {
    setLocale("en");
    const html = renderToStaticMarkup(createElement(RoomAssignmentList, {
      threadId: "room-1",
      nodes: [
        node({ id: "root", status: "running", parentId: undefined, threadId: "room-1", task: "Root words" }),
        node({ id: "here", status: "completed", threadId: "room-1", task: "Own turn", result: "Done here" }),
        node({ id: "mail", status: "running", threadId: "research-work", task: "Look up the mail host" }),
        node({ id: "other", status: "queued", threadId: "studio-other", task: "Other room", threadTitle: "Other work" }),
        node({ id: "gone", status: "queued", threadId: "missing", task: "Missing thread" }),
      ],
      canOpen: (row) => row.threadId === "research-work" || row.threadId === "studio-other",
      onOpen: () => {},
    }));
    expect(html).not.toContain("Root words");
    expect(html).not.toContain('data-room-assignment="root"');
    expect(html).toContain("Own turn");
    expect(html).toContain("Done here");
    expect(html).toContain('data-room-assignment="here"');
    expect(html).not.toContain('data-room-assignment-open="here"');
    expect(html).toContain("Look up the mail host");
    expect(html).toContain("Other room");
    expect(html).toContain("Missing thread");
    expect(html).toContain('data-room-assignment-open="mail"');
    expect(html).toContain('data-room-assignment-open="other"');
    expect(html).toContain("Open Other work");
    expect(html).not.toContain('data-room-assignment-open="gone"');
  });
});
