import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";

import { captureCliTree, keepSharedHermesGateway, killCliTree, spawnCli } from "./procs.ts";

const IDLE = "setInterval(() => {}, 1000)";
const STUBBORN = `process.on('SIGTERM', () => {}); console.log(process.pid); ${IDLE}`;

function reportedPid(stdout: Readable): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("process did not report its pid")), 5_000);
    stdout.once("data", (chunk) => {
      clearTimeout(timer);
      resolve(Number(String(chunk).trim()));
    });
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function linuxRunning(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return !["Z", "X"].includes(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0]!);
  } catch { return false; }
}

describe("killCliTree", () => {
  it("owns stdin pipe errors before a CLI can be force-stopped", async () => {
    const child = spawnCli(process.execPath, ["-e", IDLE], { stdio: ["pipe", "pipe", "pipe"] });
    try {
      expect(child.stdin.listenerCount("error")).toBeGreaterThan(0);
    } finally {
      await expect(killCliTree(child)).resolves.toBe(true);
    }
  });

  it("reaps a grandchild, not just the process it was handed", async () => {
    const parent = spawnCli(
      process.execPath,
      [
        "-e",
        `const c = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(IDLE)}], { stdio: "ignore" });` +
          `console.log(c.pid); ${IDLE}`,
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let grandchild = 0;
    try {
      grandchild = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("helper did not report its pid")), 5_000);
        parent.stdout!.once("data", (chunk) => {
          clearTimeout(timer);
          resolve(Number(String(chunk).trim()));
        });
      });
      expect(grandchild).toBeGreaterThan(0);
      expect(alive(grandchild)).toBe(true);

      await expect(killCliTree(parent)).resolves.toBe(true);

      // A POSIX parent stays a live pid as a zombie until Node reaps it, so read its death off the child object.
      const exited = () => parent.exitCode !== null || parent.signalCode !== null;
      const deadline = Date.now() + 10_000;
      while ((alive(grandchild) || !exited()) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(alive(grandchild)).toBe(false);
      expect(exited()).toBe(true);
    } finally {
      await killCliTree(parent);
      if (grandchild && alive(grandchild)) {
        try {
          process.kill(grandchild, "SIGKILL");
        } catch {
        }
      }
    }
  }, 20_000);

  it.runIf(process.platform === "linux").each([false, true])("stops a captured detached helper after protocol reparenting (root exited: %s)", async (exitFirst) => {
    const parent = spawnCli(process.execPath, ["-e", `
      const c = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(STUBBORN)}], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
      c.stdout.once('data', (pid) => process.stdout.write(pid));
      process.stdin.on('data', () => process.exit(0));
      ${IDLE};
    `], { stdio: ["pipe", "pipe", "pipe"] });
    let helper = 0;
    try {
      helper = await reportedPid(parent.stdout);
      captureCliTree(parent);
      if (exitFirst) {
        const closed = once(parent, "close");
        parent.stdin.write("interrupt\n");
        await closed;
      }
      await expect(killCliTree(parent, 80)).resolves.toBe(true);
      expect(linuxRunning(helper)).toBe(false);
    } finally {
      await killCliTree(parent, 0);
      if (helper && alive(helper)) {
        try { process.kill(helper, "SIGKILL"); } catch {}
      }
    }
  });

  it.skipIf(process.platform === "win32")("escalates ignored TERM and shares concurrent stop attempts", async () => {
    const child = spawnCli(process.execPath, ["-e", STUBBORN], { stdio: ["pipe", "pipe", "pipe"] });
    try {
      await reportedPid(child.stdout);
      const started = Date.now();
      const stopped = killCliTree(child, 80);
      expect(killCliTree(child, 80)).toBe(stopped);
      await expect(stopped).resolves.toBe(true);
      expect(Date.now() - started).toBeGreaterThanOrEqual(75);
      expect(Date.now() - started).toBeLessThan(1_500);
      expect(child.signalCode).toBe("SIGKILL");
      expect(alive(child.pid!)).toBe(false);
      expect(killCliTree(child)).toBe(stopped);
    } finally {
      await killCliTree(child, 0);
    }
  });

  it.skipIf(process.platform === "win32").each([false, true])("waits for stubborn same-group helpers when the root exits first (already exited: %s)", async (exitFirst) => {
    const parent = spawnCli(process.execPath, ["-e", `
      const c = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(STUBBORN)}], { stdio: ['ignore', 'pipe', 'ignore'] });
      c.stdout.once('data', (pid) => { process.stdout.write(pid); ${exitFirst ? "process.exit(0);" : ""} });
      ${IDLE};
    `], { stdio: ["pipe", "pipe", "pipe"] });
    const rootClosed = once(parent, "close");
    let helper = 0;
    try {
      helper = await reportedPid(parent.stdout);
      if (exitFirst) await rootClosed;
      expect(alive(helper)).toBe(true);
      await expect(killCliTree(parent, 80)).resolves.toBe(true);
      expect(alive(helper)).toBe(false);
      expect(parent.exitCode !== null || parent.signalCode !== null).toBe(true);
    } finally {
      await killCliTree(parent, 0);
      if (helper && alive(helper)) process.kill(helper, "SIGKILL");
    }
  });

  it.skipIf(process.platform === "win32")("sees an exit that a blocked event loop has not read by the deadline", async () => {
    const child = spawnCli(process.execPath, ["-e", `process.on('SIGTERM', () => {}); process.stdin.on('data', () => process.exit(0)); console.log(process.pid); ${IDLE}`], { stdio: ["pipe", "pipe", "pipe"] });
    await reportedPid(child.stdout);
    const kill = process.kill.bind(process);
    // The SIGKILL is held back; instead a callback before the next timers phase lets the child exit while it blocks past the deadline.
    const signals = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
      if (pid !== -child.pid! || signal !== "SIGKILL") return kill(pid, signal);
      setImmediate(() => {
        child.stdin.write("exit\n");
        const until = Date.now() + 1_100;
        while (Date.now() < until);
      });
      return true;
    });
    try {
      await expect(killCliTree(child, 50)).resolves.toBe(true);
      expect(child.exitCode).toBe(0);
    } finally {
      signals.mockRestore();
      await killCliTree(child, 0);
    }
  }, 20_000);

  it.runIf(process.platform === "linux").each([
    { hermes: true, gateway: true, survives: true },
    { hermes: true, gateway: false, survives: false },
    { hermes: false, gateway: true, survives: false },
  ])("keeps only the shared gateway and its children (Hermes: $hermes, gateway: $gateway)", async ({ hermes, gateway, survives }) => {
    const gatewayScript = `
      const helper = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(IDLE)}], { stdio: 'ignore' });
      console.log(helper.pid);
      ${IDLE};
    `;
    const argv = gateway ? ["-m", "hermes_cli.main", "--profile", "default", "gateway", "run", "--quiet", "--idle-exit"] : ["gateway", "run", "--idle-exit"];
    const gatewayCommand = [process.execPath, "-e", gatewayScript, "--", ...argv];
    const parent = spawnCli(process.execPath, ["-e", `
      const c = require('node:child_process').spawn('/bin/sh', ['-c', 'read -r go; exec /usr/bin/env HERMES_GATEWAY_DETACHED=1 "$@"', 'fixture', ...${JSON.stringify(gatewayCommand)}], {
        detached: true, stdio: ['pipe', 'pipe', 'ignore'], env: {},
      });
      console.log(c.pid);
      c.stdout.pipe(process.stdout);
      process.stdin.once('data', () => c.stdin.end('go\\n'));
      ${IDLE};
    `], { stdio: ["pipe", "pipe", "pipe"] });
    if (hermes) keepSharedHermesGateway(parent);
    let output = "";
    parent.stdout.on("data", (chunk) => { output += String(chunk); });
    const pids = () => output.trim().split(/\s+/).map(Number).filter((pid) => Number.isInteger(pid) && pid > 1);
    try {
      await vi.waitFor(() => expect(pids()).toHaveLength(1), { timeout: 5_000 });
      captureCliTree(parent);
      parent.stdin.write("go\n");
      await vi.waitFor(() => expect(pids()).toHaveLength(2), { timeout: 5_000 });
      expect(pids().map(linuxRunning)).toEqual([true, true]);
      await expect(killCliTree(parent, 80)).resolves.toBe(true);
      expect(pids().map(linuxRunning)).toEqual([survives, survives]);
    } finally {
      await killCliTree(parent, 0);
      for (const pid of pids().reverse()) {
        if (linuxRunning(pid)) try { process.kill(pid, "SIGKILL"); } catch {}
      }
    }
  }, 20_000);

  it.skipIf(process.platform === "win32")("does not signal an unowned process group or an unrelated child", async () => {
    const child = spawn(process.execPath, ["-e", STUBBORN], { stdio: ["ignore", "pipe", "ignore"] });
    const unrelated = spawnCli(process.execPath, ["-e", STUBBORN], { stdio: ["pipe", "pipe", "pipe"] });
    const signals = vi.spyOn(process, "kill");
    try {
      await Promise.all([reportedPid(child.stdout!), reportedPid(unrelated.stdout)]);
      await expect(killCliTree(child, 80)).resolves.toBe(true);
      expect(signals.mock.calls.some(([pid]) => Number(pid) < 0)).toBe(false);
      expect(alive(unrelated.pid!)).toBe(true);
      expect(alive(process.pid)).toBe(true);
    } finally {
      signals.mockRestore();
      await Promise.all([killCliTree(child, 0), killCliTree(unrelated, 0)]);
    }
  });

  it.skipIf(process.platform === "win32")("returns false after bounded failed signaling and permits a retry", async () => {
    const child = spawnCli(process.execPath, ["-e", STUBBORN], { stdio: ["pipe", "pipe", "pipe"] });
    await reportedPid(child.stdout);
    const kill = process.kill.bind(process);
    const signals = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
      if (pid === -child.pid! && signal !== 0) throw Object.assign(new Error("denied"), { code: "EPERM" });
      return kill(pid, signal);
    });
    const direct = vi.spyOn(child, "kill").mockReturnValue(false);
    try {
      const started = Date.now();
      await expect(killCliTree(child, 30)).resolves.toBe(false);
      expect(Date.now() - started).toBeLessThan(1_500);
      expect(alive(child.pid!)).toBe(true);
      expect(direct.mock.calls).toEqual([["SIGTERM"], ["SIGKILL"]]);
    } finally {
      signals.mockRestore();
      direct.mockRestore();
      await expect(killCliTree(child, 0)).resolves.toBe(true);
    }
  });
});
