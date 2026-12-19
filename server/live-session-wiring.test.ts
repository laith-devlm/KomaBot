import { describe, expect, it, vi } from "vitest";
import { elevenLabsKeyPrint, elevenLabsLiveEndpoint } from "./live-elevenlabs.ts";
import { fishKeyPrint, fishLiveEndpoint } from "./live-fish.ts";
import { geminiLiveEndpoint } from "./live-gemini.ts";
import { liveSessionWiring } from "./live-session-wiring.ts";

const TOKEN = { transport: "livekit", session_id: "sess_1", expires_at: "x", max_duration_seconds: 900, livekit_url: "wss://lk.fish.audio", token: "jwt" };

function fakeFish({ goneAgents = [] as string[] } = {}) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const route = `${init!.method} ${String(url).replace("https://api.fish.audio/v1/agent", "")}`;
    if (route === "POST /sessions") {
      const agent = JSON.parse(String(init!.body)).agent_id as string;
      return goneAgents.includes(agent) ? new Response("{}", { status: 404 }) : new Response(JSON.stringify(TOKEN), { status: 201 });
    }
    const answers: Record<string, unknown> = { "POST /tools": { tool_id: "tool_1" }, "POST /agents": { agent_id: "agent_new" } };
    return new Response(JSON.stringify(answers[route] ?? {}), { status: 200 });
  });
}

function wiring(
  fetchImpl: typeof fetch,
  env: NodeJS.ProcessEnv = {},
  extra: Partial<Parameters<typeof liveSessionWiring>[0]> = {},
) {
  const saveAgent = vi.fn();
  const wired = liveSessionWiring({
    bot: () => ({ name: "Rigel" }),
    history: () => [],
    cloudHome: false,
    othersOnLoopback: () => false,
    saveAgent,
    productName: () => "Acme",
    env,
    fetchImpl,
    ...extra,
  });
  return { ...wired, saveAgent };
}

const start = { key: "fish-key", sdp: "", botId: "b1", threadId: "t1", voice: "agent" };
const routes = (fetchImpl: ReturnType<typeof fakeFish>) => fetchImpl.mock.calls.map(([url, init]) => `${init!.method} ${String(url).replace("https://api.fish.audio/v1/agent", "")}`);

describe("a Fish Audio call's session", () => {
  it("sets up an agent on the first call, saves it for that key's account, and answers with a relay", async () => {
    const fetchImpl = fakeFish();
    const w = wiring(fetchImpl);
    const answer = await w.calls.createSession({ ...start, endpoint: fishLiveEndpoint("", {}) });
    expect(routes(fetchImpl)).toEqual(["POST /tools", "POST /agents", "PATCH /agents/agent_new", "POST /agents/agent_new/publish", "POST /sessions"]);
    expect(w.saveAgent).toHaveBeenCalledWith({ fishAgentId: "agent_new", fishAgentFor: fishKeyPrint("fish-key") });
    const created = fetchImpl.mock.calls.find(([url, init]) => init!.method === "POST" && String(url).endsWith("/agents"))!;
    expect(JSON.parse(String(created[1]!.body)).name).toBe("Acme Live calls");
    expect(answer).toMatchObject({ sessionId: "sess_1", fish: { type: "fish", session: TOKEN } });
    const relayToken = (answer as { fish: { relayToken: string } }).fish.relayToken;
    expect(w.fishRelay("sess_1", relayToken)).not.toBeNull();
    expect(w.fishRelay("sess_1", "guessed")).toBeNull();
  });

  it("starts the saved agent without setting one up", async () => {
    const fetchImpl = fakeFish();
    const w = wiring(fetchImpl);
    await w.calls.createSession({ ...start, endpoint: fishLiveEndpoint("agent_saved", {}) });
    expect(routes(fetchImpl)).toEqual(["POST /sessions"]);
    expect(w.saveAgent).not.toHaveBeenCalled();
  });

  it("sets up a new agent once when the saved one is gone on Fish Audio", async () => {
    const fetchImpl = fakeFish({ goneAgents: ["agent_saved"] });
    const w = wiring(fetchImpl);
    await expect(w.calls.createSession({ ...start, endpoint: fishLiveEndpoint("agent_saved", {}) })).resolves.toMatchObject({ sessionId: "sess_1" });
    expect(routes(fetchImpl)).toEqual(["POST /sessions", "POST /tools", "POST /agents", "PATCH /agents/agent_new", "POST /agents/agent_new/publish", "POST /sessions"]);
    expect(w.saveAgent).toHaveBeenCalledTimes(1);
  });

  it("never replaces an agent the operator chose", async () => {
    const fetchImpl = fakeFish({ goneAgents: ["agent_op"] });
    const w = wiring(fetchImpl, { KOMABOT_FISH_LIVE_AGENT_ID: "agent_op" });
    await expect(w.calls.createSession({ ...start, endpoint: fishLiveEndpoint("agent_op", {}) })).rejects.toMatchObject({ status: 502 });
    expect(routes(fetchImpl)).toEqual(["POST /sessions"]);
    expect(w.saveAgent).not.toHaveBeenCalled();
  });

  it("follows the call through its relay, not a socket to Fish", () => {
    const w = wiring(fakeFish());
    const endpoint = fishLiveEndpoint("agent_1", {});
    expect(w.calls.attachUrl("sess_9", endpoint)).toBe("sess_9");
    expect(() => w.calls.openSocket("sess_9", "k", endpoint)).toThrow("no relay for that session");
  });
});

