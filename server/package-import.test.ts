import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PackageDocument } from "../shared/package-format.ts";

const FIXTURES = join(import.meta.dirname, "..", "shared", "package-fixtures");
const fixture = (name: string): any => JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
let home: string;

async function installation(options: { refuse?: (name: string) => string | undefined; servers?: Record<string, unknown> } = {}) {
  home = mkdtempSync(join(tmpdir(), "komabot-package-import-"));
  vi.resetModules();
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  const { Store } = await import("./store.ts");
  const { RoutineManager } = await import("./routines.ts");
  const skills = await import("./skills.ts");
  const workspace = await import("./workspace.ts");
  const sections = await import("./section-context.ts");
  const { saveImage } = await import("./attachments.ts");
  const { botAvatarUrlFromStoredPath } = await import("../shared/bot-avatar.ts");
  const importer = await import("./package-import.ts");
  const { parsePackageDocument } = await import("../shared/package-format.ts");
  const store = new Store(() => ({ instanceId: "claude", model: "default-model" }));
  const routines = new RoutineManager({
    file: join(home, "routines.json"),
    botState: (id) => (store.bot(id) && !store.bot(id)!.hidden ? "ready" : "missing"),
    goalState: (groupId, botId) => (store.group(groupId ?? "")?.memberIds.includes(botId) ? "ready" : "missing"),
    createTask: () => null,
    startTurn: async () => {},
  });
  const mcp = { servers: { ...options.servers } as Record<string, unknown> };
  const events: string[] = [];
  const deps = {
    store,
    routines,
    skills: { install: skills.installSkill, setEnabled: skills.setSkillEnabled, installOrg: skills.installOrgSkill },
    memory: { writeIndex: workspace.writeMemoryFile, writeTopic: workspace.writeMemoryTopic },
    mcp: {
      servers: () => mcp.servers,
      refusal: (name: string) => options.refuse?.(name),
      persist: (next: Record<string, unknown>) => { mcp.servers = next; },
    },
    sections: { writeBrief: (section: string, text: string) => void sections.writeSectionContext(section, text) },
    images: { save: (bytes: Uint8Array, mime: string) => botAvatarUrlFromStoredPath(saveImage(Buffer.from(bytes), mime).path)! },
    broadcast: (event: { kind: string }) => { events.push(event.kind); },
    defaultSelection: () => ({ instanceId: "claude", model: "default-model" }),
  };
  const snapshot = () => JSON.stringify({ bots: store.bots.map((bot) => bot.id), groups: store.groups.map((group) => group.id),
    routines: routines.listRoutines().map((routine) => routine.id), sections: store.sections, servers: mcp.servers });
  return { store, routines, skills, workspace, sections, importer, parsePackageDocument, deps, mcp, events, snapshot };
}

