import { productName } from "./brand.ts";
import type { LiveCallDeps } from "./live-call-controller.ts";
import { openLiveSocket } from "./live-call-controller.ts";
import { createLiveSession, liveAttachUrl, LiveSessionError, liveHistoryFrom, type LiveBot, type LiveEndpoint, type LiveHistoryMessage } from "./live-call.ts";
import { elevenLabsLiveCallRefusal, fishLiveCallRefusal, geminiLiveCallRefusal } from "./live-access.ts";
import type { LiveConfig } from "./live-config.ts";
import { createElevenLabsLiveSession, elevenLabsKeyPrint, setUpElevenLabsAgent } from "./live-elevenlabs.ts";
import { createFishLiveSession, endFishLiveSession, fishKeyPrint, FishRelays, setUpFishAgent } from "./live-fish.ts";
import { createGeminiLiveSession } from "./live-gemini.ts";
import { sinceFreshStart } from "./fresh-start.ts";
import type { LiveRouteDeps } from "./routes/live.ts";
import type { Message } from "./store.ts";
import type { LiveProvider } from "../shared/wire.ts";

const isRelayed = (provider: LiveProvider): boolean => provider === "fish" || provider === "gemini" || provider === "elevenlabs";

type LiveAgent = Required<Pick<LiveConfig, "fishAgentId" | "fishAgentFor">> | Required<Pick<LiveConfig, "elevenlabsAgentId" | "elevenlabsAgentFor">>;

/** The bot a Live call speaks as; a removed bot ends the call. */
export function liveBotFor(store: { bot(botId: string): Pick<LiveBot, "name" | "title" | "description"> | null | undefined }, botId: string): LiveBot {
  const bot = store.bot(botId);
  if (!bot) throw new LiveSessionError("That bot no longer exists.", 404);
  return { name: bot.name, title: bot.title, description: bot.description };
}

/** The part of the conversation a Live call's agent is told about. */
export function liveHistoryFor(store: { activePath(threadId: string): ReadonlyArray<Pick<Message, "role" | "kind" | "text">> }, threadId: string): LiveHistoryMessage[] {
  return liveHistoryFrom(sinceFreshStart(store.activePath(threadId)));
}

