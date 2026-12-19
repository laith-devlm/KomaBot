import type { ApiClient } from "./api-types.ts";

export interface ApiResponse {
  status: number;
  body: any;
}

// Windows loopback can reset a pooled keep-alive socket between two reads;
// a read has no side effects, so replaying it once is safe.
const TRANSIENT_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "EPIPE", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"]);

function transportCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: string; errors?: Array<{ code?: string }> } } | undefined)?.cause;
  return cause?.code ?? cause?.errors?.find((entry) => entry?.code !== undefined)?.code;
}

export async function makeClient(base: string): Promise<ApiClient> {
  const request = async (method: string, path: string, body?: unknown): Promise<ApiResponse> => {
    const response = await sendWithTransientRetry(method, base + path, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return {
    get: (path) => request("GET", path),
    post: (path, body) => request("POST", path, body),
    patch: (path, body) => request("PATCH", path, body),
    put: (path, body) => request("PUT", path, body),
    del: (path) => request("DELETE", path),
  };
}

async function sendWithTransientRetry(method: string, url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetch(url, init);
    } catch (error) {
      if (method !== "GET" || attempt >= 1 || !TRANSIENT_CODES.has(transportCode(error) ?? "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

/** One read, bounded by the wait's own deadline: a request that connects
 * but never completes would otherwise park the loop forever and the
 * deadline check below would never run. */
async function readWithDeadline<T>(read: () => Promise<T>, what: string, deadline: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(what + " timed out: a read never completed")),
          Math.max(deadline - Date.now(), 1),
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Polls read() until accept() holds. All eval waits are state-based:
 * no scenario ever passes or fails on a sleep. */
export async function waitUntil<T>(
  what: string,
  read: () => Promise<T>,
  accept: (value: T) => boolean,
  timeoutMs: number,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await readWithDeadline(read, what, deadline);
    if (accept(value)) return value;
    if (Date.now() > deadline) throw new Error(what + " (waited " + timeoutMs + "ms); last value: " + JSON.stringify(value));
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
