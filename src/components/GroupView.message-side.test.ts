// @vitest-environment happy-dom
// Who sent a room message fixes its side. The bubble's own text still follows the words.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Bot, Group, Message } from "@/state/store";

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, bots: [] as Bot[] }, dispatch: vi.fn() }) };
});
vi.mock("./DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false } }, ready: true }),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/cloud-guest", () => ({ useCanWriteIn: () => true, useReactor: () => "user" }));

const { Transcript } = await import("./GroupView");

const lead = { id: "lead", name: "Lead", color: "blue" } as Bot;
const room = { id: "room", threadId: "room-thread", name: "Launch", memberIds: ["lead"], messages: [] } as unknown as Group;
const text = (id: string, role: "user" | "bot", body: string): Message => ({
  id, role, kind: "text", at: 1, text: body,
  ...(role === "bot" ? { from: { botId: "lead", name: "Lead", color: "blue" as const } } : {}),
});

describe("a room keeps the person's messages on the right", () => {
  it("places the person at the end and the bot at the start, in either language", () => {
    const messages = [text("u", "user", "Ship the notes"), text("b", "bot", "تم تجهيز الملاحظات")];
    const html = renderToStaticMarkup(createElement(Transcript, {
      group: { ...room, messages }, members: [lead], locale: "ar", messages, transcript: messages, onReply: () => {},
    }));
    const rows = html.split('data-message-row=""').slice(1);
    const person = rows.find((row) => row.includes("Ship the notes"));
    const bot = rows.find((row) => row.includes("تم تجهيز الملاحظات"));
    expect(person?.startsWith(' dir="ltr"')).toBe(true);
    expect(person).toContain("items-end");
    expect(person).not.toContain("items-start");
    expect(person).toContain('dir="auto"');
    expect(bot?.startsWith(' dir="ltr"')).toBe(true);
    expect(bot).toContain("items-start");
    expect(bot).toContain('dir="auto"');
    const opening = (row: string | undefined) => row?.slice(0, row.indexOf(">")) ?? "";
    expect(opening(person)).not.toContain("flex-row-reverse");
    expect(opening(bot)).not.toContain("flex-row-reverse");
  });
});
