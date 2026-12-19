import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  DESKTOP_OWNED_SHUTDOWN_ACK,
  DESKTOP_OWNED_SHUTDOWN_TYPE,
  createDesktopOwnedShutdown,
  isDesktopOwnedShutdownMessage,
} from "./desktop-owned-shutdown.ts";
import { createGracefulShutdown } from "./graceful-shutdown.ts";

describe("desktop owned shutdown", () => {
  it("acknowledges, runs cleanup, then exits, and a second request does not repeat it", async () => {
    const order: string[] = [];
    let finishSlow!: () => void;
    const slow = new Promise<void>((resolve) => { finishSlow = resolve; });
    const shutdown = createGracefulShutdown({
      cleanup: [
        () => { order.push("slow-start"); return slow; },
        () => { order.push("fast"); },
      ],
      exit: () => { order.push("exit"); },
    });
    const owned = createDesktopOwnedShutdown({
      shutdown,
      acknowledge: () => { order.push("ack"); },
    });

    owned.request();
    expect(order).toEqual([]);
    owned.enable();
    expect(order).toEqual(["ack"]);
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(["ack", "slow-start", "fast"]);
    finishSlow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(["ack", "slow-start", "fast", "exit"]);

    owned.request();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(["ack", "slow-start", "fast", "exit"]);
  });

  it("still runs the bounded shutdown when the parent acknowledgement fails", async () => {
    const order: string[] = [];
    const shutdown = createGracefulShutdown({
      cleanup: [() => { order.push("cleanup"); }],
      exit: () => { order.push("exit"); },
    });
    const owned = createDesktopOwnedShutdown({
      shutdown,
      acknowledge: () => { throw new Error("parent gone"); },
    });
    owned.enable();
    owned.request();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(["cleanup", "exit"]);
  });

  it("leaves a standalone signal as the bounded shutdown, without a desktop acknowledgement", async () => {
    const order: string[] = [];
    const acks: string[] = [];
    const shutdown = createGracefulShutdown({
      cleanup: [() => { order.push("cleanup"); }],
      exit: () => { order.push("exit"); },
    });
    const owned = createDesktopOwnedShutdown({
      shutdown,
      acknowledge: () => { acks.push(DESKTOP_OWNED_SHUTDOWN_ACK); },
    });
    owned.enable();
    shutdown();
    owned.request();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(["cleanup", "exit"]);
    expect(acks).toEqual([DESKTOP_OWNED_SHUTDOWN_ACK]);
  });

  it("accepts only the private shutdown message", () => {
    expect(DESKTOP_OWNED_SHUTDOWN_TYPE).toBe("komabot:server-shutdown");
    expect(DESKTOP_OWNED_SHUTDOWN_ACK).toBe("komabot:server-shutdown-ack");
    expect(isDesktopOwnedShutdownMessage({ type: DESKTOP_OWNED_SHUTDOWN_TYPE })).toBe(true);
    expect(isDesktopOwnedShutdownMessage({ type: DESKTOP_OWNED_SHUTDOWN_TYPE, extra: true })).toBe(true);
    for (const raw of [null, undefined, "komabot:server-shutdown", 1, [], { type: DESKTOP_OWNED_SHUTDOWN_ACK }, { type: "komabot:desktop-mutation-token" }]) {
      expect(isDesktopOwnedShutdownMessage(raw)).toBe(false);
    }
  });

  it("keeps signal shutdown, restart exit, and delegated lease release on the server entry", () => {
    const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    expect(source).toContain('process.on(signal, gracefulShutdown)');
    expect(source).toContain("restartRequested && exitCode === 0 ? RESTART_EXIT_CODE : exitCode");
    expect(source).toContain("releaseDataDirLeaseAtExit()");
    expect(source).toContain("isDesktopOwnedShutdownMessage(message)");
    expect(source).toContain("export function requestDesktopOwnedShutdown(): void");
    const signal = source.slice(source.indexOf('for (const signal of ["SIGINT", "SIGTERM"]'));
    expect(signal.startsWith('for (const signal of ["SIGINT", "SIGTERM"] as const) {\n  process.on(signal, gracefulShutdown);')).toBe(true);
  });
});