describe("a Gemini Live call's session", () => {
  it("mints an ephemeral token and returns a relayed gemini transport", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ name: "auth_tokens/tok_1", expireTime: "2026-11-28T12:30:00Z" }), { status: 200 }));
    const w = wiring(fetchImpl);
    const endpoint = geminiLiveEndpoint({});
    const answer = await w.calls.createSession({ key: "gem-key", sdp: "", botId: "b1", threadId: "t1", voice: "Kore", endpoint });
    expect(answer).toMatchObject({
      gemini: {
        type: "gemini",
        session: {
          session_id: expect.stringMatching(/^gemini_/),
          token: "auth_tokens/tok_1",
          ws_url: "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained",
          model: "gemini-3.8-live",
        },
        relayToken: expect.stringMatching(/^[\w-]{43}$/),
      },
    });
    const { sessionId, gemini } = answer as { sessionId: string; gemini: { relayToken: string } };
    expect(w.fishRelay(sessionId, gemini.relayToken)).not.toBeNull();
    expect(w.calls.attachUrl(sessionId, endpoint)).toBe(sessionId);
    expect(w.calls.openSocket(sessionId, "k", endpoint)).toBe(w.fishRelay(sessionId, gemini.relayToken));
  });
});

describe("an ElevenLabs Live call's session", () => {
  const SIGNED = "wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_new&conversation_signature=sig_1";

  function fakeElevenLabs({ goneAgents = [] as string[] } = {}) {
    return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url).replace("https://api.elevenlabs.io/v1", "");
      if (init?.method === "POST" && target === "/convai/agents/create") {
        return new Response(JSON.stringify({ agent_id: "agent_new" }), { status: 200 });
      }
      if (init?.method === "GET" && target.startsWith("/convai/conversation/get-signed-url?")) {
        const agentId = new URL(String(url)).searchParams.get("agent_id") ?? "";
        if (goneAgents.includes(agentId)) return new Response("{}", { status: 404 });
        return new Response(JSON.stringify({ signed_url: SIGNED }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    });
  }

  it("provisions a private agent on first call, saves it for the key's fingerprint, and returns a relay", async () => {
    const fetchImpl = fakeElevenLabs();
    let currentKey = "el-key";
    const w = wiring(fetchImpl, {}, { currentElevenLabsKey: () => currentKey });
    const answer = await w.calls.createSession({ key: "el-key", sdp: "", botId: "b1", threadId: "t1", voice: "agent", endpoint: elevenLabsLiveEndpoint("", {}) });
    expect(w.saveAgent).toHaveBeenCalledWith({ elevenlabsAgentId: "agent_new", elevenlabsAgentFor: elevenLabsKeyPrint("el-key") });
    expect(answer).toMatchObject({
      elevenlabs: {
        type: "elevenlabs",
        session: { session_id: expect.stringMatching(/^elevenlabs_/), signed_url: SIGNED, instructions: expect.stringContaining("You are Rigel") },
        relayToken: expect.stringMatching(/^[\w-]{43}$/),
      },
    });
    const { sessionId, elevenlabs } = answer as { sessionId: string; elevenlabs: { relayToken: string } };
    expect(w.fishRelay(sessionId, elevenlabs.relayToken)).not.toBeNull();
  });

  it("recreates a missing managed agent once on vendor 404, and never replaces an operator-chosen agent", async () => {
    const w = wiring(fakeElevenLabs({ goneAgents: ["agent_saved"] }));
    await expect(w.calls.createSession({ key: "el-key", sdp: "", botId: "b1", threadId: "t1", voice: "agent", endpoint: elevenLabsLiveEndpoint("agent_saved", {}) }))
      .resolves.toMatchObject({ elevenlabs: { type: "elevenlabs" } });
    expect(w.saveAgent).toHaveBeenCalledTimes(1);

    const op = wiring(fakeElevenLabs({ goneAgents: ["agent_op"] }), { KOMABOT_ELEVENLABS_LIVE_AGENT_ID: "agent_op" });
    await expect(op.calls.createSession({ key: "el-key", sdp: "", botId: "b1", threadId: "t1", voice: "agent", endpoint: elevenLabsLiveEndpoint("agent_op", {}) }))
      .rejects.toMatchObject({ status: 502 });
    expect(op.saveAgent).not.toHaveBeenCalled();
  });

  it("rechecks the key before saving after an in-flight credential change", async () => {
    let currentKey = "el-key-1";
    const fetchImpl = vi.fn(async () => {
      currentKey = "el-key-2";
      return new Response(JSON.stringify({ agent_id: "agent_new" }), { status: 200 });
    });
    const w = wiring(fetchImpl, {}, { currentElevenLabsKey: () => currentKey });
    await expect(w.calls.createSession({ key: "el-key-1", sdp: "", botId: "b1", threadId: "t1", voice: "agent", endpoint: elevenLabsLiveEndpoint("", {}) }))
      .rejects.toMatchObject({ status: 409 });
    expect(w.saveAgent).not.toHaveBeenCalled();
  });
});
