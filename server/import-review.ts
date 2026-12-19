import { executePreparedImport } from "./import-review-execute.ts";
import { checkKnownWithdrawal, checkRegistryConfirmation, registryRunner, replayRegistry } from "./registry-review-replay.ts";
import type { DurableImportTransactionRunner } from "./install-transaction-runner.ts";
import { backupPreviewContents, derivedScopeDefaults, manifestPreviewContents, packagePreviewContents, unsupportedRegistryEffect } from "./import-review-preview.ts";
import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { z } from "zod";
import type { ApprovalMode } from "../shared/approval-mode.ts";
import type { BotVisibility, WireBot, WireGroup } from "../shared/wire.ts";
import {
  canonicalJson,
  isPackageDocument,
  parsePackageDocument,
  upgradeV1,
  PACKAGE_V1_VERSION,
  type PackageDocument,
  type PackageRoutineSchedule,
  type PackageTrust,
} from "../shared/package-format.ts";
import { assertStrictValue, strictJsonParse, StrictParseError } from "../shared/strict-parse.ts";
import { MAX_TEAM_BACKUP_BYTES, parseTeamBackup, type TeamBackup } from "../shared/team-backup.ts";
import { validateBotCwd } from "./bot-cwd.ts";
import { parseVisibility } from "./bot-visibility.ts";
import type { ModelSelection } from "./contracts.ts";
import type { OrgExpectedRelease, OrgLibrary } from "./org-library.ts";
import {
  type GithubImportProvenance,
  type PackageImportDeps,
} from "./package-import.ts";
import type { RequestAuth } from "./request-auth.ts";
import type { RoutineManager } from "./routines.ts";
import type { BotRecord, GroupRecord, Store } from "./store.ts";
import { fetchGithubTeamSnapshot, fetchVerifiedRegistryPackage, type VerifiedRegistryPackage } from "./team-library.ts";
import { sha256BytesHex } from "./team-registry.ts";
import { parseTeamManifest, type ParsedTeamManifest, type TeamManifestInput } from "./team-manifest.ts";

export const IMPORT_RECEIPT_TTL_MS = 15 * 60_000;
export const MAX_PENDING_RECEIPTS = 64;
export const MAX_RETAINED_RECEIPT_BYTES = 128 * 1024 * 1024;
const RECEIPT_BASE_OVERHEAD_BYTES = 2048;

export interface ImportProvenance {
  trust: PackageTrust;
  assurance: "local" | "source-only" | "org-verified" | "unsigned-registry-verified";
  sourceLabel: string;
  sha256?: string;
  github?: GithubImportProvenance;
  registry?: VerifiedRegistryPackage["identity"];
  org?: {
    organizationId: string;
    organizationName: string;
    packageId: string;
    ref: string;
    release: string;
    sha256: string;
    publisher: { organizationId: string; slug: string; name: string };
  };
}

export interface DestinationSpec {
  mode: "add" | "project";
  cwd: string | null;
  room: string | null;
  visibility: BotVisibility | "workspace-default";
}

export interface ImportReviewPreview {
  receiptId: string;
  planDigest: string;
  expiresAt: number;
  sourceKind: "file" | "github" | "org" | "backup" | "manifest" | "registry";
  format: string;
  provenance: ImportProvenance;
  destination: DestinationSpec & {
    requested: DestinationSpec;
    effective: DestinationSpec;
  };
  scopeDefaults: {
    protectedImport: "package" | "team" | "backup";
    approvalDefault: ApprovalMode;
    autoApprove: boolean;
    toolGrantsEmpty: boolean;
    capabilitiesDisabled: boolean;
    skillsEnabledAfterInstall: false;
    routinesEnabledAfterInstall: false;
    trustAuthority: "untrusted-local" | "untrusted-remote" | "organization";
  };
  contents: {
    name: string;
    teamName?: string;
    library?: boolean;
    chiefOfStaff?: string;
    brief?: string;
    tagline?: string;
    summary?: string;
    author?: { name: string; github?: string };
    license?: string;
    warnings: string[];
    bots: Array<{
      key: string;
      name: string;
      title: string;
      description: string;
      soul?: string;
      appearance?: { color: string; mascotBody?: string; mascotExpression?: string };
      skills: string[];
      playbooks: string[];
      starterMemoryCount: number;
    }>;
    skills: Array<{ name: string; description: string; instructions: string; source: string; warnings: string[] }>;
    offeredSkills: string[];
    playbooks: Array<{ key: string; name: string; summary: string; triggers: string[]; instructions: string }>;
    rooms: Array<{ key: string; name: string; members: string[]; bulletin?: string; responder: string }>;
    routines: Array<{
      key: string;
      name: string;
      agent: string;
      room?: string;
      runOn: "komabot" | "koma" | "koma" | "cloud";
      scheduleSummary: string;
      schedule?: PackageRoutineSchedule;
      prompt: string;
      enabledAfterInstall: false;
      durationMinutes?: number;
      timeoutMinutes?: number;
      overlap?: "skip" | "queue";
      continuity?: boolean;
      runOnStartup?: boolean;
    }>;
    presets: Array<{ key: string; name: string; description?: string; soul?: string }>;
    connections: Array<{
      key: string;
      label: string;
      reason: string;
      transport: "http" | "sse";
      url: string;
      headerNames: string[];
    }>;
    requirements: Array<{ slug: string; label: string; reason: string; optional?: boolean }>;
    requirementCapabilities?: string[];
    requirementPlatforms?: string[];
  };
  requiredEffects: string[];
  withheldEffects: Array<{ item: string; reason: string }>;
}

