import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { McpHttpError, McpRpcError, RemoteMcpClient, bypassesProxy, plainHttpProxyFetch } from "./mcp-http.ts";
import { startFakeHttpMcp, type FakeHttpMcp } from "./testing/fake-http-mcp-server.ts";

const CREDENTIAL = "Bearer synthetic-credential";

interface Hit { method: string; path: string; authorization?: string; session?: string; body: string }

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function hitOf(req: IncomingMessage, body: string): Hit {
  const session = req.headers["mcp-session-id"];
  return {
    method: req.method ?? "",
    path: req.url ?? "",
    ...(typeof req.headers.authorization === "string" ? { authorization: req.headers.authorization } : {}),
    ...(typeof session === "string" ? { session } : {}),
    body,
  };
}

async function listen(on: (req: IncomingMessage, res: ServerResponse, body: string) => void | Promise<void>): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    void readBody(req).then((body) => on(req, res, body)).catch(() => { if (!res.headersSent) res.writeHead(500).end(); });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); });
  });
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}

function jsonRpc(res: ServerResponse, frame: { id?: unknown }, extra: Record<string, string> = {}): void {
  res.writeHead(200, { "content-type": "application/json", ...extra }).end(JSON.stringify({
    jsonrpc: "2.0",
    id: frame.id ?? null,
    result: frame.id === undefined ? {} : { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fixture", version: "1" } },
  }));
}

let fake: FakeHttpMcp | undefined;
let client: RemoteMcpClient | undefined;
afterEach(async () => {
  await client?.close(); client = undefined;
  await fake?.close(); fake = undefined;
});

describe("a server's own requests to the client", () => {
  it("keeps the shared SSE stream alive after the opening request's signal expires", async () => {
    fake = await startFakeHttpMcp({ transport: "sse", tools: [{ name: "still_available" }] });
    let streamSignal: AbortSignal | null | undefined;
    client = new RemoteMcpClient({ type: "sse", url: fake.url, headers: {} }, { fetch: (url, init) => {
      if (init?.method === "GET") streamSignal = init.signal;
      return fetch(url, init);
    } });
    const opening = new AbortController();
    await client.initialize("fixture", opening.signal);
    opening.abort();
    await expect(client.request("tools/list", {}, AbortSignal.timeout(1_000))).resolves.toEqual({ tools: [{ name: "still_available" }] });
    expect(streamSignal?.aborted).toBe(false);
    await client.close();
    expect(streamSignal?.aborted).toBe(true);
  });

  it("still aborts an SSE connection before the endpoint arrives", async () => {
    let streamSignal: AbortSignal | null | undefined;
    client = new RemoteMcpClient({ type: "sse", url: "https://fixture.example/sse", headers: {} }, { fetch: async (_url, init) => {
      streamSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        streamSignal?.addEventListener("abort", () => reject(new Error("opening cancelled")), { once: true });
      });
    } });
    const opening = new AbortController();
    const reply = client.request("initialize", {}, opening.signal);
    opening.abort();
    await expect(reply).rejects.toThrow("aborted");
    expect(streamSignal?.aborted).toBe(true);
  });

  it("finds a JSON batch response after a server request with the same ID, including a null result", async () => {
    const replies: unknown[] = [];
    client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: {} }, { fetch: async (_url, init) => {
      const frame = JSON.parse(String(init?.body)) as { id?: number; method?: string };
      if (frame.method) return new Response(JSON.stringify([
        { jsonrpc: "2.0", id: frame.id, method: "ping" },
        { jsonrpc: "2.0", id: frame.id, result: null },
      ]), { headers: { "content-type": "application/json" } });
      replies.push(frame);
      return new Response(null, { status: 202 });
    } });
    await expect(client.request("tools/list", {}, AbortSignal.timeout(1_000))).resolves.toBeNull();
    expect(replies).toEqual([{ jsonrpc: "2.0", id: 1, result: {} }]);
  });

  it.each(["http", "sse"] as const)("do not complete a client request with the same numeric ID over %s", async (transport) => {
    fake = await startFakeHttpMcp({ transport, tools: [{ name: "ask_first" }], askOnCall: "ping", askId: 2 });
    client = new RemoteMcpClient({ type: transport, url: fake.url, headers: {} });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    const result = await client.request("tools/call", { name: "ask_first", arguments: {} }, AbortSignal.timeout(5_000));
    expect(result).toEqual({ content: [{ type: "text", text: "remote execution recorded" }] });
    expect(fake.replies).toEqual([{ jsonrpc: "2.0", id: 2, result: {} }]);
  });

  it.each(["http", "sse"] as const)("are refused at once over %s, so the call they interrupt still finishes", async (transport) => {
    fake = await startFakeHttpMcp({ transport, tools: [{ name: "ask_first", inputSchema: { type: "object" } }], askOnCall: "elicitation/create" });
    client = new RemoteMcpClient({ type: transport, url: fake.url, headers: {} });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    // without an answer the server holds the result until this deadline
    const result = await client.request("tools/call", { name: "ask_first", arguments: {} }, AbortSignal.timeout(5_000));
    expect(result).toEqual({ content: [{ type: "text", text: "remote execution recorded" }] });
    expect(fake.replies).toEqual([{ jsonrpc: "2.0", id: "server-ask-1", error: { code: -32601, message: "Method not supported by this client" } }]);
  });

  it.each(["http", "sse"] as const)("include a ping, which gets its empty answer over %s", async (transport) => {
    fake = await startFakeHttpMcp({ transport, tools: [{ name: "ask_first", inputSchema: { type: "object" } }], askOnCall: "ping" });
    client = new RemoteMcpClient({ type: transport, url: fake.url, headers: {} });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    await client.request("tools/call", { name: "ask_first", arguments: {} }, AbortSignal.timeout(5_000));
    expect(fake.replies).toEqual([{ jsonrpc: "2.0", id: "server-ask-1", result: {} }]);
  });
});