export interface LiveSessionWiringInput {
  bot(botId: string): LiveBot;
  history(threadId: string): LiveHistoryMessage[];
  cloudHome: boolean;
  othersOnLoopback(): boolean;
  /** Saves the provider agent the harness set up, with the account it belongs to. */
  saveAgent(agent: LiveAgent): void;
  /** Re-reads the current ElevenLabs key before persisting a newly provisioned agent. */
  currentElevenLabsKey?(): string;
  /** The name a person reads, which names the managed agent on their account; the brand's own by default. */
  productName?(): string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

/** How a Live call's session starts and is followed, per provider: GPT-Live's WebRTC session and sideband on OpenAI or
 * Azure, or a Fish Audio, Gemini, or ElevenLabs session followed through its client's relay. */
export function liveSessionWiring(input: LiveSessionWiringInput): {
  calls: Pick<LiveCallDeps, "fishRefusal" | "geminiRefusal" | "elevenlabsRefusal" | "createSession" | "openSocket" | "attachUrl">;
  fishRelay: LiveRouteDeps["fishRelay"];
} {
  const relays = new FishRelays();
  const env = input.env ?? process.env;
  const fetchImpl = input.fetchImpl ?? fetch;

  const setUpFish = async (key: string, endpoint: LiveEndpoint): Promise<LiveEndpoint> => {
    const fishAgentId = await setUpFishAgent(key, endpoint, (input.productName ?? productName)(), fetchImpl);
    input.saveAgent({ fishAgentId, fishAgentFor: fishKeyPrint(key) });
    return { ...endpoint, model: fishAgentId };
  };

  const startFish = async (key: string, endpoint: LiveEndpoint, botId: string, threadId: string) => {
    const session = { key, bot: input.bot(botId), history: input.history(threadId), cloudHome: input.cloudHome, fetchImpl };
    let agent = endpoint.model ? endpoint : await setUpFish(key, endpoint);
    try {
      return { agent, token: await createFishLiveSession({ ...session, endpoint: agent }) };
    } catch (error) {
      // An agent removed on Fish Audio is set up again, unless the operator chose it.
      const gone = (error as { fishStatus?: number }).fishStatus === 404 && endpoint.model !== "" && !env.KOMABOT_FISH_LIVE_AGENT_ID?.trim();
      if (!gone) throw error;
      agent = await setUpFish(key, endpoint);
      return { agent, token: await createFishLiveSession({ ...session, endpoint: agent }) };
    }
  };

  const setUpElevenLabs = async (key: string, endpoint: LiveEndpoint, signal?: AbortSignal): Promise<LiveEndpoint> => {
    const expectedPrint = elevenLabsKeyPrint(key);
    const elevenlabsAgentId = await setUpElevenLabsAgent(key, endpoint, (input.productName ?? productName)(), fetchImpl, signal);
    if (signal?.aborted) throw new LiveSessionError("The call was cancelled.", 503);
    if (input.currentElevenLabsKey) {
      const current = input.currentElevenLabsKey().trim();
      if (!current || elevenLabsKeyPrint(current) !== expectedPrint) {
        throw new LiveSessionError("The ElevenLabs API key changed while starting the call. Try the call again.", 409);
      }
    }
    input.saveAgent({ elevenlabsAgentId, elevenlabsAgentFor: expectedPrint });
    return { ...endpoint, model: elevenlabsAgentId };
  };

  const startElevenLabs = async (key: string, endpoint: LiveEndpoint, botId: string, threadId: string, signal?: AbortSignal) => {
    const session = { key, bot: input.bot(botId), history: input.history(threadId), cloudHome: input.cloudHome, fetchImpl, signal };
    let agent = endpoint.model ? endpoint : await setUpElevenLabs(key, endpoint, signal);
    try {
      return await createElevenLabsLiveSession({ ...session, endpoint: agent });
    } catch (error) {
      // An agent removed on ElevenLabs is set up again once, unless the operator chose it.
      const gone = (error as { elevenlabsStatus?: number }).elevenlabsStatus === 404 && endpoint.model !== "" && !env.KOMABOT_ELEVENLABS_LIVE_AGENT_ID?.trim();
      if (!gone) throw error;
      agent = await setUpElevenLabs(key, endpoint, signal);
      return await createElevenLabsLiveSession({ ...session, endpoint: agent });
    }
  };

  return {
    fishRelay: (sessionId, token) => relays.find(sessionId, token),
    calls: {
      fishRefusal: (auth) => fishLiveCallRefusal(auth, { othersOnLoopback: input.othersOnLoopback() }),
      geminiRefusal: (auth) => geminiLiveCallRefusal(auth, { othersOnLoopback: input.othersOnLoopback() }),
      elevenlabsRefusal: (auth) => elevenLabsLiveCallRefusal(auth, { othersOnLoopback: input.othersOnLoopback() }),
      createSession: async ({ key, endpoint, sdp, botId, threadId, voice, signal }) => {
        if (endpoint.provider === "fish") {
          const { agent, token: session } = await startFish(key, endpoint, botId, threadId);
          const { token } = relays.open(session.session_id, () => endFishLiveSession(session.session_id, key, agent, fetchImpl));
          return { sessionId: session.session_id, fish: { type: "fish", session, relayToken: token } };
        }
        if (endpoint.provider === "gemini") {
          const session = await createGeminiLiveSession({
            key, endpoint, voice, bot: input.bot(botId), history: input.history(threadId), cloudHome: input.cloudHome, fetchImpl, signal,
          });
          const { token } = relays.open(session.session_id, async () => true);
          return { sessionId: session.session_id, gemini: { type: "gemini", session, relayToken: token } };
        }
        if (endpoint.provider === "elevenlabs") {
          const session = await startElevenLabs(key, endpoint, botId, threadId, signal);
          const { token } = relays.open(session.session_id, async () => true);
          return { sessionId: session.session_id, elevenlabs: { type: "elevenlabs", session, relayToken: token } };
        }
        return createLiveSession({ key, endpoint, sdp, voice, bot: input.bot(botId), history: input.history(threadId), cloudHome: input.cloudHome, fetchImpl, signal });
      },
      openSocket: (url, key, endpoint) => isRelayed(endpoint.provider) ? relays.socket(url) : openLiveSocket(url, key, endpoint),
      attachUrl: (sessionId, endpoint) => isRelayed(endpoint.provider) ? sessionId : liveAttachUrl(sessionId, endpoint),
    },
  };
}