export interface ImportExecutionOutcome {
  status: number;
  body: Record<string, unknown>;
  references?: Array<{ kind: string; id: string }>;
  afterCommit?: () => void;
}

export interface ImportWriteContext {
  operationId: string;
  claim(kind: string, key: string, id: string): void;
  readClaims?(): readonly { kind: string; key: string; allocatedId: string }[];
}

export interface ImportExecutionRequest {
  receiptId: string;
  idempotencyKey?: string;
  durableExecution?: true;
  orgInstallScope?: string;
  sourceKind: ImportReviewPreview["sourceKind"];
  principal: string;
  workspaceId: string;
  planDigest: string;
  provenance: ImportProvenance;
  execute: (context?: ImportWriteContext) => ImportExecutionOutcome;
  captureReplayGuard?: (guard: () => void) => void;
}

/** Explicit persistence boundary for confirmed imports so transactional staging can swap in cleanly. */
export interface ImportTransactionRunner {
  run(request: ImportExecutionRequest): ImportExecutionOutcome;
}

export function createCurrentPersistenceTransactionRunner(): ImportTransactionRunner {
  return {
    run(request: ImportExecutionRequest): ImportExecutionOutcome {
      return request.execute();
    },
  };
}

export class ImportReviewError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ImportReviewError";
    this.status = status;
    this.code = code;
  }
}

type PreparedPayload =
  | { kind: "package"; document: PackageDocument; rawSha256: string; github?: GithubImportProvenance }
  | { kind: "manifest"; manifest: ParsedTeamManifest; rawSha256: string; github?: GithubImportProvenance }
  | { kind: "backup"; backup: TeamBackup; rawSha256: string }
  | {
      kind: "org";
      document: PackageDocument;
      packageId: string;
      expectedRelease: OrgExpectedRelease;
    };

interface ReceiptPreconditions {
  cwdRealpath?: string;
  orgAlreadyInstalled?: boolean;
  orgExpected?: OrgExpectedRelease;
}

export interface PendingImportReceipt {
  receiptId: string;
  planDigest: string;
  principal: string;
  workspaceId: string;
  expiresAt: number;
  sourceKind: ImportReviewPreview["sourceKind"];
  effectiveDestination: DestinationSpec;
  provenance: ImportProvenance;
  preconditions: ReceiptPreconditions;
  payload: PreparedPayload | null;
  retainedBytes: number;
  botCount: number;
  status: "pending" | "in_flight" | "completed" | "failed";
  idempotencyKey?: string;
  completedResponse?: ImportExecutionOutcome;
  replayGuard?: () => void;
}

export function importPrincipal(auth: RequestAuth): string {
  if (auth.kind === "session") {
    const email = auth.session.email?.trim().toLowerCase();
    return email ? `user:${email}` : `session:${auth.session.id}`;
  }
  return "loopback";
}

function parseRawContent(content: unknown): { value: unknown; sha256: string; byteLength: number } {
  if (typeof content === "string") {
    const bytes = Buffer.from(content, "utf8");
    if (bytes.byteLength > MAX_TEAM_BACKUP_BYTES) {
      throw new ImportReviewError(413, "payload_too_large", "This file is too large to import.");
    }
    const sha256 = sha256BytesHex(bytes);
    const trimmed = content.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return { value: strictJsonParse(content), sha256, byteLength: bytes.byteLength };
      } catch (error) {
        if (error instanceof StrictParseError) {
          throw new ImportReviewError(400, "invalid_json", `Invalid JSON file: ${error.message}`);
        }
        throw new ImportReviewError(400, "invalid_json", "Invalid JSON file");
      }
    }
    return { value: content, sha256, byteLength: bytes.byteLength };
  }
  if (!content || typeof content !== "object" || Array.isArray(content)) {
    throw new ImportReviewError(400, "invalid_format", "Provide a KomaBot package, team file, or backup.");
  }
  try {
    assertStrictValue(content);
    const canonical = canonicalJson(content);
    const serialized = Buffer.from(canonical, "utf8");
    if (serialized.byteLength > MAX_TEAM_BACKUP_BYTES) {
      throw new ImportReviewError(413, "payload_too_large", "This file is too large to import.");
    }
    return { value: strictJsonParse(canonical), sha256: sha256BytesHex(serialized), byteLength: serialized.byteLength };
  } catch (error) {
    if (error instanceof ImportReviewError) throw error;
    if (error instanceof StrictParseError) {
      throw new ImportReviewError(400, "invalid_json", `Invalid JSON object: ${error.message}`);
    }
    throw new ImportReviewError(400, "invalid_json", "Invalid JSON object");
  }
}

