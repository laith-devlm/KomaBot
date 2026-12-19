import { describe, expect, it } from "vitest";
import { installAvailability, installFrameAvailable, recordMayRegisterSection, routineInstallAvailable } from "./install-availability.ts";
import type { InstallRecord } from "./install-journal.ts";

const operationId = "3f7b00e0-cbde-4c8a-808d-b21852777ceb";
const record = { id: "bot-1", importOwner: { installId: operationId, kind: "bot", key: "lead", journalManaged: true as const } };
const committed: InstallRecord = { operationId, workspace: "ws", receiptId: "receipt", receiptDigest: "a".repeat(64), principal: "p", idempotencyKey: "key", provenance: { source: "local" }, state: "committed", createdAt: 1, updatedAt: 1, claims: [{ kind: "bot", key: "lead", allocatedId: "bot-1", resolved: false }], result: [{ kind: "bot", id: "bot-1" }] };

describe("install availability", () => {
  it("allows ordinary and legacy records without journal access", () => {
    const fail = () => { throw new Error("not called"); };
    expect(installAvailability({ id: "x" }, "bot", fail)).toBe("available");
    expect(installAvailability({ ...record, importOwner: { ...record.importOwner, journalManaged: undefined } }, "bot", fail)).toBe("available");
  });
  it("checks the routine, bot and room independently while allowing ordinary records", () => {
    const managed = (kind: "routine" | "bot" | "group") => ({ id: kind, importOwner: { installId: operationId, kind, key: kind, journalManaged: true as const } });
    const claims = (["routine", "bot", "group"] as const).map((kind) => ({ kind, key: kind, allocatedId: kind, resolved: false }));
    const store = { bot: () => managed("bot"), group: () => managed("group") };
    expect(routineInstallAvailable(managed("routine"), { botId: "bot", groupId: "group" }, store, () => ({ ...committed, claims }))).toBe(true);
    for (const kind of ["routine", "bot", "group"] as const) {
      expect(routineInstallAvailable(managed("routine"), { botId: "bot", groupId: "group" }, store, () => ({ ...committed, claims: claims.filter((claim) => claim.kind !== kind) }))).toBe(false);
    }
    expect(routineInstallAvailable({ id: "ordinary" }, { botId: "bot" }, { bot: () => ({ id: "bot" }), group: () => undefined }, () => undefined)).toBe(true);
  });
  it("filters bot and room frames before buffering but leaves unrelated frames alone", () => {
    const room = { id: "room", importOwner: { ...record.importOwner, kind: "group", key: "room" } };
    const store = { bot: (id: string) => id === record.id ? record : { id }, group: () => room };
    const lookup = () => { throw new Error("disk"); };
    expect(installFrameAvailable({ kind: "bot", bot: { id: record.id } }, store, lookup)).toBe(false);
    expect(installFrameAvailable({ kind: "group", group: { id: room.id } }, store, lookup)).toBe(false);
    expect(installFrameAvailable({ kind: "bot", bot: { id: "ordinary" } }, store, lookup)).toBe(true);
    expect(installFrameAvailable({ kind: "bot", bot: { id: record.id } }, store, () => committed)).toBe(true);
    expect(installFrameAvailable({ kind: "message" }, store, lookup)).toBe(true);
  });
  it("fences section registration on either brief evidence and fails closed on lookup errors", () => {
    expect(recordMayRegisterSection(record, "bot", () => committed)).toBe(true);
    expect(recordMayRegisterSection(record, "bot", () => ({ ...committed, sectionBrief: { section: "Team", digest: "a".repeat(64) } }))).toBe(false);
    expect(recordMayRegisterSection(record, "bot", () => ({ ...committed, claims: [...committed.claims, { kind: "section-brief", key: "legacy", allocatedId: "other", resolved: false }] }))).toBe(false);
    expect(recordMayRegisterSection(record, "bot", () => { throw new Error("disk"); })).toBe(false);
  });
  it("requires a committed matching claim", () => {
    expect(installAvailability(record, "bot", () => committed)).toBe("available");
    expect(installAvailability(record, "bot", () => undefined)).toBe("missing");
    expect(installAvailability(record, "bot", () => { throw new Error("disk"); })).toBe("unavailable");
    for (const state of ["installing", "rollback-pending", "rolled-back"] as const) expect(installAvailability(record, "bot", () => ({ ...committed, state }))).toBe(state);
    expect(installAvailability(record, "group", () => committed)).toBe("wrong-claim");
    for (const claim of [{ kind: "group", key: "lead", allocatedId: "bot-1", resolved: false }, { kind: "bot", key: "other", allocatedId: "bot-1", resolved: false }, { kind: "bot", key: "lead", allocatedId: "other", resolved: false }]) expect(installAvailability(record, "bot", () => ({ ...committed, claims: [claim] }))).toBe("wrong-claim");
    expect(installAvailability(record, "bot", () => ({ ...committed, operationId: "other" }))).toBe("wrong-claim");
  });
});
