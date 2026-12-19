// @vitest-environment happy-dom
// The working mascot matches the chat's presentation: 36 in Advanced, 28 in Simple, each in a square box.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppState, Bot, InstanceInfo, Message } from "@/state/store";

vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true, useReactor: () => "user" }));
vi.mock("./ModelPicker", () => ({ ModelPicker: () => null }));

const { setAdvancedMode } = await import("@/lib/interface-mode");
const { ChatView } = await import("./ChatView");
const { BotEditorStore, initialState } = await import("@/state/store");

const ask: Message = { id: "u1", parentId: null, role: "user", kind: "text", text: "Build the page", at: 1 };
const pepper = (busy: boolean): Bot => ({
  id: "pepper", threadId: "main", name: "Pepper", title: "", description: "", color: "green",
  notifications: true, unread: false, busy, messages: [ask], activeLeafId: "u1",
  modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: "main", title: "Chat", createdAt: 1, busy, activity: busy ? "working" : "idle", modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask" }],
});

let root: Root;
function draw(advanced: boolean) {
  setAdvancedMode(advanced);
  const bot = pepper(true);
  const state: AppState = {
    ...initialState, connected: true, selectedId: "pepper", bots: [bot],
    instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available" } } as InstanceInfo],
  };
  const value = { state, dispatch: vi.fn(), flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };
  flushSync(() => root.render(createElement(BotEditorStore, { value, children: createElement(ChatView, { bot }) })));
}

beforeAll(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterAll(() => {
  root.unmount();
  setAdvancedMode(true);
  vi.unstubAllGlobals();
});

function expectMascot(size: string, simpleRow: boolean) {
  const presence = document.querySelector(".turn-presence");
  const svg = presence?.querySelector("svg");
  const box = svg?.parentElement;
  expect(Number.parseFloat(svg?.getAttribute("width") ?? "")).toBe(Number(size));
  expect(Number.parseFloat(svg?.getAttribute("height") ?? "")).toBe(Number(size));
  expect(box?.style.width).toBe(`${size}px`);
  expect(box?.style.height).toBe(`${size}px`);
  expect(presence?.querySelector(".h-9") !== null).toBe(simpleRow);
  const header = document.querySelector("[data-chathead-pill] svg");
  expect(Number.parseFloat(header?.getAttribute("width") ?? "")).toBe(24);
  expect(Number.parseFloat(header?.getAttribute("height") ?? "")).toBe(24);
}

describe("the chat's working mascot", () => {
  it("is 36 and square in Advanced, and the header stays 24", () => {
    draw(true);
    expectMascot("36", false);
  });

  it("is 28 and square in Simple, in the short row", () => {
    draw(false);
    expectMascot("28", true);
  });
});
