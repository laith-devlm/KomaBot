// @vitest-environment happy-dom
// Who sent a message fixes its side. The bubble's own text still follows the words.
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
const { setLanguageChoice, useLanguageChoice, usePageLanguage, effectiveLanguage } = await import("@/lib/language-preference");
const { activeLocale, setLocale } = await import("@/lib/i18n");
const { ChatView } = await import("./ChatView");
const { BotEditorStore, initialState } = await import("@/state/store");

const userText = "Ship the notes";
const botText = "تم تجهيز الملاحظات";
const messages: Message[] = [
  { id: "u1", parentId: null, role: "user", kind: "text", text: userText, at: 1 },
  { id: "b1", parentId: "u1", role: "bot", kind: "text", text: botText, at: 2 },
];
const pepper: Bot = {
  id: "pepper", threadId: "main", name: "Pepper", title: "", description: "", color: "green",
  notifications: true, unread: false, busy: false, messages, activeLeafId: "b1",
  modelSelection: { instanceId: "test", model: "m" },
  tasks: [{ threadId: "main", title: "Chat", createdAt: 1, busy: false, activity: "idle", modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask" }],
};
const state: AppState = {
  ...initialState, connected: true, selectedId: "pepper", bots: [pepper],
  instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available" } } as InstanceInfo],
};
const value = { state, dispatch: vi.fn(), flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function PlacedChat() {
  usePageLanguage(effectiveLanguage(useLanguageChoice(), undefined), true);
  return createElement(BotEditorStore, { value, children: createElement(ChatView, { bot: pepper, locale: activeLocale() }) });
}

const row = (text: string) => [...document.querySelectorAll<HTMLElement>("[data-message-row]")].find((element) => element.textContent?.includes(text));

function expectSides() {
  const person = row(userText);
  const bot = row(botText);
  expect(person?.getAttribute("dir")).toBe("ltr");
  expect(person?.className).toContain("items-end");
  expect(person?.className).not.toContain("items-start");
  expect(bot?.getAttribute("dir")).toBe("ltr");
  expect(bot?.className).toContain("items-start");
  expect(bot?.className).not.toContain("items-end");
  expect(person?.querySelector("[data-chat-bubble]")?.getAttribute("dir")).toBe("auto");
  expect(bot?.querySelector("[data-bot-speech]")?.getAttribute("dir")).toBe("auto");
  expect(person?.textContent).toContain(userText);
  expect(bot?.textContent).toContain(botText);
}

let root: Root;

beforeAll(() => {
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  setAdvancedMode(true);
  setLanguageChoice("en");
  setLocale("en");
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  flushSync(() => root.render(createElement(PlacedChat)));
});
afterAll(() => {
  root.unmount();
  setLanguageChoice("en");
  setLocale("en");
  vi.unstubAllGlobals();
});

describe("a chat keeps the person's messages on the right", () => {
  it("keeps that side in English and Arabic, and lets each bubble follow its words", async () => {
    expectSides();
    flushSync(() => setLanguageChoice("ar"));
    await vi.waitFor(() => expect(document.documentElement.dir).toBe("rtl"));
    expectSides();
    flushSync(() => setLanguageChoice("en"));
    await vi.waitFor(() => expect(document.documentElement.dir).toBe("ltr"));
    expectSides();
  }, 30_000);
});
