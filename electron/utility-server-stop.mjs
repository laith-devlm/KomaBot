// Electron utilityProcess.kill() on Windows ends the utility process with
// TerminateProcess, so the child's SIGTERM handler never runs. The private
// parent message asks for the bounded shutdown; kill is only the fallback
// after that same child misses this bound.
export const DESKTOP_OWNED_SHUTDOWN_TYPE = "komabot:server-shutdown";
export const DESKTOP_OWNED_SHUTDOWN_ACK = "komabot:server-shutdown-ack";

export function isDesktopOwnedShutdownAck(message) {
  return Boolean(message && typeof message === "object" && !Array.isArray(message) && message.type === DESKTOP_OWNED_SHUTDOWN_ACK);
}

function defaultSchedule(run, ms) {
  const timer = setTimeout(run, ms);
  timer.unref?.();
}

function waitForExit(exited, timeoutMs, schedule) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    exited.then(() => finish("exit"), () => {});
    schedule(() => finish("timeout"), timeoutMs);
  });
}

export async function stopOwnedUtilityServer({
  postMessage,
  listen,
  onAcknowledgement = () => {},
  exited,
  kill,
  timeoutMs,
  schedule = defaultSchedule,
}) {
  if (!exited) return false;
  let unsubscribe = () => {};
  if (typeof listen === "function") {
    const remove = listen((message) => {
      if (isDesktopOwnedShutdownAck(message)) onAcknowledgement();
    });
    if (typeof remove === "function") unsubscribe = remove;
  }
  try {
    try {
      postMessage({ type: DESKTOP_OWNED_SHUTDOWN_TYPE });
    } catch {
      // A child that has already exited rejects the private message. Its exit still counts.
    }
    if (await waitForExit(exited, timeoutMs, schedule) === "exit") return true;
    try {
      kill();
    } catch {
      // Exited between the deadline and the fallback.
    }
    return await waitForExit(exited, timeoutMs, schedule) === "exit";
  } finally {
    unsubscribe();
  }
}
