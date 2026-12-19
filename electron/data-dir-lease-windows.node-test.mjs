import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, linkSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { acquireDataDirLease, tasklistListsPid, windowsCreationFitsLease } from "./data-dir-lease.mjs";
import { createLeaseDirs, exitedPid, LEASE_NAME, recordWrittenByThisProcess } from "./testing/data-dir-lease-fixtures.mjs";

const { temporaryDirectory, cleanup } = createLeaseDirs();

test.afterEach(cleanup);

test("tasklist output separates a listed pid, a confirmed absence, and an inconclusive reading", () => {
  assert.equal(tasklistListsPid("\"node.exe\",\"4120\",\"Services\",\"0\",\"41,236 K\"\r\n"), true);
  assert.equal(tasklistListsPid("\uFEFF\"komabot-server.exe\",\"4120\",\"Console\",\"1\",\"64,000 K\"\r\n"), true);
  assert.equal(tasklistListsPid("\r\nINFO: No tasks are running which match the specified criteria.\r\n"), false);
  assert.equal(tasklistListsPid("INFORMATION : aucune tâche en service ne correspond aux critères spécifiés.\r\n"), false);
  assert.equal(tasklistListsPid(""), null);
  assert.equal(tasklistListsPid("\r\n \r\n"), null);
});

test("a Windows creation stamp equal to the lease or less than five seconds later is its owner", () => {
  const leaseAt = 1_763_300_000_000;
  assert.equal(windowsCreationFitsLease(leaseAt - 60_000, leaseAt), true);
  assert.equal(windowsCreationFitsLease(leaseAt, leaseAt), true);
  assert.equal(windowsCreationFitsLease(leaseAt + 16, leaseAt), true);
  assert.equal(windowsCreationFitsLease(leaseAt + 4_999, leaseAt), true);
  assert.equal(windowsCreationFitsLease(leaseAt + 5_000, leaseAt), false);
  assert.equal(windowsCreationFitsLease(leaseAt + 30_000, leaseAt), false);
  assert.equal(windowsCreationFitsLease(null, leaseAt), true);
});

function shapedOwner(dataDir, pid, createdAt) {
  return {
    ...recordWrittenByThisProcess(dataDir),
    pid,
    token: randomUUID(),
    createdAt,
    boot: null,
    uptime: 0,
  };
}

function writeLease(dataDir, owner) {
  const leasePath = path.join(dataDir, LEASE_NAME);
  writeFileSync(leasePath, `${JSON.stringify(owner)}\n`, { mode: 0o600 });
  return leasePath;
}

function writeChildLease(dataDir, owner) {
  const childPath = path.join(dataDir, ".komabot-server-child", LEASE_NAME);
  mkdirSync(path.dirname(childPath), { recursive: true });
  writeFileSync(childPath, `${JSON.stringify(owner)}\n`, { mode: 0o600 });
  return childPath;
}

function writePosixProbe(dir, name, body) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

// execFileSync will not run a .cmd. The unreadable fixture is node itself, which exits on these arguments.
function linkNodeExe(dest) {
  mkdirSync(path.dirname(dest), { recursive: true });
  try {
    linkSync(process.execPath, dest);
  } catch (error) {
    if (error?.code !== "EEXIST") copyFileSync(process.execPath, dest);
  }
}

function withWindowsProbes(spec, fn) {
  const realWindows = process.platform === "win32";
  const priorPlatform = Object.getOwnPropertyDescriptor(process, "platform");
  const priorKill = process.kill;
  const priorEnv = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot };
  const blocked = new Set(spec.epermPids ?? []);
  let binDir;
  let systemRoot;
  if (!realWindows || spec.list === "unreadable") {
    const root = temporaryDirectory("windows-tools").root;
    binDir = path.join(root, "bin");
    systemRoot = path.join(root, "windows");
    const powershellDir = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0");
    if (realWindows) {
      linkNodeExe(path.join(binDir, "tasklist.exe"));
      linkNodeExe(path.join(powershellDir, "powershell.exe"));
    } else if (spec.list === "unreadable") {
      writePosixProbe(binDir, "tasklist", "exit 1");
      writePosixProbe(powershellDir, "powershell.exe", "exit 1");
    } else {
      const listed = spec.list ?? [];
      const arms = listed.map((pid) => `*"PID eq ${pid}"*) echo '"komabot-server.exe","${pid}","Console","1","64,000 K"' ;;`).join("\n");
      writePosixProbe(binDir, "tasklist", `case "$*" in\n${arms}\n*) echo "INFO: No tasks are running which match the specified criteria." ;;\nesac`);
      if (spec.created) {
        const times = Object.entries(spec.created).map(([pid, ms]) => `*"ProcessId=${pid}"*ToUnixTime*) echo ${ms} ;;`).join("\n");
        writePosixProbe(powershellDir, "powershell.exe", `case "$*" in\n${times}\n*) exit 1 ;;\nesac`);
      }
    }
  }
  process.kill = (pid, signal) => {
    if (blocked.has(pid)) throw Object.assign(new Error(`kill EPERM ${pid}`), { code: "EPERM" });
    return priorKill.call(process, pid, signal);
  };
  if (!realWindows) Object.defineProperty(process, "platform", { ...priorPlatform, value: "win32" });
  if (binDir !== undefined) process.env.PATH = binDir;
  if (systemRoot !== undefined) process.env.SystemRoot = systemRoot;
  try {
    return fn();
  } finally {
    process.kill = priorKill;
    if (!realWindows) Object.defineProperty(process, "platform", priorPlatform);
    for (const name of Object.keys(priorEnv)) {
      if (priorEnv[name] === undefined) delete process.env[name];
      else process.env[name] = priorEnv[name];
    }
  }
}

