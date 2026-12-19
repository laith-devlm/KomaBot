import { describe, expect, it, vi } from "vitest";

import { companionControlPlaneTrust, requireDirectCompanionEncryption } from "./companion-e2e-desktop.mjs";

describe("desktop companion trust", () => {
  it("trusts only an explicit control-plane origin", () => {
    expect(companionControlPlaneTrust({ isPackaged: true, environment: {} })).toEqual({ origin: "" });
    expect(companionControlPlaneTrust({
      isPackaged: false,
      environment: { KOMABOT_CONTROL_PLANE_URL: "https://accounts.komabot.com/" },
    })).toEqual({ origin: "https://accounts.komabot.com" });
    expect(companionControlPlaneTrust({
      isPackaged: true,
      environment: { KOMABOT_CONTROL_PLANE_URL: "http://accounts.komabot.com" },
    })).toEqual({ origin: "" });
  });

  it("publishes the connection key before a local or Tailscale QR, and fails closed otherwise", async () => {
    const activateLocal = vi.fn(async () => true);
    await requireDirectCompanionEncryption({ activateLocal }, false, "local");
    await requireDirectCompanionEncryption({ activateLocal }, true, undefined);
    expect(activateLocal).not.toHaveBeenCalled();
    await requireDirectCompanionEncryption({ activateLocal }, true, "local");
    await requireDirectCompanionEncryption({ activateLocal }, true, "tailscale");
    expect(activateLocal).toHaveBeenCalledTimes(2);
    await expect(requireDirectCompanionEncryption(null, true, "local")).rejects.toThrow("The encrypted connection is unavailable");
    await expect(requireDirectCompanionEncryption({ activateLocal: async () => false }, true, "tailscale")).rejects.toThrow("The encrypted connection is unavailable");
    expect(activateLocal).toHaveBeenCalledTimes(2);
  });
});
