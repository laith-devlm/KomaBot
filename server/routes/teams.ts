import { randomUUID } from "node:crypto";
import { z } from "zod";
import { MAX_TEAM_BACKUP_BYTES } from "../../shared/team-backup.ts";
import type { WireBot, WireGroup } from "../../shared/wire.ts";
import { validateBotCwd } from "../bot-cwd.ts";
import { fetchBotDirectory, matchDirectoryBots, type MatchedDirectoryBot } from "../bot-directory.ts";
import { packageSummary, renderBotPackageMarkdown } from "../bot-package.ts";
import { teamCreator } from "../new-bot-sharing.ts";
import { DATA_DIR, type AppConfig } from "../config.ts";
import type { ModelSelection } from "../contracts.ts";
import { ImportReviewError, ImportReviewManager, type RegistryReviewConfig } from "../import-review.ts";
import type { OrgLibrary } from "../org-library.ts";
import {
  TeamExportError,
  createBotPackageExport,
  createLibraryPackageExport,
  createTeamPackageExport,
  type ExportablePackageSkill,
  type TeamExportSkip,
} from "../package-export.ts";
import { type PackageImportDeps } from "../package-import.ts";
import { readPublishedLibrary, writePublishedLibrary, type DefaultsPreset } from "../presets.ts";
import { scoutProject, suggestTeam } from "../project-scout.ts";
import { readPublishedTeam, writePublishedTeam } from "../published-teams.ts";
import type { Routine, RoutineManager } from "../routines.ts";
import { readSectionContext } from "../section-context.ts";
import { sectionKey, type BotRecord, type GroupRecord, type Store } from "../store.ts";
import { createTeamBackup } from "../team-backup.ts";
import { fetchGithubTeam, fetchTeamCatalog } from "../team-library.ts";
import { createTeamManifest } from "../team-manifest.ts";
import type { RequestAuth } from "../request-auth.ts";
import { readBody as defaultReadBody, readStrictJsonBody } from "../harness/http.ts";
import { userErrorFields } from "../user-errors.ts";
import { PASS, type RouteHandler } from "./table.ts";

const STORE_WORKSPACE_IDS = new WeakMap<object, string>();
function defaultWorkspaceId(store: Store): string {
  let id = STORE_WORKSPACE_IDS.get(store);
  if (!id) {
    id = `${DATA_DIR}:${randomUUID()}`;
    STORE_WORKSPACE_IDS.set(store, id);
  }
  return id;
}

const CONFIRM_OVERRIDE_PARAMS = ["mode", "cwd", "room", "visibility", "trust", "packageId", "url"] as const;

export interface TeamRouteDeps {
  store: Store;
  cfg: Pick<AppConfig, "mcpServers">;
  /** The exporting person's name, as a package's author: the server's profile's, or on a Team Cloud the person's own. */
  authorName(auth: RequestAuth): string | undefined;
  routines(): RoutineManager | null;
  orgLibrary(): Pick<OrgLibrary, "list" | "preview" | "add" | "offeredSkills" | "addOfferedSkill" | "organizationMeta"> | null;
  workspaceId?(): string;
  importReview?: ImportReviewManager;
  registry?: RegistryReviewConfig;
  isWithdrawnDigest?(digest: string): boolean;
  broadcast(payload: Record<string, unknown>): void;
  publicBot(bot: BotRecord): WireBot;
  publicGroupState(record: GroupRecord): WireGroup;
  groupWithThread(group: GroupRecord): WireGroup;
  defaultSelection(): Promise<ModelSelection>;
  defaultsPresetFor(body: Record<string, unknown>, includeNotes: boolean): { preset: DefaultsPreset | null; skipped: TeamExportSkip[] };
  packageImportDeps(selection: ModelSelection): PackageImportDeps;
  starterNotes(botId: string): Array<{ path: string; text: string }>;
  checkedExportSkillNames(value: unknown, bots: readonly BotRecord[]): { ok: true; names: string[] } | { ok: false; error: string };
  collectExportSkills(bots: readonly BotRecord[], names: readonly string[]): ReadonlyMap<string, readonly ExportablePackageSkill[]>;
  collectTeamSkills(bots: readonly BotRecord[], selection: unknown):
    | { ok: true; all: boolean; skillsByBot: Map<string, ExportablePackageSkill[]>; skipped: TeamExportSkip[]; available: string[] }
    | { ok: false; error: string; available: string[] };
  /** On a Team Cloud: false for someone else's private chat, which a team backup never carries. */
  threadShown?(auth: RequestAuth): (threadId: string) => boolean;
  /** On a Team Cloud: false for someone else's own KomaBot, which no export carries. */
  botShown?(auth: RequestAuth): (botId: string) => boolean;
  /** On a Team Cloud: false for a routine that lives in someone else's private chat, which no export carries. */
  routineShown?(auth: RequestAuth): (routine: Routine) => boolean;
}