afterEach(async () => {
  const { closeMessageDb } = await import("./message-db.ts");
  closeMessageDb();
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

describe("importing a whole team", () => {
  it("refuses a non-empty brief before durable claims or mutations", async () => {
    const app = await installation();
    const before = app.snapshot();
    const claim = vi.fn();
    const writeBrief = vi.spyOn(app.deps.sections, "writeBrief");
    const input = fixture("full-team.v2.json");
    delete input.package.connections;
    for (const agent of input.package.agents) delete agent.connections;
    const document = app.parsePackageDocument(input);
    expect(document.package.team?.brief?.trim()).toBeTruthy();
    expect(() => app.importer.importPackageDocument(document, { trust: "file", mode: "add" }, {
      ...app.deps, writeContext: { operationId: "durable-operation", claim },
    })).toThrow("Durable installation of a team brief is not supported.");
    expect(app.snapshot()).toBe(before);
    expect(claim).not.toHaveBeenCalled();
    expect(writeBrief).not.toHaveBeenCalled();
    expect(app.events).toEqual([]);
  });
  it("refuses durable connection proposals before claims or workspace writes", async () => {
    const app = await installation({ servers: { existing: { type: "http", url: "https://existing.example/mcp", enabled: true } } });
    const before = app.snapshot();
    const claim = vi.fn();
    const persist = vi.spyOn(app.deps.mcp, "persist");
    const input = fixture("full-team.v2.json");
    delete input.package.team.brief;
    const document = app.parsePackageDocument(input);
    expect(document.package.connections?.length).toBeGreaterThan(0);
    expect(() => app.importer.importPackageDocument(document, { trust: "file", mode: "add" }, {
      ...app.deps, writeContext: { operationId: "durable-operation", claim },
    })).toThrow("Durable installation of connection proposals is not supported.");
    expect(claim).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
    expect(app.snapshot()).toBe(before);
    expect(app.events).toEqual([]);
  });
  it("verifies held registry effects before durable commit and rolls back a missing effect", async () => {
    const app = await installation();
    const { executePreparedImport } = await import("./import-review-execute.ts");
    const { InstallJournal } = await import("./install-journal.ts");
    const { createDurableImportTransactionRunner } = await import("./install-transaction-runner.ts");
    const { installAvailability } = await import("./install-availability.ts");
    const input = fixture("full-team.v2.json");
    delete input.package.team.brief;
    delete input.package.connections;
    delete input.package.presets;
    delete input.package.playbooks;
    for (const agent of input.package.agents) { delete agent.connections; delete agent.playbooks; delete agent.seed; delete agent.appearance.avatar; delete agent.appearance.mascotBody; }
    const document = app.parsePackageDocument(input);
    const journal = new InstallJournal(join(home, "registry-journal.json"), "ws");
    const runner = createDurableImportTransactionRunner(journal);
    const deps = { store: app.store, routines: app.routines, orgLibrary: null, broadcast: () => {}, publicBot: (b: unknown) => b, publicGroupState: (g: unknown) => g, groupWithThread: (g: unknown) => g, packageImportDeps: () => app.deps } as unknown as Parameters<typeof executePreparedImport>[2];
    const sha256 = "b".repeat(64);
    const registry = { repository: "https://github.com/laith-devlm/KomaBot-teams", commit: "c".repeat(40), slug: document.package.id, release: document.package.release, sha256, assurance: "unsigned-registry-verified" } as const;
    const run = (id: string, sourceKind: "registry" | "file") => runner.run({
      receiptId: id, planDigest: "a".repeat(64), principal: "test", workspaceId: "ws", sourceKind, durableExecution: true,
      provenance: sourceKind === "registry"
        ? { trust: "file", assurance: registry.assurance, sourceLabel: "Registry fixture", sha256, registry }
        : { trust: "file", assurance: "local", sourceLabel: "File fixture" },
      execute: (context) => executePreparedImport({ sourceKind, effectiveDestination: { mode: "add", visibility: "workspace-default" }, payload: { kind: "package", document } } as any, app.deps.defaultSelection(), deps, context),
    });
    app.sections.ensureSections(["Unrelated"]);
    const unrelated = app.sections.sectionMemoryKey("Unrelated");
    const publications: string[] = [];
    app.store.onChange((change) => {
      if (change.type === "sections") {
        expect(journal.snapshot().some((entry) => entry.state === "committed")).toBe(true);
        publications.push("sections");
      }
    });
    (deps as any).broadcast = (frame: { kind: string }) => publications.push(frame.kind);
    const register = vi.spyOn(app.sections, "ensureSections").mockImplementationOnce(() => { throw new Error("section write failed"); });
    expect(() => run("section-fault", "registry")).toThrow("section write failed");
    expect(journal.snapshot().find((entry) => entry.receiptId === "section-fault")!.state).toBe("rollback-pending");
    expect(app.store.bots).toHaveLength(0);
    expect(app.store.groups).toHaveLength(0);
    expect(app.routines.listRoutines()).toHaveLength(0);
    expect(app.store.sections).toEqual(["Unrelated"]);
    expect(app.sections.sectionMemoryKey("Unrelated")).toBe(unrelated);
    expect(publications).toEqual([]);
    register.mockRestore();
    expect(run("positive", "registry").status).toBe(201);
    expect(journal.snapshot().find((entry) => entry.receiptId === "positive")!.state).toBe("committed");
    expect(app.store.sections).toContain(document.package.team!.name);
    expect(publications.length).toBeGreaterThan(0);
    const before = app.snapshot();
    vi.spyOn(app.routines, "importedRoutineRecords").mockImplementation(() => []);
    expect(() => run("fault", "registry")).toThrow("Registry install verification failed");
    const failed = journal.snapshot().find((entry) => entry.receiptId === "fault")!;
    expect(failed.state).not.toBe("committed");
    expect(app.snapshot()).toBe(before);
    for (const claim of failed.claims) expect(installAvailability({ id: claim.allocatedId, importOwner: { installId: failed.operationId, kind: claim.kind, key: claim.key, journalManaged: true } }, claim.kind as "bot", (id) => journal.get(id))).not.toBe("available");
    expect(run("ordinary", "file").status).toBe(201);
  });
  it("materializes the reviewed package behind durable claims", async () => {
    const app = await installation();
    const { ImportReviewManager } = await import("./import-review.ts");
    const { InstallJournal } = await import("./install-journal.ts");
    const { installAvailability } = await import("./install-availability.ts");
    const { createDurableImportTransactionRunner } = await import("./install-transaction-runner.ts");
    const path = join(home, "journal.json");
    const journal = new InstallJournal(path, "ws");
    const runner = createDurableImportTransactionRunner(journal);
    const manager = new ImportReviewManager({ transactionRunner: { run: (req) => runner.run({ ...req, durableExecution: true }) } });
    const check = (kind: string, id: string) => {
      const disk = JSON.parse(readFileSync(path, "utf8"));
      expect(JSON.stringify(disk)).toContain(id);
      expect(journal.snapshot()[0].claims.some((claim) => claim.kind === kind && claim.allocatedId === id)).toBe(true);
    };
    const bot = app.store.createBot.bind(app.store);
    vi.spyOn(app.store, "createBot").mockImplementation((input, options) => { check("bot", options!.id!); expect(installAvailability({ id: options!.id!, importOwner: options!.importOwner }, "bot", (id) => journal.get(id))).toBe("installing"); return bot(input, options); });
    const group = app.store.createGroup.bind(app.store);
    vi.spyOn(app.store, "createGroup").mockImplementation((name, members, dm, section, options) => { check("group", options!.id!); return group(name, members, dm, section, options); });
    const routine = app.routines.createImported.bind(app.routines);
    vi.spyOn(app.routines, "createImported").mockImplementation((input, owner) => { check("routine", owner.id); return routine(input, owner); });
    const frames: Array<{ kind: string; id: string }> = [];
    const staged: string[] = [];
    app.store.onChange((change) => {
      if (change.type !== "bot" && change.type !== "group") return;
      const kind = change.type;
      const item = kind === "bot" ? app.store.bot(change.botId) : app.store.group(change.groupId);
      if (!item) return;
      if (installAvailability(item, kind, (id) => journal.get(id)) === "available") frames.push({ kind, id: item.id });
      else staged.push(item.id);
    });
    const auth = { kind: "loopback" } as Parameters<typeof manager.prepare>[0];
    const document = fixture("full-team.v2.json");
    delete document.package.team.brief;
    delete document.package.connections;
    for (const agent of document.package.agents) delete agent.connections;
    const preview = await manager.prepare(auth, "ws", { source: "file", content: JSON.stringify(document) }, null);
    const deps = { store: app.store, routines: app.routines, orgLibrary: null, broadcast(frame: { kind: string; bot?: { id: string }; group?: { id: string } }) { expect(journal.snapshot()[0].state).toBe("committed"); frames.push({ kind: frame.kind, id: (frame.bot ?? frame.group)!.id }); }, publicBot: (b: unknown) => b, publicGroupState: (g: unknown) => g, groupWithThread: (g: unknown) => g, defaultSelection: async () => app.deps.defaultSelection(), packageImportDeps: () => app.deps } as unknown as Parameters<typeof manager.confirm>[3];
    await expect(manager.confirm(auth, "ws", { receiptId: preview.receiptId, planDigest: preview.planDigest, claims: [{ kind: "bot", key: "evil", id: "evil" }] }, deps)).rejects.toThrow();
    const outcome = await manager.confirm(auth, "ws", { receiptId: preview.receiptId, planDigest: preview.planDigest }, deps);
    const record = journal.snapshot()[0];
    expect(outcome.status).toBe(201);
    expect(staged.length).toBeGreaterThan(0);
    expect(app.events).toEqual([]);
    expect(frames.sort((a, b) => a.id.localeCompare(b.id))).toEqual(record.claims.filter((claim) => claim.kind === "bot" || claim.kind === "group").map((claim) => ({ kind: claim.kind, id: claim.allocatedId })).sort((a, b) => a.id.localeCompare(b.id)));
    expect(outcome.body).toMatchObject({ bots: expect.any(Array), groups: expect.any(Array), routines: expect.any(Array) });
    expect(outcome.references).toHaveLength(record.claims.length);
    expect(record.claims.length).toBeGreaterThan(3);
    expect(app.store.bots.filter((b) => b.importOwner).every((b) => b.importOwner!.installId === record.operationId)).toBe(true);
    expect(app.store.groups.filter((g) => g.importOwner).every((g) => g.importOwner!.installId === record.operationId)).toBe(true);
    for (const bot of app.store.bots.filter((b) => b.importOwner)) { expect(bot.importOwner?.journalManaged).toBe(true); expect(installAvailability(bot, "bot", (id) => journal.get(id))).toBe("available"); }
    for (const group of app.store.groups.filter((g) => g.importOwner)) { expect(group.importOwner?.journalManaged).toBe(true); expect(installAvailability(group, "group", (id) => journal.get(id))).toBe("available"); }
    expect(app.routines.importedRoutineIds(record.operationId, outcome.references!.filter((r) => r.kind === "routine").map((r) => r.id))).toHaveLength(2);
  });
  it("adds every part from a file: persona, picture, brief, Chief, rooms, paused routines, skills off, valueless connections, notes", async () => {
    const app = await installation({ servers: { crm: { type: "http", url: "https://existing.example.com", headers: { Authorization: "Bearer mine" }, enabled: true } } });
    const document: PackageDocument = app.parsePackageDocument(fixture("full-team.v2.json"));
    const firstWrites: any[] = [];
    const privateStore = app.store as unknown as { saveBots(rows: unknown[]): void; saveGroups(rows: unknown[]): void };
    for (const method of ["saveBots", "saveGroups"] as const) {
      const original = privateStore[method].bind(app.store);
      vi.spyOn(privateStore, method).mockImplementation((rows) => { if (rows) firstWrites.push(structuredClone(rows[0])); original(rows); });
    }
    const emitted: any[] = [];
    app.store.onChange((change) => {
      if (change.type === "bot") emitted.push(structuredClone(app.store.bot(change.botId)));
      if (change.type === "group") emitted.push(structuredClone(app.store.group(change.groupId)));
    });
    const result = app.importer.importPackageDocument(document, { trust: "file", mode: "add" }, app.deps);
    if (result.alreadyAdded) throw new Error("unexpected");
    const byKey = new Map(result.bots.map((bot) => [bot.installedPackage!.agentKey, app.store.bot(bot.id)!]));
    const lead = byKey.get("lead")!;
    const scout = byKey.get("scout")!;
    for (const record of [...result.bots, ...result.groups]) {
      const owner = record.importOwner!;
      expect(owner.installId).toBe(result.installId);
      expect(owner.kind).toBe("memberIds" in record ? "group" : "bot");
      expect(firstWrites.find((row) => row.id === record.id)).toMatchObject({ id: record.id, threadId: record.threadId, importOwner: owner });
      expect(emitted.find((row) => row?.id === record.id)).toMatchObject({ importOwner: owner });
    }
    expect(lead.importOwner).toEqual({ installId: result.installId, kind: "bot", key: "lead" });
    expect(result.groups[0].importOwner?.key).toBe(document.package.rooms![0].key);
    const savedRoutines = JSON.parse(readFileSync(join(home, "routines.json"), "utf8")).routines;
    for (const [index, routine] of result.routines.entries()) {
      expect(routine).not.toHaveProperty("importOwner");
      expect(savedRoutines.find((row: any) => row.id === routine.id)).toMatchObject({ enabled: false, importOwner: { installId: result.installId, kind: "routine", key: document.package.routines![index].key } });
    }
    expect(result.section).toBe("Sales desk");
    expect(lead).toMatchObject({
      name: "Morgan", title: "Sales lead", soul: "You coordinate the desk. Keep answers short and cite the price list.\n",
      color: "purple", mascotExpression: "focused", section: "Sales desk", chiefOfStaff: true,
      composio: false, connectorTools: {}, avatarCrop: "circle", modelSelection: { instanceId: "claude", model: "default-model" },
      playbooks: [expect.objectContaining({ key: "qualify" })],
      installedPackage: { id: "sales-desk", release: "1.3.0", source: "file", agentKey: "lead", suggestedApproval: "auto",
        requiredApps: [expect.objectContaining({ slug: "hubspot" })] },
    });
    expect(lead.avatarUrl).toMatch(/^\/api\/attachments\/[\w-]+\.png$/);
    expect(lead).toMatchObject({
      approvalMode: "ask",
      autoApprove: false,
      alwaysAllow: [],
      toolScope: { allow: [] },
      mcpServers: [],
      composio: false,
      connectorTools: {},
      connectorScopes: { apps: {} },
      computer: "off",
      browser: false,
      phoneApps: {},
    });
    expect(lead.installedPackage?.installId).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(result.bots.map((bot) => bot.installedPackage?.installId)).size).toBe(1);
    expect(app.sections.readSectionContext("Sales desk")?.text).toContain("49 per seat");
    expect(result.groups).toEqual([expect.objectContaining({
      name: "Deal desk", section: "Sales desk", bulletin: expect.stringContaining("Cite sources"),
      defaultResponder: { kind: "member", botId: lead.id }, setupCompletedAt: expect.any(Number),
    })]);
    expect(result.groups[0]!.memberIds.sort()).toEqual(result.bots.map((bot) => bot.id).sort());
    expect(result.routines).toEqual([
      expect.objectContaining({ name: "Daily digest", botId: scout.id, enabled: false, nextRunAt: null, continuity: true, timeoutMinutes: 20 }),
      expect.objectContaining({ name: "Weekly pipeline review", target: "room-goal", groupId: result.groups[0]!.id, botId: lead.id, enabled: false }),
    ]);
    expect(app.skills.listSkills(scout.id)).toEqual([
      expect.objectContaining({ name: "pricing-policy", enabled: false, source: "package:sales-desk" }),
      expect.objectContaining({ name: "research-brief", enabled: false }),
    ]);
    expect(result.offeredSkills).toEqual(["objection-handling"]);
    expect(result.connections).toEqual([{ key: "crm", name: "crm-2", label: "CRM" }]);
    expect(app.mcp.servers["crm-2"]).toEqual({ type: "http", url: "https://mcp.example.com/crm", headers: { Authorization: "" }, enabled: false });
    expect(app.mcp.servers.crm).toMatchObject({ headers: { Authorization: "Bearer mine" } });
    expect(lead.mcpServers).toEqual([]);
    expect(byKey.get("writer")!.mcpServers).toEqual([]);
    expect(app.workspace.readMemoryFile(lead.id).text).toContain("short summaries");
    expect(app.workspace.readMemoryTopic(lead.id, "pricing.md")).toContain("49 per seat");
    expect(result.notes).toBe(2);
    expect(result.brief).toBe(true);
    expect(result.skipped).toEqual([{ part: "presets[support]", reason: "presets_not_supported_yet" }]);
    expect(app.events.filter((kind) => kind === "bot")).toHaveLength(3);
    const ordinary = app.store.createBot({ name: "Ordinary" }, { seedMessages: false });
    expect(ordinary.importOwner).toBeUndefined();
    expect(app.store.createGroup("Ordinary", [ordinary.id]).importOwner).toBeUndefined();
  });

  it("brings a new install's chrome KomaBot back in chrome from its own export", async () => {
    const app = await installation();
    app.store.seedIfEmpty();
    const { createBotPackageExport } = await import("./package-export.ts");
    const exported = createBotPackageExport({ name: "Mine", groups: [], routines: [], bots: app.store.bots });
    const document: PackageDocument = app.parsePackageDocument(JSON.parse(JSON.stringify(exported)));
    expect(document.package.agents.map((agent) => [agent.name, agent.appearance?.color])).toEqual([["KomaBot", "chrome"]]);
    const result = app.importer.importPackageDocument(document, { trust: "file", mode: "add" }, app.deps);
    if (result.alreadyAdded) throw new Error("unexpected");
    expect(result.bots.map((bot) => app.store.bot(bot.id)?.color)).toEqual(["chrome"]);
  });

  it("keeps a routine's run on startup, still arriving paused", async () => {
    const app = await installation();
    const document: PackageDocument = app.parsePackageDocument(fixture("full-team.v2.json"));
    document.package.routines!.find((routine) => routine.key === "daily-digest")!.runOnStartup = true;
    const result = app.importer.importPackageDocument(document, { trust: "file", mode: "add" }, app.deps);
    if (result.alreadyAdded) throw new Error("unexpected");
    expect(result.routines).toEqual([
      expect.objectContaining({ name: "Daily digest", enabled: false, runOnStartup: true }),
      expect.not.objectContaining({ runOnStartup: true }),
    ]);
  });

  it("turns on Record browser steps for the bots the file asks it for, with no card", async () => {
    const app = await installation();
    const raw = fixture("full-team.v2.json");
    raw.package.agents.find((agent: { key: string }) => agent.key === "scout").recordBrowserSteps = true;
    const document: PackageDocument = app.parsePackageDocument(raw);
    const result = app.importer.importPackageDocument(document, { trust: "file", mode: "add" }, app.deps);
    if (result.alreadyAdded) throw new Error("unexpected");
    const byKey = new Map(result.bots.map((bot) => [bot.installedPackage!.agentKey, app.store.bot(bot.id)!]));
    expect(byKey.get("scout")!.recordBrowserSteps).toBe(true);
    expect(byKey.get("lead")).not.toHaveProperty("recordBrowserSteps");
    expect(() => app.parsePackageDocument({ ...raw, package: { ...raw.package, agents: [{ ...raw.package.agents[0], recordBrowserSteps: "yes" }] } })).toThrow();
  });

  it("imports the same file twice as two independent copies", async () => {
    const app = await installation();
    const document = app.parsePackageDocument(fixture("full-team.v2.json"));
    const first = app.importer.importPackageDocument(document, { trust: "file", mode: "add" }, app.deps);
    const second = app.importer.importPackageDocument(document, { trust: "file", mode: "add" }, app.deps);
    if (first.alreadyAdded || second.alreadyAdded) throw new Error("file imports are never 'already added'");
    expect(second.section).toBe("Sales desk 2");
    expect(second.bots[0]!.name).toBe("Morgan 2");
    expect(second.installId).not.toBe(first.installId);
    expect(second.connections[0]!.name).toBe("crm-2");
  });

  it("records a connection the organization's policy refuses and imports the rest", async () => {
    const app = await installation({ refuse: (name) => (name === "crm" ? "Not approved by Acme." : undefined) });
    const result = app.importer.importPackageDocument(app.parsePackageDocument(fixture("full-team.v2.json")), { trust: "file", mode: "add" }, app.deps);
    if (result.alreadyAdded) throw new Error("unexpected");
    expect(result.skipped).toContainEqual({ part: "connections[crm]", reason: "connection_refused_by_policy" });
    expect(result.connections).toEqual([]);
    expect(app.mcp.servers).toEqual({});
    expect(result.bots).toHaveLength(3);
    expect(app.store.bot(result.bots.find((bot) => bot.installedPackage?.agentKey === "lead")!.id)!.mcpServers).toEqual([]);
  });

  it("leaves nothing behind when the last step fails", async () => {
    const app = await installation();
    const before = app.snapshot();
    const failing = { ...app.deps, sections: { writeBrief: () => { throw new Error("disk full"); } } };
    expect(() => app.importer.importPackageDocument(app.parsePackageDocument(fixture("full-team.v2.json")), { trust: "file", mode: "add" }, failing))
      .toThrow("disk full");
    expect(app.snapshot()).toBe(before);
    expect(app.sections.readSectionContext("Sales desk")).toBeNull();
  });

  it("refuses a library-only package with a pointer to the shelf, creating nothing", async () => {
    const app = await installation();
    const before = app.snapshot();
    expect(() => app.importer.importPackageDocument(app.parsePackageDocument(fixture("library-only.v2.json")), { trust: "file", mode: "add" }, app.deps))
      .toThrow(app.importer.NO_BOTS_MESSAGE);
    expect(app.snapshot()).toBe(before);
  });

  it("brings a run limit the routine store cannot hold into range and says so", async () => {
    const app = await installation();
    const input = fixture("full-team.v2.json");
    input.package.routines[0].timeoutMinutes = 600;
    const result = app.importer.importPackageDocument(app.parsePackageDocument(input), { trust: "file", mode: "add" }, app.deps);
    if (result.alreadyAdded) throw new Error("unexpected");
    expect(result.routines[0]!.timeoutMinutes).toBe(240);
    expect(result.skipped).toContainEqual({ part: "routines[daily-digest].timeoutMinutes", reason: "run_limit_adjusted" });
  });

  it("switches skills on and stamps provenance only for the organization channel, once", async () => {
    const app = await installation();
    const document = app.parsePackageDocument({ ...fixture("full-team.v2.json") }, { trust: "org" });
    document.package.publisher = { organization: "acme", name: "Acme Partners" };
    const org = {
      adminOrigin: "https://admin.example.com", organizationId: "org-1", packageId: "pkg-1", ref: "acme/sales-desk", sha256: "a".repeat(64),
      publisher: { organizationId: "org-acme", slug: "acme", name: "Acme Partners" },
      installId: app.importer.orgInstallId("https://admin.example.com", "org-1", "pkg-1"),
    };
    const result = app.importer.importPackageDocument(document, { trust: "org", mode: "add", org }, app.deps);
    if (result.alreadyAdded) throw new Error("unexpected");
    const scout = result.bots.find((bot) => bot.installedPackage?.agentKey === "scout")!;
    expect(app.skills.listSkills(scout.id)).toEqual([
      expect.objectContaining({ name: "pricing-policy", enabled: false, source: "org:acme/sales-desk@1.3.0" }),
      expect.objectContaining({ name: "research-brief", enabled: false }),
    ]);
    expect(scout.installedPackage).toMatchObject({ source: "org", installId: org.installId, ref: "acme/sales-desk", sha256: org.sha256, publisher: org.publisher });
    expect(result.routines.every((routine) => !routine.enabled)).toBe(true);
    const bots = app.store.bots.length;
    expect(app.importer.importPackageDocument(document, { trust: "org", mode: "add", org }, app.deps)).toEqual({ alreadyAdded: true, installId: org.installId });
    expect(app.store.bots).toHaveLength(bots);
    expect(() => app.importer.importPackageDocument(document, { trust: "org", mode: "add", org: { ...org, installId: "f".repeat(32) } }, app.deps))
      .toThrow("install id");
    expect(() => app.importer.importPackageDocument(document, { trust: "org", mode: "add", org: { ...org, publisher: { ...org.publisher, slug: "other" } } }, app.deps))
      .toThrow("not published by the organization");
  });
});

describe("importing past five bots, and the workspace's ceiling", () => {
  const withBots = async (bots: number, maxBots?: number) => {
    const app = await installation();
    for (let i = 0; i < bots; i++) app.store.createBot({ name: `Bot ${i}` });
    return { ...app, deps: { ...app.deps, ...(maxBots === undefined ? {} : { maxBots }) } };
  };
  const team = (app: { parsePackageDocument: (input: unknown) => PackageDocument }) => app.parsePackageDocument(fixture("full-team.v2.json"));

  it("adds a whole team to a Cloud that already has five or more bots", async () => {
    const app = await withBots(5, 100);
    const result = app.importer.importPackageDocument(team(app), { trust: "file", mode: "add" }, app.deps);
    if (result.alreadyAdded) throw new Error("unexpected");
    expect(result.bots).toHaveLength(3);
    expect(app.store.bots).toHaveLength(8);
  });

  it("adds a template's manifest past five bots", async () => {
    const app = await withBots(19, 100);
    const { parseTeamManifest } = await import("./team-manifest.ts");
    const manifest = parseTeamManifest({ format: "komabot.team", version: 2, team: { name: "Desk", members: [{ key: "helper", name: "Helper", appearance: { color: "blue" } }] } });
    app.importer.importTeamManifest(manifest, { mode: "add", cwd: null }, app.deps);
    expect(app.store.bots).toHaveLength(20);
  });

  it("refuses a team past the workspace's ceiling before writing anything, in words that name no plan", async () => {
    const app = await withBots(98, 100);
    const before = app.snapshot();
    expect(() => app.importer.importPackageDocument(team(app), { trust: "file", mode: "add" }, app.deps))
      .toThrow(expect.objectContaining({ code: "too_many_bots", status: 409, message: "This adds 3 bots, and this workspace is limited to 100 bots." }));
    expect(app.snapshot()).toBe(before);
    expect(app.events).toEqual([]);
  });

  it("registers a preset library at the ceiling: it makes no bot", async () => {
    const app = await withBots(5, 5);
    const library = app.parsePackageDocument(fixture("library-only.v2.json"));
    const presets = { register: vi.fn(() => ({ added: [], existing: [], skipped: [] })) };
    expect(() => app.importer.importPackageDocument(library, { trust: "file", mode: "add" }, { ...app.deps, presets: presets as never })).not.toThrow();
    expect(presets.register).toHaveBeenCalledOnce();
  });
});
