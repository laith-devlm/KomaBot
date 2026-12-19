import { afterEach, describe, expect, it, vi } from "vitest";
import { startRegistryRefreshLifecycle } from "./registry-refresh-lifecycle.ts";

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("registry refresh lifecycle", () => {
  it("starts only for approved configuration and stops its daily timer", async () => {
    vi.useFakeTimers();
    const refresh = vi.fn(async () => {});
    const disabled = startRegistryRefreshLifecycle();
    await vi.advanceTimersByTimeAsync(86400000);
    expect(refresh).not.toHaveBeenCalled();
    const config = { commit: "a".repeat(40), refresh };
    const lifecycle = startRegistryRefreshLifecycle(config);
    expect(refresh).toHaveBeenCalledTimes(1);
    await config.refresh();
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);
    await config.refresh();
    await vi.advanceTimersByTimeAsync(86400000);
    expect(refresh).toHaveBeenCalledTimes(3);
    await lifecycle.close();
    await vi.advanceTimersByTimeAsync(86400000);
    expect(refresh).toHaveBeenCalledTimes(3);
    await disabled.close();
  });

  it("logs failures and waits for active refreshes on close", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    let reject!: (error: Error) => void;
    const lifecycle = startRegistryRefreshLifecycle({ commit: "b".repeat(40), refresh: () => new Promise<void>((_, fail) => { reject = fail; }) });
    const closing = lifecycle.close();
    reject(new Error("offline"));
    await closing;
    expect(log).toHaveBeenCalledWith(expect.stringContaining("offline"));
  });
});
