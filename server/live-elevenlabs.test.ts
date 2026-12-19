import { describe, expect, it, vi } from "vitest";
import { LiveSessionError } from "./live-call.ts";
import {
  createElevenLabsLiveSession,
  ELEVENLABS_UPDATE_PREFIX,
  elevenLabsErrorMessage,
  elevenLabsInstructions,
  elevenLabsKeyPrint,
  elevenLabsLiveBaseUrl,
  elevenLabsLiveEndpoint,
  setUpElevenLabsAgent,
  usableElevenLabsAgent,
  validateElevenLabsSignedUrl,
} from "./live-elevenlabs.ts";

const ENDPOINT = elevenLabsLiveEndpoint("agent_el_1", {});
const SIGNED_URL = "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_el_1&conversation_signature=sig_abc";

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
}

describe("ElevenLabs Live endpoint and ownership", () => {
  it("uses ElevenLabs API unless a loopback http override is set", () => {
    expect(elevenLabsLiveBaseUrl({})).toBe("https://api.elevenlabs.io");
    expect(elevenLabsLiveBaseUrl({ KOMABOT_ELEVENLABS_LIVE_URL: "http://127.0.0.1:4666" })).toBe("http://127.0.0.1:4666");
    for (const url of ["https://evil.example", "http://127.0.0.1.evil.example:80", "http://localhost:80", "http://127.0.0.1:80/x"]) {
      expect(elevenLabsLiveBaseUrl({ KOMABOT_ELEVENLABS_LIVE_URL: url }), url).toBe("https://api.elevenlabs.io");
    }
  });

  it("validates agent IDs and ties managed agents to the key fingerprint", () => {
    expect(ENDPOINT).toEqual({ provider: "elevenlabs", apiBase: "https://api.elevenlabs.io/v1", model: "agent_el_1" });
    for (const bad of [undefined, null, "", "  ", "a/b", "../x", "a b", "x".repeat(129)]) {
      expect(elevenLabsLiveEndpoint(bad, {}).model, String(bad)).toBe("");
    }
    const own = { elevenlabsAgentId: "agent_1", elevenlabsAgentFor: elevenLabsKeyPrint("el-key-a") };
    expect(elevenLabsKeyPrint(" el-key-a ")).toBe(elevenLabsKeyPrint("el-key-a"));
    expect(elevenLabsKeyPrint("el-key-a")).not.toContain("el-key-a");
    expect(usableElevenLabsAgent(own, "el-key-a")).toBe("agent_1");
    expect(usableElevenLabsAgent(own, "el-key-b")).toBeNull();
    expect(usableElevenLabsAgent(own, "")).toBeNull();
    expect(usableElevenLabsAgent({ elevenlabsAgentId: "agent_op" }, "any")).toBe("agent_op");
  });
});

describe("validateElevenLabsSignedUrl", () => {
  it("accepts a production wss URL on the default port with one matching agent and signature", () => {
    expect(validateElevenLabsSignedUrl(SIGNED_URL, "https://api.elevenlabs.io/v1", "agent_el_1")).toBe(SIGNED_URL);
    expect(
      validateElevenLabsSignedUrl("wss://api.elevenlabs.io:443/v1/convai/conversation?agent_id=agent_el_1&conversation_signature=s", "https://api.elevenlabs.io/v1", "agent_el_1"),
    ).toBe("wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_el_1&conversation_signature=s");
    expect(
      validateElevenLabsSignedUrl("ws://127.0.0.1:4666/v1/convai/conversation?agent_id=a&conversation_signature=s", "http://127.0.0.1:4666/v1", "a"),
    ).toBe("ws://127.0.0.1:4666/v1/convai/conversation?agent_id=a&conversation_signature=s");
  });

  it("rejects unexpected scheme, host, port, path, userinfo, fragment, or query", () => {
    for (const bad of [
      undefined,
      "",
      "not a url",
      "ws://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_el_1&conversation_signature=s",
      "https://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_el_1&conversation_signature=s",
      "wss://evil.example/v1/convai/conversation?agent_id=agent_el_1&conversation_signature=s",
      "wss://api.elevenlabs.io:8443/v1/convai/conversation?agent_id=agent_el_1&conversation_signature=s",
      "wss://user:pass@api.elevenlabs.io/v1/convai/conversation?agent_id=agent_el_1&conversation_signature=s",
      "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_el_1&conversation_signature=s#frag",
      "wss://api.elevenlabs.io/v1/other?agent_id=agent_el_1&conversation_signature=s",
      "wss://api.elevenlabs.io/v1/convai/conversation",
      "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=other&conversation_signature=s",
      "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_el_1&agent_id=agent_el_1&conversation_signature=s",
      "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_el_1",
      "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_el_1&conversation_signature=",
      "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_el_1&conversation_signature=a&conversation_signature=b",
      "wss://api.elevenlabs.io/v1/convai/conversation?conversation_signature=s",
    ]) {
      expect(validateElevenLabsSignedUrl(bad, "https://api.elevenlabs.io/v1", "agent_el_1"), String(bad)).toBeNull();
    }
    expect(
      validateElevenLabsSignedUrl("ws://127.0.0.1:9999/v1/convai/conversation?agent_id=a&conversation_signature=s", "http://127.0.0.1:4666/v1", "a"),
    ).toBeNull();
    expect(validateElevenLabsSignedUrl(SIGNED_URL, "https://api.elevenlabs.io/v1", "")).toBeNull();
  });
});

