import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir, uptime as osUptime } from "node:os";
import path from "node:path";
import test from "node:test";
import { runNode } from "../scripts/testing/run-electron-fixture-node.mjs";

import {
  acquireDataDirLease,
  acquireDataDirLeaseForProcess,
  clearRecordsFromEarlierRunOfThisContainer,
  clearRecordsFromOtherMachines,
} from "./data-dir-lease.mjs";
import { createLeaseDirs, exitedPid, LEASE_NAME, plantOwner, recordWrittenByThisProcess } from "./testing/data-dir-lease-fixtures.mjs";

const MODULE_URL = new URL("./data-dir-lease.mjs", import.meta.url).href;
const { temporaryDirectory, cleanup, roots } = createLeaseDirs();

function delegationEntry(lease) {
  const entries = Object.entries(lease.utilityServerLeaseEnvironment());
  assert.equal(entries.length, 1);
  assert.match(entries[0][0], /INTERNAL.*LEASE/);
  assert.match(entries[0][1], /^v1:[1-9][0-9]*:[0-9a-f-]{36}$/);
  return entries[0];
}

test.afterEach(cleanup);

test("an Electron parent delegates one child claim without releasing its own lease", async () => {
  const { dataDir } = temporaryDirectory();
  const parent = acquireDataDirLease(dataDir);
  const [environmentName, capability] = delegationEntry(parent);
  try {
    const result = await runNode(`
      const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
      const privateValue = process.env[${JSON.stringify(environmentName)}];
      const lease = acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
      process.stdout.write(JSON.stringify({
        delegated: lease.delegated,
        ownerPid: lease.ownerPid,
        consumed: process.env[${JSON.stringify(environmentName)}] === undefined,
        retainedByValue: Object.values(process.env).includes(privateValue),
        released: lease.release(),
      }));
    `, parent.utilityServerLeaseEnvironment());
    assert.deepEqual(
      { code: result.code, signal: result.signal, stderr: result.stderr },
      { code: 0, signal: null, stderr: "" },
    );
    const output = JSON.parse(result.stdout);
    assert.equal(output.delegated, true);
    assert.notEqual(output.ownerPid, parent.ownerPid);
    assert.equal(output.consumed, true);
    assert.equal(output.retainedByValue, false);
    assert.equal(output.released, true);
    assert.equal(result.stdout.includes(capability), false);
    assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
  } finally {
    parent.release();
  }
});

test("an invalid child capability fails closed without acquisition or secret logging", async () => {
  const parentDirectory = temporaryDirectory("parent");
  const otherDirectory = temporaryDirectory("other");
  const parent = acquireDataDirLease(parentDirectory.dataDir);
  const [environmentName, capability] = delegationEntry(parent);
  const replacement = capability.endsWith("0") ? "1" : "0";
  const invalidCapability = `${capability.slice(0, -1)}${replacement}`;
  try {
    const result = await runNode(`
      const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
      try {
        acquireDataDirLeaseForProcess(${JSON.stringify(otherDirectory.dataDir)});
        process.stdout.write(JSON.stringify({ acquired: true }));
      } catch (error) {
        process.stdout.write(JSON.stringify({
          error: String(error?.message ?? error),
          consumed: process.env[${JSON.stringify(environmentName)}] === undefined,
        }));
      }
    `, { [environmentName]: invalidCapability });
    assert.equal(result.code, 0);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout), {
      error: "The KomaBot desktop lease delegation is invalid; refusing to start to protect its state.",
      consumed: true,
    });
    assert.equal(result.stdout.includes(invalidCapability), false);
    assert.equal(result.stderr.includes(invalidCapability), false);
    assert.equal(readFileSync(path.join(parentDirectory.dataDir, LEASE_NAME), "utf8").includes(capability), false);
    const standalone = acquireDataDirLease(otherDirectory.dataDir);
    assert.equal(standalone.release(), true);
  } finally {
    parent.release();
  }
});

test("a standalone contender cannot enter the same directory as the Electron parent", async () => {
  const { dataDir } = temporaryDirectory();
  const parent = acquireDataDirLease(dataDir);
  try {
    const result = await runNode(`
      const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
      try {
        acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)}, {});
        process.stdout.write(JSON.stringify({ acquired: true }));
      } catch (error) {
        process.stdout.write(JSON.stringify({ error: String(error?.message ?? error) }));
      }
    `);
    assert.equal(result.stderr, "");
    assert.match(JSON.parse(result.stdout).error, /already using this data directory/i);
  } finally {
    parent.release();
  }
});

