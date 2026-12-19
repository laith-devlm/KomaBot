import { describe, expect, it } from "vitest";
import { applyWorkspaceClientState, collectWorkspaceClientState } from "./workspace-backup-client";
import { SEND_KEY_KEY } from "./send-key";

function memory(values: Record<string, string>) {
  const entries = new Map(Object.entries(values));
  return { entries, getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => { entries.set(key, value); }, removeItem: (key: string) => { entries.delete(key); } };
}

describe("full-backup browser state", () => {
  it("exports exact app drafts/preferences, never saved webhook credentials or auth/cache keys", () => {
    const storage = memory({ "komabot-drafts": "draft", "komabot-webhook-credentials": "private URL", "komabot-skin": "daylight", "auth-token": "secret", "komabot-connected-apps": "cached accounts", "komabot-email-gate": "identity", "komabot-pending-workspace-restore": "old" });
    expect(collectWorkspaceClientState(storage)).toEqual({ "komabot-drafts": "draft", "komabot-skin": "daylight" });
  });

  it("replaces only allowlisted keys and clears old drafts absent from the backup", () => {
    const storage = memory({ "komabot-drafts": "old", "komabot-draft-attachments": "old attachment", "auth-token": "keep", "komabot-webhook-credentials": "destination URL" });
    applyWorkspaceClientState({ "komabot-drafts": "restored", "komabot-show-threads": "false" }, storage);
    expect(Object.fromEntries(storage.entries)).toEqual({ "komabot-drafts": "restored", "komabot-show-threads": "false", "auth-token": "keep", "komabot-webhook-credentials": "destination URL" });
  });

  it("carries the run card visibility choice in a workspace backup", () => {
    const storage = memory({ "komabot-show-run-card": "0" });
    expect(collectWorkspaceClientState(storage)).toEqual({ "komabot-show-run-card": "0" });
    applyWorkspaceClientState({ "komabot-show-run-card": "1" }, storage);
    expect(storage.getItem("komabot-show-run-card")).toBe("1");
  });

  it("carries the send key choice in a workspace backup", () => {
    const storage = memory({ [SEND_KEY_KEY]: "mod-enter" });
    expect(collectWorkspaceClientState(storage)).toEqual({ "komabot-send-key": "mod-enter" });
    applyWorkspaceClientState({ "komabot-send-key": "enter" }, storage);
    expect(storage.getItem(SEND_KEY_KEY)).toBe("enter");
  });

  it("carries the message color choice and leaves older backups opted out", () => {
    const storage = memory({ "komabot-color-user-bubbles": "1" });
    expect(collectWorkspaceClientState(storage)).toEqual({ "komabot-color-user-bubbles": "1" });
    applyWorkspaceClientState({ "komabot-color-user-bubbles": "0" }, storage);
    expect(storage.getItem("komabot-color-user-bubbles")).toBe("0");
    applyWorkspaceClientState({}, storage);
    expect(storage.getItem("komabot-color-user-bubbles")).toBeNull();
  });

  it("carries the chat width choice and clears it for older backups", () => {
    const storage = memory({ "komabot-chat-width": "full" });
    expect(collectWorkspaceClientState(storage)).toEqual({ "komabot-chat-width": "full" });
    applyWorkspaceClientState({ "komabot-chat-width": "wide" }, storage);
    expect(storage.getItem("komabot-chat-width")).toBe("wide");
    applyWorkspaceClientState({}, storage);
    expect(storage.getItem("komabot-chat-width")).toBeNull();
  });

  it.each([null, [], { "auth-token": "injected" }, { "komabot-webhook-credentials": "source URL" }, { "komabot-drafts": 1 }])("rejects invalid client state before clearing anything (%j)", (value) => {
    const storage = memory({ "komabot-drafts": "old", "auth-token": "keep" });
    expect(() => applyWorkspaceClientState(value, storage)).toThrow("Invalid backup browser state");
    expect(Object.fromEntries(storage.entries)).toEqual({ "komabot-drafts": "old", "auth-token": "keep" });
  });

  it("rolls browser state back if restored values exceed storage quota", () => {
    const storage = memory({ "komabot-drafts": "old", "komabot-skin": "daylight", "auth-token": "keep" });
    const original = storage.setItem;
    storage.setItem = (key, value) => { if (value === "too large") throw new Error("quota"); original(key, value); };
    expect(() => applyWorkspaceClientState({ "komabot-drafts": "too large" }, storage)).toThrow("quota");
    expect(Object.fromEntries(storage.entries)).toEqual({ "komabot-drafts": "old", "komabot-skin": "daylight", "auth-token": "keep" });
  });
});
