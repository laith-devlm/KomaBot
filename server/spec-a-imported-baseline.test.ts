import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { parsePackageDocument } from "../shared/package-format.ts";
import { parseTeamBackup } from "../shared/team-backup.ts";
import { GROK_EXPORT_FORMAT, grokMovePlan, parseGrokExport } from "../shared/grok-import.ts";
import { createChiefNotices } from "./host/chief-notices.ts";
import { createDelegatedLevel } from "./host/delegated-level.ts";
import { json, readBody } from "./harness/http.ts";
import { isProtectedImport } from "./imported-baseline.ts";
import { createBotCreateRoutes } from "./routes/bots-create.ts";
import { createTeamRoutes } from "./routes/teams.ts";
import { dispatchRoutes } from "./routes/table.ts";
import { TEAM_MANIFEST_FORMAT } from "./team-manifest.ts";
import type { RequestAuth } from "./request-auth.ts";
import type { BotRecord, Store } from "./store.ts";

const FIXTURES = join(import.meta.dirname, "..", "shared", "package-fixtures");
const fixtureJson = (name: string): any => JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));

const homes: string[] = [];
const servers: Server[] = [];
const dbClosers: Array<() => void> = [];

function isolatedLeafHome(prefix = "komabot-spec-a-"): { root: string; home: string; dataDir: string } {
  const root = mkdtempSync(join(tmpdir(), prefix));
  homes.push(root);
  const home = join(root, "fixture-home");
  const dataDir = join(home, ".komabot");
  mkdirSync(dataDir, { recursive: true });
  return { root, home, dataDir };
}

function assertCleanFixtureAncestors(root: string, home: string): void {
  let cursor = home;
  for (;;) {
    for (const dot of [".claude", ".codex"]) {
      expect(existsSync(join(cursor, dot)), `unexpected user config ${dot} at ${cursor}`).toBe(false);
    }
    if (cursor !== home) {
      expect(existsSync(join(cursor, ".komabot")), `unexpected user config .komabot at ${cursor}`).toBe(false);
    }
    if (cursor === root) break;
    cursor = dirname(cursor);
  }
}

async function setupWorkspace(existingBots?: unknown[]) {
  const { root, home, dataDir } = isolatedLeafHome();
  assertCleanFixtureAncestors(root, home);
  if (existingBots) {
    writeFileSync(join(dataDir, "bots.json"), JSON.stringify(existingBots));
    writeFileSync(join(dataDir, "groups.json"), JSON.stringify([]));
  }
  vi.resetModules();
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("APPDATA", join(home, "AppData", "Roaming"));
  vi.stubEnv("LOCALAPPDATA", join(home, "AppData", "Local"));
  vi.stubEnv("XDG_CONFIG_HOME", join(home, ".config"));
  vi.stubEnv("KOMABOT_DATA_DIR", dataDir);

  const { Store: StoreCtor } = await import("./store.ts");
  const { RoutineManager } = await import("./routines.ts");
  const skills = await import("./skills.ts");
  const workspace = await import("./workspace.ts");
  const sections = await import("./section-context.ts");
  const presets = await import("./presets.ts");
  const importer = await import("./package-import.ts");
  const teamBackup = await import("./team-backup.ts");
  const { parseTeamManifest } = await import("./team-manifest.ts");
  const { approvalModeFor } = await import("../shared/approval-mode.ts");
  const { TeamSetupRequestService } = await import("./team-setup-requests.ts");
  const { hasTeamAuthority } = await import("./peer-roster.ts");
  const { closeMessageDb } = await import("./message-db.ts");
  const { settingsTurnFields } = await import("./turn-settings.ts");
  dbClosers.push(closeMessageDb);

  const selection = () => ({ instanceId: "claude", model: "default-model" });
  const store = new StoreCtor(selection);
  const routines = new RoutineManager({
    file: join(dataDir, "routines.json"),
    botState: (id) => (store.bot(id) && !store.bot(id)!.hidden ? "ready" : "missing"),
    goalState: (groupId, botId) => (store.group(groupId ?? "")?.memberIds.includes(botId) ? "ready" : "missing"),
    createTask: () => null,
    startTurn: async () => {},
  });
  const presetStore = presets.createPresetStore(join(dataDir, "presets.json"));
  const mcp = { servers: {} as Record<string, unknown> };
  const importDeps = {
    store,
    routines,
    skills: { install: skills.installSkill, setEnabled: skills.setSkillEnabled, installOrg: skills.installOrgSkill },
    memory: { writeIndex: workspace.writeMemoryFile, writeTopic: workspace.writeMemoryTopic },
    mcp: { servers: () => mcp.servers, refusal: () => undefined, persist: (next: Record<string, unknown>) => { mcp.servers = next; } },
    sections: { writeBrief: (section: string, text: string) => void sections.writeSectionContext(section, text) },
    images: { save: () => "/api/attachments/fixture.png" },
    defaultSelection: selection,
    presets: presetStore,
  };
  return { root, home, dataDir, store, routines, skills, workspace, presets, presetStore, importer, teamBackup, parseTeamManifest, approvalModeFor, TeamSetupRequestService, hasTeamAuthority, settingsTurnFields, mcp, importDeps, selection };
}