test("fallback children serialize and recover a predecessor that exited without release", async () => {
  const { dataDir } = temporaryDirectory();
  const parent = acquireDataDirLease(dataDir);
  const childEnvironment = parent.utilityServerLeaseEnvironment();
  const [environmentName] = delegationEntry(parent);
  const holder = spawn(process.execPath, ["--input-type=module", "--eval", `
    const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
    acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
    process.stdout.write("ready\\n");
    setInterval(() => {}, 1_000);
  `], { env: { ...process.env, ...childEnvironment }, stdio: ["ignore", "pipe", "pipe"] });
  holder.stdout.setEncoding("utf8");
  try {
    await new Promise((resolve, reject) => {
      holder.once("error", reject);
      holder.stdout.once("data", (chunk) => chunk.includes("ready") ? resolve() : reject(new Error(String(chunk))));
    });
    assert.throws(
      () => parent.release(),
      /previous server process .* still shutting down/i,
    );

    const blocked = await runNode(`
      const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
      try {
        acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
        process.stdout.write(JSON.stringify({ acquired: true }));
      } catch (error) {
        process.stdout.write(JSON.stringify({ error: String(error?.message ?? error) }));
      }
    `, childEnvironment);
    assert.match(JSON.parse(blocked.stdout).error, /already using this data directory/i);

    holder.kill("SIGKILL");
    await new Promise((resolve) => holder.once("close", resolve));

    const replacement = await runNode(`
      const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
      const lease = acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
      process.stdout.write(JSON.stringify({
        delegated: lease.delegated,
        consumed: process.env[${JSON.stringify(environmentName)}] === undefined,
        released: lease.release(),
      }));
    `, childEnvironment);
    assert.deepEqual(JSON.parse(replacement.stdout), { delegated: true, consumed: true, released: true });
    assert.equal(replacement.stderr, "");
  } finally {
    if (holder.exitCode === null && holder.signalCode === null) holder.kill("SIGKILL");
    parent.release();
  }
});

test("a new parent refuses to pass an orphaned live delegated child", async () => {
  const { dataDir } = temporaryDirectory();
  const parent = acquireDataDirLease(dataDir);
  const child = spawn(process.execPath, ["--input-type=module", "--eval", `
    const { acquireDataDirLeaseForProcess } = await import(${JSON.stringify(MODULE_URL)});
    acquireDataDirLeaseForProcess(${JSON.stringify(dataDir)});
    process.stdout.write("ready\\n");
    setInterval(() => {}, 1_000);
  `], { env: { ...process.env, ...parent.utilityServerLeaseEnvironment() }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.setEncoding("utf8");
  try {
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.stdout.once("data", (chunk) => chunk.includes("ready") ? resolve() : reject(new Error(String(chunk))));
    });
    // Hard parent death: the primary record is complete but its pid is dead, while the child stays live.
    const primaryPath = path.join(dataDir, LEASE_NAME);
    const stored = JSON.parse(readFileSync(primaryPath, "utf8"));
    stored.pid = await exitedPid();
    rmSync(primaryPath);
    writeFileSync(primaryPath, `${JSON.stringify(stored)}\n`, { mode: 0o600 });

    assert.throws(
      () => acquireDataDirLease(dataDir),
      /previous server process .* still shutting down/i,
    );
  } finally {
    child.kill("SIGKILL");
    await new Promise((resolve) => child.once("close", resolve));
    const recovered = acquireDataDirLease(dataDir);
    recovered.release();
  }
});

test("a crashed stale-lease reaper can be succeeded without concurrent ownership", async () => {
  const { dataDir } = temporaryDirectory();
  const deadOwnerPid = await exitedPid();
  const deadReaperPid = await exitedPid();
  const ownerToken = randomUUID();
  const reaperToken = randomUUID();
  const leasePath = path.join(dataDir, LEASE_NAME);
  const owner = {
    version: 1,
    pid: deadOwnerPid,
    host: hostname(),
    token: ownerToken,
    createdAt: Date.now() - 2_000,
  };
  const reaper = {
    version: 1,
    pid: deadReaperPid,
    host: hostname(),
    token: reaperToken,
    createdAt: Date.now() - 1_000,
    targetToken: ownerToken,
  };
  writeFileSync(leasePath, `${JSON.stringify(owner)}\n`, { mode: 0o600 });
  writeFileSync(`${leasePath}.reap-${ownerToken}`, `${JSON.stringify(reaper)}\n`, { mode: 0o600 });

  const lease = acquireDataDirLease(dataDir);
  try {
    assert.equal(lease.ownerPid, process.pid);
    const successor = createHash("sha256").update(reaperToken).digest("hex").slice(0, 32);
    const record = JSON.parse(readFileSync(`${leasePath}.reap-${ownerToken}-${successor}`, "utf8"));
    assert.equal(record.targetToken, ownerToken);
    assert.equal(record.pid, process.pid);
  } finally {
    lease.release();
  }
});

