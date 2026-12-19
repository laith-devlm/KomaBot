import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { t } from "./i18n";
import { colorSwatch, MASCOT_COLOR_LABEL, MASCOT_COLOR_NAMES, MASCOT_COLORS, stateForBot } from "./mascot";

describe("stateForBot", () => {
  it("still alerts on a failed tool call when a digest receipt follows it", () => {
    expect(stateForBot({
      name: "Atlas",
      messages: [
        { kind: "activity", tool: { ok: false } },
        { kind: "digest" },
      ],
    })).toBe("alerting");
  });

  it("keeps reading a pending card as curious behind a receipt", () => {
    expect(stateForBot({ name: "Atlas", messages: [{ kind: "options" }, { kind: "digest" }] })).toBe("curious");
  });

  it("still alerts on a failed tool call when a live call's record follows it", () => {
    expect(stateForBot({
      name: "Atlas",
      messages: [
        { kind: "activity", tool: { ok: false } },
        { kind: "call" },
      ],
    })).toBe("alerting");
    expect(stateForBot({
      name: "Atlas",
      messages: [
        { kind: "activity", tool: { ok: false } },
        { kind: "digest" },
        { kind: "call" },
      ],
    })).toBe("alerting");
  });

  it("keeps reading a pending card as curious behind a live call's record", () => {
    expect(stateForBot({ name: "Atlas", messages: [{ kind: "options" }, { kind: "call" }] })).toBe("curious");
  });
});

describe("silver", () => {
  it("is a colour every picker offers, drawn at #A8ADB4 and named Silver", () => {
    expect(MASCOT_COLOR_NAMES).toContain("silver");
    expect(MASCOT_COLORS.silver).toBe("#A8ADB4");
    expect(t(MASCOT_COLOR_LABEL.silver)).toBe("Silver");
  });
});

describe("Koma color", () => {
  it("resolves the legacy color ID through the Appearance preference", () => {
    expect(MASCOT_COLOR_NAMES).toContain("chrome");
    expect(t(MASCOT_COLOR_LABEL.chrome)).toBe("Koma");
    expect(colorSwatch("chrome", "teal")).toBe("#0F766E");
    expect(colorSwatch("blue", "teal")).toBe(MASCOT_COLORS.blue);
  });
});

describe("the lent computer's menu dots", () => {
  it("use the mascot colours, so a bot's dot there matches its mascot", () => {
    const table = /BOT_COLOR_HEX = Object\.freeze\(\{([^}]+)\}\)/.exec(readFileSync(new URL("../../electron/color-dot.mjs", import.meta.url), "utf8"))?.[1] ?? "";
    expect(Object.fromEntries([...table.matchAll(/(\w+): "(#[0-9A-F]{6})"/gi)].map(([, name, hex]) => [name, hex]))).toEqual(MASCOT_COLORS);
  });
});
