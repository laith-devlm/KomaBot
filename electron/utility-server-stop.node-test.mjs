import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

import {
  DESKTOP_OWNED_SHUTDOWN_ACK,
  DESKTOP_OWNED_SHUTDOWN_TYPE,
  isDesktopOwnedShutdownAck,
  stopOwnedUtilityServer,
} from "./utility-server-stop.mjs";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((next, fail) => {
    resolve = next;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function startStop(overrides = {}) {
  const exited = deferred();
  const timers = [];
  const order = [];
  let unsubscribe = 0;
  let handler = () => {};
  const stopping = stopOwnedUtilityServer({
    postMessage(message) {
      order.push("post");
      assert.deepEqual(message, { type: DESKTOP_OWNED_SHUTDOWN_TYPE });
    },
    listen(listener) {
      order.push("listen");
      handler = listener;
      return () => {
        unsubscribe += 1;
        order.push("unlisten");
      };
    },
    onAcknowledgement() { order.push("ack"); },
    kill() { order.push("kill"); },
    timeoutMs: 6_500,
    schedule(run, ms) {
      timers.push({ run, ms });
      order.push("timer");
    },
    ...overrides,
    exited: overrides.exited ?? exited.promise,
  });
  return {
    stopping,
    exited,
    timers,
    order,
    ack() { handler({ type: DESKTOP_OWNED_SHUTDOWN_ACK }); },
    other() { handler({ type: "komabot:desktop-mutation-token" }); },
    unsubscribed: () => unsubscribe,
  };
}

test("an acknowledgement is not an exit; the owned child's exit is", async () => {
  const stop = startStop();
  assert.deepEqual(stop.order.slice(0, 2), ["listen", "post"]);
  stop.other();
  stop.ack();
  assert.equal(stop.order.includes("ack"), true);
  assert.equal(stop.order.includes("kill"), false);
  await Promise.resolve();
  assert.equal(stop.timers.length, 1);
  assert.equal(stop.timers[0].ms, 6_500);
  stop.exited.resolve();
  assert.equal(await stop.stopping, true);
  assert.equal(stop.order.includes("kill"), false);
  assert.equal(stop.unsubscribed(), 1);
});

test("exit without an acknowledgement does not force-kill that child", async () => {
  const stop = startStop();
  stop.exited.resolve();
  assert.equal(await stop.stopping, true);
  assert.equal(stop.order.includes("ack"), false);
  assert.equal(stop.order.includes("kill"), false);
});

test("a different child's exit does not finish the wait", async () => {
  const other = deferred();
  const stop = startStop();
  other.resolve();
  await Promise.resolve();
  assert.equal(stop.order.includes("kill"), false);
  assert.equal(stop.timers.length, 1);
  stop.exited.resolve();
  assert.equal(await stop.stopping, true);
});

test("timeout force-kills, then reports that same child's exit", async () => {
  const stop = startStop({
    kill() {
      stop.order.push("kill");
      stop.exited.resolve();
    },
  });
  await Promise.resolve();
  assert.equal(stop.order.includes("kill"), false);
  stop.timers[0].run();
  assert.equal(await stop.stopping, true);
  assert.equal(stop.order.filter((event) => event === "kill").length, 1);
  assert.ok(stop.order.indexOf("post") < stop.order.indexOf("kill"));
});

test("timeout then a child that stays up returns false and does not kill twice", async () => {
  let kills = 0;
  const stop = startStop({
    kill() {
      kills += 1;
      stop.order.push("kill");
    },
  });
  stop.ack();
  stop.timers[0].run();
  await Promise.resolve();
  assert.equal(kills, 1);
  assert.equal(stop.timers.length, 2);
  assert.equal(stop.timers[1].ms, 6_500);
  stop.timers[1].run();
  assert.equal(await stop.stopping, false);
  assert.equal(kills, 1);
});

test("a private message rejected by an already exited child still counts as that exit", async () => {
  const exited = deferred();
  exited.resolve();
  const stop = startStop({
    exited: exited.promise,
    postMessage() { throw new Error("utility process is gone"); },
  });
  assert.equal(await stop.stopping, true);
  assert.equal(stop.order.includes("kill"), false);
});

test("the desktop stop message and its acknowledgement stay paired", () => {
  assert.equal(isDesktopOwnedShutdownAck({ type: DESKTOP_OWNED_SHUTDOWN_ACK }), true);
  assert.equal(isDesktopOwnedShutdownAck({ type: DESKTOP_OWNED_SHUTDOWN_TYPE }), false);
  assert.equal(isDesktopOwnedShutdownAck(null), false);
  const root = new URL("..", import.meta.url);
  const owned = readFileSync(new URL("./server/desktop-owned-shutdown.ts", root), "utf8");
  const entry = readFileSync(new URL("./scripts/desktop-server-entry.mjs", root), "utf8");
  const main = readFileSync(new URL("./electron/main.mjs", root), "utf8");
  assert.match(owned, /komabot:server-shutdown-ack/);
  assert.match(entry, /komabot:server-shutdown/);
  assert.doesNotMatch(entry, /process\.emit\(["']SIGTERM["']\)/);
  const body = main.slice(main.indexOf("async function stopUtilityServer"), main.indexOf("let phoneSecretIdentity"));
  assert.match(body, /stopOwnedUtilityServer\(\{/);
  assert.ok(body.indexOf("postMessage:") < body.indexOf("kill: () => proc.kill()"));
  assert.match(main, /server child did not stop before desktop exit; retaining the data-directory lease/);
  assert.doesNotMatch(readFileSync(new URL("./electron/data-dir-lease.mjs", root), "utf8"), /komabot:server-shutdown/);
});

const HOOK = `
import { EventEmitter } from "node:events";
const bus = new EventEmitter();
globalThis.__entryProbe = {};
Object.defineProperty(process, "parentPort", {
  configurable: true,
  value: {
    on(event, listener) { bus.on(event, listener); },
    postMessage() {},
  },
});
setTimeout(() => {
  bus.emit("message", { data: { type: "komabot:server-shutdown" } });
  globalThis.__entryProbe.releaseImport?.();
}, 20);
`;

test("a shutdown message during server load is delivered once after the server is listening", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "komabot-owned-shutdown-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const serverDir = path.join(dir, "server");
  mkdirSync(serverDir);
  writeFileSync(path.join(serverDir, "desktop-entry.mjs"), readFileSync(new URL("../scripts/desktop-server-entry.mjs", import.meta.url)));
  writeFileSync(path.join(serverDir, "index.js"), `
await new Promise((resolve) => { globalThis.__entryProbe.releaseImport = resolve; });
export function requestDesktopOwnedShutdown() {
  console.log(JSON.stringify({ shutdown: true }));
  process.exit(0);
}
setTimeout(() => {
  console.log(JSON.stringify({ shutdown: false }));
  process.exit(2);
}, 500);
`);
  writeFileSync(path.join(dir, "hook.mjs"), HOOK);
  const env = { ...process.env };
  delete env.KOMABOT_SERVER_COMPILE_CACHE;
  delete env.NODE_OPTIONS;
  const result = spawnSync(process.execPath, ["--import", pathToFileURL(path.join(dir, "hook.mjs")).href, path.join(serverDir, "desktop-entry.mjs")], {
    encoding: "utf8", env, timeout: 15_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), { shutdown: true });
});

test("two shutdown messages and an unrelated message call the bounded shutdown once", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "komabot-owned-shutdown-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const serverDir = path.join(dir, "server");
  mkdirSync(serverDir);
  writeFileSync(path.join(serverDir, "desktop-entry.mjs"), readFileSync(new URL("../scripts/desktop-server-entry.mjs", import.meta.url)));
  writeFileSync(path.join(serverDir, "index.js"), `
let calls = 0;
export function requestDesktopOwnedShutdown() {
  calls += 1;
  console.log(JSON.stringify({ calls }));
}
setTimeout(() => process.exit(0), 80);
`);
  writeFileSync(path.join(dir, "hook.mjs"), `
import { EventEmitter } from "node:events";
const bus = new EventEmitter();
Object.defineProperty(process, "parentPort", {
  configurable: true,
  value: {
    on(event, listener) { bus.on(event, listener); },
    postMessage() {},
  },
});
setTimeout(() => {
  bus.emit("message", { data: { type: "komabot:server-shutdown" } });
  bus.emit("message", { data: { type: "komabot:server-shutdown" } });
  bus.emit("message", { data: { type: "komabot:desktop-mutation-token" } });
}, 20);
`);
  const env = { ...process.env };
  delete env.KOMABOT_SERVER_COMPILE_CACHE;
  delete env.NODE_OPTIONS;
  const result = spawnSync(process.execPath, ["--import", pathToFileURL(path.join(dir, "hook.mjs")).href, path.join(serverDir, "desktop-entry.mjs")], {
    encoding: "utf8", env, timeout: 15_000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), { calls: 1 });
});

test("without a desktop parent the entry still starts the server", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "komabot-owned-shutdown-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const serverDir = path.join(dir, "server");
  mkdirSync(serverDir);
  writeFileSync(path.join(serverDir, "desktop-entry.mjs"), readFileSync(new URL("../scripts/desktop-server-entry.mjs", import.meta.url)));
  writeFileSync(path.join(serverDir, "index.js"), `console.log(JSON.stringify({ started: true }));\n`);
  const env = { ...process.env };
  delete env.KOMABOT_SERVER_COMPILE_CACHE;
  delete env.NODE_OPTIONS;
  const result = spawnSync(process.execPath, [path.join(serverDir, "desktop-entry.mjs")], { encoding: "utf8", env, timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), { started: true });
});