test("a foreign-host owner fails closed and identifies the preserved lease record", async () => {
  const { dataDir } = temporaryDirectory();
  const leasePath = path.join(dataDir, LEASE_NAME);
  const owner = {
    version: 1,
    pid: await exitedPid(),
    host: hostname() === "other-host.example" ? "another-host.example" : "other-host.example",
    token: randomUUID(),
    createdAt: Date.now(),
  };
  writeFileSync(leasePath, `${JSON.stringify(owner)}\n`, { mode: 0o600 });

  assert.throws(
    () => acquireDataDirLease(dataDir),
    (error) => {
      assert.match(error.message, /owned by a process on another machine/i);
      assert.ok(error.message.includes(JSON.stringify(leasePath)));
      return true;
    },
  );
  assert.deepEqual(JSON.parse(readFileSync(leasePath, "utf8")), owner);
});

test("a foreign-host delegated child fails closed and identifies its preserved lease record", () => {
  const { dataDir } = temporaryDirectory();
  const childLeasePath = path.join(dataDir, ".komabot-server-child", LEASE_NAME);
  const child = {
    version: 1,
    pid: process.pid,
    host: hostname() === "other-host.example" ? "another-host.example" : "other-host.example",
    token: randomUUID(),
    createdAt: Date.now(),
  };
  mkdirSync(path.dirname(childLeasePath), { recursive: true });
  writeFileSync(childLeasePath, `${JSON.stringify(child)}\n`, { mode: 0o600 });

  assert.throws(
    () => acquireDataDirLease(dataDir),
    (error) => {
      assert.match(error.message, /delegated server on another machine/i);
      assert.ok(error.message.includes(JSON.stringify(childLeasePath)));
      return true;
    },
  );
  assert.deepEqual(JSON.parse(readFileSync(childLeasePath, "utf8")), child);
  assert.throws(() => readFileSync(path.join(dataDir, LEASE_NAME), "utf8"), /ENOENT/);
});

test("a foreign-host reaper fails closed and identifies its preserved recovery record", async () => {
  const { dataDir } = temporaryDirectory();
  const leasePath = path.join(dataDir, LEASE_NAME);
  const ownerToken = randomUUID();
  const owner = {
    version: 1,
    pid: await exitedPid(),
    host: hostname(),
    token: ownerToken,
    createdAt: Date.now() - 2_000,
  };
  const reaperPath = `${leasePath}.reap-${ownerToken}`;
  const reaper = {
    version: 1,
    pid: process.pid,
    host: hostname() === "other-host.example" ? "another-host.example" : "other-host.example",
    token: randomUUID(),
    createdAt: Date.now() - 1_000,
    targetToken: ownerToken,
  };
  writeFileSync(leasePath, `${JSON.stringify(owner)}\n`, { mode: 0o600 });
  writeFileSync(reaperPath, `${JSON.stringify(reaper)}\n`, { mode: 0o600 });

  assert.throws(
    () => acquireDataDirLease(dataDir),
    (error) => {
      assert.match(error.message, /recovered on another machine/i);
      assert.ok(error.message.includes(JSON.stringify(reaperPath)));
      return true;
    },
  );
  assert.deepEqual(JSON.parse(readFileSync(leasePath, "utf8")), owner);
  assert.deepEqual(JSON.parse(readFileSync(reaperPath, "utf8")), reaper);
});

test("a missing KomaBot data directory is created and unrelated data stays untouched", () => {
  const root = mkdtempSync(path.join(tmpdir(), "komabot-electron-data-"));
  roots.push(root);
  const unrelated = path.join(root, ".unrelated-app-data");
  const dataDir = path.join(root, ".komabot");
  mkdirSync(unrelated);
  writeFileSync(path.join(unrelated, "keep-me.txt"), "kept");

  const lease = acquireDataDirLease(dataDir);
  try {
    assert.equal(readFileSync(path.join(unrelated, "keep-me.txt"), "utf8"), "kept");
    assert.equal(existsSync(path.join(unrelated, LEASE_NAME)), false);
    assert.equal(existsSync(path.join(dataDir, "keep-me.txt")), false);
    assert.equal(existsSync(path.join(dataDir, LEASE_NAME)), true);
  } finally {
    lease.release();
  }
});

test("an existing KomaBot data directory keeps its files beside unrelated data", () => {
  const root = mkdtempSync(path.join(tmpdir(), "komabot-electron-data-"));
  roots.push(root);
  const unrelated = path.join(root, ".unrelated-app-data");
  const dataDir = path.join(root, ".komabot");
  mkdirSync(unrelated);
  mkdirSync(dataDir);
  writeFileSync(path.join(unrelated, "keep-me.txt"), "unrelated");
  writeFileSync(path.join(dataDir, "keep-me.txt"), "current");

  const lease = acquireDataDirLease(dataDir);
  try {
    assert.equal(readFileSync(path.join(dataDir, "keep-me.txt"), "utf8"), "current");
    assert.equal(readFileSync(path.join(unrelated, "keep-me.txt"), "utf8"), "unrelated");
    assert.equal(existsSync(path.join(unrelated, LEASE_NAME)), false);
  } finally {
    lease.release();
  }
});