export interface ConfirmDeps {
  store: Store;
  routines: RoutineManager | null;
  orgLibrary: Pick<OrgLibrary, "list" | "preview" | "add" | "offeredSkills" | "addOfferedSkill" | "organizationMeta"> | null;
  broadcast(payload: Record<string, unknown>): void;
  publicBot(bot: BotRecord): WireBot;
  publicGroupState(record: GroupRecord): WireGroup;
  groupWithThread(group: GroupRecord): WireGroup;
  defaultSelection(): Promise<ModelSelection>;
  packageImportDeps(selection: ModelSelection): PackageImportDeps;
  createdBy?: string;
}

const FORBIDDEN_CONFIRM_KEYS = new Set([
  "document", "content", "manifest", "backup", "url", "package", "team",
  "bots", "skills", "routines", "mode", "cwd", "room", "visibility", "trust", "org",
  "source", "packageId",
]);

const prepareEnvelopeSchema = z.object({
  source: z.enum(["file", "github", "org", "registry"]).optional(),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).max(64).optional(),
  mode: z.enum(["add", "project", "replace"]).optional(),
  cwd: z.string().max(4096).nullable().optional(),
  room: z.string().max(200).nullable().optional(),
  visibility: z.unknown().optional(),
  packageId: z.string().max(64).optional(),
  url: z.string().max(2048).optional(),
  content: z.unknown().optional(),
  document: z.unknown().optional(),
}).strict();

const confirmEnvelopeSchema = z.object({
  receiptId: z.string().uuid(),
  planDigest: z.string().regex(/^[0-9a-f]{64}$/),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
}).strict();

export interface RegistryReviewConfig {
  commit: string; withdrawalCommit?: string;
  fetcher?: typeof fetch;
  refresh?: () => Promise<void>;
  refreshWithdrawals?: () => Promise<import("./registry-withdrawal.ts").RegistryWithdrawalFeed>;
  durableRunner?: DurableImportTransactionRunner;
}

export class ImportReviewManager {
  private readonly receipts = new Map<string, PendingImportReceipt>();
  private readonly activeDigests = new Set<string>();
  private readonly transactionRunner: ImportTransactionRunner;
  private readonly now: () => number;
  private readonly registry?: RegistryReviewConfig; private readonly isWithdrawnDigest?: (digest: string) => boolean;
  private totalRetainedBytes = 0;
  constructor(options: { transactionRunner?: ImportTransactionRunner; now?: () => number; registry?: RegistryReviewConfig; isWithdrawnDigest?: (digest: string) => boolean } = {}) {
    this.registry = options.registry; this.isWithdrawnDigest = options.isWithdrawnDigest;
    this.transactionRunner = options.transactionRunner ?? createCurrentPersistenceTransactionRunner();
    this.now = options.now ?? (() => Date.now());
  }
  get retainedBytes(): number { return this.totalRetainedBytes; }
  get pendingCount(): number { return this.receipts.size; }

  private deleteReceipt(id: string): void {
    const existing = this.receipts.get(id);
    if (!existing) return;
    this.totalRetainedBytes = Math.max(0, this.totalRetainedBytes - existing.retainedBytes);
    this.receipts.delete(id);
  }

  private updateRetainedBytes(receipt: PendingImportReceipt, nextBytes: number): void {
    this.totalRetainedBytes = Math.max(0, this.totalRetainedBytes - receipt.retainedBytes + nextBytes);
    receipt.retainedBytes = nextBytes;
  }

  private pruneExpired(): void {
    const t = this.now();
    for (const [id, entry] of this.receipts) {
      if (entry.status !== "in_flight" && entry.expiresAt <= t) {
        this.deleteReceipt(id);
      }
    }
  }

  private evictOneNonActive(): boolean {
    for (const targetStatus of ["failed", "completed", "pending"] as const) {
      for (const [id, entry] of this.receipts) {
        if (entry.status === targetStatus) {
          this.deleteReceipt(id);
          return true;
        }
      }
    }
    return false;
  }

  private storeReceipt(receipt: PendingImportReceipt): void {
    this.pruneExpired();
    if (receipt.retainedBytes > MAX_RETAINED_RECEIPT_BYTES) {
      throw new ImportReviewError(413, "payload_too_large", "This file is too large to import.");
    }
    while (
      this.receipts.size >= MAX_PENDING_RECEIPTS ||
      this.totalRetainedBytes + receipt.retainedBytes > MAX_RETAINED_RECEIPT_BYTES
    ) {
      if (!this.evictOneNonActive()) {
        throw new ImportReviewError(
          429,
          "too_many_pending_imports",
          "Import capacity is busy with other active imports. Wait a moment and try again.",
        );
      }
    }
    this.receipts.set(receipt.receiptId, receipt);
    this.totalRetainedBytes += receipt.retainedBytes;
  }

