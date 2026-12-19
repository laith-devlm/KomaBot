import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { BotRecord } from "../store.ts";
import { addressRefusal } from "../webhook-address.ts";
import { parseTriggerRequest } from "../trigger-tools.ts";
import {
  allowsCloudRoutineOverride,
  assertImportedHandoffAllowed,
  assertProtectedCloudRoutineAllowed,
  burstBotDefaultModel,
  clampProtectedThreadInheritance,
  createImportedPolicy,
  importedChiefPeerRefusal,
  importedCopyRefusal,
  importedHandoffRefusal,
  importedProfileChangeRefusal,
  importedRetryRefusal,
  importedServerAllowed,
  importedTriggerRefusal,
  resolveTurnToolScope,
  roomComputerToolsRefusal,
  tryResolveTurnToolScope,
  turnComputerPlaceRefusal,
} from "./imported-policy.ts";

const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeBot(over: Partial<BotRecord> = {}): BotRecord {
  return {
    id: "bot-1",
    threadId: "thread-1",
    name: "Worker",
    title: "",
    description: "",
    soul: "",
    notifications: true,
    color: "blue",
    unread: false,
    createdAt: 1,
    resumeCursors: {},
    modelSelection: { instanceId: "claude", model: "claude-sonnet-4-6" },
    ...over,
  };
}

const protectedOrigin = { kind: "package" as const, at: 1 };

