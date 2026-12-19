import { afterEach, describe, expect, it, vi } from "vitest";

import { CALL_MODE_KEY, CALL_MODES, callModeHint, effectiveCallMode, liveDisclosure, liveKeyCopy, parseCallMode } from "./call-mode";
import { t } from "./i18n";
import { localeChoices, locales } from "@/locales";

describe("call mode", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("defaults to taking turns and accepts only known modes", () => {
    expect(parseCallMode(null)).toBe("turns");
    expect(parseCallMode("live")).toBe("live");
    expect(parseCallMode("LIVE")).toBe("turns");
    expect(CALL_MODES.map((mode) => t(mode.label))).toEqual(["Take turns", "Live"]);
  });

  it("says, where Live is chosen, what a Live call sends to OpenAI", () => {
    const live = callModeHint("live", { provider: "openai" });
    expect(live).toContain("A Live call sends your voice to OpenAI, along with the chat's recent messages, the bot's answers and the details of any approval it asks for. The OpenAI key stays on your computer.");
    expect(callModeHint("turns")).toBe("You talk, then the bot answers in its own voice. Listening stays on this computer.");
  });

  it("says the OpenAI key stays on the Cloud when the chat is on the person's Cloud", () => {
    const live = callModeHint("live", { provider: "openai", cloudHome: true });
    expect(live).toContain("A Live call sends your voice to OpenAI, along with the chat's recent messages, the bot's answers and the details of any approval it asks for. The OpenAI key stays in the Cloud.");
    expect(live).not.toContain("your computer");
    expect(liveDisclosure({ cloudHome: true })).toBe(t("call.live.disclosureCloud"));
    expect(liveDisclosure({ cloudHome: false })).toBe(t("call.live.disclosure"));
  });

  it("names the service a Live call sends voice to for Gemini and ElevenLabs, on the computer and in the Cloud", () => {
    expect(liveDisclosure({ provider: "gemini" })).toBe(t("call.live.disclosureGemini"));
    expect(liveDisclosure({ provider: "gemini", cloudHome: true })).toBe(t("call.live.disclosureGeminiCloud"));
    expect(liveDisclosure({ provider: "elevenlabs" })).toBe(t("call.live.disclosureElevenLabs"));
    expect(liveDisclosure({ provider: "elevenlabs", cloudHome: true })).toBe(t("call.live.disclosureElevenLabsCloud"));
    expect(liveDisclosure({ provider: "gemini" })).toContain("Gemini");
    expect(liveDisclosure({ provider: "elevenlabs" })).toContain("ElevenLabs");
  });

  it("keeps the Live hint neutral when its caller does not supply the provider", () => {
    expect(callModeHint("live", { provider: "gemini" })).toContain(t("call.live.disclosureGemini"));
    expect(callModeHint("live", { provider: "elevenlabs", cloudHome: true })).toContain(t("call.live.disclosureElevenLabsCloud"));
    expect(callModeHint("live")).toBe(t("call.mode.liveHint"));
    expect(callModeHint("live", { cloudHome: true })).toBe(t("call.mode.liveHint"));
  });

  it("routes the Live key copy to the chosen service's own key", () => {
    expect(liveKeyCopy("gemini")).toMatchObject({ key: "call.live.geminiKey", needs: "call.live.needsGemini", cost: "call.live.geminiCost" });
    expect(liveKeyCopy("elevenlabs")).toMatchObject({ key: "call.live.elevenLabsKey", needs: "call.live.needsElevenLabs", cost: "call.live.elevenLabsCost" });
    expect(liveKeyCopy("openai").key).toBe("call.live.key");
  });

  it("writes both disclosures in the same language in every pack", () => {
    for (const { code } of localeChoices) {
      const pack = locales[code];
      expect(Object.hasOwn(pack, "call.live.disclosureCloud"), code).toBe(Object.hasOwn(pack, "call.live.disclosure"));
    }
  });

  it("writes each service's disclosure and its Cloud form together in every pack", () => {
    for (const { code } of localeChoices) {
      const pack = locales[code];
      for (const base of ["call.live.disclosureGemini", "call.live.disclosureElevenLabs", "call.live.disclosureFish", "call.live.disclosureAzure"]) {
        expect(Object.hasOwn(pack, base), `${code} ${base}`).toBe(Object.hasOwn(pack, `${base}Cloud`));
      }
    }
  });

  it("makes the call Live wherever taking turns can't run, and keeps the choice where it can", () => {
    for (const stored of ["turns", "live"] as const) {
      expect(effectiveCallMode(stored, { turnsHere: false, canLive: true }), stored).toBe("live");
      expect(effectiveCallMode(stored, { turnsHere: true, canLive: true }), stored).toBe(stored);
      expect(effectiveCallMode(stored, { turnsHere: false, canLive: false }), stored).toBe(stored);
    }
  });

  it("remembers the choice and survives storage that refuses writes", async () => {
    const stored = new Map<string, string>([[CALL_MODE_KEY, "live"]]);
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
    const mode = await import("./call-mode");
    expect(mode.callMode()).toBe("live");
    mode.setCallMode("turns");
    expect(stored.get(CALL_MODE_KEY)).toBe("turns");

    vi.resetModules();
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
    const blocked = await import("./call-mode");
    expect(blocked.callMode()).toBe("turns");
    blocked.setCallMode("live");
    expect(blocked.callMode()).toBe("live");
  });
});
