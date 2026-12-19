import { readFileSync } from "node:fs";

import { companionState, postCompanionMessage, setCompanionE2EHooks } from "./companion.mjs";
import { COMPANION_INSTALLATION_CREDENTIAL_FIELD, resolveCompanionControlPlaneURL } from "./companion-account-service.mjs";
import { createCompanionE2E } from "./companion-e2e.mjs";
export { deviceCounts } from "./companion-e2e.mjs";
import { ControlPlaneError, createControlPlaneClient } from "./control-plane-client.mjs";

const signedOut = () => Promise.reject(Object.assign(new Error("signed out"), { code: "signed_out" }));
const DIRECT_COMPANION_UNAVAILABLE = "The encrypted connection is unavailable";
const RELAY_CAPABILITY_CACHE_MS = 30_000;
const relayDisabled = () => Promise.reject(new ControlPlaneError("relay_unavailable", 503));

function officialReleaseEnabled() {
  try {
    return JSON.parse(readFileSync(new URL("./managed-account-release.json", import.meta.url), "utf8")).enabled === true;
  } catch {
    return false;
  }
}

/** The only managed origin this desktop trusts: an explicit origin or the packaged release setting. */
export function companionControlPlaneTrust({ isPackaged, environment = process.env } = {}) {
  return { origin: resolveCompanionControlPlaneURL({ isPackaged, allowOfficialDefault: isPackaged && officialReleaseEnabled(), environment }) };
}

/** Local and Tailscale pairing publish the connection key first. A missing or rejected key fails closed. */
export async function requireDirectCompanionEncryption(e2e, open, route) {
  if (!open || (route !== "local" && route !== "tailscale")) return;
  if (!e2e?.activateLocal) throw new Error(DIRECT_COMPANION_UNAVAILABLE);
  if ((await e2e.activateLocal()) !== true) throw new Error(DIRECT_COMPANION_UNAVAILABLE);
}

/** The desktop app's end-to-end connection, wired to its sidecar, its account and the power monitor. The relay grant
 * stays dark until KOMABOT_CONTROL_PLANE_URL names a control plane. An authorized local route does not need that grant. */
export function createDesktopCompanionE2E({ isPackaged, appVersion, readCredentials, updateCredentials, powerMonitor, log, onState }) {
  let client = null;
  let relayAllowed = true;
  let relayCapabilityCheckedAt = 0;
  let relayCapabilityProbe = null;
  try {
    const baseURL = companionControlPlaneTrust({ isPackaged }).origin;
    client = baseURL ? createControlPlaneClient({ baseURL }) : null;
  } catch {
    client = null;
  }
  const e2e = createCompanionE2E({
    readCredentials,
    updateCredentials,
    fetchGrant: async (devices) => {
      const credential = readCredentials()?.[COMPANION_INSTALLATION_CREDENTIAL_FIELD];
      if (!client || !credential) return signedOut();
      if (Date.now() - relayCapabilityCheckedAt >= RELAY_CAPABILITY_CACHE_MS) {
        relayCapabilityProbe ??= client.health().then((capabilities) => {
          relayAllowed = capabilities.relay !== false;
          relayCapabilityCheckedAt = Date.now();
        }).catch(() => {
          relayAllowed = true;
          relayCapabilityCheckedAt = Date.now();
        }).finally(() => { relayCapabilityProbe = null; });
        await relayCapabilityProbe;
      }
      if (!relayAllowed) return relayDisabled();
      return client.relayToken(credential, { appVersion, devices });
    },
    companionState,
    post: postCompanionMessage,
    log,
    onState,
  });
  setCompanionE2EHooks({ initialMessage: () => e2e.message(), tokenRejected: e2e.tokenRejected, changed: () => void e2e.reconcile() });
  powerMonitor?.on("resume", () => e2e.resumed());
  return e2e;
}