test("a named profile is leased without touching unrelated data or creating the default profile", () => {
  const root = mkdtempSync(path.join(tmpdir(), "komabot-electron-data-"));
  roots.push(root);
  const unrelated = path.join(root, ".unrelated-app-data");
  const named = path.join(root, "named-profile");
  mkdirSync(unrelated);
  mkdirSync(named);
  writeFileSync(path.join(unrelated, "keep-me.txt"), "kept");
  writeFileSync(path.join(named, "keep-me.txt"), "profile");

  const lease = acquireDataDirLease(named);
  try {
    assert.equal(readFileSync(path.join(named, "keep-me.txt"), "utf8"), "profile");
    assert.equal(readFileSync(path.join(unrelated, "keep-me.txt"), "utf8"), "kept");
    assert.equal(existsSync(path.join(unrelated, LEASE_NAME)), false);
    assert.equal(existsSync(path.join(named, LEASE_NAME)), true);
    assert.equal(existsSync(path.join(root, ".komabot")), false);
  } finally {
    lease.release();
  }
});

test("process entry API remains compatible with a standalone server", () => {
  const { dataDir } = temporaryDirectory();
  const environment = {};
  const lease = acquireDataDirLeaseForProcess(dataDir, environment);
  assert.equal(lease.delegated, false);
  assert.equal(lease.ownerPid, process.pid);
  assert.equal(lease.release(), true);
});

test("a lease left behind by an earlier boot is retired even though its pid is live", (t) => {
  const { dataDir } = temporaryDirectory();
  if (recordWrittenByThisProcess(dataDir).boot === null) return t.skip("no boot identity on this platform");
  // Our own live pid reproduces a pid reused by a root daemon after a reboot: kill(0) answers EPERM and the owner looks alive.
  plantOwner(dataDir, { boot: randomUUID(), pid: process.pid, token: randomUUID() });

  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.ownerPid, process.pid);
  assert.equal(lease.release(), true);
});

test("a live owner from the current boot still blocks a second instance", () => {
  const { dataDir } = temporaryDirectory();
  plantOwner(dataDir, { pid: process.pid, token: randomUUID() });

  assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
});

test("a Linux record names its pid namespace and when its process started; elsewhere both are null", () => {
  const { dataDir } = temporaryDirectory();
  const record = recordWrittenByThisProcess(dataDir);
  if (process.platform !== "linux") {
    assert.deepEqual({ ns: record.ns, start: record.start }, { ns: null, start: null });
    return;
  }
  assert.equal(record.ns, /^pid:\[(\d+)\]$/.exec(readlinkSync("/proc/self/ns/pid"))[1]);
  const stat = readFileSync("/proc/self/stat", "utf8");
  assert.equal(record.start, Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]));
});

// Two containers on one host: the same boot, another pid namespace, and pids that start again from 1.
const anotherPidNamespace = (current) => String(BigInt(current.ns) + 1n);

test("a lease another container on this host left is never judged by this container's pids", (t) => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  if (current.ns === null || current.boot === null) return t.skip("no pid namespace or boot identity on this platform");
  // The new container's server got the pid the dead one recorded, here our own live pid.
  const leasePath = plantOwner(dataDir, { ns: anotherPidNamespace(current), pid: process.pid, token: randomUUID() });
  const planted = readFileSync(leasePath, "utf8");

  assert.throws(() => acquireDataDirLease(dataDir), /already owned by a process on another machine/i);
  assert.equal(readFileSync(leasePath, "utf8"), planted);
  assert.deepEqual(clearRecordsFromOtherMachines(dataDir), [{ path: leasePath, host: current.host, pid: process.pid }]);
  const lease = acquireDataDirLease(dataDir);
  assert.equal(JSON.parse(readFileSync(leasePath, "utf8")).ns, current.ns);
  assert.equal(lease.release(), true);
});

// A container Docker restarts after its server was killed outright (out of memory, kill -9) keeps its hostname, and gets a
// new pid namespace: its launcher clears what the earlier run left, and only that.
test("a container's launcher clears the lease its own earlier run left, never another container's", (t) => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  if (current.ns === null || current.boot === null) return t.skip("no pid namespace or boot identity on this platform");
  const leasePath = path.join(dataDir, LEASE_NAME);
  const plant = (overrides) => writeFileSync(leasePath, `${JSON.stringify({ ...current, ...overrides })}\n`, { mode: 0o600 });
  plant({ host: `${current.host}-another-container`, ns: anotherPidNamespace(current), pid: process.pid, token: randomUUID() });
  assert.deepEqual(clearRecordsFromEarlierRunOfThisContainer(dataDir), []);
  assert.throws(() => acquireDataDirLease(dataDir), /already owned by a process on another machine/i);

  plant({ ns: anotherPidNamespace(current), pid: process.pid, token: randomUUID() });
  assert.throws(() => acquireDataDirLease(dataDir), /already owned by a process on another machine/i);
  assert.deepEqual(clearRecordsFromEarlierRunOfThisContainer(dataDir), [{ path: leasePath, host: current.host, pid: process.pid }]);
  const lease = acquireDataDirLease(dataDir);
  try {
    // This run's own lease is live, and stays.
    assert.deepEqual(clearRecordsFromEarlierRunOfThisContainer(dataDir), []);
    assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
  } finally {
    lease.release();
  }
});

