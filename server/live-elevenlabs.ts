// ElevenLabs Conversational AI (ElevenAgents) calls. The ElevenLabs key never leaves the harness:
// the server provisions a private authenticated agent with the client `delegate` tool and prompt override
// permission, then mints and validates a single-call signed WebSocket URL.
import { createHash, randomUUID } from "node:crypto";
import type { LiveElevenLabsSessionToken } from "../shared/wire.ts";
import { liveInstructions, LiveSessionError, recentLiveHistory, type LiveBot, type LiveEndpoint, type LiveHistoryMessage } from "./live-call.ts";
import type { LiveConfig } from "./live-config.ts";

const ELEVENLABS_BASE = "https://api.elevenlabs.io";
const CREATE_TIMEOUT_MS = 20_000;
const SETUP_TIMEOUT_MS = 10_000;
const SIGNED_URL_LIFETIME_MS = 15 * 60_000;
const AGENT_ID = /^[\w-]{1,128}$/;
export const ELEVENLABS_DELEGATE_TOOL = "delegate";
/** What an "elevenlabs" call reports as its voice: the voice is set on the ElevenLabs agent, not per call. */
export const ELEVENLABS_AGENT_VOICE = "agent";
export const ELEVENLABS_UPDATE_PREFIX = "[KomaBot]";
const ELEVENLABS_UNEXPECTED = "ElevenLabs returned an unexpected answer. Try the call again.";
const SIGNED_URL_PATH = "/v1/convai/conversation";

/** Only a loopback http URL is accepted, read at call time. */
export function elevenLabsLiveBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.KOMABOT_ELEVENLABS_LIVE_URL?.trim() ?? "";
  return /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(override) ? override : ELEVENLABS_BASE;
}

/** `model` is the agent id, "" while no usable one is saved. */
export function elevenLabsLiveEndpoint(agentId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): LiveEndpoint {
  const id = agentId?.trim() ?? "";
  return { provider: "elevenlabs", apiBase: `${elevenLabsLiveBaseUrl(env)}/v1`, model: AGENT_ID.test(id) ? id : "" };
}

/** Which ElevenLabs account an agent was set up on, without keeping its key. */
export function elevenLabsKeyPrint(key: string): string {
  return createHash("sha256").update(key.trim()).digest("hex").slice(0, 16);
}

/** The saved agent, while it belongs to the account of `key` or was set by the operator (no `elevenlabsAgentFor`). */
export function usableElevenLabsAgent(live: LiveConfig | undefined, key: string): string | null {
  const id = live?.elevenlabsAgentId?.trim() ?? "";
  if (!AGENT_ID.test(id)) return null;
  return live?.elevenlabsAgentFor === undefined || (key.trim() !== "" && live.elevenlabsAgentFor === elevenLabsKeyPrint(key)) ? id : null;
}

function combinedSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([timeout, signal]) : timeout;
}

/** Validates the scheme, host, port, path, and single-use query of an ElevenLabs signed conversation WebSocket URL. */
export function validateElevenLabsSignedUrl(raw: unknown, apiBase: string, expectedAgentId: string): string | null {
  if (typeof raw !== "string" || !raw.trim() || !AGENT_ID.test(expectedAgentId)) return null;
  let signed: URL;
  let api: URL;
  try {
    signed = new URL(raw);
    api = new URL(apiBase);
  } catch {
    return null;
  }
  if (signed.username || signed.password || signed.hash || signed.pathname !== SIGNED_URL_PATH) return null;
  const agents = signed.searchParams.getAll("agent_id");
  const signatures = signed.searchParams.getAll("conversation_signature");
  if (agents.length !== 1 || agents[0] !== expectedAgentId || signatures.length !== 1 || !signatures[0].trim()) return null;
  if (api.hostname === "127.0.0.1") {
    if ((signed.protocol !== "ws:" && signed.protocol !== "wss:") || signed.hostname !== "127.0.0.1" || signed.port !== api.port) {
      return null;
    }
    return signed.toString();
  }
  if (signed.protocol !== "wss:" || signed.hostname.toLowerCase() !== api.hostname.toLowerCase() || signed.port !== api.port) {
    return null;
  }
  return signed.toString();
}

