export const DESKTOP_OWNED_SHUTDOWN_TYPE = "komabot:server-shutdown";
export const DESKTOP_OWNED_SHUTDOWN_ACK = "komabot:server-shutdown-ack";

export function isDesktopOwnedShutdownMessage(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  return (raw as { type?: unknown }).type === DESKTOP_OWNED_SHUTDOWN_TYPE;
}

/** The desktop parent's private stop. Queued until the bounded shutdown exists, then it runs once. */
export function createDesktopOwnedShutdown(options: {
  shutdown: () => void;
  acknowledge: () => void;
}): { request: () => void; enable: () => void } {
  let enabled = false;
  let queued = false;
  let started = false;
  const request = () => {
    if (started) return;
    if (!enabled) {
      queued = true;
      return;
    }
    started = true;
    queued = false;
    try {
      options.acknowledge();
    } catch {
      // The desktop parent can already be gone; the bounded shutdown still has to run.
    }
    options.shutdown();
  };
  return {
    request,
    enable() {
      enabled = true;
      if (queued) request();
    },
  };
}