describe("provisioning an ElevenLabs agent", () => {
  it("creates a private authenticated agent with the client delegate tool and prompt override permission", async () => {
    const fetchImpl = fakeFetch(200, { agent_id: "agent_new_1" });
    await expect(setUpElevenLabsAgent(" el-key ", ENDPOINT, "KomaBot", fetchImpl)).resolves.toBe("agent_new_1");
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://api.elevenlabs.io/v1/convai/agents/create");
    expect(init!.method).toBe("POST");
    expect(init!.redirect).toBe("error");
    expect((init!.headers as Record<string, string>)["xi-api-key"]).toBe("el-key");
    const body = JSON.parse(String(init!.body));
    expect(body.name).toBe("KomaBot Live calls");
    expect(body.conversation_config).toMatchObject({
      asr: { user_input_audio_format: "pcm_16000" },
      tts: { agent_output_audio_format: "pcm_16000" },
      conversation: {
        client_events: [
          "conversation_initiation_metadata", "ping", "audio", "interruption", "user_transcript",
          "agent_response", "agent_response_correction", "agent_response_complete", "client_tool_call",
        ],
      },
    });
    expect(body.platform_settings).toEqual({
      auth: { enable_auth: true },
      overrides: { conversation_config_override: { agent: { prompt: { prompt: true } } } },
    });
    expect(body.conversation_config.agent.prompt.tools).toEqual([
      expect.objectContaining({
        type: "client",
        name: "delegate",
        expects_response: true,
        parameters: expect.objectContaining({ type: "object", required: ["request"] }),
      }),
    ]);
  });

  it("maps setup refusals safely and rejects missing agent_id", async () => {
    await expect(setUpElevenLabsAgent("el-key", ENDPOINT, "KomaBot", fakeFetch(401, { detail: "raw el-key" }))).rejects.toMatchObject({
      status: 502,
      message: elevenLabsErrorMessage(401),
    });
    await expect(setUpElevenLabsAgent("el-key", ENDPOINT, "KomaBot", fakeFetch(200, {}))).rejects.toMatchObject({ status: 502 });
  });
});

describe("ElevenLabs instructions and session creation", () => {
  const input = {
    key: " el-secret ",
    endpoint: ENDPOINT,
    bot: { name: "Rigel" },
    history: [{ role: "user" as const, text: "Check status" }],
    cloudHome: false,
    now: () => Date.UTC(2026, 10, 28, 12, 0, 0),
  };

  it("explains delegate and update prefix with bounded history", () => {
    const history = Array.from({ length: 12 }, (_, i) => ({
      role: i % 2 ? "assistant" as const : "user" as const,
      text: `message ${i} ${"x".repeat(900)}`,
    }));
    const text = elevenLabsInstructions({ name: "Rigel" }, history);
    expect(text).toContain("`delegate` tool");
    expect(text).toContain(ELEVENLABS_UPDATE_PREFIX);
    expect(text).not.toContain("message 3 ");
    expect(text).toContain("message 11 ");
    expect(text.match(/^(User|You): /gm)).toHaveLength(8);
  });

  it("requests and validates a signed URL without exposing the API key or voice_id", async () => {
    const fetchImpl = fakeFetch(200, { signed_url: SIGNED_URL });
    const session = await createElevenLabsLiveSession({ ...input, fetchImpl });
    expect(session.session_id).toMatch(/^elevenlabs_/);
    expect(session).toEqual({
      session_id: session.session_id,
      signed_url: SIGNED_URL,
      instructions: expect.stringContaining("You are Rigel"),
      expires_at: "2026-11-28T12:15:00.000Z",
    });
    expect(session).not.toHaveProperty("voice_id");
    expect(JSON.stringify(session)).not.toContain("el-secret");

    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=agent_el_1");
    expect(init!.method).toBe("GET");
    expect(init!.redirect).toBe("error");
    expect((init!.headers as Record<string, string>)["xi-api-key"]).toBe("el-secret");
  });

  it("refuses without a key or an invalid signed URL, and preserves elevenlabsStatus on HTTP failures", async () => {
    const fetchImpl = fakeFetch(200, { signed_url: SIGNED_URL });
    await expect(createElevenLabsLiveSession({ ...input, key: " ", fetchImpl })).rejects.toMatchObject({ status: 409 });
    expect(fetchImpl).not.toHaveBeenCalled();

    await expect(createElevenLabsLiveSession({ ...input, fetchImpl: fakeFetch(200, { signed_url: "wss://evil.example/v1/convai/conversation?sig=1" }) }))
      .rejects.toMatchObject({ status: 502 });

    for (const status of [400, 401, 402, 403, 404, 422, 429, 500]) {
      const err = await createElevenLabsLiveSession({ ...input, fetchImpl: fakeFetch(status, { detail: "el-secret" }) }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(LiveSessionError);
      expect((err as LiveSessionError).message).toBe(elevenLabsErrorMessage(status));
      expect((err as LiveSessionError).message).not.toContain("el-secret");
      expect((err as LiveSessionError).status).toBe(status === 429 ? 429 : 502);
      expect((err as { elevenlabsStatus?: number }).elevenlabsStatus).toBe(status);
    }
  });
});