export function createTeamRoutes(deps: TeamRouteDeps): RouteHandler {
  const routinesFor = (auth: RequestAuth): Routine[] => {
    const all = deps.routines()!.listRoutines();
    const shown = deps.routineShown?.(auth);
    return shown ? all.filter(shown) : all;
  };
  const {
    store, cfg, broadcast, publicBot, publicGroupState, groupWithThread, defaultSelection, defaultsPresetFor,
    packageImportDeps, starterNotes, checkedExportSkillNames, collectExportSkills, collectTeamSkills,
  } = deps;
  const review = deps.importReview ?? new ImportReviewManager({ registry: deps.registry, isWithdrawnDigest: deps.isWithdrawnDigest });
  const readImportBody = async (
    req: Parameters<RouteHandler>[0]["req"],
    readBody: Parameters<RouteHandler>[0]["readBody"],
    limit = 1_000_000,
  ): Promise<Record<string, unknown>> => {
    const body: unknown = await (readBody === defaultReadBody ? readStrictJsonBody(req, limit) : readBody(req, limit));
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ImportReviewError(400, "invalid_import_request", "An import request must be a JSON object.");
    }
    return body as Record<string, unknown>;
  };
  const resolveWorkspaceId = () => deps.workspaceId?.() ?? defaultWorkspaceId(store);
  const handleConfirm = async (
    auth: RequestAuth,
    url: URL,
    body: Record<string, unknown>,
    res: Parameters<RouteHandler>[0]["res"],
    json: Parameters<RouteHandler>[0]["json"],
    expectedSourceKind?: "org",
  ) => {
    for (const param of CONFIRM_OVERRIDE_PARAMS) {
      if (url.searchParams.has(param)) {
        return json(res, 400, {
          error: `Confirmation cannot pass "${param}" as a query override.`,
          code: "confirm_payload_forbidden",
        });
      }
    }
    try {
      const outcome = await review.confirm(
        auth,
        resolveWorkspaceId(),
        body,
        {
          store,
          routines: deps.routines(),
          orgLibrary: deps.orgLibrary(),
          broadcast,
          publicBot,
          publicGroupState,
          groupWithThread,
          defaultSelection,
          packageImportDeps,
          ...teamCreator(auth),
        },
        expectedSourceKind,
      );
      return json(res, outcome.status, outcome.body);
    } catch (error) {
      if (error instanceof ImportReviewError) {
        return json(res, error.status, { error: error.message, code: error.code });
      }
      throw error;
    }
  };
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    let m: RegExpMatchArray | null = null;
    const orgLibrary = deps.orgLibrary();
    if (method === "POST" && path === "/api/teams/export") {
      const body = await readBody(req, 8 * 1024 * 1024);
      const botShown = deps.botShown?.(auth), exportable = botShown ? store.bots.filter((bot) => botShown(bot.id)) : store.bots;
      const profileName = deps.authorName(auth);
      if (body.format === "package" && body.version === 2 && body.kind === "library") {
        const optional = (value: unknown) => (typeof value === "string" ? value : undefined);
        const built = defaultsPresetFor(body, body.includeMemory === true);
        try {
          const exported = createLibraryPackageExport({
            name: optional(body.name),
            tagline: optional(body.tagline),
            summary: optional(body.summary),
            release: optional(body.release),
            notes: optional(body.notes),
            authorName: profileName,
            published: readPublishedLibrary(),
            preset: built.preset,
            skipped: built.skipped,
          });
          if (body.dryRun !== true) writePublishedLibrary(exported.published);
          return json(res, 200, {
            document: exported.document,
            filename: exported.filename,
            redacted: exported.redacted,
            skipped: exported.skipped,
            summary: packageSummary(exported.document),
          });
        } catch (error) {
          if (error instanceof TeamExportError) return json(res, error.status, { error: error.message, ...userErrorFields(error) });
          throw error;
        }
      }
      if (body.format === "package" && body.version === 2) {
        if (typeof body.team !== "string") return json(res, 400, { error: "Choose a team to share." });
        const team = body.team.trim();
        if (team && !store.sections.includes(team) && !exportable.some((bot) => sectionKey(bot.section) === team)) {
          return json(res, 404, { error: "That team no longer exists." });
        }
        const optional = (value: unknown) => (typeof value === "string" ? value : undefined);
        const teamBots = exportable.filter((bot) => !bot.hidden && sectionKey(bot.section) === team);
        const skills = collectTeamSkills(teamBots, body.skills);
        if (!skills.ok) return json(res, 400, { error: skills.error, choices: { skills: skills.available } });
        const avatars = body.avatars && typeof body.avatars === "object" && !Array.isArray(body.avatars)
          ? body.avatars as Record<string, unknown>
          : undefined;
        const defaults = body.includeDefaultsPreset === true ? defaultsPresetFor(body, body.includeMemory === true) : null;
        try {
          const exported = createTeamPackageExport({
            team,
            name: optional(body.name),
            tagline: optional(body.tagline),
            summary: optional(body.summary),
            release: optional(body.release),
            notes: optional(body.notes),
            authorName: profileName,
            bots: exportable,
            groups: store.groups,
            routines: routinesFor(auth),
            brief: readSectionContext(team)?.text,
            published: readPublishedTeam(team),
            skillsByBot: skills.skillsByBot,
            skillSelection: skills.all ? "all" : "chosen",
            memoryByBot: body.includeMemory === true ? new Map(teamBots.map((bot) => [bot.id, starterNotes(bot.id)])) : undefined,
            avatars,
            mcpServers: cfg.mcpServers ?? {},
            skipped: [...skills.skipped, ...(defaults?.skipped ?? [])],
            preset: defaults?.preset ?? null,
          });
          if (body.dryRun !== true) writePublishedTeam(team, exported.published);
          return json(res, 200, {
            document: exported.document,
            filename: exported.filename,
            redacted: exported.redacted,
            skipped: exported.skipped,
            summary: packageSummary(exported.document),
            choices: { skills: skills.available },
          });
        } catch (error) {
          if (error instanceof TeamExportError) return json(res, error.status, { error: error.message, ...userErrorFields(error), choices: { skills: skills.available } });
          throw error;
        }
      }
      const name =
        typeof body.name === "string" && body.name.trim()
          ? body.name.trim()
          : profileName
            ? `${profileName}'s Team`
            : "My KomaBot Team";
      const memberIds = exportable.filter((bot) => !bot.hidden).map((bot) => bot.id);
      if ((body.format === "backup" ? exportable.length : memberIds.length) === 0) return json(res, 400, { error: "Create a bot before exporting your team" });
      try {
        if (body.format === "backup") {
          return json(res, 200, createTeamBackup(store, routinesFor(auth), name, deps.threadShown?.(auth)));
        }
        if (body.format === "package") {
          const selectedBots = exportable.filter((bot) => !bot.hidden);
          const skillNames = checkedExportSkillNames(body.skillIds, selectedBots);
          if (!skillNames.ok) return json(res, 400, { error: skillNames.error });
          const document = createBotPackageExport({
            name,
            authorName: profileName,
            bots: selectedBots,
            groups: store.groups,
            routines: routinesFor(auth),
            skillsByBot: collectExportSkills(selectedBots, skillNames.names),
          });
          return json(res, 200, {
            name: document.package.name,
            members: document.package.agents.length,
            markdown: renderBotPackageMarkdown(document),
          });
        }
        return json(
          res,
          200,
          createTeamManifest(
            {
              name,
              memberIds,
            },
            exportable,
          ),
        );
      } catch (error) {
        return json(res, 400, { error: error instanceof Error ? error.message : "Team could not be exported" });
      }
    }
    if (method === "GET" && path === "/api/team-library/catalog") {
      if (!deps.registry || !/^[a-f0-9]{40}$/i.test(deps.registry.commit ?? "")) {
        return json(res, 403, { error: "Community template registry installation is disabled.", code: "community_registry_disabled" });
      }
      void deps.registry.refresh?.().catch((error: unknown) => console.warn(`[registry] withdrawal refresh unavailable: ${error instanceof Error ? error.message : String(error)}`));
      try {
        return json(res, 200, await fetchTeamCatalog(deps.registry.fetcher, { commit: deps.registry.commit }));
      } catch (error) {
        return json(res, 400, { error: error instanceof Error ? error.message : "Registry catalog could not be loaded.", code: "registry_fetch_failed" });
      }
    }
    m = path.match(/^\/api\/team-library\/teams\/([a-z0-9][a-z0-9-]*)$/);
    if (m && method === "GET") {
      return json(res, 403, { error: "Community template registry installation is disabled.", code: "community_registry_disabled" });
    }
    if (method === "POST" && path === "/api/team-library/github") {
      const body = await readBody(req);
      if (typeof body.url !== "string" || !body.url.trim()) {
        return json(res, 400, { error: "A GitHub URL is required" });
      }
      try {
        return json(res, 200, await fetchGithubTeam(body.url));
      } catch (error) {
        const typed = error as { status?: number; code?: string };
        const status = typed.status === 403 || typed.status === 404 ? typed.status : 400;
        return json(res, status, {
          error: error instanceof Error ? error.message : "The GitHub team could not be loaded",
          ...(typed.code ? { code: typed.code } : {}),
        });
      }
    }
    if (method === "GET" && path === "/api/teams/scout") {
      // Creates nothing: bots exist only once the person sends the manifest to /api/teams/import.
      const validated = validateBotCwd(url.searchParams.get("cwd"));
      if (!validated.ok) return json(res, 400, { error: validated.error });
      if (!validated.cwd) return json(res, 400, { error: "scout needs a folder to read" });
      const profile = scoutProject(validated.cwd);
      return json(res, 200, { profile, suggestion: suggestTeam(profile) });
    }
    if (method === "GET" && path === "/api/teams/scout/directory") {
      const validated = validateBotCwd(url.searchParams.get("cwd"));
      if (!validated.ok) return json(res, 400, { error: validated.error });
      if (!validated.cwd) return json(res, 400, { error: "scout needs a folder to read" });
      let directory: MatchedDirectoryBot[] = [];
      try {
        directory = matchDirectoryBots(scoutProject(validated.cwd), await fetchBotDirectory());
      } catch (error) {
        console.warn("bot directory lookup failed:", error instanceof Error ? error.message : String(error));
      }
      return json(res, 200, { directory });
    }
    if (method === "GET" && path === "/api/org-library") {
      return json(res, 200, orgLibrary?.list() ?? { organization: null, packages: [] });
    }
    m = path.match(/^\/api\/org-library\/packages\/([a-f0-9-]{36})$/);
    if (m && method === "GET") {
      const outcome = orgLibrary?.preview(m[1]!);
      if (!outcome) return json(res, 404, { error: "This package is not in your organization's library.", code: "not_listed" });
      return outcome.ok ? json(res, 200, outcome.value) : json(res, outcome.status, { error: outcome.error, code: outcome.code });
    }
    if (method === "POST" && path === "/api/org-library/add") {
      const body = await readImportBody(req, readBody, 64 * 1024);
      return await handleConfirm(auth, url, body, res, json, "org");
    }
    if (method === "GET" && path === "/api/org-library/skills") {
      const botId = url.searchParams.get("botId") ?? undefined;
      return json(res, 200, orgLibrary?.offeredSkills(botId) ?? { organization: null, skills: [] });
    }
    if (method === "POST" && path === "/api/org-library/skills") {
      const body = await readBody(req);
      const parsed = z.object({ botId: z.string().min(1).max(128), installId: z.string().regex(/^[a-f0-9]{32}$/), name: z.string().min(1).max(64) })
        .safeParse(body);
      if (!parsed.success) return json(res, 400, { error: "Choose a bot and a skill from your organization's library." });
      if (!orgLibrary) return json(res, 404, { error: "This package is not in your organization's library.", code: "not_listed" });
      const outcome = orgLibrary.addOfferedSkill(parsed.data.botId, parsed.data.installId, parsed.data.name);
      return outcome.ok ? json(res, 201, { skill: outcome.value }) : json(res, outcome.status, { error: outcome.error, code: outcome.code });
    }
    if (method === "POST" && path === "/api/teams/import/prepare") {
      const body = await readImportBody(req, readBody, MAX_TEAM_BACKUP_BYTES + 64 * 1024);
      const prepareInput: Record<string, unknown> = {
        ...body,
        ...(body.mode === undefined && url.searchParams.has("mode") ? { mode: url.searchParams.get("mode") } : {}),
        ...(body.cwd === undefined && url.searchParams.has("cwd") ? { cwd: url.searchParams.get("cwd") } : {}),
        ...(body.room === undefined && url.searchParams.has("room") ? { room: url.searchParams.get("room") } : {}),
        ...(body.visibility === undefined && url.searchParams.has("visibility") ? { visibility: url.searchParams.get("visibility") } : {}),
      };
      try {
        const preview = await review.prepare(auth, resolveWorkspaceId(), prepareInput, orgLibrary);
        return json(res, 200, preview);
      } catch (error) {
        if (error instanceof ImportReviewError) {
          return json(res, error.status, { error: error.message, code: error.code });
        }
        throw error;
      }
    }
    if (method === "POST" && path === "/api/teams/import/confirm") {
      const body = await readImportBody(req, readBody, 64 * 1024);
      return await handleConfirm(auth, url, body, res, json);
    }
    if (method === "POST" && path === "/api/teams/import") {
      const body = await readImportBody(req, readBody, MAX_TEAM_BACKUP_BYTES);
      return await handleConfirm(auth, url, body, res, json);
    }
    return PASS;
  };
}