test("a pid this container reused for another process is not the lease's owner", (t) => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  if (current.ns === null || current.start === null) return t.skip("no process start time on this platform");
  plantOwner(dataDir, { pid: process.pid, start: current.start + 1, token: randomUUID() });

  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.ownerPid, process.pid);
  assert.equal(lease.release(), true);
});

test("a lease this host left before a reboot is recovered whatever pid namespace wrote it", (t) => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  if (current.ns === null || current.boot === null) return t.skip("no pid namespace or boot identity on this platform");
  plantOwner(dataDir, { boot: randomUUID(), ns: anotherPidNamespace(current), pid: process.pid, token: randomUUID() });

  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.ownerPid, process.pid);
  assert.equal(lease.release(), true);
});

test("a reaper from an earlier boot is succeeded even when its pid is live", (t) => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  if (current.boot === null) return t.skip("no boot identity on this platform");
  const stale = { ...current, boot: randomUUID() };
  const leasePath = path.join(dataDir, LEASE_NAME);
  const reaper = { ...stale, token: randomUUID(), targetToken: stale.token };
  writeFileSync(leasePath, JSON.stringify(stale));
  writeFileSync(`${leasePath}.reap-${stale.token}`, JSON.stringify(reaper));

  const lease = acquireDataDirLease(dataDir);
  const successor = createHash("sha256").update(reaper.token).digest("hex").slice(0, 32);
  const record = JSON.parse(readFileSync(`${leasePath}.reap-${stale.token}-${successor}`, "utf8"));
  assert.equal(record.boot, current.boot);
  assert.equal(record.pid, process.pid);
  assert.equal(lease.release(), true);
});

test("a delegated child from an earlier boot cannot block a new parent", (t) => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  if (current.boot === null) return t.skip("no boot identity on this platform");
  const childPath = path.join(dataDir, ".komabot-server-child", LEASE_NAME);
  mkdirSync(path.dirname(childPath));
  writeFileSync(childPath, JSON.stringify({ ...current, boot: randomUUID() }));

  const parent = acquireDataDirLease(dataDir);
  const child = acquireDataDirLeaseForProcess(dataDir, { ...parent.utilityServerLeaseEnvironment() });
  assert.equal(child.delegated, true);
  assert.equal(child.release(), true);
  assert.equal(parent.release(), true);
});

// macOS renames the host when it joins another network.
const renamedHost = (current) => (current.host === "Ryans-MacBook-Pro.local" ? "Ryans-MBP.lan" : "Ryans-MacBook-Pro.local");

test("a lease this computer left under its old hostname is recovered", async (t) => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  if (current.boot === null) return t.skip("no boot identity on this platform");
  plantOwner(dataDir, { host: renamedHost(current), pid: await exitedPid(), token: randomUUID() });

  const lease = acquireDataDirLease(dataDir);
  assert.equal(JSON.parse(readFileSync(path.join(dataDir, LEASE_NAME), "utf8")).host, hostname());
  assert.equal(lease.release(), true);
});

test("a delegated child this computer left under its old hostname cannot block a new parent", async (t) => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  if (current.boot === null) return t.skip("no boot identity on this platform");
  const childPath = path.join(dataDir, ".komabot-server-child", LEASE_NAME);
  mkdirSync(path.dirname(childPath));
  writeFileSync(childPath, JSON.stringify({ ...current, host: renamedHost(current), pid: await exitedPid(), token: randomUUID() }));

  const parent = acquireDataDirLease(dataDir);
  const child = acquireDataDirLeaseForProcess(dataDir, { ...parent.utilityServerLeaseEnvironment() });
  assert.equal(child.delegated, true);
  assert.equal(child.release(), true);
  assert.equal(parent.release(), true);
});

test("a lease under another name from another boot still fails closed, and says how to recover", async () => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  const foreign = { host: renamedHost(current), boot: randomUUID(), pid: await exitedPid(), token: randomUUID() };
  const leasePath = plantOwner(dataDir, foreign);
  const planted = JSON.parse(readFileSync(leasePath, "utf8"));
  assert.throws(() => acquireDataDirLease(dataDir), (error) => {
    assert.match(error.message, /already owned by a process on another machine/i);
    assert.ok(error.message.includes(`delete ${JSON.stringify(leasePath)} and start again`));
    return true;
  });
  assert.deepEqual(JSON.parse(readFileSync(leasePath, "utf8")), planted);
  rmSync(leasePath);

  const childPath = path.join(dataDir, ".komabot-server-child", LEASE_NAME);
  mkdirSync(path.dirname(childPath));
  writeFileSync(childPath, JSON.stringify({ ...current, ...foreign }));
  assert.throws(() => acquireDataDirLease(dataDir), (error) => {
    assert.match(error.message, /delegated server on another machine/i);
    assert.ok(error.message.includes(`delete ${JSON.stringify(childPath)} and start again`));
    return true;
  });
});