  private parseDestinationRequest(input: { mode?: unknown; cwd?: unknown; room?: unknown; visibility?: unknown }): {
    requested: DestinationSpec;
    validatedCwd: string | null;
    visibility?: BotVisibility;
  } {
    const modeRaw = input.mode ?? "add";
    if (modeRaw === "replace") {
      throw new ImportReviewError(
        400,
        "unsupported_mode",
        "Replacing your team is no longer supported. Reopen Import in the updated app to add bots alongside your existing conversations.",
      );
    }
    if (modeRaw !== "add" && modeRaw !== "project") {
      throw new ImportReviewError(400, "invalid_mode", "Team import mode must be add or project");
    }
    const rawCwd = typeof input.cwd === "string" && input.cwd.trim() ? input.cwd.trim() : null;
    let validatedCwd: string | null = null;
    if (modeRaw === "project" && input.cwd !== undefined && input.cwd !== null) {
      const requested = typeof input.cwd === "string" ? input.cwd : "";
      const validated = validateBotCwd(requested);
      if (!validated.ok) throw new ImportReviewError(400, "invalid_cwd", validated.error);
      validatedCwd = validated.cwd;
    }
    let visibility: BotVisibility | undefined;
    if (input.visibility !== undefined && input.visibility !== null) {
      let value: unknown = input.visibility;
      if (typeof value === "string" && value.trim().startsWith("{")) {
        try {
          value = strictJsonParse(value);
        } catch (error) {
          if (error instanceof StrictParseError) {
            throw new ImportReviewError(400, "invalid_visibility", error.message);
          }
        }
      }
      const parsed = parseVisibility(value);
      if (!parsed.ok) throw new ImportReviewError(400, "invalid_visibility", parsed.error);
      visibility = parsed.visibility;
    }
    const room = typeof input.room === "string" && input.room.trim() ? input.room.trim() : null;
    return {
      requested: {
        mode: modeRaw,
        cwd: modeRaw === "project" ? validatedCwd : rawCwd,
        room,
        visibility: visibility ?? "workspace-default",
      },
      validatedCwd,
      ...(visibility ? { visibility } : {}),
    };
  }

