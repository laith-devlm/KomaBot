import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runControlKomaBot } from "../scripts/control-komabot.ts";
import { handleToolCall, request } from "../scripts/mcp-server.ts";
import { InstallJournal } from "./install-journal.ts";
import { hostTimeout } from "./testing/host-timeout.ts";
import { launchRestartableServer } from "./testing/restartable-server.ts";

it("refuses unavailable installed bots and rooms at normal message dispatch", async () => {
  const fixture = await launchRestartableServer();
  const { url, dataDir } = fixture;
  try {
    const bot = async (name: string) => (await runControlKomaBot(["new-bot", "--name", name, "--url", url]) as any).bot;
    const pending = await bot("Pending");
    const missing = await bot("Missing");
    const mismatch = await bot("Mismatch");
    const quarantined = await bot("Quarantined");
    const control = await bot("Control");
    const ordinary = await bot("Ordinary");
    const room = async (name: string, member: any) => (await handleToolCall("create_channel", { name, member_ids: [member.id] }, (path, options) => request(path, options, url)) as any).channel;
    const pendingRoom = await room("Pending room", ordinary);
    const workerRoom = await room("Worker room", pending);
    const controlRoom = await room("Control room", ordinary);
    await fixture.stop();

    const workspace = readFileSync(join(dataDir, "environment-id"), "utf8").trim();
    const journal = new InstallJournal(join(dataDir, "install-journal.json"), workspace);
    const begin = (key: string, kind: string, id: string) => journal.begin({ receiptId: key, receiptDigest: "a".repeat(64), principal: "fixture", idempotencyKey: key, provenance: { source: "local" } }, [{ kind, key, allocatedId: id }]);
    const pendingOp = begin("pending", "bot", pending.id);
    const roomOp = begin("room", "group", pendingRoom.id);
    const absentOp = begin("absent", "bot", "fixture-absent-id");
    const mismatchOp = begin("actual", "bot", mismatch.id);
    journal.commit(mismatchOp.operationId, [{ kind: "bot", id: mismatch.id }]);
    const quarantinedOp = begin("quarantined", "bot", quarantined.id);
    journal.commit(quarantinedOp.operationId, [{ kind: "bot", id: quarantined.id }]);
    journal.quarantine(quarantinedOp.operationId, { reason: "revoked", evidenceDigest: "b".repeat(64) });
    const controlOp = begin("control", "bot", control.id);
    journal.commit(controlOp.operationId, [{ kind: "bot", id: control.id }]);
    const owner = (installId: string, kind: string, key: string) => ({ installId, kind, key, journalManaged: true });
    const botsPath = join(dataDir, "bots.json");
    const bots = JSON.parse(readFileSync(botsPath, "utf8"));
    for (const [id, marker] of [
      [pending.id, owner(pendingOp.operationId, "bot", "pending")],
      [missing.id, owner(randomUUID(), "bot", "missing")],
      [mismatch.id, owner(mismatchOp.operationId, "bot", "wrong")],
      [control.id, owner(controlOp.operationId, "bot", "control")],
      [quarantined.id, owner(quarantinedOp.operationId, "bot", "quarantined")],
    ] as const) bots.find((b: any) => b.id === id).importOwner = marker;
    writeFileSync(botsPath, JSON.stringify(bots));
    const groupsPath = join(dataDir, "groups.json");
    const groups = JSON.parse(readFileSync(groupsPath, "utf8"));
    groups.find((g: any) => g.id === pendingRoom.id).importOwner = owner(roomOp.operationId, "group", "room");
    writeFileSync(groupsPath, JSON.stringify(groups));
    await fixture.start();

    const dump = join(dataDir, "fake-claude-dump.json");
    const listed = await request("/api/bots", {}, url) as any;
    for (const target of [pending, missing, mismatch, quarantined]) {
      expect(listed.bots.some((item: any) => item.id === target.id)).toBe(false);
      const response = await fetch(`${url}/api/bots/${target.id}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Hello" }) });
      expect(response.status).toBe(404);
      expect((await fetch(`${url}/api/threads/${target.activeTaskId}/messages`)).status).toBe(404);
      expect(existsSync(dump)).toBe(false);
    }
    expect(listed.bots.some((item: any) => item.id === control.id)).toBe(true);
    expect(listed.bots.some((item: any) => item.id === ordinary.id)).toBe(true);
    for (const target of [pendingRoom, workerRoom]) {
      const response = await fetch(`${url}/api/groups/${target.id}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Hello" }) });
      expect(response.status).toBe(404);
      expect((await fetch(`${url}/api/threads/${target.activeTaskId}/messages`)).status).toBe(404);
      expect(existsSync(dump)).toBe(false);
    }
    expect((await fetch(`${url}/api/threads/${controlRoom.activeTaskId}/messages`)).status).toBe(200);
    expect(journal.get(pendingOp.operationId)?.state).toBe("rollback-pending");
    expect(journal.get(roomOp.operationId)?.state).toBe("rollback-pending");
    expect(journal.get(absentOp.operationId)?.state).toBe("rolled-back");
    expect(journal.get(controlOp.operationId)?.state).toBe("committed");
    expect(journal.get(quarantinedOp.operationId)).toMatchObject({ state: "committed", quarantine: { reason: "revoked" } });
    const persistedBots = JSON.parse(readFileSync(botsPath, "utf8"));
    expect(persistedBots.find((item: any) => item.id === pending.id).importOwner).toEqual(owner(pendingOp.operationId, "bot", "pending"));
    await fixture.stop();
    await fixture.start();
    expect(journal.get(pendingOp.operationId)?.state).toBe("rollback-pending");
    expect(journal.get(absentOp.operationId)?.state).toBe("rolled-back");
    expect((await fetch(`${url}/api/threads/${pending.activeTaskId}/messages`)).status).toBe(404);
    expect((await fetch(`${url}/api/threads/${quarantined.activeTaskId}/messages`)).status).toBe(404);
    expect(JSON.parse(readFileSync(botsPath, "utf8")).find((item: any) => item.id === quarantined.id).importOwner).toEqual(owner(quarantinedOp.operationId, "bot", "quarantined"));
    expect((await fetch(`${url}/api/threads/${controlRoom.activeTaskId}/messages`)).status).toBe(200);
    expect(existsSync(dump)).toBe(false);
    const response = await fetch(`${url}/api/bots/${control.id}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Control hello" }) });
    expect(response.status).toBe(202);
    await expect.poll(() => existsSync(dump) && readFileSync(dump, "utf8").includes("Control hello"), { timeout: hostTimeout(30_000) }).toBe(true);
  } finally {
    await fixture.close();
  }
}, hostTimeout(120_000));
