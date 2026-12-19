import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createComputerSharing } from "./computer-sharing.mjs";

/** One Cloud of the person's own, lent to, whose answer to a disconnect is held (`hold`) until the test lets it go, or fails (`fail`). */
async function fixture(t, { screen = () => false } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "komabot-lending-goodbyes-"));
  const env = { id: "cloud-a", origin: "https://a.fixture.test", name: "A's Cloud", cloud: { id: "c" } };
  const identity = { sessionId: randomUUID(), environmentId: randomUUID() };
  const f = {
    env, status: "connected", activePolls: 0, disconnects: 0, hold: false, fail: false, order: [],
    pollStarted: Promise.withResolvers(), disconnectStarted: Promise.withResolvers(), answer: Promise.withResolvers(),
  };
  f.sharing = createComputerSharing({
    file: path.join(dir, "sharing.json"), environments: () => [env], enabled: async () => false, home: path.join(dir, "home"), screen,
    cloud: () => ({ status: f.status, accountId: "acct-a", origin: env.origin }), myCloud: () => env, ownClouds: () => [env],
    hostControl: async () => ({ renew: async () => {}, release: async () => {} }),
    async fetch(url, { signal }) {
      const route = new URL(url).pathname;
      if (route === "/api/auth/session") return Response.json({ kind: "session", id: identity.sessionId, cloudHome: true, scopes: ["admin"] });
      if (route === "/.well-known/komabot/environment") return Response.json({ environmentId: identity.environmentId, capabilities: { sharedComputers: true } });
      if (route.endsWith("/disconnect")) {
        f.disconnects++;
        if (f.fail || f.hold) {
          f.order.push("disconnect-start");
          f.disconnectStarted.resolve();
        }
        if (f.fail) throw new Error("no answer");
        if (f.hold) {
          await f.answer.promise;
          f.order.push("disconnect-answer");
        }
        return Response.json({ ok: true });
      }
      if (route.endsWith("/poll")) {
        f.activePolls++;
        f.pollStarted.resolve();
        try {
          await new Promise((_resolve, reject) => {
            signal.throwIfAborted();
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          });
        } finally {
          f.activePolls--;
        }
      }
      return Response.json({ ok: true });
    },
  });
  t.after(async () => {
    f.sharing.close();
    f.answer.resolve();
    try {
      await setImmediate();
      assert.equal(f.activePolls, 0, "closing stopped all fixture polls");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  return f;
}

test("signing out: lending's goodbye to each Cloud is waited for, so its answer can't put a session cookie back after the clear", { timeout: 2000 }, async (t) => {
  const f = await fixture(t);
  await f.sharing.saveCloud(f.env, { folders: [], internet: true });
  f.sharing.cloudChanged();
  await f.pollStarted.promise;
  await f.sharing.goodbyesDone();
  f.disconnects = 0; f.hold = true;
  f.status = "signed-out";
  f.sharing.cloudChanged();
  await f.disconnectStarted.promise;
  const done = f.sharing.goodbyesDone().then(() => { f.order.push("drain-resolved"); });
  await setImmediate();
  assert.ok(f.order.every((event) => event === "disconnect-start"), "still waiting for the Cloud's answers");
  f.answer.resolve();
  await done;
  assert.equal(f.order.at(-1), "drain-resolved", "answered: the window's session can go now");
  assert.equal(f.order.filter((event) => event === "disconnect-answer").length, f.disconnects);
});

test("a goodbye that fails doesn't hold the sign-out up", { timeout: 2000 }, async (t) => {
  const f = await fixture(t);
  await f.sharing.saveCloud(f.env, { folders: [], internet: true });
  f.sharing.cloudChanged();
  await f.pollStarted.promise;
  await f.sharing.goodbyesDone();
  f.fail = true;
  f.status = "signed-out";
  f.sharing.cloudChanged();
  await f.disconnectStarted.promise;
  await f.sharing.goodbyesDone();
});

test("a lending pass under way is waited for too, since its end is what stops the asks' long poll", { timeout: 2000 }, async (t) => {
  const screen = Promise.withResolvers();
  const screenEntered = Promise.withResolvers();
  t.after(() => screen.resolve(false));
  let held = false;
  const f = await fixture(t, { screen: () => {
    if (!held) return false;
    screenEntered.resolve();
    return screen.promise;
  } });
  await f.sharing.saveCloud(f.env, { folders: [], internet: true });
  f.sharing.cloudChanged();
  await f.pollStarted.promise;
  await f.sharing.goodbyesDone();
  held = true;
  f.sharing.cloudChanged();
  await screenEntered.promise;
  let finished = false;
  const done = f.sharing.goodbyesDone().then(() => { finished = true; });
  await setImmediate();
  assert.equal(finished, false, "the pass is still reading this computer");
  screen.resolve(false);
  await done;
});

test("a goodbye started by the captured lending pass settles before the drain", { timeout: 2000 }, async (t) => {
  const screen = Promise.withResolvers();
  const screenEntered = Promise.withResolvers();
  t.after(() => screen.resolve(true));
  const f = await fixture(t, { screen: () => {
    screenEntered.resolve();
    return screen.promise;
  } });
  await f.sharing.saveCloud(f.env, { folders: [], internet: true });
  await f.pollStarted.promise;
  f.hold = true;

  const pass = f.sharing.lendProjects([]);
  await screenEntered.promise;
  f.order.push("screen-entered", "drain-entered");
  const done = f.sharing.goodbyesDone().then(() => { f.order.push("drain-resolved"); });
  assert.equal(f.disconnects, 0, "there is no disconnect at drain entry");
  screen.resolve(true);
  await f.disconnectStarted.promise;
  assert.equal(f.disconnects, 1);
  await pass;
  await setImmediate();
  const whileHeld = [...f.order];
  f.answer.resolve();
  await done;
  await f.sharing.goodbyesDone();

  t.diagnostic(f.order.join(" → "));
  assert.deepEqual(whileHeld, ["screen-entered", "drain-entered", "disconnect-start"], "the pass finished but its disconnect is still held");
  assert.deepEqual(f.order, ["screen-entered", "drain-entered", "disconnect-start", "disconnect-answer", "drain-resolved"]);
});