  async prepare(
    auth: RequestAuth,
    workspaceId: string,
    rawBody: Record<string, unknown>,
    orgLibrary: ConfirmDeps["orgLibrary"],
  ): Promise<ImportReviewPreview> {
    const parsedBody = prepareEnvelopeSchema.safeParse(rawBody);
    if (!parsedBody.success) {
      if (rawBody.mode === "replace") {
        throw new ImportReviewError(
          400,
          "unsupported_mode",
          "Replacing your team is no longer supported. Reopen Import in the updated app to add bots alongside your existing conversations.",
        );
      }
      throw new ImportReviewError(400, "invalid_prepare_request", parsedBody.error.issues[0]?.message ?? "Invalid import preview request.");
    }
    const body = parsedBody.data;
    const principal = importPrincipal(auth);
    const source = body.source ?? (body.url ? "github" : body.packageId ? "org" : "file");
    const destReq = this.parseDestinationRequest({
      mode: body.mode,
      cwd: body.cwd,
      room: body.room,
      visibility: body.visibility,
    });

    let sourceKind: ImportReviewPreview["sourceKind"];
    let format = "komabot.package";
    let provenance: ImportProvenance;
    let payload: PreparedPayload;
    let previewParts: {
      contents: ImportReviewPreview["contents"];
      requiredEffects: string[];
      withheldEffects: Array<{ item: string; reason: string }>;
    };
    let botCount = 0;
    let retainedBytes = RECEIPT_BASE_OVERHEAD_BYTES;
    let effectiveDestination: DestinationSpec;
    const preconditions: ReceiptPreconditions = {};

    if (source === "registry") {
      if (!this.registry || !/^[a-f0-9]{40}$/i.test(this.registry.commit ?? "")) {
        throw new ImportReviewError(403, "community_registry_disabled", "Community template registry installation is disabled.");
      }
      if (!body.slug || Object.keys(rawBody).some((key) => key !== "source" && key !== "slug")) {
        throw new ImportReviewError(400, "invalid_prepare_request", "Registry preview requires only a source and slug.");
      }
      let fetched: VerifiedRegistryPackage;
      try {
        fetched = await fetchVerifiedRegistryPackage(body.slug, this.registry.commit, this.registry.fetcher);
      } catch (error) {
        throw new ImportReviewError(400, "registry_fetch_failed", error instanceof Error ? error.message : "Registry package could not be loaded.");
      }
      const unsupported = unsupportedRegistryEffect(fetched.document);
      if (unsupported) throw new ImportReviewError(400, "registry_unsupported_package", `Cannot install this registry package. ${unsupported}`);
      sourceKind = "registry";
      format = fetched.document.format;
      provenance = { trust: "file", assurance: "unsigned-registry-verified", sourceLabel: `Community registry: ${fetched.identity.slug}@${fetched.identity.commit}`, sha256: fetched.identity.sha256, registry: fetched.identity };
      payload = { kind: "package", document: fetched.document, rawSha256: fetched.identity.sha256 };
      retainedBytes += Buffer.byteLength(canonicalJson(fetched.document), "utf8");
      botCount = fetched.document.package.agents.length;
      previewParts = packagePreviewContents(fetched.document, "registry");
      effectiveDestination = { mode: "add", cwd: null, room: null, visibility: "workspace-default" };
    } else if (source === "org") {
      if (destReq.requested.mode !== "add") {
        throw new ImportReviewError(400, "invalid_mode", "Organization library packages can only use add mode.");
      }
      if (destReq.requested.visibility !== "workspace-default") {
        throw new ImportReviewError(400, "unsupported_visibility", "Organization library imports use the workspace's established visibility defaults.");
      }
      const packageId = typeof body.packageId === "string" && /^[a-f0-9-]{36}$/.test(body.packageId) ? body.packageId : null;
      if (!packageId || !orgLibrary) {
        throw new ImportReviewError(404, "not_listed", "This package is not in your organization's library.");
      }
      const outcome = orgLibrary.preview(packageId);
      if (!outcome.ok) throw new ImportReviewError(outcome.status, outcome.code, outcome.error);
      const { package: entry, document } = outcome.value;
      if (!entry.release) throw new ImportReviewError(404, "no_release", "This package has no release to add right now.");
      const meta = orgLibrary.organizationMeta?.();
      const [publisherSlug] = entry.ref.split("/");
      const publisher = {
        organizationId: entry.publisher.organizationId,
        slug: publisherSlug!,
        name: entry.publisher.name,
      };
      const organizationId = meta?.organizationId ?? entry.publisher.organizationId;
      const orgExpected: OrgExpectedRelease = {
        version: entry.release.version,
        sha256: entry.release.sha256,
        organizationId,
        ...(meta?.adminOrigin ? { adminOrigin: meta.adminOrigin } : {}),
        ref: entry.ref,
        publisherOrganizationId: publisher.organizationId,
        publisherSlug: publisher.slug,
        publisherName: publisher.name,
        packageRelease: document.package.release,
      };
      sourceKind = "org";
      format = document.format;
      provenance = {
        trust: "org",
        assurance: "org-verified",
        sourceLabel: entry.publisher.name,
        sha256: entry.release.sha256,
        org: {
          organizationId,
          organizationName: meta?.organizationName ?? entry.publisher.name,
          packageId,
          ref: entry.ref,
          release: entry.release.version,
          sha256: entry.release.sha256,
          publisher,
        },
      };
      payload = {
        kind: "org",
        document,
        packageId,
        expectedRelease: orgExpected,
      };
      preconditions.orgExpected = orgExpected;
      preconditions.orgAlreadyInstalled = Boolean(entry.installed && entry.installed.status !== "removed");
      retainedBytes += Buffer.byteLength(canonicalJson(document), "utf8");
      botCount = document.package.agents.length;
      previewParts = packagePreviewContents(document, "org");
      if (preconditions.orgAlreadyInstalled) {
        previewParts.requiredEffects = ["already_installed_no_changes"];
      }
      effectiveDestination = {
        mode: "add",
        cwd: null,
        room: null,
        visibility: destReq.requested.visibility,
      };
    } else if (source === "github") {
      if (destReq.requested.mode !== "add") {
        throw new ImportReviewError(400, "invalid_mode", "Project mode is only supported for team manifests.");
      }
      const url = typeof body.url === "string" ? body.url.trim() : "";
      if (!url) throw new ImportReviewError(400, "github_url_required", "A GitHub URL is required");
      let fetched: Awaited<ReturnType<typeof fetchGithubTeamSnapshot>>;
      try {
        fetched = await fetchGithubTeamSnapshot(url);
      } catch (error) {
        const typed = error as { status?: number; code?: string };
        const status = typed.status === 403 || typed.status === 404 ? typed.status : 400;
        throw new ImportReviewError(
          status,
          typed.code ?? "github_fetch_failed",
          error instanceof Error ? error.message : "The GitHub team could not be loaded",
        );
      }
      retainedBytes += fetched.bytes;
      sourceKind = "github";
      provenance = {
        trust: "file",
        assurance: "source-only",
        sourceLabel: `GitHub: ${fetched.github.owner}/${fetched.github.repo}@${fetched.github.commit.slice(0, 7)}`,
        sha256: fetched.rawSha256,
        github: fetched.github,
      };
      if ("package" in fetched.team) {
        const doc = fetched.team.version === PACKAGE_V1_VERSION ? upgradeV1(fetched.team) : fetched.team;
        format = doc.format;
        payload = { kind: "package", document: doc, rawSha256: fetched.rawSha256, github: fetched.github };
        botCount = doc.package.agents.length;
        previewParts = packagePreviewContents(doc, "github", fetched.github);
        effectiveDestination = {
          mode: "add",
          cwd: null,
          room: null,
          visibility: destReq.requested.visibility,
        };
      } else {
        format = fetched.team.format;
        payload = { kind: "manifest", manifest: fetched.team, rawSha256: fetched.rawSha256, github: fetched.github };
        botCount = fetched.team.team.members.length;
        effectiveDestination = {
          mode: "add",
          cwd: null,
          room: fetched.team.team.room?.name ?? null,
          visibility: destReq.requested.visibility,
        };
        previewParts = manifestPreviewContents(fetched.team, effectiveDestination);
      }
    } else {
      const rawInput = body.content !== undefined ? body.content : body.document;
      const { value, sha256, byteLength } = parseRawContent(rawInput);
      retainedBytes += byteLength;
      const record = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
      if (record?.format === "komabot.backup") {
        if (destReq.requested.mode !== "add") {
          throw new ImportReviewError(
            400,
            "invalid_mode",
            "Import backups alongside your existing bots; project mode is only for templates",
          );
        }
        let backup: TeamBackup;
        try {
          backup = parseTeamBackup(value);
        } catch (error) {
          throw new ImportReviewError(400, "invalid_backup", error instanceof Error ? error.message : "Invalid backup");
        }
        sourceKind = "backup";
        format = backup.format;
        provenance = { trust: "file", assurance: "local", sourceLabel: "Local team backup", sha256 };
        payload = { kind: "backup", backup, rawSha256: sha256 };
        botCount = backup.bots.length;
        previewParts = backupPreviewContents(backup);
        effectiveDestination = {
          mode: "add",
          cwd: null,
          room: null,
          visibility: destReq.requested.visibility,
        };
      } else if (isPackageDocument(value)) {
        if (destReq.requested.mode !== "add") {
          throw new ImportReviewError(400, "invalid_mode", "Project mode is only supported for team manifests.");
        }
        let document: PackageDocument;
        try {
          document = parsePackageDocument(value, { trust: "file" });
        } catch (error) {
          throw new ImportReviewError(400, "invalid_package", error instanceof Error ? error.message : "Invalid bot package");
        }
        sourceKind = "file";
        format = document.format;
        provenance = { trust: "file", assurance: "local", sourceLabel: "Local package file", sha256 };
        payload = { kind: "package", document, rawSha256: sha256 };
        botCount = document.package.agents.length;
        previewParts = packagePreviewContents(document, "file");
        effectiveDestination = {
          mode: "add",
          cwd: null,
          room: null,
          visibility: destReq.requested.visibility,
        };
      } else {
        let manifest: ParsedTeamManifest;
        try {
          manifest = parseTeamManifest(value as TeamManifestInput);
        } catch (error) {
          throw new ImportReviewError(400, "invalid_manifest", error instanceof Error ? error.message : "Invalid team file");
        }
        sourceKind = "manifest";
        format = manifest.format;
        provenance = { trust: "file", assurance: "local", sourceLabel: "Local team file", sha256 };
        payload = { kind: "manifest", manifest, rawSha256: sha256 };
        botCount = manifest.team.members.length;
        const effectiveRoom = destReq.requested.mode === "project"
          ? (destReq.requested.room ?? manifest.team.room?.name ?? manifest.team.name)
          : (manifest.team.room?.name ?? null);
        effectiveDestination = {
          mode: destReq.requested.mode,
          cwd: destReq.requested.mode === "project" ? destReq.validatedCwd : null,
          room: effectiveRoom,
          visibility: destReq.requested.visibility,
        };
        if (effectiveDestination.cwd !== null) {
          try {
            preconditions.cwdRealpath = realpathSync(effectiveDestination.cwd);
          } catch {
            throw new ImportReviewError(400, "invalid_cwd", `that folder doesn't exist: ${effectiveDestination.cwd}`);
          }
        }
        previewParts = manifestPreviewContents(manifest, effectiveDestination);
      }
    }

    checkKnownWithdrawal(this.isWithdrawnDigest, sourceKind, provenance.sha256);
    if (destReq.requested.mode === "add") {
      if (destReq.requested.cwd !== null) {
        previewParts.withheldEffects.push({ item: "destination.cwd", reason: "ignored_in_add_mode" });
      }
      if (destReq.requested.room !== null && destReq.requested.room !== effectiveDestination.room) {
        previewParts.withheldEffects.push({ item: "destination.room", reason: "ignored_in_add_mode" });
      }
    }

    const scopeDefaults = derivedScopeDefaults(sourceKind);
    const destination = {
      ...effectiveDestination,
      requested: destReq.requested,
      effective: effectiveDestination,
    };

    const receiptId = randomUUID();
    const expiresAt = this.now() + IMPORT_RECEIPT_TTL_MS;
    const planDigest = createHash("sha256")
      .update(
        canonicalJson({
          principal,
          workspaceId,
          sourceKind,
          format,
          provenance,
          destination,
          scopeDefaults,
          contents: previewParts.contents,
          requiredEffects: previewParts.requiredEffects,
          withheldEffects: previewParts.withheldEffects,
          preconditions,
        }),
        "utf8",
      )
      .digest("hex");

    this.storeReceipt({
      receiptId,
      planDigest,
      principal,
      workspaceId,
      expiresAt,
      sourceKind,
      effectiveDestination,
      provenance,
      preconditions,
      payload,
      retainedBytes,
      botCount,
      status: "pending",
    });

    return {
      receiptId,
      planDigest,
      expiresAt,
      sourceKind,
      format,
      provenance,
      destination,
      scopeDefaults,
      ...previewParts,
    };
  }