test("a lease recorded above the machine's current uptime is retired", () => {
  const { dataDir } = temporaryDirectory();
  // Windows has no boot session id; a since-boot clock cannot run backwards within one boot.
  plantOwner(dataDir, {
    boot: null,
    uptime: Math.floor(osUptime() * 1000) + 3_600_000,
    pid: process.pid,
    token: randomUUID(),
  });

  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.ownerPid, process.pid);
  assert.equal(lease.release(), true);
});

test("the contention error names the lease record so a stuck owner is recoverable", () => {
  const { dataDir } = temporaryDirectory();
  const leasePath = plantOwner(dataDir, { pid: process.pid, token: randomUUID() });

  assert.throws(
    () => acquireDataDirLease(dataDir),
    (error) => {
      assert.ok(error.message.includes(JSON.stringify(leasePath)), error.message);
      return true;
    },
  );
});

test("a stale lease whose pid was recycled by a root-owned daemon no longer blocks startup", (t) => {
  const { dataDir } = temporaryDirectory();
  if (recordWrittenByThisProcess(dataDir).boot === null) return t.skip("no boot identity on this platform");
  // Root/container runners may signal PID 1; run only where this reproduces the EPERM failure.
  try {
    process.kill(1, 0);
    return t.skip("this runner can signal PID 1");
  } catch (error) {
    assert.equal(error.code, "EPERM");
  }
  plantOwner(dataDir, { boot: randomUUID(), pid: 1, token: randomUUID() });

  const lease = acquireDataDirLease(dataDir);
  assert.equal(lease.ownerPid, process.pid);
  assert.equal(lease.release(), true);
});

