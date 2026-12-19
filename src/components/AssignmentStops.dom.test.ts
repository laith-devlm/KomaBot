// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { AssignmentStops } from "./AssignmentStops";
vi.mock("@/state/store-select", () => ({ useStoreSelector: () => undefined }));

interface Pending {
  url: string;
  method: string;
  resolve: (response: Response) => void;
  settled: boolean;
}

const pending: Pending[] = [];

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function job(nodes: unknown[], version: string, since = 5_000): Response {
  return json(200, { nodes, version, since });
}

function handoff(id: string, status: string, botName: string, threadTitle?: string) {
  return { id, parentId: "root", threadId: "helper-work", status, botName, canStop: true, ...(threadTitle ? { threadTitle } : {}) };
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

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setLocale("en");
  pending.length = 0;
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => new Promise<Response>((resolve) => {
    pending.push({ url: String(url), method: init?.method ?? "GET", resolve, settled: false });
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
});

async function show(threadId: string) {
  await act(async () => root.render(createElement(AssignmentStops, { threadId })));
}

function stopButton(id: string): HTMLButtonElement | null {
  return host.querySelector(`[data-assignment-stop="${id}"]`);
}

describe("assignment stop control on the desktop", () => {
  it("stops the hand-off whose button was clicked", async () => {
    await show("chat-1");
    const first = take((url, method) => method === "GET" && url === "/api/threads/chat-1/job?projection=exchanges");
    await act(async () => answer(first, job([
      handoff("mail", "running", "Research", "Mail host"),
      handoff("web", "running", "Research", "Web host"),
    ], "v1")));
    const mail = stopButton("mail");
    const web = stopButton("web");
    expect(mail?.textContent).toBe("Stop Research · Mail host");
    expect(web?.textContent).toBe("Stop Research · Web host");
    await act(async () => {
      mail!.click();
      mail!.click();
    });
    const posts = pending.filter((entry) => entry.method === "POST");
    expect(posts.map((entry) => entry.url)).toEqual(["/api/threads/chat-1/job/mail/stop"]);
    expect(mail!.disabled).toBe(true);
    expect(web!.disabled).toBe(false);
  });

  it("drops a sibling that finishes while the next read is still waiting", async () => {
    await show("chat-1");
    const first = take((url, method) => method === "GET" && url === "/api/threads/chat-1/job?projection=exchanges");
    await act(async () => answer(first, job([
      handoff("stay", "running", "Research"),
      handoff("sib", "running", "Scout"),
    ], "v1")));
    expect(stopButton("stay")).not.toBeNull();
    expect(stopButton("sib")).not.toBeNull();
    const waited = take((url, method) => method === "GET" && url === "/api/threads/chat-1/job?projection=exchanges&since=5000&version=v1&wait=25000");
    await act(async () => answer(waited, job([
      handoff("stay", "running", "Research"),
      handoff("sib", "completed", "Scout"),
    ], "v2")));
    expect(stopButton("stay")).not.toBeNull();
    expect(stopButton("sib")).toBeNull();
  });

  it("ignores a job read from the thread that was left", async () => {
    await show("thread-a");
    const first = take((url, method) => method === "GET" && url === "/api/threads/thread-a/job?projection=exchanges");
    await act(async () => answer(first, job([handoff("old", "running", "Research")], "v1")));
    expect(stopButton("old")).not.toBeNull();
    const waited = take((url) => url.startsWith("/api/threads/thread-a/job?"));
    await show("thread-b");
    expect(stopButton("old")).toBeNull();
    const next = take((url, method) => method === "GET" && url === "/api/threads/thread-b/job?projection=exchanges");
    await act(async () => answer(waited, job([handoff("stale", "running", "Research")], "v2")));
    expect(stopButton("stale")).toBeNull();
    expect(stopButton("old")).toBeNull();
    await act(async () => answer(next, job([handoff("fresh", "running", "Scout")], "v9")));
    expect(stopButton("fresh")).not.toBeNull();
    expect(stopButton("stale")).toBeNull();
  });

  it("shows a failed read, removes a hand-off the stop ended, and keeps one the stop refused", async () => {
    vi.useFakeTimers();
    await show("chat-1");
    const failed = take((url, method) => method === "GET" && url === "/api/threads/chat-1/job?projection=exchanges");
    await act(async () => answer(failed, json(500, { error: "runtime.db is not readable" })));
    expect(host.textContent).toContain("runtime.db is not readable");
    expect(host.querySelector("[data-assignment-stop]")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });

    const retry = take((url, method) => method === "GET" && url === "/api/threads/chat-1/job?projection=exchanges");
    await act(async () => answer(retry, job([
      handoff("stay", "running", "Research"),
      handoff("sib", "running", "Scout"),
    ], "v1")));
    expect(host.textContent).not.toContain("runtime.db is not readable");

    await act(async () => stopButton("stay")!.click());
    const stopped = take((url, method) => method === "POST" && url === "/api/threads/chat-1/job/stay/stop");
    await act(async () => answer(stopped, json(200, { ok: true, outcome: "stopped" })));
    expect(stopButton("stay")).toBeNull();
    expect(stopButton("sib")).not.toBeNull();
    const afterStop = take((url, method) => method === "GET" && url === "/api/threads/chat-1/job?projection=exchanges");
    await act(async () => answer(afterStop, job([
      handoff("stay", "cancelled", "Research"),
      handoff("sib", "running", "Scout"),
    ], "v2")));
    expect(stopButton("stay")).toBeNull();
    expect(stopButton("sib")).not.toBeNull();

    await act(async () => stopButton("sib")!.click());
    const refused = take((url, method) => method === "POST" && url === "/api/threads/chat-1/job/sib/stop");
    await act(async () => answer(refused, json(403, { error: "Only Ana can stop this request.", code: "stop_not_yours" })));
    expect(stopButton("sib")).not.toBeNull();
    expect(host.textContent).toContain("Only Ana can stop this request.");

    await act(async () => stopButton("sib")!.click());
    const missing = take((url, method) => method === "POST" && url === "/api/threads/chat-1/job/sib/stop");
    await act(async () => answer(missing, json(404, { error: "no such hand-off in this conversation" })));
    expect(stopButton("sib")).toBeNull();
    expect(host.textContent).not.toContain("Only Ana can stop this request.");
  });
});
