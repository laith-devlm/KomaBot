import { describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import {
  roomAssignmentCanOpen, roomAssignmentMark, roomAssignmentMessageId, roomAssignmentStatus, roomDelegatedRows, roomRequesterName, type RoomAssignment,
} from "./room-assignments";

const node = (patch: Partial<RoomAssignment> & Pick<RoomAssignment, "id">): RoomAssignment => ({
  botId: "research", botName: "Research", threadId: "room-1", status: "running",
  requesterKind: "bot_turn", requesterName: "Lead", task: "Look up the mail host", ...patch,
});

describe("room assignment projection", () => {
  it("uses the assignment's own status word", () => {
    setLocale("en");
    expect(roomAssignmentStatus("queued")).toBe("Queued");
    expect(roomAssignmentStatus("running")).toBe("Working");
    expect(roomAssignmentStatus("waiting")).toBe("Waiting");
    expect(roomAssignmentStatus("needs_input")).toBe("Waiting for an answer");
    expect(roomAssignmentStatus("resume")).toBe("Ready to go on");
    expect(roomAssignmentStatus("completed")).toBe("Done");
    expect(roomAssignmentStatus("failed")).toBe("Failed");
    expect(roomAssignmentStatus("cancelled")).toBe("Stopped");
    expect(roomAssignmentStatus("mystery")).toBeNull();
  });

  it("names a bot asker, and a person, a routine or an outside run without a bot", () => {
    setLocale("en");
    expect(roomRequesterName(node({ id: "a" }))).toBe("Lead");
    expect(roomRequesterName(node({ id: "b", requesterKind: "person", requesterName: "Lead" }))).toBe("A person");
    expect(roomRequesterName(node({ id: "c", requesterKind: "routine_run", requesterName: undefined }))).toBe("A routine");
    expect(roomRequesterName(node({ id: "d", requesterKind: "external_runtime" }))).toBe("Somewhere else");
  });

  it("keeps two jobs for one bot apart by the task, then the question, then the id", () => {
    const mail = node({ id: "mail", task: "Look up the mail host" });
    const web = node({ id: "web", task: "Look up the web host" });
    expect(roomAssignmentMark(mail, [mail, web])).toBeNull();
    expect(roomAssignmentMark(web, [mail, web])).toBeNull();
    const shared = [
      node({ id: "mail-ask", task: "Lookup", question: "Which mailbox?" }),
      node({ id: "web-ask", task: "Lookup" }),
    ];
    expect(shared.map((row) => roomAssignmentMark(row, shared))).toEqual(["Which mailbox?", "web-ask"]);
  });

  it("keeps the conversation's own turn out, and opens another room's thread when that room still has it", () => {
    const root = node({ id: "root", threadId: "room-1" });
    const own = node({ id: "own", parentId: "root", threadId: "room-1" });
    const mail = node({ id: "mail", parentId: "root", threadId: "research-work" });
    const other = node({ id: "other", parentId: "root", threadId: "studio-other", groupId: "studio" });
    const missing = node({ id: "missing", parentId: "root", threadId: "gone" });
    expect(roomDelegatedRows([root, own, mail, other, missing]).map((row) => row.id)).toEqual(["own", "mail", "other", "missing"]);
    const owners = [
      { threadId: "research-main", tasks: [{ threadId: "research-work" }] },
      { threadId: "studio-main", tasks: [{ threadId: "studio-other" }] },
    ];
    expect(roomAssignmentCanOpen(mail, owners)).toBe(true);
    expect(roomAssignmentCanOpen(other, owners)).toBe(true);
    expect(roomAssignmentCanOpen(missing, owners)).toBe(false);
  });

  it("points at the result already in this thread, and otherwise at the request", () => {
    const messages = [
      { id: "req", roomRequest: { id: "mail", phase: "request" } },
      { id: "out", roomRequest: { id: "mail", phase: "result" } },
      { id: "only", roomRequest: { id: "web", phase: "request" } },
    ];
    expect(roomAssignmentMessageId(messages, "mail")).toBe("out");
    expect(roomAssignmentMessageId(messages, "web")).toBe("only");
    expect(roomAssignmentMessageId(messages, "gone")).toBeUndefined();
  });
});
