// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadLocale, setLocale } from "@/lib/i18n";
import type { RoomAssignment } from "@/lib/room-assignments";

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(),
  groups: [] as Array<{ id: string; name: string; threadId: string; tasks: Array<{ threadId: string }> }>,
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({
      state: {
        ...original.initialState,
        bots: [{ id: "research", name: "Research", threadId: "research-main", tasks: [{ threadId: "research-work" }] }],
        groups: fixture.groups,
      },
      dispatch: fixture.dispatch,
    }),
  };
});

const { RoomAssignments } = await import("./RoomAssignments");

interface Pending {
  url: string;
  method: string;
  headers: Headers;
  resolve: (response: Response) => void;
  settled: boolean;
}

const pending: Pending[] = [];
const baseMessages = [{ id: "out", roomRequest: { id: "mail", phase: "result" as const } }];

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function job(nodes: RoomAssignment[], version: string, since = 5_000, state = "running"): Response {
  return json(200, { nodes, version, since, state });
}

function row(patch: Partial<RoomAssignment> & Pick<RoomAssignment, "id" | "status">): RoomAssignment {
  return {
    botId: "research", botName: "Research", threadId: "research-work", parentId: "root",
    requesterKind: "bot_turn", requesterName: "Lead", task: "Look up the mail host", ...patch,
  };
}

function jobUrl(threadId: string, waited = false): (url: string, method: string) => boolean {
  const first = `/api/threads/${threadId}/job?projection=desktop-room`;
  return (url, method) => method === "GET" && (waited
    ? url.startsWith(`${first}&`) && url.includes("wait=")
    : url === first);
}

function take(match: (url: string, method: string) => boolean): Pending {
  const found = pending.find((entry) => !entry.settled && match(entry.url, entry.method));
  if (!found) throw new Error(`no request among ${pending.map((entry) => `${entry.method} ${entry.url}`).join(" | ") || "none"}`);
  return found;
}

function answer(entry: Pending, response: Response) {
  entry.settled = true;
  entry.resolve(response);
}

function unsettled(): Pending[] {
  return pending.filter((entry) => !entry.settled);
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setLocale("en");
  fixture.dispatch.mockClear();
  fixture.groups = [];
  pending.length = 0;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => new Promise<Response>((resolve) => {
    pending.push({ url: String(url), method: init?.method ?? "GET", headers: new Headers(init?.headers), resolve, settled: false });
  })));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root.unmount());
  host.remove();
  for (const entry of pending) if (!entry.settled) answer(entry, json(500, { error: "closed" }));
  pending.length = 0;
  vi.unstubAllGlobals();
  setLocale("en");
});

async function show(threadId: string, extra?: Partial<Pick<Parameters<typeof RoomAssignments>[0], "messages" | "active">>) {
  await act(async () => root.render(createElement(RoomAssignments, {
    threadId,
    messages: extra?.messages ?? baseMessages,
    active: extra?.active,
  })));
}