test("boot identity does not weaken exclusion: only one of many live racers wins", async () => {
  const { dataDir } = temporaryDirectory();
  const readyBudgetMs = 20_000;
  const attemptBudgetMs = 15_000;
  const releaseBudgetMs = 10_000;
  const exitBudgetMs = 10_000;
  const cleanupBudgetMs = 5_000;
  const racers = [];
  const source = (index) => `
    const { createInterface } = await import("node:readline");
    const { acquireDataDirLease } = await import(${JSON.stringify(MODULE_URL)});
    const input = createInterface({ input: process.stdin });
    let lease;
    input.on("line", (line) => {
      const { stage } = JSON.parse(line);
      if (stage === "start") {
        try {
          lease = acquireDataDirLease(${JSON.stringify(dataDir)});
          process.stdout.write(JSON.stringify({ index: ${index}, stage: "attempted", acquired: true }) + "\\n");
        } catch (error) {
          process.stdout.write(JSON.stringify({
            index: ${index},
            stage: "attempted",
            acquired: false,
            error: String(error?.message ?? error),
          }) + "\\n");
        }
      } else if (stage === "release") {
        try {
          process.stdout.write(JSON.stringify({
            index: ${index},
            stage: "released",
            released: lease?.release() ?? false,
          }) + "\\n");
          lease = undefined;
        } catch (error) {
          process.stdout.write(JSON.stringify({
            index: ${index},
            stage: "released",
            released: false,
            error: String(error?.message ?? error),
          }) + "\\n");
        }
      }
    });
    process.stdout.write(JSON.stringify({ index: ${index}, stage: "ready" }) + "\\n");
  `;
  const diagnostics = (racer) => {
    const exit = racer.exit ?? { code: racer.child.exitCode, signal: racer.child.signalCode };
    return `racer ${racer.index}: exit=${JSON.stringify(exit)}, spawnError=${racer.spawnError ?? "none"}, protocolError=${racer.protocolError ?? "none"}, stdout=${JSON.stringify(racer.stdout)}, stderr=${JSON.stringify(racer.stderr)}`;
  };
  const failWaiters = (racer, error) => {
    for (const waiter of racer.waiters.values()) waiter.reject(error);
    racer.waiters.clear();
  };
  const waitForStage = (racer, stage, budgetMs) => {
    if (racer.messages.has(stage)) return Promise.resolve(racer.messages.get(stage));
    if (racer.protocolError) return Promise.reject(new Error(`${racer.protocolError}; ${diagnostics(racer)}`));
    if (racer.exit) return Promise.reject(new Error(`exited before ${stage}; ${diagnostics(racer)}`));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        racer.waiters.delete(stage);
        reject(new Error(`timed out waiting ${budgetMs}ms for ${stage}; ${diagnostics(racer)}`));
      }, budgetMs);
      racer.waiters.set(stage, {
        resolve: (message) => {
          clearTimeout(timer);
          resolve(message);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(new Error(`${error.message}; ${diagnostics(racer)}`));
        },
      });
    });
  };
  const send = (racer, stage) => new Promise((resolve, reject) => {
    racer.child.stdin.write(`${JSON.stringify({ stage })}\n`, (error) => {
      if (error) reject(new Error(`failed to send ${stage}; ${diagnostics(racer)}; ${error}`));
      else resolve();
    });
  });
  const waitForExit = (racer, budgetMs) => {
    if (racer.exit) return Promise.resolve(racer.exit);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`timed out waiting ${budgetMs}ms for exit; ${diagnostics(racer)}`)),
        budgetMs,
      );
      racer.exitPromise.then((exit) => {
        clearTimeout(timer);
        resolve(exit);
      });
    });
  };

  let failure;
  try {
    for (let index = 0; index < 8; index += 1) {
      const child = spawn(process.execPath, ["--input-type=module", "--eval", source(index)], {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      const racer = {
        index,
        child,
        messages: new Map(),
        receivedStages: new Set(),
        waiters: new Map(),
        stdout: "",
        stderr: "",
        pendingOutput: "",
        exit: null,
        spawnError: null,
        protocolError: null,
      };
      racer.exitPromise = new Promise((resolve) => {
        child.once("close", (code, signal) => {
          racer.exit = { code, signal };
          failWaiters(racer, new Error("child exited"));
          resolve(racer.exit);
        });
      });
      child.once("error", (error) => {
        racer.spawnError = String(error?.stack ?? error);
        failWaiters(racer, new Error("child process error"));
      });
      child.stdin.on("error", (error) => {
        racer.protocolError = String(error?.message ?? error);
        failWaiters(racer, new Error("worker input failed"));
      });
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        racer.stdout += chunk;
        racer.pendingOutput += chunk;
        let newline;
        while ((newline = racer.pendingOutput.indexOf("\n")) !== -1) {
          const line = racer.pendingOutput.slice(0, newline);
          racer.pendingOutput = racer.pendingOutput.slice(newline + 1);
          try {
            const message = JSON.parse(line);
            if (message.index !== racer.index || typeof message.stage !== "string" || racer.receivedStages.has(message.stage)) {
              throw new Error(`invalid or duplicate worker message ${JSON.stringify(message)}`);
            }
            racer.receivedStages.add(message.stage);
            const waiter = racer.waiters.get(message.stage);
            if (waiter) {
              racer.waiters.delete(message.stage);
              waiter.resolve(message);
            } else {
              racer.messages.set(message.stage, message);
            }
          } catch (error) {
            racer.protocolError = String(error?.message ?? error);
            failWaiters(racer, new Error("invalid worker output"));
          }
        }
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk) => (racer.stderr += chunk));
      racers.push(racer);
    }

    await Promise.all(racers.map((racer) => waitForStage(racer, "ready", readyBudgetMs)));
    await Promise.all(racers.map((racer) => send(racer, "start")));
    const attempts = await Promise.all(racers.map((racer) => waitForStage(racer, "attempted", attemptBudgetMs)));

    const winners = attempts.filter((result) => result.acquired);
    assert.equal(winners.length, 1, JSON.stringify({ attempts, racers: racers.map(diagnostics) }, null, 2));
    for (const loser of attempts.filter((result) => !result.acquired)) {
      assert.match(loser.error, /already using this data directory|being recovered/i, diagnostics(racers[loser.index]));
    }

    await Promise.all(racers.map((racer) => send(racer, "release")));
    racers.forEach((racer) => racer.child.stdin.end());
    const releases = await Promise.all(racers.map((racer) => waitForStage(racer, "released", releaseBudgetMs)));
    const releaseDiagnostics = JSON.stringify({ releases, racers: racers.map(diagnostics) }, null, 2);
    assert.deepEqual(releases.filter((result) => result.released).map((result) => result.index), [winners[0].index], releaseDiagnostics);
    assert.equal(releases.filter((result) => !result.released).length, 7, releaseDiagnostics);
    assert.equal(releases.filter((result) => result.error).length, 0, releaseDiagnostics);

    await Promise.all(racers.map((racer) => waitForExit(racer, exitBudgetMs)));
    for (const racer of racers) {
      assert.deepEqual(racer.exit, { code: 0, signal: null }, diagnostics(racer));
      assert.equal(racer.protocolError, null, diagnostics(racer));
      assert.equal(racer.stderr, "", diagnostics(racer));
    }

    const after = acquireDataDirLease(dataDir);
    assert.equal(after.release(), true);
  } catch (error) {
    failure = error;
  }

  const cleanupDiagnostics = [];
  for (const racer of racers) if (!racer.exit) racer.child.kill();
  await Promise.all(racers.map(async (racer) => {
    try {
      await waitForExit(racer, cleanupBudgetMs);
    } catch (error) {
      cleanupDiagnostics.push(error.message);
    }
  }));
  if (failure && cleanupDiagnostics.length) {
    throw new Error(`${failure.stack ?? failure}\nCleanup failures:\n${cleanupDiagnostics.join("\n")}`, { cause: failure });
  }
  if (failure) throw failure;
  assert.deepEqual(cleanupDiagnostics, [], cleanupDiagnostics.join("\n"));
});

