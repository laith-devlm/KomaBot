import { describe, expect, it } from "vitest";
import { importedBaselineFields, importedTaskBaseline } from "./imported-baseline.ts";
import { verifyRegistryInstallEffects, type RegistryInstallEffects } from "./registry-install-effects.ts";
import type { PackageDocument } from "../shared/package-format.ts";

describe("registry install effects", () => {
  it("requires every held part and checks skills and routine targets", () => {
    const document = { package: {
      team: { name: "Team", leader: "a" },
      agents: [{ key: "a", name: "Alice", appearance: { color: "blue" }, skills: ["skill"] }],
      skills: { entries: [{ name: "skill", instructions: "content" }] },
      rooms: [{ key: "room", name: "Room", members: ["a"], bulletin: "hello", defaultResponder: { kind: "agent", agent: "a" } }],
      routines: [{ key: "daily", name: "Daily", agent: "a", room: "room", prompt: "go", runOn: "koma", schedule: { type: "daily", time: "09:00", weekdays: [1] }, durationMinutes: 30 }],
    } } as unknown as PackageDocument;
    const owner = (kind: string, key: string) => ({ installId: "op", kind, key, journalManaged: true });
    const input = {
      document, operationId: "op", section: "Team", existingBotNames: [],
      claims: [{ kind: "bot", key: "a", allocatedId: "b" }, { kind: "group", key: "room", allocatedId: "g" }, { kind: "routine", key: "daily", allocatedId: "r" }],
      bots: [{ id: "b", name: "Alice", title: "", description: "", color: "blue", section: "Team", chiefOfStaff: true, threadId: "task", tasks: [{ threadId: "task", ...importedTaskBaseline() }], importOrigin: { kind: "package" }, importOwner: owner("bot", "a"), ...importedBaselineFields() }],
      rooms: [{ id: "g", name: "Room", section: "Team", bulletin: "hello", memberIds: ["b"], defaultResponder: { kind: "member", botId: "b" }, importOwner: owner("group", "room") }],
      routines: [{ id: "r", name: "Daily", prompt: "go", target: "room-goal", botId: "b", groupId: "g", runOn: "komabot", enabled: false, nextRunAt: null, schedule: { type: "daily", time: "09:00", weekdays: [1] }, durationMinutes: 30, importOwner: owner("routine", "daily") }],
      readSkills: () => [{ name: "skill", enabled: false, content: "content" }],
    } as unknown as RegistryInstallEffects;
    expect(() => verifyRegistryInstallEffects(input)).not.toThrow();
    expect(() => verifyRegistryInstallEffects({ ...input, claims: input.claims.slice(0, 2), routines: [] })).toThrow();
    expect(() => verifyRegistryInstallEffects({ ...input, readSkills: () => [{ name: "skill", enabled: false, content: "changed" }] })).toThrow();
    expect(() => verifyRegistryInstallEffects({ ...input, bots: [{ ...input.bots[0]!, chiefOfStaff: false }] })).toThrow("chief");
    expect(() => verifyRegistryInstallEffects({ ...input, routines: [{ ...input.routines[0]!, botId: "other" }] })).toThrow();
  });
});