/** Provisions a private, auth-enabled ElevenLabs agent with the client `delegate` tool and prompt override permission. */
export async function setUpElevenLabsAgent(
  key: string,
  endpoint: LiveEndpoint,
  product: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<string> {
  const body = {
    name: `${product} Live calls`.slice(0, 120),
    conversation_config: {
      asr: { user_input_audio_format: "pcm_16000" },
      tts: { agent_output_audio_format: "pcm_16000" },
      conversation: {
        client_events: [
          "conversation_initiation_metadata", "ping", "audio", "interruption", "user_transcript",
          "agent_response", "agent_response_correction", "agent_response_complete", "client_tool_call",
        ],
      },
      agent: {
        prompt: {
          prompt: "You are a helpful AI assistant.",
          tools: [
            {
              type: "client",
              name: ELEVENLABS_DELEGATE_TOOL,
              description: "Hands the user's request to the assistant that does the work: looking things up, using apps and files, running tasks.",
              parameters: {
                type: "object",
                properties: {
                  request: { type: "string", description: "What the user asked for, in their own words." },
                },
                required: ["request"],
              },
              expects_response: true,
            },
          ],
        },
      },
    },
    platform_settings: {
      auth: { enable_auth: true },
      overrides: {
        conversation_config_override: {
          agent: {
            prompt: { prompt: true },
          },
        },
      },
    },
  };
  let response: Response;
  try {
    response = await fetchImpl(`${endpoint.apiBase}/convai/agents/create`, {
      method: "POST",
      headers: { "xi-api-key": key.trim(), "content-type": "application/json" },
      redirect: "error",
      body: JSON.stringify(body),
      signal: combinedSignal(SETUP_TIMEOUT_MS, signal),
    });
  } catch (error) {
    const cancelled = signal?.aborted === true;
    const timedOut = !cancelled && error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new LiveSessionError(
      cancelled ? "The call was cancelled." : timedOut ? "ElevenLabs did not answer in time. Try the call again." : "Could not reach ElevenLabs. Check the internet connection.",
      cancelled ? 503 : 502,
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new LiveSessionError(elevenLabsErrorMessage(response.status), response.status === 429 ? 429 : 502);
  }
  const answer = await response.json().catch(() => null) as { agent_id?: unknown } | null;
  const agentId = typeof answer?.agent_id === "string" && AGENT_ID.test(answer.agent_id) ? answer.agent_id : "";
  if (!agentId) throw new LiveSessionError(ELEVENLABS_UNEXPECTED, 502);
  return agentId;
}

export function elevenLabsInstructions(bot: LiveBot, history: LiveHistoryMessage[], { cloudHome = false }: { cloudHome?: boolean } = {}): string {
  const lines = [
    liveInstructions(bot, { cloudHome }),
    "",
    `To delegate, call the \`${ELEVENLABS_DELEGATE_TOOL}\` tool with the user's request in their own words. Its result is what you learned or did; speak it naturally and briefly.`,
    `A user message that starts with ${ELEVENLABS_UPDATE_PREFIX} is not the user speaking: it is a later result or a status note from your work. Speak it to the user naturally, in the first person, without reading the prefix.`,
    "Do not end the call yourself. When the user asks to hang up, delegate it.",
  ];
  const recent = recentLiveHistory(history);
  if (recent.length) {
    lines.push("", "The conversation so far, most recent last:");
    for (const message of recent) lines.push(`${message.role === "user" ? "User" : "You"}: ${message.text}`);
  }
  return lines.join("\n");
}

export interface CreateElevenLabsSessionInput {
  key: string;
  endpoint: LiveEndpoint;
  bot: LiveBot;
  history: LiveHistoryMessage[];
  cloudHome: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  now?: () => number;
}

/** ElevenLabs `GET /v1/convai/conversation/get-signed-url`. Never returns or logs the API key. */
export async function createElevenLabsLiveSession(input: CreateElevenLabsSessionInput): Promise<LiveElevenLabsSessionToken> {
  const key = input.key.trim();
  if (!key) throw new LiveSessionError("Add an ElevenLabs API key in Settings → API keys to use Live calls.", 409);
  if (!AGENT_ID.test(input.endpoint.model)) throw new LiveSessionError(ELEVENLABS_UNEXPECTED, 502);
  const now = input.now?.() ?? Date.now();
  let response: Response;
  try {
    response = await (input.fetchImpl ?? fetch)(`${input.endpoint.apiBase}/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(input.endpoint.model)}`, {
      method: "GET",
      headers: { "xi-api-key": key },
      redirect: "error",
      signal: combinedSignal(input.timeoutMs ?? CREATE_TIMEOUT_MS, input.signal),
    });
  } catch (error) {
    const cancelled = input.signal?.aborted === true;
    const timedOut = !cancelled && error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new LiveSessionError(
      cancelled ? "The call was cancelled." : timedOut ? "ElevenLabs did not answer in time. Try the call again." : "Could not reach ElevenLabs. Check the internet connection.",
      cancelled ? 503 : 502,
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw Object.assign(new LiveSessionError(elevenLabsErrorMessage(response.status), response.status === 429 ? 429 : 502), { elevenlabsStatus: response.status });
  }
  const payload = await response.json().catch(() => null) as { signed_url?: unknown } | null;
  const signedUrl = validateElevenLabsSignedUrl(payload?.signed_url, input.endpoint.apiBase, input.endpoint.model);
  if (!signedUrl) throw new LiveSessionError(ELEVENLABS_UNEXPECTED, 502);
  return {
    session_id: `elevenlabs_${randomUUID()}`,
    signed_url: signedUrl,
    instructions: elevenLabsInstructions(input.bot, input.history, { cloudHome: input.cloudHome }),
    expires_at: new Date(now + SIGNED_URL_LIFETIME_MS).toISOString(),
  };
}

export function elevenLabsErrorMessage(status: number): string {
  switch (status) {
    case 400: return "ElevenLabs rejected the call settings (HTTP 400).";
    case 401: return "ElevenLabs rejected the API key. Check the ElevenLabs key in Settings → API keys.";
    case 402: return "This ElevenLabs account has no credit or quota for Conversational AI calls.";
    case 403: return "This ElevenLabs key may not start Conversational AI calls. Check its Conversational AI permissions.";
    case 404: return "ElevenLabs could not find the agent for Live calls. Try the call again.";
    case 422: return "ElevenLabs could not use the call request (HTTP 422).";
    case 429: return "ElevenLabs is limiting Live sessions right now (rate limit or quota). Try again in a moment.";
    default: return status >= 500 ? "ElevenLabs had a problem starting the call. Try again in a moment." : `ElevenLabs could not start the call (HTTP ${status}).`;
  }
}