describe("imported-policy", () => {
  it("resolves and validates tool scopes for direct and room turns", () => {
    const ordinary = makeBot();
    expect(resolveTurnToolScope(ordinary, "claudeAgent")).toBeUndefined();

    const invalid = makeBot({ toolScope: { allow: ["bad-selector"] } });
    expect(() => resolveTurnToolScope(invalid, "claudeAgent")).toThrow(/invalid/i);
    expect(tryResolveTurnToolScope(invalid, "claudeAgent").refusal).toMatch(/invalid/i);

    const narrowed = makeBot({ toolScope: { allow: [] }, importOrigin: protectedOrigin });
    expect(() => resolveTurnToolScope(narrowed, "claudeAgent")).toThrow(/native tool selection is not supported/i);
    expect(tryResolveTurnToolScope(narrowed, "claudeAgent").refusal).toMatch(/native tool selection is not supported/i);
    expect(resolveTurnToolScope(narrowed, "grok")).toEqual({ allow: [] });
    expect(tryResolveTurnToolScope(narrowed, undefined)).toEqual({});
  });

  it("enforces protected cloud routine, MCP server, and computer place gates while keeping ordinary bots unchanged", () => {
    const ordinary = makeBot({ computer: "off" });
    const protectedOff = makeBot({ computer: "off", toolScope: { allow: [] }, importOrigin: protectedOrigin });
    const protectedComputer = makeBot({ computer: "cloud", toolScope: { allow: ["native:*", "mcp:computer:*"] }, importOrigin: protectedOrigin });

    expect(allowsCloudRoutineOverride(ordinary, "cloud")).toBe(true);
    expect(allowsCloudRoutineOverride(protectedOff, "cloud")).toBe(false);
    expect(allowsCloudRoutineOverride(protectedComputer, "cloud")).toBe(true);

    expect(() => assertProtectedCloudRoutineAllowed(ordinary, undefined, "cloud")).not.toThrow();
    expect(() => assertProtectedCloudRoutineAllowed(protectedOff, { allow: [] }, "cloud")).toThrow(/Access settings/);
    expect(() => assertProtectedCloudRoutineAllowed(protectedComputer, { allow: ["native:*", "mcp:computer:*"] }, "cloud")).not.toThrow();

    expect(importedServerAllowed(ordinary, undefined, "email")).toBe(true);
    expect(importedServerAllowed(protectedOff, { allow: [] }, "email")).toBe(false);
    expect(importedServerAllowed(protectedOff, { allow: ["mcp:email:*"] }, "email")).toBe(true);

    const cloudEngine = () => ({ computerMcp: true, name: "Claude" });
    expect(turnComputerPlaceRefusal(ordinary, undefined, "local", "works-on", cloudEngine)).toBeNull();
    expect(turnComputerPlaceRefusal(protectedOff, { allow: [] }, "local", "works-on", cloudEngine)?.message).toMatch(/doesn't include a desktop/i);
    expect(roomComputerToolsRefusal(protectedOff, { allow: [] }, cloudEngine, "vm", false)?.message).toMatch(/doesn't include a desktop/i);
    expect(roomComputerToolsRefusal(protectedComputer, { allow: ["native:*", "mcp:computer:*"] }, cloudEngine, "vm", false)).toBeNull();
  });

  it("enforces handoff, retry, thread inheritance, copy, and turn-settings boundaries", () => {
    const ordinary = makeBot({ id: "plain-1", name: "Plain" });
    const imported = makeBot({ id: "imported-1", name: "Imported", importOrigin: protectedOrigin, approvalMode: "ask", mcpServers: ["crm", "email"] });

    expect(importedHandoffRefusal(ordinary, ordinary, false)).toBeNull();
    expect(importedHandoffRefusal(ordinary, imported, true)).toBeNull();
    expect(importedHandoffRefusal(ordinary, imported, false)).toMatch(/Cannot hand off to @Imported/);
    expect(() => assertImportedHandoffAllowed(imported, ordinary)).toThrow(/Cannot hand off to @Plain/);

    expect(importedRetryRefusal(ordinary, ordinary)).toBeNull();
    expect(importedRetryRefusal(ordinary, imported)).toMatch(/protected import boundary/);

    expect(importedCopyRefusal(ordinary, ordinary)).toBeNull();
    expect(importedCopyRefusal(ordinary, imported)).toMatch(/Cannot copy an imported bot/);
    expect(importedCopyRefusal(imported, imported)).toBeNull();

    const clamped = clampProtectedThreadInheritance(
      { ...imported, approvalMode: "full" },
      makeBot({ approvalMode: "ask" }),
      "thread-1",
      { modelSelection: imported.modelSelection, approvalMode: undefined },
      (b) => b.approvalMode ?? "ask",
    );
    expect(clamped.approvalMode).toBe("ask");
    const alwaysAllowClamped = clampProtectedThreadInheritance(
      { ...imported, approvalMode: "ask", alwaysAllow: ["Bash(ls)"] },
      makeBot({ approvalMode: "ask", alwaysAllow: [] }),
      "thread-1",
      { modelSelection: imported.modelSelection, approvalMode: undefined },
      (b) => b.approvalMode ?? "ask",
    );
    expect(alwaysAllowClamped.approvalMode).toBe("ask");
    const ordinaryInherited = clampProtectedThreadInheritance(ordinary, makeBot({ approvalMode: "full" }), "thread-1", { modelSelection: ordinary.modelSelection, approvalMode: undefined }, (b) => b.approvalMode ?? "ask");
    expect(ordinaryInherited.approvalMode).toBeUndefined();

    expect(importedChiefPeerRefusal(imported, ordinary, "profile")).toMatch(/imported Chief cannot change an unimported/i);
    expect(importedChiefPeerRefusal(ordinary, ordinary, "profile")).toBeNull();
    expect(importedProfileChangeRefusal(imported, "/tmp/elsewhere")).toMatch(/Access settings/i);
    expect(importedProfileChangeRefusal(ordinary, "/tmp/elsewhere")).toBeNull();
    expect(addressRefusal({
      from: { ...imported, chiefOfStaff: true },
      owner: { ...ordinary, id: "ordinary-target" },
      guestDriven: false,
      outsideDriven: false,
    })).toMatch(/protected import boundary/i);
    expect(addressRefusal({
      from: { ...ordinary, chiefOfStaff: true },
      owner: { ...ordinary, id: "other", name: "Other" },
      guestDriven: false,
      outsideDriven: false,
    })).toBeNull();

    const parsedSchedule = parseTriggerRequest({
      fromBotId: imported.id,
      fromThreadId: imported.threadId,
      forBotId: ordinary.id,
      action: "create",
      kind: "schedule",
      routine: { name: "Job", instructions: "Run", schedule: { type: "daily", time: "09:00" } },
    }, () => "schedule");
    expect(parsedSchedule.ok).toBe(true);
    if (parsedSchedule.ok) {
      expect(importedTriggerRefusal({
        from: imported,
        forBotId: ordinary.id,
        request: parsedSchedule,
        store: { bot: (id) => id === imported.id ? imported : ordinary, group: () => null },
      })?.status).toBe(403);
      expect(importedTriggerRefusal({
        from: ordinary,
        forBotId: imported.id,
        request: parsedSchedule,
        store: { bot: (id) => id === imported.id ? imported : ordinary, group: () => null },
      })?.status).toBe(403);
    }

    const parsedCloudSelf = parseTriggerRequest({
      fromBotId: imported.id,
      fromThreadId: imported.threadId,
      action: "create",
      kind: "webhook",
      webhook: { name: "Hook", instructions: "Check cloud", runOn: "cloud" },
    }, () => "webhook");
    expect(parsedCloudSelf.ok).toBe(true);
    if (parsedCloudSelf.ok) {
      expect(importedTriggerRefusal({
        from: { ...imported, computer: "off" },
        request: parsedCloudSelf,
        store: { bot: () => ({ ...imported, computer: "off" }), group: () => null },
      })?.status).toBe(409);
    }

    const parsedAppSelf = parseTriggerRequest({
      fromBotId: imported.id,
      fromThreadId: imported.threadId,
      action: "create",
      kind: "app",
      trigger: { name: "Watch", instructions: "Watch mail", app: "gmail", event: "GMAIL_NEW_GMAIL_MESSAGE", accountId: "acc-1" },
    }, () => "app");
    expect(parsedAppSelf.ok).toBe(true);
    if (parsedAppSelf.ok) {
      expect(importedTriggerRefusal({
        from: imported,
        request: parsedAppSelf,
        store: { bot: () => ({ ...imported, toolScope: { allow: ["native:*"] } }), group: () => null },
      })?.status).toBe(403);
    }

    const parsedGoalSelf = parseTriggerRequest({
      fromBotId: imported.id,
      fromThreadId: imported.threadId,
      action: "create",
      kind: "schedule",
      routine: { name: "Goal", instructions: "Do team goal", target: "room-goal", groupId: "mixed-room", schedule: { type: "daily", time: "09:00" } },
    }, () => "schedule");
    expect(parsedGoalSelf.ok).toBe(true);
    if (parsedGoalSelf.ok) {
      expect(importedTriggerRefusal({
        from: imported,
        request: parsedGoalSelf,
        store: {
          bot: (id) => id === imported.id ? imported : id === ordinary.id ? ordinary : null,
          group: () => ({ memberIds: [imported.id, ordinary.id] }),
        },
      })?.status).toBe(403);
    }

    expect(burstBotDefaultModel(imported, undefined, () => ({ instanceId: "claude", model: "haiku" }))).toEqual(imported.modelSelection);
    expect(burstBotDefaultModel(ordinary, undefined, () => ({ instanceId: "claude", model: "haiku" }))).toEqual({ instanceId: "claude", model: "haiku" });

    const root = mkdtempSync(join(tmpdir(), "komabot-policy-"));
    temps.push(root);
    const home = join(root, "home");
    const dataDir = join(root, "data");
    mkdirSync(join(home, ".claude", "skills", "local-skill"), { recursive: true });
    writeFileSync(join(home, ".claude", "skills", "local-skill", "SKILL.md"), "---\nname: local-skill\ndescription: x\n---\n\nHi.");
    mkdirSync(dataDir, { recursive: true });
    const prevHome = process.env.HOME;
    const prevUserProfile = process.env.USERPROFILE;
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    try {
      const policy = createImportedPolicy({
        cfg: () => ({ features: { claudeUserSkills: true }, mcpServers: { crm: {}, billing: {} } } as never),
        dataDir,
        restrictsMcp: () => false,
      });
      expect(policy.turnSettings(ordinary).userSkillsDir).toBe(join(dataDir, "claude-user-skills"));
      expect(policy.turnSettings(imported).userSkillsDir).toBeUndefined();
      expect(policy.scopedMcpBot(imported, { allow: ["mcp:crm:*"] }).mcpServers).toEqual(["crm"]);
      expect(policy.scopedMcpBot(ordinary, { allow: ["mcp:crm:*"] })).toBe(ordinary);
    } finally {
      if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
      if (prevUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevUserProfile;
    }
  });
});
