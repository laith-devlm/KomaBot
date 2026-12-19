// Google Gemini Live calls: the API key stays on the harness. The server builds the locked session setup
// and mints a short-lived single-use ephemeral token; the client joins BidiGenerateContentConstrained directly
// and relays transcripts, tool calls, and bot updates through FishRelays.
import { randomUUID } from "node:crypto";
import { DEFAULT_GEMINI_LIVE_VOICE, GEMINI_LIVE_VOICE_OPTIONS } from "../shared/live-call.ts";
import type { LiveGeminiSessionToken } from "../shared/wire.ts";
import { liveInstructions, LiveSessionError, recentLiveHistory, type LiveBot, type LiveEndpoint, type LiveHistoryMessage } from "./live-call.ts";

const GEMINI_BASE = "https://generativelanguage.googleapis.com";
export const GEMINI_LIVE_MODEL = "gemini-3.8-live";
export const GEMINI_DELEGATE_TOOL = "delegate";
export const GEMINI_UPDATE_PREFIX = "[KomaBot]";
const CREATE_TIMEOUT_MS = 20_000;
const NEW_SESSION_WINDOW_MS = 60_000;
const TOKEN_LIFETIME_MS = 30 * 60_000;
const GEMINI_UNEXPECTED = "Gemini returned an unexpected answer. Try the call again.";

/** Only a loopback http URL is accepted, read at call time. */
export function geminiLiveBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.KOMABOT_GEMINI_LIVE_URL?.trim() ?? "";
  return /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(override) ? override : GEMINI_BASE;
}

export function geminiLiveEndpoint(env: NodeJS.ProcessEnv = process.env): LiveEndpoint {
  return { provider: "gemini", apiBase: `${geminiLiveBaseUrl(env)}/v1beta`, model: GEMINI_LIVE_MODEL };
}

export function geminiLiveWsUrl(endpoint: LiveEndpoint = geminiLiveEndpoint()): string {
  const root = endpoint.apiBase.replace(/\/v1beta$/, "").replace(/^http/, "ws");
  return `${root}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained`;
}

export function geminiLiveVoice(voice: string | undefined): string {
  const name = voice?.trim().toLowerCase() ?? "";
  const match = GEMINI_LIVE_VOICE_OPTIONS.find((option) => option.id.toLowerCase() === name);
  return match?.id ?? DEFAULT_GEMINI_LIVE_VOICE;
}

export function geminiInstructions(bot: LiveBot, history: LiveHistoryMessage[], { cloudHome = false }: { cloudHome?: boolean } = {}): string {
  const lines = [
    liveInstructions(bot, { cloudHome }),
    "",
    `To delegate, call the \`${GEMINI_DELEGATE_TOOL}\` function with the user's request in their own words. Its result is what you learned or did; speak it naturally and briefly.`,
    `A user message that starts with ${GEMINI_UPDATE_PREFIX} is not the user speaking: it is a later result or a status note from your work. Speak it to the user naturally, in the first person, without reading the prefix.`,
    "Do not end the call yourself. When the user asks to hang up, delegate it.",
  ];
  const recent = recentLiveHistory(history);
  if (recent.length) {
    lines.push("", "The conversation so far, most recent last:");
    for (const message of recent) lines.push(`${message.role === "user" ? "User" : "You"}: ${message.text}`);
  }
  return lines.join("\n");
}

export interface CreateGeminiSessionInput {
  key: string;
  endpoint: LiveEndpoint;
  bot: LiveBot;
  history: LiveHistoryMessage[];
  cloudHome: boolean;
  voice?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  now?: () => number;
}

function combinedSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([timeout, signal]) : timeout;
}

/** Gemini `POST /v1beta/auth_tokens`. Mints a single-use constrained ephemeral token with a short connection window. */
export async function createGeminiLiveSession(input: CreateGeminiSessionInput): Promise<LiveGeminiSessionToken> {
  const key = input.key.trim();
  if (!key) throw new LiveSessionError("Add a Gemini API key in Settings → API keys to use Live calls.", 409);
  const now = input.now?.() ?? Date.now();
  const expireTime = new Date(now + TOKEN_LIFETIME_MS).toISOString();
  const newSessionExpireTime = new Date(now + NEW_SESSION_WINDOW_MS).toISOString();
  const modelName = input.endpoint.model.startsWith("models/") ? input.endpoint.model : `models/${input.endpoint.model}`;
  const body = {
    uses: 1,
    expireTime,
    newSessionExpireTime,
    fieldMask: "model,generationConfig,systemInstruction,tools,inputAudioTranscription,outputAudioTranscription",
    bidiGenerateContentSetup: {
      model: modelName,
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: geminiLiveVoice(input.voice) },
          },
        },
      },
      systemInstruction: {
        parts: [{ text: geminiInstructions(input.bot, input.history, { cloudHome: input.cloudHome }) }],
      },
      tools: [
        {
          functionDeclarations: [
            {
              name: GEMINI_DELEGATE_TOOL,
              description: "Hands the user's request to the assistant that does the work: looking things up, using apps and files, running tasks.",
              parameters: {
                type: "OBJECT",
                properties: {
                  request: { type: "STRING", description: "What the user asked for, in their own words." },
                },
                required: ["request"],
              },
            },
          ],
        },
      ],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    },
  };
  let response: Response;
  try {
    response = await (input.fetchImpl ?? fetch)(`${input.endpoint.apiBase}/auth_tokens`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      redirect: "error",
      body: JSON.stringify(body),
      signal: combinedSignal(input.timeoutMs ?? CREATE_TIMEOUT_MS, input.signal),
    });
  } catch (error) {
    const cancelled = input.signal?.aborted === true;
    const timedOut = !cancelled && error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new LiveSessionError(
      cancelled ? "The call was cancelled." : timedOut ? "Gemini did not answer in time. Try the call again." : "Could not reach Gemini. Check the internet connection.",
      cancelled ? 503 : 502,
    );
  }
  if (!response.ok) {
    const failure = await response.json().catch(() => null) as { error?: { message?: unknown; status?: unknown } } | null;
    await response.body?.cancel().catch(() => undefined);
    const param = typeof failure?.error?.status === "string" ? failure.error.status : undefined;
    throw new LiveSessionError(geminiErrorMessage(response.status, param), response.status === 429 ? 429 : 502);
  }
  const payload = await response.json().catch(() => null) as { name?: unknown; expireTime?: unknown } | null;
  const token = typeof payload?.name === "string" ? payload.name.trim() : "";
  if (!token) throw new LiveSessionError(GEMINI_UNEXPECTED, 502);
  return {
    session_id: `gemini_${randomUUID()}`,
    token,
    ws_url: geminiLiveWsUrl(input.endpoint),
    model: input.endpoint.model,
    expires_at: typeof payload?.expireTime === "string" && payload.expireTime ? payload.expireTime : expireTime,
  };
}

export function geminiErrorMessage(status: number, param?: string): string {
  switch (status) {
    case 400:
      return param && /voice/i.test(param)
        ? "Gemini rejected the voice for this call. Choose another voice."
        : "Gemini rejected the call settings (HTTP 400).";
    case 401:
    case 403:
      return "Gemini rejected the API key or its Live API permissions. Check the Gemini key in Settings → API keys.";
    case 404:
      return "Gemini Live is not available for this Gemini API key or model.";
    case 429:
      return "Gemini is limiting Live sessions right now (rate limit or quota). Try again in a moment.";
    default:
      return status >= 500
        ? "Gemini had a problem starting the call. Try again in a moment."
        : `Gemini could not start the call (HTTP ${status}).`;
  }
}
