// @vitest-environment happy-dom
// A memoized sidebar or chat keeps the language it first drew unless the loaded locale is one of its props.
import { createElement, Fragment } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppState, Bot, InstanceInfo, Message, Task } from "@/state/store";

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
const { Sidebar } = await import("./Sidebar");
const { ChatView } = await import("./ChatView");
const { BotEditorStore, initialState } = await import("@/state/store");

const thread = (threadId: string, title: string): Task =>
  ({ threadId, title, createdAt: 1, busy: false, activity: "idle", modelSelection: { instanceId: "test", model: "m" }, approvalMode: "ask" });
const note: Message = { id: "u1", parentId: null, role: "user", kind: "text", text: "Ship the notes", at: 1 };
const atlas: Bot = {
  id: "atlas", threadId: "loose", name: "Atlas", title: "", description: "", color: "green", chiefOfStaff: true,
  notifications: true, unread: false, busy: false, messages: [note], activeLeafId: "u1",
  modelSelection: { instanceId: "test", model: "m" }, tasks: [thread("loose", "Loose chat")],
};
const pepper: Bot = {
  id: "pepper", threadId: "pepper-chat", name: "Pepper", title: "", description: "", color: "blue",
  notifications: true, unread: false, busy: false, messages: [],
  modelSelection: { instanceId: "test", model: "m" }, tasks: [thread("pepper-chat", "Pepper chat")],
};
const state: AppState = {
  ...initialState, connected: true, selectedId: "atlas", activeView: "chat", bots: [atlas, pepper],
  instances: [{ instanceId: "test", driverKind: "codex", displayName: "Test", snapshot: { state: "available" } } as InstanceInfo],
};
const value = { state, dispatch: vi.fn(), flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {} };

function LanguageSurface() {
  usePageLanguage(effectiveLanguage(useLanguageChoice(), undefined), true);
  const locale = activeLocale();
  return createElement(BotEditorStore, {
    value,
    children: createElement(Fragment, null,
      createElement(Sidebar, { open: true, onClose: () => {}, locale }),
      createElement(ChatView, { bot: atlas, locale }),
    ),
  });
}

const searchInput = () => [...document.querySelectorAll("input")].find((input) => {
  const label = input.getAttribute("aria-label");
  return label === "Search bots and messages" || label === "البحث في الروبوتات والرسائل";
});
const sectionTitle = () => document.querySelector('[data-sidebar-section-id="builtin:bots"] [data-section]')?.getAttribute("data-section") ?? null;
const inboxText = () => document.querySelector("[data-sidebar-inbox]")?.textContent ?? "";
const composerPlaceholder = () => [...document.querySelectorAll("textarea")].map((field) => field.placeholder).find((placeholder) => placeholder === "Message Atlas" || placeholder === "مراسلة Atlas") ?? null;
const addButton = () => document.querySelector("[data-composer-plus]")?.closest("button");
const crown = () => document.querySelector('[data-testid="chief-crown"]')?.getAttribute("alt") ?? null;

async function expectLanguage(language: "en" | "ar") {
  const arabic = language === "ar";
  flushSync(() => setLanguageChoice(language));
  await vi.waitFor(() => {
    expect(document.documentElement.dir).toBe(arabic ? "rtl" : "ltr");
    expect(searchInput()?.placeholder).toBe(arabic ? "بحث" : "Search");
    expect(sectionTitle()).toBe(arabic ? "الروبوتات" : "Bots");
    expect(inboxText()).toContain(arabic ? "البريد الوارد" : "Inbox");
    expect(composerPlaceholder()).toBe(arabic ? "مراسلة Atlas" : "Message Atlas");
    expect(addButton()?.getAttribute("aria-label")).toMatch(arabic ? /^إضافة/ : /^Add/);
    expect(crown()).toBe(arabic ? "مدير المكتب" : "Chief of Staff");
  }, { timeout: 10_000 });
  expect(document.body.textContent).toContain("Atlas");
  expect(document.body.textContent).toContain("Ship the notes");
  expect(localStorage.getItem("komabot-language")).toBe(language);
  const button = addButton()!;
  flushSync(() => button.click());
  try {
    const menu = document.getElementById(button.getAttribute("aria-controls") ?? "");
    expect(menu?.textContent).toContain(arabic ? "إرفاق ملفات" : "Attach files");
  } finally {
    flushSync(() => button.click());
  }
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
  flushSync(() => root.render(createElement(LanguageSurface)));
});
afterAll(() => {
  root.unmount();
  setLanguageChoice("en");
  setLocale("en");
  vi.unstubAllGlobals();
});

describe("static interface labels follow the chosen language", () => {
  it("switches English to Arabic and back without translating the bot or its message", async () => {
    await expectLanguage("en");
    await expectLanguage("ar");
    await expectLanguage("en");
    await expectLanguage("ar");
  }, 60_000);
});