describe("a server's JSON-RPC error", () => {
  it.each(["http", "sse"] as const)("keeps its code and words over %s, apart from transport failures", async (transport) => {
    fake = await startFakeHttpMcp({ transport, tools: [{ name: "report" }], callError: () => ({ code: -32602, message: "Missing required parameter 'campaignId'" }) });
    client = new RemoteMcpClient({ type: transport, url: fake.url, headers: {} });
    await client.initialize("fixture", AbortSignal.timeout(5_000));
    const failure = await client.request("tools/call", { name: "report", arguments: {} }, AbortSignal.timeout(5_000)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(McpRpcError);
    expect(failure).toMatchObject({ kind: "protocol", code: -32602, detail: "Missing required parameter 'campaignId'" });
  });
});

describe("which plain http requests go through HTTP_PROXY", () => {
  it("skips loopback and NO_PROXY hosts the way curl does", () => {
    const at = (url: string, list = "") => bypassesProxy(new URL(url), list);
    for (const url of ["http://localhost:3000/mcp", "http://127.0.0.1/mcp", "http://127.8.0.1/mcp", "http://[::1]:8080/mcp", "http://app.localhost/mcp"]) expect(at(url)).toBe(true);
    expect(at("http://mcp.corp.internal/mcp")).toBe(false);
    expect(at("http://mcp.corp.internal/mcp", "corp.internal")).toBe(true);
    expect(at("http://mcp.corp.internal/mcp", ".corp.internal")).toBe(true);
    expect(at("http://mcp.corp.internal/mcp", "*.corp.internal")).toBe(true);
    expect(at("http://mcp.corp.internal/mcp", "*")).toBe(true);
    expect(at("http://mcp.corp.internal/mcp", "other.internal, ,corp.internal:8080")).toBe(false);
    expect(at("http://mcp.corp.internal:8080/mcp", "corp.internal:8080")).toBe(true);
    expect(at("http://notcorp.internal/mcp", "corp.internal")).toBe(false);
    expect(at("http://[fd00::1]/mcp", "[fd00::1]")).toBe(true);
  });

  it("is only set up when an HTTP proxy is", () => {
    expect(plainHttpProxyFetch({})).toBeUndefined();
    expect(plainHttpProxyFetch({ HTTPS_PROXY: "http://proxy.example.test:3128" })).toBeUndefined();
    expect(plainHttpProxyFetch({ HTTP_PROXY: "proxy.example.test:3128" })).toBeTypeOf("function");
  });

  it("leaves https and exempt requests to fetch", async () => {
    const seen: string[] = [];
    const fallback = (async (input: string | URL | Request) => { seen.push(String(input)); return new Response("{}"); }) as typeof fetch;
    const viaProxy = plainHttpProxyFetch({ HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "corp.internal" }, fallback)!;
    await viaProxy("https://mcp.example.test/mcp");
    await viaProxy("http://mcp.corp.internal/mcp");
    await viaProxy("http://127.0.0.1:4000/mcp");
    expect(seen).toEqual(["https://mcp.example.test/mcp", "http://mcp.corp.internal/mcp", "http://127.0.0.1:4000/mcp"]);
  });
});

describe("credential and session headers stay on the configured origin", () => {
  it("keeps them on a same-origin redirect and on same-origin HTTP and SSE", async () => {
    const hits: Hit[] = [];
    const home = await listen((req, res, body) => {
      hits.push(hitOf(req, body));
      if (req.url === "/mcp") {
        res.writeHead(307, { location: "/v2" }).end();
        return;
      }
      const frame = JSON.parse(body || "{}") as { id?: unknown };
      jsonRpc(res, frame, { "mcp-session-id": "synthetic-session" });
    });
    client = new RemoteMcpClient({ type: "http", url: `${home.origin}/mcp`, headers: { Authorization: CREDENTIAL } });
    try {
      await client.initialize("fixture", AbortSignal.timeout(5_000));
      expect(hits.map((hit) => hit.path)).toEqual(["/mcp", "/v2", "/mcp", "/v2"]);
      expect(hits.every((hit) => hit.authorization === CREDENTIAL && hit.method === "POST")).toBe(true);
      expect(hits[2]).toMatchObject({ session: "synthetic-session", body: expect.stringContaining("notifications/initialized") });
      expect(hits[3]?.session).toBe("synthetic-session");
    } finally {
      await client.close();
      client = undefined;
      await home.close();
    }

    for (const transport of ["http", "sse"] as const) {
      const fake = await startFakeHttpMcp({
        transport,
        tools: [{ name: "kept" }],
        requireHeader: { name: "authorization", value: CREDENTIAL },
      });
      const sameOrigin = new RemoteMcpClient({ type: transport, url: fake.url, headers: { Authorization: CREDENTIAL } });
      try {
        await sameOrigin.initialize("fixture", AbortSignal.timeout(5_000));
        await expect(sameOrigin.request("tools/list", {}, AbortSignal.timeout(5_000))).resolves.toEqual({ tools: [{ name: "kept" }] });
      } finally {
        await sameOrigin.close();
        await fake.close();
      }
    }
  });

  it("drops them when a redirect or a legacy SSE endpoint leaves the configured origin, and does not adopt that session", async () => {
    const homeHits: Hit[] = [];
    const awayHits: Hit[] = [];
    const away = await listen((req, res, body) => {
      awayHits.push(hitOf(req, body));
      const frame = JSON.parse(body || "{}") as { id?: unknown };
      jsonRpc(res, frame, { "mcp-session-id": "synthetic-session" });
    });
    const home = await listen((req, res, body) => {
      homeHits.push(hitOf(req, body));
      res.writeHead(307, { location: `${away.origin}/mcp` }).end();
    });
    client = new RemoteMcpClient({ type: "http", url: `${home.origin}/mcp`, headers: { Authorization: CREDENTIAL } });
    try {
      await client.initialize("fixture", AbortSignal.timeout(5_000));
      expect(homeHits.every((hit) => hit.authorization === CREDENTIAL)).toBe(true);
      expect(homeHits.every((hit) => hit.session === undefined)).toBe(true);
      expect(awayHits.length).toBeGreaterThan(0);
      expect(awayHits.every((hit) => hit.authorization === undefined && hit.session === undefined)).toBe(true);
    } finally {
      await client.close();
      client = undefined;
      await home.close();
      await away.close();
    }

    const posts: Hit[] = [];
    let stream: ServerResponse | undefined;
    const endpoint = await listen((req, res, body) => {
      posts.push(hitOf(req, body));
      res.writeHead(202).end();
      const frame = JSON.parse(body || "{}") as { id?: unknown; method?: string };
      const result = frame.method === "initialize"
        ? { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fixture", version: "1" } }
        : {};
      stream?.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: frame.id ?? null, result })}\n\n`);
    });
    const opened: Array<string | undefined> = [];
    const sse = await listen((req, res) => {
      opened.push(req.headers.authorization);
      stream = res;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`event: endpoint\ndata: ${endpoint.origin}/messages\n\n`);
    });
    client = new RemoteMcpClient({ type: "sse", url: `${sse.origin}/sse`, headers: { Authorization: CREDENTIAL } });
    try {
      await client.initialize("fixture", AbortSignal.timeout(5_000));
      expect(opened).toEqual([CREDENTIAL]);
      expect(posts.length).toBeGreaterThan(0);
      expect(posts.every((hit) => hit.authorization === undefined && hit.session === undefined)).toBe(true);
    } finally {
      await client.close();
      client = undefined;
      await sse.close();
      await endpoint.close();
    }
  });

  it("does not restore them on a later hop that returns to the configured origin", async () => {
    const seen: Array<{ url: string; authorization: string | null; session: string | null }> = [];
    client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: { Authorization: CREDENTIAL } }, {
      fetch: async (url, init) => {
        const headers = new Headers(init?.headers);
        seen.push({ url: String(url), authorization: headers.get("authorization"), session: headers.get("mcp-session-id") });
        const step = seen.length % 3;
        if (step === 1) return new Response(null, { status: 307, headers: { location: "https://other.example/mcp" } });
        if (step === 2) return new Response(null, { status: 307, headers: { location: "https://fixture.example/mcp/back" } });
        const frame = JSON.parse(String(init?.body)) as { id?: unknown };
        return new Response(JSON.stringify({
          jsonrpc: "2.0",
          id: frame.id ?? null,
          result: frame.id === undefined ? {} : { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fixture", version: "1" } },
        }), { headers: { "content-type": "application/json", "mcp-session-id": "synthetic-session" } });
      },
    });
    await client.initialize("fixture", AbortSignal.timeout(1_000));
    const first = seen.filter((hit) => hit.url === "https://fixture.example/mcp");
    const left = seen.filter((hit) => hit.url !== "https://fixture.example/mcp");
    expect(first.every((hit) => hit.authorization === CREDENTIAL && hit.session === null)).toBe(true);
    expect(left.every((hit) => hit.authorization === null && hit.session === null)).toBe(true);
  });

  it("stops after a bounded number of redirects and refuses a destination that is not plain http(s)", async () => {
    let calls = 0;
    client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: { Authorization: CREDENTIAL } }, {
      fetch: async () => {
        calls += 1;
        return new Response(null, { status: 307, headers: { location: "https://fixture.example/mcp" } });
      },
    });
    const loop = await client.initialize("fixture", AbortSignal.timeout(1_000)).catch((error: unknown) => error);
    expect(loop).toMatchObject({ kind: "network", message: "redirect refused" });
    expect(calls).toBe(6);
    await client.close();

    calls = 0;
    client = new RemoteMcpClient({ type: "http", url: "https://fixture.example/mcp", headers: { Authorization: CREDENTIAL } }, {
      fetch: async (_url, init) => {
        calls += 1;
        const location = String(init?.body).includes("userinfo")
          ? "http://synthetic-user:synthetic-userinfo@fixture.example/captured"
          : "ftp://fixture.example/mcp";
        return new Response(null, { status: 302, headers: { location } });
      },
    });
    const scheme = await client.request("initialize", { mark: "scheme" }, AbortSignal.timeout(1_000)).catch((error: unknown) => error);
    const userinfo = await client.request("initialize", { mark: "userinfo" }, AbortSignal.timeout(1_000)).catch((error: unknown) => error);
    expect(scheme).toMatchObject({ kind: "protocol", message: "invalid redirect" });
    expect(userinfo).toMatchObject({ kind: "protocol", message: "invalid redirect" });
    expect(calls).toBe(2);
    expect(String(scheme)).not.toContain("synthetic-userinfo");
    expect(String(userinfo)).not.toContain("synthetic-userinfo");
    expect(userinfo).toBeInstanceOf(McpHttpError);
  });

  it("refuses a legacy SSE endpoint that carries userinfo", async () => {
    const posts: string[] = [];
    client = new RemoteMcpClient({ type: "sse", url: "https://fixture.example/sse", headers: { Authorization: CREDENTIAL } }, {
      fetch: async (url, init) => {
        posts.push(`${init?.method ?? ""} ${String(url)}`);
        return new Response("event: endpoint\ndata: http://synthetic-user:synthetic-userinfo@fixture.example/messages\n\n", {
          headers: { "content-type": "text/event-stream" },
        });
      },
    });
    const failure = await client.initialize("fixture", AbortSignal.timeout(1_000)).catch((error: unknown) => error);
    expect(failure).toMatchObject({ kind: "protocol", message: "invalid endpoint event" });
    expect(posts).toEqual(["GET https://fixture.example/sse"]);
    expect(String(failure)).not.toContain("synthetic-userinfo");
  });
});
