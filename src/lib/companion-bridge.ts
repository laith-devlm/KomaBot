import type { CompanionBridge } from "@/components/PhoneSetupFlow";

// Its own module so the sidebar's phone button can read the phone's state without loading the setup flow and its QR code.
export const companionBridge = (): CompanionBridge | null =>
  // SAFETY: the preload owns this narrow bridge; browser builds are guarded by the optional lookup.
  (globalThis as { komabot?: { companion?: CompanionBridge } }).komabot?.companion ?? null;

/** The desktop app's own page for this computer: not a browser, a server's page, or client mode. */
export const pageIsThisComputer = (): boolean =>
  typeof window !== "undefined"
  && Boolean((window.komabot as { companion?: unknown } | undefined)?.companion)
  && window.komabot?.remoteClient?.active !== true;
