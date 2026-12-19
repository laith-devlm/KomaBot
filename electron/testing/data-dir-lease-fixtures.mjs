import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { acquireDataDirLease } from "../data-dir-lease.mjs";

export const LEASE_NAME = "komabot-server.lease";

export function createLeaseDirs() {
  const roots = [];
  function temporaryDirectory(name = "data") {
    const root = mkdtempSync(path.join(tmpdir(), "komabot-electron-lease-"));
    roots.push(root);
    const dataDir = path.join(root, name);
    mkdirSync(dataDir, { recursive: true });
    return { root, dataDir };
  }
  function cleanup() {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  }
  return { temporaryDirectory, cleanup, roots };
}

export async function exitedPid() {
  const child = spawn(process.execPath, ["--eval", "process.exit(0)"], { stdio: "ignore" });
  const pid = child.pid;
  assert.ok(pid);
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  return pid;
}

/** The record this build actually writes, so the boot-identity tests assert against the real on-disk shape. */
export function recordWrittenByThisProcess(dataDir) {
  const lease = acquireDataDirLease(dataDir);
  const record = JSON.parse(readFileSync(path.join(dataDir, LEASE_NAME), "utf8"));
  lease.release();
  return record;
}

export function plantOwner(dataDir, overrides) {
  const leasePath = path.join(dataDir, LEASE_NAME);
  const owner = { ...recordWrittenByThisProcess(dataDir), ...overrides };
  writeFileSync(leasePath, `${JSON.stringify(owner)}\n`, { mode: 0o600 });
  return leasePath;
}
