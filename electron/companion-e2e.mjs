import { companionE2EMessage, createE2EIdentity, E2E_TRANSPORT_KEY_FIELD, readE2EIdentity, withE2EIdentity } from "./e2e-identity.mjs";
import { createRelayTokenService } from "./relay-token.mjs";

const RECHECK_MS = 30_000;
/** A legacy phone (paired before the encrypted connection) still needs the tunnel while it was seen this recently. */
export const LEGACY_DEVICE_WINDOW_MS = 30 * 24 * 60 * 60 * 1_000;

/** What the control plane counts for its adoption gates: no identifiers. */
export function deviceCounts(state) {
  const devices = Array.isArray(state?.devices) ? state.devices : [];
  const e2e = devices.filter((device) => Number.isSafeInteger(device?.e2eAt)).length;
  return { e2e: Math.min(e2e, 100), legacy: Math.min(devices.length - e2e, 100) };
}

/** The relay is needed while the companion runs, the person has Anywhere, through KomaBot on, and a phone could use it:
 * one not restricted to Wi-Fi and Tailscale, or a pairing window. Null when that can't be told. */
export function relayNeed(state) {
  if (!state || typeof state !== "object") return null;
  if (state.enabled !== true || state.routes?.relay?.on !== true) return false;
  if (state.error) return null;
  if (state.devicesUnreadable === true || !Array.isArray(state.devices)) return null;
  return Boolean(state.pairing) || state.devices.some((device) => device?.routes !== "local");
}

function storedIdentity(credentials) {
  if (!credentials || typeof credentials !== "object" || !Object.hasOwn(credentials, E2E_TRANSPORT_KEY_FIELD)) {
    return { identity: null, invalid: false };
  }
  const existing = readE2EIdentity(credentials);
  return { identity: existing, invalid: existing === null };
}

/** The end-to-end connection for the desktop app: the transport key, the relay token, and what the sidecar is told.
 * An authorized local or Tailscale pairing makes the P-256 key before the QR, with or without a relay grant. A relay
 * grant makes the same key. The key stays across restart and sign-out. An invalid stored key, a failed write, or a
 * failed handoff to the sidecar fails closed: no replacement key and no plaintext pairing. */
export function createCompanionE2E({
  readCredentials,
  updateCredentials,
  fetchGrant,
  companionState,
  post,
  setTimer = setInterval,
  clearTimer = clearInterval,
  log = () => {},
  onState = () => {},
}) {
  let identity = readE2EIdentity(readCredentials());
  let lastState = null;
  let interval = null;
  let identityQueue = Promise.resolve();

  const serializeIdentity = (work) => {
    const next = identityQueue.then(work, work);
    identityQueue = next.then(() => {}, () => {});
    return next;
  };

  const sync = () => {
    if (!identity && !tokens.grant) return;
    post(companionE2EMessage(identity, tokens.grant));
  };

  async function loadOrCreateIdentity() {
    if (identity) return identity;
    const looked = storedIdentity(readCredentials());
    if (looked.invalid) throw new Error("The connection key is invalid");
    if (looked.identity) return (identity = looked.identity);
    const created = createE2EIdentity();
    await updateCredentials((credentials) => {
      const inside = storedIdentity(credentials);
      if (inside.invalid) throw new Error("The connection key is invalid");
      if (inside.identity) return credentials;
      return withE2EIdentity(credentials, created);
    });
    const adopted = storedIdentity(readCredentials());
    if (adopted.invalid || !adopted.identity) throw new Error("The connection key could not be stored");
    identity = adopted.identity;
    if (identity.publicKey === created.publicKey) log("e2e: connection key created");
    return identity;
  }

  const ensureIdentity = () => serializeIdentity(loadOrCreateIdentity);

  async function publishIdentity() {
    const current = await loadOrCreateIdentity();
    const sent = post(companionE2EMessage(current, tokens.grant));
    return sent !== false;
  }

  const tokens = createRelayTokenService({
    fetchGrant: () => fetchGrant(deviceCounts(lastState)),
    onGrant: (grant) => {
      if (!grant) return sync();
      void ensureIdentity().then(sync, (error) => log(`e2e: connection key unavailable: ${error?.message ?? error}`));
    },
    log,
  });

  async function reconcile() {
    lastState = await companionState().catch(() => null);
    onState(lastState);
    const need = relayNeed(lastState);
    if (need === true) tokens.start();
    else if (need === false) tokens.stop();
  }

  return {
    get enabled() {
      return identity !== null;
    },
    get publicKey() {
      return identity?.publicKey ?? null;
    },
    /** For a new sidecar: null while the encrypted connection is off. */
    message: () => (identity ? companionE2EMessage(identity, tokens.grant) : null),
    start() {
      interval ??= setTimer(() => void reconcile(), RECHECK_MS);
      interval.unref?.();
      return reconcile();
    },
    stop() {
      if (interval) clearTimer(interval);
      interval = null;
      tokens.stop();
    },
    /** A pairing window opened or a device changed: the relay may be needed now. */
    reconcile,
    /** Authorized local or Tailscale pairing. Posts the existing or new key before the QR. False fails closed. */
    activateLocal() {
      return serializeIdentity(async () => {
        try {
          return await publishIdentity();
        } catch (error) {
          log(`e2e: connection key unavailable: ${error?.message ?? error}`);
          return false;
        }
      });
    },
    /** A fresh sidecar knows nothing yet. */
    spawned: sync,
    /** The sidecar's relay refused the token (4401). */
    tokenRejected: () => void tokens.refreshNow(),
    /** The computer woke: the sidecar redials now, and the token may have lapsed while asleep. */
    resumed() {
      post({ type: "komabot.companion-e2e-redial" });
      void tokens.refreshNow();
    },
  };
}