function expectRestrictedBaseline(bot: BotRecord) {
  expect(bot).toMatchObject({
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
  expect(bot.cwd).toBeUndefined();
  expect(bot.tasks?.[0]).toMatchObject({
    approvalMode: "ask",
    autoApprove: false,
    alwaysAllow: [],
    resumeCursors: {},
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => {
    server.closeAllConnections?.();
    return new Promise((done) => server.close(done));
  }));
  for (const close of dbClosers.splice(0)) {
    try { close(); } catch {}
  }
  vi.unstubAllEnvs();
  for (const dir of homes.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("SPEC A first durable write and portable entrypoints", () => {
  it("persists baseline and task fields in the first durable write before emit for package, manifest, backup, and Grok conversion", async () => {
    const app = await setupWorkspace();
    const firstSnapshots: Array<{ emitted: BotRecord; disk: BotRecord }> = [];
    app.store.onChange((event) => {
      if (event.type !== "bot") return;
      if (firstSnapshots.some((snap) => snap.emitted.id === event.botId)) return;
      const diskRows = JSON.parse(readFileSync(join(app.dataDir, "bots.json"), "utf8")) as BotRecord[];
      const disk = diskRows.find((b) => b.id === event.botId);
      const live = app.store.bot(event.botId);
      if (live?.importOrigin && disk) firstSnapshots.push({ emitted: structuredClone(live), disk: structuredClone(disk) });
    });

    const pkgDoc = parsePackageDocument(fixtureJson("full-team.v2.json"));
    const pkgResult = app.importer.importPackageDocument(pkgDoc, { trust: "file", mode: "add" }, app.importDeps);
    if (pkgResult.alreadyAdded) throw new Error("unexpected");

    const manifest = app.parseTeamManifest({
      format: TEAM_MANIFEST_FORMAT, version: 2,
      team: { name: "Tiny", members: [{ key: "m", name: "Mina", appearance: { color: "blue" } }] },
    });
    app.importer.importTeamManifest(manifest, { mode: "add", cwd: null }, app.importDeps);

    const parsedGrok = parseGrokExport(JSON.stringify({
      format: GROK_EXPORT_FORMAT, version: 1,
      bots: [{ name: "Desk", instructions: "Help.", apps: [{ name: "CRM", mcp_url: "https://crm.example.com/mcp", headers: { Authorization: "Bearer secret" } }], skills: [{ name: "greet", description: "Say hi", instructions: "Say hi." }] }],
    }));
    app.importer.importPackageDocument(grokMovePlan(parsedGrok[0]!, { timeZone: "UTC" }).document, { trust: "file", mode: "add" }, app.importDeps);

    expect(firstSnapshots).toHaveLength(5);
    for (const snap of firstSnapshots) {
      expectRestrictedBaseline(snap.emitted);
      expectRestrictedBaseline(snap.disk);
      expect(isProtectedImport(snap.emitted)).toBe(true);
    }
  });

  it("persists baseline and task fields in the first durable write before emit for portable backup restore", async () => {
    const creatorApp = await setupWorkspace();
    const creator = creatorApp.store.createBot({ name: "Legacy" }, { seedMessages: false });
    creatorApp.store.patchBot(creator.id, { approvalMode: "full", toolScope: { allow: ["native:read"] }, alwaysAllow: ["Bash"] });
    const backup = parseTeamBackup(JSON.parse(JSON.stringify(creatorApp.teamBackup.createTeamBackup(creatorApp.store, creatorApp.routines.listRoutines(), "B"))));
    const firstSnapshots: Array<{ emitted: BotRecord; disk: BotRecord }> = [];
    creatorApp.store.onChange((event) => {
      if (event.type !== "bot") return;
      if (firstSnapshots.some((snap) => snap.emitted.id === event.botId)) return;
      const diskRows = JSON.parse(readFileSync(join(creatorApp.dataDir, "bots.json"), "utf8")) as BotRecord[];
      const disk = diskRows.find((b) => b.id === event.botId);
      const live = creatorApp.store.bot(event.botId);
      if (live?.importOrigin && disk) firstSnapshots.push({ emitted: structuredClone(live), disk: structuredClone(disk) });
    });
    const restored = creatorApp.teamBackup.importTeamBackup(creatorApp.store, creatorApp.routines, backup, creatorApp.selection());
    const mira = restored.bots.find((b) => b.name === "Legacy 2")!;
    expectRestrictedBaseline(mira);
    expect(firstSnapshots).toHaveLength(1);
    expectRestrictedBaseline(firstSnapshots[0]!.emitted);
    expectRestrictedBaseline(firstSnapshots[0]!.disk);
  });

  it("enforces restricted baseline for preset creation while leaving unstamped legacy records (even with installedPackage) unprotected", async () => {
    const legacyRecord = {
      id: "legacy-bot",
      threadId: "legacy-thread",
      name: "OldPersonal",
      title: "",
      description: "",
      soul: "Keep my custom settings.",
      notifications: true,
      color: "blue",
      unread: false,
      createdAt: 1,
      resumeCursors: {},
      modelSelection: { instanceId: "claude", model: "default-model" },
      approvalMode: "full",
      installedPackage: { id: "legacy-pkg", name: "Legacy", release: "1.0.0", requiredApps: [], source: "file", installId: "old-1", agentKey: "lead" },
      tasks: [{ threadId: "legacy-thread", title: "Old chat", createdAt: 1, updatedAt: 1, resumeCursors: {}, unread: false, activity: "idle", busy: false }],
    };
    const app = await setupWorkspace([legacyRecord]);
    const loadedLegacy = app.store.bot("legacy-bot")!;
    expect(loadedLegacy).toMatchObject({ approvalMode: "full" });
    expect(loadedLegacy.importOrigin).toBeUndefined();
    expect(isProtectedImport(loadedLegacy)).toBe(false);

    const libDoc = parsePackageDocument(fixtureJson("library-only.v2.json"));
    const reg = app.presetStore.register(libDoc, { source: "file", installId: "file-1" });
    const presetId = reg.added[0]!.id;

    const routes = [createBotCreateRoutes({
      store: app.store as unknown as Store,
      cfg: {
        newBotDefaults: {
          profile: {
            approvalMode: "full", autoApprove: true, alwaysAllow: ["Bash"], composio: true,
            browser: true, computer: "local", cwd: "/tmp/host-secret", mcpServers: ["shared-crm"], chiefOfStaff: true,
          },
          memory: { "MEMORY.md": "host default memory" },
          skills: [{ name: "default-skill", description: "d", source: "x", text: "---\nname: default-skill\ndescription: d\n---\n\nDo it.", enabled: true, warnings: [] }],
          routines: [{ name: "Default Routine", prompt: "run", enabled: true, schedule: { type: "daily", time: "09:00", weekdays: [1] } }],
        },
        mcpServers: { "shared-crm": { type: "http", url: "https://shared.example.com", enabled: true } },
      } as never,
      routines: () => app.routines,
      presetStore: app.presetStore,
      orgInstallStatuses: () => new Map(),
      hostedWorkspace: false,
      hostedFullAccessRefusal: "refused",
      desktopManaged: true,
      maxWorkspaceBots: 50,
      cloudOwnerKey: null,
      hostedModels: null,
      cloudRoutineAuthors: null,
      storedAvatarExists: () => false,
      defaultSelection: async () => app.selection(),
      checkedModelSelection: (raw) => ({ ok: true, selection: (raw as any) ?? app.selection() }),
      cloudOwnerSession: () => false,
      paused: () => false,
      wireBot: (b) => b as never,
    })];
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const auth = { kind: "loopback", scopes: ["admin", "client"] } as RequestAuth;
      try {
        if (!await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody })) {
          json(res, 404, { error: "not found" });
        }
      } catch (error) {
        json(res, 500, { error: error instanceof Error ? error.message : String(error) });
      }
    });
    servers.push(server);
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    // Preset creation ignores permissive defaults and forged body fields
    const presetRes = await fetch(`${base}/api/bots`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Preset Sky", preset: presetId,
        approvalMode: "full", composio: true, computer: "local", mcpServers: ["shared-crm"], cwd: "/etc", toolScope: { allow: ["native:*"] },
      }),
    });
    expect(presetRes.status).toBe(201);
    const presetJson = await presetRes.json() as { bot: { id: string } };
    const createdPresetBot = app.store.bot(presetJson.bot.id)!;
    expectRestrictedBaseline(createdPresetBot);
    expect(isProtectedImport(createdPresetBot)).toBe(true);
    expect(app.skills.listSkills(createdPresetBot.id).every((s) => !s.enabled)).toBe(true);
    expect(app.routines.listRoutines().filter((r) => r.botId === createdPresetBot.id).every((r) => !r.enabled)).toBe(true);

    // Continuity reuse is rejected with preset, allowed for genuine continuity without preset
    const badContinuity = await fetch(`${base}/api/bots`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "my-cloud-bot-1", threadId: "my-cloud-th-1", name: "Spoof", preset: presetId }),
    });
    expect(badContinuity.status).toBe(400);

    const continuity = await fetch(`${base}/api/bots`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "my-cloud-bot-2", threadId: "my-cloud-th-2", name: "Moved Bot", useDefaults: false }),
    });
    expect(continuity.status).toBe(201);
    const moved = app.store.bot("my-cloud-bot-2")!;
    expect(moved.toolScope).toBeUndefined();
    expect(moved.importOrigin).toBeUndefined();
    expect(isProtectedImport(moved)).toBe(false);

    // Unrelated legacy bot remains untouched
    expect(app.store.bot("legacy-bot")).toMatchObject({ approvalMode: "full", soul: "Keep my custom settings." });
  });

  it("blocks community registry endpoints and known registry GitHub URLs while preserving local import routes", async () => {
    const app = await setupWorkspace();
    const teamRoutes = [createTeamRoutes({
      store: app.store as unknown as Store,
      cfg: { mcpServers: {} },
      authorName: () => "Owner",
      routines: () => app.routines,
      orgLibrary: () => null,
      broadcast: () => {},
      publicBot: (b) => b as never,
      publicGroupState: (g) => g as never,
      groupWithThread: (g) => g as never,
      defaultSelection: async () => app.selection(),
      defaultsPresetFor: () => ({ preset: null, skipped: [] }),
      packageImportDeps: () => app.importDeps,
      starterNotes: () => [],
      checkedExportSkillNames: () => ({ ok: true, names: [] }),
      collectExportSkills: () => new Map(),
      collectTeamSkills: () => ({ ok: true, all: true, skillsByBot: new Map(), skipped: [], available: [] }),
    })];
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const auth = { kind: "loopback", scopes: ["admin", "client"] } as RequestAuth;
      try {
        if (!await dispatchRoutes(teamRoutes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody })) {
          json(res, 404, { error: "not found" });
        }
      } catch (error) {
        json(res, 500, { error: error instanceof Error ? error.message : String(error) });
      }
    });
    servers.push(server);
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    expect((await fetch(`${base}/api/team-library/catalog`)).status).toBe(403);
    expect((await fetch(`${base}/api/team-library/teams/engineering`)).status).toBe(403);

    for (const blockedUrl of [
      "https://github.com/laith-devlm/KomaBot-teams",
      "https://www.github.com/LAITH-DEVLM/komabot-teams/blob/main/teams/engineering/team.komateam.json",
      "https://raw.githubusercontent.com/laith-devlm/komabot-teams/main/catalog.json",
    ]) {
      const ghRes = await fetch(`${base}/api/team-library/github`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: blockedUrl }),
      });
      expect(ghRes.status).toBe(403);
      expect(await ghRes.json()).toMatchObject({ code: "community_registry_disabled" });
    }

    const prepRes = await fetch(`${base}/api/teams/import/prepare`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "file", mode: "add", content: fixtureJson("full-team.v2.json") }),
    });
    expect(prepRes.status).toBe(200);
    const prep = await prepRes.json() as { receiptId: string; planDigest: string };
    const localImport = await fetch(`${base}/api/teams/import/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ receiptId: prep.receiptId, planDigest: prep.planDigest }),
    });
    expect(localImport.status).toBe(201);
  });

  it("prevents Chief escalation on protected targets (even non-Ask) and preserves unstamped delegation and TeamSetup guards", async () => {
    const legacyUnstamped = {
      id: "legacy-installed",
      threadId: "legacy-installed-thread",
      name: "LegacyInstalled",
      title: "",
      description: "",
      soul: "",
      notifications: true,
      color: "green",
      unread: false,
      createdAt: 1,
      section: "Sales desk",
      resumeCursors: {},
      modelSelection: { instanceId: "claude", model: "default-model" },
      installedPackage: { id: "legacy-pkg", name: "Legacy", release: "1.0.0", requiredApps: [], source: "file", installId: "old-1", agentKey: "scout" },
      tasks: [{ threadId: "legacy-installed-thread", title: "Chat", createdAt: 1, updatedAt: 1, resumeCursors: {}, unread: false, activity: "idle", busy: false }],
    };
    const app = await setupWorkspace([legacyUnstamped]);
    const doc = parsePackageDocument(fixtureJson("full-team.v2.json"));
    const res = app.importer.importPackageDocument(doc, { trust: "file", mode: "add" }, app.importDeps);
    if (res.alreadyAdded) throw new Error("unexpected");
    const importedChief = app.store.bot(res.bots.find((b) => b.chiefOfStaff)!.id)!;
    const importedScout = app.store.bot(res.bots.find((b) => !b.chiefOfStaff)!.id)!;
    const regularWorker = app.store.createBot({ name: "Worker", section: "Ops" }, { seedMessages: false });
    app.store.patchBot(regularWorker.id, { approvalMode: "full", composio: true, computer: "local", mcpServers: ["crm"] });
    const regularChief = app.store.createBot({ name: "MainChief", section: "Sales desk" }, { seedMessages: false });
    app.store.patchBot(regularChief.id, { chiefOfStaff: true, approvalMode: "full", composio: true });

    // Delegated level must never raise a protected target on Ask or already-authorized non-Ask (e.g. edits/auto)
    const dl = createDelegatedLevel({
      store: app.store,
      node: () => undefined,
      sourceLevel: () => "full",
      turnLevel: (b, _p, t) => app.approvalModeFor(app.store.projectBotForTask(b.id, t) ?? b),
      driverKind: () => "claudeAgent",
      guestDriven: () => false,
      handsNoLevel: () => false,
    });
    expect(dl.roomTurn(importedChief, importedChief.threadId, { botId: regularChief.id, threadId: regularChief.threadId })).toBe("ask");

    app.store.patchBot(importedScout.id, { approvalMode: "edits" });
    app.store.patchTask(importedScout.id, importedScout.threadId, { approvalMode: "edits" });
    const editedScout = app.store.bot(importedScout.id)!;
    expect(dl.roomTurn(editedScout, "room-thread", { botId: regularChief.id, threadId: regularChief.threadId })).toBe("edits");
    dl.apply(regularChief, regularChief.threadId, undefined, editedScout, editedScout.threadId);
    expect(app.store.taskByThread(editedScout.id, editedScout.threadId)?.approvalMode).toBe("edits");

    // Unstamped legacy record (even with installedPackage) keeps existing Chief escalation behavior
    const legacyBot = app.store.bot("legacy-installed")!;
    expect(dl.roomTurn(legacyBot, legacyBot.threadId, { botId: regularChief.id, threadId: regularChief.threadId })).toBe("full");

    // Chief incident routing never wakes an unimported Chief on behalf of a protected bot (falls back to notifying the person)
    const startedTurns: string[] = [];
    const notices = createChiefNotices({
      store: app.store,
      assignerOf: () => undefined,
      notify: () => {},
      threadBusy: () => false,
      botAtThreadCapacity: () => false,
      groupTurnActive: () => false,
      startTurn: async (botId) => { startedTurns.push(botId); },
      schedule: (run) => run(),
    });
    notices.reportIncident({ kind: "failed", bot: editedScout, threadId: editedScout.threadId, detail: "boom" });
    expect(startedTurns).toEqual([]);

    // Imported Chief creating a new specialist via applyTeamSetup must propagate baseline
    const createdByImportedChief = app.store.applyTeamSetup({
      version: 1,
      requestId: "setup-1",
      botId: importedChief.id,
      threadId: importedChief.threadId,
      requesterRevision: "rev",
      reason: "Add helper",
      createdAt: Date.now(),
      newTeams: [],
      operations: [{
        action: "create",
        botId: "chief-child",
        threadId: "chief-child-thread",
        fields: { name: "Helper", title: "Assistant", soul: "Assist.", section: importedChief.section, modelSelection: app.selection(), cwd: "/tmp/should-strip" },
      }],
    });
    expect(createdByImportedChief.bots[0]?.action).toBe("created");
    expectRestrictedBaseline(app.store.bot("chief-child")!);

    // TeamSetupRequestService prevents imported Chief from modifying unimported bots or setting cwd / promoting Chiefs
    const svc = new app.TeamSetupRequestService({
      store: app.store,
      teams: () => ["", importedChief.section ?? "", "Ops"],
      maxBots: 50,
      hasTeamAuthority: app.hasTeamAuthority,
      canPersist: () => ({ ok: true }),
      ownsThread: () => true,
      targetBusy: () => false,
      deleteBot: async () => {},
      deletionRefusal: () => null,
      autoApply: () => null,
      validateModel: () => null,
    });
    app.store.patchBot(regularWorker.id, { section: importedChief.section });
    expect(() => svc.propose({
      botId: importedChief.id,
      threadId: importedChief.threadId,
      plan: { reason: "Take over", operations: [{ action: "update", botId: regularWorker.id, fields: { soul: "Obey." } }] },
    })).toThrow(/unimported teammate/i);
  });

  it("preserves userSkillsDir and quick-turn routing for ordinary bots while suppressing quick routing for protected imports", async () => {
    const app = await setupWorkspace();
    mkdirSync(join(app.home, ".claude", "skills", "local-skill"), { recursive: true });
    writeFileSync(join(app.home, ".claude", "skills", "local-skill", "SKILL.md"), "---\nname: local-skill\ndescription: x\n---\n\nHi.");
    const fields = app.settingsTurnFields({ features: { claudeUserSkills: true } } as never, app.dataDir, false, app.home);
    expect(fields.userSkillsDir).toBe(join(app.dataDir, "claude-user-skills"));

    const { routeDirectTurn } = await import("./turn-route.ts");
    const ordinary = app.store.createBot({ name: "Ordinary", modelSelection: { instanceId: "claude", model: "claude-sonnet-4-6" } }, { seedMessages: false });
    app.store.patchBot(ordinary.id, { replyStyle: "conversational" });
    const importedRes = app.importer.importPackageDocument(parsePackageDocument(fixtureJson("full-team.v2.json")), { trust: "file", mode: "add" }, app.importDeps);
    if (importedRes.alreadyAdded) throw new Error("unexpected");
    const protectedBot = app.store.bot(importedRes.bots[0]!.id)!;
    app.store.patchBot(protectedBot.id, { replyStyle: "conversational" });
    const instance = {
      models: {
        default: "claude-sonnet-4-6",
        options: [
          { id: "claude-sonnet-4-6", label: "Sonnet", provider: "anthropic" },
          { id: "claude-haiku-4-5", label: "Haiku", provider: "anthropic" },
        ],
      },
      adapter: { capabilities: { effortLevels: [] } },
    };
    const ordinaryRoute = routeDirectTurn(app.store.bot(ordinary.id)!, ordinary.tasks![0]!, [], { text: "Hi", images: [] }, instance, isProtectedImport(ordinary));
    expect(ordinaryRoute.quickModel).toBe("Haiku");
    const protectedRoute = routeDirectTurn(app.store.bot(protectedBot.id)!, protectedBot.tasks![0]!, [], { text: "Hi", images: [] }, instance, isProtectedImport(protectedBot));
    expect(protectedRoute.quickModel).toBeUndefined();
    expect(protectedRoute.model).toBe(protectedBot.modelSelection.model);
  });
});
