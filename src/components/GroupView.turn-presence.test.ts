// @vitest-environment happy-dom
// A room's working mascot uses the same Advanced and Simple sizes as a chat.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Bot, Group, Message } from "@/state/store";

const bots = vi.hoisted(() => [] as Bot[]);
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, bots }, dispatch: vi.fn() }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true, useReactor: () => "user" }));

const { GroupView } = await import("./GroupView");
const { setAdvancedMode } = await import("@/lib/interface-mode");

const ada = { id: "ada", name: "Ada", color: "blue", busy: true, messages: [], notifications: true, unread: false, title: "", description: "", modelSelection: { instanceId: "test", model: "default" } } as unknown as Bot;
bots.push(ada);
const ask: Message = { id: "u", role: "user", kind: "text", at: 1, text: "Ada, build the page" };
const room = { id: "room", threadId: "room-thread", name: "Planning", memberIds: ["ada"], defaultResponder: { kind: "member", botId: "ada" }, bulletin: "", unread: false, createdAt: 1, messages: [ask], busyBotId: "ada", working: true, turnStartedAt: 1 } as unknown as Group;

let root: Root;
function draw(advanced: boolean) {
  setAdvancedMode(advanced);
  flushSync(() => root.render(createElement(GroupView, { group: room })));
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
}

describe("a room's working mascot", () => {
  it("is 36 and square in Advanced", () => {
    draw(true);
    expectMascot("36", false);
  });

  it("is 28 and square in Simple, in the short row", () => {
    draw(false);
    expectMascot("28", true);
  });
});