  private verifyPreconditions(receipt: PendingImportReceipt, deps: ConfirmDeps): void {
    if (receipt.effectiveDestination.mode === "project" && receipt.effectiveDestination.cwd !== null) {
      const checkedCwd = validateBotCwd(receipt.effectiveDestination.cwd);
      if (!checkedCwd.ok || !checkedCwd.cwd) {
        throw new ImportReviewError(409, "stale_precondition", checkedCwd.ok ? "Project folder is no longer valid." : checkedCwd.error);
      }
      if (receipt.preconditions.cwdRealpath) {
        let currentReal: string;
        try {
          currentReal = realpathSync(checkedCwd.cwd);
        } catch {
          throw new ImportReviewError(409, "stale_precondition", "Project folder is no longer accessible.");
        }
        if (currentReal !== receipt.preconditions.cwdRealpath) {
          throw new ImportReviewError(409, "stale_precondition", "Project folder changed since this import was previewed.");
        }
      }
    }
    if (receipt.sourceKind === "org" && receipt.preconditions.orgExpected) {
      if (!deps.orgLibrary) {
        throw new ImportReviewError(404, "not_listed", "This package is not in your organization's library.");
      }
      const expected = receipt.preconditions.orgExpected;
      const meta = deps.orgLibrary.organizationMeta?.();
      if (meta) {
        if (expected.organizationId && meta.organizationId !== expected.organizationId) {
          throw new ImportReviewError(409, "release_changed", "Your organization changed since you reviewed this package. Preview it again.");
        }
        if (expected.adminOrigin && meta.adminOrigin !== expected.adminOrigin) {
          throw new ImportReviewError(409, "release_changed", "Your organization server changed since you reviewed this package. Preview it again.");
        }
      }
      const preview = deps.orgLibrary.preview(receipt.provenance.org?.packageId ?? "");
      if (!preview.ok) {
        throw new ImportReviewError(preview.status, preview.code, preview.error);
      }
      const { package: entry, document } = preview.value;
      const [publisherSlug] = entry.ref.split("/");
      if (Boolean(entry.installed && entry.installed.status !== "removed") !== receipt.preconditions.orgAlreadyInstalled) {
        throw new ImportReviewError(409, "stale_precondition", "Installation status changed since you reviewed this package. Preview it again.");
      }
      if (
        !entry.release ||
        entry.release.version !== expected.version ||
        entry.release.sha256 !== expected.sha256 ||
        (expected.ref && entry.ref !== expected.ref) ||
        (expected.publisherOrganizationId && entry.publisher.organizationId !== expected.publisherOrganizationId) ||
        (expected.publisherSlug && publisherSlug !== expected.publisherSlug) ||
        (expected.publisherName && entry.publisher.name !== expected.publisherName) ||
        (expected.packageRelease && document.package.release !== expected.packageRelease)
      ) {
        throw new ImportReviewError(409, "release_changed", "This organization package changed since you reviewed it. Preview it again.");
      }
    }
  }