test("a live but unrelated Windows pid reused within the same boot is treated as stale", async (t) => {
  // With or without wmic: Windows 11 no longer installs it, and the check must still tell a reused pid apart.
  if (process.platform !== "win32") return t.skip("Windows-only: process-identity check");
  const { dataDir } = temporaryDirectory();
  const sibling = spawn(process.execPath, ["--eval", "setInterval(()=>{}, 1_000);"], { stdio: "ignore" });
  const siblingPid = sibling.pid;
  assert.ok(siblingPid);
  t.after(() => sibling.kill());
  // Long enough that the sibling's CreationDate is unambiguously later than the synthetic lease's createdAt.
  await new Promise((resolve) => setTimeout(resolve, 200));

  const leasePath = path.join(dataDir, LEASE_NAME);
  const stale = {
    version: 1,
    pid: siblingPid,
    host: hostname(),
    token: randomUUID(),
    createdAt: Date.now() - 60_000,
    boot: null,
    uptime: 0,
  };
  writeFileSync(leasePath, `${JSON.stringify(stale)}\n`, { mode: 0o600 });

  const lease = acquireDataDirLease(dataDir);
  try {
    assert.equal(lease.ownerPid, process.pid);
  } finally {
    lease.release();
  }
});

// A Cloud home's volume mounts on one machine at a time, and each new home on it has a new hostname and boot.
const otherMachine = (current) => ({ host: renamedHost(current), boot: randomUUID(), uptime: 1 });

test("on request, the lease, delegated child and recovery record another machine left are cleared and their holder named; then the lease is free", async () => {
  const { dataDir } = temporaryDirectory();
  const current = recordWrittenByThisProcess(dataDir);
  const foreign = { ...otherMachine(current), pid: await exitedPid(), token: randomUUID() };
  const leasePath = plantOwner(dataDir, foreign);
  const childPath = path.join(dataDir, ".komabot-server-child", LEASE_NAME);
  mkdirSync(path.dirname(childPath));
  writeFileSync(childPath, JSON.stringify({ ...current, ...foreign, token: randomUUID() }));
  const reaperPath = path.join(dataDir, `${LEASE_NAME}.reap-${foreign.token}`);
  writeFileSync(reaperPath, JSON.stringify({ ...current, ...foreign, token: randomUUID(), targetToken: foreign.token }));
  assert.throws(() => acquireDataDirLease(dataDir), /another machine/);

  const cleared = clearRecordsFromOtherMachines(dataDir);
  assert.deepEqual(cleared.map((record) => record.path).sort(), [leasePath, childPath, reaperPath].sort());
  for (const record of cleared) assert.deepEqual({ host: record.host, pid: record.pid }, { host: foreign.host, pid: foreign.pid });
  for (const cleared of [leasePath, childPath, reaperPath]) assert.throws(() => readFileSync(cleared), /ENOENT/);
  const lease = acquireDataDirLease(dataDir);
  assert.equal(JSON.parse(readFileSync(leasePath, "utf8")).host, hostname());
  assert.equal(lease.release(), true);
  assert.deepEqual(clearRecordsFromOtherMachines(dataDir), []);
  assert.deepEqual(clearRecordsFromOtherMachines(path.join(dataDir, "missing")), []);
});

test("clearing never touches this machine's records: a live owner still refuses a second instance, a dead one is recovered as usual", async () => {
  const { dataDir } = temporaryDirectory();
  const live = acquireDataDirLease(dataDir);
  const leasePath = path.join(dataDir, LEASE_NAME);
  const planted = readFileSync(leasePath, "utf8");
  try {
    assert.deepEqual(clearRecordsFromOtherMachines(dataDir), []);
    assert.equal(readFileSync(leasePath, "utf8"), planted);
    assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
  } finally {
    live.release();
  }
  const dead = plantOwner(dataDir, { pid: await exitedPid(), token: randomUUID() });
  assert.deepEqual(clearRecordsFromOtherMachines(dataDir), []);
  assert.ok(readFileSync(dead, "utf8"));
  const recovered = acquireDataDirLease(dataDir);
  assert.equal(recovered.release(), true);
});

test("clearing refuses an unreadable record rather than guess whose it is", () => {
  const { dataDir } = temporaryDirectory();
  writeFileSync(path.join(dataDir, LEASE_NAME), "not json");
  assert.throws(() => clearRecordsFromOtherMachines(dataDir), /lease is invalid/);
  assert.equal(readFileSync(path.join(dataDir, LEASE_NAME), "utf8"), "not json");
});
