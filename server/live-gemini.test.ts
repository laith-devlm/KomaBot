import { describe, expect, it, vi } from "vitest";
import { DEFAULT_GEMINI_LIVE_VOICE } from "../shared/live-call.ts";
import { LiveSessionError } from "./live-call.ts";
import {
  createGeminiLiveSession,
  GEMINI_LIVE_MODEL,
  GEMINI_UPDATE_PREFIX,
  geminiErrorMessage,
  geminiInstructions,
  geminiLiveBaseUrl,
  geminiLiveEndpoint,
  geminiLiveVoice,
  geminiLiveWsUrl,
} from "./live-gemini.ts";

const ENDPOINT = geminiLiveEndpoint({});

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
}

describe("Gemini Live endpoint", () => {
  it("uses Google's API unless a loopback http override is set", () => {
    expect(geminiLiveBaseUrl({})).toBe("https://generativelanguage.googleapis.com");
    expect(geminiLiveBaseUrl({ KOMABOT_GEMINI_LIVE_URL: "http://127.0.0.1:4555" })).toBe("http://127.0.0.1:4555");
    for (const url of ["https://evil.example", "http://127.0.0.1.evil.example:80", "http://localhost:80", "http://127.0.0.1:80/x"]) {
      expect(geminiLiveBaseUrl({ KOMABOT_GEMINI_LIVE_URL: url }), url).toBe("https://generativelanguage.googleapis.com");
    }
  });

  it("derives the v1beta endpoint and constrained WebSocket URL", () => {
    expect(ENDPOINT).toEqual({
      provider: "gemini",
      apiBase: "https://generativelanguage.googleapis.com/v1beta",
      model: GEMINI_LIVE_MODEL,
    });
    expect(geminiLiveWsUrl(ENDPOINT)).toBe(
      "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained",
    );
    const local = geminiLiveEndpoint({ KOMABOT_GEMINI_LIVE_URL: "http://127.0.0.1:4777" });
    expect(geminiLiveWsUrl(local)).toBe(
      "ws://127.0.0.1:4777/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained",
    );
  });

  it("normalizes Gemini voices and falls back to the default", () => {
    expect(geminiLiveVoice(undefined)).toBe(DEFAULT_GEMINI_LIVE_VOICE);
    expect(geminiLiveVoice("")).toBe(DEFAULT_GEMINI_LIVE_VOICE);
    expect(geminiLiveVoice("kore")).toBe("Kore");
    expect(geminiLiveVoice(" Zephyr ")).toBe("Zephyr");
    expect(geminiLiveVoice("unknown-voice")).toBe(DEFAULT_GEMINI_LIVE_VOICE);
  });
});

describe("Gemini Live instructions", () => {
  it("explains the delegate function, update prefix, and bounded recent history", () => {
    const history = Array.from({ length: 12 }, (_, i) => ({
      role: i % 2 ? "assistant" as const : "user" as const,
      text: `message ${i} ${"x".repeat(900)}`,
    }));
    const text = geminiInstructions({ name: "Rigel" }, history, { cloudHome: true });
    expect(text).toContain("`delegate` function");
    expect(text).toContain(GEMINI_UPDATE_PREFIX);
    expect(text).toContain("My Cloud");
    expect(text).not.toContain("message 3 ");
    expect(text).toContain("message 11 ");
    expect(text.match(/^(User|You): /gm)).toHaveLength(8);
    expect(text).not.toContain("x".repeat(601));
  });
});

describe("creating a Gemini Live session", () => {
  const input = {
    key: " gem-secret-key ",
    endpoint: ENDPOINT,
    bot: { name: "Rigel", title: "QA" },
    history: [{ role: "user" as const, text: "Check tests" }],
    cloudHome: false,
    voice: "Kore",
    now: () => Date.UTC(2026, 10, 28, 12, 0, 0),
  };

  it("mints a single-use constrained ephemeral token with a short connection window", async () => {
    const fetchImpl = fakeFetch(200, { name: "auth_tokens/ephemeral_123", expireTime: "2026-11-28T12:30:00.000Z" });
    const session = await createGeminiLiveSession({ ...input, fetchImpl });
    expect(session.session_id).toMatch(/^gemini_/);
    expect(session).toEqual({
      session_id: session.session_id,
      token: "auth_tokens/ephemeral_123",
      ws_url: "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained",
      model: GEMINI_LIVE_MODEL,
      expires_at: "2026-11-28T12:30:00.000Z",
    });

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/auth_tokens");
    expect(init!.method).toBe("POST");
    expect(init!.redirect).toBe("error");
    expect((init!.headers as Record<string, string>)["x-goog-api-key"]).toBe("gem-secret-key");
    const body = JSON.parse(String(init!.body));
    expect(body.uses).toBe(1);
    expect(body.newSessionExpireTime).toBe("2026-11-28T12:01:00.000Z");
    expect(body.expireTime).toBe("2026-11-28T12:30:00.000Z");
    expect(body.fieldMask).toBe("model,generationConfig,systemInstruction,tools,inputAudioTranscription,outputAudioTranscription");
    expect(body.bidiGenerateContentSetup).toMatchObject({
      model: `models/${GEMINI_LIVE_MODEL}`,
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } },
      },
      tools: [{ functionDeclarations: [{ name: "delegate", parameters: { type: "OBJECT", required: ["request"] } }] }],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    });
    expect(body.bidiGenerateContentSetup.systemInstruction.parts[0].text).toContain("Check tests");
    expect(JSON.stringify(session)).not.toContain("gem-secret-key");
  });

  it("refuses without a key before contacting Gemini", async () => {
    const fetchImpl = fakeFetch(200, { name: "auth_tokens/x" });
    await expect(createGeminiLiveSession({ ...input, key: "  ", fetchImpl })).rejects.toMatchObject({ status: 409 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("maps Gemini errors safely without echoing the body or key", async () => {
    for (const status of [400, 401, 403, 404, 429, 500]) {
      const fetchImpl = fakeFetch(status, { error: { message: "raw gem-secret-key detail" } });
      const err = await createGeminiLiveSession({ ...input, fetchImpl }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(LiveSessionError);
      expect((err as LiveSessionError).message).toBe(geminiErrorMessage(status));
      expect((err as LiveSessionError).message).not.toContain("gem-secret-key");
      expect((err as LiveSessionError).status).toBe(status === 429 ? 429 : 502);
    }
  });

  it("rejects malformed answers, network failures, and caller abort", async () => {
    await expect(createGeminiLiveSession({ ...input, fetchImpl: fakeFetch(200, {}) })).rejects.toMatchObject({ status: 502 });
    const offline = vi.fn(async () => { throw new TypeError("fetch failed"); });
    await expect(createGeminiLiveSession({ ...input, fetchImpl: offline })).rejects.toMatchObject({ status: 502, message: expect.stringContaining("Could not reach Gemini") });

    const abort = new AbortController();
    abort.abort();
    const aborted = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(init?.signal?.aborted).toBe(true);
      throw new DOMException("Aborted", "AbortError");
    });
    await expect(createGeminiLiveSession({ ...input, fetchImpl: aborted, signal: abort.signal })).rejects.toMatchObject({ status: 503 });
  });
});