  async confirm(
    auth: RequestAuth,
    workspaceId: string,
    body: Record<string, unknown>,
    deps: ConfirmDeps,
    expectedSourceKind?: "org",
  ): Promise<ImportExecutionOutcome> {
    for (const key of Object.keys(body)) {
      if (FORBIDDEN_CONFIRM_KEYS.has(key)) {
        throw new ImportReviewError(
          400,
          "confirm_payload_forbidden",
          `Confirmation cannot supply or replace import field "${key}". Preview the import first.`,
        );
      }
    }
    const receiptId = typeof body.receiptId === "string" ? body.receiptId.trim() : "";
    if (!receiptId) {
      throw new ImportReviewError(400, "preview_required", "Preview the import before confirming it.");
    }
    const planDigestRaw = typeof body.planDigest === "string" ? body.planDigest.trim() : "";
    if (!planDigestRaw) {
      throw new ImportReviewError(400, "plan_digest_required", "The reviewed import plan digest is required.");
    }
    const envelope = confirmEnvelopeSchema.safeParse(body);
    if (!envelope.success) {
      const digestIssue = envelope.error.issues.find((issue) => issue.path[0] === "planDigest");
      if (digestIssue && this.receipts.has(receiptId)) {
        throw new ImportReviewError(409, "digest_mismatch", "The reviewed import plan digest does not match this receipt.");
      }
      throw new ImportReviewError(
        400,
        "invalid_confirm_request",
        envelope.error.issues[0]?.message ?? "Invalid import confirmation request.",
      );
    }
    const principal = importPrincipal(auth);
    const binding = { ...envelope.data, principal, workspaceId };
    const receipt = this.receipts.get(receiptId);
    if (!receipt) {
      this.pruneExpired();
      const replay = !expectedSourceKind && replayRegistry(this.registry, binding);
      if (replay) return replay;
      throw new ImportReviewError(404, "receipt_not_found", "This import preview was not found or has expired. Preview it again.");
    }
    if (receipt.principal !== principal) {
      throw new ImportReviewError(403, "receipt_principal_mismatch", "This import confirmation belongs to a different user or session.");
    }
    if (receipt.workspaceId !== workspaceId) {
      throw new ImportReviewError(409, "receipt_workspace_mismatch", "This import confirmation targets a different workspace.");
    }
    if (expectedSourceKind && receipt.sourceKind !== expectedSourceKind) {
      throw new ImportReviewError(400, "receipt_source_mismatch", "This confirmation does not match an organization library import.");
    }
    if (envelope.data.planDigest !== receipt.planDigest) {
      throw new ImportReviewError(409, "digest_mismatch", "The reviewed import plan digest does not match this receipt.");
    }
    checkKnownWithdrawal(this.isWithdrawnDigest, receipt.sourceKind, receipt.provenance.sha256);
    if (receipt.sourceKind === "registry") {
      if (!registryRunner(this.registry)) throw new ImportReviewError(403, "community_registry_disabled", "Community template registry installation is disabled.");
      if (!envelope.data.idempotencyKey) throw new ImportReviewError(400, "idempotency_key_required", "An idempotency key is required for registry imports.");
      if (receipt.status === "completed") {
        const replay = replayRegistry(this.registry, binding);
        if (replay) return replay;
        throw new ImportReviewError(409, "receipt_already_used", "This import preview is no longer active. Preview it again.");
      }
    }
    if (receipt.expiresAt <= this.now()) {
      this.deleteReceipt(receiptId);
      throw new ImportReviewError(409, "receipt_expired", "This import preview expired. Preview it again.");
    }
    if (receipt.status === "in_flight") {
      throw new ImportReviewError(409, "import_in_progress", "This import is already running.");
    }
    if (receipt.status === "completed") {
      if (envelope.data.idempotencyKey && receipt.idempotencyKey === envelope.data.idempotencyKey && receipt.completedResponse) {
        receipt.replayGuard?.();
        return receipt.completedResponse;
      }
      throw new ImportReviewError(409, "receipt_already_used", "This import preview was already used. Preview it again.");
    }
    if (receipt.status === "failed" || !receipt.payload) {
      throw new ImportReviewError(409, "receipt_already_used", "This import preview is no longer active. Preview it again.");
    }
    if (this.activeDigests.has(receipt.planDigest)) {
      throw new ImportReviewError(409, "import_in_progress", "An identical import is already running.");
    }

    this.verifyPreconditions(receipt, deps);
    receipt.status = "in_flight";
    this.activeDigests.add(receipt.planDigest);

    try {
      const selection = await deps.defaultSelection();
      // Re-verify receipt liveness, expiry, and preconditions after the async selection wait.
      if (this.receipts.get(receiptId) !== receipt || receipt.status !== "in_flight") {
        throw new ImportReviewError(409, "receipt_already_used", "This import preview is no longer active. Preview it again.");
      }
      if (receipt.expiresAt <= this.now()) {
        receipt.status = "failed";
        receipt.payload = null;
        this.deleteReceipt(receiptId);
        throw new ImportReviewError(409, "receipt_expired", "This import preview expired while waiting. Preview it again.");
      }
      this.verifyPreconditions(receipt, deps);
      if (receipt.sourceKind === "registry") {
        await checkRegistryConfirmation(this.registry!, receipt.provenance);
        if (this.receipts.get(receiptId) !== receipt || receipt.status !== "in_flight" || receipt.expiresAt <= this.now()) throw new ImportReviewError(409, "receipt_expired", "This import preview is no longer active. Preview it again.");
        this.verifyPreconditions(receipt, deps);
      }
      checkKnownWithdrawal(this.isWithdrawnDigest, receipt.sourceKind, receipt.provenance.sha256);
      let replayGuard: (() => void) | undefined;
      const outcome = (receipt.sourceKind === "registry" ? registryRunner(this.registry)! : this.transactionRunner).run({
        ...(receipt.sourceKind === "registry" ? { durableExecution: true as const } : {}),
        receiptId: receipt.receiptId,
        idempotencyKey: envelope.data.idempotencyKey,
        sourceKind: receipt.sourceKind,
        principal,
        workspaceId,
        planDigest: receipt.planDigest,
        provenance: receipt.provenance,
        execute: (context) => executePreparedImport(receipt, selection, deps, context),
        captureReplayGuard: (guard) => { replayGuard = guard; },
      });
      if (outcome.status >= 200 && outcome.status < 300) {
        receipt.status = "completed";
        receipt.payload = null;
        const responseBytes = envelope.data.idempotencyKey
          ? Buffer.byteLength(JSON.stringify(outcome), "utf8") + RECEIPT_BASE_OVERHEAD_BYTES
          : 0;
        if (responseBytes && this.totalRetainedBytes - receipt.retainedBytes + responseBytes <= MAX_RETAINED_RECEIPT_BYTES) {
          receipt.idempotencyKey = envelope.data.idempotencyKey;
          receipt.completedResponse = outcome;
          receipt.replayGuard = replayGuard;
          this.updateRetainedBytes(receipt, responseBytes);
        } else {
          this.updateRetainedBytes(receipt, RECEIPT_BASE_OVERHEAD_BYTES);
        }
      } else {
        receipt.status = "failed";
        receipt.payload = null;
        this.updateRetainedBytes(receipt, RECEIPT_BASE_OVERHEAD_BYTES);
      }
      return outcome;
    } catch (error) {
      receipt.status = "failed";
      receipt.payload = null;
      this.updateRetainedBytes(receipt, RECEIPT_BASE_OVERHEAD_BYTES);
      throw error;
    } finally {
      this.activeDigests.delete(receipt.planDigest);
    }
  }
}