describe("room assignments on the open thread", () => {
  it("reads the desktop room projection in the background and opens the bot's own thread", async () => {
    await show("room-1");
    const first = take(jobUrl("room-1"));
    expect(first.headers.get("x-komabot-background")).toBe("1");
    await act(async () => answer(first, job([
      row({ id: "root", status: "running", parentId: undefined, threadId: "room-1", task: "Root words" }),
      row({ id: "here", status: "completed", parentId: "root", threadId: "room-1", task: "Own turn", result: "Done here" }),
      row({ id: "mail", status: "running", question: "Which mailbox?" }),
      row({ id: "web", status: "queued", task: "Look up the web host" }),
    ], "v1")));
    expect(host.textContent).not.toContain("Root words");
    expect(host.querySelector('[data-room-assignment="here"]')?.textContent).toContain("Own turn");
    expect(host.querySelector('[data-room-assignment-open="here"]')).toBeNull();
    expect(host.querySelector('[data-room-assignment="mail"]')?.textContent).toContain("Look up the mail host");
    expect(host.querySelector('[data-room-assignment="web"]')?.textContent).toContain("Look up the web host");
    expect(host.querySelector("[data-assignment-stop]")).toBeNull();
    expect(host.querySelector("[data-room-assignment-show]")).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-room-assignment-open="web"]')!.click());
    expect(fixture.dispatch.mock.calls.map((call) => call[0].type)).toContain("switchTask");
  });

  it("opens another room's thread through that room, and offers no open for a thread that is gone", async () => {
    fixture.groups = [{ id: "studio", name: "Studio", threadId: "studio-main", tasks: [{ threadId: "studio-other" }] }];
    await show("room-1");
    const first = take(jobUrl("room-1"));
    await act(async () => answer(first, job([
      row({ id: "other", status: "queued", threadId: "studio-other", threadTitle: "Other work", task: "Other room" }),
      row({ id: "gone", status: "queued", threadId: "missing-thread", task: "Missing thread" }),
    ], "v1")));
    expect(host.querySelector('[data-room-assignment-open="other"]')).not.toBeNull();
    expect(host.querySelector('[data-room-assignment-open="gone"]')).toBeNull();
    expect(host.textContent).toContain("Missing thread");
    await act(async () => host.querySelector<HTMLButtonElement>('[data-room-assignment-open="other"]')!.click());
    const actions = fixture.dispatch.mock.calls.map((call) => call[0]);
    expect(actions).toContainEqual({ type: "select", id: "studio" });
    expect(actions).toContainEqual({ type: "switchGroupTask", groupId: "studio", threadId: "studio-other" });
    expect(actions.some((action) => action.type === "switchTask")).toBe(false);
  });

  it("clears the rows as soon as the job read is refused", async () => {
    await show("room-1");
    const first = take(jobUrl("room-1"));
    await act(async () => answer(first, job([row({ id: "mail", status: "running" })], "v1")));
    expect(host.querySelector('[data-room-assignment="mail"]')).not.toBeNull();
    const waited = take(jobUrl("room-1", true));
    await act(async () => answer(waited, json(403, { error: "no such conversation" })));
    expect(host.querySelector("[data-room-assignment]")).toBeNull();
    expect(unsettled().some((entry) => entry.url.includes("/job"))).toBe(false);
  });

  it("stops polling an idle room with no hand-off, and reads again when the room changes", async () => {
    await show("room-1");
    const first = take(jobUrl("room-1"));
    expect(first.headers.get("x-komabot-background")).toBe("1");
    await act(async () => answer(first, job([
      row({ id: "root", status: "completed", parentId: undefined, threadId: "room-1" }),
    ], "v-idle", 5_000, "idle")));
    expect(host.querySelector("[data-room-assignment]")).toBeNull();
    expect(unsettled()).toEqual([]);
    await show("room-1");
    expect(unsettled()).toEqual([]);
    const messages = [...baseMessages, { id: "later", roomRequest: { id: "mail", phase: "request" as const } }];
    await show("room-1", { messages });
    const again = take(jobUrl("room-1"));
    expect(again.headers.get("x-komabot-background")).toBe("1");
    await act(async () => answer(again, job([], "v2", 6_000, "idle")));
    expect(unsettled()).toEqual([]);
    await show("room-1", { messages, active: true });
    const active = take(jobUrl("room-1"));
    expect(active.headers.get("x-komabot-background")).toBe("1");
    await act(async () => answer(active, job([], "v3", 7_000, "running")));
    const waited = take(jobUrl("room-1", true));
    expect(waited.url).toContain("version=v3");
  });

  it("ignores a job read from the thread that was left", async () => {
    await show("room-a");
    const first = take(jobUrl("room-a"));
    await act(async () => answer(first, job([row({ id: "old", status: "running" })], "v1")));
    expect(host.querySelector('[data-room-assignment="old"]')).not.toBeNull();
    const waited = take(jobUrl("room-a", true));
    await show("room-b");
    expect(host.querySelector('[data-room-assignment="old"]')).toBeNull();
    const next = take(jobUrl("room-b"));
    await act(async () => answer(waited, job([row({ id: "stale", status: "running", task: "Stale task" })], "v2")));
    expect(host.textContent).not.toContain("Stale task");
    await act(async () => answer(next, job([row({ id: "fresh", status: "queued", task: "Fresh task", botName: "Scout" })], "v9")));
    expect(host.textContent).toContain("Fresh task");
    expect(host.textContent).not.toContain("Stale task");
  });

  it("shows Arabic assignment status in the RTL interface and preserves task direction", async () => {
    await loadLocale("ar");
    await show("room-1");
    const first = take(jobUrl("room-1"));
    await act(async () => answer(first, job([row({ id: "mail", status: "running", task: "ابحث عن البريد" })], "v1")));
    expect(host.textContent).toContain("يعمل");
    expect(host.textContent).toContain("ابحث عن البريد");
    expect(host.querySelector("[data-room-assignments]")?.getAttribute("dir")).toBe("rtl");
    expect(host.querySelector("[data-room-assignment-task]")?.getAttribute("dir")).toBe("auto");
    expect(document.documentElement.lang).toBe("ar");
    expect(document.documentElement.dir).toBe("rtl");
  });
});