function runningPid(t) {
  const child = spawn(process.execPath, ["--eval", "setInterval(()=>{}, 1_000);"], { stdio: "ignore" });
  assert.ok(child.pid);
  t.after(() => child.kill());
  return child.pid;
}

test("an exited Windows owner that answers EPERM is recovered when the process list confirms it is gone", async () => {
  const zombie = await exitedPid();
  const primary = temporaryDirectory();
  const childHome = temporaryDirectory();
  const staleAt = Date.now() - 60_000;
  writeLease(primary.dataDir, shapedOwner(primary.dataDir, zombie, staleAt));
  const childPath = writeChildLease(childHome.dataDir, shapedOwner(childHome.dataDir, zombie, staleAt));
  const plantedChild = readFileSync(childPath, "utf8");

  withWindowsProbes({ epermPids: [zombie], list: [] }, () => {
    const recovered = acquireDataDirLease(primary.dataDir);
    assert.equal(recovered.ownerPid, process.pid);
    assert.equal(recovered.release(), true);
    const parent = acquireDataDirLease(childHome.dataDir);
    assert.equal(parent.ownerPid, process.pid);
    assert.equal(parent.release(), true);
  });
  assert.equal(readFileSync(childPath, "utf8"), plantedChild);
});

test("a Windows owner this account cannot signal keeps the directory while the process list shows it", async (t) => {
  const live = runningPid(t);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const { dataDir } = temporaryDirectory();
  const childPath = writeChildLease(dataDir, shapedOwner(dataDir, live, Date.now()));
  const planted = readFileSync(childPath, "utf8");

  withWindowsProbes({ epermPids: [live], list: [live] }, () => {
    assert.throws(() => acquireDataDirLease(dataDir), /still shutting down/i);
  });
  assert.equal(readFileSync(childPath, "utf8"), planted);
});

test("a Windows owner that can be neither signalled nor listed keeps the directory", async () => {
  const zombie = await exitedPid();
  const { dataDir } = temporaryDirectory();
  const childPath = writeChildLease(dataDir, shapedOwner(dataDir, zombie, Date.now() - 60_000));
  const planted = readFileSync(childPath, "utf8");

  withWindowsProbes({ epermPids: [zombie], list: "unreadable" }, () => {
    assert.throws(() => acquireDataDirLease(dataDir), /still shutting down/i);
  });
  assert.equal(readFileSync(childPath, "utf8"), planted);
});

function windowsProcessCreationMs(pid) {
  const powershell = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const output = execFileSync(powershell, [
    "-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
    `$p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if ($p) { ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds() }`,
  ], { encoding: "utf8", windowsHide: true, timeout: 15_000 });
  const ms = Number(String(output).trim());
  assert.equal(Number.isSafeInteger(ms) && ms > 0, true, output);
  return ms;
}

test("an equal or slightly later Windows creation stamp still blocks, and a clearly later one is recovered", { timeout: 90_000 }, async (t) => {
  if (process.platform === "win32") {
    const live = runningPid(t);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const created = windowsProcessCreationMs(live);
    const equalDir = temporaryDirectory();
    writeLease(equalDir.dataDir, shapedOwner(equalDir.dataDir, live, created));
    assert.throws(() => acquireDataDirLease(equalDir.dataDir), /already using this data directory/i);
    const closeDir = temporaryDirectory();
    writeLease(closeDir.dataDir, shapedOwner(closeDir.dataDir, live, created - 2_000));
    assert.throws(() => acquireDataDirLease(closeDir.dataDir), /already using this data directory/i);
    return;
  }

  const zombie = await exitedPid();
  const createdAt = Date.now() - 60_000;
  const blocks = (createdMs) => {
    const { dataDir } = temporaryDirectory();
    writeLease(dataDir, shapedOwner(dataDir, zombie, createdAt));
    withWindowsProbes({ epermPids: [zombie], list: [zombie], created: { [zombie]: createdMs } }, () => {
      assert.throws(() => acquireDataDirLease(dataDir), /already using this data directory/i);
    });
  };
  blocks(createdAt);
  blocks(createdAt + 12);
  const { dataDir } = temporaryDirectory();
  writeLease(dataDir, shapedOwner(dataDir, zombie, createdAt));
  withWindowsProbes({ epermPids: [zombie], list: [zombie], created: { [zombie]: createdAt + 30_000 } }, () => {
    const recovered = acquireDataDirLease(dataDir);
    assert.equal(recovered.ownerPid, process.pid);
    assert.equal(recovered.release(), true);
  });
});
